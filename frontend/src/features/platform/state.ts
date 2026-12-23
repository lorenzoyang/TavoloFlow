import type { Holiday } from "../../lib/holidays.ts";
import { isUuid } from "../../lib/ids.ts";
import type { Language } from "../../lib/language.ts";
import type { RestaurantTheme } from "../../lib/theme.ts";
import type { PaymentMode } from "../online/state.ts";
import type { SubscriptionSummary } from "../subscriptions/state.ts";

export type ManagedAccount = {
  id: string;
  username: string;
  role: "OWNER" | "STAFF";
  isActive: boolean;
  mustChangePassword: boolean;
  credentialVersion: number;
};
export type Restaurant = {
  id: string;
  name: string;
  defaultLanguage: Language;
  timeZone: string;
  currencyCode: string;
  serviceStatus: "ACTIVE" | "SUSPENDED";
  orderingEnabled: boolean;
  createdAt: string;
  googleMapsUrl: string | null;
  joinCodeRequired: boolean;
  theme: RestaurantTheme;
  services: RestaurantServices;
  slug: string | null;
  // How online customers pay; only the platform changes it.
  payment: { mode: PaymentMode; prepayScheduledPickup: boolean };
  // The restaurant's point for delivery routes, pasted from Google Maps.
  deliveryOrigin: { lat: number; lng: number } | null;
  subscription?: SubscriptionSummary | null;
  // Only the detail read fills it; null there means no Stripe account is connected.
  stripe?: StripeConnection | null;
  // Only the detail read fills it: whether the restaurant delivers and whether checkout prices
  // addresses automatically, for the payment form's delivery warning.
  delivery?: { enabled: boolean; autoQuote: boolean } | null;
  // Only the detail read and the holidays write fill it: every holiday, with the dates it is running
  // or comes next.
  holidays?: RestaurantHoliday[] | null;
};
export type RestaurantHoliday = {
  holiday: Holiday;
  enabled: boolean;
  startsOn: string;
  endsOn: string;
};
// What the platform sees of a restaurant's Stripe connection: never the key, only its last characters.
export type StripeConnection = {
  testMode: boolean;
  last4: string;
  webhook: boolean;
  connectedAt: string;
  failedAt: string | null;
};
// The write permissions a restricted key needs, as the server names them; the page shows Stripe's
// dashboard names.
export const STRIPE_PERMISSIONS = [
  "CHECKOUT_SESSIONS",
  "PAYMENT_INTENTS",
  "CHARGES_AND_REFUNDS",
  "WEBHOOK_ENDPOINTS",
] as const;
export type StripePermission = (typeof STRIPE_PERMISSIONS)[number];
export const STRIPE_PERMISSION_NAMES: Record<StripePermission, string> = {
  CHECKOUT_SESSIONS: "Checkout Sessions",
  PAYMENT_INTENTS: "Payment Intents",
  CHARGES_AND_REFUNDS: "Charges and Refunds",
  WEBHOOK_ENDPOINTS: "Webhook Endpoints",
};
// The server's StripeKeys rule: restricted keys only, never a secret key (sk_) that can do anything.
export const isRestrictedKey = (value: string) =>
  /^rk_(live|test)_[A-Za-z0-9]{24,247}$/.test(value.trim());
export const isTestKey = (value: string) => value.trim().startsWith("rk_test_");
// The permissions a STRIPE_PERMISSIONS_MISSING answer lists, ignoring anything unknown.
export const missingPermissions = (body: Record<string, unknown>) =>
  Array.isArray(body.missing)
    ? STRIPE_PERMISSIONS.filter((permission) => (body.missing as unknown[]).includes(permission))
    : [];
export type RestaurantServices = { dineIn: boolean; online: boolean };
export type RestaurantDetail = { restaurant: Restaurant; accounts: ManagedAccount[] };
// A write the administrator is asked to confirm, with the values they saw: confirming switches status and
// required, and moves from to to.
export type Confirmation =
  | { kind: "reset" | "active"; account: ManagedAccount }
  | { kind: "status"; status: Restaurant["serviceStatus"] }
  | { kind: "joinCode"; required: boolean }
  | { kind: "services"; from: RestaurantServices; to: RestaurantServices }
  | { kind: "slug"; from: string | null; to: string }
  | { kind: "delete" };
