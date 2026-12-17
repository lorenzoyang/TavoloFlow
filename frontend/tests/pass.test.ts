import assert from "node:assert/strict";
import { test } from "node:test";
import type { PassItem } from "../src/features/pass/api.ts";
import { groupByTable, passSections, passWaitLevel } from "../src/features/pass/state.ts";
import { watermarkAdvanced } from "../src/lib/live-view.ts";

const dish = (id: string, sessionId: string, tableLabel: string, readyAt: string): PassItem => ({
  id,
  orderId: "order",
  orderStatus: "PROCESSED",
  sessionId,
  channel: "DINE_IN",
  tableLabel,
  online: null,
  defaultLanguage: "it",
  itemCode: null,
  nameZh: "炒饭",
  nameIt: null,
  nameEn: null,
  quantity: 1,
  remark: null,
  readyAt,
  servedAt: null,
});

test("dishes are grouped per visit, the longest-waiting table first, in ready order", () => {
  const tables = groupByTable([
    dish("a", "s2", "5", "2026-10-27T12:00:00Z"),
    dish("b", "s1", "8", "2026-10-27T12:01:00Z"),
    dish("c", "s2", "5", "2026-10-27T12:02:00Z"),
  ]);
  assert.deepEqual(
    tables.map((t) => [t.tableLabel, t.items.map((i) => i.id)]),
    [
      ["5", ["a", "c"]],
      ["8", ["b"]],
    ],
  );
  assert.deepEqual(groupByTable([]), []);
});

const online = (
  id: string,
  sessionId: string,
  number: number,
  readyAt: string,
  orderStatus: PassItem["orderStatus"] = "PROCESSED",
): PassItem => ({
  ...dish(id, sessionId, "", readyAt),
  orderStatus,
  channel: number % 2 ? "PICKUP" : "DELIVERY",
  tableLabel: null,
  online: { number, customerName: "Marco", estimatedAt: readyAt },
});

test("tables and online orders form two sections, each keeping the longest wait first", () => {
  const { dineIn, online: orders } = passSections([
    online("a", "o9", 9, "2026-10-27T12:00:00Z"),
    dish("b", "s1", "8", "2026-10-27T12:01:00Z"),
    online("c", "o4", 4, "2026-10-27T12:02:00Z"),
    online("d", "o9", 9, "2026-10-27T12:03:00Z"),
    dish("e", "s2", "5", "2026-10-27T12:04:00Z"),
  ]);
  assert.deepEqual(
    dineIn.map((t) => [t.tableLabel, t.items.map((i) => i.id)]),
    [
      ["8", ["b"]],
      ["5", ["e"]],
    ],
  );
  assert.deepEqual(
    orders.map((t) => [t.online?.number, t.channel, t.items.map((i) => i.id)]),
    [
      [9, "PICKUP", ["a", "d"]],
      [4, "DELIVERY", ["c"]],
    ],
  );
  assert.deepEqual(passSections([]), { dineIn: [], online: [] });
});

test("an order with a dish still in the kitchen is cooking until every dish is done", () => {
  const [cooking] = groupByTable([
    online("a", "o9", 9, "2026-10-27T12:00:00Z", "NEW"),
    online("b", "o9", 9, "2026-10-27T12:01:00Z", "NEW"),
  ]);
  assert.equal(cooking.cooking, true);
  const [done] = groupByTable([online("a", "o9", 9, "2026-10-27T12:00:00Z")]);
  assert.equal(done.cooking, false);
  // Pages read at different times may disagree: any NEW keeps the order waiting.
  const [mixed] = groupByTable([
    online("a", "o9", 9, "2026-10-27T12:00:00Z"),
    online("b", "o9", 9, "2026-10-27T12:01:00Z", "NEW"),
  ]);
  assert.equal(mixed.cooking, true);
});

test("only a newly ready dish during continuous polling chimes", () => {
  const first = watermarkAdvanced(null, "2026-10-27T12:00:00Z", 1000);
  assert.equal(first.advanced, false); // First load establishes a silent baseline.
  assert.equal(watermarkAdvanced(first.baseline, "2026-10-27T12:00:00Z", 11_000).advanced, false);
  const next = watermarkAdvanced(first.baseline, "2026-10-27T12:00:05Z", 11_000);
  assert.equal(next.advanced, true);
  // Serving the newest dish or closing a table lowers the watermark silently...
  const served = watermarkAdvanced(next.baseline, "2026-10-27T11:59:00Z", 21_000);
  assert.equal(served.advanced, false);
  assert.equal(watermarkAdvanced(next.baseline, null, 21_000).advanced, false);
  // ...and a dish made ready afterwards still announces itself.
  assert.equal(watermarkAdvanced(served.baseline, "2026-10-27T12:00:06Z", 31_000).advanced, true);
  // A stale connection, a resume or a repeated poll establishes a baseline instead.
  assert.equal(watermarkAdvanced(next.baseline, "2026-10-27T12:10:00Z", 50_000).advanced, false);
  assert.equal(watermarkAdvanced(null, "2026-10-27T12:10:00Z", 50_000).advanced, false);
  assert.equal(watermarkAdvanced(next.baseline, "2026-10-27T12:10:00Z", 11_000).advanced, false);
});

test("a dish waiting five minutes at the pass is highlighted", () => {
  assert.equal(passWaitLevel(0), "normal");
  assert.equal(passWaitLevel(4), "normal");
  assert.equal(passWaitLevel(5), "late");
});
