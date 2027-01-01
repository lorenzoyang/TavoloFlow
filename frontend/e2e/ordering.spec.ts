import { expect, test, type Page } from "@playwright/test";

const id = (n: number) => "aaaaaaaa-bbbb-4ccc-a111-" + String(n).padStart(12, "0");
const sessionId = id(3);
const time = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
const restaurant = {
  id: id(1),
  name: "Demo",
  defaultLanguage: "en",
  theme: "LACQUER",
  joinCodeRequired: true,
  dineInEnabled: true,
  orderingEnabled: true,
  serviceStatus: "ACTIVE",
  currencyCode: "EUR",
  publicPhone: null,
  deliveryEnabled: false,
  deliveryTiers: [],
  holiday: null,
};
const dish = {
  id: id(10),
  categoryId: id(9),
  nameEn: "Ramen",
  nameIt: "Pasta",
  nameZh: "拉面",
  descriptionEn: null,
  descriptionIt: null,
  descriptionZh: null,
  priceCents: 1350,
  salePriceCents: null,
  itemCode: null,
  optionGroupIds: [],
  allergenReviewed: true,
  allergenCodes: [],
  isAvailable: true,
  imageId: null,
};
const menu = {
  restaurantId: restaurant.id,
  defaultLanguage: "en",
  availableLanguages: ["en", "it", "zh"],
  allergens: [],
  optionGroups: [],
  categories: [{ id: id(9), nameEn: "Food" }],
  items: [dish, { ...dish, id: id(11), nameEn: "Gyoza" }],
};
const onlineMenu = {
  restaurant,
  menu,
  status: "OPEN",
  payment: { mode: "ONLINE_ONLY", testMode: true, prepayScheduledPickup: false },
  pickupCalendar: null,
  pickupTimes: null,
  turnstile: null,
};
const access = {
  restaurantId: restaurant.id,
  tableId: id(2),
  sessionId,
  status: "ACTIVE",
  serviceStatus: "ACTIVE",
  isTableEnabled: true,
  orderingEnabled: true,
};
const accessPath = "/public/sessions/" + sessionId + "/access";
const button = (page: Page, name: RegExp | string) =>
  page.getByRole("button", { name, exact: typeof name === "string" });
const add = (page: Page) => button(page, "Add to cart: Ramen");
const openCart = (page: Page) => button(page, /View cart/i).click();

type Reply = { json: unknown; status?: number };
type Handlers = Record<string, (url: URL) => Reply | Promise<Reply>>;
async function setup(page: Page, handlers: Handlers = {}) {
  const defaults: Record<string, unknown> = {
    "/auth/me": {
      restaurantId: id(1),
      userId: id(5),
      username: "owner",
      role: "OWNER",
      restaurantName: "Demo",
      restaurantTheme: "LACQUER",
      services: { online: true, dineIn: true },
      mustChangePassword: false,
    },
    "/staff/push/key": { publicKey: null },
    "/auth/csrf": { token: "test" },
    "/public/csrf": { token: "test" },
    "/staff/menu": menu,
    "/staff/online/pending": { items: [], now: time(0), delivery: null },
    "/staff/online/active": { items: [] },
    "/staff/online/not-accepted": { items: [], now: time(0) },
    "/public/qr/demo/bootstrap": {
      restaurant,
      menu,
      table: { id: id(2), tableLabel: "A1", isEnabled: true },
      activeSessionId: sessionId,
    },
    [accessPath]: access,
    ["/public/sessions/" + sessionId + "/orders"]: {
      items: [],
      nextCursor: null,
      totalAmountCents: 0,
    },
    "/public/r/demo/bootstrap": onlineMenu,
    "/public/r/demo/ordering-context": { pending: null, awaitingPayment: null },
  };
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://127.0.0.1:4173") return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const key = url.pathname.slice(4);
    const handler = handlers[key] ?? handlers[key.replace(/\/by-client-id\/.+$/, "/by-client-id")];
    if (handler) return route.fulfill(await handler(url));
    if (!(key in defaults)) throw new Error("Missing test response for " + key);
    return route.fulfill({ json: defaults[key] });
  });
}

