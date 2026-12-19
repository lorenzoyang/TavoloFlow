namespace TavoloFlow.Api.Entities;

// One delivery fee band: up to MaxMeters of road distance from the restaurant, FeeCents (0 for free).
// A restaurant has at most eight, saved together; the farthest one is the delivery limit. Both optional
// amounts compare a delivery order's dishes after its coupon, never the fee: MinOrderCents is the least
// they may come to, and from FreeDeliveryMinCents, which must be higher, the band delivers for free.
public sealed class DeliveryTier
{
    public Guid RestaurantId { get; set; }
    public int MaxMeters { get; set; }
    public long FeeCents { get; set; }
    public long? MinOrderCents { get; set; }
    public long? FreeDeliveryMinCents { get; set; }
    public Restaurant Restaurant { get; set; } = null!;
}
