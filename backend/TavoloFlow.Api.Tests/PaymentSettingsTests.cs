using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using static TavoloFlow.Api.Tests.AccountTestHost;

namespace TavoloFlow.Api.Tests;

public sealed class PaymentSettingsTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    private const string Password = "Payment-settings-password-123";
    private const string Settings = "/api/staff/online/settings";
    private const string Payment = "/api/owner/online/payment";

    [Fact]
    public async Task SetPayment_OnlineChoices_NeedTheStripeConnection()
    {
        using var host = new AccountTestHost(database);
        var (owner, staff, restaurantId) = await SeedAsync(online: true);
        using var ownerClient = await LoginAsync(host, owner);
        using var staffClient = await LoginAsync(host, staff);

        var initial = (await staffClient.GetFromJsonAsync<OnlineSettingsResponse>(Settings))!;
        Assert.Equal("OFFLINE_ONLY", initial.PaymentMode);
        Assert.True(initial.PrepayScheduledPickup);
        Assert.Null(initial.Stripe);

        await AssertErrorAsync(
            await PutAsync(
                staffClient,
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true }
            ),
            HttpStatusCode.Forbidden,
            "FORBIDDEN"
        );
        foreach (var mode in new[] { "ONLINE_ONLY", "EITHER" })
            await AssertErrorAsync(
                await PutAsync(ownerClient, new { mode, prepayScheduledPickup = true }),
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
                await PutAsync(ownerClient, invalid),
                HttpStatusCode.BadRequest,
                "VALIDATION_FAILED"
            );

        var offline = await SettingsAsync(
            await PutAsync(
                ownerClient,
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = false }
            )
        );
        Assert.Equal("OFFLINE_ONLY", offline.PaymentMode);
        Assert.False(offline.PrepayScheduledPickup);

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
        var online = await SettingsAsync(
            await PutAsync(ownerClient, new { mode = "ONLINE_ONLY", prepayScheduledPickup = false })
        );
        Assert.Equal("ONLINE_ONLY", online.PaymentMode);
        Assert.True(online.Stripe!.TestMode);
        var either = await SettingsAsync(
            await PutAsync(ownerClient, new { mode = "EITHER", prepayScheduledPickup = true })
        );
        Assert.Equal("EITHER", either.PaymentMode);
        Assert.True(either.PrepayScheduledPickup);

        await using var check = database.CreateContext();
        var restaurant = await check.Restaurants.SingleAsync(r => r.Id == restaurantId);
        Assert.Equal(PaymentMode.Either, restaurant.PaymentMode);
        Assert.True(restaurant.PrepayScheduledPickup);
    }

    [Fact]
    public async Task SetPayment_WithoutOnlineOrdering_ReturnsNotOffered()
    {
        using var host = new AccountTestHost(database);
        var (owner, _, _) = await SeedAsync(online: false);
        using var ownerClient = await LoginAsync(host, owner);
        await AssertErrorAsync(
            await PutAsync(
                ownerClient,
                new { mode = "OFFLINE_ONLY", prepayScheduledPickup = true }
            ),
            HttpStatusCode.Conflict,
            "ONLINE_NOT_OFFERED"
        );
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

    private static async Task<HttpResponseMessage> PutAsync(HttpClient client, object body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, Payment)
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Add("X-CSRF-TOKEN", await CsrfAsync(client));
        return await client.SendAsync(request);
    }

    private static async Task<OnlineSettingsResponse> SettingsAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<OnlineSettingsResponse>())!;
    }
}
