using System.Net;
using System.Text;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Payments;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.OnlineTestData;
using static TavoloFlow.Api.Tests.PaymentTestData;

namespace TavoloFlow.Api.Tests;

// POST /api/webhooks/stripe/{restaurantId} (design §17.8): Stripe's servers call it without a browser
// identity or CSRF token; the restaurant's signing secret proves each event, and the payment page is read
// back from Stripe before the hold is recorded with the same write as the status page's return check.
public sealed class StripeWebhookTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    [Fact]
    public async Task Webhook_SignedCompletion_RecordsTheHoldOnce()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var request = await RequestAsync(database, id);
        host.StripeService.Complete(request.CheckoutSessionId!, MondayNoon.AddMinutes(1));
        host.Clock.Advance(TimeSpan.FromMinutes(1));
        var payload = CompletedEvent(request.CheckoutSessionId!, request.Id.ToString("D"));
        using var stripe = host.CreateClient();

        var first = await WebhookAsync(
            stripe,
            shop.RestaurantId,
            payload,
            Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow())
        );
        Assert.Equal(HttpStatusCode.NoContent, first.StatusCode);
        var recorded = await RequestAsync(database, id);
        Assert.Equal(MondayNoon.UtcDateTime.AddMinutes(1), recorded.AuthorizedAt);
        Assert.Equal(MondayNoon.UtcDateTime.AddMinutes(11), recorded.ExpiresAt);
        Assert.Equal("WAITING", (await StatusAsync(customer, submitted.StatusToken)).Phase);

        // Stripe retries and repeats: already recorded, so no Stripe call and no change.
        var reads = host.StripeService.Calls.Count(c => c.Method == HttpMethod.Get);
        host.Clock.Advance(TimeSpan.FromMinutes(1));
        var again = await WebhookAsync(
            stripe,
            shop.RestaurantId,
            payload,
            Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow())
        );
        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        Assert.Equal(reads, host.StripeService.Calls.Count(c => c.Method == HttpMethod.Get));
        Assert.Equal(recorded.ExpiresAt, (await RequestAsync(database, id)).ExpiresAt);

        // Events this server ignores still answer 2xx, so Stripe stops: another type, and pages it did
        // not create (the restaurant's own Stripe business).
        foreach (
            var ignored in new[]
            {
                CompletedEvent(
                    request.CheckoutSessionId!,
                    request.Id.ToString("D"),
                    "charge.refunded"
                ),
                CompletedEvent("cs_test_elsewhere", null),
                CompletedEvent("cs_test_elsewhere", Guid.NewGuid().ToString("D")),
                Encoding.UTF8.GetBytes("not json"),
            }
        )
            Assert.Equal(
                HttpStatusCode.NoContent,
                (
                    await WebhookAsync(
                        stripe,
                        shop.RestaurantId,
                        ignored,
                        Signature(ignored, connection.WebhookSecret!, host.Clock.GetUtcNow())
                    )
                ).StatusCode
            );
    }

    [Fact]
    public async Task Webhook_UnsignedOrStale_IsRefusedAndWritesNothing()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var other = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        var otherConnection = await ConnectAsync(
            database,
            host,
            other.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var request = await RequestAsync(database, id);
        host.StripeService.Complete(request.CheckoutSessionId!, MondayNoon);
        var payload = CompletedEvent(request.CheckoutSessionId!, request.Id.ToString("D"));
        var now = host.Clock.GetUtcNow();
        using var stripe = host.CreateClient();

        foreach (
            var (restaurantId, signature) in new (Guid, string?)[]
            {
                (shop.RestaurantId, null),
                (shop.RestaurantId, "t=1,v1=00"),
                // Another restaurant's secret, or this restaurant's event sent to another endpoint.
                (shop.RestaurantId, Signature(payload, otherConnection.WebhookSecret!, now)),
                (other.RestaurantId, Signature(payload, connection.WebhookSecret!, now)),
                // A changed body, an old or a future timestamp.
                (
                    shop.RestaurantId,
                    Signature([.. payload, (byte)' '], connection.WebhookSecret!, now)
                ),
                (
                    shop.RestaurantId,
                    Signature(payload, connection.WebhookSecret!, now.AddMinutes(-6))
                ),
                (
                    shop.RestaurantId,
                    Signature(payload, connection.WebhookSecret!, now.AddMinutes(6))
                ),
                // A restaurant without a connection has no secret at all.
                (Guid.NewGuid(), Signature(payload, connection.WebhookSecret!, now)),
            }
        )
            await AssertErrorAsync(
                await WebhookAsync(stripe, restaurantId, payload, signature),
                HttpStatusCode.BadRequest,
                "STRIPE_SIGNATURE_INVALID"
            );
        Assert.Null((await RequestAsync(database, id)).AuthorizedAt);
        Assert.DoesNotContain(host.StripeService.Calls, c => c.Method == HttpMethod.Get);

        // Within the tolerance it goes through.
        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await WebhookAsync(
                    stripe,
                    shop.RestaurantId,
                    payload,
                    Signature(payload, connection.WebhookSecret!, now.AddMinutes(-4))
                )
            ).StatusCode
        );
        Assert.NotNull((await RequestAsync(database, id)).AuthorizedAt);
    }

    [Fact]
    public async Task Webhook_PageThatDoesNotConfirm_WritesNothingAndStripeOutageRetries()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var request = await RequestAsync(database, id);
        var checkout = host.StripeService.CheckoutOf(request.CheckoutSessionId!);
        var payload = CompletedEvent(checkout.Id, request.Id.ToString("D"));
        using var stripe = host.CreateClient();
        Task<HttpResponseMessage> SendAsync() =>
            WebhookAsync(
                stripe,
                shop.RestaurantId,
                payload,
                Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow())
            );

        // The body is never trusted: a page still open, or a hold for less than the order, records nothing.
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync()).StatusCode);
        host.StripeService.Complete(checkout.Id, MondayNoon);
        checkout.CapturableCents = checkout.AmountCents - 1;
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync()).StatusCode);
        checkout.CapturableCents = checkout.AmountCents;
        checkout.IntentStatus = "canceled";
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync()).StatusCode);
        Assert.Null((await RequestAsync(database, id)).AuthorizedAt);

        // Stripe unreachable while reading the page back: 5xx, so Stripe retries later.
        checkout.IntentStatus = "requires_capture";
        host.StripeService.Failure = call =>
            call.Method == HttpMethod.Get ? HttpStatusCode.InternalServerError : null;
        Assert.Equal(HttpStatusCode.ServiceUnavailable, (await SendAsync()).StatusCode);
        Assert.Null((await RequestAsync(database, id)).AuthorizedAt);
        host.StripeService.Failure = null;
        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync()).StatusCode);
        Assert.NotNull((await RequestAsync(database, id)).AuthorizedAt);
    }

    [Fact]
    public async Task Webhook_DevelopmentSecret_SignsOnlyConnectionsWithoutTheirOwn()
    {
        const string ListenSecret = "whsec_stripe_listen_test";
        using var host = new AccountTestHost(database, stripeWebhookSecret: ListenSecret);
        host.Clock.Set(MondayNoon);
        var local = await SeedShopAsync(database);
        var hosted = await SeedShopAsync(database);
        await ConnectAsync(database, host, local.RestaurantId, PaymentMode.OnlineOnly);
        var hostedConnection = await ConnectAsync(
            database,
            host,
            hosted.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        using var customer = host.Browser();
        using var stripe = host.CreateClient();
        foreach (var (shop, accepted) in new[] { (local, true), (hosted, false) })
        {
            var id = Guid.NewGuid();
            await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
            var request = await RequestAsync(database, id);
            host.StripeService.Complete(request.CheckoutSessionId!, MondayNoon);
            var payload = CompletedEvent(request.CheckoutSessionId!, request.Id.ToString("D"));
            var response = await WebhookAsync(
                stripe,
                shop.RestaurantId,
                payload,
                Signature(payload, ListenSecret, host.Clock.GetUtcNow())
            );
            Assert.Equal(
                accepted ? HttpStatusCode.NoContent : HttpStatusCode.BadRequest,
                response.StatusCode
            );
            Assert.Equal(accepted, (await RequestAsync(database, id)).AuthorizedAt is not null);
        }
        Assert.NotNull(hostedConnection.WebhookSecret);

        // Outside Development the setting stops the server from starting.
        using var production = new AccountTestHost(
            database,
            production: true,
            stripeWebhookSecret: ListenSecret
        );
        var error = Assert.Throws<OptionsValidationException>(() => production.CreateClient());
        Assert.Contains("DevelopmentWebhookSecret", error.Message);
    }

    [Fact]
    public async Task Payments_Logs_NeverContainKeysSecretsSignaturesOrPages()
    {
        using var logs = new CapturedLogs();
        using var host = new AccountTestHost(database, logs: logs);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.OnlineOnly,
            webhook: true
        );
        using var customer = host.Browser();
        using var stripe = host.CreateClient();

        // A failed page, a page that opens, a bad and a good signature, and a mismatched hold.
        var failedId = Guid.NewGuid();
        host.StripeService.Failure = _ => HttpStatusCode.BadGateway;
        await SubmitAsync(customer, shop, Body(failedId, shop));
        host.StripeService.Failure = null;
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var request = await RequestAsync(database, id);
        var checkout = host.StripeService.CheckoutOf(request.CheckoutSessionId!);
        host.StripeService.Complete(checkout.Id, MondayNoon);
        checkout.CapturableCents = 1;
        var payload = CompletedEvent(checkout.Id, request.Id.ToString("D"));
        var signature = Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow());
        await WebhookAsync(stripe, shop.RestaurantId, payload, "t=1,v1=" + new string('0', 64));
        await WebhookAsync(stripe, shop.RestaurantId, payload, signature);

        Assert.Contains(logs.Entries, entry => entry.Message.Contains("amount differs"));
        Assert.Contains(logs.Entries, entry => entry.Message.Contains("invalid signature"));
        foreach (
            var secret in new[]
            {
                connection.Key,
                connection.Key[^4..],
                connection.WebhookSecret!,
                signature,
                submitted.PaymentUrl!,
                checkout.Id,
                submitted.StatusToken,
                "Marco Rossi",
                "2400",
            }
        )
            Assert.DoesNotContain(
                logs.Entries,
                entry => entry.Message.Contains(secret, StringComparison.Ordinal)
            );
        Assert.DoesNotContain(
            logs.Entries,
            entry =>
                entry.Category.StartsWith(
                    "System.Net.Http.HttpClient.stripe.",
                    StringComparison.Ordinal
                )
        );
    }
}
