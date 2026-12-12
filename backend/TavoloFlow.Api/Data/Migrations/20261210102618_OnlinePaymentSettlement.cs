using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class OnlinePaymentSettlement : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests");

            migrationBuilder.DropCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions");

            migrationBuilder.AddColumn<DateTime>(
                name: "payment_settled_at",
                table: "online_requests",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "refund_due_cents",
                table: "dining_sessions",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "refunded_at",
                table: "dining_sessions",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_online_requests_unsettled",
                table: "online_requests",
                columns: new[] { "restaurant_id", "expires_at" },
                filter: "payment_method = 'ONLINE' AND accepted_at IS NULL AND payment_settled_at IS NULL");

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests",
                sql: "(payment_method = 'OFFLINE' AND payment_amount_cents IS NULL AND payment_language IS NULL AND checkout_session_id IS NULL AND payment_intent_id IS NULL AND authorized_at IS NULL AND captured_at IS NULL AND payment_settled_at IS NULL) OR (payment_method = 'ONLINE' AND payment_amount_cents IS NOT NULL AND payment_amount_cents BETWEEN 1 AND 9007199254740991 AND payment_language IS NOT NULL AND payment_language IN ('zh', 'it', 'en') AND (fulfillment = 'PICKUP' OR delivery_fee_cents IS NOT NULL) AND ((authorized_at IS NULL AND payment_intent_id IS NULL) OR (authorized_at IS NOT NULL AND payment_intent_id IS NOT NULL AND checkout_session_id IS NOT NULL)) AND ((accepted_at IS NULL AND rejected_at IS NULL) OR authorized_at IS NOT NULL) AND (captured_at IS NULL OR authorized_at IS NOT NULL) AND (accepted_at IS NULL OR captured_at IS NOT NULL) AND (payment_settled_at IS NULL OR (accepted_at IS NULL AND (rejected_at IS NOT NULL OR expires_at <= payment_settled_at))))");

            migrationBuilder.CreateIndex(
                name: "ix_dining_sessions_refund_due",
                table: "dining_sessions",
                columns: new[] { "restaurant_id", "closed_at" },
                filter: "refund_due_cents > 0 AND refunded_at IS NULL");

            // Closed sessions paid online before refunds existed (only test data: production has none)
            // need a refund amount for the new check. Zero, so the settlement never refunds them.
            migrationBuilder.Sql(
                "UPDATE dining_sessions SET refund_due_cents = 0 "
                    + "WHERE status = 'CLOSED' AND online_paid_cents IS NOT NULL AND refund_due_cents IS NULL;");

            migrationBuilder.AddCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions",
                sql: "(online_paid_cents IS NULL AND refund_due_cents IS NULL AND refunded_at IS NULL) OR (online_paid_cents IS NOT NULL AND channel <> 'DINE_IN' AND online_paid_cents BETWEEN 1 AND 9007199254740991 AND ((status = 'ACTIVE' AND refund_due_cents IS NULL) OR (status = 'CLOSED' AND refund_due_cents IS NOT NULL AND refund_due_cents BETWEEN 0 AND online_paid_cents)) AND (refunded_at IS NULL OR (refund_due_cents IS NOT NULL AND refund_due_cents > 0 AND closed_at IS NOT NULL AND refunded_at >= closed_at)))");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_online_requests_unsettled",
                table: "online_requests");

            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests");

            migrationBuilder.DropIndex(
                name: "ix_dining_sessions_refund_due",
                table: "dining_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions");

            migrationBuilder.DropColumn(
                name: "payment_settled_at",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "refund_due_cents",
                table: "dining_sessions");

            migrationBuilder.DropColumn(
                name: "refunded_at",
                table: "dining_sessions");

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests",
                sql: "(payment_method = 'OFFLINE' AND payment_amount_cents IS NULL AND payment_language IS NULL AND checkout_session_id IS NULL AND payment_intent_id IS NULL AND authorized_at IS NULL AND captured_at IS NULL) OR (payment_method = 'ONLINE' AND payment_amount_cents IS NOT NULL AND payment_amount_cents BETWEEN 1 AND 9007199254740991 AND payment_language IS NOT NULL AND payment_language IN ('zh', 'it', 'en') AND (fulfillment = 'PICKUP' OR delivery_fee_cents IS NOT NULL) AND ((authorized_at IS NULL AND payment_intent_id IS NULL) OR (authorized_at IS NOT NULL AND payment_intent_id IS NOT NULL AND checkout_session_id IS NOT NULL)) AND ((accepted_at IS NULL AND rejected_at IS NULL) OR authorized_at IS NOT NULL) AND (captured_at IS NULL OR authorized_at IS NOT NULL) AND (accepted_at IS NULL OR captured_at IS NOT NULL))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions",
                sql: "online_paid_cents IS NULL OR (channel <> 'DINE_IN' AND online_paid_cents BETWEEN 1 AND 9007199254740991)");
        }
    }
}
