import { queryOptions } from "@tanstack/react-query";
import type { AccountScope } from "@/features/accounts/api";
import { request, write } from "@/lib/api";
import { storeKey } from "@/lib/store-views";
import type { CouponDiscount, OnlineOrder } from "@/features/online-order/api";
import type { Language } from "@/lib/language";
import type {
  CouponInput,
  DeliveryInput,
  DeliveryTier,
  DeliverySettings,
  OnlineCoupon,
  OnlineHour,
  PaymentSettings,
  RejectReason,
  ReservationCancelReason,
} from "./state";

// The server's single "can customers order online now" rule (OnlineAvailability). SCHEDULED_ONLY is
// outside the hours with scheduled pickup on: customers can only book a pickup, which waits for the
// next opening.
export type OnlineStatus =
  "OPEN" | "SCHEDULED_ONLY" | "BUSY" | "PAUSED" | "CLOSED_HOURS" | "NOT_OFFERED" | "SUSPENDED";

export type OnlineSettings = {
  slug: string | null;
  publicPhone: string | null;
  hours: OnlineHour[];
  pickupMinNoticeMinutes: number | null;
  pickupMaxDaysAhead: 1 | 3 | 7;
  // Null once the pause has lapsed.
  pausedUntil: string | null;
  status: OnlineStatus;
  // Only with CLOSED_HOURS (null when the week has no slots) and SCHEDULED_ONLY.
  nextOpensAt: string | null;
  // Set while a slot accepts orders: "pause until the end of this slot" ends then.
  currentSlotEndsAt: string | null;
  // Ordered by code.
  coupons: OnlineCoupon[];
} & DeliverySettings &
  PaymentSettings;

export const onlineSettingsKey = (account: AccountScope) => storeKey("online-settings", account);

// The state changes with the clock (slots open and close, pauses lapse), so the visible page rereads it.
export const onlineSettingsQuery = (account: AccountScope) =>
  queryOptions({
    queryKey: onlineSettingsKey(account),
    queryFn: ({ signal }) => request<OnlineSettings>("/api/staff/online/settings", { signal }),
    refetchInterval: 60_000,
  });

export const onlinePath = (slug: string) => `/r/${slug}`;

// Every write sends its target and returns the fresh settings; a repeated request leaves the same state.
export const pauseOnline = (until: "SLOT" | "TODAY", signal?: AbortSignal) =>
  write<OnlineSettings>("/api/staff/online/pause", "PUT", { until }, signal);
export const resumeOnline = (signal?: AbortSignal) =>
  write<OnlineSettings>("/api/staff/online/pause", "DELETE", undefined, signal);
export const saveOnlineHours = (slots: OnlineHour[], signal?: AbortSignal) =>
  write<OnlineSettings>("/api/owner/online/hours", "PUT", { slots }, signal);
export const savePickup = (
  minNoticeMinutes: number | null,
  maxDaysAhead: OnlineSettings["pickupMaxDaysAhead"] | undefined,
  signal?: AbortSignal,
) =>
  write<OnlineSettings>(
    "/api/owner/online/pickup",
    "PUT",
    { minNoticeMinutes, maxDaysAhead },
    signal,
  );
export const savePublicPhone = (publicPhone: string | null, signal?: AbortSignal) =>
  write<OnlineSettings>("/api/owner/online/phone", "PATCH", { publicPhone }, signal);
export const saveDelivery = (input: DeliveryInput, signal?: AbortSignal) =>
  write<OnlineSettings>("/api/owner/online/delivery", "PUT", input, signal);
// A repeated create meets COUPON_CODE_TAKEN, and deleting a coupon that is gone still succeeds.
export const createCoupon = (input: CouponInput, signal?: AbortSignal) =>
  write<OnlineSettings>("/api/owner/online/coupons", "POST", input, signal);
export const deleteCoupon = (id: string, signal?: AbortSignal) =>
  write<OnlineSettings>(`/api/owner/online/coupons/${id}`, "DELETE", undefined, signal);