test("the open dish drops a sold-out extra before adding it to the cart", async ({ page }) => {
  await page.clock.install();
  const egg = {
    id: id(71),
    groupId: id(70),
    nameEn: "Egg",
    isAvailable: true,
    priceDeltaCents: 100,
    allergenCodes: ["EGGS"],
  };
  const extras = { id: egg.groupId, nameEn: "Extras", minSelect: 0, maxSelect: 1, options: [egg] };
  await setup(page, {
    "/public/r/demo/bootstrap": () => ({
      json: {
        ...onlineMenu,
        menu: {
          ...menu,
          items: [{ ...dish, optionGroupIds: [extras.id] }],
          optionGroups: [extras],
        },
      },
    }),
  });
  await page.goto("/r/demo");
  await add(page).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("checkbox").click();
  await expect(sheet.getByRole("button", { name: /^Add.*14\.50/ })).toBeEnabled();
  egg.isAvailable = false;
  await page.clock.fastForward(31_000);
  await expect(sheet.getByText(/Some choices were removed/)).toBeVisible();
  await expect(sheet.getByRole("checkbox")).not.toBeChecked();
  await sheet.getByRole("button", { name: /^Add.*13\.50/ }).click();
  await expect(button(page, /View cart.*13\.50/)).toBeVisible();
});

test("quick add explains the line limit in the dish sheet", async ({ page }) => {
  await setup(page);
  await page.goto("/q/demo");
  for (let i = 0; i < 20; i++) await add(page).click();
  await expect(add(page)).toHaveText("20");
  await add(page).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/1–20 per line/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Add/ })).toBeDisabled();
});

test("typing a note that matches another line temporarily keeps focus on its own dish", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/r/demo");
  await add(page).click();
  await openCart(page);
  const notes = page.locator("#cart input");
  await button(page, /Add note.*Ramen/).click();
  await notes.first().fill("no onions");
  await button(page, "Close").click();
  await add(page).click();
  await button(page, "Add to cart: Gyoza").click();
  await openCart(page);
  await button(page, /Add note.*Gyoza/).click();
  await notes.last().fill("spicy");
  await button(page, /Add note.*Ramen/).click();
  await notes.nth(1).pressSequentially("no onions please");
  await expect(notes.nth(1)).toHaveValue("no onions please");
  await expect(notes.nth(2)).toHaveValue("spicy");
  await page.reload();
  await expect(notes.nth(1)).toHaveValue("no onions please");
});

test("dismissing QR review unlocks the draft and the next review rereads prices", async ({
  page,
}) => {
  let price = 1350;
  await setup(page, {
    "/public/qr/demo/bootstrap": () => ({
      json: {
        restaurant,
        menu: { ...menu, items: [{ ...dish, priceCents: price }] },
        table: { id: id(2), tableLabel: "A1", isEnabled: true },
        activeSessionId: sessionId,
      },
    }),
  });
  await page.goto("/q/demo");
  await add(page).click();
  await openCart(page);
  await button(page, /Add note.*Ramen/).click();
  await page.locator("#cart input").fill("less salt");
  for (const close of ["back", "close", "swipe"]) {
    await button(page, "Review order").click();
    await expect(button(page, "Confirm and place order")).toBeVisible();
    await expect(page.locator("#cart")).toContainText((price / 100).toFixed(2));
    if (close === "back") await page.goBack();
    else if (close === "close") await button(page, "Close").click();
    else {
      const box = await page.getByRole("dialog").boundingBox();
      const start = box!.y + 10;
      await page.mouse.move(160, start);
      await page.mouse.down();
      await page.mouse.move(160, start + box!.height * 0.8, { steps: 10 });
      await page.mouse.up();
    }
    await expect(add(page)).toBeEnabled();
    price += 100;
    await openCart(page);
    await expect(page.locator("#cart input")).toHaveValue("less salt");
  }
});

