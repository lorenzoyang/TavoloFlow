import { expect, test, type Page } from "@playwright/test";

const id = (n: number) => "aaaaaaaa-bbbb-4ccc-a111-" + String(n).padStart(12, "0");
const sessionId = id(4);
const token = "z".repeat(43);

async function setup(
  page: Page,
  { mixed = false, paid = false, closed = false, afterHours = false } = {},
) {
  const now = Date.now();
  const time = (min: number) => new Date(now + min * 60000).toISOString();
  const item = {
    id: id(6),
    itemCode: "R1",
    nameEn: "Tonkotsu ramen",
    nameIt: "Ramen tonkotsu",
    nameZh: "豚骨拉面",
    quantity: 1,
    unitPriceCents: 1200,
    options: [],
    remark: null,
  };
  const pickup = time(closed ? -5 : 60);
  const request = {
    id: id(3),
    number: 7,
    fulfillment: "PICKUP",
    customerName: "Elena Rossi",
    customerPhone: "+390000000000",
    deliveryAddress: null,
    deliveryNotes: null,
    submittedAt: time(-2),
    expiresAt: time(8),
    defaultLanguage: "it",
    items: [item],
    itemsTotalCents: 1200,
    coupon: null,
    deliveryFeeCents: null,
    deliveryDistanceMeters: null,
    requestedPickupAt: pickup,
    availablePreparationMinutes: mixed ? [10, 20, 30, 45] : null,
    paid,
    heldCents: paid ? 1200 : null,
  };
  const active = {
    sessionId,
    number: 7,
    channel: "PICKUP",
    customerName: request.customerName,
    customerPhone: request.customerPhone,
    acceptedAt: time(0),
    estimatedAt: pickup,
    requestedPickupAt: pickup,
    kitchenStartsAt: null,
    awaitingPreparation: false,
    deliveryAddress: null,
    deliveryNotes: null,
    itemCount: 1,
    newItemCount: 1,
    readyItemCount: 0,
    deliveryFeeCents: null,
    paidCents: request.heldCents,
    coupon: null,
    totalAmountCents: 1200,
  };
  const writes: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname.slice(4);
    if (path === "/staff/online/requests/" + request.id + "/accept") {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: active });
    }
    const items = [
      {
        ...item,
        status: closed ? "READY" : "NEW",
        readyAt: closed ? time(0) : null,
        cancelledAt: null,
      },
    ];
    const summary = {
      sessionId,
      channel: active.channel,
      tableId: null,
      tableLabel: null,
      online: {
        ...active,
        payment: paid
          ? { paidCents: 1200, refundCents: closed ? 0 : null, refundedAt: null }
          : null,
      },
      status: closed ? "CLOSED" : "ACTIVE",
      openedAt: time(-1),
      closedAt: closed ? time(0) : null,
      closeReason: closed ? "AUTO_CLOSED" : null,
      deliveryFeeCents: null,
      billVersion: 1,
      orderCount: 1,
      itemCount: 1,
      newItemCount: closed ? 0 : 1,
      cancelledItemCount: 0,
      totalAmountCents: 1200,
    };
    const detail = {
      summary,
      orders: [
        {
          id: id(5),
          sessionId,
          defaultLanguage: "it",
          createdAt: time(-1),
          status: closed ? "PROCESSED" : "NEW",
          processedAt: summary.closedAt,
          totalAmountCents: 1200,
          payableAmountCents: 1200,
          items,
        },
      ],
      nextCursor: null,
    };
    const date = time(0).slice(0, 10);
    const replies: Record<string, unknown> = {
      "/auth/me": {
        restaurantId: id(1),
        userId: id(2),
        username: "staff",
        role: "STAFF",
        restaurantName: "Demo Ramen",
        restaurantTheme: "LACQUER",
        services: { online: true, dineIn: mixed },
        mustChangePassword: false,
      },
      "/staff/push/key": { publicKey: null },
      "/auth/csrf": { token: "test" },
      "/staff/online/pending": {
        items: writes.length || closed ? [] : [request],
        now: time(0),
        delivery: null,
      },
      "/staff/online/active": { items: writes.length && !closed ? [active] : [] },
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
        totalAmountCents: 1200,
        payment: null,
      },
    };
    return path in replies
      ? route.fulfill({ json: replies[path] })
      : route.fulfill({ status: 404, json: {} });
  });
  return {
    writes,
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
