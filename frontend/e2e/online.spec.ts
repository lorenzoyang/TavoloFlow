import { expect, test, type Page } from "@playwright/test";

const id = (n: number) => "aaaaaaaa-bbbb-4ccc-a111-" + String(n).padStart(12, "0");
const sessionId = id(4);
const token = "z".repeat(43);

async function setup(
  page: Page,
  {
    mixed = false,
    paid = false,
    closed = false,
    afterHours = false,
    accepted = false,
    owner = false,
    delivery = false,
    lineCount = 1,
  } = {},
) {
  const now = Date.now();
  const time = (min: number) => new Date(now + min * 60000).toISOString();
  const item = {
    menuItemId: null,
    allergenCodes: [],
    nameEn: "Tonkotsu ramen",
    nameIt: "Ramen tonkotsu",
    nameZh: "豚骨拉面",
    quantity: 1,
    unitPriceCents: 1200,
  };
  const dishes = Array.from({ length: lineCount }, (_, i) => ({
    ...item,
    id: id(6 + i),
    itemCode: "R" + (i + 1),
    options:
      i === 1
        ? [
            {
              nameEn: "Spicy",
              nameIt: "Piccante",
              nameZh: "辣",
              groupNameEn: "Broth",
              groupNameIt: "Brodo",
              groupNameZh: "汤底",
              priceDeltaCents: 0,
            },
          ]
        : [],
    remark: i === 1 ? "No onion" : null,
  }));
  const fee = delivery ? 300 : null;
  const subtotal = item.unitPriceCents * lineCount;
  const pickup = time(closed ? -5 : 60);
  const request = {
    id: id(3),
    number: 7,
    fulfillment: delivery ? "DELIVERY" : "PICKUP",
    customerName: "Elena Rossi",
    customerPhone: "+390000000000",
    deliveryAddress: delivery ? "Via Roma 1, Milano" : null,
    deliveryNotes: null,
    submittedAt: time(-2),
    expiresAt: time(8),
    defaultLanguage: "it",
    items: dishes,
    itemsTotalCents: subtotal,
    coupon: null,
    deliveryFeeCents: fee,
    deliveryDistanceMeters: null,
    requestedPickupAt: delivery ? null : pickup,
    availablePreparationMinutes: mixed ? [10, 20, 30, 45] : null,
    paid,
    heldCents: paid ? subtotal + (fee ?? 0) : null,
  };
  const writes: unknown[] = [];
  const cancelled = new Set<string>();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(4);
    const cancel =
      route.request().method() === "POST" &&
      path.match(/^\/staff\/orders\/[^/]+\/items\/([^/]+)\/cancel$/);
    if (cancel) {
      writes.push(path);
      cancelled.add(cancel[1]);
    }
    const payable = subtotal - cancelled.size * item.unitPriceCents;
    const active = {
      sessionId,
      number: 7,
      channel: request.fulfillment,
      customerName: request.customerName,
      customerPhone: request.customerPhone,
      acceptedAt: time(0),
      estimatedAt: pickup,
      requestedPickupAt: request.requestedPickupAt,
      kitchenStartsAt: null,
      awaitingPreparation: false,
      deliveryAddress: request.deliveryAddress,
      deliveryNotes: null,
      itemCount: lineCount,
      newItemCount: lineCount - cancelled.size,
      readyItemCount: 0,
      deliveryFeeCents: fee,
      paidCents: request.heldCents,
      coupon: null,
      totalAmountCents: payable ? payable + (fee ?? 0) : 0,
    };
    if (path === "/staff/online/requests/" + request.id + "/accept") {
      accepted = true;
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: active });
    }
    const items = dishes.map((dish) => ({
      ...dish,
      status: cancelled.has(dish.id) ? "CANCELLED" : closed ? "READY" : "NEW",
      readyAt: closed ? time(0) : null,
      cancelledAt: cancelled.has(dish.id) ? time(0) : null,
    }));
    const summary = {
      sessionId,
      channel: active.channel,
      tableId: null,
      tableLabel: null,
      online: {
        ...active,
        payment: paid
          ? { paidCents: active.paidCents, refundCents: closed ? 0 : null, refundedAt: null }
          : null,
      },
      status: closed ? "CLOSED" : "ACTIVE",
      openedAt: time(-1),
      closedAt: closed ? time(0) : null,
      closeReason: closed ? "AUTO_CLOSED" : null,
      deliveryFeeCents: fee,
      billVersion: 1 + cancelled.size,
      orderCount: 1,
      itemCount: lineCount,
      newItemCount: closed ? 0 : active.newItemCount,
      cancelledItemCount: cancelled.size,
      totalAmountCents: active.totalAmountCents,
    };
    const detail = {
      summary,
      orders: [
        {
          id: id(5),
          sessionId,
          channel: active.channel,
          tableLabel: null,
          online: active,
          defaultLanguage: "it",
          createdAt: time(-1),
          status: closed ? "PROCESSED" : "NEW",
          processedAt: summary.closedAt,
          totalAmountCents: subtotal,
          payableAmountCents: payable,
          items,
        },
      ],
      nextCursor: null,
    };
    if (cancel) return route.fulfill({ json: detail.orders[0] });
    const date = time(0).slice(0, 10);
    const replies: Record<string, unknown> = {
      "/auth/me": {
        restaurantId: id(1),
        userId: id(2),
        username: "staff",
        role: owner ? "OWNER" : "STAFF",
        restaurantName: "Demo Ramen",
        restaurantTheme: "LACQUER",
        services: { online: true, dineIn: mixed },
        mustChangePassword: false,
      },
      "/staff/push/key": { publicKey: null },
      "/auth/csrf": { token: "test" },
      "/staff/online/pending": {
        items: accepted || closed ? [] : [request],
        now: time(0),
        delivery: null,
      },
      "/staff/online/active": { items: accepted && !closed ? [active] : [] },
      "/staff/online/not-accepted": { items: [], now: time(0) },
      "/staff/online/settings": {
        status: afterHours ? "SCHEDULED_ONLY" : "OPEN",
        publicPhone: "+390000000000",
        hours: [],
        pausedUntil: null,
        nextOpensAt: afterHours ? time(30) : null,
      },
      ["/staff/sessions/" + sessionId]: summary,
      ["/staff/sessions/" + sessionId + "/bill"]: detail,
      "/staff/orders": {
        items: [],
        nextCursor: null,
        totalCount: 0,
        pendingCount: 0,
        latestQueuedAt: null,
      },
      "/staff/pass": { items: [], nextCursor: null, totalCount: 0, latestReadyAt: null },
      "/staff/history": {
        items: closed ? [summary] : [],
        totalCount: closed ? 1 : 0,
        fromDate: date,
        toDate: date,
        timeZone: "Europe/Rome",
        nextCursor: null,
      },
      ["/staff/history/" + sessionId]: detail,
      ["/public/online-orders/" + token]: {
        ...request,
        restaurant: {
          id: id(1),
          slug: "demo",
          name: "Demo Ramen",
          defaultLanguage: "en",
          currencyCode: "EUR",
          theme: "LACQUER",
          dineInEnabled: false,
          publicPhone: "+390000000000",
        },
        items,
        phase: "ACCEPTED",
        sessionStatus: summary.status,
        closeReason: summary.closeReason,
        estimatedAt: pickup,
        awaitingPreparation: false,
        pickupTimeReached: true,
        totalAmountCents: active.totalAmountCents,
        payment: null,
      },
    };
    return path in replies
      ? route.fulfill({ json: replies[path] })
      : route.fulfill({ status: 404, json: {} });
  });
  return {
    writes,
    cancelled,
    request,
    close() {
      closed = true;
    },
  };
}

