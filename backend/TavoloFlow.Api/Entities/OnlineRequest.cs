namespace TavoloFlow.Api.Entities;

public enum OnlineFulfillment
{
    Pickup,
    Delivery,
}

// How the customer pays: at pickup or delivery, or online with a card hold placed at submission
// (Payments/OnlinePayments). Every request before online payment is OFFLINE.
public enum OnlinePaymentMethod
{
    Offline,
    Online,
}

public enum OnlineRejectReason
{
    SoldOut,
    Busy,
    Closing,

    // Delivery only.
    OutOfRange,
    BelowMinOrder,
}

// One online submission. It has no status column: accepted, rejected, waiting or expired follows from
// AcceptedAt, RejectedAt and ExpiresAt compared with the current time (Online/OnlineRequestState).
// Only acceptance creates the session, order and order items; expired and rejected requests never do.
public sealed class OnlineRequest
{
    public Guid Id { get; set; }
    public Guid RestaurantId { get; set; }
    public Guid ClientRequestId { get; set; }

    // Restaurant-scoped source digests, absent on requests predating source limits. Acceptance and
    // rejection clear them; an expired request keeps them until the 30-day contact cleanup.
    public string? BrowserKey { get; set; }
    public string? IpKey { get; set; }

    // A random secret: the customer's status page link /o/{token}.
    public required string StatusToken { get; set; }

    // The restaurant's local date at submission and that day's number, shared by pickup and delivery.
    public DateOnly BusinessDate { get; set; }
    public int Number { get; set; }
    public OnlineFulfillment Fulfillment { get; set; }

    // Required at submission and cleared after 30 days; the address and notes are delivery only.
    public string? CustomerName { get; set; }
    public string? CustomerPhone { get; set; }
    public string? DeliveryAddress { get; set; }
    public string? DeliveryNotes { get; set; }

    // An automatic quote the customer accepted: the band's fee and the road distance, both set or both
    // null, delivery only. Acceptance keeps the fee; null means whoever accepts picks the band.
    public long? DeliveryFeeCents { get; set; }
    public int? DeliveryDistanceMeters { get; set; }

    public List<OrderLineSnapshot> Lines { get; set; } = [];
    public long ItemsTotalCents { get; set; }

    // The coupon as it was at submission, both set or both null. Not a foreign key: the owner may delete
    // the coupon later, and the bill keeps applying this percentage to the dishes still charged.
    public string? CouponCode { get; set; }
    public int? CouponPercentOff { get; set; }
    public required string DefaultLanguageSnapshot { get; set; }
    public DateTime? RequestedPickupAt { get; set; }
    public DateTime SubmittedAt { get; set; }

    // Waiting for staff until then. An online payment's request first waits for the customer to pay
    // until its payment page lapses; the hold then gives staff ten minutes from its authorization.
    public DateTime ExpiresAt { get; set; }

    // Online payment only: the amount held and later captured (the discounted dishes plus the quoted
    // delivery fee, which is the bill at acceptance) and the customer's language for the payment page.
    // Both come from this row whenever the page is created again with the same idempotency key.
    public OnlinePaymentMethod PaymentMethod { get; set; }
    public long? PaymentAmountCents { get; set; }
    public string? PaymentLanguage { get; set; }
    public string? CheckoutSessionId { get; set; }

    // Written together when the card hold is confirmed with Stripe (webhook or the return check). Staff
    // see an online payment's request only from then on.
    public string? PaymentIntentId { get; set; }
    public DateTime? AuthorizedAt { get; set; }

    // When the server learned that the hold was captured: written with acceptance, which captures before
    // it creates the order, or by the settlement when a capture produced no order.
    public DateTime? CapturedAt { get; set; }

    // An online payment's request that ended without acceptance (rejected, expired, or never paid) once
    // the settlement finished with it: the hold released, a capture refunded, or nothing to do.
    public DateTime? PaymentSettledAt { get; set; }

    // Written together on acceptance.
    public DateTime? AcceptedAt { get; set; }
    public DateTime? EstimatedAt { get; set; }
    public Guid? SessionId { get; set; }

    public DateTime? RejectedAt { get; set; }
    public OnlineRejectReason? RejectReason { get; set; }

    public Restaurant Restaurant { get; set; } = null!;
    public DiningSession? Session { get; set; }
}
