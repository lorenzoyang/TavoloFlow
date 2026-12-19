using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using TavoloFlow.Api.Online;

namespace TavoloFlow.Api.Tests;

public sealed class DeliveryTierMinimumMigrationTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    [Fact]
    public async Task Migrate_RestaurantMinimums_PreservesDeliveryPricesAndEnforcesBandThresholds()
    {
        await using var db = await database.CreateIsolatedContextAsync();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("20261219124247_OnlineNotAcceptedIndex");

        var active = Guid.NewGuid();
        var disabled = Guid.NewGuid();
        var noMinimum = Guid.NewGuid();
        var noBands = Guid.NewGuid();
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"""
            INSERT INTO restaurants
                (id, name, default_language, delivery_enabled, delivery_origin_lat, delivery_origin_lng, delivery_min_order_cents)
            VALUES
                ({active}, 'Active', 'it', true, 43.88, 11.09, 1500),
                ({disabled}, 'Disabled', 'it', false, NULL, NULL, 2000),
                ({noMinimum}, 'No minimum', 'it', false, NULL, NULL, NULL),
                ({noBands}, 'No bands', 'it', false, NULL, NULL, 1000);

            INSERT INTO delivery_tiers (restaurant_id, max_meters, fee_cents, free_delivery_min_cents)
            VALUES
                ({active}, 1000, 100, 1000),
                ({active}, 2000, 200, 1500),
                ({active}, 3000, 300, 2000),
                ({active}, 4000, 400, NULL),
                ({disabled}, 1000, 0, 1500),
                ({disabled}, 3000, 300, 2000),
                ({noMinimum}, 1000, 100, 1000),
                ({noMinimum}, 2000, 200, NULL);
            """
        );

        await migrator.MigrateAsync();
        var bands = await OnlineDelivery.TiersAsync(db, active, default);
        Assert.Equal(
            [
                new DeliveryTierResponse(1000, 0, 1500),
                new DeliveryTierResponse(2000, 0, 1500),
                new DeliveryTierResponse(3000, 300, 1500, 2000),
                new DeliveryTierResponse(4000, 400, 1500),
            ],
            bands
        );
        Assert.Equal(
            [new DeliveryTierResponse(1000, 0, 2000), new DeliveryTierResponse(3000, 0, 2000)],
            await OnlineDelivery.TiersAsync(db, disabled, default)
        );
        Assert.Equal(
            [new DeliveryTierResponse(1000, 100, null, 1000), new DeliveryTierResponse(2000, 200)],
            await OnlineDelivery.TiersAsync(db, noMinimum, default)
        );
        Assert.Empty(await OnlineDelivery.TiersAsync(db, noBands, default));
        Assert.Equal(
            active,
            await db.Restaurants.Where(r => r.DeliveryEnabled).Select(r => r.Id).SingleAsync()
        );

        // After the coupon, an order exactly at the old minimum qualified for both waivers.
        var subtotal = OnlineDelivery.DiscountedItemsCents(2000, 25);
        Assert.Equal(subtotal, OnlineDelivery.MinOrderCents(bands, null));
        Assert.Equal(
            new long[] { 0, 0, 300, 400 },
            bands.Select(b => OnlineDelivery.FeeForTier(b, subtotal))
        );
        Assert.Equal(0, OnlineDelivery.FeeForTier(bands[2], 2000));

        await migrator.MigrateAsync();
        Assert.Equal(bands, await OnlineDelivery.TiersAsync(db, active, default));
        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE delivery_tiers SET free_delivery_min_cents = 1500 WHERE restaurant_id = {active} AND max_meters = 2000"
            )
        );
        Assert.Equal(PostgresErrorCodes.CheckViolation, error.SqlState);
        Assert.Equal("ck_delivery_tier_free_above_min", error.ConstraintName);
    }
}