for (const [language, accept, history, automatic] of [
  ["en", "Accept", "History", "Auto-closed"],
  ["zh", "接单", "历史", "自动完成"],
  ["it", "Accetta", "Storico", "Chiusura automatica"],
]) {
  test(
    "scheduled pickup goes straight to acceptance and shared staff history in " + language,
    async ({ page }) => {
      const shop = await setup(page);
      await page.addInitScript(
        (lang) => localStorage.setItem("tavoloflow:staff-language", lang),
        language,
      );
      await page.goto("/staff/online");
      await page.getByText("Elena Rossi").click();
      await page.getByRole("button", { name: accept, exact: true }).click();
      await expect(page).toHaveURL(new RegExp("sessionId=" + sessionId));
      expect(shop.writes).toEqual([{ deliveryFeeCents: null, deliveryTierMaxMeters: null }]);
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: history, exact: true }).click();
      await expect(page).toHaveURL(/tab=history/);
      shop.close();
      await expect(page.getByText(automatic, { exact: true })).toBeVisible({ timeout: 15000 });
      await page.getByRole("button", { name: /Elena Rossi/ }).click();
      await expect(
        page
          .getByRole("dialog")
          .getByText(/ramen|拉面/i)
          .first(),
      ).toBeVisible();
      await expect(page.getByRole("dialog").getByRole("checkbox")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
      await page.goto("/staff/history");
      await expect(page.getByText(automatic, { exact: true })).toBeVisible();
    },
  );
}

