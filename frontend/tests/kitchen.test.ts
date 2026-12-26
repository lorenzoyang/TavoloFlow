import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitchenOrder } from "../src/features/kitchen/api.ts";
import { formatKitchenOrderTime, formatKitchenWait } from "../src/features/kitchen/messages.ts";
import type { OrderLine } from "../src/features/orders/api.ts";
import {
  canCancel,
  categoryFilter,
  dishGroups,
  hiddenCategoriesKey,
  readHiddenCategories,
  readKitchenView,
  screenArrivals,
  pendingKitchenKey,
  readPending,
  recoveryOutcome,
  waitLevel,
  type PendingKitchenAction,
} from "../src/features/kitchen/state.ts";
import { calendarDate } from "../src/lib/format.ts";
import { syncIsFresh, syncIsStalled, watermarkAdvanced } from "../src/lib/live-view.ts";

const action: PendingKitchenAction = {
  orderId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  kind: "cancel",
  itemId: "00000000-0000-4000-8000-000000000003",
};

test("unknown operations survive reload with only scoped identifiers and never carry replay bodies", () => {
  const stored = JSON.stringify([
    { ...action, reason: "private reason", items: ["private order"], cookie: "secret" },
    action,
  ]);
  assert.deepEqual(readPending(stored), [action]);
  assert.notEqual(pendingKitchenKey("a", "staff"), pendingKitchenKey("b", "staff"));
  assert.notEqual(pendingKitchenKey("a", "staff"), pendingKitchenKey("a", "owner"));
  for (const raw of [
    null,
    "{",
    "{}",
    "[null]",
    JSON.stringify([{ ...action, orderId: "../another" }]),
    JSON.stringify([{ ...action, itemId: "invalid" }]),
  ])
    assert.deepEqual(readPending(raw), []);
});

test("GET recovery distinguishes achieved target, changed state and a fresh human confirmation", () => {
  assert.equal(recoveryOutcome(action, "CANCELLED"), "reached");
  assert.equal(recoveryOutcome(action, "READY"), "changed");
  assert.equal(recoveryOutcome(action, "NEW"), "confirm-again");
  assert.equal(recoveryOutcome({ ...action, kind: "ready" }, "CANCELLED"), "changed");
  assert.equal(recoveryOutcome({ ...action, kind: "ready" }, "READY"), "reached");
  assert.equal(canCancel("READY"), false);
  assert.equal(canCancel("NEW"), true);
  assert.equal(canCancel("CANCELLED"), false);
});

test("arrival detection works beyond the displayed page and does not alarm on processing or reconnect", () => {
  const first = watermarkAdvanced(null, "2026-10-29T12:00:00Z", 1000);
  assert.equal(first.advanced, false); // First load establishes a silent baseline.
  // Completion, cancellation and closure never move the newest order's creation time.
  assert.equal(watermarkAdvanced(first.baseline, "2026-10-29T12:00:00Z", 11_000).advanced, false);
  const incoming = watermarkAdvanced(first.baseline, "2026-10-29T12:00:08Z", 11_000);
  assert.equal(incoming.advanced, true); // One chime for the batch, even when none are on the oldest page.
  // Page append / repeated render.
  assert.equal(
    watermarkAdvanced(incoming.baseline, "2026-10-29T12:00:08Z", 11_000).advanced,
    false,
  );
  // Stale connection, foreground resume, reconnect or identity change establish a baseline.
  assert.equal(
    watermarkAdvanced(incoming.baseline, "2026-10-29T12:01:00Z", 41_000).advanced,
    false,
  );
  assert.equal(watermarkAdvanced(null, "2026-10-29T12:01:00Z", 42_000).advanced, false);
});

test("writes and ringing require a fresh successful poll since resume", () => {
  assert.equal(syncIsFresh(1000, 30_999, 1000, true, false), true);
  assert.equal(syncIsFresh(1000, 31_000, 1000, true, false), false);
  assert.equal(syncIsFresh(1000, 2000, 1001, true, false), false);
  assert.equal(syncIsFresh(1000, 2000, 1000, false, false), false);
  assert.equal(syncIsFresh(1000, 2000, 1000, true, true), false);
  assert.equal(syncIsFresh(0, 2000, 0, true, false), false);
  assert.equal(syncIsFresh(2000, 2000, 2000, true, false), true);
});

test("a first poll after loading, resuming or switching tabs is not reported until the grace ends", () => {
  assert.equal(syncIsStalled(false, 1500, 1000, true, false), false); // Still syncing: no warning flash.
  assert.equal(syncIsStalled(false, 900, 1000, true, false), false); // The 1-second clock lags the switch.
  assert.equal(syncIsStalled(false, 4000, 1000, true, false), true); // Syncing too long, or aged out.
  assert.equal(syncIsStalled(false, 1500, 1000, false, false), true); // Offline or hidden: at once.
  assert.equal(syncIsStalled(false, 1500, 1000, true, true), true); // Failed poll: at once.
  assert.equal(syncIsStalled(true, 99_000, 1000, true, false), false);
});

