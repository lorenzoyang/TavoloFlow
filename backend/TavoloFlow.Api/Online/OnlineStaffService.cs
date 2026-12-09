using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Online;

// STAFF and OWNER decide on waiting online requests. Acceptance creates the ACTIVE session, its single
// order and the order items; from then on the kitchen, pass and bill treat it like any other session.
// Neither decision persists a pending marker in the browser: both are conditional on the request still
// waiting, so a repeat only gets ONLINE_REQUEST_CHANGED and the pending list shows what happened.
public sealed class OnlineStaffService(ApplicationDbContext db, TimeProvider clock)
{
    // The fixed estimated-time choices: ready to collect, or delivered.
    public static readonly int[] PickupMinutes = OnlinePickup.PreparationChoices;
    public static readonly int[] DeliveryMinutes = [30, 45, 60, 90];

    // The most urgent first: the soonest to expire, because a prepaid request's ten minutes start at its
    // authorization rather than its submission. The waiting cap and the ten-minute window keep this small,
    // so it has no paging and no limit: a limit could hide a request until it expires unseen.
    public async Task<OnlinePendingPage> PendingAsync(Guid restaurantId, CancellationToken ct)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var rows = await db
            .OnlineRequests.AsNoTracking()
            .Waiting(restaurantId, now)
            .OrderBy(r => r.ExpiresAt)
            .ThenBy(r => r.Id)
            .ToArrayAsync(ct);
        // The banner polls this on every staff page, so the bands are read only when someone needs them.
        OnlinePendingDelivery? delivery = null;
        if (rows.Any(r => r.Fulfillment == OnlineFulfillment.Delivery))
        {
            var origin = await db
                .Restaurants.AsNoTracking()
                .Where(r => r.Id == restaurantId)
                .Select(r => new { r.DeliveryOriginLat, r.DeliveryOriginLng })
                .SingleAsync(ct);
            delivery = new(
                origin.DeliveryOriginLat,
                origin.DeliveryOriginLng,
                await OnlineDelivery.TiersAsync(db, restaurantId, ct)
            );
        }
        OnlineSlot[] hours = [];
        TimeZoneInfo? zone = null;
        if (rows.Any(r => r.RequestedPickupAt is not null))
        {
            var timeZone = await db
                .Restaurants.Where(r => r.Id == restaurantId)
                .Select(r => r.TimeZone)
                .SingleAsync(ct);
            zone = TimeZoneInfo.FindSystemTimeZoneById(timeZone);
            hours = await OnlineAvailability.HoursAsync(db, restaurantId, ct);
        }
        var items = rows.Select(r =>
                OnlinePendingRequestResponse.From(
                    r,
                    r.RequestedPickupAt is { } pickup
                        ? PickupMinutes
                            .Where(minutes =>
                                OnlinePickup.PreparationStart(hours, zone!, pickup, minutes, now)
                                    is not null
                            )
                            .ToArray()
                        : null
                )
            )
            .ToArray();
        return new(items, now, delivery);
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
    public async Task<OnlineActiveOrderResponse> AcceptAsync(
        Guid restaurantId,
        Guid id,
        OnlineAcceptInput input,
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
        if (OnlineRequestState.Phase(request, now) != OnlineRequestPhase.Waiting)
            throw OnlineErrors.RequestChanged();
        // Like opening a table: a suspended restaurant starts no new work.
        if (restaurant.ServiceStatus != RestaurantServiceStatus.Active)
            throw OnlineErrors.Suspended();
        var delivery = request.Fulfillment == OnlineFulfillment.Delivery;
        var choices = delivery ? DeliveryMinutes : PickupMinutes;
        if (input.EstimatedMinutes is not { } minutes || !choices.Contains(minutes))
            throw ApiException.Validation(
                $"Choose {string.Join(", ", choices)} minutes.",
                "estimatedMinutes",
                "Invalid time."
            );
        DateTime? kitchenStartsAt = null;
        if (request.RequestedPickupAt is { } pickup)
        {
            var hours = await OnlineAvailability.HoursAsync(db, restaurantId, ct);
            var zone = TimeZoneInfo.FindSystemTimeZoneById(restaurant.TimeZone);
            kitchenStartsAt =
                OnlinePickup.PreparationStart(hours, zone, pickup, minutes, now)
                ?? throw OnlineErrors.PickupPrepTimeUnavailable();
        }
        var estimatedAt = request.RequestedPickupAt ?? now.AddMinutes(minutes);
        var fee = await DeliveryFeeAsync(request, input, ct);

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
            Channel = delivery ? SessionChannel.Delivery : SessionChannel.Pickup,
            DeliveryFeeCents = fee,
            OpenedAt = now,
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
            KitchenStartsAt = kitchenStartsAt,
        };
        foreach (var line in request.Lines)
            order.Items.Add(line.ToOrderItem(restaurantId, existing.Contains(line.MenuItemId)));
        db.DiningSessions.Add(session);
        db.Orders.Add(order);
        await db.SaveChangesAsync(ct);
        // A decided request no longer occupies a waiting slot, so its source digests have no use;
        // rejection clears them too.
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
                        .SetProperty(r => r.EstimatedAt, estimatedAt)
                        .SetProperty(r => r.SessionId, session.Id)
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
        var tiers = await OnlineDelivery.TiersAsync(db, request.RestaurantId, ct);
        if (maxMeters is null && tiers.All(tier => tier.FreeDeliveryMinCents is null))
            return cents;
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
            reason == OnlineRejectReason.OutOfRange
            && request.Fulfillment != OnlineFulfillment.Delivery
        )
            throw ApiException.Validation(
                "Out of range applies to delivery only.",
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