const acceptedOrder = "/staff/online?sessionId=" + sessionId;

for (const [language, actions, cancelDish, choose, close] of [
  ["zh", "订单操作", "取消菜品", "请选择要取消的菜品", "关闭"],
  ["it", "Azioni ordine", "Annulla piatto", "Scegli il piatto da annullare", "Chiudi"],
  ["en", "Order actions", "Cancel dish", "Choose the dish to cancel", "Close"],
]) {
  test(
    "long orders reveal all actions on expansion and scroll choices separately in " + language,
    async ({ page }) => {
      const shop = await setup(page, { accepted: true, lineCount: 20 });
      shop.request.items[1].remark = "5nigiri,8uramaki,6hosomaki".repeat(6);
      const longName = "Ramen".repeat(16);
      Object.assign(shop.request.items[0], {
        nameZh: longName,
        nameIt: longName,
        nameEn: longName,
      });
      await mockScreen(page);
      await page.addInitScript(
        (lang) => localStorage.setItem("tavoloflow:staff-language", lang),
        language,
      );
      const trigger = page.getByRole("button", { name: actions });
      const group = page.getByRole("group", { name: actions });
      const dialog = page.getByRole("alertdialog");
      for (const width of [360, 820, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(acceptedOrder);
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await expect(group).toBeHidden();
        await page.evaluate(() => document.fonts.ready);
        await trigger.scrollIntoViewIfNeeded();
        const pageTop = await page.evaluate(() => window.scrollY);
        await trigger.tap();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        // Check before clicking a dish action, since Playwright scrolls click targets into view.
        await expect(group).toBeInViewport({ ratio: 1 });
        await expect(trigger).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => window.scrollY)).toBe(pageTop);
        const heading = await trigger.boundingBox();
        expect(heading!.height).toBeGreaterThanOrEqual(44);
        expect((await group.boundingBox())!.y).toBeGreaterThan(heading!.y);
        await group.getByRole("button", { name: cancelDish }).click();
        await expect(dialog).toHaveAccessibleName(choose + " · #7");
        await expect(page.locator('[data-slot="alert-dialog-overlay"]')).toBeVisible();
        const first = dialog.getByRole("button", { name: /R1 / });
        const last = dialog.getByRole("button", { name: /R20 / });
        await expect(first).toBeInViewport();
        await last.scrollIntoViewIfNeeded();
        await expect(first).not.toBeInViewport();
        await expect(dialog.getByRole("heading")).toBeInViewport();
        const dismiss = dialog.getByRole("button", { name: close });
        await expect(dismiss).toBeInViewport();
        for (const area of [page.locator('[data-slot="detail-scroll"]'), dialog, first]) {
          expect(await area.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await dismiss.click();
        await expect(dialog).toBeHidden();
        await trigger.click();
        await expect(group).toBeHidden();
      }
      expect(shop.writes).toEqual([]);
    },
  );
}

test("reduced motion reveals actions immediately and refreshing leaves the reader in place", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  const shop = await setup(page, { accepted: true, owner: true, lineCount: 12 });
  shop.request.requestedPickupAt = null;
  await page.goto(acceptedOrder);
  const pane = page.locator('[data-slot="detail-scroll"]');
  const trigger = page.getByRole("button", { name: "Order actions" });
  const group = page.getByRole("group", { name: "Order actions" });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.press("Enter");
  await expect(trigger).toBeFocused();
  const bottom = await pane.evaluate((el) => el.getBoundingClientRect().bottom);
  expect(await group.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
    bottom,
  );

  // Read the dishes again while the actions stay open. A colleague cancels one.
  await pane.evaluate((el) => (el.scrollTop = 0));
  shop.cancelled.add(id(7));
  await page.clock.fastForward(31000);
  await expect(pane.getByText("€ 132.00", { exact: true })).toBeVisible();
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
});