test("waiting orders turn amber at 10 minutes and red at 20", () => {
  assert.equal(waitLevel(0), "normal");
  assert.equal(waitLevel(9), "normal");
  assert.equal(waitLevel(10), "late");
  assert.equal(waitLevel(19), "late");
  assert.equal(waitLevel(20), "overdue");
});

test("kitchen waits switch units at one hour and one day in each language", () => {
  for (const [minutes, zh, it, en] of [
    [0, "0 分钟", "0 min", "0 min"],
    [59, "59 分钟", "59 min", "59 min"],
    [60, "1 小时", "1 h", "1 h"],
    [61, "1 小时 1 分", "1 h 1 min", "1 h 1 min"],
    [1439, "23 小时 59 分", "23 h 59 min", "23 h 59 min"],
    [1440, "1 天", "1 g", "1 d"],
    [1499, "1 天", "1 g", "1 d"],
    [3748, "2 天 14 小时", "2 gg 14 h", "2 d 14 h"],
  ] as const) {
    assert.equal(formatKitchenWait(minutes, "zh"), zh);
    assert.equal(formatKitchenWait(minutes, "it"), it);
    assert.equal(formatKitchenWait(minutes, "en"), en);
  }
});

test("kitchen order times include the date across midnight in Rome", () => {
  const at = "2026-12-24T19:13:00Z";
  const beforeMidnight = calendarDate("2026-12-24T22:59:00Z");
  const midnight = calendarDate("2026-12-24T23:00:00Z");
  assert.equal(formatKitchenOrderTime(at, beforeMidnight, "zh"), "20:13 下单");
  assert.equal(formatKitchenOrderTime(at, beforeMidnight, "it"), "Ordine delle 20:13");
  assert.equal(formatKitchenOrderTime(at, beforeMidnight, "en"), "Ordered at 20:13");
  assert.equal(formatKitchenOrderTime(at, midnight, "zh"), "2026年12月24日 20:13 下单");
  assert.equal(formatKitchenOrderTime(at, midnight, "it"), "Ordine del 24 dic 2026, 20:13");
  assert.equal(formatKitchenOrderTime(at, midnight, "en"), "Ordered 24 Dec 2026, 20:13");
});

test("legacy whole-order markers are retained only for GET review, never treated as item writes", () => {
  const { itemId: _item, ...legacy } = action;
  const pending = readPending(
    JSON.stringify([{ ...legacy, expectedStatus: "READY", reason: "old" }]),
  );
  assert.deepEqual(pending, [{ ...legacy, itemId: null }]);
  assert.equal(recoveryOutcome(pending[0], undefined), "legacy-reviewed");
  assert.deepEqual(readPending(JSON.stringify(pending)), pending);
  assert.equal(recoveryOutcome(action, undefined), "missing");
});

const rice = "00000000-0000-4000-8000-0000000000a1";
const dumplings = "00000000-0000-4000-8000-0000000000a2";
const dish = (
  id: string,
  menuItemId: string | null,
  name: string,
  patch: Partial<OrderLine> = {},
) =>
  ({
    id,
    menuItemId,
    itemCode: null,
    nameZh: name,
    nameIt: null,
    nameEn: null,
    allergenCodes: [],
    unitPriceCents: 800,
    quantity: 1,
    remark: null,
    status: "NEW",
    readyAt: null,
    cancelledAt: null,
    ...patch,
  }) satisfies OrderLine;
const ticket = (id: string, table: string, createdAt: string, items: OrderLine[]) =>
  ({
    id,
    sessionId: action.sessionId,
    channel: "DINE_IN",
    tableLabel: table,
    online: null,
    status: "NEW",
    createdAt,
    processedAt: null,
    defaultLanguage: "zh",
    totalAmountCents: 0,
    payableAmountCents: 0,
    items,
  }) satisfies KitchenOrder;

test("dish groups gather one dish across orders, the longest wait first", () => {
  const t1 = ticket("00000000-0000-4000-8000-000000000011", "1", "2026-10-28T12:00:00Z", [
    dish("00000000-0000-4000-8000-000000000101", rice, "炒饭"),
  ]);
  const t3 = ticket("00000000-0000-4000-8000-000000000013", "3", "2026-10-28T12:01:00Z", [
    dish("00000000-0000-4000-8000-000000000301", dumplings, "饺子", { quantity: 2 }),
    dish("00000000-0000-4000-8000-000000000302", rice, "炒饭", { remark: "不要葱" }),
    dish("00000000-0000-4000-8000-000000000303", rice, "炒饭", {
      status: "READY",
      readyAt: "2026-10-28T12:05:00Z",
    }),
  ]);
  const t4 = ticket("00000000-0000-4000-8000-000000000014", "4", "2026-10-28T12:02:00Z", [
    dish("00000000-0000-4000-8000-000000000401", rice, "炒饭", { quantity: 2 }),
    dish("00000000-0000-4000-8000-000000000402", dumplings, "饺子", {
      status: "CANCELLED",
      cancelledAt: "2026-10-28T12:03:00Z",
    }),
  ]);
  // Loaded pages arrive in any order; the grouping does not depend on it.
  const groups = dishGroups([t4, t1, t3]);
  assert.deepEqual(
    groups.map((g) => [g.key, g.quantity, g.lines.map((l) => l.order.tableLabel)]),
    [
      [rice, 4, ["1", "3", "4"]],
      [dumplings, 2, ["3"]],
    ],
  );
  // A remark stays on its own line inside the group; terminal lines never appear.
  assert.equal(groups[0].lines[1].line.remark, "不要葱");
  assert.deepEqual(dishGroups([]), []);
});

