using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TavoloFlow.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class RestaurantHolidays : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string[]>(
                name: "holidays",
                table: "restaurants",
                type: "text[]",
                nullable: false,
                defaultValueSql: "'{CHRISTMAS,EASTER}'::text[]");

            migrationBuilder.AddCheckConstraint(
                name: "ck_restaurant_holidays",
                table: "restaurants",
                sql: "holidays <@ ARRAY['CHRISTMAS', 'LUNAR_NEW_YEAR', 'EASTER', 'HALLOWEEN']::text[]");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_restaurant_holidays",
                table: "restaurants");

            migrationBuilder.DropColumn(
                name: "holidays",
                table: "restaurants");
        }
    }
}
