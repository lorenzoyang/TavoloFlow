using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Payments;

namespace TavoloFlow.Api.Data.Configurations;

internal sealed class StripeAccountConfiguration : IEntityTypeConfiguration<StripeAccount>
{
    public void Configure(EntityTypeBuilder<StripeAccount> builder)
    {
        builder.ToTable(
            "stripe_accounts",
            table =>
            {
                table.HasCheckConstraint(
                    "ck_stripe_account_last4",
                    "key_last4 ~ '^[A-Za-z0-9]{4}$'"
                );
                table.HasCheckConstraint(
                    "ck_stripe_account_webhook",
                    "(webhook_endpoint_id IS NULL AND webhook_secret_ciphertext IS NULL) OR "
                        + "(webhook_endpoint_id IS NOT NULL AND webhook_secret_ciphertext IS NOT NULL)"
                );
            }
        );
        builder.HasKey(account => account.RestaurantId);
        builder.Property(account => account.RestaurantId).HasColumnName("restaurant_id");
        builder
            .Property(account => account.RestrictedKeyCiphertext)
            .HasColumnName("restricted_key_ciphertext")
            .IsRequired();
        builder
            .Property(account => account.KeyLast4)
            .HasColumnName("key_last4")
            .HasMaxLength(4)
            .IsRequired();
        builder.Property(account => account.TestMode).HasColumnName("test_mode");
        builder
            .Property(account => account.WebhookEndpointId)
            .HasColumnName("webhook_endpoint_id")
            .HasMaxLength(StripeClient.MaxIdLength);
        builder
            .Property(account => account.WebhookSecretCiphertext)
            .HasColumnName("webhook_secret_ciphertext");
        builder
            .Property(account => account.ConnectedAt)
            .HasColumnName("connected_at")
            .HasColumnType("timestamptz");
        builder
            .Property(account => account.FailedAt)
            .HasColumnName("failed_at")
            .HasColumnType("timestamptz");
        builder
            .HasOne(account => account.Restaurant)
            .WithOne()
            .HasForeignKey<StripeAccount>(account => account.RestaurantId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