test("an owner's immediate pickup keeps no-show separate from dish cancellation", async ({
  page,
}) => {
  const shop = await setup(page, { accepted: true, owner: true, lineCount: 2 });
  shop.request.requestedPickupAt = null;
  await page.goto(acceptedOrder);
  const trigger = page.getByRole("button", { name: "Order actions" });
  await expect(trigger).toBeInViewport({ ratio: 1 });
  const before = await trigger.boundingBox();
  await trigger.tap();
  const group = page.getByRole("group", { name: "Order actions" });
  await expect(group.getByRole("button")).toHaveText(["Cancel dish", "Customer didn’t come"]);
  await expect(group).toBeInViewport({ ratio: 1 });
  // This short order has room for both buttons without moving the trigger.
  expect(Math.abs((await trigger.boundingBox())!.y - before!.y)).toBeLessThanOrEqual(1);
  await group.getByRole("button", { name: "Customer didn’t come" }).tap();
  await expect(page.locator('[data-slot="alert-dialog-overlay"]')).toBeVisible();
  await expect(page.getByRole("alertdialog").getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: /Elena Rossi/ }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(shop.writes).toEqual([]);
});

test("staff choose a line, go back and confirm only the selected cancellation", async ({
  page,
}) => {
  const shop = await setup(page, { accepted: true, paid: true, lineCount: 2 });
  await page.goto(acceptedOrder);
  const trigger = page.getByRole("button", { name: "Order actions" });
  const group = page.getByRole("group", { name: "Order actions" });
  await trigger.press("Enter");
  await expect(group.getByRole("button")).toHaveText(["Cancel dish", "Cancel reservation"]);
  await group.getByRole("button", { name: "Cancel dish" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: /R1 / }).click();
  await expect(dialog).toContainText("Bill total · € 24.00 → € 12.00");
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: /R2 .*Broth: Spicy.*No onion/ }).click();
  await expect(dialog).toContainText("R2 Tonkotsu ramen");
  await expect(dialog).toContainText("Closing refunds the customer € 12.00");
  expect(shop.writes).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel dish" }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  expect(shop.writes).toEqual(["/staff/orders/" + id(5) + "/items/" + id(7) + "/cancel"]);

  await trigger.click();
  await group.getByRole("button", { name: "Cancel dish" }).click();
  await expect(dialog).toContainText("Cancelling the last dish immediately voids this order.");
  await expect(dialog).toContainText("Closing refunds the customer € 24.00");
  await dialog.getByRole("button", { name: "Close" }).click();
  expect(shop.writes).toHaveLength(1);
});