// Online requests waiting for staff, the first to expire first. Now is the server's clock when it
// answered, so the page counts the ten minutes on the server's time rather than the device's.
export type OnlinePendingRequest = {
  id: string;
  number: number;
  fulfillment: "PICKUP" | "DELIVERY";
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  deliveryNotes: string | null;
  submittedAt: string;
  expiresAt: string;
  defaultLanguage: Language;
  // The submitted snapshot (status null), the same lines as the customer's status page.
  items: OnlineOrder["items"];
  // Before the coupon; its discount comes off this, and acceptance adds any delivery fee.
  itemsTotalCents: number;
  coupon: CouponDiscount | null;
  // Both set when the customer accepted an automatic quote, which acceptance keeps; both null when
  // whoever accepts picks the band.
  deliveryFeeCents: number | null;
  deliveryDistanceMeters: number | null;
  requestedPickupAt: string | null;
  availablePreparationMinutes: number[] | null;
  // Paid online: the card hold is placed (requests still awaiting payment never appear here), and
  // acceptance captures heldCents, the whole hold.
  paid: boolean;
  heldCents: number | null;
};
// Set while a delivery request waits: whoever accepts picks one of the restaurant's current fee bands,
// judging the distance on the route drawn from its coordinates.
export type OnlinePendingDelivery = {
  originLat: number | null;
  originLng: number | null;
  tiers: DeliveryTier[];
};
export type OnlinePendingPage = {
  items: OnlinePendingRequest[];
  now: string;
  delivery: OnlinePendingDelivery | null;
  receivedAt: number;
};

// An accepted online order until its session closes; counts are lines, not portions.
export type OnlineActiveOrder = {
  sessionId: string;
  number: number;
  channel: "PICKUP" | "DELIVERY";
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  deliveryNotes: string | null;
  acceptedAt: string;
  requestedPickupAt: string | null;
  kitchenStartsAt: string | null;
  awaitingPreparation: boolean;
  estimatedAt: string;
  itemCount: number;
  newItemCount: number;
  readyItemCount: number;
  coupon: CouponDiscount | null;
  // Delivery only. The total is the bill's amount to collect, with the fee while it counts and less the
  // coupon.
  deliveryFeeCents: number | null;
  totalAmountCents: number;
  // Paid online: captured on acceptance, so the rider collects nothing.
  paidCents: number | null;
};

// A request staff saw that ended without acceptance in the last 24 hours, the latest to end first: a late
// notification tap still finds it, and staff can call the customer back. Read only. endedAt is the
// rejection time, otherwise the expiry; amountCents is the dishes after the coupon plus any quoted fee.
export type OnlineNotAcceptedRequest = {
  id: string;
  number: number;
  fulfillment: "PICKUP" | "DELIVERY";
  outcome: "EXPIRED" | "REJECTED";
  rejectReason: RejectReason | null;
  customerName: string | null;
  customerPhone: string | null;
  submittedAt: string;
  endedAt: string;
  requestedPickupAt: string | null;
  defaultLanguage: Language;
  items: OnlineOrder["items"];
  amountCents: number;
  paid: boolean;
};

export const onlinePendingKey = (account: AccountScope) => storeKey("online-pending", account);
export const onlineActiveKey = (account: AccountScope) => storeKey("online-active", account);

// Shared by the banner on every staff page and the online orders page, so they poll once.
export const onlinePendingQuery = (account: AccountScope) =>
  queryOptions({
    queryKey: onlinePendingKey(account),
    queryFn: async ({ signal }): Promise<OnlinePendingPage> => ({
      ...(await request<Omit<OnlinePendingPage, "receivedAt">>("/api/staff/online/pending", {
        signal,
      })),
      receivedAt: Date.now(),
    }),
  });
export const onlineActiveQuery = (account: AccountScope) =>
  queryOptions({
    queryKey: onlineActiveKey(account),
    queryFn: ({ signal }) =>
      request<{ items: OnlineActiveOrder[] }>("/api/staff/online/active", { signal }),
  });

export const onlineNotAcceptedQuery = (account: AccountScope) =>
  queryOptions({
    queryKey: storeKey("online-not-accepted", account),
    queryFn: ({ signal }) =>
      request<{ items: OnlineNotAcceptedRequest[]; now: string }>(
        "/api/staff/online/not-accepted",
        { signal },
      ),
  });

// Both apply only to a request still waiting; a repeat or a lost race returns ONLINE_REQUEST_CHANGED.
// Manual delivery sends the chosen band and its final fee; pickup and quoted deliveries send null.
export const acceptOnlineRequest = (
  id: string,
  estimatedMinutes: number,
  deliveryFeeCents: number | null,
  deliveryTierMaxMeters: number | null,
  signal: AbortSignal,
) =>
  write<OnlineActiveOrder>(
    `/api/staff/online/requests/${id}/accept`,
    "POST",
    { estimatedMinutes, deliveryFeeCents, deliveryTierMaxMeters },
    signal,
  );
export const cancelReservation = (
  sessionId: string,
  reason: ReservationCancelReason | null,
  signal: AbortSignal,
) =>
  write<void>(
    `/api/staff/online/sessions/${sessionId}/cancel-reservation`,
    "POST",
    { reason },
    signal,
  );
export const rejectOnlineRequest = (id: string, reason: RejectReason | null, signal: AbortSignal) =>
  write<void>(`/api/staff/online/requests/${id}/reject`, "POST", { reason }, signal);
