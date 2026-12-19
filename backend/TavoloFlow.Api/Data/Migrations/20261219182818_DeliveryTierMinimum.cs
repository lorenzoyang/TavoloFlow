using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class DeliveryTierMinimum : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_restaurant_delivery_min_order",
                table: "restaurants");

            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_reject_reason",
                table: "online_requests");

            migrationBuilder.AddColumn<long>(
                name: "min_order_cents",
                table: "delivery_tiers",
                type: "bigint",
                nullable: true);

            // The restaurant-wide minimum becomes every band's own, so each restaurant keeps what it charged.
            migrationBuilder.Sql(
                "UPDATE delivery_tiers t SET min_order_cents = r.delivery_min_order_cents "
                    + "FROM restaurants r WHERE r.id = t.restaurant_id AND r.delivery_min_order_cents IS NOT NULL;");

            // Both limits use the discounted food subtotal. Every order meeting this minimum
            // already qualified for free delivery when the threshold was at or below it.
            migrationBuilder.Sql(
                "UPDATE delivery_tiers SET fee_cents = 0, free_delivery_min_cents = NULL "
                    + "WHERE free_delivery_min_cents <= min_order_cents;");

            migrationBuilder.DropColumn(
                name: "delivery_min_order_cents",
                table: "restaurants");

            migrationBuilder.AlterColumn<string>(
                name: "reject_reason",
                table: "online_requests",
                type: "character varying(20)",
                maxLength: 20,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(12)",
                oldMaxLength: 12,
                oldNullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_reject_reason",
                table: "online_requests",
                sql: "reject_reason IS NULL OR (rejected_at IS NOT NULL AND (reject_reason IN ('SOLD_OUT', 'BUSY', 'CLOSING') OR (reject_reason IN ('OUT_OF_RANGE', 'BELOW_MIN_ORDER') AND fulfillment = 'DELIVERY')))");

            migrationBuilder.AddCheckConstraint(
                name: "ck_delivery_tier_free_above_min",
                table: "delivery_tiers",
                sql: "free_delivery_min_cents IS NULL OR min_order_cents IS NULL OR free_delivery_min_cents > min_order_cents");

            migrationBuilder.AddCheckConstraint(
                name: "ck_delivery_tier_min_order",
                table: "delivery_tiers",
                sql: "min_order_cents BETWEEN 1 AND 9007199254740991");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_online_request_reject_reason",
                table: "online_requests");

            migrationBuilder.DropCheckConstraint(
                name: "ck_delivery_tier_free_above_min",
                table: "delivery_tiers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_delivery_tier_min_order",
                table: "delivery_tiers");

            migrationBuilder.DropColumn(
                name: "min_order_cents",
                table: "delivery_tiers");

            migrationBuilder.AddColumn<long>(
                name: "delivery_min_order_cents",
                table: "restaurants",
                type: "bigint",
                nullable: true);

            migrationBuilder.AlterColumn<string>(
                name: "reject_reason",
                table: "online_requests",
                type: "character varying(12)",
                maxLength: 12,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(20)",
                oldMaxLength: 20,
                oldNullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_restaurant_delivery_min_order",
                table: "restaurants",
                sql: "delivery_min_order_cents IS NULL OR delivery_min_order_cents BETWEEN 1 AND 9007199254740991");

            migrationBuilder.AddCheckConstraint(
                name: "ck_online_request_reject_reason",
                table: "online_requests",
                sql: "reject_reason IS NULL OR (rejected_at IS NOT NULL AND (reject_reason IN ('SOLD_OUT', 'BUSY', 'CLOSING') OR (reject_reason = 'OUT_OF_RANGE' AND fulfillment = 'DELIVERY')))");
        }
    }
}