test("delivery dialogs dim the order in both the sheet and the detail column", async ({ page }) => {
  const shop = await setup(page, { accepted: true, owner: true, delivery: true });
  const group = page.getByRole("group", { name: "Order actions" });
  const overlay = page.locator('[data-slot="alert-dialog-overlay"]');
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto(acceptedOrder);
    await page.getByRole("button", { name: "Order actions" }).tap();
    for (const name of ["Edit delivery fee", "Not delivered"]) {
      await group.getByRole("button", { name }).tap();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await expect(overlay).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(overlay).toBeHidden();
      await expect(group).toBeVisible();
    }
  }
  expect(shop.writes).toEqual([]);
});

test("delivery actions follow payment rules and a bill change invalidates confirmation", async ({
  page,
}) => {
  await page.clock.install();
  const shop = await setup(page, { accepted: true, owner: true, delivery: true, lineCount: 2 });
  await page.goto(acceptedOrder);
  await page.getByRole("button", { name: "Order actions" }).click();
  const group = page.getByRole("group", { name: "Order actions" });
  await expect(group.getByRole("button")).toHaveText([
    "Cancel dish",
    "Edit delivery fee",
    "Not delivered",
  ]);
  await group.getByRole("button", { name: "Cancel dish" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: /R1 / }).click();
  await expect(dialog).toContainText("Bill total · € 27.00 → € 15.00");
  shop.cancelled.add(id(7));
  await page.clock.fastForward(31000);
  await expect(dialog.getByRole("alert")).toContainText("The bill has changed");
  await expect(dialog.getByRole("button", { name: "Cancel dish" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Close" }).click();
  expect(shop.writes).toEqual([]);
});

test("a prepaid delivery skips the chooser for a single dish and cannot edit the fee", async ({
  page,
}) => {
  await setup(page, { accepted: true, owner: true, delivery: true, paid: true });
  await page.goto(acceptedOrder);
  await page.getByRole("button", { name: "Order actions" }).click();
  const group = page.getByRole("group", { name: "Order actions" });
  await expect(group.getByRole("button")).toHaveText(["Cancel dish", "Not delivered"]);
  await group.getByRole("button", { name: "Cancel dish" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Bill total · € 15.00 → € 0.00");
  await expect(dialog).toContainText("Closing refunds the customer € 15.00");
  await expect(dialog.getByRole("button", { name: "Close" })).toBeVisible();
});

test("a scheduled card charge still needs confirmation", async ({ page }) => {
  const shop = await setup(page, { paid: true });
  await page.goto("/staff/online");
  await page.getByText("Elena Rossi").click();
  const accept = page.getByRole("button", { name: "Accept and charge" });
  await accept.click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  expect(shop.writes).toHaveLength(0);
  await page.getByRole("alertdialog").getByRole("button", { name: "Accept and charge" }).click();
  await expect.poll(() => shop.writes.length).toBe(1);
});

test("mixed restaurants still choose a preparation time", async ({ page }) => {
  await setup(page, { mixed: true });
  await page.goto("/staff/online");
  await expect(page.getByRole("button", { name: /start preparing .* before pickup/ })).toHaveCount(
    4,
  );
});

test("automatic closure never claims collection or preparation on the status page", async ({
  page,
}) => {
  await setup(page, { closed: true });
  await page.goto("/o/" + token);
  await expect(page.getByText("Order accepted", { exact: true })).toBeVisible();
  await expect(page.getByText(/Collected|Ready to collect|Preparing your order/)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Order progress" })).toHaveCount(0);
});

async function mockScreen(page: Page, { refusals = 0, delayFirst = false } = {}) {
  await page.addInitScript(
    ({ refusals, delayFirst }) => {
      class Lock extends EventTarget {
        released = false;
        release() {
          this.released = true;
          this.dispatchEvent(new Event("release"));
        }
      }
      const screen = {
        requests: 0,
        locks: [] as Lock[],
        async request() {
          if (++this.requests <= refusals) throw new DOMException("Denied", "NotAllowedError");
          const lock = new Lock();
          this.locks.push(lock);
          if (delayFirst && this.requests === 1)
            await new Promise((resolve) =>
              document.addEventListener("grantDelayed", resolve, { once: true }),
            );
          return lock;
        },
      };
      Object.defineProperty(navigator, "wakeLock", { value: screen });
      document.addEventListener("releaseLock", () => screen.locks.at(-1)?.release());
    },
    { refusals, delayFirst },
  );
}

const screenRequests = (page: Page) =>
  page.evaluate(() => Reflect.get(navigator.wakeLock, "requests"));

async function visibility(page: Page, state: "visible" | "hidden") {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("screen stays on by default and remembers an explicit choice across queues", async ({
  page,
}) => {
  await setup(page, { mixed: true, closed: true });
  await mockScreen(page);
  await page.goto("/staff/online");
  const button = page.getByRole("button", { name: "Screen on", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await button.click();
  await page.reload();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.goto("/staff/kitchen");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await visibility(page, "hidden");
  await visibility(page, "visible");
  await page.locator("h1").tap();
  expect(await screenRequests(page)).toBe(0);
  await button.tap();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  for (const view of ["pass", "online"]) {
    await page.goto("/staff/" + view);
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
});

test("a fresh launch can use the first ordinary tap to keep the screen on", async ({ page }) => {
  await setup(page, { closed: true });
  await mockScreen(page, { refusals: 1 });
  await page.goto("/staff/online");
  const button = page.getByRole("button", { name: "Screen on", exact: true });
  const hint = page.getByText(/Tap anywhere to try keeping/);
  await expect(hint).toBeVisible();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.locator("h1").tap();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(hint).toHaveCount(0);
  await page.reload();
  await expect(hint).toBeVisible();
  const tab = page.getByRole("tab", { name: "History" });
  await tab.tap();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await screenRequests(page)).toBe(2);
});

test("screen recovery is bounded and restarts on foreground or page restore", async ({ page }) => {
  await setup(page, { closed: true });
  await mockScreen(page);
  await page.goto("/staff/online");
  const button = page.getByRole("button", { name: "Screen on", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => document.dispatchEvent(new Event("releaseLock")));
  await expect.poll(() => screenRequests(page)).toBe(2);
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => document.dispatchEvent(new Event("releaseLock")));
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await screenRequests(page)).toBe(2);
  await visibility(page, "hidden");
  await visibility(page, "visible");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
  );
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await screenRequests(page)).toBe(4);
});

test("a late screen lock from before suspension is released without replacing the new one", async ({
  page,
}) => {
  await setup(page, { closed: true });
  await mockScreen(page, { delayFirst: true });
  await page.goto("/staff/online");
  const released = () =>
    page.evaluate(() =>
      Reflect.get(navigator.wakeLock, "locks").map((lock: WakeLockSentinel) => lock.released),
    );
  await expect.poll(() => screenRequests(page)).toBe(1);
  await visibility(page, "hidden");
  await visibility(page, "visible");
  const button = page.getByRole("button", { name: "Screen on", exact: true });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => document.dispatchEvent(new Event("grantDelayed")));
  await expect.poll(released).toEqual([true, false]);
  await button.tap();
  await expect.poll(released).toEqual([true, true]);
});

test("a repeated refusal allows manual retry or opting out and does not retry on every tap", async ({
  page,
}) => {
  await setup(page, { closed: true });
  await mockScreen(page, { refusals: 2 });
  await page.goto("/staff/online");
  const button = page.getByRole("button", { name: "Screen on", exact: true });
  const warning = page.getByText(/Couldn’t keep the screen on/);
  await expect(page.getByText(/Tap anywhere to try keeping/)).toBeVisible();
  await button.tap();
  await expect(warning).toBeVisible();
  await page.locator("h1").tap();
  expect(await screenRequests(page)).toBe(2);
  await button.tap();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(/Tap anywhere to try keeping/)).toBeVisible();
  await page.locator("h1").tap();
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Allow screen to sleep" }).tap();
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await screenRequests(page)).toBe(0);
});

test("unsupported devices still show orders and explain unavailable audio", async ({ page }) => {
  await setup(page, { closed: true });
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, "wakeLock");
    Reflect.deleteProperty(window, "AudioContext");
  });
  await page.goto("/staff/online");
  await expect(page.getByText("This browser can’t play the ringing")).toBeVisible();
  await expect(page.getByRole("button", { name: "Screen on" })).toHaveCount(0);
});

