import { queryOptions, type Query } from "@tanstack/react-query";
import { ApiError, guestRequest, publicRequest, publicWrite, withTimeout } from "@/lib/api";
import type { Language, Names } from "@/lib/language";
import type { OptionSnapshot } from "@/lib/options";
import type { RestaurantTheme } from "@/lib/theme";
import type { OnlineStatus } from "@/features/online/api";
import type { DeliveryTier, ReservationCancelReason } from "@/features/online/state";
import type { PublicMenu } from "@/features/public-menu/api";
import type { OrderItemStatus } from "@/features/orders/api";
import { orderEnded, paymentSettling, submissionBody, type OnlineIntent } from "./state";

export type { OnlineStatus };

// The anonymous online menu at /r/{slug}: the same menu as the QR page, plus whether customers can
// order now (the server's OnlineAvailability).
export type OnlineMenu = {
  restaurant: {
    id: string;
    name: string;
    currencyCode: string;
    defaultLanguage: Language;
    theme: RestaurantTheme;
    // The holiday decorating the menu today (lib/holidays.ts), or null.
    holiday: string | null;
    dineInEnabled: boolean;
    publicPhone: string | null;
    // With delivery on, checkout offers it and shows the note in the customer's language.
    deliveryEnabled: boolean;
    deliveryNoteZh: string | null;
    deliveryNoteIt: string | null;
    deliveryNoteEn: string | null;
    // The fee bands by road distance, nearest first; the last is the farthest the restaurant delivers.
    // A band's minimum order applies to a delivery order's dishes after the coupon (deliveryMinOrderCents).
    deliveryTiers: DeliveryTier[];
    // Whether checkout can price the address automatically (readDeliveryQuote).
    deliveryAutoQuote: boolean;
  };
  turnstile: { siteKey: string } | null;
  status: OnlineStatus;
  // Only with CLOSED_HOURS (null when the week has no slots) and SCHEDULED_ONLY.
  nextOpensAt: string | null;
  // Only with SCHEDULED_ONLY: the latest a booking sent now is confirmed, ten minutes after opening.
  confirmBy: string | null;
  menu: PublicMenu["menu"];
  pickupTimes: string[] | null;
  pickupCalendar: PickupCalendar | null;
  // How customers may pay (paymentOptions). testMode marks a Stripe test-mode connection, whose
  // payments are never real.
  payment: { mode: PaymentMode; prepayScheduledPickup: boolean; testMode: boolean };
};

export type PaymentMode = "OFFLINE_ONLY" | "ONLINE_ONLY" | "EITHER";

export type PickupCalendar = {
  today: string;
  days: { date: string; periods: string[][] }[];
};

// The first submission and every repeat or recovery return the same values, except for an online
// payment: AWAITING until the outcome is known, AUTHORIZED once the hold is placed, LAPSED if
// the page expired unpaid. While paymentVerifying, only look up the original submission.
export type OnlineSubmission = {
  statusToken: string;
  number: number;
  expiresAt: string;
  requestedPickupAt?: string;
  paymentStatus?: "AWAITING" | "AUTHORIZED" | "LAPSED";
  paymentVerifying?: boolean;
  paymentUrl?: string;
};
// pending waits for the restaurant and blocks another order; awaitingPayment is this browser's latest
// unconfirmed payment. The menu waits for a payment under verification before another checkout.
export type OnlineOrderingContext = {
  pending: OnlineSubmission | null;
  awaitingPayment: OnlineSubmission | null;
};

// A coupon valid today at checkout, and the one an order used: discountCents is percentOff of the dishes
// still charged, rounded down (never the delivery fee). Staff pages and bills read the same shape.
export type CouponPreview = { code: string; percentOff: number };
export type CouponDiscount = CouponPreview & { discountCents: number };

export type OnlinePhase = "AWAITING_PAYMENT" | "WAITING" | "EXPIRED" | "REJECTED" | "ACCEPTED";
export type RejectReason = "SOLD_OUT" | "BUSY" | "CLOSING" | "OUT_OF_RANGE" | "BELOW_MIN_ORDER";

// The customer's status page. Before acceptance the lines are the submitted snapshot (status null);
// afterwards they are the order items with the kitchen's progress.
export type OnlineOrder = {
  restaurant: {
    id: string;
    name: string;
    slug: string | null;
    currencyCode: string;
    defaultLanguage: Language;
    theme: RestaurantTheme;
    dineInEnabled: boolean;
    publicPhone: string | null;
  };
  number: number;
  customerName: string | null;
  fulfillment: "PICKUP" | "DELIVERY";
  submittedAt: string;
  expiresAt: string;
  phase: OnlinePhase;
  paymentVerifying?: boolean;
  rejectReason: RejectReason | null;
  reservationCancelReason: ReservationCancelReason | null;
  estimatedAt: string | null;
  requestedPickupAt: string | null;
  awaitingPreparation: boolean;
  pickupTimeReached: boolean;
  sessionStatus: "ACTIVE" | "CLOSED" | null;
  closeReason: "AUTO_CLOSED" | "PAID" | "VOIDED" | "NO_SHOW" | null;
  items: (Names & {
    itemCode: string | null;
    unitPriceCents: number;
    quantity: number;
    remark: string | null;
    options: OptionSnapshot[];
    status: OrderItemStatus | null;
  })[];
  coupon: CouponDiscount | null;
  // A quoted fee before acceptance, the bill's fee after it; the total includes it while any dish
  // counts. Null while the restaurant has yet to confirm the fee.
  deliveryFeeCents: number | null;
  // Already less the coupon.
  totalAmountCents: number;
  // An online payment: the amount held on the card, whether the hold is placed and whether it was
  // charged (on acceptance); null when the customer pays the restaurant. released: the hold of an
  // order that did not go ahead is gone. refundCents: what goes back, set at closure (0 when nothing
  // does) or in full for a charge whose order was never created; refunded once Stripe has made it.
  payment: {
    amountCents: number;
    authorized: boolean;
    captured: boolean;
    testMode: boolean;
    released: boolean;
    refundCents: number | null;
    refunded: boolean;
  } | null;
};

