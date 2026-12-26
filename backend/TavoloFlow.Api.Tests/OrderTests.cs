using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using TavoloFlow.Api.Billing;
using TavoloFlow.Api.Controllers;
using TavoloFlow.Api.Data;
using TavoloFlow.Api.Dining;
using TavoloFlow.Api.Entities;
using TavoloFlow.Api.Guests;
using TavoloFlow.Api.Kitchen;
using TavoloFlow.Api.Menus;
using TavoloFlow.Api.Ordering;
using TavoloFlow.Api.Payments;
using TavoloFlow.Api.Platform;
using TavoloFlow.Api.Tables;
using static TavoloFlow.Api.Tests.AccountTestHost;

namespace TavoloFlow.Api.Tests;

public sealed class OrderTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private const string Password = "Order-test-password-123";

    private sealed record Setup(
        RestaurantUser User,
        RestaurantTable Table,
        MenuItem Item,
        OpenSessionResponse Opened
    )
    {
        public GuestIdentity Guest => new(User.RestaurantId, Table.Id, Opened.Session.SessionId);

        public CreateOrderInput Input(int quantity = 2) =>
            new(
                Opened.Session.SessionId,
                Guid.NewGuid(),
                [new(Item.Id, quantity, Item.PriceCents, " 少盐 ", [])]
            );
    }

    [Fact]
    public async Task Create_LargestOptionListsAndRemarks_FitEveryOrderEndpoint()
    {
        using var host = new AccountTestHost(database);
        host.Clock.Set(PaymentTestData.MondayNoon);
        var setup = await SeedAsync(host);
        using var guest = await JoinAsync(host, setup);
        using var staff = await LoginAsync(host, setup.User);
        var lines = await FullLinesAsync(setup.Item);
        var order = setup.Input() with { Items = lines };
        var staffOrder = new CreateStaffOrderInput(Guid.NewGuid(), lines);
        AssertFits<OrderController>(nameof(OrderController.Create), order);
        AssertFits<StaffOrderController>(nameof(StaffOrderController.Create), staffOrder);
        Assert.Equal(HttpStatusCode.Created, (await SubmitAsync(guest, order)).StatusCode);
        Assert.Equal(
            HttpStatusCode.Created,
            (await PostAsync(staff, StaffOrdersPath(setup), staffOrder)).StatusCode
        );

        var shop = await OnlineTestData.SeedShopAsync(database);
        var online = PaymentTestData.Body(
            Guid.NewGuid(),
            shop,
            "OFFLINE",
            items: await FullLinesAsync(shop.Dish)
        );
        AssertFits<OnlineOrderController>(nameof(OnlineOrderController.Submit), online);
        using var customer = host.Browser();
        Assert.Equal(
            HttpStatusCode.Created,
            (await PaymentTestData.SubmitAsync(customer, shop, online)).StatusCode
        );

        // TestServer accepts any body size. Check the limit Kestrel applies as well.
        static void AssertFits<T>(string action, object body)
        {
            var limit = (IRequestSizeLimitMetadata)
                typeof(T).GetMethod(action)!.GetCustomAttribute<RequestSizeLimitAttribute>()!;
            var size = JsonSerializer.SerializeToUtf8Bytes(body, JsonSerializerOptions.Web).Length;
            Assert.InRange(size, 65_537, limit.MaxRequestBodySize!.Value);
        }
    }

    private async Task<OrderLineInput[]> FullLinesAsync(MenuItem dish)
    {
        await using var db = database.CreateContext();
        var ids = new List<Guid>();
        for (var groupIndex = 0; groupIndex < 2; groupIndex++)
        {
            var group = new MenuOptionGroup
            {
                Id = Guid.NewGuid(),
                RestaurantId = dish.RestaurantId,
                NameIt = $"Extras {groupIndex}",
                MaxSelect = 25,
                Position = groupIndex,
            };
            for (var i = 0; i < group.MaxSelect; i++)
            {
                var id = Guid.NewGuid();
                ids.Add(id);
                group.Options.Add(
                    new MenuOption
                    {
                        Id = id,
                        RestaurantId = dish.RestaurantId,
                        NameIt = $"Extra {i}",
                        Position = i,
                    }
                );
            }
            db.MenuOptionGroups.Add(group);
            db.MenuItemOptionGroups.Add(
                new MenuItemOptionGroup
                {
                    MenuItemId = dish.Id,
                    GroupId = group.Id,
                    RestaurantId = dish.RestaurantId,
                }
            );
        }
        await db.SaveChangesAsync();
        return Enumerable
            .Repeat(
                new OrderLineInput(dish.Id, 1, dish.PriceCents, new string('盐', 200), [.. ids]),
                30
            )
            .ToArray();
    }

    private static string ListPath(Setup s) => $"/api/public/sessions/{s.Guest.SessionId}/orders";

    private static string LookupPath(Setup s, Guid id) => ListPath(s) + "/by-request/" + id;

    private static string StaffOrdersPath(Setup s) =>
        $"/api/staff/sessions/{s.Guest.SessionId}/orders";

    [Theory]
    [InlineData(RestaurantUserRole.Owner)]
    [InlineData(RestaurantUserRole.Staff)]
    public async Task StaffCreate_PausedQrAndConcurrentReplay_EntersKitchenAndBillOnce(
        RestaurantUserRole role
    )
    {
        using var host = new AccountTestHost(database);
        var setup = await SeedAsync(host, role);
        using var staff = await LoginAsync(host, setup.User);
        using var guest = await JoinAsync(host, setup);
        var guestOrder = setup.Input(1);
        Assert.Equal(HttpStatusCode.Created, (await SubmitAsync(guest, guestOrder)).StatusCode);
        await using var db = database.CreateContext();
        await new DiningService(
            db,
            host.Services.GetRequiredService<JoinCodes>(),
            host.Clock
        ).SetAcceptingOrdersAsync(setup.Guest.RestaurantId, false, default);
        await AssertErrorAsync(
            await SubmitAsync(guest, setup.Input()),
            HttpStatusCode.Conflict,
            "ORDERING_PAUSED"
        );

        var lines = setup.Input().Items;
        var input = new CreateStaffOrderInput(Guid.NewGuid(), lines);
        var csrf = await CsrfAsync(staff);
        var path = StaffOrdersPath(setup);
        var responses = await Task.WhenAll(
            PostAsync(staff, path, input, csrf),
            PostAsync(staff, path, input, csrf)
        );
        Assert.Single(responses, result => result.StatusCode == HttpStatusCode.Created);
        Assert.Single(responses, result => result.StatusCode == HttpStatusCode.OK);
        var created = (await responses[0].Content.ReadFromJsonAsync<OrderResponse>())!;
        Assert.Equal(1400, created.PayableAmountCents);
        Assert.Equal("少盐", created.Items.Single().Remark);
        Assert.Equal(
            created.Id,
            (await responses[1].Content.ReadFromJsonAsync<OrderResponse>())!.Id
        );
        var recovered = await staff.GetFromJsonAsync<OrderResponse>(
            $"{path}/by-request/{input.ClientRequestId}"
        );
        Assert.Equal(created.Id, recovered!.Id);

        var bill = (
            await staff.GetFromJsonAsync<BillPage>(
                $"/api/staff/sessions/{setup.Guest.SessionId}/bill"
            )
        )!;
        Assert.Equal(3, bill.Summary.BillVersion);
        Assert.Equal(2100, bill.Summary.TotalAmountCents);
        Assert.Equal(created.Id, Assert.Single(bill.Orders, o => o.IsStaffPlaced).Id);
        var kitchen = (await staff.GetFromJsonAsync<KitchenPage>("/api/staff/orders?status=NEW"))!;
        Assert.Contains(kitchen.Items, order => order.Id == created.Id);
        var table = (await guest.GetFromJsonAsync<OrderPage>(ListPath(setup)))!;
        Assert.Contains(table.Items, order => order.Id == created.Id);
        Assert.DoesNotContain("isStaffPlaced", await guest.GetStringAsync(ListPath(setup)));
        await AssertErrorAsync(
            await staff.GetAsync($"{path}/by-request/{guestOrder.ClientRequestId}"),
            HttpStatusCode.NotFound,
            "ORDER_NOT_FOUND"
        );
    }

    [Fact]
    public async Task StaffCreate_ForeignVisitAndClosedVisit_RejectedAndSourceSurvivesCheckout()
    {
        using var host = new AccountTestHost(database);
        var setup = await SeedAsync(host, RestaurantUserRole.Owner);
        var other = await SeedAsync(host);
        using var owner = await LoginAsync(host, setup.User);
        using var guest = await JoinAsync(host, setup);
        var input = new CreateStaffOrderInput(Guid.NewGuid(), setup.Input().Items);
        var csrf = await CsrfAsync(owner);
        var path = StaffOrdersPath(setup);
        await AssertErrorAsync(
            await PostAsync(owner, StaffOrdersPath(other), input, csrf),
            HttpStatusCode.NotFound,
            "SESSION_NOT_FOUND"
        );
        await AssertErrorAsync(
            await PostAsync(owner, path, input, await GuestCsrf(guest)),
            HttpStatusCode.BadRequest,
            "CSRF_VALIDATION_FAILED"
        );

        var response = await PostAsync(owner, path, input, csrf);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OrderResponse>())!;
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PostAsync(
                    owner,
                    $"/api/staff/orders/{order.Id}/items/{order.Items.Single().Id}/ready",
                    new { },
                    csrf
                )
            ).StatusCode
        );
        var checkout = await PostAsync(
            owner,
            $"/api/owner/sessions/{setup.Guest.SessionId}/checkout",
            new CheckoutInput(2, order.PayableAmountCents),
            csrf
        );
        Assert.Equal(HttpStatusCode.OK, checkout.StatusCode);
        await using var db = database.CreateContext();
        var replacement = await new DiningService(
            db,
            host.Services.GetRequiredService<JoinCodes>(),
            host.Clock
        ).OpenAsync(setup.Guest.RestaurantId, setup.Table.Id, default);
        await AssertErrorAsync(
            await PostAsync(owner, path, input, csrf),
            HttpStatusCode.Conflict,
            "SESSION_CLOSED"
        );
        await AssertErrorAsync(
            await owner.GetAsync($"{path}/by-request/{input.ClientRequestId}"),
            HttpStatusCode.Conflict,
            "SESSION_CLOSED"
        );
        var history = (
            await owner.GetFromJsonAsync<BillPage>($"/api/owner/history/{setup.Guest.SessionId}")
        )!;
        Assert.True(Assert.Single(history.Orders).IsStaffPlaced);
        Assert.Empty(
            await db
                .Orders.Where(o => o.DiningSessionId == replacement.Session.SessionId)
                .ToListAsync()
        );
    }

    [Fact]
    public async Task Create_TwoGuestsAndAddOn_PreservesSnapshotsAndSharesOrders()
    {
        using var host = new AccountTestHost(database);
        var setup = await SeedAsync(host);
        using var guest = await JoinAsync(host, setup);
        using var friend = await JoinAsync(host, setup);
        var input = setup.Input();
        var first = await SubmitAsync(guest, input);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        var order = (await first.Content.ReadFromJsonAsync<OrderResponse>())!;
        Assert.Equal(1400, order.TotalAmountCents);
        Assert.Equal("NEW", order.Status);
        Assert.Equal("少盐", order.Items.Single().Remark);
        Assert.Equal(["SOY"], order.Items.Single().AllergenCodes);
        Assert.Equal("炒饭", order.Items.Single().NameZh);
        await SubmitAsync(friend, setup.Input(1));
        await SubmitAsync(guest, setup.Input(3));
        var page = (await friend.GetFromJsonAsync<OrderPage>(ListPath(setup)))!;
        Assert.Equal(3, page.Items.Length);
        Assert.Equal(4200, page.TotalAmountCents);
        await using var db = database.CreateContext();
        Assert.Equal(4, (await db.DiningSessions.FindAsync(setup.Guest.SessionId))!.BillVersion);
        await db
            .MenuItems.Where(i => i.Id == setup.Item.Id)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(i => i.PriceCents, 999).SetProperty(i => i.NameZh, "新名字")
            );
        await new CatalogDeletionService(db).DeleteMenuItemAsync(
            setup.Guest.RestaurantId,
            setup.Item.Id,
            default
        );
        var recovered = (
            await guest.GetFromJsonAsync<OrderResponse>(
                LookupPath(setup, input.ClientRequestId!.Value)
            )
        )!;
        Assert.Null(recovered.Items.Single().MenuItemId);
        Assert.Equal("炒饭", recovered.Items.Single().NameZh);
        Assert.Equal(700, recovered.Items.Single().UnitPriceCents);
        var json = await friend.GetStringAsync(ListPath(setup));
        Assert.DoesNotContain("clientRequestId", json);
        Assert.DoesNotContain("password", json, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Create_TenConcurrentRetriesAndChangedPayload_PersistsOnceAndRecoversDespitePauses()
    {
        using var host = new AccountTestHost(database);
        var setup = await SeedAsync(host);
        using var guest = await JoinAsync(host, setup);
        var input = setup.Input();
        var csrf = await GuestCsrf(guest);
        var responses = await Task.WhenAll(
            Enumerable.Range(0, 10).Select(_ => SubmitAsync(guest, input, csrf))
        );
        Assert.Single(responses, r => r.StatusCode == HttpStatusCode.Created);
        Assert.Equal(9, responses.Count(r => r.StatusCode == HttpStatusCode.OK));
        var ids = await Task.WhenAll(
            responses.Select(async r => (await r.Content.ReadFromJsonAsync<OrderResponse>())!.Id)
        );
        Assert.Single(ids.Distinct());
        await using var db = database.CreateContext();
        Assert.Equal(2, (await db.DiningSessions.FindAsync(setup.Guest.SessionId))!.BillVersion);
        await db
            .Restaurants.Where(r => r.Id == setup.Guest.RestaurantId)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(r => r.OrderingEnabled, false)
                    .SetProperty(r => r.ServiceStatus, RestaurantServiceStatus.Suspended)
            );
        await db
            .RestaurantTables.Where(t => t.Id == setup.Table.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(t => t.IsEnabled, false));
        await db
            .MenuItems.Where(i => i.Id == setup.Item.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(i => i.IsAvailable, false));
        var retry = await SubmitAsync(guest, input with { Items = null });
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        Assert.Equal(ids[0], (await retry.Content.ReadFromJsonAsync<OrderResponse>())!.Id);
        Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync(ListPath(setup))).StatusCode);
        Assert.Equal(
            HttpStatusCode.OK,
            (await guest.GetAsync(LookupPath(setup, input.ClientRequestId!.Value))).StatusCode
        );
    }

    [Fact]
    public async Task Create_DifferentConcurrentIntents_PersistsEveryOrderAndVersion()
    {
        using var host = new AccountTestHost(database);
        var setup = await SeedAsync(host);
        await using var a = database.CreateContext();
        await using var b = database.CreateContext();
        await using var c = database.CreateContext();
        await Task.WhenAll(
            new[] { a, b, c }.Select(db =>
                new OrderService(db, host.Clock).CreateAsync(setup.Guest, setup.Input(), default)
            )
        );
        await using var check = database.CreateContext();
        Assert.Equal(
            3,
            await check.Orders.CountAsync(o => o.DiningSessionId == setup.Guest.SessionId)
        );
        Assert.Equal(4, (await check.DiningSessions.FindAsync(setup.Guest.SessionId))!.BillVersion);
    }

    [Theory]
    [InlineData("empty")]
    [InlineData("too-many-lines")]
    [InlineData("null-line")]
    [InlineData("zero")]
    [InlineData("too-many-per-line")]
    [InlineData("too-many-total")]
    [InlineData("remark")]
    [InlineData("price")]
    [InlineData("missing-id")]
    [InlineData("missing-options")]
    [InlineData("duplicate-option")]
    [InlineData("empty-option")]
    [InlineData("too-many-options")]
    public async Task Create_InvalidInput_RejectsWholeOrder(string scenario)
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        using var guest = await JoinAsync(host, s);
        var input = s.Input();
        var line = input.Items![0]!;
        input = scenario switch
        {
            "empty" => input with { Items = [] },
            "too-many-lines" => input with { Items = Enumerable.Repeat(line, 31).ToArray() },
            "null-line" => input with { Items = [null] },
            "zero" => input with { Items = [line with { Quantity = 0 }] },
            "too-many-per-line" => input with { Items = [line with { Quantity = 21 }] },
            "too-many-total" => input with
            {
                Items = Enumerable.Repeat(line with { Quantity = 20 }, 6).ToArray(),
            },
            "remark" => input with { Items = [line with { Remark = new string('x', 201) }] },
            "price" => input with { Items = [line with { ExpectedUnitPriceCents = 0 }] },
            "missing-options" => input with { Items = [line with { OptionIds = null }] },
            "duplicate-option" => input with
            {
                Items = [line with { OptionIds = [s.Item.Id, s.Item.Id] }],
            },
            "empty-option" => input with { Items = [line with { OptionIds = [Guid.Empty] }] },
            "too-many-options" => input with
            {
                Items =
                [
                    line with
                    {
                        OptionIds = Enumerable.Range(0, 51).Select(_ => Guid.NewGuid()).ToArray(),
                    },
                ],
            },
            _ => input with { ClientRequestId = Guid.Empty },
        };
        await AssertErrorAsync(
            await SubmitAsync(guest, input),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
        await using var db = database.CreateContext();
        Assert.False(await db.Orders.AnyAsync(o => o.DiningSessionId == s.Guest.SessionId));
        Assert.Equal(1, (await db.DiningSessions.FindAsync(s.Guest.SessionId))!.BillVersion);
    }

    [Theory]
    [InlineData("price")]
    [InlineData("sold-out")]
    [InlineData("unreviewed")]
    [InlineData("missing")]
    [InlineData("foreign")]
    public async Task Create_ChangedMenu_ReportsConflictWithoutPartialOrder(string scenario)
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        using var guest = await JoinAsync(host, s);
        await using var db = database.CreateContext();
        var input = s.Input();
        if (scenario == "price")
            await db
                .MenuItems.Where(i => i.Id == s.Item.Id)
                .ExecuteUpdateAsync(u => u.SetProperty(i => i.PriceCents, 900));
        if (scenario == "sold-out")
            await db
                .MenuItems.Where(i => i.Id == s.Item.Id)
                .ExecuteUpdateAsync(u => u.SetProperty(i => i.IsAvailable, false));
        if (scenario == "unreviewed")
            await db
                .MenuItems.Where(i => i.Id == s.Item.Id)
                .ExecuteUpdateAsync(u => u.SetProperty(i => i.AllergenReviewed, false));
        if (scenario == "missing")
            await db.MenuItems.Where(i => i.Id == s.Item.Id).ExecuteDeleteAsync();
        if (scenario == "foreign")
        {
            var other = await SeedAsync(host);
            input = input with { Items = [input.Items![0], new(other.Item.Id, 1, 700, null, [])] };
        }
        var response = await SubmitAsync(guest, input);
        await AssertErrorAsync(response, HttpStatusCode.Conflict, "MENU_CHANGED");
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var change = body.RootElement.GetProperty("changes").EnumerateArray().First();
        Assert.True(change.TryGetProperty("menuItemId", out _));
        Assert.True(change.TryGetProperty("reason", out _));
        Assert.False(await db.Orders.AnyAsync(o => o.DiningSessionId == s.Guest.SessionId));
        Assert.Equal(1, (await db.DiningSessions.FindAsync(s.Guest.SessionId))!.BillVersion);
    }

    [Fact]
    public async Task Create_SalePrice_ChargesSalePricePlusFullOptionDeltas()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        await using var db = database.CreateContext();
        var (size, toppings) = await AddOptionsAsync(db, s);
        await db
            .MenuItems.Where(i => i.Id == s.Item.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(i => i.SalePriceCents, 500));
        using var guest = await JoinAsync(host, s);
        var optionIds = new[] { size.Options[1].Id, toppings.Options[0].Id };
        CreateOrderInput Input(long expected) =>
            new(
                s.Opened.Session.SessionId,
                Guid.NewGuid(),
                [new(s.Item.Id, 2, expected, null, optionIds)]
            );

        // The regular price is refused while the dish is on sale, with the sale price to show instead.
        var regular = await SubmitAsync(guest, Input(700 + 100 + 80));
        await AssertErrorAsync(regular, HttpStatusCode.Conflict, "MENU_CHANGED");
        using (var body = JsonDocument.Parse(await regular.Content.ReadAsStringAsync()))
        {
            var change = body.RootElement.GetProperty("changes")[0];
            Assert.Equal("PRICE_CHANGED", change.GetProperty("reason").GetString());
            Assert.Equal(680, change.GetProperty("currentUnitPriceCents").GetInt64());
        }

        var response = await SubmitAsync(guest, Input(500 + 100 + 80));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OrderResponse>())!;
        Assert.Equal((680L, 1360L), (order.Items.Single().UnitPriceCents, order.TotalAmountCents));

        // Ending the sale reprices new orders; the stored snapshot keeps what the guest paid.
        await db
            .MenuItems.Where(i => i.Id == s.Item.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(i => i.SalePriceCents, (long?)null));
        await AssertErrorAsync(
            await SubmitAsync(guest, Input(680)),
            HttpStatusCode.Conflict,
            "MENU_CHANGED"
        );
        Assert.Equal(
            680,
            await db
                .OrderItems.Where(i => i.OrderId == order.Id)
                .Select(i => i.UnitPriceCents)
                .SingleAsync()
        );
    }

    [Fact]
    public async Task Create_WithOptions_PricesSnapshotsAndKeepsThemAfterMenuEdits()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        await using var db = database.CreateContext();
        var (size, toppings) = await AddOptionsAsync(db, s);
        using var guest = await JoinAsync(host, s);
        var (large, pearls, foam) = (size.Options[1], toppings.Options[0], toppings.Options[1]);
        // Sent in any order; the snapshot follows the group order, then the order within each group.
        var input = new CreateOrderInput(
            s.Opened.Session.SessionId,
            Guid.NewGuid(),
            [new(s.Item.Id, 2, 1000, null, [foam.Id, large.Id, pearls.Id])]
        );
        var response = await SubmitAsync(guest, input);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var order = (await response.Content.ReadFromJsonAsync<OrderResponse>())!;
        var line = order.Items.Single();
        Assert.Equal(1000, line.UnitPriceCents);
        Assert.Equal(2000, order.TotalAmountCents);
        Assert.Equal(["SOY", "MILK"], line.AllergenCodes);
        Assert.Equal(
            [("杯型", "大杯", 100L), ("小料", "珍珠", 80L), ("小料", "奶盖", 120L)],
            line.Options.Select(x => (x.GroupNameZh, x.NameZh, x.PriceDeltaCents))
        );
        Assert.Equal(("Size", "Large"), (line.Options[0].GroupNameEn, line.Options[0].NameEn));

        using var staff = await LoginAsync(host, s.User);
        var kitchen = (await staff.GetFromJsonAsync<KitchenPage>("/api/staff/orders"))!;
        Assert.Equal(3, kitchen.Items.Single().Items.Single().Options.Length);
        var bill = (
            await staff.GetFromJsonAsync<BillPage>($"/api/staff/sessions/{s.Guest.SessionId}/bill")
        )!;
        Assert.Equal(2000, bill.Orders.Single().PayableAmountCents);
        Assert.Equal("奶盖", bill.Orders.Single().Items.Single().Options[2].NameZh);
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PostAsync(
                    staff,
                    $"/api/staff/orders/{order.Id}/items/{line.Id}/ready",
                    new { }
                )
            ).StatusCode
        );
        var pass = (await staff.GetFromJsonAsync<PassPage>("/api/staff/pass"))!;
        Assert.Equal("大杯", pass.Items.Single().Options[0].NameZh);

        // Later menu edits never reach the snapshot, and the original request still finds its order.
        await new MenuOptionService(db).DeleteGroupAsync(
            s.Guest.RestaurantId,
            toppings.Id,
            default
        );
        await db
            .MenuOptionGroups.Where(x => x.Id == size.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(x => x.NameZh, "规格"));
        var retry = await SubmitAsync(guest, input);
        Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        var replayed = (await retry.Content.ReadFromJsonAsync<OrderResponse>())!;
        Assert.Equal(order.Id, replayed.Id);
        Assert.Equal(
            ["杯型", "小料", "小料"],
            replayed.Items.Single().Options.Select(x => x.GroupNameZh)
        );
    }

    [Theory]
    [InlineData("required", "OPTIONS_CHANGED")]
    [InlineData("two-sizes", "OPTIONS_CHANGED")]
    [InlineData("above-max", "OPTIONS_CHANGED")]
    [InlineData("unlinked-group", "OPTIONS_CHANGED")]
    [InlineData("sold-out", "OPTIONS_CHANGED")]
    [InlineData("unknown", "OPTIONS_CHANGED")]
    [InlineData("delta", "PRICE_CHANGED")]
    public async Task Create_ChangedOptions_ReportsConflictWithoutPartialOrder(
        string scenario,
        string reason
    )
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        await using var db = database.CreateContext();
        var (size, toppings) = await AddOptionsAsync(db, s);
        using var guest = await JoinAsync(host, s);
        var (medium, large) = (size.Options[0].Id, size.Options[1].Id);
        var pearls = toppings.Options[0].Id;
        Guid[] chosen = [large, pearls];
        var expected = 880L;
        switch (scenario)
        {
            case "required":
                chosen = [pearls];
                expected = 780;
                break;
            case "two-sizes":
                chosen = [medium, large];
                break;
            case "above-max":
                chosen = [medium, .. toppings.Options.Select(x => x.Id)];
                break;
            case "unlinked-group":
                var other = await new MenuOptionService(db).SaveGroupAsync(
                    s.Guest.RestaurantId,
                    null,
                    new("辣度", null, null, 0, 1, [new(null, "微辣", null, null, 0, [])], [], true),
                    default
                );
                chosen = [large, other.Options[0].Id];
                break;
            case "sold-out":
                await new MenuOptionService(db).SetAvailabilityAsync(
                    s.Guest.RestaurantId,
                    pearls,
                    false,
                    default
                );
                break;
            case "unknown":
                chosen = [large, Guid.NewGuid()];
                break;
            default:
                await db
                    .MenuOptions.Where(x => x.Id == large)
                    .ExecuteUpdateAsync(u => u.SetProperty(x => x.PriceDeltaCents, 150));
                break;
        }
        var response = await SubmitAsync(
            guest,
            new(
                s.Opened.Session.SessionId,
                Guid.NewGuid(),
                [new(s.Item.Id, 1, expected, null, chosen)]
            )
        );
        await AssertErrorAsync(response, HttpStatusCode.Conflict, "MENU_CHANGED");
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var change = body.RootElement.GetProperty("changes").EnumerateArray().Single();
        Assert.Equal(reason, change.GetProperty("reason").GetString());
        Assert.Equal(s.Item.Id, change.GetProperty("menuItemId").GetGuid());
        if (reason == "PRICE_CHANGED")
            Assert.Equal(930, change.GetProperty("currentUnitPriceCents").GetInt64());
        Assert.False(await db.Orders.AnyAsync(o => o.DiningSessionId == s.Guest.SessionId));
        Assert.Equal(1, (await db.DiningSessions.FindAsync(s.Guest.SessionId))!.BillVersion);
    }

    [Fact]
    public async Task Amount_SafeIntegerBoundary_RejectsLineOrderAndAccumulatedBillOverflow()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        await using var db = database.CreateContext();
        await db
            .MenuItems.Where(i => i.Id == s.Item.Id)
            .ExecuteUpdateAsync(u => u.SetProperty(i => i.PriceCents, InputRules.MaxSafeCents));
        var input = s.Input(1) with
        {
            Items = [new(s.Item.Id, 2, InputRules.MaxSafeCents, null, [])],
        };
        var service = new OrderService(db, host.Clock);
        Assert.Equal(
            "VALIDATION_FAILED",
            (
                await Assert.ThrowsAsync<ApiException>(() =>
                    service.CreateAsync(s.Guest, input, default)
                )
            ).Code
        );
        input = input with
        {
            Items =
            [
                new(s.Item.Id, 1, InputRules.MaxSafeCents, null, []),
                new(s.Item.Id, 1, InputRules.MaxSafeCents, "other", []),
            ],
        };
        Assert.Equal(
            "VALIDATION_FAILED",
            (
                await Assert.ThrowsAsync<ApiException>(() =>
                    service.CreateAsync(s.Guest, input, default)
                )
            ).Code
        );
        await service.CreateAsync(s.Guest, input with { Items = [input.Items[0]] }, default);
        Assert.Equal(
            "BILL_LIMIT_REACHED",
            (
                await Assert.ThrowsAsync<ApiException>(() =>
                    service.CreateAsync(
                        s.Guest,
                        input with
                        {
                            ClientRequestId = Guid.NewGuid(),
                            Items = [input.Items[0]],
                        },
                        default
                    )
                )
            ).Code
        );
    }

    [Fact]
    public async Task List_TiedTimestampsAndCursor_ReturnsStablePagesAndNoRequestSecrets()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        using var guest = await JoinAsync(host, s);
        for (var i = 0; i < 3; i++)
            await SubmitAsync(guest, s.Input(1));
        var first = (await guest.GetFromJsonAsync<OrderPage>(ListPath(s) + "?limit=2"))!;
        Assert.Equal(2, first.Items.Length);
        var second = (
            await guest.GetFromJsonAsync<OrderPage>(
                ListPath(s) + "?limit=2&cursor=" + first.NextCursor
            )
        )!;
        Assert.Single(second.Items);
        Assert.Null(second.NextCursor);
        Assert.Equal(3, first.Items.Concat(second.Items).Select(o => o.Id).Distinct().Count());
        Assert.Equal(2100, second.TotalAmountCents);
        await AssertErrorAsync(
            await guest.GetAsync(ListPath(s) + "?cursor=bad"),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
        await AssertErrorAsync(
            await guest.GetAsync(ListPath(s) + "?limit=101"),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
        await AssertErrorAsync(
            await guest.GetAsync(LookupPath(s, Guid.NewGuid())),
            HttpStatusCode.NotFound,
            "ORDER_NOT_FOUND"
        );
    }

    [Fact]
    public async Task Endpoints_AuthenticationCsrfBindingsAndClosure_RejectUnauthorizedAccess()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        using var anonymous = host.Browser();
        using var staff = await LoginAsync(host, s.User);
        using var guest = await JoinAsync(host, s);
        await AssertErrorAsync(
            await anonymous.GetAsync(ListPath(s)),
            HttpStatusCode.Unauthorized,
            "GUEST_AUTH_REQUIRED"
        );
        await AssertErrorAsync(
            await SubmitAsync(staff, s.Input()),
            HttpStatusCode.Unauthorized,
            "GUEST_AUTH_REQUIRED"
        );
        await AssertErrorAsync(
            await guest.PostAsJsonAsync("/api/public/orders", s.Input()),
            HttpStatusCode.BadRequest,
            "CSRF_VALIDATION_FAILED"
        );
        await AssertErrorAsync(
            await SubmitAsync(guest, s.Input(), await CsrfAsync(staff)),
            HttpStatusCode.BadRequest,
            "CSRF_VALIDATION_FAILED"
        );
        var other = await SeedAsync(host);
        await AssertErrorAsync(
            await SubmitAsync(guest, other.Input()),
            HttpStatusCode.Forbidden,
            "GUEST_SESSION_MISMATCH"
        );
        await AssertErrorAsync(
            await guest.GetAsync(ListPath(other)),
            HttpStatusCode.Forbidden,
            "GUEST_SESSION_MISMATCH"
        );
        await AssertErrorAsync(
            await guest.GetAsync(LookupPath(other, Guid.NewGuid())),
            HttpStatusCode.Forbidden,
            "GUEST_SESSION_MISMATCH"
        );
        var input = s.Input();
        await SubmitAsync(guest, input);
        await using var db = database.CreateContext();
        await CloseForTest(db, s, host.Clock);
        await AssertErrorAsync(
            await SubmitAsync(guest, input),
            HttpStatusCode.Conflict,
            "SESSION_CLOSED"
        );
        await AssertErrorAsync(
            await guest.GetAsync(ListPath(s)),
            HttpStatusCode.Conflict,
            "SESSION_CLOSED"
        );
        await AssertErrorAsync(
            await guest.GetAsync(LookupPath(s, input.ClientRequestId!.Value)),
            HttpStatusCode.Conflict,
            "SESSION_CLOSED"
        );
        host.Clock.Advance(TimeSpan.FromHours(13));
        await AssertErrorAsync(
            await guest.GetAsync(ListPath(s)),
            HttpStatusCode.Unauthorized,
            "GUEST_AUTH_REQUIRED"
        );
    }

    [Theory]
    [InlineData(RestaurantUserRole.Owner)]
    [InlineData(RestaurantUserRole.Staff)]
    public async Task AcceptingOrders_StoreRoles_SetOnlyOwnFlagAndBlockNewOrders(
        RestaurantUserRole role
    )
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host, role);
        var other = await SeedAsync(host);
        using var staff = await LoginAsync(host, s.User);
        using var guest = await JoinAsync(host, s);
        using var request = new HttpRequestMessage(HttpMethod.Patch, "/api/staff/accepting-orders")
        {
            Content = JsonContent.Create(new { enabled = false }),
        };
        request.Headers.Add("X-CSRF-TOKEN", await CsrfAsync(staff));
        Assert.Equal(HttpStatusCode.OK, (await staff.SendAsync(request)).StatusCode);
        await using var db = database.CreateContext();
        Assert.False((await db.Restaurants.FindAsync(s.Guest.RestaurantId))!.OrderingEnabled);
        Assert.True((await db.Restaurants.FindAsync(other.Guest.RestaurantId))!.OrderingEnabled);
        Assert.Equal(
            RestaurantServiceStatus.Active,
            (await db.Restaurants.FindAsync(s.Guest.RestaurantId))!.ServiceStatus
        );
        await AssertErrorAsync(
            await SubmitAsync(guest, s.Input()),
            HttpStatusCode.Conflict,
            "ORDERING_PAUSED"
        );
        using var invalid = new HttpRequestMessage(HttpMethod.Patch, "/api/staff/accepting-orders")
        {
            Content = JsonContent.Create(
                new { enabled = true, restaurantId = other.Guest.RestaurantId }
            ),
        };
        invalid.Headers.Add("X-CSRF-TOKEN", await CsrfAsync(staff));
        await AssertErrorAsync(
            await staff.SendAsync(invalid),
            HttpStatusCode.BadRequest,
            "VALIDATION_FAILED"
        );
    }

    [Fact]
    public async Task Create_FailureAfterVersionUpdate_RollsBackOrderLinesAndVersion()
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        await using var db = Intercepted(new FailVersion());
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new OrderService(db, host.Clock).CreateAsync(s.Guest, s.Input(), default)
        );
        await using var check = database.CreateContext();
        Assert.False(await check.Orders.AnyAsync(o => o.DiningSessionId == s.Guest.SessionId));
        Assert.False(await check.OrderItems.AnyAsync(o => o.RestaurantId == s.Guest.RestaurantId));
        Assert.Equal(1, (await check.DiningSessions.FindAsync(s.Guest.SessionId))!.BillVersion);
    }

    [Theory]
    [InlineData("price", true)]
    [InlineData("price", false)]
    [InlineData("sold-out", true)]
    [InlineData("sold-out", false)]
    [InlineData("delete", true)]
    [InlineData("delete", false)]
    [InlineData("option", true)]
    [InlineData("option", false)]
    [InlineData("disabled", true)]
    [InlineData("disabled", false)]
    [InlineData("paused", true)]
    [InlineData("paused", false)]
    [InlineData("service", true)]
    [InlineData("service", false)]
    [InlineData("close", true)]
    [InlineData("close", false)]
    public async Task Create_CompetingMutation_RespectsBothLockOrders(string kind, bool orderFirst)
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        var table =
            kind == "close" ? "dining_sessions"
            : kind == "disabled" ? "restaurant_tables"
            : "restaurants";
        var firstGate = new LockGate(table, true);
        var secondGate = new LockGate(table, false);
        await using var first = Intercepted(firstGate);
        await using var second = Intercepted(secondGate);
        var createDb = orderFirst ? first : second;
        var mutationDb = orderFirst ? second : first;
        async Task Mutate()
        {
            if (kind == "close")
                await new BillingService(
                    mutationDb,
                    host.Clock,
                    new SettlementSignal()
                ).CloseEmptyAsync(
                    s.Guest.RestaurantId,
                    s.Guest.SessionId,
                    new(1, 0, true),
                    default
                );
            else if (kind == "option")
                // A new required group: an order that comes after it lacks the required choice.
                await new MenuOptionService(mutationDb).SaveGroupAsync(
                    s.Guest.RestaurantId,
                    null,
                    new(
                        "杯型",
                        null,
                        null,
                        1,
                        1,
                        [new(null, "中杯", null, null, 0, [])],
                        [s.Item.Id],
                        true
                    ),
                    default
                );
            else if (kind == "disabled")
                await new TableService(
                    mutationDb,
                    new CatalogDeletionService(mutationDb)
                ).SetEnabledAsync(s.Guest.RestaurantId, s.Table.Id, false, default);
            else if (kind == "service")
                await new RestaurantAdministration(
                    mutationDb,
                    new PasswordHasher<RestaurantUser>(),
                    NullLogger<RestaurantAdministration>.Instance,
                    new SubscriptionService(
                        mutationDb,
                        host.Clock,
                        NullLogger<SubscriptionService>.Instance
                    ),
                    Options.Create(new Online.GeoapifyOptions()),
                    host.Clock
                ).SetStatusAsync(s.Guest.RestaurantId, "SUSPENDED", Guid.NewGuid(), default);
            else
            {
                await using var tx = await mutationDb.Database.BeginTransactionAsync();
                await mutationDb
                    .Restaurants.FromSqlInterpolated(
                        $"SELECT * FROM restaurants WHERE id = {s.Guest.RestaurantId} FOR UPDATE"
                    )
                    .AsNoTracking()
                    .SingleAsync();
                if (kind == "price")
                    await mutationDb
                        .MenuItems.Where(i => i.Id == s.Item.Id)
                        .ExecuteUpdateAsync(u => u.SetProperty(i => i.PriceCents, 900));
                if (kind == "sold-out")
                    await mutationDb
                        .MenuItems.Where(i => i.Id == s.Item.Id)
                        .ExecuteUpdateAsync(u => u.SetProperty(i => i.IsAvailable, false));
                if (kind == "delete")
                {
                    await mutationDb
                        .OrderItems.Where(i => i.MenuItemId == s.Item.Id)
                        .ExecuteUpdateAsync(u => u.SetProperty(i => i.MenuItemId, (Guid?)null));
                    await mutationDb.MenuItems.Where(i => i.Id == s.Item.Id).ExecuteDeleteAsync();
                }
                if (kind == "paused")
                    await mutationDb
                        .Restaurants.Where(r => r.Id == s.Guest.RestaurantId)
                        .ExecuteUpdateAsync(u => u.SetProperty(r => r.OrderingEnabled, false));
                await tx.CommitAsync();
            }
        }
        Task<OrderCreation> Create() =>
            new OrderService(createDb, host.Clock).CreateAsync(s.Guest, s.Input(), default);
        Task<OrderCreation>? creation = orderFirst ? Create() : null;
        Task? mutation = orderFirst ? null : Mutate();
        try
        {
            await firstGate.Acquired.Task.WaitAsync(TimeSpan.FromSeconds(10));
            if (orderFirst)
                mutation = Mutate();
            else
                creation = Create();
            await secondGate.Attempted.Task.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.False(secondGate.Acquired.Task.IsCompleted);
        }
        finally
        {
            firstGate.Release.TrySetResult();
        }
        if (orderFirst)
        {
            Assert.True((await creation!).Created);
            if (kind == "close")
                Assert.Equal(
                    "BILL_CHANGED",
                    (await Assert.ThrowsAsync<ApiException>(() => mutation!)).Code
                );
            else
                await mutation!;
        }
        else
        {
            await mutation!;
            var exception = await Record.ExceptionAsync(() => creation!);
            Assert.True(exception is ApiException);
        }
        await using var check = database.CreateContext();
        Assert.Equal(
            orderFirst ? 1 : 0,
            await check.Orders.CountAsync(o => o.DiningSessionId == s.Guest.SessionId)
        );
        Assert.Equal(
            orderFirst ? 2 : 1,
            (await check.DiningSessions.FindAsync(s.Guest.SessionId))!.BillVersion
        );
        if (kind == "service")
        {
            var restaurant = (await check.Restaurants.FindAsync(s.Guest.RestaurantId))!;
            Assert.Equal(RestaurantServiceStatus.Suspended, restaurant.ServiceStatus);
            Assert.False(restaurant.OrderingEnabled);
        }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task List_CompetesWithClosure_HoldsSessionLockUntilReadCompletes(bool readFirst)
    {
        using var host = new AccountTestHost(database);
        var s = await SeedAsync(host);
        var firstGate = new LockGate("dining_sessions", true);
        var secondGate = new LockGate("dining_sessions", false);
        await using var readDb = Intercepted(readFirst ? firstGate : secondGate);
        await using var closeDb = Intercepted(readFirst ? secondGate : firstGate);
        Task<OrderPage> Read() =>
            new OrderService(readDb, host.Clock).ListAsync(
                s.Guest,
                s.Guest.SessionId,
                null,
                50,
                default
            );
        Task<BillSummaryResponse> Close() =>
            new BillingService(closeDb, host.Clock, new SettlementSignal()).CloseEmptyAsync(
                s.Guest.RestaurantId,
                s.Guest.SessionId,
                new(1, 0, true),
                default
            );
        Task<OrderPage>? reading = readFirst ? Read() : null;
        Task<BillSummaryResponse>? closing = readFirst ? null : Close();
        try
        {
            await firstGate.Acquired.Task.WaitAsync(TimeSpan.FromSeconds(10));
            if (readFirst)
                closing = Close();
            else
                reading = Read();
            await secondGate.Attempted.Task.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.False(secondGate.Acquired.Task.IsCompleted);
        }
        finally
        {
            firstGate.Release.TrySetResult();
        }
        Assert.Equal("CLOSED", (await closing!).Status);
        if (readFirst)
            Assert.Empty((await reading!).Items);
        else
            Assert.Equal(
                "SESSION_CLOSED",
                (await Assert.ThrowsAsync<ApiException>(() => reading!)).Code
            );
    }

    private async Task<Setup> SeedAsync(
        AccountTestHost host,
        RestaurantUserRole role = RestaurantUserRole.Staff
    )
    {
        await using var db = database.CreateContext();
        var restaurant = new Restaurant
        {
            Name = "Order test",
            DefaultLanguage = "it",
            ServiceStatus = RestaurantServiceStatus.Active,
            OrderingEnabled = true,
        };
        var user = new RestaurantUser
        {
            Restaurant = restaurant,
            Username = "order." + Guid.NewGuid().ToString("N"),
            PasswordHash = "",
            Role = role,
            MustChangePassword = false,
        };
        user.PasswordHash = new PasswordHasher<RestaurantUser>().HashPassword(user, Password);
        var table = new RestaurantTable
        {
            Restaurant = restaurant,
            TableLabel = "8",
            QrToken = Guid.NewGuid().ToString("N"),
        };
        var category = new MenuCategory { Restaurant = restaurant, NameZh = "主食" };
        var item = new MenuItem
        {
            Restaurant = restaurant,
            Category = category,
            NameZh = "炒饭",
            NameIt = "Riso",
            NameEn = "Rice",
            PriceCents = 700,
            AllergenReviewed = true,
            AllergenCodes = ["SOY"],
        };
        db.RestaurantUsers.Add(user);
        db.RestaurantTables.Add(table);
        db.MenuItems.Add(item);
        await db.SaveChangesAsync();
        var opened = await new DiningService(
            db,
            host.Services.GetRequiredService<JoinCodes>(),
            host.Clock
        ).OpenAsync(restaurant.Id, table.Id, default);
        return new(user, table, item, opened);
    }

    // A required size (+1 € for large) and up to two toppings, the second of which contains milk.
    private static async Task<(
        OptionGroupResponse Size,
        OptionGroupResponse Toppings
    )> AddOptionsAsync(ApplicationDbContext db, Setup s)
    {
        var service = new MenuOptionService(db);
        var size = await service.SaveGroupAsync(
            s.Guest.RestaurantId,
            null,
            new(
                "杯型",
                "Formato",
                "Size",
                1,
                1,
                [
                    new(null, "中杯", "Media", "Regular", 0, []),
                    new(null, "大杯", "Grande", "Large", 100, []),
                ],
                [s.Item.Id],
                true
            ),
            default
        );
        var toppings = await service.SaveGroupAsync(
            s.Guest.RestaurantId,
            null,
            new(
                "小料",
                "Topping",
                "Toppings",
                0,
                2,
                [
                    new(null, "珍珠", "Perle", "Pearls", 80, []),
                    new(null, "奶盖", "Schiuma", "Cheese foam", 120, ["MILK"]),
                    new(null, "布丁", "Budino", "Pudding", 100, ["EGGS", "MILK"]),
                ],
                [s.Item.Id],
                true
            ),
            default
        );
        return (size, toppings);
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

    private static async Task<HttpClient> JoinAsync(AccountTestHost host, Setup s)
    {
        var client = host.Browser();
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await PostAsync(
                    client,
                    $"/api/public/qr/{s.Table.QrToken}/join",
                    new JoinInput(s.Guest.SessionId, s.Opened.JoinCode),
                    await GuestCsrf(client)
                )
            ).StatusCode
        );
        return client;
    }

    private sealed record Csrf(string Token);

    private static async Task<string> GuestCsrf(HttpClient client) =>
        (await client.GetFromJsonAsync<Csrf>("/api/public/csrf"))!.Token;

    private static async Task<HttpResponseMessage> SubmitAsync(
        HttpClient client,
        CreateOrderInput input,
        string? csrf = null
    ) => await PostAsync(client, "/api/public/orders", input, csrf ?? await GuestCsrf(client));

    private static Task<int> CloseForTest(ApplicationDbContext db, Setup s, TimeProvider clock) =>
        db
            .DiningSessions.Where(x => x.Id == s.Guest.SessionId)
            .ExecuteUpdateAsync(u =>
                u.SetProperty(x => x.Status, DiningSessionStatus.Closed)
                    .SetProperty(x => x.JoinCodeCiphertext, (string?)null)
                    .SetProperty(x => x.ClosedAt, clock.GetUtcNow().UtcDateTime)
                    .SetProperty(x => x.CloseReason, SessionCloseReason.Paid)
                    .SetProperty(x => x.ClosedTotalCents, 1400L)
            );

    private ApplicationDbContext Intercepted(DbCommandInterceptor interceptor) =>
        new(
            new DbContextOptionsBuilder<ApplicationDbContext>()
                .UseNpgsql(database.ConnectionString)
                .AddInterceptors(interceptor)
                .Options
        );

    private sealed class FailVersion : DbCommandInterceptor
    {
        public override ValueTask<int> NonQueryExecutedAsync(
            DbCommand command,
            CommandExecutedEventData eventData,
            int result,
            CancellationToken ct = default
        )
        {
            if (command.CommandText.StartsWith("UPDATE dining_sessions", StringComparison.Ordinal))
                throw new InvalidOperationException("Injected order transaction failure.");
            return ValueTask.FromResult(result);
        }
    }

    private sealed class LockGate(string table, bool hold) : DbCommandInterceptor
    {
        public TaskCompletionSource Attempted { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Acquired { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        private bool Matches(DbCommand cmd) =>
            cmd.CommandText.Contains("FROM " + table, StringComparison.Ordinal)
            && cmd.CommandText.Contains("FOR ", StringComparison.Ordinal);

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand cmd,
            CommandEventData data,
            InterceptionResult<DbDataReader> result,
            CancellationToken ct = default
        )
        {
            if (Matches(cmd))
                Attempted.TrySetResult();
            return ValueTask.FromResult(result);
        }

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(
            DbCommand cmd,
            CommandExecutedEventData data,
            DbDataReader result,
            CancellationToken ct = default
        )
        {
            if (Matches(cmd))
            {
                Acquired.TrySetResult();
                if (hold)
                    await Release.Task.WaitAsync(TimeSpan.FromSeconds(10), ct);
            }
            return result;
        }
    }
}
