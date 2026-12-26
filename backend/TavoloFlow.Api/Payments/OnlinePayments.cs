using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Push;

namespace TavoloFlow.Api.Payments;

// An online payment (design §17.4, §17.5): the Stripe payment page that holds the amount, the one
// conditional write that records the hold, shared by Stripe's webhook, the status page's return check
// and the settlement, and the capture when staff accept. Stripe is always called outside transactions,
// with the restaurant's own key. Staff see the request only once the hold is recorded, and have ten
// minutes from its authorization. Releases and refunds belong to StripeSettlement.
public sealed class OnlinePayments(
    ApplicationDbContext db,
    StripeClient stripe,
    StripeAccess access,
    IOptions<StripeOptions> options,
    TimeProvider clock,
    PushQueue push,
    ILogger<OnlinePayments> logger
)
{
    // How long a new online payment's request waits for the customer to pay. Stripe's payment pages last
    // at least 30 minutes; five more leave room for the creation call. The page lapses at the same time.
    public static readonly TimeSpan PaymentWindow = TimeSpan.FromMinutes(35);

    private static readonly Dictionary<string, string> LineNames = new()
    {
        ["zh"] = "订单 #{0}",
        ["it"] = "Ordine #{0}",
        ["en"] = "Order #{0}",
    };

    // Stripe's payment page while the request still awaits its payment, otherwise null. The first call
    // creates the page with the request's idempotency key and stores its ID; later calls read it, and a
    // page completed meanwhile records the hold here instead of waiting for the webhook. Throws
    // ONLINE_PAYMENT_UNAVAILABLE when Stripe cannot be reached or the platform changed the connection
    // meanwhile; the request stays and lapses unpaid.
    public async Task<string?> OpenAsync(Guid restaurantId, Guid requestId, CancellationToken ct)
    {
        var request = await db
            .OnlineRequests.AsNoTracking()
            .AwaitingPayment(restaurantId, clock.GetUtcNow().UtcDateTime)
            .Where(r => r.Id == requestId)
            .Select(r => new Payable(
                r.Id,
                r.Number,
                r.StatusToken,
                r.PaymentAmountCents,
                r.PaymentLanguage,
                r.CheckoutSessionId,
                r.ExpiresAt,
                r.Restaurant.Slug,
                r.Restaurant.CurrencyCode
            ))
            .SingleOrDefaultAsync(ct);
        if (request is null)
            return null;
        var connection = await ConnectionAsync(restaurantId, ct);
        if (request.CheckoutSessionId is not { } checkoutId)
        {
            var created = await CallAsync(
                connection,
                key => stripe.CreateCheckoutAsync(key, CheckoutInput(request), restaurantId, ct)
            );
            // The page becomes a pending payment once stored (PendingPayments), so it is stored under the
            // restaurant's SHARE lock and only while the key that made it is still connected: the
            // platform's key replacement, disconnection and deletion (restaurant UPDATE) then either find
            // it or come first, and a page in a Stripe account the restaurant no longer uses is never
            // offered. Paying again creates the page with the current key.
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            if (
                await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Share, ct) is null
                || !await access.IsCurrentAsync(connection, ct)
            )
                throw OnlineErrors.PaymentUnavailable();
            // A repeat with the same key returns the same page, so whichever call stores it stores the same.
            // A request the settlement closed meanwhile (it expired during the call) keeps no page.
            var stored = await db
                .OnlineRequests.Where(r =>
                    r.Id == request.Id && r.CheckoutSessionId == null && r.PaymentSettledAt == null
                )
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.CheckoutSessionId, created.Id), ct);
            var settled =
                stored == 0
                && await db.OnlineRequests.AnyAsync(
                    r => r.Id == request.Id && r.PaymentSettledAt != null,
                    ct
                );
            await transaction.CommitAsync(ct);
            return settled ? null : created.Url;
        }
        var checkout = await CallAsync(
            connection,
            key => stripe.GetCheckoutAsync(key, checkoutId, restaurantId, ct)
        );
        if (checkout.Status == StripeClient.CheckoutOpen)
            return checkout.Url;
        if (checkout.Status == StripeClient.CheckoutComplete)
            await RecordAsync(restaurantId, requestId, checkout, ct);
        return null;
    }

    // Stripe's webhook named a completed payment page; its body is not trusted, so the page is read back
    // with the restaurant's key before anything is written. Pages this server did not create (the
    // restaurant's own Stripe business) and holds already recorded are ignored.
    public async Task ConfirmCompletedAsync(
        Guid restaurantId,
        string checkoutId,
        string? clientReferenceId,
        CancellationToken ct
    )
    {
        if (!Guid.TryParseExact(clientReferenceId, "D", out var requestId))
            return;
        var request = await db
            .OnlineRequests.AsNoTracking()
            .Where(r => r.RestaurantId == restaurantId && r.Id == requestId)
            .Select(r => new { r.PaymentMethod, r.AuthorizedAt })
            .SingleOrDefaultAsync(ct);
        if (
            request is null
            || request.PaymentMethod != OnlinePaymentMethod.Online
            || request.AuthorizedAt is not null
        )
            return;
        var connection = await ConnectionAsync(restaurantId, ct);
        var checkout = await CallAsync(
            connection,
            key => stripe.GetCheckoutAsync(key, checkoutId, restaurantId, ct)
        );
        await RecordAsync(restaurantId, requestId, checkout, ct);
    }

    // Captures the whole hold of an authorized request before acceptance creates its order. False when
    // Stripe refused or could not be reached (StripeClient logged it) or did not confirm the capture:
    // the request then still waits and staff may try again, because the idempotency key returns the
    // first capture instead of a second one.
    public async Task<bool> CaptureAsync(
        Guid restaurantId,
        Guid requestId,
        string paymentIntentId,
        long amountCents,
        CancellationToken ct
    )
    {
        if (await access.ConnectionAsync(restaurantId, ct) is not { } connection)
            return false;
        StripePaymentState state;
        try
        {
            state = await access.CallAsync(
                connection,
                key => stripe.CaptureAsync(key, paymentIntentId, requestId, restaurantId, ct)
            );
        }
        catch (StripeException)
        {
            return false;
        }
        if (state.Status == StripeClient.CapturedStatus && state.AmountReceived == amountCents)
            return true;
        logger.LogWarning(
            "Stripe capture for restaurant {RestaurantId} did not confirm the whole hold.",
            restaurantId
        );
        return false;
    }

    // The hold is recorded only for a completed page of this request whose payment intent waits for
    // capture with exactly the request's amount and currency. Authorization comes from Stripe's charge,
    // kept within [submission, now] so clock differences cannot break the row's checks; staff then have
    // ten minutes from it. A hold learned too late is recorded already expired, so staff never see it
    // and the settlement releases it; the settlement also calls this for a notice that never came. A
    // request the settlement already closed stays closed, so it can never wait for staff again.
    internal async Task RecordAsync(
        Guid restaurantId,
        Guid requestId,
        StripeCheckout checkout,
        CancellationToken ct
    )
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        // The platform can turn online ordering off once the payment window expires.
        // Order that decision against reopening the request for staff.
        var restaurant = await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Share, ct);
        if (restaurant is null)
            return;
        var request = await RowLocks.OnlineRequestAsync(
            db,
            restaurantId,
            requestId,
            RowLock.Update,
            ct
        );
        if (
            request is null
            || request.PaymentMethod != OnlinePaymentMethod.Online
            || request.AuthorizedAt is not null
            || request.AcceptedAt is not null
            || request.RejectedAt is not null
            || request.PaymentSettledAt is not null
        )
            return;
        if (Mismatch(request, checkout, restaurant.CurrencyCode.ToLowerInvariant()) is { } problem)
        {
            logger.LogWarning(
                "Stripe payment page for restaurant {RestaurantId} does not confirm a hold: {Problem}.",
                restaurantId,
                problem
            );
            return;
        }
        var intent = checkout.PaymentIntent!;
        var now = clock.GetUtcNow().UtcDateTime;
        var authorizedAt = intent.AuthorizedAt!.Value;
        if (authorizedAt < request.SubmittedAt)
            authorizedAt = request.SubmittedAt;
        if (authorizedAt > now)
            authorizedAt = now;
        // Shutdown preserves the expired payment deadline. Otherwise a reservation paid
        // outside the hours waits for opening, like an offline one.
        var expiresAt =
            !restaurant.OnlineEnabled ? request.ExpiresAt
            : request.RequestedPickupAt is null ? authorizedAt + OnlineRequestService.WaitingTime
            : OnlinePickup.DecideBy(
                await OnlineAvailability.HoursAsync(db, restaurantId, ct),
                TimeZoneInfo.FindSystemTimeZoneById(restaurant.TimeZone),
                authorizedAt
            );
        await db
            .OnlineRequests.Where(r => r.Id == requestId && r.AuthorizedAt == null)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.AuthorizedAt, authorizedAt)
                        .SetProperty(r => r.PaymentIntentId, intent.Id)
                        .SetProperty(r => r.CheckoutSessionId, checkout.Id)
                        .SetProperty(r => r.ExpiresAt, expiresAt),
                ct
            );
        await transaction.CommitAsync(ct);
        // Holds recorded after shutdown or after the decision deadline only need settlement.
        if (expiresAt <= now)
            return;
        push.Enqueue(
            new(
                restaurantId,
                request.Number,
                expiresAt,
                Paid: true,
                PickupAt: request.RequestedPickupAt
            )
        );
    }

    // Names the first check that fails, for the log; never amounts or IDs.
    private static string? Mismatch(OnlineRequest request, StripeCheckout checkout, string currency)
    {
        if (checkout.ClientReferenceId != request.Id.ToString("D"))
            return "another request";
        if (request.CheckoutSessionId is { } stored && stored != checkout.Id)
            return "another payment page";
        if (checkout.Status != StripeClient.CheckoutComplete)
            return "page not complete";
        if (checkout.PaymentIntent is not { } intent)
            return "no payment intent";
        if (intent.Status != StripeClient.RequiresCapture)
            return "payment not awaiting capture";
        if (intent.AuthorizedAt is null)
            return "no authorization time";
        var amount = request.PaymentAmountCents;
        if (
            checkout.AmountTotal != amount
            || intent.Amount != amount
            || intent.AmountCapturable != amount
        )
            return "amount differs";
        if (checkout.Currency != currency || intent.Currency != currency)
            return "currency differs";
        return null;
    }

    private StripeCheckoutInput CheckoutInput(Payable request)
    {
        var origin = options.Value.PublicOrigin;
        var language = request.Language!;
        return new(
            request.Id,
            string.Format(
                System.Globalization.CultureInfo.InvariantCulture,
                LineNames[language],
                request.Number
            ),
            request.AmountCents!.Value,
            request.Currency.ToLowerInvariant(),
            language,
            request.ExpiresAt,
            $"{origin}/o/{request.StatusToken}",
            $"{origin}/r/{request.Slug}"
        );
    }

    private async Task<StripeAccess.Connection> ConnectionAsync(
        Guid restaurantId,
        CancellationToken ct
    ) => await access.ConnectionAsync(restaurantId, ct) ?? throw OnlineErrors.PaymentUnavailable();

    // Every failure reaches the customer as ONLINE_PAYMENT_UNAVAILABLE; StripeClient already logged it.
    private async Task<T> CallAsync<T>(
        StripeAccess.Connection connection,
        Func<string, Task<T>> call
    )
    {
        try
        {
            return await access.CallAsync(connection, call);
        }
        catch (StripeException)
        {
            throw OnlineErrors.PaymentUnavailable();
        }
    }

    private sealed record Payable(
        Guid Id,
        int Number,
        string StatusToken,
        long? AmountCents,
        string? Language,
        string? CheckoutSessionId,
        DateTime ExpiresAt,
        string? Slug,
        string Currency
    );
}
