using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class OnlinePaymentCapture : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests");

            migrationBuilder.AddColumn<DateTime>(
                name: "captured_at",
                table: "online_requests",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "online_paid_cents",
                table: "dining_sessions",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests",
                sql: "(payment_method = 'OFFLINE' AND payment_amount_cents IS NULL AND payment_language IS NULL AND checkout_session_id IS NULL AND payment_intent_id IS NULL AND authorized_at IS NULL AND captured_at IS NULL) OR (payment_method = 'ONLINE' AND payment_amount_cents IS NOT NULL AND payment_amount_cents BETWEEN 1 AND 9007199254740991 AND payment_language IS NOT NULL AND payment_language IN ('zh', 'it', 'en') AND (fulfillment = 'PICKUP' OR delivery_fee_cents IS NOT NULL) AND ((authorized_at IS NULL AND payment_intent_id IS NULL) OR (authorized_at IS NOT NULL AND payment_intent_id IS NOT NULL AND checkout_session_id IS NOT NULL)) AND ((accepted_at IS NULL AND rejected_at IS NULL) OR authorized_at IS NOT NULL) AND (captured_at IS NULL OR authorized_at IS NOT NULL) AND (accepted_at IS NULL OR captured_at IS NOT NULL))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions",
                sql: "online_paid_cents IS NULL OR (channel <> 'DINE_IN' AND online_paid_cents BETWEEN 1 AND 9007199254740991)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests");

            migrationBuilder.DropCheckConstraint(
                name: "ck_session_online_payment",
                table: "dining_sessions");

            migrationBuilder.DropColumn(
                name: "captured_at",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "online_paid_cents",
                table: "dining_sessions");

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests",
                sql: "(payment_method = 'OFFLINE' AND payment_amount_cents IS NULL AND payment_language IS NULL AND checkout_session_id IS NULL AND payment_intent_id IS NULL AND authorized_at IS NULL) OR (payment_method = 'ONLINE' AND payment_amount_cents IS NOT NULL AND payment_amount_cents BETWEEN 1 AND 9007199254740991 AND payment_language IS NOT NULL AND payment_language IN ('zh', 'it', 'en') AND (fulfillment = 'PICKUP' OR delivery_fee_cents IS NOT NULL) AND ((authorized_at IS NULL AND payment_intent_id IS NULL) OR (authorized_at IS NOT NULL AND payment_intent_id IS NOT NULL AND checkout_session_id IS NOT NULL)) AND ((accepted_at IS NULL AND rejected_at IS NULL) OR authorized_at IS NOT NULL))");
        }
    }
}
