using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using TavoloFlow.Api.Billing;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.OnlineTestData;
using static TavoloFlow.Api.Tests.PaymentTestData;
using static TavoloFlow.Api.Tests.PushSubscriptionTests;

namespace TavoloFlow.Api.Tests;

// Acceptance captures a prepaid request's hold before creating its order (design §17.5): once, outside
// the transaction, and only after everything that could still refuse the acceptance was checked.
public sealed class OnlinePaymentCaptureTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    private const string CapturePath = "/capture";

    [Fact]
    public async Task Accept_HoldLeftWaitingAfterShutdown_RefusesBeforeCapture()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        // Reproduce a hold recorded by an older server after the platform switched the service off.
        await using var db = database.CreateContext();
        await db
            .Restaurants.Where(r => r.Id == shop.RestaurantId)
            .ExecuteUpdateAsync(u => u.SetProperty(r => r.OnlineEnabled, false));
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_NOT_OFFERED"
        );
        Assert.Empty(host.StripeService.Captures);
    }

    [Fact]
    public async Task Accept_PaidRequest_CapturesOnceThenCreatesTheOrder()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await EnableDeliveryAsync(database, shop);
        await SeedCouponAsync(database, shop, "PIZZA10", 10);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        // Two ramen at 12 €, 10% off, plus the quoted 2 € fee: 23.60 € held.
        using var paid = await PaidAsync(
            database,
            host,
            shop,
            id =>
                Body(
                    id,
                    shop,
                    fulfillment: "DELIVERY",
                    address: Address,
                    deliveryQuote: Quote(host, shop),
                    coupon: new { code = "PIZZA10", percentOff = 10 }
                )
        );
        using var staff = await LoginAsync(host, shop.Staff);
        host.Clock.Advance(TimeSpan.FromMinutes(2));
        var pending = (
            await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
        )!;
        Assert.Equal(2360, Assert.Single(pending.Items).HeldCents);

        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id, 25),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
        Assert.Empty(host.StripeService.Captures);
        var response = await AcceptAsync(staff, paid.Request.Id, 15);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OnlineActiveOrderResponse>())!;
        Assert.Equal(2360, order.TotalAmountCents);
        Assert.Equal(2360, order.PaidCents);

        var capture = Assert.Single(
            host.StripeService.Calls,
            c => c.Path.EndsWith(CapturePath, StringComparison.Ordinal)
        );
        Assert.Equal($"/v1/payment_intents/{paid.Request.PaymentIntentId}/capture", capture.Path);
        Assert.Equal($"capture:{paid.Request.Id:D}", capture.IdempotencyKey);
        Assert.Equal(connection.Key, capture.Key);
        Assert.Empty(capture.Form);
        Assert.Equal([paid.Request.PaymentIntentId!], host.StripeService.Captures);

        var stored = await RequestAsync(database, paid.Request.ClientRequestId);
        Assert.Equal(stored.AcceptedAt, stored.CapturedAt);
        Assert.Equal(order.AcceptedAt.AddMinutes(15), stored.EstimatedAt);
        await using (var db = database.CreateContext())
            Assert.Equal(
                2360,
                (await db.DiningSessions.SingleAsync(s => s.Id == order.SessionId)).OnlinePaidCents
            );
        // The bill, the bills page list and the customer all see the payment.
        var bill = (
            await staff.GetFromJsonAsync<BillPage>($"/api/staff/sessions/{order.SessionId}/bill")
        )!.Summary;
        Assert.Equal(new OnlineBillPaymentResponse(2360), bill.Online!.Payment);
        Assert.Equal(2360, bill.TotalAmountCents);
        var active = (await staff.GetFromJsonAsync<OnlineActivePage>("/api/staff/online/active"))!;
        Assert.Equal(2360, Assert.Single(active.Items).PaidCents);
        var status = await StatusAsync(paid.Customer, paid.Submitted.StatusToken);
        Assert.Equal("ACCEPTED", status.Phase);
        Assert.Equal(stored.EstimatedAt, status.EstimatedAt);
        Assert.Equal(new OnlineOrderPaymentResponse(2360, true, true, true), status.Payment);
    }

    [Fact]
    public async Task Accept_OfflineRequest_NeverCallsStripe()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop, "OFFLINE")));
        using var staff = await LoginAsync(host, shop.Staff);

        var response = await AcceptAsync(staff, (await RequestAsync(database, id)).Id);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OnlineActiveOrderResponse>())!;
        Assert.Null(order.PaidCents);
        Assert.Empty(host.StripeService.Calls);
        Assert.Null((await RequestAsync(database, id)).CapturedAt);
    }

    [Fact]
    public async Task Accept_CaptureFails_KeepsTheRequestWaitingForARetry()
    {
        using var logs = new CapturedLogs();
        using var host = new AccountTestHost(database, logs: logs);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);

        // Stripe is down: nothing is accepted, and the request still waits.
        host.StripeService.Failure = call =>
            call.Path.EndsWith(CapturePath, StringComparison.Ordinal)
                ? HttpStatusCode.ServiceUnavailable
                : null;
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        Assert.Null((await RequestAsync(database, paid.Request.ClientRequestId)).AcceptedAt);

        // The key was revoked: the platform page learns that the connection failed.
        host.StripeService.Failure = null;
        host.StripeService.Keys[connection.Key].Revoked = true;
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        await using (var db = database.CreateContext())
            Assert.NotNull(
                (
                    await db.StripeAccounts.SingleAsync(a => a.RestaurantId == shop.RestaurantId)
                ).FailedAt
            );
        var pending = (
            await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
        )!;
        Assert.Equal([paid.Request.Id], pending.Items.Select(i => i.Id));

        // The key works again: the retry captures and the connection is healthy again.
        host.StripeService.Keys[connection.Key].Revoked = false;
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, paid.Request.Id)).StatusCode);
        Assert.Single(host.StripeService.Captures);
        await using (var db = database.CreateContext())
            Assert.Null(
                (
                    await db.StripeAccounts.SingleAsync(a => a.RestaurantId == shop.RestaurantId)
                ).FailedAt
            );
        foreach (
            var secret in new[]
            {
                connection.Key,
                FakeStripeService.Mask(connection.Key),
                connection.Key[8..],
                host.StripeService.AccountOf(connection.Key).Id,
                "Simulated failure",
                "Invalid API Key",
            }
        )
            Assert.DoesNotContain(
                logs.Entries,
                e => e.Message.Contains(secret, StringComparison.Ordinal)
            );
    }

    [Fact]
    public async Task Accept_CaptureResponseLost_RetryCapturesOnce()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);

        // Stripe captured, but its answer never arrived: the server cannot tell, so nothing is
        // accepted and staff may try again.
        host.StripeService.LoseResponse = call =>
            call.Path.EndsWith(CapturePath, StringComparison.Ordinal);
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        host.StripeService.LoseResponse = null;
        Assert.Null((await RequestAsync(database, paid.Request.ClientRequestId)).AcceptedAt);
        Assert.Single(host.StripeService.Captures);

        // The retry sees the current charge without sending another capture.
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, paid.Request.Id)).StatusCode);
        Assert.Single(host.StripeService.Captures);
        Assert.NotNull((await RequestAsync(database, paid.Request.ClientRequestId)).CapturedAt);
    }

    [Theory]
    [InlineData(100)]
    [InlineData(2400)]
    public async Task Accept_RefundAfterLostResponse_RejectsStaleCapture(long refund)
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        host.StripeService.LoseResponse = c =>
            c.Path.EndsWith(CapturePath, StringComparison.Ordinal);
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        host.StripeService.LoseResponse = null;
        host.StripeService.RefundByHand(paid.Request.PaymentIntentId!, refund);
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        Assert.Single(host.StripeService.Captures);
        Assert.Null((await RequestAsync(database, paid.Request.ClientRequestId)).SessionId);
    }

    [Fact]
    public async Task Accept_ReservationAfterIdempotencyKeyPruned_UsesOriginalPayment()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        // Closed until Wednesday 11:00. Staff can accept before opening.
        await using var db = database.CreateContext();
        await db
            .OnlineHours.Where(h => h.RestaurantId == shop.RestaurantId && h.Weekday <= 2)
            .ExecuteDeleteAsync();
        await db
            .Restaurants.Where(r => r.Id == shop.RestaurantId)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(r => r.PickupMinNoticeMinutes, 30)
                    .SetProperty(r => r.PickupMaxDaysAhead, 3)
            );
        using var paid = await PaidAsync(
            database,
            host,
            shop,
            id => Body(id, shop, requestedPickupAt: MondayNoon.UtcDateTime.AddDays(2))
        );
        using var staff = await LoginAsync(host, shop.Staff);
        host.StripeService.LoseResponse = c =>
            c.Path.EndsWith(CapturePath, StringComparison.Ordinal);
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_CAPTURE_FAILED"
        );
        host.StripeService.LoseResponse = null;
        host.Clock.Advance(TimeSpan.FromHours(26));
        host.StripeService.AccountOf(connection.Key).Idempotency.Clear();

        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, paid.Request.Id)).StatusCode);
        Assert.Single(host.StripeService.Captures);
        Assert.Single(
            host.StripeService.Calls,
            c => c.Path.EndsWith(CapturePath, StringComparison.Ordinal)
        );
        Assert.Equal(
            2400,
            (
                await db.DiningSessions.SingleAsync(s => s.RestaurantId == shop.RestaurantId)
            ).OnlinePaidCents
        );
    }

    [Fact]
    public async Task Accept_ManualCapture_RequiresFullUnrefundedPaymentInTheRightCurrency()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        var intent = host.StripeService.IntentOf(paid.Request.PaymentIntentId!);
        async Task Refused() =>
            await AssertErrorAsync(
                await AcceptAsync(staff, paid.Request.Id),
                HttpStatusCode.ServiceUnavailable,
                "ONLINE_PAYMENT_CAPTURE_FAILED"
            );

        intent.CapturableCents = 100;
        await Refused();
        intent.CapturableCents = 0;
        intent.IntentStatus = "succeeded";
        intent.ReceivedCents = 100;
        await Refused();
        intent.ReceivedCents = intent.AmountCents;
        intent.OmitExpandedCharge = true;
        await Refused();
        intent.OmitExpandedCharge = false;
        intent.Form["line_items[0][price_data][currency]"] = "usd";
        await Refused();
        intent.Form["line_items[0][price_data][currency]"] = "eur";
        Assert.Null((await RequestAsync(database, paid.Request.ClientRequestId)).SessionId);
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, paid.Request.Id)).StatusCode);
        Assert.DoesNotContain(
            host.StripeService.Calls,
            c => c.Path.EndsWith(CapturePath, StringComparison.Ordinal)
        );
    }

    [Fact]
    public async Task Accept_AnotherDeviceAcceptsDuringPaymentRead_CreatesOnePaidOrder()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        using var other = await LoginAsync(host, shop.Staff);
        host.StripeService.During = async call =>
        {
            if (call.Path != $"/v1/payment_intents/{paid.Request.PaymentIntentId}")
                return;
            host.StripeService.During = null;
            Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(other, paid.Request.Id)).StatusCode);
        };
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        Assert.Single(host.StripeService.Captures);
        await host.SettleAsync();
        Assert.Empty(host.StripeService.Refunds);
        await using var db = database.CreateContext();
        var session = await db.DiningSessions.SingleAsync(s => s.RestaurantId == shop.RestaurantId);
        Assert.Equal(2400, session.OnlinePaidCents);
        Assert.Equal(1, await db.Orders.CountAsync(o => o.DiningSessionId == session.Id));
    }

    [Fact]
    public async Task Accept_RefusedBeforeCapture_NeverCaptures()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);

        // A time that isn't one of the choices.
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await AcceptAsync(staff, paid.Request.Id, 15)).StatusCode
        );
        // A suspended restaurant starts no new work.
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.ServiceStatus, RestaurantServiceStatus.Suspended)
                );
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "SERVICE_SUSPENDED"
        );
        // Expired: the ten minutes started at the authorization.
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.ServiceStatus, RestaurantServiceStatus.Active)
                );
        host.Clock.Advance(OnlineRequestService.WaitingTime);
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        Assert.DoesNotContain(
            host.StripeService.Calls,
            c => c.Path.EndsWith(CapturePath, StringComparison.Ordinal)
        );
    }

    [Fact]
    public async Task Accept_CapturedButNotAccepted_AcceptsLaterWithoutCapturingTwice()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);

        // The platform suspends the restaurant while Stripe captures: the transaction refuses the
        // acceptance after the capture, and the request keeps waiting.
        host.StripeService.During = async call =>
        {
            if (!call.Path.EndsWith(CapturePath, StringComparison.Ordinal))
                return;
            await using var db = database.CreateContext();
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.ServiceStatus, RestaurantServiceStatus.Suspended)
                );
        };
        await AssertErrorAsync(
            await AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "SERVICE_SUSPENDED"
        );
        host.StripeService.During = null;
        var waiting = await RequestAsync(database, paid.Request.ClientRequestId);
        Assert.Null(waiting.AcceptedAt);
        Assert.Null(waiting.CapturedAt);
        await using (var db = database.CreateContext())
        {
            Assert.False(
                await db.DiningSessions.AnyAsync(s => s.RestaurantId == shop.RestaurantId)
            );
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.ServiceStatus, RestaurantServiceStatus.Active)
                );
        }

        // Accepting again finds the full capture still on the charge.
        Assert.Equal(HttpStatusCode.OK, (await AcceptAsync(staff, paid.Request.Id)).StatusCode);
        Assert.Single(
            host.StripeService.Calls,
            c => c.Path.EndsWith(CapturePath, StringComparison.Ordinal)
        );
        Assert.Single(host.StripeService.Captures);
        Assert.NotNull((await RequestAsync(database, paid.Request.ClientRequestId)).CapturedAt);
    }

    [Fact]
    public async Task Accept_RejectedOrExpiredDuringCapture_CreatesNoOrder()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var staff = await LoginAsync(host, shop.Staff);

        // Another device rejects while Stripe captures: the capture happened, but no order exists and
        // the settlement refunds it once the request ended.
        using (var rejected = await PaidAsync(database, host, shop))
        {
            using var other = await LoginAsync(host, shop.Staff);
            host.StripeService.During = async call =>
            {
                if (call.Path.EndsWith(CapturePath, StringComparison.Ordinal))
                    Assert.Equal(
                        HttpStatusCode.NoContent,
                        (
                            await PostAsync(
                                other,
                                $"/api/staff/online/requests/{rejected.Request.Id}/reject",
                                new { reason = (string?)null }
                            )
                        ).StatusCode
                    );
            };
            await AssertErrorAsync(
                await AcceptAsync(staff, rejected.Request.Id),
                HttpStatusCode.Conflict,
                "ONLINE_REQUEST_CHANGED"
            );
            host.StripeService.During = null;
            Assert.Single(host.StripeService.Captures);
            var stored = await RequestAsync(database, rejected.Request.ClientRequestId);
            Assert.NotNull(stored.RejectedAt);
            Assert.Null(stored.SessionId);
        }

        // The request expires while Stripe fails: the answer says it ended, not that Stripe failed.
        using var expired = await PaidAsync(database, host, shop);
        host.StripeService.Failure = call =>
        {
            if (!call.Path.EndsWith(CapturePath, StringComparison.Ordinal))
                return null;
            host.Clock.Advance(OnlineRequestService.WaitingTime);
            return HttpStatusCode.BadGateway;
        };
        await AssertErrorAsync(
            await AcceptAsync(staff, expired.Request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        await using var db = database.CreateContext();
        Assert.False(await db.DiningSessions.AnyAsync(s => s.RestaurantId == shop.RestaurantId));
    }

    [Fact]
    public async Task DeliveryFee_PaidOnline_CannotChange()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await EnableDeliveryAsync(database, shop);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(
            database,
            host,
            shop,
            id =>
                Body(
                    id,
                    shop,
                    fulfillment: "DELIVERY",
                    address: Address,
                    deliveryQuote: Quote(host, shop)
                )
        );
        using var staff = await LoginAsync(host, shop.Staff);
        var order = (
            await (
                await AcceptAsync(staff, paid.Request.Id, 45)
            ).Content.ReadFromJsonAsync<OnlineActiveOrderResponse>()
        )!;
        using var owner = await LoginAsync(host, shop.Owner);
        await AssertErrorAsync(
            await SendAsync(
                owner,
                HttpMethod.Patch,
                $"/api/owner/sessions/{order.SessionId}/delivery-fee",
                new { expectedBillVersion = 1, deliveryFeeCents = 300 }
            ),
            HttpStatusCode.Conflict,
            "SESSION_PREPAID"
        );
        await using var db = database.CreateContext();
        var session = await db.DiningSessions.SingleAsync(s => s.Id == order.SessionId);
        Assert.Equal(200, session.DeliveryFeeCents);
        Assert.Equal(1, session.BillVersion);
    }
}