test("a poll during join cannot swallow the successful result", async ({ page }) => {
  const join = gate();
  let joined = false,
    reads = 0,
    joining = false;
  await setup(page, {
    [accessPath]: () => {
      reads++;
      return joined ? { json: access } : { status: 401, json: { code: "GUEST_AUTH_REQUIRED" } };
    },
    "/public/qr/demo/join": async () => {
      joining = true;
      await join.promise;
      joined = true;
      return { json: access };
    },
  });
  await page.clock.install();
  await page.goto("/q/demo");
  const code = page.locator("#guest-join-code");
  await expect(code).toBeVisible();
  await page.clock.fastForward(27000);
  await code.fill("123456");
  await code.press("Enter");
  await expect.poll(() => joining).toBe(true);
  const before = reads;
  await page.clock.fastForward(4000);
  await expect.poll(() => reads).toBeGreaterThan(before);
  join.resolve();
  await expect(code).toBeHidden();
  await expect.poll(() => reads).toBeGreaterThan(before + 1);
});

test("Enter keeps the phone field above the delivery and discount totals", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await setup(page, {
    "/public/r/demo/bootstrap": () => ({
      json: {
        ...onlineMenu,
        restaurant: {
          ...restaurant,
          deliveryEnabled: true,
          deliveryAutoQuote: true,
          publicPhone: "+39000000000",
          deliveryTiers: [
            { maxMeters: 3000, feeCents: 300, minOrderCents: null, freeDeliveryMinCents: null },
          ],
        },
      },
    }),
    "/public/r/demo/delivery-quote": () => ({
      json: {
        result: "QUOTED",
        town: "Milano",
        distanceMeters: 1000,
        feeCents: 300,
        quote: "quote",
      },
    }),
    "/public/r/demo/coupons/FOOD": () => ({ json: { code: "FOOD", percentOff: 10 } }),
  });
  await page.goto("/r/demo");
  await add(page).click();
  await openCart(page);
  await button(page, "Checkout").click();
  await page.getByRole("radio", { name: "Delivery" }).click();
  await page.locator("#online-address").fill("Via Roma 11 Milano");
  await button(page, "Calculate delivery fee").click();
  await expect(button(page, /^Pay €/)).toBeEnabled();
  await button(page, "Have a coupon code?").click();
  await page.locator("#online-coupon").fill("FOOD");
  await page.locator("#online-coupon").press("Enter");
  await expect(page.getByRole("contentinfo").getByText("Coupon FOOD (−10%)")).toBeVisible();
  await button(page, /^Pay €/).click();
  const name = page.locator("#online-name");
  await expect(name).toBeFocused();
  await name.fill("Mario");
  await name.press("Enter");
  const phone = page.locator("#online-phone");
  await expect(phone).toBeFocused();
  await expect
    .poll(async () => {
      const box = await phone.boundingBox();
      const footer = await page.locator("footer:visible").boundingBox();
      return box && footer && box.y >= 0 && box.y + box.height <= footer.y;
    })
    .toBe(true);
});

test("a failed payment check from another tab is visible without a cart", async ({ page }) => {
  const receipt = {
    statusToken: "a".repeat(43),
    number: 12,
    expiresAt: time(5),
    paymentStatus: "AWAITING",
    paymentVerifying: false,
  };
  let checks = 0;
  await setup(page, {
    "/public/r/demo/ordering-context": () => ({
      json: { pending: null, awaitingPayment: receipt },
    }),
    ["/public/online-orders/" + receipt.statusToken + "/payment-check"]: () =>
      ++checks === 1
        ? { status: 503, json: { code: "ONLINE_PAYMENT_UNAVAILABLE" } }
        : { json: { paymentUrl: null } },
    ["/public/online-orders/" + receipt.statusToken]: () => ({
      json: { ...receipt, restaurant, phase: "AWAITING_PAYMENT", payment: { authorized: false } },
    }),
  });
  await page.goto("/r/demo");
  const pay = button(page, "Continue paying");
  await pay.click();
  const error = page.getByRole("alert").filter({ hasText: /The payment page won’t open/ });
  await expect(error).toBeVisible();
  await pay.click();
  await expect(error).toHaveCount(0);
  await expect(pay).toBeEnabled();
  expect(checks).toBe(2);
});

