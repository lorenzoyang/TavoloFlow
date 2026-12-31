using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using TavoloFlow.Api.Billing;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Online;
using TavoloFlow.Api.Ordering;
using TavoloFlow.Api.Payments;
using static TavoloFlow.Api.Tests.AccountTestHost;
using static TavoloFlow.Api.Tests.OnlineTestData;
using static TavoloFlow.Api.Tests.PaymentTestData;

namespace TavoloFlow.Api.Tests;

// The settlement gives customers their money back (design §17.7): it releases the holds of prepaid
// requests that ended without acceptance, refunds a capture that produced no order, and refunds what a
// closed bill no longer charges. Tests run its rounds themselves (SettleAsync); the class shares one
// database, so Stripe calls are counted by this test's key.
public sealed class StripeSettlementTests(PostgreSqlFixture database)
    : IClassFixture<PostgreSqlFixture>
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Settle_PageStoredAtExpiry_NeverOffersAnExpiredOrUntrackedPage(bool pageFirst)
    {
        var gate = new PaymentWriteGate();
        using var host = new AccountTestHost(database, interceptor: gate);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        host.StripeService.LoseResponse = c => c.Path == "/v1/checkout/sessions";
        Assert.Equal(
            HttpStatusCode.ServiceUnavailable,
            (await SubmitAsync(customer, shop, Body(id, shop))).StatusCode
        );
        host.StripeService.LoseResponse = null;
        gate.RequestId = (await RequestAsync(database, id)).Id;

        var retry = SubmitAsync(customer, shop, Body(id, shop));
        await gate.PageReached.Task.WaitAsync(TimeSpan.FromSeconds(10));
        host.Clock.Advance(OnlinePayments.PaymentWindow);
        var round = host.SettleAsync();
        await gate.SettlementReached.Task.WaitAsync(TimeSpan.FromSeconds(10));
        if (pageFirst)
        {
            gate.StorePage.SetResult();
            await retry;
            gate.Settle.SetResult();
        }
        else
        {
            gate.Settle.SetResult();
            await round;
            gate.StorePage.SetResult();
        }
        await round;
        var response = await SubmittedAsync(await retry, HttpStatusCode.OK);
        Assert.Null(response.PaymentUrl);
        Assert.Equal(
            pageFirst ? OnlineSubmissionResponse.Awaiting : OnlineSubmissionResponse.Lapsed,
            response.PaymentStatus
        );
        Assert.Equal(pageFirst, response.PaymentVerifying);
        var request = await RequestAsync(database, id);
        Assert.Equal(pageFirst, request.CheckoutSessionId != null);
        Assert.Equal(!pageFirst, request.PaymentSettledAt != null);
        await using var db = database.CreateContext();
        Assert.Equal(
            pageFirst,
            await PendingPayments.FirstAsync(db, shop.RestaurantId, default) != null
        );
        if (pageFirst)
        {
            await host.SettleAsync();
            Assert.Null((await RequestAsync(database, id)).PaymentSettledAt);
            host.StripeService.Expire(request.CheckoutSessionId!);
            await host.SettleAsync();
            Assert.NotNull((await RequestAsync(database, id)).PaymentSettledAt);
        }
    }

    private sealed class PaymentWriteGate : DbCommandInterceptor
    {
        public Guid RequestId { get; set; }
        public TaskCompletionSource PageReached { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource SettlementReached { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource StorePage { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Settle { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command,
            CommandEventData data,
            InterceptionResult<int> result,
            CancellationToken ct = default
        )
        {
            if (
                RequestId != Guid.Empty
                && command.Parameters.Cast<DbParameter>().Any(p => Equals(p.Value, RequestId))
            )
            {
                if (
                    command.CommandText.Contains("SET checkout_session_id")
                    && PageReached.TrySetResult()
                )
                    await StorePage.Task.WaitAsync(TimeSpan.FromSeconds(10), ct);
                if (
                    command.CommandText.Contains("SET payment_settled_at")
                    && SettlementReached.TrySetResult()
                )
                    await Settle.Task.WaitAsync(TimeSpan.FromSeconds(10), ct);
            }
            return result;
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Settle_LostAuthorizationAtShutdown_OnlyAnEnabledShopCanReceiveTheOrder(
        bool closeFirst
    )
    {
        var gate = new OnlineLockGate("FOR UPDATE", hold: closeFirst);
        using var host = new AccountTestHost(database, interceptor: gate);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var customer = host.Browser();
        var id = Guid.NewGuid();
        var submitted = await SubmittedAsync(await SubmitAsync(customer, shop, Body(id, shop)));
        var request = await RequestAsync(database, id);
        host.StripeService.Complete(request.CheckoutSessionId!, MondayNoon.AddMinutes(34));
        host.Clock.Advance(OnlinePayments.PaymentWindow);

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
        Task<HttpResponseMessage> CloseOnline() =>
            PlatformAccountTests.WriteAsync(
                admin,
                $"/api/platform/restaurants/{shop.RestaurantId}/services",
                new { dineIn = true, online = false },
                HttpMethod.Patch
            );

        if (closeFirst)
        {
            // Hold the platform transaction at its restaurant lock. A recovered hold must
            // wait for the outcome of that transaction before deciding whether to notify staff.
            var closing = CloseOnline();
            await gate.Acquired.Task.WaitAsync(TimeSpan.FromSeconds(10));
            var recovering = host.SettleAsync();
            try
            {
                await WaitForLockWaitAsync();
                Assert.False(recovering.IsCompleted);
            }
            finally
            {
                gate.Release.TrySetResult();
            }
            Assert.Equal(HttpStatusCode.OK, (await closing).StatusCode);
            await recovering;
        }
        else
            await host.SettleAsync();
        var recorded = await RequestAsync(database, id);
        Assert.NotNull(recorded.AuthorizedAt);
        using var staff = await LoginAsync(host, shop.Staff);
        var pending = (
            await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
        )!;
        if (!closeFirst)
        {
            await AssertErrorAsync(
                await CloseOnline(),
                HttpStatusCode.Conflict,
                "SERVICE_HAS_OPEN_WORK"
            );
            Assert.Equal(request.Id, Assert.Single(pending.Items).Id);
            Assert.Empty(host.StripeService.Cancels);
            return;
        }

        Assert.Empty(pending.Items);
        Assert.Equal(request.ExpiresAt, recorded.ExpiresAt);
        await AssertErrorAsync(
            await PaymentTestData.AcceptAsync(staff, request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        await host.SettleAsync();
        await host.SettleAsync();
        Assert.Empty(host.StripeService.Captures);
        Assert.Equal([recorded.PaymentIntentId!], host.StripeService.Cancels);
        Assert.True((await StatusAsync(customer, submitted.StatusToken)).Payment!.Released);
    }

    [Fact]
    public async Task Settle_FullBatchesOfFailures_StillReachesLaterHoldsAndRefunds()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);
        using var rejected = await PaidAsync(database, host, shop);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(owner, rejected.Request.Id)).StatusCode
        );
        var (paid, sessionId) = await AcceptedAsync(database, host, shop, owner);
        using var collected = paid;
        await CollectWithOneDishCancelledAsync(owner, sessionId);

        // Stripe cannot find these older intents. They remain due across multiple rounds.
        await using var db = database.CreateContext();
        var earlier = MondayNoon.AddDays(-1).UtcDateTime;
        for (var i = 1; i <= 2 * StripeSettlement.BatchSize; i++)
        {
            var request = Request(shop.RestaurantId, earlier, i);
            request.PaymentMethod = OnlinePaymentMethod.Online;
            request.PaymentAmountCents = Held;
            request.PaymentLanguage = "it";
            request.CheckoutSessionId = $"cs_missing_{i}";
            request.PaymentIntentId = $"pi_missing_{i}";
            request.AuthorizedAt = earlier;
            if (i > StripeSettlement.BatchSize)
            {
                var session = Accept(request, earlier, false);
                session.OnlinePaidCents = session.RefundDueCents = Held;
                session.Status = DiningSessionStatus.Closed;
                session.ClosedAt = earlier;
                session.CloseReason = SessionCloseReason.Voided;
                session.ClosedTotalCents = 0;
                request.CapturedAt = earlier;
            }
            db.OnlineRequests.Add(request);
        }
        await db.SaveChangesAsync();
        await host.SettleAsync();
        Assert.Empty(host.StripeService.Cancels);
        Assert.Empty(host.StripeService.Refunds);
        await host.SettleAsync();
        Assert.Equal([rejected.Request.PaymentIntentId!], host.StripeService.Cancels);
        Assert.Equal([(paid.Request.PaymentIntentId!, 1200L)], host.StripeService.Refunds);
        await host.SettleAsync();
        Assert.Equal(
            4 * StripeSettlement.BatchSize,
            Calls(host, connection).Count(c => c.Path.Contains("pi_missing_"))
        );
        // Other tests share this database and run their own settlement rounds.
        await db.Restaurants.Where(r => r.Id == shop.RestaurantId).ExecuteDeleteAsync();
    }

    // Two ramen at 12 €.
    private const long Held = 2400;

    [Fact]
    public async Task Settle_RejectedAndExpiredHolds_ReleasesEachOnce()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var rejected = await PaidAsync(database, host, shop);
        using var expired = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(staff, rejected.Request.Id)).StatusCode
        );
        // Until the settlement runs, the customer reads that the hold will go.
        Assert.Equal(
            new OnlineOrderPaymentResponse(Held, true, false, true),
            (await StatusAsync(rejected.Customer, rejected.Submitted.StatusToken)).Payment
        );
        host.Clock.Advance(OnlineRequestService.WaitingTime);

        await host.SettleAsync();
        Assert.Equal(
            new[] { rejected.Request.PaymentIntentId!, expired.Request.PaymentIntentId! }.Order(),
            host.StripeService.Cancels.Order()
        );
        Assert.Equal(
            new[] { $"cancel:{rejected.Request.Id:D}", $"cancel:{expired.Request.Id:D}" }.Order(),
            Calls(host, connection)
                .Where(c => c.Path.EndsWith("/cancel", StringComparison.Ordinal))
                .Select(c => c.IdempotencyKey)
                .Order()
        );
        foreach (var paid in new[] { rejected, expired })
        {
            Assert.NotNull(
                (await RequestAsync(database, paid.Request.ClientRequestId)).PaymentSettledAt
            );
            Assert.Equal(
                new OnlineOrderPaymentResponse(Held, true, false, true, Released: true),
                (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment
            );
        }

        // Settled requests leave the settlement's index: the next round asks Stripe nothing.
        var calls = Calls(host, connection).Count();
        await host.SettleAsync();
        Assert.Equal(calls, Calls(host, connection).Count());
        Assert.Empty(host.StripeService.Refunds);
    }

    [Fact]
    public async Task Settle_UnpaidRequests_AskStripeOnlyAboutTheirPages()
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
        // Stripe could not create the page: the customer never had a way to pay.
        using var noPage = host.Browser();
        var noPageId = Guid.NewGuid();
        host.StripeService.Failure = call =>
            call.Method == HttpMethod.Post && call.Path == "/v1/checkout/sessions"
                ? HttpStatusCode.ServiceUnavailable
                : null;
        await AssertErrorAsync(
            await SubmitAsync(noPage, shop, Body(noPageId, shop)),
            HttpStatusCode.ServiceUnavailable,
            "ONLINE_PAYMENT_UNAVAILABLE"
        );
        host.StripeService.Failure = null;
        // Two pages left unpaid: Stripe lapses one on time and the other a little late.
        using var lapsed = host.Browser();
        var lapsedId = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(lapsed, shop, Body(lapsedId, shop)));
        using var late = host.Browser();
        var lateId = Guid.NewGuid();
        var lateOrder = await SubmittedAsync(await SubmitAsync(late, shop, Body(lateId, shop)));
        host.Clock.Advance(OnlinePayments.PaymentWindow);
        var lapsedPage = (await RequestAsync(database, lapsedId)).CheckoutSessionId!;
        var latePage = (await RequestAsync(database, lateId)).CheckoutSessionId!;
        host.StripeService.Expire(lapsedPage);
        var before = Calls(host, connection).Count();

        await host.SettleAsync();
        Assert.Equal(
            new[] { lapsedPage, latePage }.Order(),
            Calls(host, connection).Skip(before).Select(c => c.Path.Split('/')[^1]).Order()
        );
        Assert.NotNull((await RequestAsync(database, noPageId)).PaymentSettledAt);
        Assert.NotNull((await RequestAsync(database, lapsedId)).PaymentSettledAt);
        Assert.Null((await RequestAsync(database, lateId)).PaymentSettledAt);

        host.StripeService.CheckoutOf(latePage).Status = "unknown";
        await host.SettleAsync();
        Assert.Null((await RequestAsync(database, lateId)).PaymentSettledAt);
        host.StripeService.Expire(latePage);
        await host.SettleAsync();
        Assert.NotNull((await RequestAsync(database, lateId)).PaymentSettledAt);
        Assert.Empty(host.StripeService.Cancels);
        var unpaid = await StatusAsync(late, lateOrder.StatusToken);
        Assert.Equal("EXPIRED", unpaid.Phase);
        Assert.Equal(new OnlineOrderPaymentResponse(Held, false, false, true), unpaid.Payment);

        // A settled request stays closed, even if Stripe ever reported its page paid afterwards.
        host.StripeService.Complete(latePage, host.Clock.GetUtcNow());
        using var stripe = host.CreateClient();
        var payload = CompletedEvent(
            latePage,
            (await RequestAsync(database, lateId)).Id.ToString()
        );
        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await WebhookAsync(
                    stripe,
                    shop.RestaurantId,
                    payload,
                    Signature(payload, connection.WebhookSecret!, host.Clock.GetUtcNow())
                )
            ).StatusCode
        );
        Assert.Null((await RequestAsync(database, lateId)).AuthorizedAt);
    }

    [Fact]
    public async Task Settle_LostHoldNotice_RecordsItThenReleasesOnlyTheLateOne()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        // Both customers paid, but neither the webhook nor the return check ever arrived: one right
        // after submitting, the other in the payment window's last minutes.
        using var early = host.Browser();
        var earlyId = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(early, shop, Body(earlyId, shop)));
        using var recent = host.Browser();
        var recentId = Guid.NewGuid();
        await SubmittedAsync(await SubmitAsync(recent, shop, Body(recentId, shop)));
        host.StripeService.Complete(
            (await RequestAsync(database, earlyId)).CheckoutSessionId!,
            host.Clock.GetUtcNow()
        );
        host.Clock.Advance(TimeSpan.FromMinutes(30));
        host.StripeService.Complete(
            (await RequestAsync(database, recentId)).CheckoutSessionId!,
            host.Clock.GetUtcNow()
        );
        host.Clock.Advance(TimeSpan.FromMinutes(6));

        // The first round records both holds. The recent one has ten minutes from its authorization,
        // so it waits for staff; the early one is recorded already expired.
        await host.SettleAsync();
        var earlyHold = await RequestAsync(database, earlyId);
        var recentHold = await RequestAsync(database, recentId);
        Assert.NotNull(earlyHold.AuthorizedAt);
        Assert.NotNull(recentHold.AuthorizedAt);
        Assert.Null(earlyHold.PaymentSettledAt);
        Assert.Empty(host.StripeService.Cancels);
        using var staff = await LoginAsync(host, shop.Staff);
        Assert.Equal(
            [recentHold.Id],
            (
                await staff.GetFromJsonAsync<OnlinePendingPage>("/api/staff/online/pending")
            )!.Items.Select(i => i.Id)
        );

        // The next round releases the expired hold and leaves the waiting one alone.
        await host.SettleAsync();
        Assert.Equal([earlyHold.PaymentIntentId!], host.StripeService.Cancels);
        Assert.NotNull((await RequestAsync(database, earlyId)).PaymentSettledAt);
        Assert.Null((await RequestAsync(database, recentId)).PaymentSettledAt);
        Assert.DoesNotContain(
            Calls(host, connection),
            c => c.Path.Contains(recentHold.PaymentIntentId!, StringComparison.Ordinal)
        );
    }

    [Fact]
    public async Task Settle_CaptureWithoutOrder_RefundsInFullAfterStripeRecovers()
    {
        using var logs = new CapturedLogs();
        using var host = new AccountTestHost(database, logs: logs);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        using var other = await LoginAsync(host, shop.Staff);
        // Another device rejects while Stripe captures: the money was taken, but no order exists.
        host.StripeService.During = async call =>
        {
            if (call.Path.EndsWith("/capture", StringComparison.Ordinal))
                await RejectAsync(other, paid.Request.Id);
        };
        await AssertErrorAsync(
            await PaymentTestData.AcceptAsync(staff, paid.Request.Id),
            HttpStatusCode.Conflict,
            "ONLINE_REQUEST_CHANGED"
        );
        host.StripeService.During = null;
        Assert.Single(host.StripeService.Captures);

        // Stripe is down for the refund: the capture is recorded, so the customer reads "will be
        // refunded" rather than "will be released", and the next round tries again.
        host.StripeService.Failure = call =>
            call.Path == "/v1/refunds" ? HttpStatusCode.ServiceUnavailable : null;
        await host.SettleAsync();
        var waiting = await RequestAsync(database, paid.Request.ClientRequestId);
        Assert.NotNull(waiting.CapturedAt);
        Assert.Null(waiting.PaymentSettledAt);
        Assert.Equal(
            new OnlineOrderPaymentResponse(Held, true, true, true, RefundCents: Held),
            (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment
        );
        Assert.Empty(host.StripeService.Refunds);

        host.StripeService.Failure = null;
        await host.SettleAsync();
        Assert.Equal([(paid.Request.PaymentIntentId!, Held)], host.StripeService.Refunds);
        Assert.Equal(
            $"refund:{paid.Request.Id:D}:{Held}",
            Calls(host, connection).Last(c => c.Path == "/v1/refunds").IdempotencyKey
        );
        Assert.NotNull(
            (await RequestAsync(database, paid.Request.ClientRequestId)).PaymentSettledAt
        );
        Assert.Equal(
            new OnlineOrderPaymentResponse(
                Held,
                true,
                true,
                true,
                RefundCents: Held,
                Refunded: true
            ),
            (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment
        );
        Assert.Empty(host.StripeService.Cancels);
        foreach (
            var secret in new[]
            {
                connection.Key,
                FakeStripeService.Mask(connection.Key),
                connection.Key[8..],
                host.StripeService.AccountOf(connection.Key).Id,
                paid.Request.PaymentIntentId!,
                paid.Request.Id.ToString(),
                "Simulated failure",
            }
        )
            Assert.DoesNotContain(
                logs.Entries,
                e => e.Message.Contains(secret, StringComparison.Ordinal)
            );
        Assert.DoesNotContain(
            logs.Entries,
            e =>
                e.Category.StartsWith("TavoloFlow.", StringComparison.Ordinal)
                && e.Message.Replace(shop.RestaurantId.ToString(), "", StringComparison.Ordinal)
                    .Contains(Held.ToString(), StringComparison.Ordinal)
        );
    }

    [Fact]
    public async Task Settle_AcceptanceInProgress_NeitherReleasesNorRefunds()
    {
        var gate = new SessionInsertGate();
        using var host = new AccountTestHost(database, interceptor: gate);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var paid = await PaidAsync(database, host, shop);
        using var staff = await LoginAsync(host, shop.Staff);
        host.Clock.Advance(TimeSpan.FromMinutes(1));

        // The acceptance has captured and holds the request row, about to create the order.
        gate.Arm();
        var accepting = PaymentTestData.AcceptAsync(staff, paid.Request.Id);
        await gate.Reached.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Assert.Single(host.StripeService.Captures);
        // By the settlement's clock the request has expired unaccepted: it must wait for the row.
        host.Clock.Advance(OnlineRequestService.WaitingTime);
        var settling = host.SettleAsync();
        await WaitForLockWaitAsync();
        Assert.False(settling.IsCompleted);

        gate.Release.TrySetResult();
        Assert.Equal(HttpStatusCode.OK, (await accepting).StatusCode);
        await settling;
        Assert.Empty(host.StripeService.Cancels);
        Assert.Empty(host.StripeService.Refunds);
        var accepted = await RequestAsync(database, paid.Request.ClientRequestId);
        Assert.NotNull(accepted.SessionId);
        Assert.Null(accepted.PaymentSettledAt);
    }

    // Every closure refunds the payment less the final bill: cancelled dishes when collected or not
    // collected, everything when voided.
    [Theory]
    [InlineData("PAID", 0, 0L)]
    [InlineData("PAID", 1, 1200L)]
    [InlineData("NO_SHOW", 0, 0L)]
    [InlineData("NO_SHOW", 1, 1200L)]
    [InlineData("VOIDED", 2, Held)]
    public async Task Close_PrepaidOrder_RefundsPaidLessFinalBill(
        string closure,
        int cancelled,
        long refund
    )
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        var connection = await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);
        var (paid, sessionId) = await AcceptedAsync(database, host, shop, owner);
        var lines = await LinesAsync(owner, sessionId);
        foreach (var line in lines.Take(cancelled))
            Assert.Equal(
                HttpStatusCode.OK,
                (await PostAsync(owner, ItemPath(line, "cancel"), new { })).StatusCode
            );
        foreach (var line in lines.Skip(cancelled))
            Assert.Equal(
                HttpStatusCode.OK,
                (await PostAsync(owner, ItemPath(line, "ready"), new { })).StatusCode
            );
        var bill = await BillAsync(owner, sessionId);
        Assert.Equal(Held - 1200 * cancelled, bill.TotalAmountCents);
        Assert.Equal(new OnlineBillPaymentResponse(Held), bill.Online!.Payment);

        Assert.Equal(HttpStatusCode.OK, (await CloseAsync(owner, closure, bill)).StatusCode);
        await using (var db = database.CreateContext())
            Assert.Equal(
                refund,
                (await db.DiningSessions.SingleAsync(s => s.Id == sessionId)).RefundDueCents
            );
        var history = $"/api/staff/history/{sessionId}";
        Assert.Equal(
            new OnlineBillPaymentResponse(Held, refund),
            (await owner.GetFromJsonAsync<BillPage>(history))!.Summary.Online!.Payment
        );

        await host.SettleAsync();
        var settled = (await owner.GetFromJsonAsync<BillPage>(history))!.Summary.Online!.Payment!;
        var status = (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment;
        if (refund == 0)
        {
            Assert.Empty(host.StripeService.Refunds);
            Assert.Null(settled.RefundedAt);
            Assert.Equal(
                new OnlineOrderPaymentResponse(Held, true, true, true, RefundCents: 0),
                status
            );
            return;
        }
        Assert.Equal([(paid.Request.PaymentIntentId!, refund)], host.StripeService.Refunds);
        Assert.Equal(
            $"refund:{sessionId:D}:{refund}",
            Calls(host, connection).Single(c => c.Path == "/v1/refunds").IdempotencyKey
        );
        Assert.NotNull(settled.RefundedAt);
        Assert.Equal(
            new OnlineOrderPaymentResponse(
                Held,
                true,
                true,
                true,
                RefundCents: refund,
                Refunded: true
            ),
            status
        );
    }

    [Fact]
    public async Task ScheduledOnlineOnly_CapturesWithoutLeadAndSettlesPartialRefundOnce()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u =>
                    u.SetProperty(r => r.PickupMinNoticeMinutes, 30)
                        .SetProperty(r => r.DineInEnabled, false)
                );
        using var staff = await LoginAsync(host, shop.Staff);
        var pickup = host.Clock.GetUtcNow().UtcDateTime.AddHours(1);
        var paid = await PaidAsync(
            database,
            host,
            shop,
            id =>
                Body(
                    id,
                    shop,
                    requestedPickupAt: pickup,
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
        );
        var path = $"/api/staff/online/requests/{paid.Request.Id}/accept";
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await PostAsync(staff, path, new { estimatedMinutes = 20 })).StatusCode
        );
        Assert.Empty(host.StripeService.Captures);
        var response = await PostAsync(staff, path, new { });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Single(host.StripeService.Captures);
        var active = (await response.Content.ReadFromJsonAsync<OnlineActiveOrderResponse>())!;
        Assert.Equal(pickup, active.EstimatedAt);
        var line = (await LinesAsync(staff, active.SessionId)).First();
        Assert.Equal(
            HttpStatusCode.OK,
            (await PostAsync(staff, ItemPath(line, "cancel"), new { })).StatusCode
        );
        host.Clock.Advance(TimeSpan.FromHours(1));
        await using var scope = host.Services.CreateAsyncScope();
        var worker = scope.ServiceProvider.GetRequiredService<OnlineAutoClosure>();
        await worker.RunOnceAsync(default);
        var closing = await StatusAsync(paid.Customer, paid.Submitted.StatusToken);
        Assert.Equal("AUTO_CLOSED", closing.CloseReason);
        Assert.Equal(1200, closing.Payment!.RefundCents);
        Assert.False(closing.Payment.Refunded);
        await host.SettleAsync();
        await worker.RunOnceAsync(default);
        await host.SettleAsync();
        Assert.Equal([(paid.Request.PaymentIntentId!, 1200L)], host.StripeService.Refunds);
        Assert.True(
            (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment!.Refunded
        );
        host.Clock.Advance(TimeSpan.FromHours(24));
        Assert.Equal(
            HttpStatusCode.NotFound,
            (
                await paid.Customer.GetAsync(
                    $"/api/public/online-orders/{paid.Submitted.StatusToken}"
                )
            ).StatusCode
        );
    }

    [Fact]
    public async Task CancelReservation_Prepaid_RefundsEverything()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        await using (var db = database.CreateContext())
            await db
                .Restaurants.Where(r => r.Id == shop.RestaurantId)
                .ExecuteUpdateAsync(u => u.SetProperty(r => r.PickupMinNoticeMinutes, 30));
        using var browser = host.Browser();
        var pickup = (
            await browser.GetFromJsonAsync<OnlineMenuResponse>(
                $"/api/public/r/{shop.Slug}/bootstrap"
            )
        )!.PickupTimes![0];
        using var staff = await LoginAsync(host, shop.Staff);
        var (paid, sessionId) = await AcceptedAsync(
            database,
            host,
            shop,
            staff,
            id => Body(id, shop, requestedPickupAt: pickup)
        );

        Assert.Equal(
            HttpStatusCode.NoContent,
            (
                await PostAsync(
                    staff,
                    $"/api/staff/online/sessions/{sessionId}/cancel-reservation",
                    new { reason = "SOLD_OUT" }
                )
            ).StatusCode
        );
        await host.SettleAsync();
        Assert.Equal([(paid.Request.PaymentIntentId!, Held)], host.StripeService.Refunds);
        Assert.Equal(
            new OnlineOrderPaymentResponse(
                Held,
                true,
                true,
                true,
                RefundCents: Held,
                Refunded: true
            ),
            (await StatusAsync(paid.Customer, paid.Submitted.StatusToken)).Payment
        );
    }

    [Fact]
    public async Task Settle_LostAnswersAndDashboardRefunds_NeverPayTwice()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);

        // Stripe released the hold, but its answer never arrived.
        using var rejected = await PaidAsync(database, host, shop);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(owner, rejected.Request.Id)).StatusCode
        );
        host.StripeService.LoseResponse = call =>
            call.Path.EndsWith("/cancel", StringComparison.Ordinal);
        await host.SettleAsync();
        host.StripeService.LoseResponse = null;
        Assert.Single(host.StripeService.Cancels);
        Assert.Null(
            (await RequestAsync(database, rejected.Request.ClientRequestId)).PaymentSettledAt
        );
        // The next round finds the hold already released.
        await host.SettleAsync();
        Assert.Single(host.StripeService.Cancels);
        Assert.NotNull(
            (await RequestAsync(database, rejected.Request.ClientRequestId)).PaymentSettledAt
        );

        // Stripe refunded a cancelled dish, but its answer never arrived.
        var (lost, lostSession) = await AcceptedAsync(database, host, shop, owner);
        await CollectWithOneDishCancelledAsync(owner, lostSession);
        host.StripeService.LoseResponse = call => call.Path == "/v1/refunds";
        await host.SettleAsync();
        host.StripeService.LoseResponse = null;
        Assert.Equal([(lost.Request.PaymentIntentId!, 1200L)], host.StripeService.Refunds);
        Assert.Null((await RefundedAtAsync(lostSession)));
        // The next round reads the refund on the charge and only records it.
        await host.SettleAsync();
        Assert.Single(host.StripeService.Refunds);
        Assert.NotNull(await RefundedAtAsync(lostSession));

        // The restaurant already gave 5 € back in Stripe's dashboard: only the rest goes now.
        var (manual, manualSession) = await AcceptedAsync(database, host, shop, owner);
        await CollectWithOneDishCancelledAsync(owner, manualSession);
        host.StripeService.RefundByHand(manual.Request.PaymentIntentId!, 500);
        await host.SettleAsync();
        Assert.Equal((manual.Request.PaymentIntentId!, 700L), host.StripeService.Refunds.Last());
        Assert.NotNull(await RefundedAtAsync(manualSession));
    }

    [Fact]
    public async Task Settle_ChargeUnavailable_WaitsToCheckTheDashboardRefund()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);
        var (paid, session) = await AcceptedAsync(database, host, shop, owner);
        await CollectWithOneDishCancelledAsync(owner, session);
        var id = paid.Request.PaymentIntentId!;
        host.StripeService.RefundByHand(id, 500);
        var checkout = host.StripeService.IntentOf(id);
        checkout.OmitExpandedCharge = true;
        await host.SettleAsync();
        Assert.Empty(host.StripeService.Refunds);
        Assert.Null(await RefundedAtAsync(session));

        checkout.OmitExpandedCharge = false;
        await host.SettleAsync();
        Assert.Equal([(id, 700L)], host.StripeService.Refunds);
        Assert.NotNull(await RefundedAtAsync(session));
    }

    [Theory]
    [InlineData("requires_action")]
    [InlineData("unknown")]
    public async Task Settle_RefundNotAccepted_LeavesThePaymentPending(string status)
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);
        var (_, session) = await AcceptedAsync(database, host, shop, owner);
        await CollectWithOneDishCancelledAsync(owner, session);
        host.StripeService.RefundStatus = status;
        await host.SettleAsync();
        Assert.Empty(host.StripeService.Refunds);
        Assert.Null(await RefundedAtAsync(session));
    }

    [Fact]
    public async Task Settle_RefusedKey_SkipsOnlyThatRestaurantUntilItWorks()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(MondayNoon);
        var refusing = await SeedShopAsync(database);
        var working = await SeedShopAsync(database);
        var revoked = await ConnectAsync(database, host, refusing.RestaurantId, PaymentMode.Either);
        await ConnectAsync(database, host, working.RestaurantId, PaymentMode.Either);
        using var first = await PaidAsync(database, host, refusing);
        using var second = await PaidAsync(database, host, refusing);
        using var other = await PaidAsync(database, host, working);
        host.Clock.Advance(OnlineRequestService.WaitingTime);
        host.StripeService.Keys[revoked.Key].Revoked = true;
        var before = Calls(host, revoked).Count();

        // One refused call is enough to skip the restaurant's other rows for this round.
        await host.SettleAsync();
        Assert.Single(Calls(host, revoked).Skip(before));
        Assert.Equal([other.Request.PaymentIntentId!], host.StripeService.Cancels);
        await using (var db = database.CreateContext())
            Assert.NotNull(
                (
                    await db.StripeAccounts.SingleAsync(a =>
                        a.RestaurantId == refusing.RestaurantId
                    )
                ).FailedAt
            );

        host.StripeService.Keys[revoked.Key].Revoked = false;
        await host.SettleAsync();
        Assert.Equal(
            new[]
            {
                other.Request.PaymentIntentId!,
                first.Request.PaymentIntentId!,
                second.Request.PaymentIntentId!,
            }.Order(),
            host.StripeService.Cancels.Order()
        );
        await using (var db = database.CreateContext())
            Assert.Null(
                (
                    await db.StripeAccounts.SingleAsync(a =>
                        a.RestaurantId == refusing.RestaurantId
                    )
                ).FailedAt
            );
    }

    [Fact]
    public async Task Worker_WakesOnRejectionAndClosure()
    {
        using var host = new AccountTestHost(database, settlementWorker: true);
        host.Clock.Set(MondayNoon);
        var shop = await SeedShopAsync(database);
        await ConnectAsync(database, host, shop.RestaurantId, PaymentMode.Either);
        using var owner = await LoginAsync(host, shop.Owner);

        using var rejected = await PaidAsync(database, host, shop);
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await RejectAsync(owner, rejected.Request.Id)).StatusCode
        );
        await EventuallyAsync(() =>
            host.StripeService.Cancels.Contains(rejected.Request.PaymentIntentId!)
        );

        var (paid, sessionId) = await AcceptedAsync(database, host, shop, owner);
        await CollectWithOneDishCancelledAsync(owner, sessionId);
        await EventuallyAsync(() =>
            host.StripeService.Refunds.Contains((paid.Request.PaymentIntentId!, 1200L))
        );
    }

    private static IEnumerable<FakeStripeService.Call> Calls(
        AccountTestHost host,
        Connection connection
    ) => host.StripeService.Calls.Where(c => c.Key == connection.Key);

    private static Task<HttpResponseMessage> RejectAsync(HttpClient staff, Guid requestId) =>
        PostAsync(
            staff,
            $"/api/staff/online/requests/{requestId}/reject",
            new { reason = (string?)null }
        );

    private async Task<DateTime?> RefundedAtAsync(Guid sessionId)
    {
        await using var db = database.CreateContext();
        return (await db.DiningSessions.SingleAsync(s => s.Id == sessionId)).RefundedAt;
    }

    // Some transaction waits for a row lock.
    private async Task WaitForLockWaitAsync()
    {
        await using var db = database.CreateContext();
        for (var attempt = 0; attempt < 200; attempt++)
        {
            if (
                await db
                    .Database.SqlQueryRaw<int>(
                        "SELECT COUNT(*)::int AS \"Value\" FROM pg_locks WHERE NOT granted"
                    )
                    .SingleAsync() > 0
            )
                return;
            await Task.Delay(50);
        }
        Assert.Fail("Nothing waited for a lock.");
    }

    private static async Task EventuallyAsync(Func<bool> condition)
    {
        for (var attempt = 0; attempt < 200 && !condition(); attempt++)
            await Task.Delay(50);
        Assert.True(condition());
    }

    // Holds the next session INSERT, which acceptance runs while holding the request row's lock.
    private sealed class SessionInsertGate : DbCommandInterceptor
    {
        private int armed;

        public TaskCompletionSource Reached { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Arm() => Interlocked.Exchange(ref armed, 1);

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command,
            CommandEventData data,
            InterceptionResult<DbDataReader> result,
            CancellationToken ct = default
        )
        {
            await HoldAsync(command);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command,
            CommandEventData data,
            InterceptionResult<int> result,
            CancellationToken ct = default
        )
        {
            await HoldAsync(command);
            return result;
        }

        private async Task HoldAsync(DbCommand command)
        {
            if (
                command.CommandText.Contains(
                    "INSERT INTO dining_sessions",
                    StringComparison.Ordinal
                )
                && Interlocked.Exchange(ref armed, 0) == 1
            )
            {
                Reached.TrySetResult();
                await Release.Task;
            }
        }
    }
}
