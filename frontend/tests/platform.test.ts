import assert from "node:assert/strict";
import { test } from "node:test";
import { isPrivateQuery, isPlatformQuery } from "../src/lib/query-scope.ts";
import {
  confirmationOutdated,
  credentialsChanged,
  isRestrictedKey,
  isSlug,
  isTestKey,
  managementKey,
  missingPermissions,
  readPending,
  recoveryUrl,
  restaurantsSearch,
  servicesValid,
  type ManagedAccount,
  type RestaurantDetail,
} from "../src/features/platform/state.ts";
import { randomUuid } from "../src/lib/ids.ts";

test("store and platform invalidation preserve the other identities", () => {
  for (const queryKey of [
    ["platform", "restaurants", "admin"],
    ["platform", "me"],
    ["guest", "restaurant"],
    ["public", "qr"],
    ["auth", "me"],
  ])
    assert.equal(isPrivateQuery({ queryKey }), false);
  assert.equal(isPrivateQuery({ queryKey: ["staff-account", "restaurant", "owner"] }), true);
  assert.equal(isPlatformQuery({ queryKey: ["platform", "restaurant", "admin"] }), true);
  for (const queryKey of [["platform", "me"], ["menu", "restaurant"], ["guest"], ["public"]])
    assert.equal(isPlatformQuery({ queryKey }), false);
});

test("pending management state stores only identifiers and a version, never temporary passwords", () => {
  const restaurantId = randomUuid(),
    userId = randomUuid();
  const pending = readPending(
    JSON.stringify({
      kind: "reset",
      restaurantId,
      userId,
      expectedVersion: 3,
      temporaryPassword: "must-not-survive",
      credentials: [{ temporaryPassword: "secret" }],
    }),
  )!;
  assert.deepEqual(pending, { kind: "reset", restaurantId, userId, expectedVersion: 3 });
  for (const kind of [
    "maps",
    "joinCode",
    "theme",
    "holidays",
    "services",
    "slug",
    "stripe",
    "language",
    "origin",
    "payment",
    "delete",
  ])
    assert.deepEqual(readPending(JSON.stringify({ kind, restaurantId })), {
      kind,
      restaurantId,
      userId: undefined,
      expectedVersion: undefined,
    });
  assert.equal(recoveryUrl("platform", pending), `/api/platform/restaurants/${restaurantId}`);
  assert.equal(recoveryUrl("store", pending), "/api/owner/staff");
  assert.notEqual(managementKey("platform", "admin"), managementKey("store", "admin"));
  assert.notEqual(managementKey("platform", "a"), managementKey("platform", "b"));
});

test("damaged pending records cannot release an uncertain operation", () => {
  assert.equal(readPending(null), null);
  for (const raw of [
    "{",
    "{}",
    JSON.stringify({ kind: "reset", restaurantId: randomUuid() }),
    JSON.stringify({ kind: "create", restaurantId: "../../auth/logout" }),
  ])
    assert.throws(() => readPending(raw));
});

test("recovery compares target versions without treating another administrator's write as our success", () => {
  const account: ManagedAccount = {
    id: randomUuid(),
    username: "staff",
    role: "STAFF",
    isActive: true,
    mustChangePassword: true,
    credentialVersion: 2,
  };
  const pending = {
    kind: "reset" as const,
    restaurantId: randomUuid(),
    userId: account.id,
    expectedVersion: 2,
  };
  assert.equal(credentialsChanged(pending, account), false);
  assert.equal(credentialsChanged(pending, { ...account, credentialVersion: 3 }), true);
  assert.throws(() => credentialsChanged(pending, { ...account, id: randomUuid() }));
  assert.throws(() => credentialsChanged(pending, undefined));
});

test("online links use the server's slug rule", () => {
  for (const slug of ["abc", "ramen-da-mario", "a1-2b", "a--b", "a".repeat(40)])
    assert.equal(isSlug(slug), true, slug);
  for (const slug of ["ab", "-abc", "abc-", "Abc", "ab c", " abc", "caffè", "ab_c", "a".repeat(41)])
    assert.equal(isSlug(slug), false, slug);
});

test("at least one service stays on and online ordering needs its link", () => {
  assert.equal(servicesValid({ dineIn: true, online: false }, null), true);
  assert.equal(servicesValid({ dineIn: false, online: true }, "ramen"), true);
  assert.equal(servicesValid({ dineIn: true, online: true }, "ramen"), true);
  assert.equal(servicesValid({ dineIn: false, online: false }, "ramen"), false);
  assert.equal(servicesValid({ dineIn: true, online: true }, null), false);
});

