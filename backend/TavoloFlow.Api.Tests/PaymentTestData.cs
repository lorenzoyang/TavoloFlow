using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TavoloFlow.Api.Billing;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Ordering;
using TavoloFlow.Api.Payments;
using static TavoloFlow.Api.Tests.AccountTestHost;

namespace TavoloFlow.Api.Tests;

// Shared by the online payment tests: a Stripe connection stored as the platform would store it, order
// bodies with a payment method, and Stripe's webhook signature.
internal static class PaymentTestData
{
    // Monday 12:00 in Rome, inside the test shop's hours.
    public static readonly DateTimeOffset MondayNoon = new(2026, 11, 16, 11, 0, 0, TimeSpan.Zero);

    public const string Address = "Via Roma 1, Prato";

    public sealed record Connection(string Key, string? WebhookSecret);

    // A request paid online whose hold the return check recorded: it waits for staff.
    public sealed record Paid(
        HttpClient Customer,
        OnlineSubmissionResponse Submitted,
        OnlineRequest Request
    ) : IDisposable
    {
        public void Dispose() => Customer.Dispose();
    }

    public static async Task<Paid> PaidAsync(
        PostgreSqlFixture database,
        AccountTestHost host,
        OnlineShop shop,
        Func<Guid, object>? body = null
    )
    {
        var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(
            await SubmitAsync(customer, shop, body?.Invoke(id) ?? Body(id, shop))
        );
        host.StripeService.Complete(
            (await RequestAsync(database, id)).CheckoutSessionId!,
            host.Clock.GetUtcNow()
        );
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));
        var request = await RequestAsync(database, id);
        Assert.NotNull(request.AuthorizedAt);
        return new(customer, submitted, request);
    }

    public static Task<HttpResponseMessage> AcceptAsync(
        HttpClient staff,
        Guid requestId,
        int minutes = 20
    ) =>
        PostAsync(
            staff,
            $"/api/staff/online/requests/{requestId}/accept",
            new { estimatedMinutes = minutes }
        );

    // A prepaid pickup of two separate ramen lines, accepted: 24 € captured.
    public static async Task<(Paid Paid, Guid SessionId)> AcceptedAsync(
        PostgreSqlFixture database,
        AccountTestHost host,
        OnlineShop shop,
        HttpClient staff,
        Func<Guid, object>? body = null
    )
    {
        var paid = await PaidAsync(
            database,
            host,
            shop,
            body
                ?? (
                    id =>
                        Body(
                            id,
                            shop,
                            items:
                            [
                                new OrderLineInput(shop.Dish.Id, 1, shop.Dish.PriceCents, null, []),
                                new OrderLineInput(
                                    shop.Dish.Id,
                                    1,
                                    shop.Dish.PriceCents,
                                    "senza cipolla",
                                    []
                                ),
                            ]
                        )
                )
        );
        var response = await PaymentTestData.AcceptAsync(staff, paid.Request.Id);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OnlineActiveOrderResponse>())!;
        return (paid, order.SessionId);
    }

    public static async Task<(Guid OrderId, Guid ItemId)[]> LinesAsync(
        HttpClient staff,
        Guid sessionId
    ) =>
        (await staff.GetFromJsonAsync<BillPage>($"/api/staff/sessions/{sessionId}/bill"))!
            .Orders.SelectMany(o => o.Items.Select(i => (o.Id, i.Id)))
            .ToArray();

    public static string ItemPath((Guid OrderId, Guid ItemId) line, string action) =>
        $"/api/staff/orders/{line.OrderId}/items/{line.ItemId}/{action}";

    public static async Task<BillSummaryResponse> BillAsync(HttpClient staff, Guid sessionId) =>
        (await staff.GetFromJsonAsync<BillPage>($"/api/staff/sessions/{sessionId}/bill"))!.Summary;

    public static Task<HttpResponseMessage> CloseAsync(
        HttpClient owner,
        string closure,
        BillSummaryResponse bill
    ) =>
        closure switch
        {
            "PAID" => PostAsync(
                owner,
                $"/api/owner/sessions/{bill.SessionId}/checkout",
                new
                {
                    expectedBillVersion = bill.BillVersion,
                    confirmedTotalCents = bill.TotalAmountCents,
                }
            ),
            "NO_SHOW" => PostAsync(
                owner,
                $"/api/owner/sessions/{bill.SessionId}/close-no-show",
                new
                {
                    expectedBillVersion = bill.BillVersion,
                    confirmedTotalCents = bill.TotalAmountCents,
                    noShowConfirmed = true,
                }
            ),
            _ => PostAsync(
                owner,
                $"/api/staff/sessions/{bill.SessionId}/close-void",
                new
                {
                    expectedBillVersion = bill.BillVersion,
                    confirmedTotalCents = 0,
                    guestsLeftConfirmed = true,
                }
            ),
        };

    // Collected after the kitchen cancelled one of the two dishes: 12 € due back.
    public static async Task CollectWithOneDishCancelledAsync(HttpClient owner, Guid sessionId)
    {
        var lines = await LinesAsync(owner, sessionId);
        Assert.Equal(
            HttpStatusCode.OK,
            (await PostAsync(owner, ItemPath(lines[0], "cancel"), new { })).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (await PostAsync(owner, ItemPath(lines[1], "ready"), new { })).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (await CloseAsync(owner, "PAID", await BillAsync(owner, sessionId))).StatusCode
        );
    }

    public static object Quote(AccountTestHost host, OnlineShop shop) =>
        new
        {
            quote = host
                .Services.GetRequiredService<DeliveryQuotes>()
                .Sign(
                    shop.RestaurantId,
                    OnlineDelivery.NormalizeAddress(Address)!,
                    43.880153m,
                    11.096122m,
                    2000,
                    host.Clock.GetUtcNow().UtcDateTime + DeliveryQuotes.Lifetime
                ),
            feeCents = 200L,
        };

    // 2 € within 3 km, 4 € within 6 km.
    public static async Task EnableDeliveryAsync(PostgreSqlFixture database, OnlineShop shop)
    {
        await using var db = database.CreateContext();
        db.DeliveryTiers.AddRange(
            new DeliveryTier
            {
                RestaurantId = shop.RestaurantId,
                MaxMeters = 3000,
                FeeCents = 200,
            },
            new DeliveryTier
            {
                RestaurantId = shop.RestaurantId,
                MaxMeters = 6000,
                FeeCents = 400,
            }
        );
        await db.SaveChangesAsync();
        await db
            .Restaurants.Where(r => r.Id == shop.RestaurantId)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(r => r.DeliveryEnabled, true)
                    .SetProperty(r => r.DeliveryOriginLat, 43.880153m)
                    .SetProperty(r => r.DeliveryOriginLng, 11.096122m)
            );
    }

    public static async Task SeedCouponAsync(
        PostgreSqlFixture database,
        OnlineShop shop,
        string code,
        int percentOff
    )
    {
        await using var db = database.CreateContext();
        db.OnlineCoupons.Add(
            new OnlineCoupon
            {
                RestaurantId = shop.RestaurantId,
                Code = code,
                PercentOff = percentOff,
            }
        );
        await db.SaveChangesAsync();
    }

    // A test-mode connection with the fake service's key, and the payment mode set. With a webhook it
    // stores a signing secret, as an HTTPS connection does.
    public static async Task<Connection> ConnectAsync(
        PostgreSqlFixture database,
        AccountTestHost host,
        Guid restaurantId,
        PaymentMode mode,
        bool prepayScheduledPickup = true,
        bool webhook = false
    )
    {
        var key = host.StripeService.AddKey();
        var secret = webhook
            ? "whsec_" + Convert.ToHexString(RandomNumberGenerator.GetBytes(16))
            : null;
        var secrets = host.Services.GetRequiredService<StripeSecrets>();
        await using var db = database.CreateContext();
        db.StripeAccounts.Add(
            new StripeAccount
            {
                RestaurantId = restaurantId,
                RestrictedKeyCiphertext = secrets.ProtectKey(restaurantId, key),
                KeyLast4 = key[^4..],
                TestMode = true,
                WebhookEndpointId = webhook ? "we_test" : null,
                WebhookSecretCiphertext = secret is null
                    ? null
                    : secrets.ProtectWebhookSecret(restaurantId, secret),
                ConnectedAt = host.Clock.GetUtcNow().UtcDateTime,
            }
        );
        await db.SaveChangesAsync();
        await db
            .Restaurants.Where(r => r.Id == restaurantId)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(r => r.PaymentMode, mode)
                    .SetProperty(r => r.PrepayScheduledPickup, prepayScheduledPickup)
            );
        return new(key, secret);
    }

    public static object Body(
        Guid id,
        OnlineShop shop,
        string? paymentMethod = "ONLINE",
        string? language = "it",
        int quantity = 2,
        string fulfillment = "PICKUP",
        string? address = null,
        object? deliveryQuote = null,
        object? coupon = null,
        DateTime? requestedPickupAt = null,
        OrderLineInput[]? items = null
    ) =>
        new
        {
            clientRequestId = id,
            fulfillment,
            customerName = "Marco Rossi",
            customerPhone = "+39 333 123 4567",
            deliveryAddress = address,
            deliveryNotes = (string?)null,
            items = items
                ?? [new OrderLineInput(shop.Dish.Id, quantity, shop.Dish.PriceCents, null, [])],
            coupon,
            deliveryQuote,
            requestedPickupAt,
            paymentMethod,
            language,
        };

    public static async Task<HttpResponseMessage> SubmitAsync(
        HttpClient client,
        OnlineShop shop,
        object body
    ) =>
        await PostAsync(
            client,
            $"/api/public/r/{shop.Slug}/requests",
            body,
            await PublicCsrfAsync(client)
        );

    public static async Task<OnlineSubmissionResponse> SubmittedAsync(
        HttpResponseMessage response,
        HttpStatusCode status = HttpStatusCode.Created
    )
    {
        Assert.Equal(status, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<OnlineSubmissionResponse>())!;
    }

    public static async Task<HttpResponseMessage> PaymentCheckAsync(
        HttpClient client,
        string token
    ) =>
        await PostAsync(
            client,
            $"/api/public/online-orders/{token}/payment-check",
            new { },
            await PublicCsrfAsync(client)
        );

    public static async Task<string?> PaymentUrlAsync(HttpClient client, string token)
    {
        var response = await PaymentCheckAsync(client, token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<OnlinePaymentCheckResponse>())!.PaymentUrl;
    }

    public static async Task<OnlineOrderStatusResponse> StatusAsync(
        HttpClient client,
        string token
    ) =>
        (
            await client.GetFromJsonAsync<OnlineOrderStatusResponse>(
                $"/api/public/online-orders/{token}"
            )
        )!;

    public static async Task<OnlineRequest> RequestAsync(
        PostgreSqlFixture database,
        Guid clientRequestId
    )
    {
        await using var db = database.CreateContext();
        return await db
            .OnlineRequests.AsNoTracking()
            .SingleAsync(r => r.ClientRequestId == clientRequestId);
    }

    public static async Task<string> PublicCsrfAsync(HttpClient client) =>
        (await client.GetFromJsonAsync<JsonElement>("/api/public/csrf"))
            .GetProperty("token")
            .GetString()!;

    // checkout.session.completed as Stripe sends it, trimmed to what the server reads.
    public static byte[] CompletedEvent(
        string checkoutId,
        string? clientReferenceId,
        string type = "checkout.session.completed"
    ) =>
        JsonSerializer.SerializeToUtf8Bytes(
            new
            {
                id = "evt_test",
                @object = "event",
                type,
                data = new
                {
                    @object = new
                    {
                        id = checkoutId,
                        @object = "checkout.session",
                        client_reference_id = clientReferenceId,
                        amount_total = 1,
                        status = "complete",
                    },
                },
            }
        );

    public static string Signature(byte[] payload, string secret, DateTimeOffset at)
    {
        var timestamp = at.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
        var signed = Encoding.UTF8.GetBytes(timestamp + ".").Concat(payload).ToArray();
        var hash = Convert.ToHexStringLower(
            HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), signed)
        );
        return $"t={timestamp},v1={hash}";
    }

    public static async Task<HttpResponseMessage> WebhookAsync(
        HttpClient client,
        Guid restaurantId,
        byte[] payload,
        string? signature
    )
    {
        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            $"/api/webhooks/stripe/{restaurantId}"
        )
        {
            Content = new ByteArrayContent(payload),
        };
        request.Content.Headers.ContentType = new("application/json");
        if (signature is not null)
            request.Headers.Add("Stripe-Signature", signature);
        return await client.SendAsync(request);
    }
}