test("payment authorization recovered while still at checkout opens status once", async ({
  page,
}) => {
  let authorized = false,
    posts = 0;
  const order = { statusToken: "test", number: 12, expiresAt: time(9) };
  await setup(page, {
    "/public/r/demo/requests": () => {
      posts++;
      return { status: 503, json: { code: "ONLINE_PAYMENT_UNAVAILABLE" } };
    },
    "/public/r/demo/requests/by-client-id": () => ({
      json: { ...order, paymentStatus: authorized ? "AUTHORIZED" : "AWAITING" },
    }),
    "/public/online-orders/test/payment-check": () => {
      authorized = true;
      return { json: { paymentUrl: null } };
    },
    "/public/online-orders/test": () => ({
      json: {
        ...order,
        restaurant,
        phase: "WAITING",
        customerName: "Mario",
        fulfillment: "PICKUP",
        submittedAt: time(0),
        items: [],
        totalAmountCents: 1350,
        payment: { authorized: true, amountCents: 1350 },
      },
    }),
  });
  await page.goto("/r/demo");
  await add(page).click();
  await openCart(page);
  await button(page, "Checkout").click();
  await page.locator("#online-name").fill("Mario");
  await page.locator("#online-phone").fill("+390123456789");
  await button(page, /^Pay €/).click();
  await page.locator("#root").getByRole("button", { name: "Check the result" }).click();
  await page
    .locator("#root")
    .getByRole("button", { name: /Continue paying/ })
    .click();
  await expect(page).toHaveURL(/\/o\/test$/);
  await expect(page.getByText("No. 12")).toBeVisible();
  expect(posts).toBe(1);
});

test("payment verification survives reload and waits for a confirmed unpaid result", async ({
  page,
}) => {
  await page.clock.install();
  let posts = 0;
  let phase: "payable" | "checking" | "lapsed" = "payable";
  const receipt = {
    statusToken: "a".repeat(43),
    number: 12,
    expiresAt: time(0.1),
    paymentStatus: "AWAITING",
  };
  await setup(page, {
    "/public/r/demo/requests": () => {
      posts++;
      return { status: 201, json: receipt };
    },
    "/public/r/demo/ordering-context": () => ({
      json: {
        pending: null,
        awaitingPayment:
          !posts || phase === "lapsed"
            ? null
            : { ...receipt, paymentVerifying: phase === "checking" },
      },
    }),
    "/public/r/demo/requests/by-client-id": () => ({
      json: phase === "lapsed" ? { ...receipt, paymentStatus: "LAPSED" } : receipt,
    }),
    ["/public/online-orders/" + receipt.statusToken]: () => ({
      json: {
        restaurant,
        phase: phase === "lapsed" ? "EXPIRED" : "AWAITING_PAYMENT",
        paymentVerifying: phase === "checking",
        payment: { authorized: false },
      },
    }),
  });
  await page.goto("/r/demo");
  await add(page).click();
  await openCart(page);
  await button(page, "Checkout").click();
  await page.locator("#online-name").fill("Mario");
  await page.locator("#online-phone").fill("+390123456789");
  await button(page, /^Pay €/).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Change order" })).toBeVisible();
  await page.reload();
  await expect(main.getByRole("button", { name: "Change order" })).toBeVisible();
  // The ten-second browser context sees verification before the cart's 30-second lookup.
  phase = "checking";
  await page.clock.fastForward(11_000);
  const warning = main.getByText(/We’re checking your payment/);
  await expect(warning).toBeVisible();
  await expect(button(page, /Continue paying|Change order|Send again/)).toHaveCount(0);
  phase = "lapsed";
  const contextCleared = page.waitForResponse("**/api/public/r/demo/ordering-context");
  await page.clock.fastForward(11_000);
  await contextCleared;
  // Losing the link in the context cannot make the old payment actionable again.
  await expect(warning).toBeVisible();
  const refreshed = page.waitForResponse("**/api/public/r/demo/ordering-context");
  await page.clock.fastForward(10_000);
  await refreshed;
  await expect(warning).toHaveCount(0);
  await openCart(page);
  await expect(page.getByText(/The payment page expired/).filter({ visible: true })).toBeVisible();
  await expect(button(page, "Checkout")).toBeEnabled();
  expect(posts).toBe(1);
});

