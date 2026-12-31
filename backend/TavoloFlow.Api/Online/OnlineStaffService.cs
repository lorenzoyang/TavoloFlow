using System.Data;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Online;

// STAFF and OWNER decide on waiting online requests. Acceptance creates the ACTIVE session, its single
// order and the order items; from then on the kitchen, pass and bill treat it like any other session.
// Neither decision persists a pending marker in the browser: both are conditional on the request still
// waiting, so a repeat only gets ONLINE_REQUEST_CHANGED and the pending list shows what happened.
public sealed class OnlineStaffService(
    ApplicationDbContext db,
    OnlinePayments payments,
    SettlementSignal settlement,
    TimeProvider clock
)
{
    // The fixed estimated-time choices: ready to collect, or delivered.
    public static readonly int[] PickupMinutes = OnlinePickup.PreparationChoices;
    public static readonly int[] DeliveryMinutes = [15, 30, 45, 60, 75, 90];

    // The soonest deadline comes first. A later authorization can exceed the submission cap,
    // so limiting this list to the cap could hide a request until it expires.
    public async Task<OnlinePendingPage> PendingAsync(Guid restaurantId, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            ct
        );
        var now = clock.GetUtcNow().UtcDateTime;
        var rows = await db
            .OnlineRequests.AsNoTracking()
            .Waiting(restaurantId, now)
            .OrderBy(r => r.ExpiresAt)
            .ThenBy(r => r.Id)
            .ToArrayAsync(ct);
        // The banner polls this on every staff page, so the bands are read only when someone needs them.
        OnlinePendingDelivery? delivery = null;
        OnlineSlot[] hours = [];
        TimeZoneInfo? zone = null;
        var hasDelivery = rows.Any(r => r.Fulfillment == OnlineFulfillment.Delivery);
        var hasReservation = rows.Any(r => r.RequestedPickupAt is not null);
        if (hasDelivery || hasReservation)
        {
            var service = await db
                .Restaurants.Where(r => r.Id == restaurantId)
                .Select(r => new
                {
                    r.DeliveryOriginLat,
                    r.DeliveryOriginLng,
                    r.DineInEnabled,
                    r.TimeZone,
                })
                .SingleAsync(ct);
            if (hasDelivery)
                delivery = new(
                    service.DeliveryOriginLat,
                    service.DeliveryOriginLng,
                    await OnlineDelivery.TiersAsync(db, restaurantId, ct)
                );
            if (hasReservation && service.DineInEnabled)
            {
                zone = TimeZoneInfo.FindSystemTimeZoneById(service.TimeZone);
                hours = await OnlineAvailability.HoursAsync(db, restaurantId, ct);
            }
        }
        await tx.CommitAsync(ct);
        var items = rows.Select(r =>
                OnlinePendingRequestResponse.From(
                    r,
                    zone is not null && r.RequestedPickupAt is { } pickup
                        ? PickupMinutes
                            .Where(minutes =>
                                OnlinePickup.PreparationStart(hours, zone, pickup, minutes, now)
                                    is not null
                            )
                            .ToArray()
                        : null
                )
            )
            .ToArray();
        return new(items, now, delivery);
    }

    // Requests that ended without acceptance in the last 24 hours, the latest to end first. Bounded by
    // that window of ix_online_requests_unaccepted, so it needs no paging.
    public async Task<OnlineNotAcceptedPage> NotAcceptedAsync(
        Guid restaurantId,
        CancellationToken ct
    )
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var rows = await db
            .OnlineRequests.AsNoTracking()
            .NotAccepted(restaurantId, now)
            .OrderByDescending(r => r.RejectedAt ?? r.ExpiresAt)
            .ThenByDescending(r => r.Id)
            .ToArrayAsync(ct);
        return new(rows.Select(OnlineNotAcceptedResponse.From).ToArray(), now);
    }

    // Accepted online orders until their session closes, oldest acceptance first. Reads only ACTIVE sessions
    // (ix_dining_sessions_active), so it never scans history.
    public async Task<OnlineActivePage> ActiveAsync(Guid restaurantId, CancellationToken ct) =>
        new(await ActiveOrdersAsync(restaurantId, null, ct));

    // Lock order: restaurant SHARE, then the request row UPDATE. Menu writers and dish deletion take
    // restaurant UPDATE, so the "dish still exists" check below cannot interleave with them, and the
    // platform's services switch waits for this to commit before it counts open work.
    // Pause, hours, sold-out and delivery switches are not checked: the request was valid when submitted,
    // and the lines keep their submitted snapshot and prices. Delivery adds the fee of the band whoever
    // accepts picked.
    // A request paid online is captured first, outside any transaction like every Stripe call, after an
    // unlocked check of everything that could still refuse the acceptance: a capture without an order can
    // only be refunded, and Stripe keeps its fee on refunds. The transaction then checks it all again.
    // If it fails anyway, the request either still waits (accepting again verifies the capture) or
    // has ended, and the settlement, woken at once, refunds the capture.
    public async Task<OnlineActiveOrderResponse> AcceptAsync(
        Guid restaurantId,
        Guid id,
        OnlineAcceptInput input,
        CancellationToken ct
    )
    {
        var captured = await CapturePrepaidAsync(restaurantId, id, input, ct);
        try
        {
            return await CreateOrderAsync(restaurantId, id, input, captured, ct);
        }
        catch when (captured)
        {
            // The settlement acts only once the request has ended; while it still waits, nothing.
            settlement.Wake();
            throw;
        }
    }

    // True once a request paid online is captured; offline requests are never captured.
    private async Task<bool> CapturePrepaidAsync(
        Guid restaurantId,
        Guid id,
        OnlineAcceptInput input,
        CancellationToken ct
    )
    {
        var submitted =
            await db
                .OnlineRequests.AsNoTracking()
                .SingleOrDefaultAsync(r => r.RestaurantId == restaurantId && r.Id == id, ct)
            ?? throw OnlineErrors.RequestMissing();
        if (submitted.PaymentMethod != OnlinePaymentMethod.Online)
            return false;
        var current =
            await db.Restaurants.AsNoTracking().SingleOrDefaultAsync(r => r.Id == restaurantId, ct)
            ?? throw DiningErrors.RestaurantNotFound();
        _ = await PlanAsync(current, submitted, input, clock.GetUtcNow().UtcDateTime, ct);
        if (await payments.CaptureAsync(submitted, current.CurrencyCode, ct))
            return true;
        // The settlement may have released the hold of a request that ended meanwhile.
        var latest = await db.OnlineRequests.AsNoTracking().SingleAsync(r => r.Id == id, ct);
        throw OnlineRequestState.Phase(latest, clock.GetUtcNow().UtcDateTime)
        == OnlineRequestPhase.Waiting
            ? OnlineErrors.CaptureFailed()
            : OnlineErrors.RequestChanged();
    }

    private async Task<OnlineActiveOrderResponse> CreateOrderAsync(
        Guid restaurantId,
        Guid id,
        OnlineAcceptInput input,
        bool captured,
        CancellationToken ct
    )
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restaurant =
            await RowLocks.RestaurantAsync(db, restaurantId, RowLock.Share, ct)
            ?? throw DiningErrors.RestaurantNotFound();
        var request =
            await RowLocks.OnlineRequestAsync(db, restaurantId, id, RowLock.Update, ct)
            ?? throw OnlineErrors.RequestMissing();
        var now = clock.GetUtcNow().UtcDateTime;
        var plan = await PlanAsync(restaurant, request, input, now, ct);

        var dishIds = request.Lines.Select(line => line.MenuItemId).Distinct().ToArray();
        var existing = (
            await db
                .MenuItems.Where(m => m.RestaurantId == restaurantId && dishIds.Contains(m.Id))
                .Select(m => m.Id)
                .ToArrayAsync(ct)
        ).ToHashSet();
        var session = new DiningSession
        {
            Id = Guid.CreateVersion7(),
            RestaurantId = restaurantId,
            Channel =
                request.Fulfillment == OnlineFulfillment.Delivery
                    ? SessionChannel.Delivery
                    : SessionChannel.Pickup,
            DeliveryFeeCents = plan.DeliveryFeeCents,
            OpenedAt = now,
            // The capture took the whole hold, which equals the bill at acceptance.
            OnlinePaidCents = captured ? request.PaymentAmountCents : null,
        };
        // Creation records acceptance. The kitchen uses a separate entry time for reservations.
        var order = new Order
        {
            Id = Guid.CreateVersion7(),
            RestaurantId = restaurantId,
            DiningSessionId = session.Id,
            ClientRequestId = request.ClientRequestId,
            TotalAmountCents = request.ItemsTotalCents,
            DefaultLanguageSnapshot = request.DefaultLanguageSnapshot,
            CreatedAt = now,
            KitchenStartsAt = plan.KitchenStartsAt,
        };
        foreach (var line in request.Lines)
            order.Items.Add(line.ToOrderItem(restaurantId, existing.Contains(line.MenuItemId)));
        db.DiningSessions.Add(session);
        db.Orders.Add(order);
        await db.SaveChangesAsync(ct);
        // A decided request no longer occupies a waiting slot, so its source digests have no use;
        // rejection clears them too.
        DateTime? capturedAt = captured ? now : null;
        var accepted = await db
            .OnlineRequests.Where(r =>
                r.RestaurantId == restaurantId
                && r.Id == id
                && r.AcceptedAt == null
                && r.RejectedAt == null
            )
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.AcceptedAt, now)
                        .SetProperty(r => r.EstimatedAt, plan.EstimatedAt)
                        .SetProperty(r => r.SessionId, session.Id)
                        .SetProperty(r => r.CapturedAt, capturedAt)
                        .SetProperty(r => r.BrowserKey, (string?)null)
                        .SetProperty(r => r.IpKey, (string?)null),
                ct
            );
        if (accepted != 1)
            throw OnlineErrors.RequestChanged();
        var result = (await ActiveOrdersAsync(restaurantId, session.Id, ct)).Single();
        await transaction.CommitAsync(ct);
        return result;
    }

    private sealed record AcceptancePlan(
        DateTime? KitchenStartsAt,
        DateTime EstimatedAt,
        long? DeliveryFeeCents
    );

    // Everything that can refuse an acceptance, run before a capture without locks and again inside the
    // transaction, with the time read after the locks.
    private async Task<AcceptancePlan> PlanAsync(
        Restaurant restaurant,
        OnlineRequest request,
        OnlineAcceptInput input,
        DateTime now,
        CancellationToken ct
    )
    {
        if (OnlineRequestState.Phase(request, now) != OnlineRequestPhase.Waiting)
            throw OnlineErrors.RequestChanged();
        if (!restaurant.OnlineEnabled)
            throw OnlineErrors.NotOffered();
        // Like opening a table: a suspended restaurant starts no new work.
        if (restaurant.ServiceStatus != RestaurantServiceStatus.Active)
            throw OnlineErrors.Suspended();
        if (!restaurant.DineInEnabled && request.RequestedPickupAt is { } agreed)
        {
            if (input.EstimatedMinutes is not null)
                throw ApiException.Validation(
                    "A scheduled pickup already has an agreed time.",
                    "estimatedMinutes",
                    "Omit the preparation time."
                );
            return new(null, agreed, await DeliveryFeeAsync(request, input, ct));
        }
        var choices =
            request.RequestedPickupAt is not null ? OnlinePickup.PreparationChoices
            : request.Fulfillment == OnlineFulfillment.Delivery || !restaurant.DineInEnabled
                ? DeliveryMinutes
            : PickupMinutes;
        if (input.EstimatedMinutes is not { } minutes || !choices.Contains(minutes))
            throw ApiException.Validation(
                $"Choose {string.Join(", ", choices)} minutes.",
                "estimatedMinutes",
                "Invalid time."
            );
        DateTime? kitchenStartsAt = null;
        if (request.RequestedPickupAt is { } pickup)
        {
            var hours = await OnlineAvailability.HoursAsync(db, restaurant.Id, ct);
            var zone = TimeZoneInfo.FindSystemTimeZoneById(restaurant.TimeZone);
            kitchenStartsAt =
                OnlinePickup.PreparationStart(hours, zone, pickup, minutes, now)
                ?? throw OnlineErrors.PickupPrepTimeUnavailable();
        }
        return new(
            kitchenStartsAt,
            request.RequestedPickupAt ?? now.AddMinutes(minutes),
            await DeliveryFeeAsync(request, input, ct)
        );
    }

    private async Task<long?> DeliveryFeeAsync(
        OnlineRequest request,
        OnlineAcceptInput input,
        CancellationToken ct
    )
    {
        var fee = input.DeliveryFeeCents;
        var maxMeters = input.DeliveryTierMaxMeters;
        if (request.Fulfillment != OnlineFulfillment.Delivery)
            return fee is null && maxMeters is null
                ? null
                : throw ApiException.Validation(
                    "Pickup orders take no delivery fee.",
                    "deliveryFeeCents",
                    "Pickup only."
                );
        if (request.DeliveryFeeCents is { } quoted)
        {
            if (fee is not null || maxMeters is not null)
                throw ApiException.Validation(
                    "This delivery keeps the fee quoted to the customer.",
                    "deliveryFeeCents",
                    "Already quoted."
                );
            if (!OnlineDelivery.FeeFits(request.ItemsTotalCents, quoted))
                throw OnlineErrors.DeliveryTotalTooLarge();
            return quoted;
        }
        if (fee is not { } cents || !OnlineDelivery.FeeFits(request.ItemsTotalCents, cents))
            throw ApiException.Validation(
                "Enter the delivery fee in whole cents, 0 for free delivery.",
                "deliveryFeeCents",
                "Invalid fee."
            );
        if (maxMeters is null or <= 0 or > OnlineDelivery.MaxMeters)
            throw ApiException.Validation(
                "Choose a delivery band.",
                "deliveryTierMaxMeters",
                "Invalid band."
            );
        var tiers = await OnlineDelivery.TiersAsync(db, request.RestaurantId, ct);
        var tier =
            tiers.SingleOrDefault(tier => tier.MaxMeters == maxMeters)
            ?? throw OnlineErrors.DeliveryFeeChanged();
        var discountedItems = OnlineDelivery.DiscountedItemsCents(
            request.ItemsTotalCents,
            request.CouponPercentOff
        );
        var currentFee = OnlineDelivery.FeeForTier(tier, discountedItems);
        return currentFee == cents ? currentFee : throw OnlineErrors.DeliveryFeeChanged();
    }

    // Only the request row: read the time after acquiring UPDATE, just like acceptance. A decision that
    // waited beyond expiry must not turn an expired request back into a rejected one.
    public async Task RejectAsync(
        Guid restaurantId,
        Guid id,
        OnlineRejectInput input,
        CancellationToken ct
    )
    {
        OnlineRejectReason? reason = null;
        if (input.Reason is not null)
        {
            if (!ApiEnum.TryParse(input.Reason, out OnlineRejectReason parsed))
                throw ApiException.Validation(
                    "Choose a listed reason.",
                    "reason",
                    "Invalid reason."
                );
            reason = parsed;
        }
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var request =
            await RowLocks.OnlineRequestAsync(db, restaurantId, id, RowLock.Update, ct)
            ?? throw OnlineErrors.RequestMissing();
        if (
            reason is OnlineRejectReason.OutOfRange or OnlineRejectReason.BelowMinOrder
            && request.Fulfillment != OnlineFulfillment.Delivery
        )
            throw ApiException.Validation(
                "Out of range and below the minimum order apply to delivery only.",
                "reason",
                "Delivery only."
            );
        var now = clock.GetUtcNow().UtcDateTime;
        if (OnlineRequestState.Phase(request, now) != OnlineRequestPhase.Waiting)
            throw OnlineErrors.RequestChanged();
        var rejected = await db
            .OnlineRequests.Where(r => r.Id == id)
            .Waiting(restaurantId, now)
            .ExecuteUpdateAsync(
                u =>
                    u.SetProperty(r => r.RejectedAt, now)
                        .SetProperty(r => r.RejectReason, reason)
                        .SetProperty(r => r.BrowserKey, (string?)null)
                        .SetProperty(r => r.IpKey, (string?)null),
                ct
            );
        if (rejected != 1)
            throw OnlineErrors.RequestChanged();
        await transaction.CommitAsync(ct);
        // Rejection never calls Stripe: the settlement releases the hold.
        if (request.PaymentMethod == OnlinePaymentMethod.Online)
            settlement.Wake();
    }

    // Through the bill summaries, so the amount to collect is the bill's own.
    private async Task<OnlineActiveOrderResponse[]> ActiveOrdersAsync(
        Guid restaurantId,
        Guid? sessionId,
        CancellationToken ct
    ) =>
        (
            await SessionSummaries
                .Project(
                    db.DiningSessions.AsNoTracking()
                        .Where(s =>
                            s.RestaurantId == restaurantId
                            && s.Status == DiningSessionStatus.Active
                            && s.Channel != SessionChannel.DineIn
                            && s.OnlineRequest != null
                            && (sessionId == null || s.Id == sessionId)
                        )
                        .OrderBy(s => s.OpenedAt)
                        .ThenBy(s => s.Id)
                )
                .ToArrayAsync(ct)
        )
            .Select(bill => OnlineActiveOrderResponse.From(bill, clock.GetUtcNow().UtcDateTime))
            .ToArray();
}