test("list filters from the URL keep only known values and omit the defaults", () => {
  assert.deepEqual(
    restaurantsSearch({
      search: "  ramen  ",
      status: "SUSPENDED",
      subscriptionStatus: "DUE_SOON",
      sort: "EXPIRY",
      page: 3,
    }),
    {
      search: "ramen",
      status: "SUSPENDED",
      subscriptionStatus: "DUE_SOON",
      sort: "EXPIRY",
      page: 3,
    },
  );
  assert.deepEqual(
    restaurantsSearch({
      search: "   ",
      status: "active",
      subscriptionStatus: "PAID",
      sort: "NAME",
      page: 1,
    }),
    {
      search: undefined,
      status: undefined,
      subscriptionStatus: undefined,
      sort: undefined,
      page: undefined,
    },
  );
  for (const page of [0, -2, 1.5, "x", null, Number.MAX_SAFE_INTEGER + 2])
    assert.equal(restaurantsSearch({ page }).page, undefined, String(page));
  assert.equal(restaurantsSearch({ page: "2" }).page, 2);
  assert.equal(restaurantsSearch({ search: "a".repeat(200) }).search?.length, 150);
  assert.equal(restaurantsSearch({ search: 42 }).search, undefined);
});

test("only restricted Stripe keys pass, like the server, and their prefix decides test mode", () => {
  const body = "a1B2c3D4e5F6g7H8i9J0k1L2";
  assert.equal(isRestrictedKey(`rk_live_${body}`), true);
  assert.equal(isRestrictedKey(`  rk_test_${body}\n`), true);
  assert.equal(isTestKey(`  rk_test_${body}`), true);
  assert.equal(isTestKey(`rk_live_${body}`), false);
  for (const invalid of [
    `sk_live_${body}`,
    `sk_test_${body}`,
    `pk_live_${body}`,
    `rk_live_${body.slice(1)}`,
    `rk_live_${body}-x`,
    `rk_live_${"a".repeat(248)}`,
    `rk_demo_${body}`,
    "",
  ])
    assert.equal(isRestrictedKey(invalid), false, invalid);
});

test("a missing-permissions answer lists only the four known permissions, in setup order", () => {
  assert.deepEqual(
    missingPermissions({ missing: ["WEBHOOK_ENDPOINTS", "SOMETHING_NEW", "CHECKOUT_SESSIONS"] }),
    ["CHECKOUT_SESSIONS", "WEBHOOK_ENDPOINTS"],
  );
  assert.deepEqual(missingPermissions({ missing: "PAYMENT_INTENTS" }), []);
  assert.deepEqual(missingPermissions({}), []);
});

test("a confirmation is asked again once the restaurant is no longer what it says", () => {
  const account = { id: "a1", credentialVersion: 3 } as ManagedAccount;
  const detail = {
    restaurant: {
      serviceStatus: "ACTIVE",
      joinCodeRequired: true,
      services: { dineIn: true, online: false },
      slug: "demo",
    },
    accounts: [account],
  } as RestaurantDetail;
  const outdated = (c: Parameters<typeof confirmationOutdated>[0]) =>
    confirmationOutdated(c, detail);
  assert.equal(outdated({ kind: "status", status: "ACTIVE" }), false);
  assert.equal(outdated({ kind: "status", status: "SUSPENDED" }), true);
  assert.equal(outdated({ kind: "joinCode", required: true }), false);
  assert.equal(outdated({ kind: "joinCode", required: false }), true);
  const to = { dineIn: true, online: true };
  assert.equal(outdated({ kind: "services", from: { dineIn: true, online: false }, to }), false);
  assert.equal(outdated({ kind: "services", from: { dineIn: false, online: true }, to }), true);
  assert.equal(outdated({ kind: "slug", from: "demo", to: "new" }), false);
  assert.equal(outdated({ kind: "slug", from: null, to: "new" }), true);
  // Only a suspended restaurant can be deleted.
  assert.equal(outdated({ kind: "delete" }), true);
  assert.equal(outdated({ kind: "reset", account }), false);
  assert.equal(outdated({ kind: "active", account: { ...account, credentialVersion: 2 } }), true);
  assert.equal(outdated({ kind: "active", account: { ...account, id: "gone" } }), true);
});
