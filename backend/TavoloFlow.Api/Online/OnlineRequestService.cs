using System.Data;
using System.Linq.Expressions;
using System.Security.Cryptography;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Data.Configurations;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Ordering;
using TavoloFlow.Api.Payments;
using TavoloFlow.Api.Push;

namespace TavoloFlow.Api.Online;

// Online submissions. A submission only writes an online_requests row; staff acceptance creates the
// session, order and order items later. An online payment's request then waits for the customer to pay
// on Stripe's page, opened after the transaction (OnlinePayments), before staff see it.
public sealed class OnlineRequestService(
    ApplicationDbContext db,
    TimeProvider clock,
    PushQueue push,
    IOptions<OnlineRateLimitOptions> limits,
    IOnlineVerification verification,
    DeliveryQuotes quotes,
    OnlinePayments payments
)
{
    public static readonly TimeSpan WaitingTime = TimeSpan.FromMinutes(10);

    // New successful submissions clear contact data submitted more than this long ago.
    public static readonly TimeSpan ContactRetention = TimeSpan.FromDays(30);

    // Lock order: restaurant SHARE, the restaurant's submission advisory lock, then the day's counter.
    // Menu writers take restaurant UPDATE, so prices and snapshots stay stable. The submission lock
    // serializes duplicate and cap checks across midnight too; a daily counter alone cannot do that.
    public async Task<OnlineSubmission> SubmitAsync(
        string slug,
        OnlineRequestInput input,
        OnlineSubmissionSource source,
        CancellationToken ct
    )
    {
        ValidateSlug(slug);
        var form = Validate(input);
        var restaurantId = await RestaurantIdAsync(slug, ct);
        // Fast recovery needs no external verification. A missing result is not proof of absence:
        // another request may still be in flight, so the transaction repeats this check below.
        var stored = await StoredAsync(
            restaurantId,
            r => r.ClientRequestId == form.ClientRequestId,
            ct
        );
        if (stored is not null)
            return new(await RespondAsync(restaurantId, stored, ct), false);
        await verification.VerifyAsync(
            restaurantId,
            form.ClientRequestId,
            input.TurnstileToken,
            ct
        );
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant = await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Share, ct);
        // The platform may have changed the link meanwhile.
        if (restaurant?.Slug != slug)
            throw OnlineErrors.LinkNotFound();
        var submissionLock = $"tavoloflow:online-submission:{restaurantId:D}";
        await db.Database.ExecuteSqlAsync(
            $"SELECT pg_advisory_xact_lock(hashtextextended({submissionLock}, 0))",
            ct
        );
        // Take the time after waiting, so the business date and gates describe this submission's turn.
        var now = clock.GetUtcNow();
        var zone = TimeZoneInfo.FindSystemTimeZoneById(restaurant.TimeZone);
        var businessDate = DateOnly.FromDateTime(OnlineSchedule.Local(zone, now));
        var number = await NextNumberAsync(restaurantId, businessDate, ct);

        // A repeat returns the stored result before any later gate, and rolls back so it uses no number.
        var original = await StoredAsync(
            restaurantId,
            r => r.ClientRequestId == form.ClientRequestId,
            ct
        );
        if (original is not null)
        {
            await transaction.RollbackAsync(ct);
            return new(await RespondAsync(restaurantId, original, ct), false);
        }

        var browserKey = OnlineSubmissionSource.Key(restaurantId, source.BrowserId);
        var ipKey = OnlineSubmissionSource.Key(restaurantId, source.IpAddress);
        await CheckWaitingLimitsAsync(restaurantId, browserKey, ipKey, now.UtcDateTime, ct);
        var hours = await CheckFulfillmentAsync(restaurant, form, zone, now, ct);
        // The bands price a quoted delivery and give every delivery its minimum order.
        DeliveryTierResponse[] tiers =
            form.Fulfillment == OnlineFulfillment.Delivery
                ? await OnlineDelivery.TiersAsync(db, restaurantId, ct)
                : [];
        var quoted = ResolveQuote(restaurant, form, tiers, now.UtcDateTime);
        await VerifyCouponAsync(restaurantId, form.Coupon, businessDate, ct);
        var lines = await OrderLines.SnapshotAsync(db, restaurantId, form.Lines, ct);
        var itemsTotal = OrderLines.Total(lines);
        var (discountedItems, deliveryFee) = Price(restaurant, form, itemsTotal, tiers, quoted);
        var online = form.PaymentMethod == OnlinePaymentMethod.Online;
        var submittedAt = now.UtcDateTime;
        var request = new OnlineRequest
        {
            Id = Guid.CreateVersion7(),
            RestaurantId = restaurantId,
            ClientRequestId = form.ClientRequestId,
            BrowserKey = browserKey,
            IpKey = ipKey,
            StatusToken = WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32)),
            BusinessDate = businessDate,
            Number = number,
            Fulfillment = form.Fulfillment,
            CustomerName = form.Name,
            CustomerPhone = form.Phone,
            DeliveryAddress = form.Address,
            DeliveryNotes = form.Notes,
            DeliveryFeeCents = deliveryFee,
            DeliveryDistanceMeters = quoted?.Meters,
            Lines = [.. lines],
            ItemsTotalCents = itemsTotal,
            CouponCode = form.Coupon?.Code,
            CouponPercentOff = form.Coupon?.PercentOff,
            DefaultLanguageSnapshot = restaurant.DefaultLanguage,
            RequestedPickupAt = form.RequestedPickupAt,
            SubmittedAt = submittedAt,
            // Online payments use the payment window until authorization sets the decision deadline.
            ExpiresAt =
                online ? submittedAt + OnlinePayments.PaymentWindow
                : form.RequestedPickupAt is null ? submittedAt + WaitingTime
                : OnlinePickup.DecideBy(hours, zone, submittedAt, form.RequestedPickupAt),
            PaymentMethod = form.PaymentMethod,
            // The bill at acceptance: the discounted dishes plus the quoted fee.
            PaymentAmountCents = online ? discountedItems + (deliveryFee ?? 0) : null,
            PaymentLanguage = online ? form.Language : null,
        };
        db.OnlineRequests.Add(request);
        await db.SaveChangesAsync(ct);
        await ForgetUnpaidAsync(restaurantId, browserKey, request.Id, submittedAt, ct);
        await ClearExpiredContactsAsync(restaurantId, submittedAt, ct);
        // Read back PostgreSQL's timestamp precision, so a repeat returns exactly the same response.
        var saved = await StoredAsync(restaurantId, r => r.Id == request.Id, ct);
        await transaction.CommitAsync(ct);
        // Only a committed first submission notifies staff devices; repeats and rejections never do.
        // An online payment's request is announced once its hold is recorded instead.
        if (!online)
        {
            push.Enqueue(
                new(restaurantId, number, request.ExpiresAt, PickupAt: form.RequestedPickupAt)
            );
            return new(Response(saved!, now.UtcDateTime), true);
        }
        return new(await RespondAsync(restaurantId, saved!, ct), true);
    }

    private static (long DiscountedItems, long? DeliveryFee) Price(
        Restaurant restaurant,
        Form form,
        long itemsTotal,
        DeliveryTierResponse[] tiers,
        ResolvedQuote? quoted
    )
    {
        var discountedItems = OnlineDelivery.DiscountedItemsCents(
            itemsTotal,
            form.Coupon?.PercentOff
        );
        if (
            form.Fulfillment == OnlineFulfillment.Delivery
            && OnlineDelivery.MinOrderCents(tiers, quoted?.Tier) is { } minimum
            && discountedItems < minimum
        )
            throw OnlineErrors.DeliveryMinOrder();
        long? deliveryFee = null;
        if (quoted is not null)
        {
            deliveryFee = OnlineDelivery.FeeForTier(quoted.Tier, discountedItems);
            if (deliveryFee != quoted.ConfirmedFeeCents)
                throw OnlineErrors.DeliveryFeeChanged();
            if (!OnlineDelivery.FeeFits(itemsTotal, deliveryFee.Value))
                throw OnlineErrors.DeliveryTotalTooLarge();
        }
        // After every amount is known: a delivery without a quoted fee cannot be paid online.
        if (
            !OnlinePaymentOptions.Allows(
                restaurant.PaymentMode,
                restaurant.PrepayScheduledPickup,
                form.PaymentMethod,
                form.RequestedPickupAt is not null,
                form.Fulfillment == OnlineFulfillment.Delivery && deliveryFee is null
            )
        )
            throw OnlineErrors.PaymentMethodNotAllowed();
        return (discountedItems, deliveryFee);
    }

    // A stored request as its submission answers, with Stripe's payment page while it awaits payment.
    // Called outside any transaction; ONLINE_PAYMENT_UNAVAILABLE leaves the request stored.
    private async Task<OnlineSubmissionResponse> RespondAsync(
        Guid restaurantId,
        Stored stored,
        CancellationToken ct
    )
    {
        var response = Response(stored, clock.GetUtcNow().UtcDateTime);
        if (
            response.PaymentStatus != OnlineSubmissionResponse.Awaiting
            || response.PaymentVerifying
        )
            return response;
        var url = await payments.OpenAsync(restaurantId, stored.Id, ct);
        if (url is not null)
            return response with { PaymentUrl = url };
        // The page was completed or lapsed meanwhile: answer with what the row says now.
        var current = await StoredAsync(restaurantId, r => r.Id == stored.Id, ct);
        return Response(current!, clock.GetUtcNow().UtcDateTime);
    }

    private static OnlineSubmissionResponse Response(Stored stored, DateTime now)
    {
        var verifying = OnlineRequestState.PaymentVerifying(
            stored.ExpiresAt,
            stored.AuthorizedAt,
            stored.HasCheckout,
            stored.PaymentSettledAt,
            now
        );
        return new(stored.StatusToken, stored.Number, stored.ExpiresAt)
        {
            RequestedPickupAt = stored.RequestedPickupAt,
            PaymentVerifying = verifying,
            PaymentStatus =
                stored.PaymentMethod != OnlinePaymentMethod.Online ? null
                : stored.AuthorizedAt is not null ? OnlineSubmissionResponse.Authorized
                : stored.ExpiresAt > now || verifying ? OnlineSubmissionResponse.Awaiting
                : OnlineSubmissionResponse.Lapsed,
        };
    }

    // The status page's return check and payment button: the token is the only credential.
    public async Task<OnlinePaymentCheckResponse> PaymentCheckAsync(
        string token,
        CancellationToken ct
    )
    {
        if (token.Length > 128)
            throw OnlineErrors.OrderNotFound();
        var request =
            await db
                .OnlineRequests.AsNoTracking()
                .Where(r => r.StatusToken == token)
                .Select(r => new { r.Id, r.RestaurantId })
                .SingleOrDefaultAsync(ct)
            ?? throw OnlineErrors.OrderNotFound();
        return new(await payments.OpenAsync(request.RestaurantId, request.Id, ct));
    }

    private async Task<int> NextNumberAsync(
        Guid restaurantId,
        DateOnly businessDate,
        CancellationToken ct
    )
    {
        return (
            await db
                .Database.SqlQuery<int>(
                    $"""
                    INSERT INTO online_counters (restaurant_id, business_date, last_number)
                    VALUES ({restaurantId}, {businessDate}, 1)
                    ON CONFLICT (restaurant_id, business_date)
                    DO UPDATE SET last_number = online_counters.last_number + 1
                    RETURNING last_number AS "Value"
                    """
                )
                .ToListAsync(ct)
        ).Single();
    }

    private async Task CheckWaitingLimitsAsync(
        Guid restaurantId,
        string browserKey,
        string ipKey,
        DateTime now,
        CancellationToken ct
    )
    {
        // A hold authorized later can put the count over the submission cap.
        // Both checks share the cross-day submission lock with the eventual insert.
        var existing = await PendingAsync(restaurantId, browserKey, now, ct);
        if (existing is not null)
            throw OnlineErrors.BrowserPending(existing);
        if (
            await db.OnlineRequests.Waiting(restaurantId, now).CountAsync(r => r.IpKey == ipKey, ct)
            >= limits.Value.MaxWaitingPerIp
        )
            throw OnlineErrors.IpWaitingLimit();
    }

    // Returns the hours, which a reservation's deadline is computed from.
    private async Task<OnlineSlot[]> CheckFulfillmentAsync(
        Restaurant restaurant,
        Form form,
        TimeZoneInfo zone,
        DateTimeOffset now,
        CancellationToken ct
    )
    {
        var (hours, availability) = await OnlineAvailability.ReadAsync(db, restaurant, now, ct);
        if (!availability.AcceptsOrders)
            throw OnlineErrors.NotOpen(availability);
        // Outside the hours only a scheduled pickup goes ahead; delivery is never scheduled.
        if (availability.Status == OnlineStatus.ScheduledOnly && form.RequestedPickupAt is null)
            throw OnlineErrors.Closed(availability.NextOpensAt);
        if (
            form.RequestedPickupAt is { } pickup
            && (
                restaurant.PickupMinNoticeMinutes is not { } notice
                || !OnlinePickup
                    .Calendar(hours, zone, now, notice, restaurant.PickupMaxDaysAhead)
                    .Times()
                    .Contains(pickup)
            )
        )
            throw OnlineErrors.PickupSlotChanged();
        // Delivery is the OWNER's switch; it never closes pickup.
        if (form.Fulfillment == OnlineFulfillment.Delivery && !restaurant.DeliveryEnabled)
            throw OnlineErrors.DeliveryNotOffered();
        return hours;
    }

    private ResolvedQuote? ResolveQuote(
        Restaurant restaurant,
        Form form,
        DeliveryTierResponse[] tiers,
        DateTime now
    )
    {
        if (form.Quote is not { } quote)
            return null;
        var meters =
            quotes.Distance(
                restaurant.Id,
                form.Address!,
                restaurant.DeliveryOriginLat,
                restaurant.DeliveryOriginLng,
                quote.Signed,
                now
            ) ?? throw OnlineErrors.DeliveryQuoteInvalid();
        var tier =
            OnlineDelivery.TierForDistance(tiers, meters)
            ?? throw OnlineErrors.DeliveryQuoteInvalid();
        return new(meters, tier, quote.FeeCents);
    }

    // Coupon writes take restaurant UPDATE, so this SHARE lock sees a whole coupon.
    private async Task VerifyCouponAsync(
        Guid restaurantId,
        Coupon? wanted,
        DateOnly businessDate,
        CancellationToken ct
    )
    {
        if (wanted is null)
            return;
        var coupon = await db
            .OnlineCoupons.AsNoTracking()
            .SingleOrDefaultAsync(c => c.RestaurantId == restaurantId && c.Code == wanted.Code, ct);
        if (
            coupon is null
            || !OnlineCoupons.IsValid(coupon, businessDate)
            || coupon.PercentOff != wanted.PercentOff
        )
            throw OnlineErrors.CouponInvalid();
    }

    // A new order from this browser supersedes its older ones still awaiting payment: their linkage keys go
    // (both, as ck_online_request_source requires), so the ordering context offers only this browser's
    // latest submission, and an acceptance clearing that one's keys cannot bring an older one back. Their
    // payment pages stay open; a hold the customer still places on one is recorded as usual, without a
    // browser or IP slot. Rows only: a hold being recorded meanwhile wins, as the update rechecks the row.
    private async Task ForgetUnpaidAsync(
        Guid restaurantId,
        string browserKey,
        Guid submittedId,
        DateTime now,
        CancellationToken ct
    ) =>
        await db
            .OnlineRequests.PendingCheckout(restaurantId, browserKey, now)
            .Where(r => r.Id != submittedId)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.BrowserKey, (string?)null)
                        .SetProperty(r => r.IpKey, (string?)null),
                ct
            );

    private async Task ClearExpiredContactsAsync(
        Guid restaurantId,
        DateTime submittedAt,
        CancellationToken ct
    )
    {
        // Each new submission clears its restaurant's contact data older than 30 days in the same
        // transaction, so no background job is needed. ix_online_requests_contact holds only uncleared rows.
        var cutoff = submittedAt - ContactRetention;
        await db
            .OnlineRequests.Where(r =>
                r.RestaurantId == restaurantId && r.CustomerPhone != null && r.SubmittedAt < cutoff
            )
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.CustomerName, (string?)null)
                        .SetProperty(r => r.CustomerPhone, (string?)null)
                        .SetProperty(r => r.DeliveryAddress, (string?)null)
                        .SetProperty(r => r.DeliveryNotes, (string?)null)
                        .SetProperty(r => r.BrowserKey, (string?)null)
                        .SetProperty(r => r.IpKey, (string?)null),
                ct
            );
    }

    public async Task<OnlineOrderingContextResponse> ContextAsync(
        string slug,
        string browserId,
        CancellationToken ct
    )
    {
        ValidateSlug(slug);
        // Authorization moves a request between the two lists. Both reads need one snapshot.
        await using var transaction = await db.Database.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            ct
        );
        var restaurantId = await RestaurantIdAsync(slug, ct);
        var browserKey = OnlineSubmissionSource.Key(restaurantId, browserId);
        var now = clock.GetUtcNow().UtcDateTime;
        // Every submission unlinks this browser's older unpaid requests (ForgetUnpaidAsync), so a linked
        // one is its latest submission.
        var awaiting = await db
            .OnlineRequests.AsNoTracking()
            .PendingCheckout(restaurantId, browserKey, now)
            .Where(r => r.ExpiresAt > now - OnlineOrderStatusService.LinkLifetime)
            .OrderByDescending(r => r.SubmittedAt)
            .ThenByDescending(r => r.Id)
            .Select(StoredFields)
            .FirstOrDefaultAsync(ct);
        var pending = await PendingAsync(restaurantId, browserKey, now, ct);
        await transaction.CommitAsync(ct);
        return new(pending, awaiting is null ? null : Response(awaiting, now));
    }

    // Only requests waiting for staff occupy the browser's slot; one awaiting payment does not.
    private async Task<OnlineSubmissionResponse?> PendingAsync(
        Guid restaurantId,
        string browserKey,
        DateTime now,
        CancellationToken ct
    )
    {
        var pending = await db
            .OnlineRequests.AsNoTracking()
            .Waiting(restaurantId, now)
            .Where(r => r.BrowserKey == browserKey)
            .OrderBy(r => r.SubmittedAt)
            .ThenBy(r => r.Id)
            .Select(StoredFields)
            .FirstOrDefaultAsync(ct);
        return pending is null ? null : Response(pending, now);
    }

    // Recovery after an unknown result: the random request ID, known only to the submitting device, is the
    // credential. 404 only means "not found yet".
    public async Task<OnlineSubmissionResponse> ByClientRequestAsync(
        string slug,
        Guid clientRequestId,
        CancellationToken ct
    )
    {
        ValidateSlug(slug);
        var restaurantId = await RestaurantIdAsync(slug, ct);
        // A GET: it reports the payment status but never calls Stripe for the payment page.
        var stored =
            await StoredAsync(restaurantId, r => r.ClientRequestId == clientRequestId, ct)
            ?? throw OnlineErrors.RequestNotFound();
        return Response(stored, clock.GetUtcNow().UtcDateTime);
    }

    private static readonly Expression<Func<OnlineRequest, Stored>> StoredFields = r => new Stored(
        r.Id,
        r.StatusToken,
        r.Number,
        r.ExpiresAt,
        r.RequestedPickupAt,
        r.PaymentMethod,
        r.AuthorizedAt,
        r.CheckoutSessionId != null,
        r.PaymentSettledAt
    );

    private Task<Stored?> StoredAsync(
        Guid restaurantId,
        Expression<Func<OnlineRequest, bool>> match,
        CancellationToken ct
    ) =>
        db
            .OnlineRequests.AsNoTracking()
            .Where(r => r.RestaurantId == restaurantId)
            .Where(match)
            .Select(StoredFields)
            .SingleOrDefaultAsync(ct);

    private static void ValidateSlug(string slug)
    {
        if (!InputRules.IsSlug(slug))
            throw OnlineErrors.LinkNotFound();
    }

    private async Task<Guid> RestaurantIdAsync(string slug, CancellationToken ct) =>
        await db
            .Restaurants.Where(r => r.Slug == slug)
            .Select(r => (Guid?)r.Id)
            .SingleOrDefaultAsync(ct)
        ?? throw OnlineErrors.LinkNotFound();

    private static Form Validate(OnlineRequestInput input)
    {
        if (input.ClientRequestId is not { } clientRequestId || clientRequestId == Guid.Empty)
            throw ApiException.Validation(
                "Provide a valid request ID.",
                "clientRequestId",
                "Invalid ID."
            );
        if (!ApiEnum.TryParse(input.Fulfillment, out OnlineFulfillment fulfillment))
            throw ApiException.Validation(
                "Choose PICKUP or DELIVERY.",
                "fulfillment",
                "Invalid fulfillment."
            );
        if (input.RequestedPickupAt is not null && fulfillment != OnlineFulfillment.Pickup)
            throw ApiException.Validation(
                "Schedule a pickup order only.",
                "requestedPickupAt",
                "Pickup only."
            );
        var name = InputRules.TrimText(input.CustomerName, "customerName");
        if (name is null || name.Length > OnlineRequestConfiguration.MaxCustomerNameLength)
            throw ApiException.Validation(
                "Enter a name of at most 30 characters.",
                "customerName",
                "Invalid name."
            );
        var phone =
            InputRules.NormalizePhone(input.CustomerPhone)
            ?? throw ApiException.Validation(
                "Enter the phone as an optional + and 6-15 digits.",
                "customerPhone",
                "Invalid phone."
            );
        var address = InputRules.TrimText(input.DeliveryAddress, "deliveryAddress");
        var notes = InputRules.TrimText(input.DeliveryNotes, "deliveryNotes");
        if (fulfillment == OnlineFulfillment.Pickup && (address is not null || notes is not null))
            throw ApiException.Validation(
                "Pickup orders take no address.",
                "deliveryAddress",
                "Not for pickup."
            );
        if (
            fulfillment == OnlineFulfillment.Delivery
            && (
                address is null
                || address.Length > OnlineRequestConfiguration.MaxDeliveryAddressLength
            )
        )
            throw ApiException.Validation(
                "Enter an address of at most 200 characters.",
                "deliveryAddress",
                "Invalid address."
            );
        if (notes?.Length > OnlineRequestConfiguration.MaxDeliveryNotesLength)
            throw ApiException.Validation(
                "Delivery notes take at most 100 characters.",
                "deliveryNotes",
                "Invalid notes."
            );
        Coupon? coupon = null;
        if (input.Coupon is { } wanted)
            coupon =
                OnlineCoupons.Normalize(wanted.Code) is { } code
                && OnlineCoupons.ValidPercent(wanted.PercentOff)
                    ? new(code, wanted.PercentOff!.Value)
                    : throw ApiException.Validation(
                        "Send the coupon's code and its confirmed percentage, or null for none.",
                        "coupon",
                        "Invalid coupon."
                    );
        var paymentMethod = OnlinePaymentMethod.Offline;
        if (
            input.PaymentMethod is not null
            && !ApiEnum.TryParse(input.PaymentMethod, out paymentMethod)
        )
            throw ApiException.Validation(
                "Choose OFFLINE or ONLINE.",
                "paymentMethod",
                "Invalid payment method."
            );
        if (paymentMethod == OnlinePaymentMethod.Online && !InputRules.IsLanguage(input.Language))
            throw ApiException.Validation(
                "Send the page language (zh, it or en) with an online payment.",
                "language",
                "Invalid language."
            );
        Quote? quote = null;
        if (input.DeliveryQuote is { } sent)
            quote =
                fulfillment == OnlineFulfillment.Delivery
                && sent.Quote is { Length: > 0 and <= 4096 } signed
                && sent.FeeCents is >= 0 and <= InputRules.MaxSafeCents
                    ? new(signed, sent.FeeCents.Value)
                    : throw ApiException.Validation(
                        "Send the delivery quote and its fee for a delivery, or null for none.",
                        "deliveryQuote",
                        "Invalid quote."
                    );
        return new(
            clientRequestId,
            fulfillment,
            name,
            phone,
            address,
            notes,
            OrderLines.Validate(input.Items),
            coupon,
            quote,
            input.RequestedPickupAt?.UtcDateTime,
            paymentMethod,
            paymentMethod == OnlinePaymentMethod.Online ? input.Language : null
        );
    }

    private sealed record Coupon(string Code, int PercentOff);

    private sealed record Quote(string Signed, long FeeCents);

    private sealed record ResolvedQuote(
        int Meters,
        DeliveryTierResponse Tier,
        long ConfirmedFeeCents
    );

    private sealed record Form(
        Guid ClientRequestId,
        OnlineFulfillment Fulfillment,
        string Name,
        string Phone,
        string? Address,
        string? Notes,
        OrderLineInput[] Lines,
        Coupon? Coupon,
        Quote? Quote,
        DateTime? RequestedPickupAt,
        OnlinePaymentMethod PaymentMethod,
        string? Language
    );

    private sealed record Stored(
        Guid Id,
        string StatusToken,
        int Number,
        DateTime ExpiresAt,
        DateTime? RequestedPickupAt,
        OnlinePaymentMethod PaymentMethod,
        DateTime? AuthorizedAt,
        bool HasCheckout,
        DateTime? PaymentSettledAt
    );
}
