import assert from "node:assert/strict";
import { test } from "node:test";
import {
  staffManagementRoutes,
  staffNavRoutes,
  type NavAccount,
} from "../src/features/accounts/state.ts";

const account = (role: NavAccount["role"], dineIn: boolean, online: boolean): NavAccount => ({
  role,
  services: { dineIn, online },
});

const ownerExtras = ["/staff/history", "/staff/settings", "/staff/subscription"];

test("dine-in restaurants keep today's tabs and home entries", () => {
  assert.deepEqual(staffNavRoutes(account("OWNER", true, false)), [
    "/staff",
    "/staff/floor",
    "/staff/kitchen",
    "/staff/orders",
    "/staff/menu",
  ]);
  assert.deepEqual(staffNavRoutes(account("STAFF", true, false)), [
    "/staff",
    "/staff/floor",
    "/staff/kitchen",
    "/staff/pass",
    "/staff/menu",
  ]);
  assert.deepEqual(staffManagementRoutes(account("STAFF", true, false)), ["/staff/tables"]);
  assert.deepEqual(staffManagementRoutes(account("OWNER", true, false)), [
    "/staff/tables",
    "/staff/pass",
    ...ownerExtras,
  ]);
});

test("with dine-in and online ordering, Online takes the last tab and the menu moves home", () => {
  assert.deepEqual(staffNavRoutes(account("OWNER", true, true)), [
    "/staff",
    "/staff/floor",
    "/staff/kitchen",
    "/staff/orders",
    "/staff/online",
  ]);
  assert.deepEqual(staffNavRoutes(account("STAFF", true, true)), [
    "/staff",
    "/staff/floor",
    "/staff/kitchen",
    "/staff/pass",
    "/staff/online",
  ]);
  assert.deepEqual(staffManagementRoutes(account("STAFF", true, true)), [
    "/staff/menu",
    "/staff/tables",
    "/staff/online-settings",
  ]);
  assert.deepEqual(staffManagementRoutes(account("OWNER", true, true)), [
    "/staff/menu",
    "/staff/tables",
    "/staff/online-settings",
    "/staff/pass",
    ...ownerExtras,
  ]);
});

test("online-only restaurants have no pass and keep both the menu and Online, last", () => {
  assert.deepEqual(staffNavRoutes(account("OWNER", false, true)), [
    "/staff",
    "/staff/kitchen",
    "/staff/orders",
    "/staff/menu",
    "/staff/online",
  ]);
  assert.deepEqual(staffNavRoutes(account("STAFF", false, true)), [
    "/staff",
    "/staff/kitchen",
    "/staff/menu",
    "/staff/online",
  ]);
  assert.deepEqual(staffManagementRoutes(account("STAFF", false, true)), [
    "/staff/online-settings",
  ]);
  assert.deepEqual(staffManagementRoutes(account("OWNER", false, true)), [
    "/staff/online-settings",
    ...ownerExtras,
  ]);
});

test("no combination shows more than five tabs, lists a tab again or has a pass without dine-in", () => {
  for (const role of ["OWNER", "STAFF"] as const)
    for (const [dineIn, online] of [
      [true, false],
      [true, true],
      [false, true],
    ]) {
      const tabs = staffNavRoutes(account(role, dineIn, online));
      const entries = staffManagementRoutes(account(role, dineIn, online));
      assert.ok(tabs.length <= 5);
      for (const entry of entries)
        assert.ok(!tabs.includes(entry), `${entry} is both a tab and a home entry`);
      // Pass exists only with QR dine-in: without it, handing over an online order is its checkout.
      assert.equal([...tabs, ...entries].includes("/staff/pass"), dineIn);
    }
});
