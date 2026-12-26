using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;

namespace TavoloFlow.Api.Payments;

// Gives customers their money back (design §17.7). Staff actions call Stripe only to capture on
// acceptance; everything else happens here, outside any transaction, with the restaurant's own key:
//   1. An online payment's request that ended without acceptance (rejected or expired): a hold is
//      released, a capture whose acceptance failed is refunded in full, and a request never paid needs
//      nothing. Then payment_settled_at marks it done.
//   2. A closed session with a refund due (paid less the final bill): the rest of it is refunded, then
//      refunded_at marks it done.
// Each round takes the restaurants with work, up to BatchSize rows of each rule per restaurant, so one
// restaurant's backlog or refused key never holds the others back. Failed rows stay due for a later
// pass; a refused key (StripeAccess marks the connection failed) skips the restaurant's other rows.
// Every Stripe write carries an idempotency key, and refunds first read what the charge already gave
// back (dashboard refunds included), so a lost answer or a repeated round never pays twice.
public sealed class StripeSettlement(
    ApplicationDbContext db,
    StripeClient stripe,
    StripeAccess access,
    OnlinePayments payments,
    SettlementProgress progress,
    TimeProvider clock,
    ILogger<StripeSettlement> logger
)
{
    public const int BatchSize = 50;

    public async Task RunOnceAsync(CancellationToken ct)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        var restaurants = await db
            .OnlineRequests.Unsettled(now)
            .Select(r => r.RestaurantId)
            .Union(RefundsDue().Select(s => s.RestaurantId))
            .ToHashSetAsync(ct);
        progress.KeepOnly(restaurants);
        foreach (var restaurantId in restaurants)
        {
            try
            {
                await SettleRestaurantAsync(restaurantId, ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(
                    "Payment settlement for restaurant {RestaurantId} failed: {Error}.",
                    restaurantId,
                    error.GetType().Name
                );
            }
        }
    }

    // Closed sessions still owing a refund (ix_dining_sessions_refund_due).
    private IQueryable<DiningSession> RefundsDue() =>
        db.DiningSessions.Where(s => s.RefundDueCents > 0 && s.RefundedAt == null);

    private async Task SettleRestaurantAsync(Guid restaurantId, CancellationToken ct)
    {
        var restaurant = new RestaurantRound(restaurantId, access);
        var requests = db
            .OnlineRequests.Unsettled(clock.GetUtcNow().UtcDateTime)
            .Where(r => r.RestaurantId == restaurantId)
            .Select(r => new SettlementProgress.Row { At = r.ExpiresAt, Id = r.Id });
        foreach (var row in await progress.Requests.NextAsync(restaurantId, requests, ct))
            if (!await TryAsync(() => SettleRequestAsync(restaurant, row.Id, ct)))
                return;
        var sessions = RefundsDue()
            .Where(s => s.RestaurantId == restaurantId)
            .Select(s => new SettlementProgress.Row { At = s.ClosedAt!.Value, Id = s.Id });
        foreach (var row in await progress.Refunds.NextAsync(restaurantId, sessions, ct))
            if (!await TryAsync(() => RefundSessionAsync(restaurant, row.Id, ct)))
                return;
    }

    // False once Stripe refused the key: the restaurant's other rows would fail the same way. Other
    // failures were logged by StripeClient and leave the row due for a later pass.
    private static async Task<bool> TryAsync(Func<Task> settle)
    {
        try
        {
            await settle();
        }
        catch (StripeException error) when (error.Failure == StripeFailure.KeyRefused)
        {
            return false;
        }
        catch (StripeException) { }
        return true;
    }

    private async Task SettleRequestAsync(RestaurantRound restaurant, Guid id, CancellationToken ct)
    {
        // Acceptance holds this row's UPDATE lock from its checks to its commit, and its capture happens
        // before. Waiting for the lock means an acceptance in progress has either created its order or
        // given up; once the request has ended it can never be accepted again, because acceptance reads
        // a later time. Without this, a capture just made for an order about to exist would be refunded.
        OnlineRequest? request;
        await using (var transaction = await db.Database.BeginTransactionAsync(ct))
        {
            request = await RowLocks.OnlineRequestAsync(db, restaurant.Id, id, RowLock.Update, ct);
            await transaction.CommitAsync(ct);
        }
        var now = clock.GetUtcNow().UtcDateTime;
        if (
            request is null
            || request.PaymentMethod != OnlinePaymentMethod.Online
            || request.PaymentSettledAt is not null
            || OnlineRequestState.Phase(request, now)
                is not (OnlineRequestPhase.Expired or OnlineRequestPhase.Rejected)
        )
            return;

        if (request.AuthorizedAt is null)
        {
            // Never paid. Without a payment page the customer never had a way to pay.
            if (request.CheckoutSessionId is { } checkoutId)
            {
                if (await restaurant.ConnectionAsync(ct) is not { } connection)
                    return;
                var checkout = await access.CallAsync(
                    connection,
                    key => stripe.GetCheckoutAsync(key, checkoutId, restaurant.Id, ct)
                );
                // Stripe lapses a page shortly after its expiry; until then it can still be paid.
                if (checkout.Status == StripeClient.CheckoutOpen)
                    return;
                // Paid after all, and the notice was lost: record the hold like the webhook would. A
                // hold past its deadline or found after shutdown stays expired for settlement.
                if (
                    checkout.Status == StripeClient.CheckoutComplete
                    && checkout.PaymentIntent?.Status != StripeClient.CanceledStatus
                )
                {
                    await payments.RecordAsync(restaurant.Id, id, checkout, ct);
                    return;
                }
            }
            await MarkSettledAsync(id, now, ct);
            return;
        }

        if (await restaurant.ConnectionAsync(ct) is not { } held)
            return;
        var intentId = request.PaymentIntentId!;
        var intent = await access.CallAsync(
            held,
            key => stripe.GetPaymentIntentAsync(key, intentId, restaurant.Id, ct)
        );
        switch (intent.Status)
        {
            case StripeClient.RequiresCapture:
                var released = await access.CallAsync(
                    held,
                    key => stripe.CancelAsync(key, intentId, id, restaurant.Id, ct)
                );
                if (released.Status != StripeClient.CanceledStatus)
                {
                    Postpone(restaurant.Id, "hold release", released.Status);
                    return;
                }
                break;
            case StripeClient.CapturedStatus:
                // Acceptance captured, then failed and the request ended: no order exists, so the
                // whole capture goes back. Recording the capture first lets the status page say "will
                // be refunded" instead of "will be released" while the refund is retried.
                await db
                    .OnlineRequests.Where(r => r.Id == id && r.CapturedAt == null)
                    .ExecuteUpdateAsync(u => u.SetProperty(r => r.CapturedAt, now), ct);
                if (
                    !await RefundRestAsync(
                        held,
                        intent,
                        request.PaymentAmountCents!.Value,
                        id,
                        restaurant.Id,
                        ct
                    )
                )
                    return;
                break;
            case StripeClient.CanceledStatus:
                // Released already: by an earlier round whose answer was lost, by the restaurant in
                // Stripe's dashboard, or by Stripe itself after seven days.
                break;
            default:
                Postpone(restaurant.Id, "hold check", intent.Status);
                return;
        }
        await MarkSettledAsync(id, now, ct);
    }

    // Only while the request is still ended and unaccepted at this time: a hold recorded meanwhile moves
    // the expiry of a request that was never paid, and the next round decides again.
    private Task MarkSettledAsync(Guid id, DateTime now, CancellationToken ct) =>
        db
            .OnlineRequests.Unsettled(now)
            .Where(r => r.Id == id)
            .ExecuteUpdateAsync(u => u.SetProperty(r => r.PaymentSettledAt, now), ct);

    private async Task RefundSessionAsync(RestaurantRound restaurant, Guid id, CancellationToken ct)
    {
        var session = await db
            .DiningSessions.AsNoTracking()
            .Where(s => s.RestaurantId == restaurant.Id && s.Id == id)
            .Select(s => new
            {
                s.RefundDueCents,
                s.RefundedAt,
                s.ClosedAt,
                IntentId = s.OnlineRequest == null ? null : s.OnlineRequest.PaymentIntentId,
            })
            .SingleOrDefaultAsync(ct);
        if (
            session is not { RefundDueCents: > 0, RefundedAt: null, IntentId: { } intentId }
            || await restaurant.ConnectionAsync(ct) is not { } connection
        )
            return;
        var intent = await access.CallAsync(
            connection,
            key => stripe.GetPaymentIntentAsync(key, intentId, restaurant.Id, ct)
        );
        // A captured payment stays succeeded however much of it was refunded.
        if (intent.Status != StripeClient.CapturedStatus)
        {
            Postpone(restaurant.Id, "refund", intent.Status);
            return;
        }
        if (
            !await RefundRestAsync(
                connection,
                intent,
                session.RefundDueCents.Value,
                id,
                restaurant.Id,
                ct
            )
        )
            return;
        var now = clock.GetUtcNow().UtcDateTime;
        var refundedAt = session.ClosedAt is { } closed && closed > now ? closed : now;
        await db
            .DiningSessions.Where(s => s.Id == id && s.RefundedAt == null)
            .ExecuteUpdateAsync(u => u.SetProperty(s => s.RefundedAt, refundedAt), ct);
    }

    // Refunds what is still missing of the target: anything already refunded on the charge counts, so a
    // refund whose answer was lost, or one the restaurant made in Stripe's dashboard, is never repeated.
    // The idempotency key names the amount asked for.
    private async Task<bool> RefundRestAsync(
        StripeAccess.Connection connection,
        StripePaymentState intent,
        long targetCents,
        Guid owner,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        // A missing charge is not evidence that the restaurant hasn't already refunded part.
        if (
            intent.AmountRefunded is not { } refunded
            || intent.AmountReceived is not { } received
            || refunded < 0
            || refunded > received
            || targetCents > received
        )
        {
            Postpone(restaurantId, "refund", "unconfirmed charge amounts");
            return false;
        }
        var missing = targetCents - refunded;
        if (missing <= 0)
            return true;
        var accepted = await access.CallAsync(
            connection,
            key =>
                stripe.RefundAsync(key, intent.Id, missing, owner.ToString("D"), restaurantId, ct)
        );
        if (!accepted)
            Postpone(restaurantId, "refund", "not accepted");
        return accepted;
    }

    // Stripe's state names only; never amounts or IDs.
    private void Postpone(Guid restaurantId, string operation, string state) =>
        logger.LogWarning(
            "Stripe {Operation} for restaurant {RestaurantId} found the payment {State}; trying again later.",
            operation,
            restaurantId,
            state
        );

    // One restaurant's connection, read and decrypted at most once per round.
    private sealed class RestaurantRound(Guid id, StripeAccess access)
    {
        private bool loaded;
        private StripeAccess.Connection? connection;

        public Guid Id { get; } = id;

        public async Task<StripeAccess.Connection?> ConnectionAsync(CancellationToken ct)
        {
            if (!loaded)
            {
                connection = await access.ConnectionAsync(Id, ct);
                loaded = true;
            }
            return connection;
        }
    }
}

