using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;

namespace TavoloFlow.Api.Data.Configurations;

internal sealed class DeliveryTierConfiguration : IEntityTypeConfiguration<DeliveryTier>
{
    public void Configure(EntityTypeBuilder<DeliveryTier> builder)
    {
        builder.ToTable(
            "delivery_tiers",
            table =>
            {
                table.HasCheckConstraint(
                    "ck_delivery_tier_distance",
                    $"max_meters BETWEEN 1 AND {OnlineDelivery.MaxMeters}"
                );
                table.HasCheckConstraint(
                    "ck_delivery_tier_fee",
                    "fee_cents BETWEEN 0 AND 9007199254740991"
                );
                table.HasCheckConstraint(
                    "ck_delivery_tier_min_order",
                    "min_order_cents BETWEEN 1 AND 9007199254740991"
                );
                table.HasCheckConstraint(
                    "ck_delivery_tier_free_delivery_min",
                    "free_delivery_min_cents BETWEEN 1 AND 9007199254740991"
                );
                // At or below the minimum the band would always be free: its fee should be 0 instead.
                table.HasCheckConstraint(
                    "ck_delivery_tier_free_above_min",
                    "free_delivery_min_cents IS NULL OR min_order_cents IS NULL "
                        + "OR free_delivery_min_cents > min_order_cents"
                );
            }
        );
        builder.HasKey(tier => new { tier.RestaurantId, tier.MaxMeters });
        builder.Property(tier => tier.RestaurantId).HasColumnName("restaurant_id");
        builder.Property(tier => tier.MaxMeters).HasColumnName("max_meters");
        builder.Property(tier => tier.FeeCents).HasColumnName("fee_cents");
        builder.Property(tier => tier.MinOrderCents).HasColumnName("min_order_cents");
        builder
            .Property(tier => tier.FreeDeliveryMinCents)
            .HasColumnName("free_delivery_min_cents");
        builder
            .HasOne(tier => tier.Restaurant)
            .WithMany()
            .HasForeignKey(tier => tier.RestaurantId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
