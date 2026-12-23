import { platformRequest, platformWrite, request, write } from "@/lib/api";
import type { PlatformIdentity } from "./identity";
import type { PeriodInput } from "@/features/subscriptions/state";
import type { Holiday } from "@/lib/holidays";
import type { Language } from "@/lib/language";
import type { RestaurantTheme } from "@/lib/theme";
import type {
  ManagedAccount,
  Restaurant,
  RestaurantDetail,
  RestaurantServices,
  RestaurantsSearch,
  StripeConnection,
  TemporaryCredential,
} from "./state";

// Platform administration uses the platform identity; the owner's staff maintenance uses the store identity.
export const RESTAURANTS_PAGE_SIZE = 20;
export type CreateRestaurantInput = {
  id: string;
  name: string;
  defaultLanguage: string;
  ownerUsername: string;
  staffUsername: string;
  ownerContact?: string | null;
  defaultMonthlyFeeCents?: number | null;
  initialPeriod?: PeriodInput | null;
  googleMapsUrl?: string | null;
  joinCodeRequired: boolean;
  theme: RestaurantTheme;
  services: RestaurantServices;
  slug: string | null;
};

export const platformLogin = (username: string, password: string, signal: AbortSignal) =>
  platformWrite<PlatformIdentity>(
    "/api/platform/auth/login",
    "POST",
    { username, password },
    signal,
  );
export const changePlatformPassword = (
  currentPassword: string,
  newPassword: string,
  signal: AbortSignal,
) =>
  platformWrite<PlatformIdentity>(
    "/api/platform/auth/change-password",
    "POST",
    { currentPassword, newPassword },
    signal,
  );
export const platformLogout = (pushEndpoint: string | null, signal: AbortSignal) =>
  platformWrite<void>("/api/platform/auth/logout", "POST", { pushEndpoint }, signal);

export function listRestaurants(filter: RestaurantsSearch, signal: AbortSignal) {
  const search = new URLSearchParams({
    page: String(filter.page ?? 1),
    pageSize: String(RESTAURANTS_PAGE_SIZE),
  });
  if (filter.search) search.set("search", filter.search);
  if (filter.status) search.set("status", filter.status);
  if (filter.subscriptionStatus) search.set("subscriptionStatus", filter.subscriptionStatus);
  if (filter.sort) search.set("sort", filter.sort);
  return platformRequest<{ items: Restaurant[]; totalCount: number }>(
    `/api/platform/restaurants?${search}`,
    { signal },
  );
}
export const readRestaurant = (id: string, signal: AbortSignal) =>
  platformRequest<RestaurantDetail>(`/api/platform/restaurants/${id}`, { signal });

// The client chooses the restaurant ID, so a create whose result was lost can be retried with the same ID.
export const createRestaurant = (input: CreateRestaurantInput, signal: AbortSignal) =>
  platformWrite<{ restaurant: Restaurant; credentials: TemporaryCredential[] }>(
    "/api/platform/restaurants",
    "POST",
    input,
    signal,
  );
export const setServiceStatus = (id: string, status: "ACTIVE" | "SUSPENDED", signal: AbortSignal) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/service-status`,
    "PATCH",
    { status },
    signal,
  );
// Only a SUSPENDED restaurant can be deleted; a repeated or late request finds nothing and returns 404.
export const deleteRestaurant = (id: string, signal: AbortSignal) =>
  platformWrite<void>(`/api/platform/restaurants/${id}`, "DELETE", undefined, signal);
// Platform-only: the map link is kept for a future public restaurant list. null clears it.
export const setGoogleMapsUrl = (id: string, googleMapsUrl: string | null, signal: AbortSignal) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/google-maps-url`,
    "PATCH",
    { googleMapsUrl },
    signal,
  );

// Sends the target value, so a late or repeated request can only leave the chosen setting.
export const setJoinCodeRequired = (id: string, joinCodeRequired: boolean, signal: AbortSignal) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/join-code-required`,
    "PATCH",
    { joinCodeRequired },
    signal,
  );

// Colours only; like the map link, the target value makes a repeated request harmless.
export const setTheme = (id: string, theme: RestaurantTheme, signal: AbortSignal) =>
  platformWrite<Restaurant>(`/api/platform/restaurants/${id}/theme`, "PATCH", { theme }, signal);

// The holidays that decorate the customer menus on their dates; an empty list turns them all off.
export const setHolidays = (id: string, holidays: Holiday[], signal: AbortSignal) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/holidays`,
    "PATCH",
    { holidays },
    signal,
  );

// The menu's default language: guest and online menus open in it and the owner's forms show it first.
export const setDefaultLanguage = (id: string, defaultLanguage: Language, signal: AbortSignal) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/default-language`,
    "PATCH",
    { defaultLanguage },
    signal,
  );

// Both coordinates, or null to clear them; the server refuses to clear them while delivery is on.
export const setDeliveryOrigin = (
  id: string,
  origin: { lat: number; lng: number } | null,
  signal: AbortSignal,
) =>
  platformWrite<Restaurant>(
    `/api/platform/restaurants/${id}/delivery-origin`,
    "PATCH",
    { originLat: origin?.lat ?? null, originLng: origin?.lng ?? null },
    signal,
  );

// How online customers pay; online choices need the Stripe connection.
export const setPayment = (id: string, payment: Restaurant["payment"], signal: AbortSignal) =>
  platformWrite<Restaurant>(`/api/platform/restaurants/${id}/payment`, "PUT", payment, signal);

// Both target values; the server refuses to turn off a service that still has open work.
export const setServices = (id: string, services: RestaurantServices, signal: AbortSignal) =>
  platformWrite<Restaurant>(`/api/platform/restaurants/${id}/services`, "PATCH", services, signal);

// A new link replaces the old one at once; the old link and its printed QR codes stop working.
export const setSlug = (id: string, slug: string, signal: AbortSignal) =>
  platformWrite<Restaurant>(`/api/platform/restaurants/${id}/slug`, "PATCH", { slug }, signal);

// The key travels only in this request: it is never cached, stored or returned.
export const connectStripe = (id: string, restrictedKey: string, signal: AbortSignal) =>
  platformWrite<StripeConnection>(
    `/api/platform/restaurants/${id}/stripe`,
    "PUT",
    { restrictedKey: restrictedKey.trim() },
    signal,
  );
export const disconnectStripe = (id: string, signal: AbortSignal) =>
  platformWrite<void>(`/api/platform/restaurants/${id}/stripe`, "DELETE", undefined, signal);

// Account writes carry the credential version the administrator saw; a mismatch returns ACCOUNT_CHANGED.
export const setAccountActive = (
  id: string,
  account: ManagedAccount,
  isActive: boolean,
  signal: AbortSignal,
) =>
  platformWrite<ManagedAccount>(
    `/api/platform/restaurants/${id}/users/${account.id}/active`,
    "PATCH",
    { expectedCredentialVersion: account.credentialVersion, isActive },
    signal,
  );
export const resetAccountPassword = (id: string, account: ManagedAccount, signal: AbortSignal) =>
  platformWrite<TemporaryCredential>(
    `/api/platform/restaurants/${id}/users/${account.id}/reset-password`,
    "POST",
    { expectedCredentialVersion: account.credentialVersion },
    signal,
  );

export const readStaffAccount = (signal: AbortSignal) =>
  request<ManagedAccount>("/api/owner/staff", { signal });
export const resetStaffPassword = (expectedCredentialVersion: number, signal: AbortSignal) =>
  write<TemporaryCredential>(
    "/api/owner/staff/reset-password",
    "POST",
    { expectedCredentialVersion },
    signal,
  );