for (const language of ["zh", "it", "en"]) {
  test("order tabs keep their position and screen lock in " + language, async ({ page }) => {
    await setup(page, { afterHours: true });
    await mockScreen(page);
    await page.addInitScript(
      (lang) => localStorage.setItem("tavoloflow:staff-language", lang),
      language,
    );
    await page.goto("/staff/online");
    const header = page.locator("main header").first();
    const button = header.locator("button[aria-pressed]");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('a[href="/staff/online-settings"]')).toBeVisible();
    await page.getByText("Elena Rossi").click();
    await page.keyboard.press("Escape");
    const tabs = page.getByRole("tab");
    for (const width of [360, 820, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => document.fonts.ready);
      // The label and padding transition at the phone breakpoint.
      await button.evaluate((element) =>
        Promise.all(element.getAnimations().map((a) => a.finished)),
      );
      const positions = () =>
        header
          .locator("h1, [role=tablist], button[data-slot=button]")
          .evaluateAll((elements) =>
            elements.map((el) => Math.round(el.getBoundingClientRect().left)),
          );
      const start = await positions();
      expect(start).toHaveLength(4);
      for (const i of [1, 2, 0]) {
        await tabs.nth(i).click();
        await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
        await expect(button).toHaveAttribute("aria-pressed", "true");
        expect(await positions()).toEqual(start);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
      }
    }
    expect(await screenRequests(page)).toBe(1);
  });
}

