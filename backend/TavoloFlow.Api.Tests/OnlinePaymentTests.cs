using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Payments;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.OnlineTestData;
using static TavoloFlow.Api.Tests.PaymentTestData;
using static TavoloFlow.Api.Tests.PushSubscriptionTests;

namespace TavoloFlow.Api.Tests;

// Online payment at submission (design §17.4): which methods an order may use, the Stripe payment page
// that holds the amount, the return check that records the hold, and how a request awaiting payment
// stays out of staff's way.
public sealed class OnlinePaymentTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Slug_LostCheckoutResponse_BlockedOnlyUntilAuthorizationOrExpiry(bool pay)
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var admin = host.Browser();
        await PlatformAccountTests.LoginAsync(
            admin,
            await PlatformAccountTests.SeedAsync(database)
        );
        var newSlug = $"new-{Guid.NewGuid():N}";
        Task<HttpResponseMessage> Change(string slug) =>
            PlatformAccountTests.WriteAsync(
                admin,
                $"/api/platform/restaurants/{shop.RestaurantId}/slug",
                new { slug },
                HttpMethod.Patch
            );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        host.StripeService.LoseResponse = c => c.Path == "/v1/checkout/sessions";
        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            (await SubmitAsync(customer, shop, Body(id, shop))).StatusCode
        );
        host.StripeService.LoseResponse = null;
        await AssertErrorAsync(
            await Change(newSlug),
            HttpStatusCode.Conflict,
            "SLUG_CHANGE_PAYMENT_PENDING"
        );
        Assert.Equal(HttpStatusCode.OK, (await Change(shop.Slug)).StatusCode);
        var retry = await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(id, shop)),
            HttpStatusCode.OK
        );
        var checkout = Assert.Single(host.StripeService.AllCheckouts());
        Assert.Equal(checkout.Url, retry.PaymentUrl);
        await AssertErrorAsync(
            await Change(newSlug),
            HttpStatusCode.Conflict,
            "SLUG_CHANGE_PAYMENT_PENDING"
        );
        if (pay)
        {
            host.StripeService.Complete(checkout.Id, MondayNoon);
            Assert.Equal(
                HttpStatusCode.OK,
                (await PaymentCheckAsync(customer, retry.StatusToken)).StatusCode
            );
        }
        else
        {
            host.StripeService.During = _ =>
            {
                host.Clock.Advance(OnlinePayments.PaymentWindow);
                return Task.CompletedTask;
            };
            var check = await PaymentCheckAsync(customer, retry.StatusToken);
            Assert.Null(
                (await check.Content.ReadFromJsonAsync<OnlinePaymentCheckResponse>())!.PaymentUrl
            );
        }
        Assert.Equal(HttpStatusCode.OK, (await Change(newSlug)).StatusCode);
    }

    [Fact]
    public async Task Submit_PaymentMethods_FollowModeScheduleAndQuote()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await EnableDeliveryAsync(database, shop);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PickupMinNoticeMinutes, 30));
        using var customer = host.Browser();
        var menu = (
            await customer.GetFromJsonAsync<OnlineMenuResponse>(
                $"/api/public/r/{shop.Slug}/bootstrap"
            )
        )!;
        Assert.Equal(new OnlineMenuPaymentResponse("OFFLINE_ONLY", true, false), menu.Payment);
        var pickup = menu.PickupTimes![0];

        // Each case: the body to send and whether the mode allows it. A refusal is
        // PAYMENT_METHOD_NOT_ALLOWED after the duplicate check, so nothing is stored.
        async Task ExpectAsync(object body, bool allowed)
        {
            using var browser = host.Browser();
            var response = await SubmitAsync(browser, shop, body);
            if (allowed)
                Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            else
                await AssertErrorAsync(
                    response,
                    HttpStatusCode.Conflict,
                    "PAYMENT_METHOD_NOT_ALLOWED"
                );
        }
        object Delivery(string method, bool quoted) =>
            Body(
                Guid.NewGuid(),
                shop,
                method,
                fulfillment: "DELIVERY",
                address: Address,
                deliveryQuote: quoted ? Quote(host, shop) : null
            );

        // Offline only, the default: online payment is refused; a page that sends no method pays offline.
        await ExpectAsync(Body(Guid.NewGuid(), shop, "ONLINE"), false);
        await ExpectAsync(Body(Guid.NewGuid(), shop, paymentMethod: null, language: null), true);

        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.OnlineOnly);
        menu = (
            await customer.GetFromJsonAsync<OnlineMenuResponse>(
                $"/api/public/r/{shop.Slug}/bootstrap"
            )
        )!;
        Assert.Equal(new OnlineMenuPaymentResponse("ONLINE_ONLY", true, true), menu.Payment);
        await ExpectAsync(Body(Guid.NewGuid(), shop, "OFFLINE"), false);
        await ExpectAsync(Body(Guid.NewGuid(), shop, paymentMethod: null), false);
        await ExpectAsync(Body(Guid.NewGuid(), shop, "ONLINE"), true);
        // Only a quoted fee can be held, so an unquoted delivery cannot be ordered at all.
        await ExpectAsync(Delivery("ONLINE", quoted: false), false);
        await ExpectAsync(Delivery("OFFLINE", quoted: false), false);
        await ExpectAsync(Delivery("ONLINE", quoted: true), true);

        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PaymentMode, PaymentMode.Either));
        await ExpectAsync(Body(Guid.NewGuid(), shop, "OFFLINE"), true);
        await ExpectAsync(Body(Guid.NewGuid(), shop, "ONLINE"), true);
        // Reservations must be paid online while the switch is on.
        await ExpectAsync(Body(Guid.NewGuid(), shop, "OFFLINE", requestedPickupAt: pickup), false);
        await ExpectAsync(Body(Guid.NewGuid(), shop, "ONLINE", requestedPickupAt: pickup), true);
        await ExpectAsync(Delivery("ONLINE", quoted: false), false);
        await ExpectAsync(Delivery("OFFLINE", quoted: false), true);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PrepayScheduledPickup, false));
        await ExpectAsync(Body(Guid.NewGuid(), shop, "OFFLINE", requestedPickupAt: pickup), true);

        foreach (
            var invalid in new[]
            {
                Body(Guid.NewGuid(), shop, "online"),
                Body(Guid.NewGuid(), shop, "CARD"),
                Body(Guid.NewGuid(), shop, "ONLINE", language: null),
                Body(Guid.NewGuid(), shop, "ONLINE", language: "fr"),
            }
        )
        {
            using var browser = host.Browser();
            await AssertErrorAsync(
                await SubmitAsync(browser, shop, invalid),
                HttpStatusCode.BadRequest,
                "VALIDATION_FAILED"
            );
        }

        // A repeat returns its stored result before the rule: changing the mode refuses only new orders.
        var id = Guid.NewGuid();
        using var repeater = host.Browser();
        await SubmittedAsync(await SubmitAsync(repeater, shop, Body(id, shop, "OFFLINE")));
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PaymentMode, PaymentMode.OnlineOnly));
        await SubmittedAsync(
            await SubmitAsync(repeater, shop, Body(id, shop, "OFFLINE")),
            HttpStatusCode.OK
        );
    }

    [Fact]
    public async Task Submit_Online_OpensHoldPageWithoutNotifyingStaff()
    {
        using var host = new AccountTestHost(database, push: true);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await EnableDeliveryAsync(database, shop);
        await SeedCouponAsync(database, shop, "PIZZA10", 10);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var device = new TestDevice();
        using (var staff = await LoginAsync(host, shop.Staff))
            Assert.Equal(
                HttpStatusCode.NoContent,
                (
                    await SendAsync(
                        staff,
                        HttpMethod.Put,
                        "/api/staff/push/subscription",
                        device.Body("it")
                    )
                ).StatusCode
            );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var body = Body(
            id,
            shop,
            "ONLINE",
            language: "zh",
            fulfillment: "DELIVERY",
            address: Address,
            deliveryQuote: Quote(host, shop),
            coupon: new { code = "PIZZA10", percentOff = 10 }
        );

        var first = await SubmittedAsync(await SubmitAsync(customer, shop, body));
        Assert.Equal(OnlineSubmissionResponse.Awaiting, first.PaymentStatus);
        var expiresAt = MondayNoon.UtcDateTime + OnlinePayments.PaymentWindow;
        Assert.Equal(expiresAt, first.ExpiresAt);
        var checkout = Assert.Single(host.StripeService.AllCheckouts());
        Assert.Equal(checkout.Url, first.PaymentUrl);
        var create = host.StripeService.Calls.Single(c => c.Path == "/v1/checkout/sessions");
        Assert.Equal(connection.Key, create.Key);
        Assert.Equal($"checkout:{(await RequestAsync(database, id)).Id:D}", create.IdempotencyKey);
        // Two ramen at 12 €, 10% off, plus the quoted 2 € fee: what acceptance will charge.
        var expected = new Dictionary<string, string>
        {
            ["mode"] = "payment",
            ["client_reference_id"] = (await RequestAsync(database, id)).Id.ToString("D"),
            ["line_items[0][quantity]"] = "1",
            ["line_items[0][price_data][currency]"] = "eur",
            ["line_items[0][price_data][unit_amount]"] = "2360",
            ["line_items[0][price_data][product_data][name]"] = "订单 #1",
            ["payment_intent_data[capture_method]"] = "manual",
            ["allowed_payment_method_types[]"] = "card",
            ["wallet_options[link][display]"] = "never",
            ["locale"] = "zh",
            ["expires_at"] = new DateTimeOffset(expiresAt).ToUnixTimeSeconds().ToString(),
            ["success_url"] = $"http://localhost:5173/o/{first.StatusToken}",
            ["cancel_url"] = $"http://localhost:5173/r/{shop.Slug}",
        };
        Assert.Equal(expected, create.Form);

        var stored = await RequestAsync(database, id);
        Assert.Equal(OnlinePaymentMethod.Online, stored.PaymentMethod);
        Assert.Equal(2360, stored.PaymentAmountCents);
        Assert.Equal("zh", stored.PaymentLanguage);
        Assert.Equal(checkout.Id, stored.CheckoutSessionId);
        Assert.Null(stored.AuthorizedAt);

        // A repeat reads the same page back instead of creating another one.
        var repeat = await SubmittedAsync(
            await SubmitAsync(customer, shop, body),
            HttpStatusCode.OK
        );
        Assert.Equal(first.PaymentUrl, repeat.PaymentUrl);
        Assert.Single(host.StripeService.AllCheckouts());
        var recovered = (
            await customer.GetFromJsonAsync<OnlineSubmissionResponse>(
                $"/api/public/r/{shop.Slug}/requests/by-client-id/{id}"
            )
        )!;
        Assert.Equal(OnlineSubmissionResponse.Awaiting, recovered.PaymentStatus);
        Assert.Null(recovered.PaymentUrl);

        // Staff see nothing yet, and cannot decide on it.
        using var staffClient = await LoginAsync(host, shop.Staff);
        Assert.Empty(
            (
                await staffClient.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
            )!.Items
        );
        await AssertErrorAsync(
            await PostAsync(
                staffClient,
                $"/api/staff/online/requests/{stored.Id}/reject",
                new { reason = (string?)null }
            ),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        var status = await StatusAsync(customer, first.StatusToken);
        Assert.Equal("AWAITING_PAYMENT", status.Phase);
        Assert.Equal(new OnlineOrderPaymentResponse(2360, false, false, true), status.Payment);
        // The menu offers to finish paying, and the browser may still order something else.
        var context = (
            await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(
                $"/api/public/r/{shop.Slug}/ordering-context"
            )
        )!;
        Assert.Null(context.Pending);
        Assert.Equal(first.StatusToken, context.AwaitingPayment!.StatusToken);
        Assert.Equal(OnlineSubmissionResponse.Awaiting, context.AwaitingPayment.PaymentStatus);
        await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(Guid.NewGuid(), shop, "OFFLINE"))
        );
        // Only the offline order was announced.
        var push = Assert.Single(await host.PushService.WaitForAsync(1));
        Assert.Equal("""{"number":2,"language":"it"}""", device.Read(push).GetRawText());
    }

    [Fact]
    public async Task PaymentCheck_CompletedPage_RecordsHoldOnceAndAnnouncesItPaid()
    {
        using var host = new AccountTestHost(database, push: true);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var device = new TestDevice();
        using var staff = await LoginAsync(host, shop.Staff);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await SendAsync(
                    staff,
                    HttpMethod.Put,
                    "/api/staff/push/subscription",
                    device.Body("zh")
                )
            ).StatusCode
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var checkoutId = (await RequestAsync(database, id)).CheckoutSessionId!;

        // Still open: the check hands back the page.
        Assert.Equal(submitted.PaymentUrl, await PaymentUrlAsync(customer, submitted.StatusToken));

        // An offline order submitted a minute later expires before the prepaid one, whose ten minutes
        // start at its authorization: the list puts the soonest to expire first.
        host.Clock.Advance(TimeSpan.FromMinutes(1));
        using var other = host.Browser();
        var offline = await SubmittedAsync(
            await SubmitAsync(other, shop, Body(Guid.NewGuid(), shop, "OFFLINE"))
        );
        var authorizedAt = MondayNoon.AddMinutes(4);
        host.StripeService.Complete(checkoutId, authorizedAt);
        host.Clock.Set(MondayNoon.AddMinutes(5));
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));

        var stored = await RequestAsync(database, id);
        Assert.Equal(authorizedAt.UtcDateTime, stored.AuthorizedAt);
        Assert.Equal(authorizedAt.UtcDateTime.AddMinutes(10), stored.ExpiresAt);
        Assert.Equal(
            host.StripeService.CheckoutOf(checkoutId).PaymentIntentId,
            stored.PaymentIntentId
        );
        var pending = (
            await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
        )!;
        Assert.Equal([offline.Number, submitted.Number], pending.Items.Select(i => i.Number));
        Assert.Equal([false, true], pending.Items.Select(i => i.Paid));
        var status = await StatusAsync(customer, submitted.StatusToken);
        Assert.Equal("WAITING", status.Phase);
        Assert.Equal(new OnlineOrderPaymentResponse(2400, true, false, true), status.Payment);
        var paid = (await host.PushService.WaitForAsync(2))[1];
        Assert.Equal(
            """{"number":1,"language":"zh","paid":true}""",
            device.Read(paid).GetRawText()
        );
        // The authorization gave it ten minutes; the notification lives as long.
        Assert.Equal("540", paid.Ttl);

        // Checking again, or a repeat of the submission, changes nothing and announces nothing.
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));
        var repeat = await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(id, shop)),
            HttpStatusCode.OK
        );
        Assert.Equal(OnlineSubmissionResponse.Authorized, repeat.PaymentStatus);
        Assert.Null(repeat.PaymentUrl);
        Assert.Equal(stored.ExpiresAt, repeat.ExpiresAt);
        await Task.Delay(300);
        Assert.Equal(2, host.PushService.Requests.Length);
        Assert.Equal(stored.AuthorizedAt, (await RequestAsync(database, id)).AuthorizedAt);
        // Now it waits for staff, so it takes the browser's one slot.
        var context = (
            await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(
                $"/api/public/r/{shop.Slug}/ordering-context"
            )
        )!;
        Assert.Equal(submitted.StatusToken, context.Pending!.StatusToken);
        Assert.Null(context.AwaitingPayment);
    }

    [Fact]
    public async Task PaymentCheck_ReservationOutsideTheHours_WaitsForTheOpening()
    {
        using var host = new AccountTestHost(database, push: true);
        // Saturday 07:00 in Rome; the shop opens at 11:00 (10:00 UTC).
        var early = new DateTimeOffset(2026, 11, 21, 6, 0, 0, TimeSpan.Zero);
        var opens = new DateTime(2026, 11, 21, 10, 0, 0, DateTimeKind.Utc);
        host.Clock.Set(early);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PickupMinNoticeMinutes, 30));
        using var device = new TestDevice();
        using var staff = await LoginAsync(host, shop.Staff);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await SendAsync(
                    staff,
                    HttpMethod.Put,
                    "/api/staff/push/subscription",
                    device.Body("en")
                )
            ).StatusCode
        );
        var pickup = opens.AddMinutes(30);

        // Paying keeps its usual window; the hold then waits for the opening plus ten minutes.
        using var paid = await PaidAsync(
            database,
            host,
            shop,
            id => Body(id, shop, requestedPickupAt: pickup)
        );
        Assert.Equal(early.UtcDateTime + OnlinePayments.PaymentWindow, paid.Submitted.ExpiresAt);
        Assert.Equal(opens.AddMinutes(10), paid.Request.ExpiresAt);
        var push = Assert.Single(await host.PushService.WaitForAsync(1));
        Assert.Equal(
            """{"number":1,"language":"en","paid":true,"pickupAt":"2026-11-21T10:30:00Z"}""",
            device.Read(push).GetRawText()
        );
        Assert.Equal(
            ((int)(opens.AddMinutes(10) - early.UtcDateTime).TotalSeconds).ToString(),
            push.Ttl
        );
        Assert.Equal(
            opens.AddMinutes(10),
            Assert
                .Single(
                    (
                        await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
                    )!.Items
                )
                .ExpiresAt
        );
    }

    [Theory]
    [InlineData(15)]
    [InlineData(20)]
    [InlineData(31)]
    public async Task PaymentCheck_ReservationPaidLate_StopsWaitingAtLastPreparationStart(
        int paidAfterMinutes
    )
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.OnlineOnly);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PickupMinNoticeMinutes, 30));
        using var staff = await LoginAsync(host, shop.Staff);
        using var customer = host.Browser();
        var pickup = MondayNoon.UtcDateTime.AddMinutes(30);
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(id, shop, requestedPickupAt: pickup))
        );
        var checkoutId = (await RequestAsync(database, id)).CheckoutSessionId!;

        host.Clock.Set(MondayNoon.AddMinutes(paidAfterMinutes));
        host.StripeService.Complete(checkoutId, host.Clock.GetUtcNow());
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));
        // Paying at 12:15 leaves five minutes to accept. At 12:20 or later the hold expires immediately.
        if (paidAfterMinutes < 20)
        {
            var pending = Assert.Single(
                (
                    await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
                )!.Items
            );
            Assert.Equal(new[] { 10 }, pending.AvailablePreparationMinutes);
            Assert.Equal(pickup.AddMinutes(-10), pending.ExpiresAt);
            host.Clock.Set(MondayNoon.AddMinutes(20));
        }
        Assert.Empty(
            (await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending"))!.Items
        );
        await host.SettleAsync();
        var status = await StatusAsync(customer, submitted.StatusToken);
        Assert.Equal("EXPIRED", status.Phase);
        Assert.Equal(host.Clock.GetUtcNow().UtcDateTime, status.ExpiresAt);
        Assert.True(status.Payment!.Released);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Expiry_LostHoldNotice_KeepsCustomerWaitingUntilSettlementConfirms(
        bool lateWebhook
    )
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
        using var staff = await LoginAsync(host, shop.Staff);
        var id = Guid.NewGuid();
        var body = Body(id, shop);
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, body));
        var checkout = Assert.Single(host.StripeService.AllCheckouts());
        var lookup = $"/api/public/r/{shop.Slug}/requests/by-client-id/{id}";
        var context = $"/api/public/r/{shop.Slug}/ordering-context";

        host.StripeService.Complete(checkout.Id, MondayNoon.AddMinutes(34));
        host.Clock.Advance(OnlinePayments.PaymentWindow);
        host.StripeService.NetworkError = _ => true;
        await host.SettleAsync();
        var calls = host.StripeService.Calls.Count;
        var receipt = await customer.GetFromJsonAsync<OnlineSubmissionResponse>(lookup);
        Assert.Equal(OnlineSubmissionResponse.Awaiting, receipt!.PaymentStatus);
        Assert.True(receipt.PaymentVerifying);
        Assert.Null(receipt.PaymentUrl);
        Assert.Equal(
            receipt,
            await SubmittedAsync(await SubmitAsync(customer, shop, body), HttpStatusCode.OK)
        );
        var current = await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(context);
        Assert.Equal(receipt, current!.AwaitingPayment);
        Assert.Null(current.Pending);
        var status = await StatusAsync(customer, submitted.StatusToken);
        Assert.Equal("AWAITING_PAYMENT", status.Phase);
        Assert.True(status.PaymentVerifying);
        Assert.Null(await PaymentUrlAsync(customer, submitted.StatusToken));
        Assert.Equal(calls, host.StripeService.Calls.Count);
        Assert.Empty(
            (await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending"))!.Items
        );

        host.StripeService.NetworkError = null;
        host.Clock.Advance(TimeSpan.FromMinutes(1));
        var request = await RequestAsync(database, id);
        // A delayed webhook can record the same hold while settlement is reading the page.
        var delivered = false;
        if (lateWebhook)
            host.StripeService.During = async call =>
            {
                if (call.Path != $"/v1/checkout/sessions/{checkout.Id}")
                    return;
                host.StripeService.During = null;
                var payload = CompletedEvent(checkout.Id, request.Id.ToString("D"));
                using var stripe = host.CreateClient();
                var response = await WebhookAsync(
                    stripe,
                    shop.RestaurantId,
                    payload,
                    Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow())
                );
                Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
                delivered = true;
            };
        await host.SettleAsync();
        Assert.Equal(lateWebhook, delivered);
        var confirmed = await customer.GetFromJsonAsync<OnlineSubmissionResponse>(lookup);
        Assert.Equal(OnlineSubmissionResponse.Authorized, confirmed!.PaymentStatus);
        Assert.False(confirmed.PaymentVerifying);
        Assert.Equal(MondayNoon.UtcDateTime.AddMinutes(44), confirmed.ExpiresAt);
        current = await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(context);
        Assert.Null(current!.AwaitingPayment);
        Assert.Equal(confirmed, current.Pending);
        Assert.Equal("WAITING", (await StatusAsync(customer, submitted.StatusToken)).Phase);
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, request.Id)).StatusCode);
        Assert.Single(host.StripeService.Captures);
    }

    [Fact]
    public async Task Expiry_UnresolvedCheckout_KeepsLinkLifetimeAndPrivateRecoverySeparate()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.OnlineOnly);
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        host.Clock.Advance(OnlinePayments.PaymentWindow + OnlineOrderStatusService.LinkLifetime);
        await AssertErrorAsync(
            await customer.GetAsync($"/api/public/online-orders/{submitted.StatusToken}"),
            HttpStatusCode.NotFound,
            "ONLINE_ORDER_NOT_FOUND"
        );
        var context = await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(
            $"/api/public/r/{shop.Slug}/ordering-context"
        );
        Assert.Null(context!.AwaitingPayment);
        var recovery = await customer.GetFromJsonAsync<OnlineSubmissionResponse>(
            $"/api/public/r/{shop.Slug}/requests/by-client-id/{id}"
        );
        Assert.True(recovery!.PaymentVerifying);
    }

    [Fact]
    public async Task PaymentCheck_LateHoldAndUnpaidPage_NeverReachStaff()
    {
        using var host = new AccountTestHost(database, push: true);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.OnlineOnly);
        using var device = new TestDevice();
        using var staff = await LoginAsync(host, shop.Staff);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await SendAsync(
                    staff,
                    HttpMethod.Put,
                    "/api/staff/push/subscription",
                    device.Body()
                )
            ).StatusCode
        );
        using var customer = host.Browser();
        var lateId = Guid.NewGuid();
        var late = await SubmittedAsync(await SubmitAsync(customer, shop, Body(lateId, shop)));
        var unpaidId = Guid.NewGuid();
        var unpaid = await SubmittedAsync(await SubmitAsync(customer, shop, Body(unpaidId, shop)));

        // Authorized two minutes in, but learned only after twenty: already past its ten minutes.
        host.StripeService.Complete(
            (await RequestAsync(database, lateId)).CheckoutSessionId!,
            MondayNoon.AddMinutes(2)
        );
        host.Clock.Set(MondayNoon.AddMinutes(20));
        Assert.Null(await PaymentUrlAsync(customer, late.StatusToken));
        Assert.Equal(
            MondayNoon.UtcDateTime.AddMinutes(12),
            (await RequestAsync(database, lateId)).ExpiresAt
        );
        var status = await StatusAsync(customer, late.StatusToken);
        Assert.Equal("EXPIRED", status.Phase);
        Assert.True(status.Payment!.Authorized);
        Assert.Empty(
            (await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending"))!.Items
        );

        // The local deadline cannot confirm an unpaid page until Stripe also lapses it.
        status = await StatusAsync(customer, unpaid.StatusToken);
        Assert.Equal("AWAITING_PAYMENT", status.Phase);
        Assert.False(status.PaymentVerifying);
        host.Clock.Set(MondayNoon + OnlinePayments.PaymentWindow);
        await host.SettleAsync();
        status = await StatusAsync(customer, unpaid.StatusToken);
        Assert.Equal("AWAITING_PAYMENT", status.Phase);
        Assert.True(status.PaymentVerifying);
        Assert.Null(await PaymentUrlAsync(customer, unpaid.StatusToken));
        host.StripeService.Expire((await RequestAsync(database, unpaidId)).CheckoutSessionId!);
        await host.SettleAsync();
        status = await StatusAsync(customer, unpaid.StatusToken);
        Assert.Equal("EXPIRED", status.Phase);
        Assert.False(status.PaymentVerifying);
        Assert.False(status.Payment!.Authorized);
        Assert.Null(await PaymentUrlAsync(customer, unpaid.StatusToken));
        Assert.Equal(
            OnlineSubmissionResponse.Lapsed,
            (
                await customer.GetFromJsonAsync<OnlineSubmissionResponse>(
                    $"/api/public/r/{shop.Slug}/requests/by-client-id/{unpaidId}"
                )
            )!.PaymentStatus
        );
        Assert.Null(
            (
                await customer.GetFromJsonAsync<OnlineOrderingContextResponse>(
                    $"/api/public/r/{shop.Slug}/ordering-context"
                )
            )!.AwaitingPayment
        );
        await Task.Delay(300);
        Assert.Empty(host.PushService.Requests);
    }

    [Fact]
    public async Task Submit_PaymentPageUnavailable_KeepsTheRequestForARetry()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(
            database,
            host,
            shop.RestaurantId,
            PaymentMode.OnlineOnly
        );
        using var customer = host.Browser();
        var id = Guid.NewGuid();

        // Stripe down: the request is stored and says so, without a page.
        host.StripeService.Failure = call =>
            call.Path == "/v1/checkout/sessions" ? HttpStatusCode.ServiceUnavailable : null;
        await AssertErrorAsync(
            await SubmitAsync(customer, shop, Body(id, shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        var stored = await RequestAsync(database, id);
        Assert.Null(stored.CheckoutSessionId);
        Assert.Equal(
            OnlineSubmissionResponse.Awaiting,
            (
                await customer.GetFromJsonAsync<OnlineSubmissionResponse>(
                    $"/api/public/r/{shop.Slug}/requests/by-client-id/{id}"
                )
            )!.PaymentStatus
        );

        // A revoked key also marks the connection failed for the platform page.
        host.StripeService.Failure = null;
        host.StripeService.Keys[connection.Key].Revoked = true;
        await AssertErrorAsync(
            await SubmitAsync(customer, shop, Body(id, shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        await using (var db = database.CreateContext())
            Assert.Equal(
                MondayNoon.UtcDateTime,
                (
                    await db.StripeAccounts.SingleAsync(a => a.RestaurantId == shop.RestaurantId)
                ).FailedAt
            );

        // Back up: the retry gets its page, with the same key and parameters, and clears the failure.
        host.StripeService.Keys[connection.Key].Revoked = false;
        host.Clock.Advance(TimeSpan.FromMinutes(2));
        var retried = await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(id, shop)),
            HttpStatusCode.OK
        );
        Assert.NotNull(retried.PaymentUrl);
        var creations = host
            .StripeService.Calls.Where(c => c.Path == "/v1/checkout/sessions")
            .ToArray();
        Assert.Equal(3, creations.Length);
        Assert.Single(creations.Select(c => c.IdempotencyKey).Distinct());
        Assert.Single(
            creations.Select(c => string.Join('&', c.Form.OrderBy(p => p.Key))).Distinct()
        );
        await using (var db = database.CreateContext())
            Assert.Null(
                (
                    await db.StripeAccounts.SingleAsync(a => a.RestaurantId == shop.RestaurantId)
                ).FailedAt
            );

        // Known limit: the page lapses with the request, and Stripe wants at least 30 minutes, so a first
        // page more than five minutes after submission is refused and the customer orders again.
        var tooLate = Guid.NewGuid();
        host.StripeService.Failure = call =>
            call.Path == "/v1/checkout/sessions" ? HttpStatusCode.ServiceUnavailable : null;
        await AssertErrorAsync(
            await SubmitAsync(customer, shop, Body(tooLate, shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        host.StripeService.Failure = null;
        host.Clock.Advance(TimeSpan.FromMinutes(6));
        await AssertErrorAsync(
            await SubmitAsync(customer, shop, Body(tooLate, shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
    }

    [Fact]
    public async Task Submit_NewOrder_StopsOfferingOlderUnpaidOrder()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var customer = host.Browser();
        using var other = host.Browser();
        using var staff = await LoginAsync(host, shop.Staff);
        async Task<OnlineOrderingContextResponse> ContextAsync(HttpClient client) =>
            (
                await client.GetFromJsonAsync<OnlineOrderingContextResponse>(
                    $"/api/public/r/{shop.Slug}/ordering-context"
                )
            )!;

        // The customer leaves an order unpaid; so does another browser.
        var abandonedId = Guid.NewGuid();
        var abandoned = await SubmittedAsync(
            await SubmitAsync(customer, shop, Body(abandonedId, shop))
        );
        var othersId = Guid.NewGuid();
        var others = await SubmittedAsync(await SubmitAsync(other, shop, Body(othersId, shop)));

        // A refused submission rolls back and leaves the unpaid order offered.
        host.Clock.Advance(TimeSpan.FromMinutes(1));
        await AssertErrorAsync(
            await SubmitAsync(
                customer,
                shop,
                Body(Guid.NewGuid(), shop, coupon: new { code = "NOPE10", percentOff = 10 })
            ),
            HttpStatusCode.Conflict,
            "COUPON_INVALID"
        );
        Assert.Equal(
            abandoned.StatusToken,
            (await ContextAsync(customer)).AwaitingPayment?.StatusToken
        );

        // A new order supersedes it: only the new one is offered, and the old one is no longer linked to
        // the browser. The other browser's order is untouched.
        var newerId = Guid.NewGuid();
        var newer = await SubmittedAsync(await SubmitAsync(customer, shop, Body(newerId, shop)));
        var context = await ContextAsync(customer);
        Assert.Null(context.Pending);
        Assert.Equal(newer.StatusToken, context.AwaitingPayment?.StatusToken);
        var unlinked = await RequestAsync(database, abandonedId);
        Assert.Null(unlinked.BrowserKey);
        Assert.Null(unlinked.IpKey);
        Assert.NotNull((await RequestAsync(database, newerId)).BrowserKey);
        Assert.NotNull((await RequestAsync(database, othersId)).BrowserKey);
        Assert.Equal(others.StatusToken, (await ContextAsync(other)).AwaitingPayment?.StatusToken);

        // Paid, the new order waits for staff and still takes the browser's one slot.
        host.StripeService.Complete(
            (await RequestAsync(database, newerId)).CheckoutSessionId!,
            host.Clock.GetUtcNow()
        );
        Assert.Null(await PaymentUrlAsync(customer, newer.StatusToken));
        context = await ContextAsync(customer);
        Assert.Equal(newer.StatusToken, context.Pending?.StatusToken);
        Assert.Null(context.AwaitingPayment);
        await AssertErrorAsync(
            await SubmitAsync(customer, shop, Body(Guid.NewGuid(), shop, "OFFLINE")),
            HttpStatusCode.Conflict,
            "ONLINE_BROWSER_PENDING"
        );

        // Accepting it clears its own keys; the old unpaid order still does not come back.
        var pending = (
            await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
        )!;
        var accepted = Assert.Single(pending.Items);
        Assert.Equal(newer.Number, accepted.Number);
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PostAsync(
                    staff,
                    $"/api/staff/online/requests/{accepted.Id}/accept",
                    new { estimatedMinutes = 20 }
                )
            ).StatusCode
        );
        context = await ContextAsync(customer);
        Assert.Null(context.Pending);
        Assert.Null(context.AwaitingPayment);

        // Its own page still works: a payment the customer makes there is recorded and reaches staff.
        Assert.NotNull(await PaymentUrlAsync(customer, abandoned.StatusToken));
        host.StripeService.Complete(unlinked.CheckoutSessionId!, host.Clock.GetUtcNow());
        Assert.Null(await PaymentUrlAsync(customer, abandoned.StatusToken));
        Assert.NotNull((await RequestAsync(database, abandonedId)).AuthorizedAt);
        Assert.Equal(
            [abandoned.Number],
            (
                await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
            )!.Items.Select(i => i.Number)
        );

        // An offline order supersedes a checkout even during verification.
        host.Clock.Advance(OnlinePayments.PaymentWindow);
        Assert.True((await ContextAsync(other)).AwaitingPayment!.PaymentVerifying);
        await SubmittedAsync(await SubmitAsync(other, shop, Body(Guid.NewGuid(), shop, "OFFLINE")));
        context = await ContextAsync(other);
        Assert.NotNull(context.Pending);
        Assert.Null(context.AwaitingPayment);
        Assert.Null((await RequestAsync(database, othersId)).BrowserKey);
    }

    [Fact]
    public async Task AwaitingPayment_TakesNoWaitingSlotButKeepsOnlineOrderingOn()
    {
        using var host = new AccountTestHost(
            database,
            onlineLimits: limits => limits.MaxWaitingPerIp = 1
        );
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var first = host.Browser();
        using var second = host.Browser();
        using var third = host.Browser();

        // Same connection: the unpaid request leaves room for one waiting order.
        await SubmittedAsync(await SubmitAsync(first, shop, Body(Guid.NewGuid(), shop, "ONLINE")));
        await SubmittedAsync(
            await SubmitAsync(second, shop, Body(Guid.NewGuid(), shop, "OFFLINE"))
        );
        await AssertErrorAsync(
            await SubmitAsync(third, shop, Body(Guid.NewGuid(), shop, "OFFLINE")),
            HttpStatusCode.Conflict,
            "ONLINE_IP_WAITING_LIMIT"
        );

        // Open work for the platform's switch, as long as the customer can still pay.
        await using (var db = database.CreateContext())
            await db
                .OnlineRequests.Where(r =>
                    r.RestaurantId == shop.RestaurantId
                    && r.PaymentMethod == OnlinePaymentMethod.Offline
                )
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.RejectedAt, MondayNoon.UtcDateTime));
        using var admin = host.Browser();
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PlatformAccountTests.LoginAsync(
                    admin,
                    await PlatformAccountTests.SeedAsync(database)
                )
            ).StatusCode
        );
        var services = $"/api/platform/restaurants/{shop.RestaurantId}/services";
        var off = new { dineIn = true, online = false };
        await AssertErrorAsync(
            await PlatformAccountTests.WriteAsync(admin, services, off, HttpMethod.Patch),
            HttpStatusCode.Conflict,
            "SERVICE_HAS_OPEN_WORK"
        );
        host.Clock.Set(MondayNoon + OnlinePayments.PaymentWindow);
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PlatformAccountTests.WriteAsync(admin, services, off, HttpMethod.Patch)
            ).StatusCode
        );
    }
}
