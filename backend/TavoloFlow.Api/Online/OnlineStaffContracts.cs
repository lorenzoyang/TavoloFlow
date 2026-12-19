using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using TavoloFlow.Api.Common;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Online;

// EstimatedMinutes is one of the fixed choices for the request's fulfillment (pickup: 10/20/30/45,
// delivery: 30/45/60/90). For manual delivery, send the current band's upper distance and the fee
// shown to staff. Legacy clients can send just the fee when there are no free-delivery thresholds.
// Pickup and already quoted deliveries take neither field.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineAcceptInput(
    [Required] int? EstimatedMinutes,
    long? DeliveryFeeCents = null,
    int? DeliveryTierMaxMeters = null
);

// The reason is optional; OUT_OF_RANGE and BELOW_MIN_ORDER are for delivery only.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineRejectInput(
    [RegularExpression("^(SOLD_OUT|BUSY|CLOSING|OUT_OF_RANGE|BELOW_MIN_ORDER)$")] string? Reason
);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineCancelReservationInput(string? Reason);

// One request waiting for staff, with everything needed to decide: contact, address and the submitted lines.
public sealed record OnlinePendingRequestResponse(
    Guid Id,
    int Number,
    string Fulfillment,
    string? CustomerName,
    string? CustomerPhone,
    string? DeliveryAddress,
    string? DeliveryNotes,
    DateTime SubmittedAt,
    DateTime ExpiresAt,
    string DefaultLanguage,
    OnlineOrderLineResponse[] Items,
    long ItemsTotalCents,
    // ItemsTotalCents is before the coupon; the discount comes off it, and acceptance adds any fee.
    CouponDiscountResponse? Coupon,
    // Both set when the customer accepted an automatic quote, which acceptance keeps; both null when
    // whoever accepts picks the band.
    long? DeliveryFeeCents,
    int? DeliveryDistanceMeters,
    DateTime? RequestedPickupAt,
    int[]? AvailablePreparationMinutes,
    // Paid online: the card hold is placed, and acceptance captures HeldCents, the whole hold.
    bool Paid,
    long? HeldCents
)
{
    public static OnlinePendingRequestResponse From(OnlineRequest request, int[]? minutes) =>
        new(
            request.Id,
            request.Number,
            ApiEnum.Text(request.Fulfillment),
            request.CustomerName,
            request.CustomerPhone,
            request.DeliveryAddress,
            request.DeliveryNotes,
            request.SubmittedAt,
            request.ExpiresAt,
            request.DefaultLanguageSnapshot,
            OnlineOrderLineResponse.ForSnapshot(request.Lines),
            request.ItemsTotalCents,
            CouponDiscountResponse.For(
                request.CouponCode,
                request.CouponPercentOff,
                request.ItemsTotalCents
            ),
            request.DeliveryFeeCents,
            request.DeliveryDistanceMeters,
            request.RequestedPickupAt,
            minutes,
            request.AuthorizedAt is not null,
            request.AuthorizedAt is not null ? request.PaymentAmountCents : null
        );
}

// Now is the server's clock, so the page shows waiting and remaining time without trusting the device clock.
// Delivery is set while a delivery request waits: whoever accepts picks one of the restaurant's current
// fee bands, judging the distance on a route drawn from its coordinates.
public sealed record OnlinePendingPage(
    OnlinePendingRequestResponse[] Items,
    DateTime Now,
    OnlinePendingDelivery? Delivery
);

public sealed record OnlinePendingDelivery(
    decimal? OriginLat,
    decimal? OriginLng,
    DeliveryTierResponse[] Tiers
);