for (const paid of [false, true]) {
  test(`history keeps ringing until the next read clears a ${paid ? "held" : "regular"} order`, async ({
    page,
  }) => {
    const shop = await setup(page, { paid });
    await page.clock.install();
    await page.addInitScript(() => {
      // Count the tones scheduled on the browser's real Web Audio context.
      let tones = 0;
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (at) {
        document.documentElement.dataset.tones = String(++tones);
        start.call(this, at);
      };
    });
    await page.goto("/staff/online");
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByText("1 to accept")).toBeVisible();
    const tones = () => page.evaluate(() => Number(document.documentElement.dataset.tones ?? 0));
    const initial = await tones();
    await page.clock.fastForward(3100);
    expect(await tones()).toBe(initial + (paid ? 8 : 4));
    shop.close();
    await page.clock.fastForward(10000);
    await expect(page.getByText("1 to accept")).toHaveCount(0);
    const stopped = await tones();
    await page.clock.fastForward(3100);
    expect(await tones()).toBe(stopped);
  });
}

test("tapping Screen on can also unlock sound before an order arrives", async ({ page }) => {
  await setup(page, { closed: true });
  await mockScreen(page, { refusals: 1 });
  await page.addInitScript(() => {
    let touched = false;
    window.addEventListener(
      "pointerdown",
      () => {
        touched = true;
      },
      true,
    );
    class BlockedAudio {
      state = "suspended";
      onstatechange?: () => void;
      async resume() {
        if (touched) {
          this.state = "running";
          this.onstatechange?.();
        }
      }
      close() {}
    }
    Object.defineProperty(window, "AudioContext", { value: BlockedAudio });
  });
  await page.goto("/staff/online");
  const hint = page.getByText("Tap the page to turn on the ringing");
  await expect(hint).toBeVisible();
  await expect(page.getByText(/Tap anywhere to try keeping/)).toBeVisible();
  const button = page.getByRole("button", { name: "Screen on" });
  await button.tap();
  await expect(hint).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-pressed", "true");
});