// Both keys use the public prefix: they belong to no identity and survive staff sign-in and sign-out.
export const onlineMenuKey = (slug: string) => ["public", "online", slug] as const;
export const onlineOrderKey = (token: string) => ["public", "online-order", token] as const;
type OnlineOrderKey = ReturnType<typeof onlineOrderKey>;

const linkPath = (slug: string) => `/api/public/r/${encodeURIComponent(slug)}`;

// This read needs the anonymous browser cookie; ordinary public menu/status reads still omit cookies.
export const onlineContextQuery = (slug: string) =>
  queryOptions({
    queryKey: ["public", "online-context", slug] as const,
    queryFn: ({ signal }) =>
      guestRequest<OnlineOrderingContext>(`${linkPath(slug)}/ordering-context`, {
        signal: withTimeout(signal),
      }),
    retry: false,
    staleTime: 0,
  });

export const readOnlineMenu = (slug: string, signal?: AbortSignal) =>
  publicRequest<OnlineMenu>(`${linkPath(slug)}/bootstrap`, { signal });

// The status and sold-out dishes change while the page is open, so it rereads like the QR menu.
export const onlineMenuQuery = (slug: string) =>
  queryOptions({
    queryKey: onlineMenuKey(slug),
    refetchInterval: 30_000,
    queryFn: async ({ signal }): Promise<OnlineMenu | null> => {
      try {
        return await readOnlineMenu(slug, signal);
      } catch (error) {
        // A confirmed unknown link replaces cached data; network failures keep it with a warning.
        if (error instanceof ApiError && error.code === "ONLINE_LINK_NOT_FOUND") return null;
        throw error;
      }
    },
  });

// The fee for an address: QUOTED with the town, road distance, base fee and signed distance;
// OUT_OF_RANGE beyond the farthest band; UNKNOWN when it can't be priced automatically, so the price
// list applies and the restaurant confirms the fee.
export type DeliveryQuote = {
  result: "QUOTED" | "OUT_OF_RANGE" | "UNKNOWN";
  town: string | null;
  distanceMeters: number | null;
  feeCents: number | null;
  quote: string | null;
};

// A POST so the address stays out of URLs; it changes nothing and has its own per-connection limit.
export const readDeliveryQuote = (slug: string, address: string, signal: AbortSignal) =>
  publicWrite<DeliveryQuote>(`${linkPath(slug)}/delivery-quote`, { address }, signal);

// 404 COUPON_INVALID for a code that doesn't exist or no longer works; limited per connection.
export const readCoupon = (slug: string, code: string, signal: AbortSignal) =>
  publicRequest<CouponPreview>(`${linkPath(slug)}/coupons/${encodeURIComponent(code)}`, {
    signal,
  });

export const submitOnlineRequest = (
  slug: string,
  intent: OnlineIntent,
  signal: AbortSignal,
  turnstileToken: string | null = null,
) =>
  publicWrite<OnlineSubmission>(
    `${linkPath(slug)}/requests`,
    { ...submissionBody(intent), turnstileToken },
    signal,
  );

// Recovery after an unknown result: GET only, by the request ID this tab saved before sending.
export const readSubmission = (slug: string, clientRequestId: string, signal: AbortSignal) =>
  publicRequest<OnlineSubmission>(
    `${linkPath(slug)}/requests/by-client-id/${encodeURIComponent(clientRequestId)}`,
    { signal },
  );

// The return from Stripe, and the way to continue paying: Stripe's payment page while the order still
// awaits its payment, otherwise null. Checking also records a hold Stripe has already placed, which
// the webhook may not have delivered yet; repeating it changes nothing.
export const checkPayment = (token: string, signal: AbortSignal) =>
  publicWrite<{ paymentUrl: string | null }>(
    `/api/public/online-orders/${encodeURIComponent(token)}/payment-check`,
    {},
    signal,
  );

export const readOnlineOrder = (token: string, signal?: AbortSignal) =>
  publicRequest<OnlineOrder>(`/api/public/online-orders/${encodeURIComponent(token)}`, { signal });

// Every 10 seconds while the page is visible and online (React Query pauses in the background and
// offline), until the order has ended and its hold or refund is settled. Null means the link is unknown
// or no longer valid.
export const onlineOrderQuery = (token: string) =>
  queryOptions({
    queryKey: onlineOrderKey(token),
    refetchInterval: (
      query: Query<OnlineOrder | null, Error, OnlineOrder | null, OnlineOrderKey>,
    ) => {
      const data = query.state.data;
      return data === null || (data && orderEnded(data) && !paymentSettling(data)) ? false : 10_000;
    },
    queryFn: async ({ signal }): Promise<OnlineOrder | null> => {
      try {
        return await readOnlineOrder(token, signal);
      } catch (error) {
        if (error instanceof ApiError && error.code === "ONLINE_ORDER_NOT_FOUND") return null;
        throw error;
      }
    },
  });