// An accepted online order whose session is still ACTIVE: the only place STAFF see the customer's phone
// and address after acceptance, and the amount a rider collects. Built from the session's bill summary,
// so the amount follows the bill's single rule. Progress comes from the item counts (lines, not
// portions); an online session is opened at its acceptance.
public sealed record OnlineActiveOrderResponse(
    Guid SessionId,
    int Number,
    string Channel,
    string? CustomerName,
    string? CustomerPhone,
    string? DeliveryAddress,
    string? DeliveryNotes,
    DateTime AcceptedAt,
    DateTime EstimatedAt,
    int ItemCount,
    int NewItemCount,
    int ReadyItemCount,
    CouponDiscountResponse? Coupon,
    long? DeliveryFeeCents,
    long TotalAmountCents,
    DateTime? RequestedPickupAt,
    DateTime? KitchenStartsAt,
    bool AwaitingPreparation,
    // Set when the customer paid online: the rider collects nothing.
    long? PaidCents
)
{
    public static OnlineActiveOrderResponse From(BillSummaryResponse bill, DateTime now)
    {
        var online =
            bill.Online
            ?? throw new InvalidOperationException("An online order's bill names its request.");
        return new(
            bill.SessionId,
            online.Number,
            bill.Channel,
            online.CustomerName,
            online.CustomerPhone,
            online.DeliveryAddress,
            online.DeliveryNotes,
            bill.OpenedAt,
            online.EstimatedAt,
            bill.ItemCount,
            bill.NewItemCount,
            bill.ItemCount - bill.NewItemCount - bill.CancelledItemCount,
            online.Coupon,
            bill.DeliveryFeeCents,
            bill.TotalAmountCents,
            online.RequestedPickupAt,
            online.KitchenStartsAt,
            online.KitchenStartsAt > now,
            online.Payment?.PaidCents
        );
    }
}

public sealed record OnlineActivePage(OnlineActiveOrderResponse[] Items);

// A request staff saw that ended without acceptance in the last 24 hours, so a late notification tap still
// finds it and staff can call the customer back. Read only. Outcome is EXPIRED or REJECTED; EndedAt is the
// rejection time, otherwise the expiry. AmountCents is the dishes after the coupon plus any quoted fee.
public sealed record OnlineNotAcceptedResponse(
    Guid Id,
    int Number,
    string Fulfillment,
    string Outcome,
    string? RejectReason,
    string? CustomerName,
    string? CustomerPhone,
    DateTime SubmittedAt,
    DateTime EndedAt,
    DateTime? RequestedPickupAt,
    string DefaultLanguage,
    OnlineOrderLineResponse[] Items,
    long AmountCents,
    bool Paid
)
{
    public const string Expired = "EXPIRED";
    public const string Rejected = "REJECTED";

    public static OnlineNotAcceptedResponse From(OnlineRequest request)
    {
        var discount =
            CouponDiscountResponse
                .For(request.CouponCode, request.CouponPercentOff, request.ItemsTotalCents)
                ?.DiscountCents
            ?? 0;
        return new(
            request.Id,
            request.Number,
            ApiEnum.Text(request.Fulfillment),
            request.RejectedAt is null ? Expired : Rejected,
            request.RejectReason is { } reason ? ApiEnum.Text(reason) : null,
            request.CustomerName,
            request.CustomerPhone,
            request.SubmittedAt,
            request.RejectedAt ?? request.ExpiresAt,
            request.RequestedPickupAt,
            request.DefaultLanguageSnapshot,
            OnlineOrderLineResponse.ForSnapshot(request.Lines),
            request.ItemsTotalCents - discount + (request.DeliveryFeeCents ?? 0),
            request.AuthorizedAt is not null
        );
    }
}

public sealed record OnlineNotAcceptedPage(OnlineNotAcceptedResponse[] Items, DateTime Now);

// How kitchen and pass screens name an online order: never the phone or the address.
public sealed record OnlineTicketResponse(
    int Number,
    string? CustomerName,
    DateTime EstimatedAt,
    DateTime? RequestedPickupAt = null
)
{
    public static OnlineTicketResponse? For(DiningSession session) =>
        session.OnlineRequest is { } request
            ? new(
                request.Number,
                request.CustomerName,
                request.EstimatedAt!.Value,
                request.RequestedPickupAt
            )
            : null;
}

// The bill adds the phone, so the owner can call a customer who has not come, and for delivery the
// address and doorbell notes. Coupon is the one used at submission, with its discount on the dishes
// still charged; the bill's TotalAmountCents already takes it off. Payment is set when the customer paid
// online: nothing is left to collect.
public sealed record OnlineBillResponse(
    int Number,
    string? CustomerName,
    string? CustomerPhone,
    DateTime EstimatedAt,
    string? DeliveryAddress,
    string? DeliveryNotes,
    CouponDiscountResponse? Coupon,
    DateTime? RequestedPickupAt = null,
    DateTime? KitchenStartsAt = null,
    OnlineBillPaymentResponse? Payment = null
);

// PaidCents was captured on acceptance and equals the bill then; the bill can only go down afterwards.
// RefundCents is null while the session is active; closure sets it to the payment less the final bill
// (0 when nothing goes back), and RefundedAt is when Stripe accepted that refund.
public sealed record OnlineBillPaymentResponse(
    long PaidCents,
    long? RefundCents = null,
    DateTime? RefundedAt = null
);
