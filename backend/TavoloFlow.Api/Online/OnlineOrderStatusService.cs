using System.Data;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Ordering;

namespace TavoloFlow.Api.Online;

// The customer's status page /o/{token}. The secret token is the only credential.
public sealed class OnlineOrderStatusService(ApplicationDbContext db, TimeProvider clock)
{
    // The link answers until this long after the order ended, then returns ONLINE_ORDER_NOT_FOUND.
    public static readonly TimeSpan LinkLifetime = TimeSpan.FromHours(24);

    public async Task<OnlineOrderStatusResponse> ReadAsync(string token, CancellationToken ct)
    {
        if (token.Length > 128)
            throw OnlineErrors.OrderNotFound();
        await using var transaction = await db.Database.BeginTransactionAsync(
            IsolationLevel.RepeatableRead,
            ct
        );
        var request =
            await db
                .OnlineRequests.AsNoTracking()
                .Include(r => r.Restaurant)
                .Include(r => r.Session)
                .SingleOrDefaultAsync(r => r.StatusToken == token, ct)
            ?? throw OnlineErrors.OrderNotFound();
        var now = clock.GetUtcNow().UtcDateTime;
        BillSummaryResponse? bill = null;
        OnlineOrderLineResponse[] items;
        if (request.SessionId is { } sessionId)
        {
            // Accepted: the order items carry the kitchen's progress, and the session's bill the amount.
            bill = await SessionSummaries.ReadAsync(db, request.RestaurantId, sessionId, ct);
            var lines = await db
                .OrderItems.AsNoTracking()
                .Where(i =>
                    i.RestaurantId == request.RestaurantId && i.Order.DiningSessionId == sessionId
                )
                .OrderBy(i => i.Id)
                .ToArrayAsync(ct);
            items = lines
                .Select(i => new OnlineOrderLineResponse(
                    i.ItemCodeSnapshot,
                    i.NameZhSnapshot,
                    i.NameItSnapshot,
                    i.NameEnSnapshot,
                    i.UnitPriceCents,
                    i.Quantity,
                    i.Remark,
                    OrderLineOptionResponse.ForLine(i),
                    ApiEnum.Text(i.Status)
                ))
                .ToArray();
        }
        else
            items = OnlineOrderLineResponse.ForSnapshot(request.Lines);
        var testMode =
            request.PaymentMethod == OnlinePaymentMethod.Online
            && await db
                .StripeAccounts.Where(a => a.RestaurantId == request.RestaurantId)
                .Select(a => a.TestMode)
                .SingleOrDefaultAsync(ct);
        await transaction.CommitAsync(ct);
        if (
            OnlineRequestState.EndedAt(request, bill?.ClosedAt, now) is { } ended
            && now >= ended + LinkLifetime
        )
            throw OnlineErrors.OrderNotFound();
        var restaurant = request.Restaurant;
        var verifying = OnlineRequestState.PaymentVerifying(
            request.ExpiresAt,
            request.AuthorizedAt,
            request.CheckoutSessionId != null,
            request.PaymentSettledAt,
            now
        );
        var phase = verifying
            ? OnlineRequestPhase.AwaitingPayment
            : OnlineRequestState.Phase(request, now);
        // Before acceptance the coupon applies to the submitted total; afterwards the bill's own discount
        // follows the dishes still charged.
        var coupon = bill is null
            ? CouponDiscountResponse.For(
                request.CouponCode,
                request.CouponPercentOff,
                request.ItemsTotalCents
            )
            : bill.Online?.Coupon;
        return new(
            new(
                restaurant.Id,
                restaurant.Name,
                restaurant.Slug,
                restaurant.CurrencyCode,
                restaurant.DefaultLanguage,
                ApiEnum.Text(restaurant.Theme),
                restaurant.PublicPhone,
                restaurant.DineInEnabled
            ),
            request.Number,
            request.CustomerName,
            ApiEnum.Text(request.Fulfillment),
            request.SubmittedAt,
            request.ExpiresAt,
            ApiEnum.Text(phase),
            request.RejectReason is { } reason ? ApiEnum.Text(reason) : null,
            request.EstimatedAt,
            bill?.Status,
            bill?.CloseReason,
            items,
            coupon,
            bill is null ? request.DeliveryFeeCents : bill.DeliveryFeeCents,
            bill?.TotalAmountCents
                ?? request.ItemsTotalCents
                    - (coupon?.DiscountCents ?? 0)
                    + (request.DeliveryFeeCents ?? 0),
            request.RequestedPickupAt,
            bill?.ClosedAt is null && bill?.Online?.KitchenStartsAt > now,
            request.RequestedPickupAt <= now,
            request.Session?.ReservationCancelReason is { } cancelReason
                ? ApiEnum.Text(cancelReason)
                : null,
            request.PaymentAmountCents is { } held ? Payment(request, held, testMode) : null
        )
        {
            PaymentVerifying = verifying,
        };
    }

    // Before acceptance the settlement either released the hold or, when a failed acceptance had already
    // captured it, refunds the whole amount; afterwards the closed session says what goes back.
    private static OnlineOrderPaymentResponse Payment(
        OnlineRequest request,
        long held,
        bool testMode
    )
    {
        var authorized = request.AuthorizedAt is not null;
        var captured = request.CapturedAt is not null;
        if (request.Session is { } session)
            return new(
                held,
                authorized,
                captured,
                testMode,
                RefundCents: session.RefundDueCents,
                Refunded: session.RefundedAt is not null
            );
        var settled = request.PaymentSettledAt is not null;
        return new(
            held,
            authorized,
            captured,
            testMode,
            Released: authorized && !captured && settled,
            RefundCents: captured ? held : null,
            Refunded: captured && settled
        );
    }
}
