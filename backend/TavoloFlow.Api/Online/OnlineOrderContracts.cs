using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Menus;
using TavoloFlow.Api.Ordering;

namespace TavoloFlow.Api.Online;

// The anonymous online menu at /r/{slug}. PublicPhone is shown whenever it is set; Status comes from
// OnlineAvailability and NextOpensAt only accompanies CLOSED_HOURS and SCHEDULED_ONLY. With delivery on,
// checkout offers it and shows the optional note in the customer's language and the fee bands, nearest
// first (never the restaurant's coordinates); a delivery order's dishes, after the coupon, must reach
// the minimum OnlineDelivery.MinOrderCents takes from the bands.
public sealed record OnlineMenuRestaurantResponse(
    Guid Id,
    string Name,
    string CurrencyCode,
    string DefaultLanguage,
    string Theme,
    // The holiday decorating the menu today (Menus/Holidays.cs), or null.
    string? Holiday,
    string? PublicPhone,
    bool DeliveryEnabled,
    string? DeliveryNoteZh,
    string? DeliveryNoteIt,
    string? DeliveryNoteEn,
    DeliveryTierResponse[] DeliveryTiers,
    bool DeliveryAutoQuote,
    bool DineInEnabled
);

public sealed record OnlineMenuResponse(
    OnlineMenuRestaurantResponse Restaurant,
    string Status,
    DateTime? NextOpensAt,
    PublicMenuContent Menu,
    TurnstilePublicConfiguration? Turnstile,
    DateTime[]? PickupTimes,
    OnlinePickupCalendar? PickupCalendar,
    OnlineMenuPaymentResponse Payment,
    // Only with SCHEDULED_ONLY: the latest a reservation placed now is confirmed, ten minutes after the
    // opening.
    DateTime? ConfirmBy
);

// How customers may pay (OnlinePaymentOptions): Mode is OFFLINE_ONLY, ONLINE_ONLY or EITHER, and
// PrepayScheduledPickup matters only with EITHER. TestMode marks a Stripe test-mode connection, whose
// payments are never real.
public sealed record OnlineMenuPaymentResponse(
    string Mode,
    bool PrepayScheduledPickup,
    bool TestMode
);

public sealed record TurnstilePublicConfiguration(string SiteKey);

// Items use the QR order line format; Fulfillment is PICKUP or DELIVERY. The address and notes are
// for delivery only. Coupon is null without one; DeliveryQuote is null for pickup and for a delivery
// whose fee the restaurant confirms on acceptance. PaymentMethod is OFFLINE (also when left out, for
// pages loaded before online payment) or ONLINE, which needs Language (zh, it or en) for the payment page.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineRequestInput(
    [Required] Guid? ClientRequestId,
    string? Fulfillment,
    string? CustomerName,
    string? CustomerPhone,
    string? DeliveryAddress,
    string? DeliveryNotes,
    OrderLineInput?[]? Items,
    OnlineRequestCouponInput? Coupon,
    OnlineRequestDeliveryQuoteInput? DeliveryQuote,
    string? TurnstileToken = null,
    DateTimeOffset? RequestedPickupAt = null,
    string? PaymentMethod = null,
    string? Language = null
);

// The signed road distance for this address and the final fee shown at checkout, which submission
// recomputes from the current band and the verified discounted dishes.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineRequestDeliveryQuoteInput(
    [Required] string? Quote,
    [Required] long? FeeCents
);

// Checkout asks for a delivery fee with the address as the customer typed it.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DeliveryQuoteInput([Required] string? Address);

// QUOTED carries the town the address was found in, the road distance, the band's base fee and the signed
// quote to send with the order; OUT_OF_RANGE is beyond the farthest band; UNKNOWN means no automatic
// quote (not found precisely enough, the service or a limit unavailable, or no automatic quotes here),
// so checkout shows the price list and the restaurant confirms the fee.
public sealed record DeliveryQuoteResponse(
    string Result,
    string? Town = null,
    int? DistanceMeters = null,
    long? FeeCents = null,
    string? Quote = null
)
{
    public const string Quoted = "QUOTED";
    public const string OutOfRange = "OUT_OF_RANGE";
    public const string Unknown = "UNKNOWN";
}

// The coupon the customer saw at checkout. PercentOff is the confirmed percentage, like a line's expected
// price: a coupon deleted and created again with another percentage is refused rather than applied.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record OnlineRequestCouponInput([Required] string? Code, [Required] int? PercentOff);

// A usable coupon at checkout, before the order is placed.
public sealed record OnlineCouponPreviewResponse(string Code, int PercentOff);

// A coupon applied to an order: DiscountCents is PercentOff of the dishes still charged, rounded down.
public sealed record CouponDiscountResponse(string Code, int PercentOff, long DiscountCents)
{
    public static CouponDiscountResponse? For(string? code, int? percentOff, long itemsCents) =>
        code is not null && percentOff is { } percent
            ? new(code, percent, OnlineCoupons.DiscountCents(itemsCents, percent))
            : null;
}

