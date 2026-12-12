using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class OnlinePaymentCheckout : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "authorized_at",
                table: "online_requests",
                type: "timestamptz",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "checkout_session_id",
                table: "online_requests",
                type: "character varying(255)",
                maxLength: 255,
                nullable: true);

            migrationBuilder.AddColumn<long>(
                name: "payment_amount_cents",
                table: "online_requests",
                type: "bigint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "payment_intent_id",
                table: "online_requests",
                type: "character varying(255)",
                maxLength: 255,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "payment_language",
                table: "online_requests",
                type: "character varying(2)",
                maxLength: 2,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "payment_method",
                table: "online_requests",
                type: "character varying(7)",
                maxLength: 7,
                nullable: false,
                defaultValue: "OFFLINE");

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests",
                sql: "(payment_method = 'OFFLINE' AND payment_amount_cents IS NULL AND payment_language IS NULL AND checkout_session_id IS NULL AND payment_intent_id IS NULL AND authorized_at IS NULL) OR (payment_method = 'ONLINE' AND payment_amount_cents IS NOT NULL AND payment_amount_cents BETWEEN 1 AND 9007199254740991 AND payment_language IS NOT NULL AND payment_language IN ('zh', 'it', 'en') AND (fulfillment = 'PICKUP' OR delivery_fee_cents IS NOT NULL) AND ((authorized_at IS NULL AND payment_intent_id IS NULL) OR (authorized_at IS NOT NULL AND payment_intent_id IS NOT NULL AND checkout_session_id IS NOT NULL)) AND ((accepted_at IS NULL AND rejected_at IS NULL) OR authorized_at IS NOT NULL))");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_payment",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "authorized_at",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "checkout_session_id",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "payment_amount_cents",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "payment_intent_id",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "payment_language",
                table: "online_requests");

            migrationBuilder.DropColumn(
                name: "payment_method",
                table: "online_requests");
        }
    }
}
