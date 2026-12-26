using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Payments;
using TavoloFlow.Api.Platform;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.PlatformAccountTests;

namespace TavoloFlow.Api.Tests;

public sealed class StripeConnectionTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    private const string PublicOrigin = "https://pay.tavoloflow.test";

    private static string Path(Guid restaurantId) =>
        $"/api/platform/restaurants/{restaurantId}/stripe";

    private static string WebhookUrl(Guid restaurantId) =>
        $"{PublicOrigin}/api/webhooks/stripe/{restaurantId}";

    [Fact]
    public async Task Connect_HttpOrigin_StoresEncryptedKeyWithoutWebhook()
    {
        using var host = new AccountTestHost(database);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var other = await SeedRestaurantAsync();
        var key = host.StripeService.AddKey();

        var connected = await ConnectedAsync(await ConnectAsync(admin, restaurantId, $"  {key}\n"));
        Assert.True(connected.TestMode);
        Assert.Equal(key[^4..], connected.Last4);
        Assert.False(connected.Webhook);
        Assert.Null(connected.FailedAt);
        // Only the four permission probes: an HTTP origin never gets a webhook.
        Assert.Equal(4, host.StripeService.Calls.Count);
        Assert.All(host.StripeService.Calls, call => Assert.Equal(HttpMethod.Post, call.Method));

        await using (var db = database.CreateContext())
        {
            var account = await db.StripeAccounts.SingleAsync(a => a.RestaurantId == restaurantId);
            Assert.DoesNotContain(key, account.RestrictedKeyCiphertext);
            Assert.Null(account.WebhookEndpointId);
            Assert.Null(account.WebhookSecretCiphertext);
            var secrets = host.Services.GetRequiredService<StripeSecrets>();
            Assert.Equal(key, secrets.UnprotectKey(restaurantId, account.RestrictedKeyCiphertext));
            Assert.Null(secrets.UnprotectKey(other, account.RestrictedKeyCiphertext));
        }

        var detail = await admin.GetStringAsync($"/api/platform/restaurants/{restaurantId}");
        Assert.DoesNotContain(key, detail);
        var summary = (
            await admin.GetFromJsonAsync<RestaurantDetail>(
                $"/api/platform/restaurants/{restaurantId}"
            )
        )!
            .Restaurant
            .Stripe;
        Assert.Equal(connected with { ConnectedAt = summary!.ConnectedAt }, summary);
        // PostgreSQL keeps microseconds.
        Assert.True(
            (connected.ConnectedAt - summary.ConnectedAt).Duration() < TimeSpan.FromMilliseconds(1)
        );
        Assert.Null(
            (await admin.GetFromJsonAsync<RestaurantDetail>($"/api/platform/restaurants/{other}"))!
                .Restaurant
                .Stripe
        );

        var live = host.StripeService.AddKey(live: true);
        Assert.False((await ConnectedAsync(await ConnectAsync(admin, other, live))).TestMode);
    }

    [Fact]
    public async Task Connect_NotARestrictedKey_RejectsWithoutCallingStripe()
    {
        using var host = new AccountTestHost(database);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var valid = host.StripeService.AddKey();
        foreach (
            var key in new[]
            {
                "",
                "sk_test_" + valid[8..],
                "pk_test_" + valid[8..],
                "rk_test_tooShort",
                valid[..20] + " " + valid[20..],
                valid + "-",
                "rk_test_" + new string('a', 248),
            }
        )
            await AssertErrorAsync(
                await ConnectAsync(admin, restaurantId, key),
                HttpStatusCode.BadRequest,
                "VALIDATION_FAILED"
            );
        await AssertErrorAsync(
            await WriteAsync(
                admin,
                Path(restaurantId),
                new { restrictedKey = valid, extra = true },
                HttpMethod.Put
            ),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
        await AssertErrorAsync(
            await ConnectAsync(admin, Guid.NewGuid(), valid),
            HttpStatusCode.NotFound,
            "RESTAURANT_NOT_FOUND"
        );
        Assert.Empty(host.StripeService.Calls);
        using var anonymous = host.Browser();
        await AssertErrorAsync(
            await ConnectAsync(anonymous, restaurantId, valid),
            HttpStatusCode.Unauthorized,
            "UNAUTHENTICATED"
        );
        Assert.Empty(host.StripeService.Calls);
    }

    [Fact]
    public async Task Connect_StripeRefusesOrFails_StoresNothingAndLeavesNoWebhook()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var stripe = host.StripeService;

        var partial = stripe.AddKey(permissions: [StripePermission.CheckoutSessions]);
        var missing = await ConnectAsync(admin, restaurantId, partial);
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);
        var body = await missing.Content.ReadFromJsonAsync<MissingBody>();
        Assert.Equal("STRIPE_PERMISSIONS_MISSING", body!.Code);
        Assert.Equal(
            ["PAYMENT_INTENTS", "CHARGES_AND_REFUNDS", "WEBHOOK_ENDPOINTS"],
            body!.Missing
        );

        var revoked = stripe.AddKey();
        stripe.Keys[revoked].Revoked = true;
        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, revoked),
            HttpStatusCode.BadRequest,
            "STRIPE_KEY_REJECTED"
        );

        var outage = stripe.AddKey();
        stripe.Failure = call => call.Key == outage ? HttpStatusCode.InternalServerError : null;
        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, outage),
            HttpStatusCode.ServiceUnavailable,
            "STRIPE_UNAVAILABLE"
        );

        // The probes pass but the webhook cannot be created.
        var noWebhook = stripe.AddKey();
        stripe.Failure = null;
        stripe.NetworkError = call =>
            call.Key == noWebhook && call.Form.GetValueOrDefault("url") == WebhookUrl(restaurantId);
        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, noWebhook),
            HttpStatusCode.ServiceUnavailable,
            "STRIPE_UNAVAILABLE"
        );

        await using var db = database.CreateContext();
        Assert.False(await db.StripeAccounts.AnyAsync(a => a.RestaurantId == restaurantId));
        Assert.All(stripe.Keys.Values, info => Assert.Empty(info.Account.Webhooks));
    }

    [Fact]
    public async Task Connect_HttpsOrigin_CreatesPinnedWebhookAndSweepsLeftovers()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var key = host.StripeService.AddKey();
        var account = host.StripeService.AccountOf(key);
        // A webhook left by an earlier connection whose result was lost, and another site's webhook.
        account.Webhooks["we_leftover"] = new(
            "we_leftover",
            WebhookUrl(restaurantId),
            "whsec_leftover",
            StripeClient.ApiVersion,
            [StripeClient.WebhookEvent]
        );
        account.Webhooks["we_other"] = new(
            "we_other",
            "https://other.example/hook",
            "whsec_other",
            StripeClient.ApiVersion,
            [StripeClient.WebhookEvent]
        );

        var connected = await ConnectedAsync(await ConnectAsync(admin, restaurantId, key));
        Assert.True(connected.Webhook);
        var webhook = Assert.Single(account.Webhooks.Values, w => w.Id != "we_other");
        Assert.Equal(WebhookUrl(restaurantId), webhook.Url);
        Assert.Equal([StripeClient.WebhookEvent], webhook.Events);
        Assert.Equal(StripeClient.ApiVersion, webhook.ApiVersion);
        Assert.True(account.Webhooks.ContainsKey("we_other"));

        await using var db = database.CreateContext();
        var stored = await db.StripeAccounts.SingleAsync(a => a.RestaurantId == restaurantId);
        Assert.Equal(webhook.Id, stored.WebhookEndpointId);
        Assert.DoesNotContain(webhook.Secret, stored.WebhookSecretCiphertext);
        Assert.Equal(
            webhook.Secret,
            host.Services.GetRequiredService<StripeSecrets>()
                .UnprotectWebhookSecret(restaurantId, stored.WebhookSecretCiphertext!)
        );
    }

    [Fact]
    public async Task Connect_ReplacingTheKey_LeavesOneWebhookInEitherAccount()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var stripe = host.StripeService;
        var first = stripe.AddKey();
        var sameAccount = stripe.AddKey(stripe.AccountOf(first));
        var otherAccount = stripe.AddKey(live: true);

        await ConnectedAsync(await ConnectAsync(admin, restaurantId, first));
        var replaced = await ConnectedAsync(await ConnectAsync(admin, restaurantId, sameAccount));
        Assert.Equal(sameAccount[^4..], replaced.Last4);
        Assert.Single(stripe.AccountOf(first).Webhooks);

        var moved = await ConnectedAsync(await ConnectAsync(admin, restaurantId, otherAccount));
        Assert.False(moved.TestMode);
        Assert.Empty(stripe.AccountOf(first).Webhooks);
        Assert.Single(stripe.AccountOf(otherAccount).Webhooks);

        // The old account's webhook cannot be removed: the new connection still holds.
        var back = stripe.AddKey();
        stripe.Failure = call =>
            call.Method == HttpMethod.Delete && call.Key == otherAccount
                ? HttpStatusCode.InternalServerError
                : null;
        Assert.Equal(
            back[^4..],
            (await ConnectedAsync(await ConnectAsync(admin, restaurantId, back))).Last4
        );
        Assert.Single(stripe.AccountOf(otherAccount).Webhooks);
        Assert.Single(stripe.AccountOf(back).Webhooks);
    }

    [Fact]
    public async Task Connect_RestaurantDeletedMeanwhile_RemovesTheNewWebhook()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var key = host.StripeService.AddKey();
        host.StripeService.Failure = call =>
        {
            if (
                call.Method == HttpMethod.Post
                && call.Path == "/v1/webhook_endpoints"
                && call.Form.ContainsKey("api_version")
            )
            {
                using var db = database.CreateContext();
                db.Restaurants.Where(r => r.Id == restaurantId).ExecuteDelete();
            }
            return null;
        };
        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, key),
            HttpStatusCode.NotFound,
            "RESTAURANT_NOT_FOUND"
        );
        Assert.Empty(host.StripeService.AccountOf(key).Webhooks);
    }

    [Fact]
    public async Task Disconnect_ResetsPaymentModeAndRemovesTheWebhook()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var key = host.StripeService.AddKey();
        await ConnectedAsync(await ConnectAsync(admin, restaurantId, key));
        await SetPaymentModeAsync(restaurantId, PaymentMode.OnlineOnly);

        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DisconnectAsync(admin, restaurantId)).StatusCode
        );
        await using (var db = database.CreateContext())
        {
            Assert.False(await db.StripeAccounts.AnyAsync(a => a.RestaurantId == restaurantId));
            Assert.Equal(
                PaymentMode.OfflineOnly,
                (await db.Restaurants.SingleAsync(r => r.Id == restaurantId)).PaymentMode
            );
        }
        Assert.Empty(host.StripeService.AccountOf(key).Webhooks);
        Assert.Null(
            (
                await admin.GetFromJsonAsync<RestaurantDetail>(
                    $"/api/platform/restaurants/{restaurantId}"
                )
            )!
                .Restaurant
                .Stripe
        );

        // Repeating it, as recovery after a lost result may, changes nothing.
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DisconnectAsync(admin, restaurantId)).StatusCode
        );
        await AssertErrorAsync(
            await DisconnectAsync(admin, Guid.NewGuid()),
            HttpStatusCode.NotFound,
            "RESTAURANT_NOT_FOUND"
        );
    }

    [Fact]
    public async Task Disconnect_KeyNoLongerDecrypts_StillDisconnects()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync();
        var key = host.StripeService.AddKey();
        await ConnectedAsync(await ConnectAsync(admin, restaurantId, key));
        await using (var db = database.CreateContext())
            await db
                .StripeAccounts.Where(a => a.RestaurantId == restaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(a => a.RestrictedKeyCiphertext, "lost-key-ring")
                );

        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DisconnectAsync(admin, restaurantId)).StatusCode
        );
        await using (var db = database.CreateContext())
            Assert.False(await db.StripeAccounts.AnyAsync(a => a.RestaurantId == restaurantId));
        // Without the key the webhook cannot be removed; Stripe keeps it.
        Assert.Single(host.StripeService.AccountOf(key).Webhooks);
    }

    [Fact]
    public async Task DeleteRestaurant_Connected_CascadesAndRemovesTheWebhook()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var restaurantId = await SeedRestaurantAsync(RestaurantServiceStatus.Suspended);
        var key = host.StripeService.AddKey();
        await ConnectedAsync(await ConnectAsync(admin, restaurantId, key));

        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await WriteAsync(
                    admin,
                    $"/api/platform/restaurants/{restaurantId}",
                    new { },
                    HttpMethod.Delete
                )
            ).StatusCode
        );
        await using var db = database.CreateContext();
        Assert.False(await db.StripeAccounts.AnyAsync(a => a.RestaurantId == restaurantId));
        Assert.Empty(host.StripeService.AccountOf(key).Webhooks);
    }

    [Fact]
    public async Task DeleteRestaurant_WaitsForReplacement_RemovesTheCommittedWebhook()
    {
        var gate = new OnlineLockGate("FOR UPDATE", hold: false);
        using var host = new AccountTestHost(
            database,
            stripeOrigin: PublicOrigin,
            interceptor: gate
        );
        using var admin = await AdminAsync(host);
        var id = await SeedRestaurantAsync(RestaurantServiceStatus.Suspended);
        var connection = await PaymentTestData.ConnectAsync(
            database,
            host,
            id,
            PaymentMode.OfflineOnly,
            webhook: true
        );
        var hooks = host.StripeService.AccountOf(connection.Key).Webhooks;
        hooks["we_new"] = new(
            "we_new",
            WebhookUrl(id),
            connection.WebhookSecret!,
            StripeClient.ApiVersion,
            [StripeClient.WebhookEvent]
        );

        // Hold the same lock as ConnectAsync with the new webhook still uncommitted.
        await using var db = database.CreateContext();
        await using var transaction = await db.Database.BeginTransactionAsync();
        await RowLocks.RestaurantAsync(db, id, RowLock.Update, default);
        await db
            .StripeAccounts.Where(a => a.RestaurantId == id)
            .ExecuteUpdateAsync(u => u.SetProperty(a => a.WebhookEndpointId, "we_new"));
        var deletion = WriteAsync(
            admin,
            $"/api/platform/restaurants/{id}",
            new { },
            HttpMethod.Delete
        );
        await gate.Attempted.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await transaction.CommitAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await deletion).StatusCode);
        Assert.Empty(hooks);
    }

    [Fact]
    public async Task Connect_Logs_NeverContainTheKeyOrStripeMessages()
    {
        using var baseHost = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var logs = new CapturedLogs();
        using var host = baseHost.WithWebHostBuilder(builder =>
            builder.ConfigureLogging(logging =>
                logging.ClearProviders().AddProvider(logs).SetMinimumLevel(LogLevel.Trace)
            )
        );
        using var admin = host.CreateClient(
            new WebApplicationFactoryClientOptions
            {
                BaseAddress = new Uri("https://localhost"),
                AllowAutoRedirect = false,
            }
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (await LoginAsync(admin, await SeedAsync(database))).StatusCode
        );
        var restaurantId = await SeedRestaurantAsync();
        var stripe = baseHost.StripeService;
        var revoked = stripe.AddKey();
        stripe.Keys[revoked].Revoked = true;
        var outage = stripe.AddKey();
        var good = stripe.AddKey();
        stripe.Failure = call =>
            call.Key == outage || (call.Key == good && call.Method == HttpMethod.Get)
                ? HttpStatusCode.InternalServerError
                : null;

        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, revoked),
            HttpStatusCode.BadRequest,
            "STRIPE_KEY_REJECTED"
        );
        await AssertErrorAsync(
            await ConnectAsync(admin, restaurantId, outage),
            HttpStatusCode.ServiceUnavailable,
            "STRIPE_UNAVAILABLE"
        );
        // Connected, but the webhook sweep fails and is logged.
        Assert.True((await ConnectedAsync(await ConnectAsync(admin, restaurantId, good))).Webhook);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DisconnectAsync(admin, restaurantId)).StatusCode
        );

        Assert.Contains(logs.Entries, entry => entry.Message.Contains("HTTP 401"));
        Assert.Contains(logs.Entries, entry => entry.Message.Contains("HTTP 500"));
        var secrets = new[] { revoked, outage, good }
            .SelectMany(key => new[] { key, FakeStripeService.Mask(key), key[8..] })
            .Concat(stripe.Keys.Values.Select(info => info.Account.Id))
            .Concat(["whsec_", "Permission denied", "Invalid API Key"]);
        foreach (var secret in secrets)
            Assert.DoesNotContain(
                logs.Entries,
                entry => entry.Message.Contains(secret, StringComparison.Ordinal)
            );
    }

    [Theory]
    [InlineData("Production", null, false)]
    [InlineData("Production", "http://app.example.com", false)]
    [InlineData("Production", "https://app.example.com/", false)]
    [InlineData("Production", "https://app.example.com/shop", false)]
    [InlineData("Production", "https://App.example.com", false)]
    [InlineData("Production", "https://app.example.com", true)]
    [InlineData("Development", "http://localhost:5173", true)]
    [InlineData("Development", "", true)]
    public void Options_PublicOrigin_IsValidatedAtStartup(
        string environment,
        string? origin,
        bool valid
    )
    {
        using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment(environment);
            builder.UseSetting("ConnectionStrings:Default", database.ConnectionString);
            builder.UseSetting("Turnstile:Enabled", "false");
            builder.UseSetting("Stripe:PublicOrigin", origin);
        });
        if (valid)
            Assert.NotNull(factory.CreateClient());
        else
            Assert.Throws<Microsoft.Extensions.Options.OptionsValidationException>(() =>
                factory.CreateClient()
            );
    }

    private sealed record MissingBody(string Code, string[] Missing);

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Call_ReplacedKeyFinishesLate_DoesNotChangeNewKeysFailureMark(bool refused)
    {
        using var host = new AccountTestHost(database);
        using var admin = await AdminAsync(host);
        var id = await SeedRestaurantAsync();
        var stripe = host.StripeService;
        await ConnectedAsync(await ConnectAsync(admin, id, stripe.AddKey()));
        await using var db = database.CreateContext();
        var accounts = db.StripeAccounts.Where(a => a.RestaurantId == id);
        var failed = host.Clock.GetUtcNow().UtcDateTime.Date;
        if (!refused)
            await accounts.ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, failed));
        await using var scope = host.Services.CreateAsyncScope();
        var access = scope.ServiceProvider.GetRequiredService<StripeAccess>();
        var old = await access.ConnectionAsync(id, default);

        await ConnectedAsync(await ConnectAsync(admin, id, stripe.AddKey()));
        if (refused)
            await Assert.ThrowsAsync<StripeException>(() =>
                access.CallAsync<bool>(
                    old!,
                    _ => throw new StripeException(StripeFailure.KeyRefused)
                )
            );
        else
        {
            await accounts.ExecuteUpdateAsync(u => u.SetProperty(a => a.FailedAt, failed));
            await access.CallAsync(old!, _ => Task.FromResult(true));
        }
        Assert.Equal(refused ? (DateTime?)null : failed, (await accounts.SingleAsync()).FailedAt);
    }

    [Fact]
    public async Task Connect_ConcurrentReplacement_KeepsTheStoredWebhook()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        using var admin = await AdminAsync(host);
        var id = await SeedRestaurantAsync();
        var stripe = host.StripeService;
        var first = stripe.AddKey();
        var account = stripe.AccountOf(first);
        var next = stripe.AddKey(account);
        var sweeping = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        stripe.During = async call =>
        {
            if (
                call.Key == first
                && call.Method == HttpMethod.Get
                && call.Path == "/v1/webhook_endpoints"
            )
            {
                sweeping.SetResult();
                await release.Task.WaitAsync(TimeSpan.FromSeconds(10));
            }
        };
        var connecting = ConnectAsync(admin, id, first);
        await sweeping.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var replacing = ConnectAsync(admin, id, next);
        // Give the replacement a chance to finish while the first sweep is still outstanding.
        await Task.WhenAny(replacing, Task.Delay(400));
        release.TrySetResult();
        await ConnectedAsync(await connecting);
        await ConnectedAsync(await replacing);
        await using var db = database.CreateContext();
        var stored = await db.StripeAccounts.SingleAsync(a => a.RestaurantId == id);
        Assert.Equal(next[^4..], stored.KeyLast4);
        Assert.Equal(stored.WebhookEndpointId, Assert.Single(account.Webhooks.Values).Id);
    }

    private async Task<HttpClient> AdminAsync(AccountTestHost host)
    {
        var browser = host.Browser();
        Assert.Equal(
            HttpStatusCode.OK,
            (await LoginAsync(browser, await SeedAsync(database))).StatusCode
        );
        return browser;
    }

    private async Task<Guid> SeedRestaurantAsync(
        RestaurantServiceStatus status = RestaurantServiceStatus.Active
    )
    {
        await using var db = database.CreateContext();
        var restaurant = new Restaurant
        {
            Name = "Stripe",
            DefaultLanguage = "it",
            ServiceStatus = status,
            OnlineEnabled = true,
            Slug = $"stripe-{Guid.NewGuid():N}"[..30],
        };
        db.Restaurants.Add(restaurant);
        await db.SaveChangesAsync();
        return restaurant.Id;
    }

    private async Task SetPaymentModeAsync(Guid restaurantId, PaymentMode mode)
    {
        await using var db = database.CreateContext();
        await db
            .Restaurants.Where(r => r.Id == restaurantId)
            .ExecuteUpdateAsync(u => u.SetProperty(r => r.PaymentMode, mode));
    }

    private static Task<HttpResponseMessage> ConnectAsync(
        HttpClient admin,
        Guid restaurantId,
        string key
    ) => WriteAsync(admin, Path(restaurantId), new { restrictedKey = key }, HttpMethod.Put);

    private static Task<HttpResponseMessage> DisconnectAsync(HttpClient admin, Guid restaurantId) =>
        WriteAsync(admin, Path(restaurantId), new { }, HttpMethod.Delete);

    private static async Task<StripeConnectionSummary> ConnectedAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<StripeConnectionSummary>())!;
    }
}