test("dishes deleted from the menu are matched by their snapshot", () => {
  const groups = dishGroups([
    ticket("00000000-0000-4000-8000-000000000021", "1", "2026-10-28T12:00:00Z", [
      dish("00000000-0000-4000-8000-000000000201", null, "旧炒饭"),
      dish("00000000-0000-4000-8000-000000000202", null, "旧面"),
    ]),
    ticket("00000000-0000-4000-8000-000000000022", "2", "2026-10-28T12:00:00Z", [
      dish("00000000-0000-4000-8000-000000000203", null, "旧炒饭", { quantity: 3 }),
    ]),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.lines[0].line.nameZh, g.quantity]),
    [
      ["旧炒饭", 4],
      ["旧面", 1],
    ],
  );
});

const noodles = "00000000-0000-4000-8000-0000000000c1";
const drinks = "00000000-0000-4000-8000-0000000000c2";
const beer = "00000000-0000-4000-8000-0000000000a3";

test("a screen stores only the categories it hides, per restaurant, and ignores damaged values", () => {
  assert.notEqual(hiddenCategoriesKey("a"), hiddenCategoriesKey("b"));
  assert.deepEqual(readHiddenCategories(JSON.stringify([drinks, drinks, "../x", 3])), [drinks]);
  for (const raw of [null, "{", "{}", JSON.stringify(drinks)])
    assert.deepEqual(readHiddenCategories(raw), []);
});

test("a screen reopens on Orders only when it chose it; anything else opens on Dishes", () => {
  assert.equal(readKitchenView("NEW"), "NEW");
  for (const raw of [null, "", "DISHES", "PROCESSED", "new", "{"])
    assert.equal(readKitchenView(raw), "DISHES");
});

test("hidden categories leave only their dishes out; unknown and deleted dishes always show", () => {
  const items = [
    { id: rice, categoryId: noodles },
    { id: beer, categoryId: drinks },
  ];
  assert.equal(categoryFilter(items, []), null);
  assert.equal(categoryFilter(undefined, [drinks]), null);
  // A hidden category with no dishes, or one deleted from the menu, hides nothing.
  assert.equal(categoryFilter(items, ["00000000-0000-4000-8000-0000000000c9"]), null);
  const shows = categoryFilter(items, [drinks])!;
  assert.equal(shows({ menuItemId: rice }), true);
  assert.equal(shows({ menuItemId: beer }), false);
  assert.equal(shows({ menuItemId: null }), true);
  assert.equal(shows({ menuItemId: dumplings }), true);
  const groups = dishGroups(
    [
      ticket("00000000-0000-4000-8000-000000000031", "1", "2026-10-28T12:00:00Z", [
        dish("00000000-0000-4000-8000-000000000501", beer, "啤酒", { quantity: 2 }),
        dish("00000000-0000-4000-8000-000000000502", rice, "炒饭"),
      ]),
    ],
    shows,
  );
  assert.deepEqual(
    groups.map((g) => g.key),
    [rice],
  );
});

test("a screen chimes only for its own new dishes, after a silent baseline", () => {
  const first = screenArrivals(null, ["a"], drinks, 1_000);
  assert.equal(first.added, null);
  const quiet = screenArrivals(first.baseline, ["a"], drinks, 11_000);
  assert.equal(quiet.added, 0);
  // A served line leaves and a new one arrives in the same poll.
  const next = screenArrivals(quiet.baseline, ["b", "c"], drinks, 21_000);
  assert.equal(next.added, 2);
  // Changing the hidden categories or a long gap is not continuous, so the caller uses the order watermark.
  assert.equal(screenArrivals(next.baseline, ["b", "c", "d"], "", 31_000).added, null);
  assert.equal(screenArrivals(next.baseline, ["b", "c", "d"], drinks, 61_000).added, null);
  assert.equal(screenArrivals(next.baseline, ["b"], drinks, 21_000).added, null);
});

test("a reservation joins the dish order at kitchen release, not acceptance", () => {
  const line = dish("00000000-0000-4000-8000-000000000101", rice, "炒饭");
  const scheduled = {
    ...ticket("old", "reservation", "2026-10-27T12:00:00Z", [line]),
    queuedAt: "2026-10-28T12:02:00Z",
  };
  const immediate = ticket("new", "1", "2026-10-28T12:00:00Z", [
    { ...line, id: "00000000-0000-4000-8000-000000000102" },
  ]);
  assert.deepEqual(
    dishGroups([scheduled, immediate])[0].lines.map(({ order }) => order.id),
    ["new", "old"],
  );
});
