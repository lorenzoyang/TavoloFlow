using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Payments;

// A payment page or payment intent in the restaurant's Stripe account.
public sealed record StripePaymentReference(string? PaymentIntentId, string CheckoutSessionId);

// Online payments whose money is still in play at Stripe (design §17.2): the payment page or hold of a
// request neither accepted nor settled (awaiting payment, waiting for staff, or ended and not yet
// released), an open prepaid order, and a closed one still owed a refund. While any exists the platform
// can neither disconnect Stripe nor delete the restaurant, and a new key must read one of them to prove
// it belongs to the same Stripe account: without the account's key the settlement could never release
// or refund them. A request whose payment page was never stored is not one: no money can reach it, and
// OnlinePayments stores a page only while the key that made it is still connected. Each query reads only
// a partial index of open rows.
public static class PendingPayments
{
    // One pending payment, preferring one whose payment intent exists; null when nothing is pending.
    public static async Task<StripePaymentReference?> FirstAsync(
        ApplicationDbContext db,
        Guid restaurantId,
        CancellationToken ct
    )
    {
        // ix_online_requests_unsettled
        var requests = db
            .OnlineRequests.Where(r =>
                r.RestaurantId == restaurantId
                && r.PaymentMethod == OnlinePaymentMethod.Online
                && r.AcceptedAt == null
                && r.PaymentSettledAt == null
                && r.CheckoutSessionId != null
            )
            .Select(r => new { r.PaymentIntentId, r.CheckoutSessionId });
        // ix_dining_sessions_active
        var open = db
            .DiningSessions.Where(s =>
                s.RestaurantId == restaurantId
                && s.Status == DiningSessionStatus.Active
                && s.OnlinePaidCents != null
            )
            .Select(s => new
            {
                s.OnlineRequest!.PaymentIntentId,
                s.OnlineRequest.CheckoutSessionId,
            });
        // ix_dining_sessions_refund_due
        var refunds = db
            .DiningSessions.Where(s =>
                s.RestaurantId == restaurantId && s.RefundDueCents > 0 && s.RefundedAt == null
            )
            .Select(s => new
            {
                s.OnlineRequest!.PaymentIntentId,
                s.OnlineRequest.CheckoutSessionId,
            });
        var first = await requests
            .Concat(open)
            .Concat(refunds)
            .AsNoTracking()
            .OrderBy(p => p.PaymentIntentId == null)
            .FirstOrDefaultAsync(ct);
        return first is null ? null : new(first.PaymentIntentId, first.CheckoutSessionId!);
    }
}