// Whether the restaurant no longer is what the open confirmation says, so it must be asked again.
export function confirmationOutdated(c: Confirmation, { restaurant, accounts }: RestaurantDetail) {
  switch (c.kind) {
    case "status":
      return restaurant.serviceStatus !== c.status;
    case "joinCode":
      return restaurant.joinCodeRequired !== c.required;
    case "services":
      return (
        restaurant.services.dineIn !== c.from.dineIn || restaurant.services.online !== c.from.online
      );
    case "slug":
      return restaurant.slug !== c.from;
    case "delete":
      return restaurant.serviceStatus !== "SUSPENDED";
    default: {
      const current = accounts.find((account) => account.id === c.account.id);
      return current?.credentialVersion !== c.account.credentialVersion;
    }
  }
}
export type TemporaryCredential = { account: ManagedAccount; temporaryPassword: string };
export type PendingManagement = {
  kind:
    | "create"
    | "status"
    | "maps"
    | "joinCode"
    | "theme"
    | "holidays"
    | "services"
    | "slug"
    | "stripe"
    | "language"
    | "origin"
    | "payment"
    | "delete"
    | "active"
    | "reset";
  restaurantId: string;
  userId?: string;
  expectedVersion?: number;
};

export function managementKey(scope: "platform" | "store", identity: string) {
  return `tavoloflow:management:${scope}:${identity}`;
}
export function readPending(raw: string | null): PendingManagement | null {
  if (!raw) return null;
  const p = JSON.parse(raw) as Partial<PendingManagement>;
  if (
    ![
      "create",
      "status",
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
      "active",
      "reset",
    ].includes(p.kind ?? "") ||
    !isUuid(p.restaurantId) ||
    (p.userId !== undefined && !isUuid(p.userId)) ||
    ((p.kind === "active" || p.kind === "reset") &&
      (!p.userId || !Number.isSafeInteger(p.expectedVersion) || p.expectedVersion! < 1))
  )
    throw new Error("Invalid pending management action");
  // Explicit fields only: passwords and untrusted extra properties never survive parsing.
  return {
    kind: p.kind!,
    restaurantId: p.restaurantId!,
    userId: p.userId,
    expectedVersion: p.expectedVersion,
  };
}
export function recoveryUrl(scope: "platform" | "store", p: PendingManagement) {
  return scope === "platform" ? `/api/platform/restaurants/${p.restaurantId}` : "/api/owner/staff";
}
// Whether the target's credentials moved past the confirmed version: by this request or another
// administrator's, which a read cannot tell apart. Unchanged means the request may still arrive.
export function credentialsChanged(p: PendingManagement, account: ManagedAccount | undefined) {
  if (!account || account.id !== p.userId || p.expectedVersion === undefined)
    throw new Error("The target account cannot be checked");
  return account.credentialVersion > p.expectedVersion;
}

// The online ordering link /r/{slug}, the same rule as the server's InputRules.IsSlug.
export const isSlug = (value: string) => /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(value);

// At least one service stays on, and online ordering needs its link.
export const servicesValid = (services: RestaurantServices, slug: string | null) =>
  (services.dineIn || services.online) && (!services.online || !!slug);

// The restaurant list's filters live in the URL, so returning from a restaurant keeps them. Unknown
// values fall back to "all", and the first page is the default, so neither appears in the URL.
export const RESTAURANT_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export const SUBSCRIPTION_FILTERS = ["UNPAID", "DUE_SOON", "EXPIRED", "UNCONFIGURED"] as const;
export const RESTAURANT_SORTS = ["EXPIRY"] as const;
export type RestaurantsSearch = {
  search?: string;
  status?: (typeof RESTAURANT_STATUSES)[number];
  subscriptionStatus?: (typeof SUBSCRIPTION_FILTERS)[number];
  sort?: (typeof RESTAURANT_SORTS)[number];
  page?: number;
};
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}
export function restaurantsSearch(search: Record<string, unknown>): RestaurantsSearch {
  const page = Number(search.page);
  return {
    search:
      typeof search.search === "string"
        ? search.search.trim().slice(0, 150) || undefined
        : undefined,
    status: oneOf(search.status, RESTAURANT_STATUSES),
    subscriptionStatus: oneOf(search.subscriptionStatus, SUBSCRIPTION_FILTERS),
    sort: oneOf(search.sort, RESTAURANT_SORTS),
    page: Number.isSafeInteger(page) && page > 1 ? page : undefined,
  };
}
