using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Platform;
using static TavoloFlow.Api.Tests.AccountTestHost;

namespace TavoloFlow.Api.Tests;

// The platform chooses how online customers pay; the store pages only read the result.
public sealed class PaymentSettingsTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    private const string Password = "Payment-settings-password-123";
    private const string Settings = "/api/staff/online/settings";

    private static string Payment(Guid restaurantId) =>
        $"/api/platform/restaurants/{restaurantId}/payment";

    [Fact]
    public async Task SetPayment_OnlineChoices_NeedTheStripeConnection()
    {
        using var host = new AccountTestHost(database);
        var (owner, staff, restaurantId) = await SeedAsync(online: true);
        using var admin = await AdminAsync(host);
        using var ownerClient = await LoginAsync(host, owner);
        using var staffClient = await LoginAsync(host, staff);

        var initial = (await staffClient.GetFromJsonAsync<OnlineSettingsResponse>(Settings))!;
        Assert.Equal("OFFLINE_ONLY", initial.PaymentMode);
        Assert.True(initial.PrepayScheduledPickup);
        Assert.Null(initial.Stripe);
        var detail = await DetailAsync(admin, restaurantId);
        Assert.Equal(new RestaurantPayment("OFFLINE_ONLY", true), detail.Payment);

        // Store accounts have no platform identity, and the owner's own endpoint is gone.
        foreach (var client in new[] { ownerClient, staffClient })
            await AssertErrorAsync(
                await PlatformAccountTests.WriteAsync(
                    client,
                    Payment(restaurantId),
                    new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true },
                    HttpMethod.Put
                ),
                HttpStatusCode.Unauthorized,
                "UNAUTHENTICATED"
            );
        using (var request = new HttpRequestMessage(HttpMethod.Put, "/api/owner/online/payment"))
        {
            request.Content = JsonContent.Create(
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true }
            );
            request.Headers.Add("X-CSRF-TOKEN", await CsrfAsync(ownerClient));
            Assert.Equal(
                HttpStatusCode.NotFound,
                (await ownerClient.SendAsync(request)).StatusCode
            );
        }

        foreach (var mode in new[] { "ONLINE_ONLY", "EITHER" })
            await AssertErrorAsync(
                await PutAsync(admin, restaurantId, new { mode, prepayScheduledPickup = true }),
                HttpStatusCode.Conflict,
                "STRIPE_NOT_CONNECTED"
            );
        foreach (
            var invalid in new object[]
            {
                new { mode = "online", prepayScheduledPickup = true },
                new { mode = "OFFLINEONLY", prepayScheduledPickup = true },
                new { mode = "EITHER" },
                new { prepayScheduledPickup = true },
                new
                {
                    mode = "OFFLINE_ONLY",
                    prepayScheduledPickup = true,
                    extra = 1,
                },
            }
        )
            await AssertErrorAsync(
                await PutAsync(admin, restaurantId, invalid),
                HttpStatusCode.BadRequest,
                "VALIDATION_FAILED"
            );
        await AssertErrorAsync(
            await PutAsync(
                admin,
                Guid.NewGuid(),
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true }
            ),
            HttpStatusCode.NotFound,
            "RESTAURANT_NOT_FOUND"
        );

        var offline = await SummaryAsync(
            await PutAsync(
                admin,
                restaurantId,
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = false }
            )
        );
        Assert.Equal(new RestaurantPayment("OFFLINE_ONLY", false), offline.Payment);
        Assert.False(
            (
                await staffClient.GetFromJsonAsync<OnlineSettingsResponse>(Settings)
            )!.PrepayScheduledPickup
        );

        await using (var db = database.CreateContext())
        {
            db.StripeAccounts.Add(
                new StripeAccount
                {
                    RestaurantId = restaurantId,
                    RestrictedKeyCiphertext = "ciphertext",
                    KeyLast4 = "abcd",
                    TestMode = true,
                    ConnectedAt = host.Clock.GetUtcNow().UtcDateTime,
                }
            );
            await db.SaveChangesAsync();
        }
        var online = await SummaryAsync(
            await PutAsync(
                admin,
                restaurantId,
                new { mode = "ONLINE_ONLY", prepayScheduledPickup = false }
            )
        );
        Assert.Equal("ONLINE_ONLY", online.Payment.Mode);
        var either = await SummaryAsync(
            await PutAsync(
                admin,
                restaurantId,
                new { mode = "EITHER", prepayScheduledPickup = true }
            )
        );
        Assert.Equal(new RestaurantPayment("EITHER", true), either.Payment);

        // Both store roles still read the result, with the connection's test mode.
        foreach (var client in new[] { ownerClient, staffClient })
        {
            var settings = (await client.GetFromJsonAsync<OnlineSettingsResponse>(Settings))!;
            Assert.Equal("EITHER", settings.PaymentMode);
            Assert.True(settings.PrepayScheduledPickup);
            Assert.True(settings.Stripe!.TestMode);
        }
        await using var check = database.CreateContext();
        var restaurant = await check.Restaurants.SingleAsync(r => r.Id == restaurantId);
        Assert.Equal(PaymentMode.Either, restaurant.PaymentMode);
        Assert.True(restaurant.PrepayScheduledPickup);
    }

    [Fact]
    public async Task SetPayment_WithoutOnlineOrdering_ReturnsNotOffered()
    {
        using var host = new AccountTestHost(database);
        var (_, _, restaurantId) = await SeedAsync(online: false);
        using var admin = await AdminAsync(host);
        await AssertErrorAsync(
            await PutAsync(
                admin,
                restaurantId,
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true }
            ),
            HttpStatusCode.Conflict,
            "ONLINE_NOT_OFFERED"
        );
    }

    // The detail tells the payment form whether an unpriced delivery would block ONLINE_ONLY.
    [Fact]
    public async Task Detail_Delivery_SaysWhetherCheckoutPricesAddresses()
    {
        using var host = new AccountTestHost(database);
        var (_, _, restaurantId) = await SeedAsync(online: true);
        using var admin = await AdminAsync(host);
        Assert.Equal(
            new RestaurantDelivery(false, false),
            (await DetailAsync(admin, restaurantId)).Delivery
        );

        await using (var db = database.CreateContext())
        {
            await db
                .Restaurants.Where(r => r.Id == restaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.DeliveryOriginLat, 43.880153m)
                        .SetProperty(r => r.DeliveryOriginLng, 11.096122m)
                        .SetProperty(r => r.DeliveryEnabled, true)
                );
            db.DeliveryTiers.Add(
                new DeliveryTier
                {
                    RestaurantId = restaurantId,
                    MaxMeters = 3000,
                    FeeCents = 200,
                }
            );
            await db.SaveChangesAsync();
        }
        // This host has no Geoapify key, so checkout cannot price addresses.
        var delivery = (await DetailAsync(admin, restaurantId)).Delivery;
        Assert.Equal(new RestaurantDelivery(true, false), delivery);
        using (
            var keyed = new AccountTestHost(
                database,
                geoapify: o => o.ApiKey = "test-geoapify-key-0123456789"
            )
        )
        {
            using var keyedAdmin = await AdminAsync(keyed);
            Assert.Equal(
                new RestaurantDelivery(true, true),
                (await DetailAsync(keyedAdmin, restaurantId)).Delivery
            );
        }
        // Only the detail read fills it.
        var list = (
            await admin.GetFromJsonAsync<RestaurantPage>("/api/platform/restaurants?pageSize=100")
        )!;
        Assert.All(list.Items, item => Assert.Null(item.Delivery));
    }

    private async Task<(RestaurantUser Owner, RestaurantUser Staff, Guid RestaurantId)> SeedAsync(
        bool online
    )
    {
        await using var db = database.CreateContext();
        var restaurant = new Restaurant
        {
            Name = "Payment settings",
            DefaultLanguage = "it",
            ServiceStatus = RestaurantServiceStatus.Active,
            OnlineEnabled = online,
            Slug = $"payment-{Guid.NewGuid():N}"[..30],
        };
        RestaurantUser User(RestaurantUserRole role)
        {
            var user = new RestaurantUser
            {
                Restaurant = restaurant,
                Username = $"payment.{Guid.NewGuid():N}",
                PasswordHash = "",
                Role = role,
                MustChangePassword = false,
            };
            user.PasswordHash = new PasswordHasher<RestaurantUser>().HashPassword(user, Password);
            return user;
        }
        var owner = User(RestaurantUserRole.Owner);
        var staff = User(RestaurantUserRole.Staff);
        db.RestaurantUsers.AddRange(owner, staff);
        await db.SaveChangesAsync();
        return (owner, staff, restaurant.Id);
    }

    private static async Task<HttpClient> LoginAsync(AccountTestHost host, RestaurantUser user)
    {
        var client = host.Browser();
        Assert.Equal(
            HttpStatusCode.OK,
            (await PostAsync(client, "/api/auth/login", new { user.Username, Password })).StatusCode
        );
        return client;
    }

    private async Task<HttpClient> AdminAsync(AccountTestHost host)
    {
        var browser = host.Browser();
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PlatformAccountTests.LoginAsync(
                    browser,
                    await PlatformAccountTests.SeedAsync(database)
                )
            ).StatusCode
        );
        return browser;
    }

    private static async Task<RestaurantSummary> DetailAsync(HttpClient admin, Guid restaurantId) =>
        (
            await admin.GetFromJsonAsync<RestaurantDetail>(
                $"/api/platform/restaurants/{restaurantId}"
            )
        )!.Restaurant;

    private static Task<HttpResponseMessage> PutAsync(
        HttpClient admin,
        Guid restaurantId,
        object body
    ) => PlatformAccountTests.WriteAsync(admin, Payment(restaurantId), body, HttpMethod.Put);

    private static async Task<RestaurantSummary> SummaryAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<RestaurantSummary>())!;
    }
}
