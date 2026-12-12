using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using TavoloFlow.Api.Entities;

namespace TavoloFlow.Api.Data.Configurations;

internal sealed class DiningSessionConfiguration : IEntityTypeConfiguration<DiningSession>
{
    public void Configure(EntityTypeBuilder<DiningSession> builder)
    {
        builder.ToTable(
            "dining_sessions",
            table =>
            {
                table.HasCheckConstraint("ck_session_status", "status IN ('ACTIVE', 'CLOSED')");
                table.HasCheckConstraint(
                    "ck_session_channel",
                    "channel IN ('DINE_IN', 'PICKUP', 'DELIVERY')"
                );
                table.HasCheckConstraint("ck_session_bill_version", "bill_version > 0");
                // A dine-in visit keeps its table label; while active it also has its table and join code.
                table.HasCheckConstraint(
                    "ck_session_dine_in",
                    "channel <> 'DINE_IN' OR (table_label_snapshot IS NOT NULL AND "
                        + "(status <> 'ACTIVE' OR (table_id IS NOT NULL AND join_code_ciphertext IS NOT NULL)))"
                );
                // An online session never has a table, a table label or a join code.
                table.HasCheckConstraint(
                    "ck_session_online",
                    "channel = 'DINE_IN' OR (table_id IS NULL AND table_label_snapshot IS NULL AND join_code_ciphertext IS NULL)"
                );
                table.HasCheckConstraint(
                    "ck_session_close_reason",
                    "close_reason IS NULL OR close_reason IN ('PAID', 'VOIDED') OR "
                        + "(close_reason = 'EMPTY' AND channel = 'DINE_IN') OR "
                        + "(close_reason = 'NO_SHOW' AND channel <> 'DINE_IN')"
                );
                table.HasCheckConstraint(
                    "ck_session_reservation_cancel_reason",
                    "reservation_cancel_reason IS NULL OR (channel = 'PICKUP' AND status = 'CLOSED' "
                        + "AND close_reason = 'VOIDED' AND reservation_cancel_reason IN "
                        + "('SOLD_OUT', 'CANNOT_PREPARE_ON_TIME', 'CUSTOMER_REQUEST'))"
                );
                table.HasCheckConstraint(
                    "ck_session_delivery_fee",
                    "(channel = 'DELIVERY' AND delivery_fee_cents IS NOT NULL AND delivery_fee_cents >= 0) OR "
                        + "(channel <> 'DELIVERY' AND delivery_fee_cents IS NULL)"
                );

                table.HasCheckConstraint(
                    "ck_session_lifecycle",
                    "(status = 'ACTIVE' AND closed_at IS NULL AND close_reason IS NULL AND closed_total_cents IS NULL) OR "
                        + "(status = 'CLOSED' AND closed_at IS NOT NULL AND close_reason IS NOT NULL AND closed_total_cents IS NOT NULL AND join_code_ciphertext IS NULL)"
                );

                table.HasCheckConstraint(
                    "ck_session_closed_total",
                    "closed_total_cents IS NULL OR closed_total_cents >= 0"
                );
                // Captured on acceptance of an online order paid online; dine-in never has it. Closure
                // records what goes back (paid less the final bill), and a refund is dated only when
                // something was due, never before the closure.
                table.HasCheckConstraint(
                    "ck_session_online_payment",
                    "(online_paid_cents IS NULL AND refund_due_cents IS NULL AND refunded_at IS NULL) OR "
                        + "(online_paid_cents IS NOT NULL AND channel <> 'DINE_IN' "
                        + "AND online_paid_cents BETWEEN 1 AND 9007199254740991 "
                        + "AND ((status = 'ACTIVE' AND refund_due_cents IS NULL) OR "
                        + "(status = 'CLOSED' AND refund_due_cents IS NOT NULL "
                        + "AND refund_due_cents BETWEEN 0 AND online_paid_cents)) "
                        + "AND (refunded_at IS NULL OR (refund_due_cents IS NOT NULL AND refund_due_cents > 0 "
                        + "AND closed_at IS NOT NULL AND refunded_at >= closed_at)))"
                );
                table.HasCheckConstraint(
                    "ck_session_close_time",
                    "closed_at IS NULL OR closed_at >= opened_at"
                );
            }
        );

        builder.HasKey(session => session.Id);

        builder
            .HasAlternateKey(session => new { session.Id, session.RestaurantId })
            .HasName("uq_sessions_id_tenant");

        builder.Property(session => session.Id).HasColumnName("id");

        builder.Property(session => session.RestaurantId).HasColumnName("restaurant_id");

        builder
            .Property(session => session.Channel)
            .HasColumnName("channel")
            .HasMaxLength(10)
            .HasConversion<UppercaseEnumConverter<SessionChannel>>()
            .HasDefaultValue(SessionChannel.DineIn)
            .ValueGeneratedNever();

        builder.Property(session => session.TableId).HasColumnName("table_id");

        builder
            .Property(session => session.Status)
            .HasColumnName("status")
            .HasMaxLength(10)
            .HasConversion<UppercaseEnumConverter<DiningSessionStatus>>()
            .HasDefaultValue(DiningSessionStatus.Active)
            .ValueGeneratedNever();

        builder
            .Property(session => session.JoinCodeCiphertext)
            .HasColumnName("join_code_ciphertext")
            .HasColumnType("text");

        builder
            .Property(session => session.BillVersion)
            .HasColumnName("bill_version")
            .HasDefaultValue(1)
            .ValueGeneratedNever();

        builder
            .Property(session => session.TableLabelSnapshot)
            .HasColumnName("table_label_snapshot")
            .HasMaxLength(50);

        builder.Property(session => session.DeliveryFeeCents).HasColumnName("delivery_fee_cents");

        builder
            .Property(session => session.OpenedAt)
            .HasColumnName("opened_at")
            .HasColumnType("timestamptz")
            .HasDefaultValueSql("now()");

        builder
            .Property(session => session.ClosedAt)
            .HasColumnName("closed_at")
            .HasColumnType("timestamptz");

        builder
            .Property(session => session.CloseReason)
            .HasColumnName("close_reason")
            .HasMaxLength(10)
            .HasConversion<UppercaseEnumConverter<SessionCloseReason>>();

        builder
            .Property(session => session.ReservationCancelReason)
            .HasColumnName("reservation_cancel_reason")
            .HasMaxLength(24)
            .HasConversion<UppercaseEnumConverter<ReservationCancelReason>>();

        builder.Property(session => session.ClosedTotalCents).HasColumnName("closed_total_cents");

        builder.Property(session => session.OnlinePaidCents).HasColumnName("online_paid_cents");
        builder.Property(session => session.RefundDueCents).HasColumnName("refund_due_cents");
        builder
            .Property(session => session.RefundedAt)
            .HasColumnName("refunded_at")
            .HasColumnType("timestamptz");

        builder.HasIndex(session => new { session.TableId, session.Status });

        // Kept explicitly: the partial index below starts with restaurant_id, but closed sessions (history,
        // cascade deletion) still need the full one.
        builder
            .HasIndex(session => session.RestaurantId)
            .HasDatabaseName("IX_dining_sessions_restaurant_id");

        // Every ACTIVE session of a restaurant, all channels (the bills page and the online orders page):
        // polled reads stay bounded by the open visits and never scan history.
        builder
            .HasIndex(session => new { session.RestaurantId, session.OpenedAt })
            .HasFilter("status = 'ACTIVE'")
            .HasDatabaseName("ix_dining_sessions_active");

        // Closed online orders whose refund Stripe has not accepted yet (Payments/StripeSettlement): the
        // settlement reads only these, so the query never grows with history.
        builder
            .HasIndex(session => new { session.RestaurantId, session.ClosedAt })
            .HasFilter("refund_due_cents > 0 AND refunded_at IS NULL")
            .HasDatabaseName("ix_dining_sessions_refund_due");

        builder
            .HasIndex(session => session.TableId)
            .IsUnique()
            .HasFilter("status = 'ACTIVE'")
            .HasDatabaseName("uq_active_session_per_table");

        builder
            .HasOne(session => session.Restaurant)
            .WithMany(restaurant => restaurant.DiningSessions)
            .HasForeignKey(session => session.RestaurantId)
            .OnDelete(DeleteBehavior.Cascade);

        builder
            .HasOne(session => session.Table)
            .WithMany(table => table.DiningSessions)
            .HasForeignKey(session => new { session.TableId, session.RestaurantId })
            .HasPrincipalKey(table => new { table.Id, table.RestaurantId })
            .OnDelete(DeleteBehavior.ClientNoAction);
    }
}
