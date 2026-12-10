using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Payments;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.OnlineTestData;
using static TavoloFlow.Api.Tests.PaymentTestData;
using static TavoloFlow.Api.Tests.PlatformAccountTests;

namespace TavoloFlow.Api.Tests;

// While online payments are pending (a payment page or hold not settled, an open prepaid order, a refund
// due), the settlement still needs the restaurant's Stripe account: the platform can neither disconnect
// it nor delete the restaurant, and only a key of the same account may replace the connection.
public sealed class PendingPaymentsTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    private const string PublicOrigin = "https://pay.tavoloflow.test";

    [Fact]
    public async Task Disconnect_PaymentsPending_RefusedUntilSettled()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var admin = await AdminAsync(host);
        using var owner = await LoginAsync(host, shop.Owner);

        // A payment page the customer has not paid: until Stripe lapses it, it can still be paid.
        using var unpaid = host.Browser();
        var unpaidId = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(unpaid, shop, Body(unpaidId, shop)));
        await AssertKeptAsync(await DisconnectAsync(admin, shop.RestaurantId), shop, connection);
        host.Clock.Advance(OnlinePayments.PaymentWindow);
        host.StripeService.Expire((await RequestAsync(database, unpaidId)).CheckoutSessionId!);
        await host.SettleAsync();

        // A hold waiting for staff, then rejected and not yet released.
        using var held = await PaidAsync(database, host, shop);
        await AssertKeptAsync(await DisconnectAsync(admin, shop.RestaurantId), shop, connection);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(owner, held.Request.Id)).StatusCode
        );
        await AssertKeptAsync(await DisconnectAsync(admin, shop.RestaurantId), shop, connection);
        await host.SettleAsync();

        // An open prepaid order, then its refund once collected with a dish cancelled.
        var (_, sessionId) = await AcceptedAsync(database, host, shop, owner);
        await AssertKeptAsync(await DisconnectAsync(admin, shop.RestaurantId), shop, connection);
        await CollectWithOneDishCancelledAsync(owner, sessionId);
        await AssertKeptAsync(await DisconnectAsync(admin, shop.RestaurantId), shop, connection);
        await host.SettleAsync();
        Assert.Single(host.StripeService.Refunds);

        // A request whose page Stripe never created holds no money: it does not keep the connection.
        host.StripeService.Failure = call =>
            call.Method == HttpMethod.Post && call.Path == "/v1/checkout/sessions"
                ? HttpStatusCode.ServiceUnavailable
                : null;
        using var pageless = host.Browser();
        await AssertErrorAsync(
            await SubmitAsync(pageless, shop, Body(Guid.NewGuid(), shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        host.StripeService.Failure = null;
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DisconnectAsync(admin, shop.RestaurantId)).StatusCode
        );
        await using var db = database.CreateContext();
        Assert.False(await db.StripeAccounts.AnyAsync(a => a.RestaurantId == shop.RestaurantId));
        Assert.Equal(
            PaymentMode.OfflineOnly,
            (await db.Restaurants.SingleAsync(r => r.Id == shop.RestaurantId)).PaymentMode
        );
    }

    [Fact]
    public async Task Connect_PaymentsPending_AcceptsOnlyAKeyOfTheSameAccount()
    {
        using var logs = new CapturedLogs();
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin, logs: logs);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        var stripe = host.StripeService;
        using var admin = await AdminAsync(host);
        using var owner = await LoginAsync(host, shop.Owner);
        var other = stripe.AddKey();
        var same = stripe.AddKey(stripe.AccountOf(connection.Key));

        // Only a payment page so far: the other account's key cannot read it.
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var page = (await RequestAsync(database, id)).CheckoutSessionId!;
        await AssertKeptAsync(
            await ReplaceKeyAsync(admin, shop.RestaurantId, other),
            shop,
            connection
        );
        Assert.Equal($"/v1/checkout/sessions/{page}", Reads(host, other).Single().Path);
        Assert.Empty(stripe.AccountOf(other).Webhooks);

        // Held: the check reads the payment intent.
        stripe.Complete(page, host.Clock.GetUtcNow());
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));
        var request = await RequestAsync(database, id);
        await AssertKeptAsync(
            await ReplaceKeyAsync(admin, shop.RestaurantId, other),
            shop,
            connection
        );
        Assert.Equal(
            $"/v1/payment_intents/{request.PaymentIntentId}",
            Reads(host, other).Last().Path
        );
        Assert.Empty(stripe.AccountOf(other).Webhooks);

        // A key of the same account reads it and replaces the connection; staff capture with it.
        Assert.Equal(same[^4..], (await ReplacedAsync(admin, shop.RestaurantId, same)).Last4);
        Assert.Single(stripe.AccountOf(same).Webhooks);
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(owner, request.Id)).StatusCode);
        Assert.Contains(stripe.Calls, c => c.Key == same && c.Path.EndsWith("/capture"));

        // The key in use is revoked: a rejected hold waits until a key of the same account replaces it.
        using var rejected = await PaidAsync(database, host, shop);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(owner, rejected.Request.Id)).StatusCode
        );
        stripe.Keys[same].Revoked = true;
        await host.SettleAsync();
        Assert.Empty(stripe.Cancels);
        Assert.NotNull((await ConnectionAsync(shop.RestaurantId)).FailedAt);
        var fresh = stripe.AddKey(stripe.AccountOf(connection.Key));
        Assert.Null((await ReplacedAsync(admin, shop.RestaurantId, fresh)).FailedAt);
        await host.SettleAsync();
        Assert.Equal([rejected.Request.PaymentIntentId!], stripe.Cancels);

        // The refused reads were logged with their status, never with a key or an account.
        Assert.Contains(logs.Entries, entry => entry.Message.Contains("HTTP 404"));
        var secrets = new[] { connection.Key, other, same, fresh }
            .SelectMany(key => new[] { key, FakeStripeService.Mask(key), key[8..] })
            .Concat(stripe.Keys.Values.Select(info => info.Account.Id).Distinct())
            .Concat([page, request.PaymentIntentId!]);
        foreach (var secret in secrets)
            Assert.DoesNotContain(
                logs.Entries,
                entry => entry.Message.Contains(secret, StringComparison.Ordinal)
            );
    }

    [Fact]
    public async Task Connect_PaymentAppearsDuringReplacement_RefusesOnce()
    {
        using var host = new AccountTestHost(database, stripeOrigin: PublicOrigin);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        var stripe = host.StripeService;
        using var admin = await AdminAsync(host);
        var same = stripe.AddKey(stripe.AccountOf(connection.Key));
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        // After the check found nothing pending, a customer gets a page made with the stored key.
        var armed = 1;
        stripe.During = async call =>
        {
            if (
                call.Key == same
                && call.Method == HttpMethod.Post
                && call.Path == "/v1/webhook_endpoints"
                && call.Form.ContainsKey("api_version")
                && Interlocked.Exchange(ref armed, 0) == 1
            )
                await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        };

        await AssertKeptAsync(
            await ReplaceKeyAsync(admin, shop.RestaurantId, same),
            shop,
            connection
        );
        Assert.NotNull((await RequestAsync(database, id)).CheckoutSessionId);
        // The refused replacement removed the webhook it had created.
        Assert.Empty(stripe.AccountOf(same).Webhooks);

        // Trying again checks the new page with the new key: same account, so it replaces.
        Assert.Equal(same[^4..], (await ReplacedAsync(admin, shop.RestaurantId, same)).Last4);
        Assert.Single(stripe.AccountOf(same).Webhooks);
    }

    [Fact]
    public async Task Pay_ConnectionChangesWhilePageIsCreated_NeverOffersTheOldPage()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var stripe = host.StripeService;
        using var admin = await AdminAsync(host);

        // Replaced by another account's key while Stripe creates the page.
        var replaced = await SeedShopAsync(database);
        var old = await ConnectAsync(database, host, replaced.RestaurantId, PaymentMode.Either);
        var other = stripe.AddKey();
        OnPageCreation(
            host,
            old.Key,
            async () =>
                Assert.Equal(
                    HttpStatusCode.OK,
                    (await ReplaceKeyAsync(admin, replaced.RestaurantId, other)).StatusCode
                )
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        await AssertErrorAsync(
            await SubmitAsync(customer, replaced, Body(id, replaced)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        // Stripe made a page in the old account, but it was neither stored nor offered.
        Assert.Single(stripe.AccountOf(old.Key).Checkouts);
        Assert.Null((await RequestAsync(database, id)).CheckoutSessionId);
        // Sending the order again makes its page with the key now connected.
        var retried = await SubmittedAsync(
            await SubmitAsync(customer, replaced, Body(id, replaced)),
            HttpStatusCode.OK
        );
        var page = (await RequestAsync(database, id)).CheckoutSessionId!;
        Assert.Equal(stripe.AccountOf(other).Checkouts[page].Url, retried.PaymentUrl);

        // Disconnected while Stripe creates the page.
        var disconnected = await SeedShopAsync(database);
        var gone = await ConnectAsync(
            database,
            host,
            disconnected.RestaurantId,
            PaymentMode.Either
        );
        OnPageCreation(
            host,
            gone.Key,
            async () =>
                Assert.Equal(
                    HttpStatusCode.NoContent,
                    (await DisconnectAsync(admin, disconnected.RestaurantId)).StatusCode
                )
        );
        using var late = host.Browser();
        var lateId = Guid.NewGuid();
        await AssertErrorAsync(
            await SubmitAsync(late, disconnected, Body(lateId, disconnected)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        Assert.Single(stripe.AccountOf(gone.Key).Checkouts);
        Assert.Null((await RequestAsync(database, lateId)).CheckoutSessionId);
    }

    [Fact]
    public async Task DeleteRestaurant_PaymentsPending_RefusedUntilSettled()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.Either,
            webhook: true
        );
        host.StripeService.AccountOf(connection.Key).Webhooks["we_test"] = new(
            "we_test",
            $"{PublicOrigin}/api/webhooks/stripe/{shop.RestaurantId}",
            connection.WebhookSecret!,
            StripeClient.ApiVersion,
            [StripeClient.WebhookEvent]
        );
        using var admin = await AdminAsync(host);
        using var owner = await LoginAsync(host, shop.Owner);
        var (_, sessionId) = await AcceptedAsync(database, host, shop, owner);

        await AssertErrorAsync(
            await DeleteRestaurantAsync(admin, shop.RestaurantId),
            HttpStatusCode.Conflict,
            "RESTAURANT_NOT_SUSPENDED"
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await WriteAsync(
                    admin,
                    $"/api/platform/restaurants/{shop.RestaurantId}/service-status",
                    new { status = "SUSPENDED" },
                    HttpMethod.Patch
                )
            ).StatusCode
        );
        await AssertKeptAsync(
            await DeleteRestaurantAsync(admin, shop.RestaurantId),
            shop,
            connection
        );

        // While suspended the owner still closes the bill; its refund keeps the restaurant until made.
        await CollectWithOneDishCancelledAsync(owner, sessionId);
        await AssertKeptAsync(
            await DeleteRestaurantAsync(admin, shop.RestaurantId),
            shop,
            connection
        );
        await using (var db = database.CreateContext())
            Assert.True(await db.DiningSessions.AnyAsync(s => s.Id == sessionId));

        await host.SettleAsync();
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await DeleteRestaurantAsync(admin, shop.RestaurantId)).StatusCode
        );
        await using (var db = database.CreateContext())
        {
            Assert.False(await db.Restaurants.AnyAsync(r => r.Id == shop.RestaurantId));
            Assert.False(
                await db.StripeAccounts.AnyAsync(a => a.RestaurantId == shop.RestaurantId)
            );
            Assert.False(
                await db.OnlineRequests.AnyAsync(r => r.RestaurantId == shop.RestaurantId)
            );
        }
        Assert.Empty(host.StripeService.AccountOf(connection.Key).Webhooks);
    }

    // Refused with PAYMENTS_PENDING, the connection and payment mode unchanged.
    private async Task AssertKeptAsync(
        HttpResponseMessage response,
        OnlineShop shop,
        Connection connection
    )
    {
        await AssertErrorAsync(response, HttpStatusCode.Conflict, "PAYMENTS_PENDING");
        Assert.Equal(connection.Key[^4..], (await ConnectionAsync(shop.RestaurantId)).KeyLast4);
        await using var db = database.CreateContext();
        Assert.Equal(
            PaymentMode.Either,
            (await db.Restaurants.SingleAsync(r => r.Id == shop.RestaurantId)).PaymentMode
        );
    }

    private async Task<StripeAccount> ConnectionAsync(Guid restaurantId)
    {
        await using var db = database.CreateContext();
        return await db
            .StripeAccounts.AsNoTracking()
            .SingleAsync(a => a.RestaurantId == restaurantId);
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

    // Runs a platform write while Stripe creates the first payment page with this key.
    private static void OnPageCreation(AccountTestHost host, string key, Func<Task> write)
    {
        var armed = 1;
        host.StripeService.During = async call =>
        {
            if (
                call.Key == key
                && call.Method == HttpMethod.Post
                && call.Path == "/v1/checkout/sessions"
                && call.Form.ContainsKey("client_reference_id")
                && Interlocked.Exchange(ref armed, 0) == 1
            )
                await write();
        };
    }

    // The reads a key made: the same-account check reads one pending payment.
    private static FakeStripeService.Call[] Reads(AccountTestHost host, string key) =>
        host.StripeService.Calls.Where(c => c.Key == key && c.Method == HttpMethod.Get).ToArray();

    private static string StripePath(Guid restaurantId) =>
        $"/api/platform/restaurants/{restaurantId}/stripe";

    private static Task<HttpResponseMessage> ReplaceKeyAsync(
        HttpClient admin,
        Guid restaurantId,
        string key
    ) => WriteAsync(admin, StripePath(restaurantId), new { restrictedKey = key }, HttpMethod.Put);

    private static async Task<StripeConnectionSummary> ReplacedAsync(
        HttpClient admin,
        Guid restaurantId,
        string key
    )
    {
        var response = await ReplaceKeyAsync(admin, restaurantId, key);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<StripeConnectionSummary>())!;
    }

    private static Task<HttpResponseMessage> DisconnectAsync(HttpClient admin, Guid restaurantId) =>
        WriteAsync(admin, StripePath(restaurantId), new { }, HttpMethod.Delete);

    private static Task<HttpResponseMessage> DeleteRestaurantAsync(
        HttpClient admin,
        Guid restaurantId
    ) => WriteAsync(admin, $"/api/platform/restaurants/{restaurantId}", new { }, HttpMethod.Delete);

    private static Task<HttpResponseMessage> RejectAsync(HttpClient staff, Guid requestId) =>
        PostAsync(
            staff,
            $"/api/staff/online/requests/{requestId}/reject",
            new { reason = (string?)null }
        );
}
