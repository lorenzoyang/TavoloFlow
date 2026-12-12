using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class StripeConnection : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "payment_mode",
                table: "restaurants",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "OFFLINE_ONLY");

            migrationBuilder.AddColumn<bool>(
                name: "prepay_scheduled_pickup",
                table: "restaurants",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.CreateTable(
                name: "stripe_accounts",
                columns: table => new
                {
                    restaurant_id = table.Column<Guid>(type: "uuid", nullable: false),
                    restricted_key_ciphertext = table.Column<string>(type: "text", nullable: false),
                    key_last4 = table.Column<string>(type: "character varying(4)", maxLength: 4, nullable: false),
                    test_mode = table.Column<bool>(type: "boolean", nullable: false),
                    webhook_endpoint_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    webhook_secret_ciphertext = table.Column<string>(type: "text", nullable: true),
                    connected_at = table.Column<DateTime>(type: "timestamptz", nullable: false),
                    failed_at = table.Column<DateTime>(type: "timestamptz", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_stripe_accounts", x => x.restaurant_id);
                    table.CheckConstraint("ck_stripe_account_last4", "key_last4 ~ '^[A-Za-z0-9]{4}$'");
                    table.CheckConstraint("ck_stripe_account_webhook", "(webhook_endpoint_id IS NULL AND webhook_secret_ciphertext IS NULL) OR (webhook_endpoint_id IS NOT NULL AND webhook_secret_ciphertext IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_stripe_accounts_restaurants_restaurant_id",
                        column: x => x.restaurant_id,
                        principalTable: "restaurants",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "ck_restaurant_payment_mode",
                table: "restaurants",
                sql: "payment_mode IN ('OFFLINE_ONLY', 'ONLINE_ONLY', 'EITHER')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "stripe_accounts");

            migrationBuilder.DropCheckConstraint(
                name: "ck_restaurant_payment_mode",
                table: "restaurants");

            migrationBuilder.DropColumn(
                name: "payment_mode",
                table: "restaurants");

            migrationBuilder.DropColumn(
                name: "prepay_scheduled_pickup",
                table: "restaurants");
        }
    }
}