// The first submission and every repeat of it return the same values, except for online payment, where
// ExpiresAt moves to the staff decision deadline and PaymentStatus follows the payment:
// AWAITING (payment not confirmed yet), AUTHORIZED (the hold is placed; the request waits for staff
// or has ended) or LAPSED (the payment page lapsed unpaid). PaymentUrl is Stripe's payment page, only in
// a submission's answer while it is AWAITING. Offline requests have neither.
public sealed record OnlineSubmissionResponse(string StatusToken, int Number, DateTime ExpiresAt)
{
    public const string Awaiting = "AWAITING";
    public const string Authorized = "AUTHORIZED";
    public const string Lapsed = "LAPSED";

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public DateTime? RequestedPickupAt { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PaymentStatus { get; init; }

    // After the payment window, wait for the outcome without offering to pay again.
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PaymentVerifying { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PaymentUrl { get; init; }
}

// Pending is this browser's request waiting for staff, which blocks another submission. AwaitingPayment
// is its latest submission while that one's online payment is not done yet (a newer submission
// supersedes older unpaid ones). A payment being verified has no payment link.
public sealed record OnlineOrderingContextResponse(
    OnlineSubmissionResponse? Pending,
    OnlineSubmissionResponse? AwaitingPayment
);

// The status page's return check: Stripe's payment page while the request still awaits its payment,
// otherwise null (paid, lapsed, decided or offline).
public sealed record OnlinePaymentCheckResponse(string? PaymentUrl);

public sealed record OnlineSubmission(OnlineSubmissionResponse Response, bool Created);

// Id lets the page reuse the customer's language choice for this restaurant.
public sealed record OnlineOrderRestaurantResponse(
    Guid Id,
    string Name,
    string? Slug,
    string CurrencyCode,
    string DefaultLanguage,
    string Theme,
    string? PublicPhone,
    bool DineInEnabled
);

// Status is null before acceptance (the line is the submitted snapshot), then NEW, READY or CANCELLED.
public sealed record OnlineOrderLineResponse(
    string? ItemCode,
    string? NameZh,
    string? NameIt,
    string? NameEn,
    long UnitPriceCents,
    int Quantity,
    string? Remark,
    OrderLineOptionResponse[] Options,
    string? Status
)
{
    // The submitted lines, before acceptance.
    public static OnlineOrderLineResponse[] ForSnapshot(IEnumerable<OrderLineSnapshot> lines) =>
        lines
            .Select(line => new OnlineOrderLineResponse(
                line.ItemCode,
                line.NameZh,
                line.NameIt,
                line.NameEn,
                line.UnitPriceCents,
                line.Quantity,
                line.Remark,
                OrderLineOptionResponse.ForOptions(line.Options),
                null
            ))
            .ToArray();
}

// An online payment as the customer's status page shows it: AmountCents is held, then captured on
// acceptance; Authorized says whether the hold is placed and Captured whether it was charged. Released
// says the hold of an order that did not go ahead is gone without a charge. RefundCents is what goes
// back to the card: once the accepted order closed, the payment less the final bill (0 when nothing
// goes back), or the whole capture of an order that never came to exist; null otherwise. Refunded
// says Stripe accepted that refund. TestMode marks a Stripe test-mode connection.
public sealed record OnlineOrderPaymentResponse(
    long AmountCents,
    bool Authorized,
    bool Captured,
    bool TestMode,
    bool Released = false,
    long? RefundCents = null,
    bool Refunded = false
);

// The customer's status page. Phase is AWAITING_PAYMENT, WAITING, EXPIRED, REJECTED or ACCEPTED
// (OnlineRequestState); Payment is null for offline requests.
// SessionStatus and CloseReason exist once accepted. DeliveryFeeCents is the quoted fee before
// acceptance (null when the restaurant confirms it), then the session's. TotalAmountCents is the
// submitted item total less the coupon plus any quoted fee before acceptance, then the session's bill
// amount (with the fee while it counts). It never contains the phone, the address or request IDs.
public sealed record OnlineOrderStatusResponse(
    OnlineOrderRestaurantResponse Restaurant,
    int Number,
    string? CustomerName,
    string Fulfillment,
    DateTime SubmittedAt,
    DateTime ExpiresAt,
    string Phase,
    string? RejectReason,
    DateTime? EstimatedAt,
    string? SessionStatus,
    string? CloseReason,
    OnlineOrderLineResponse[] Items,
    CouponDiscountResponse? Coupon,
    long? DeliveryFeeCents,
    long TotalAmountCents,
    DateTime? RequestedPickupAt,
    bool AwaitingPreparation,
    bool PickupTimeReached,
    string? ReservationCancelReason,
    OnlineOrderPaymentResponse? Payment
)
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool PaymentVerifying { get; init; }
}