for (const [language, warning, confirmed] of [
  ["en", "Please don’t place the order again", "Waiting for the restaurant"],
  ["zh", "请勿重复下单", "等待餐厅确认"],
  ["it", "Non inviare di nuovo l’ordine", "In attesa di conferma"],
]) {
  test(`another tab checks the original payment without paying again (${language})`, async ({
    page,
  }) => {
    await page.clock.install();
    const receipt = {
      statusToken: "b".repeat(43),
      number: 12,
      expiresAt: time(-1),
      paymentStatus: "AWAITING",
      paymentVerifying: true,
    };
    let authorized = false,
      checks = 0;
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, value),
      [`tavoloflow:menu-language:${restaurant.id}`, language],
    );
    await setup(page, {
      "/public/r/demo/ordering-context": () => ({
        json: { pending: null, awaitingPayment: receipt },
      }),
      ["/public/online-orders/" + receipt.statusToken + "/payment-check"]: () => {
        checks++;
        return { json: { paymentUrl: null } };
      },
      ["/public/online-orders/" + receipt.statusToken]: () => ({
        json: {
          restaurant,
          number: 12,
          phase: authorized ? "WAITING" : "AWAITING_PAYMENT",
          paymentVerifying: !authorized,
          payment: { authorized, amountCents: 1350 },
          submittedAt: time(-36),
          expiresAt: time(8),
          fulfillment: "PICKUP",
          items: [],
          totalAmountCents: 1350,
        },
      }),
    });
    await page.goto("/r/demo");
    await expect(page.getByText(warning)).toBeVisible();
    await page.locator('a[href^="/o/"]').click();
    await expect(page.getByText(warning)).toBeVisible();
    await expect(page).toHaveURL(/\/o\//);
    await expect(button(page, /€/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
    authorized = true;
    await page.clock.fastForward(11_000);
    await expect(page.getByText(confirmed)).toBeVisible();
    expect(checks).toBe(0);
  });
}

test("a changed menu default never renames the fields of an open editor", async ({ page }) => {
  let language = "en";
  await setup(page, {
    "/staff/menu": () => ({
      json: {
        ...menu,
        defaultLanguage: language,
        categories: [{ id: id(9), nameEn: language === "en" ? "Food" : "Updated category" }],
      },
    }),
  });
  await page.goto("/staff/menu");
  await button(page, /^Edit: Ramen/).click();
  await page.locator("#nameEn").fill("Noodles");
  await page.locator("#descriptionEn").fill("Broth");
  language = "it";
  await page.context().setOffline(true);
  const response = page.waitForResponse("**/api/staff/menu");
  await page.context().setOffline(false);
  await response;
  await expect(page.locator("#categoryId")).toContainText("Updated category");
  await expect(page.locator("#nameIt")).toHaveValue("Pasta");
  await expect(page.locator("#nameEn")).toHaveValue("Noodles");
  await expect(page.locator("#descriptionEn")).toHaveValue("Broth");
});

function passDish(index: number, channel: "DINE_IN" | "PICKUP" | "DELIVERY") {
  const online = channel !== "DINE_IN";
  return {
    ...dish,
    id: id(100 + index),
    orderId: id(online ? 40 : 41),
    quantity: 1,
    remark: null,
    options: [],
    orderStatus: "PROCESSED",
    defaultLanguage: "en",
    sessionId: online ? id(4) : sessionId,
    channel,
    tableLabel: online ? null : "A1",
    online: online ? { number: 11, customerName: "Mario", estimatedAt: time(10) } : null,
    readyAt: time(-1),
    servedAt: null,
  };
}

test("pass waits for every page, hands over one bag and serves dine-in separately", async ({
  page,
}) => {
  const next = gate();
  let attempts = 0;
  const served: string[] = [];
  const items = Array.from({ length: 101 }, (_, index) =>
    passDish(index, index === 0 || index === 100 ? "DELIVERY" : "DINE_IN"),
  );
  const tableDish = items[1];
  const handoverPath = "/staff/sessions/" + id(4) + "/handover";
  const servedPath = "/staff/orders/" + tableDish.orderId + "/items/" + tableDish.id + "/served";
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST") writes.push(new URL(req.url()).pathname);
  });
  const handlers: Handlers = {
    "/staff/pass": async (url) => {
      const second = url.searchParams.has("cursor");
      if (second && ++attempts === 1) {
        await next.promise;
        return { status: 503, json: { code: "UNAVAILABLE" } };
      }
      const waiting = items.filter((i) => !served.includes(i.id));
      return {
        json: {
          items: second ? waiting.slice(100) : waiting.slice(0, 100),
          nextCursor: !second && waiting.length > 100 ? "more" : null,
          totalCount: waiting.length,
          latestReadyAt: items[0].readyAt,
        },
      };
    },
    [handoverPath]: () => {
      served.push(items[0].id, items[100].id);
      return { json: { sessionId: id(4), servedCount: 2 } };
    },
    [servedPath]: () => {
      served.push(tableDish.id);
      return { json: { ...tableDish, servedAt: time(0) } };
    },
  };
  await setup(page, handlers);
  await page.goto("/staff/pass");
  const handOver = button(page, /Handed to rider/);
  await expect.poll(() => attempts).toBe(1);
  await expect(button(page, /served/i).first()).toBeEnabled();
  await expect(handOver).toBeDisabled();
  next.resolve();
  await expect(page.getByText(/Incomplete list/)).toBeVisible();
  await expect(button(page, /served/i).first()).toBeEnabled();
  await expect(handOver).toBeDisabled();
  await button(page, "Load more dishes").click();
  await handOver.click();
  await expect(handOver).toHaveCount(0);
  await expect(page.getByText(/handed to the rider/)).toBeVisible();
  expect(writes).toEqual(["/api" + handoverPath]);
  await button(page, /served/i)
    .first()
    .click();
  await expect.poll(() => served).toContain(tableDish.id);
  expect(writes).toEqual(["/api" + handoverPath, "/api" + servedPath]);
});