// The single worker creates a scope per round. Keep the two cursors between rounds so even a
// full batch of failures cannot hide later payments. A restart safely starts from the oldest.
public sealed class SettlementProgress
{
    internal sealed class Row
    {
        public DateTime At { get; init; }
        public Guid Id { get; init; }
    }

    internal sealed class Queue
    {
        private readonly Dictionary<Guid, Row> after = new();

        internal async Task<Row[]> NextAsync(
            Guid restaurantId,
            IQueryable<Row> due,
            CancellationToken ct
        )
        {
            if (after.Remove(restaurantId, out var last))
                due = due.Where(r =>
                    EF.Functions.GreaterThan(
                        ValueTuple.Create(r.At, r.Id),
                        ValueTuple.Create(last.At, last.Id)
                    )
                );

            var batch = await due.OrderBy(r => r.At)
                .ThenBy(r => r.Id)
                .Take(StripeSettlement.BatchSize + 1)
                .ToArrayAsync(ct);
            if (batch.Length <= StripeSettlement.BatchSize)
                return batch;
            after[restaurantId] = batch[^2];
            return batch[..^1];
        }

        internal void KeepOnly(HashSet<Guid> active)
        {
            foreach (var id in after.Keys)
                if (!active.Contains(id))
                    after.Remove(id);
        }
    }

    internal Queue Requests { get; } = new();
    internal Queue Refunds { get; } = new();

    internal void KeepOnly(HashSet<Guid> active)
    {
        Requests.KeepOnly(active);
        Refunds.KeepOnly(active);
    }
}