test("a lost handover response re-reads the pass without replaying the write", async ({ page }) => {
  const bag = [passDish(0, "PICKUP"), passDish(1, "PICKUP")];
  const reread = gate();
  let writes = 0;
  await setup(page, {
    "/staff/pass": async () => {
      if (writes) await reread.promise;
      const items = writes ? [] : bag;
      return {
        json: {
          items,
          nextCursor: null,
          totalCount: items.length,
          latestReadyAt: items[0]?.readyAt ?? null,
        },
      };
    },
  });
  await page.route("**/api/staff/sessions/" + id(4) + "/handover", (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({});
    writes++;
    return route.abort("failed");
  });
  await page.goto("/staff/pass");
  const handOver = button(page, /Handed to customer/);
  await handOver.click();
  await expect(page.getByText(/result not confirmed/)).toBeVisible();
  await expect(handOver).toBeDisabled();
  reread.resolve();
  await expect(page.getByText("No dishes to serve.")).toBeVisible();
  expect(writes).toBe(1);
});

test("reconnect discards the old pending read and the floor locks immediately offline", async ({
  page,
}) => {
  const old = gate(),
    fresh = gate();
  let reads = 0;
  await setup(page, {
    "/staff/floor": () => ({ json: { ...restaurant, tables: [] } }),
    "/staff/online/pending": async () => {
      const first = ++reads === 1;
      await (first ? old : fresh).promise;
      return { json: { items: [], now: time(0), delivery: null } };
    },
  });
  await page.goto("/staff/floor");
  const toggle = page.getByRole("switch").first();
  await expect(toggle).toBeEnabled();
  await expect.poll(() => reads).toBe(1);
  await page.context().setOffline(true);
  await expect(toggle).toBeDisabled();
  await page.context().setOffline(false);
  await expect.poll(() => reads).toBeGreaterThan(1);
  old.resolve();
  fresh.resolve();
  await expect(toggle).toBeEnabled();
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("failed route chunks offer a localized reload without leaving the route", async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => localStorage.setItem("tavoloflow:staff-language", "it"));
  const chunk = /\/assets\/staff\.menu-[^/]+\.js$/;
  await page.route(chunk, (route) => route.abort());
  await page.goto("/staff/menu");
  await expect(button(page, "Ricarica la pagina")).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/menu$/);
  await page.unroute(chunk);
  await button(page, "Ricarica la pagina").click();
  await expect(page.getByRole("heading", { name: "Gestione menu" })).toBeVisible();
});
