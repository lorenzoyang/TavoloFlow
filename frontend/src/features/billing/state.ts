import { isUuid } from "../../lib/ids.ts";
import type { OnlineTicket, SessionNaming } from "../../lib/session-label.ts";
import type { CouponDiscount } from "../online-order/api.ts";

export type CloseKind = "PAID" | "EMPTY" | "VOIDED" | "NO_SHOW";
// TableId and tableLabel belong to dine-in; online carries the accepted order's ticket and phone.
export type BillSummary = SessionNaming & {
  sessionId: string;
  tableId: string | null;
  online:
    | (OnlineTicket & {
        customerPhone: string | null;
        deliveryAddress: string | null;
        deliveryNotes: string | null;
        // The coupon used at checkout; the total already takes its discount off the dishes.
        coupon: CouponDiscount | null;
        // Paid online: captured on acceptance, when it equalled the bill; nothing is left to collect.
        // refundCents is set at closure (the payment less the final bill, 0 for none) and refundedAt
        // once Stripe has made the refund.
        payment: {
          paidCents: number;
          refundCents: number | null;
          refundedAt: string | null;
        } | null;
      })
    | null;
  status: "ACTIVE" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
  closeReason: CloseKind | null;
  // Delivery only; the total includes it while any dish is not cancelled.
  deliveryFeeCents: number | null;
  billVersion: number;
  orderCount: number;
  itemCount: number;
  newItemCount: number;
  cancelledItemCount: number;
  totalAmountCents: number;
};
export type Confirmation = { kind: CloseKind; bill: BillSummary };
export type PendingClosure = { sessionId: string; kind: CloseKind };
export const closureKey = (restaurantId: string, userId: string) =>
  `tavoloflow:billing:${restaurantId}:${userId}`;
export const closeBadges = {
  PAID: "success",
  EMPTY: "outline",
  VOIDED: "outline",
  NO_SHOW: "outline",
} as const;
const closeKinds: readonly unknown[] = ["PAID", "EMPTY", "VOIDED", "NO_SHOW"];
const isCloseKind = (value: unknown): value is CloseKind => closeKinds.includes(value);

export function closureKind(bill: BillSummary, role: "OWNER" | "STAFF"): CloseKind | null {
  if (bill.status !== "ACTIVE" || bill.newItemCount > 0) return null;
  if (bill.orderCount === 0 && bill.totalAmountCents === 0) return "EMPTY";
  if (
    bill.orderCount > 0 &&
    bill.itemCount > 0 &&
    bill.cancelledItemCount === bill.itemCount &&
    bill.totalAmountCents === 0
  )
    return "VOIDED";
  return role === "OWNER" && bill.totalAmountCents > 0 ? "PAID" : null;
}

// The owner's second choice for an online order that would be paid: the customer never collected it.
// The server records the uncollected amount, with the same conditions as PAID.
export function noShowAllowed(bill: BillSummary, role: "OWNER" | "STAFF") {
  return bill.channel !== "DINE_IN" && closureKind(bill, role) === "PAID";
}

// How a closure is worded, from the closure, the channel and whether the customer paid online. Online
// orders are worded for a customer who collects or receives a delivery, who never came or refused it,
// or who was told nothing will come; paid online, nothing is left to collect, and a customer who never
// came gets back only what the restaurant cancelled. VOIDED and EMPTY share the zero-bill wording; a
// zero bill paid online closes by refunding everything.
export type ClosureCopy =
  | "paid"
  | "onlinePaid"
  | "delivered"
  | "prepaid"
  | "prepaidDelivered"
  | "noShow"
  | "prepaidNoShow"
  | "notDelivered"
  | "prepaidNotDelivered"
  | "zero"
  | "onlineZero"
  | "prepaidZero";
export function closureCopy(
  kind: CloseKind,
  bill: Pick<BillSummary, "channel" | "online">,
): ClosureCopy {
  const delivery = bill.channel === "DELIVERY";
  const prepaid = !!bill.online?.payment;
  if (kind === "NO_SHOW")
    return delivery
      ? prepaid
        ? "prepaidNotDelivered"
        : "notDelivered"
      : prepaid
        ? "prepaidNoShow"
        : "noShow";
  if (kind === "PAID") {
    if (prepaid) return delivery ? "prepaidDelivered" : "prepaid";
    if (delivery) return "delivered";
    return bill.online ? "onlinePaid" : "paid";
  }
  if (prepaid) return "prepaidZero";
  return bill.online ? "onlineZero" : "zero";
}

// A bill's parts: the dishes, an online coupon's discount on them, and a delivery fee, which stops
// counting once every dish is cancelled (the server's SessionSummaries rule). Null fee for every other
// channel; no coupon means no discount.
export function billAmounts(
  bill: Pick<
    BillSummary,
    "deliveryFeeCents" | "itemCount" | "cancelledItemCount" | "totalAmountCents" | "online"
  >,
) {
  const fee = bill.deliveryFeeCents;
  const feeCounted = fee !== null && bill.cancelledItemCount < bill.itemCount;
  const coupon = bill.online?.coupon ?? null;
  const discount = coupon?.discountCents ?? 0;
  return {
    fee,
    feeCounted,
    coupon,
    discount,
    items: bill.totalAmountCents - (feeCounted ? fee : 0) + discount,
  };
}

// OWNER corrects an active delivery's fee before closing it, unless the customer paid it online.
export const canEditDeliveryFee = (bill: BillSummary, role: "OWNER" | "STAFF") =>
  role === "OWNER" &&
  bill.status === "ACTIVE" &&
  bill.channel === "DELIVERY" &&
  !bill.online?.payment;

// What a bill paid online gives back: every closure refunds the payment less the final bill, so the
// dishes the restaurant cancelled (everything, when voided). Before closure, what closing now would
// refund; null for a bill not paid online.
export function refundOnClose(bill: BillSummary) {
  const payment = bill.online?.payment;
  if (!payment) return null;
  return payment.refundCents ?? Math.max(payment.paidCents - bill.totalAmountCents, 0);
}

// Where a bill paid online leaves the money once closed, so its confirmation needs no amount to check:
// what the customer paid, what goes back to them and what the restaurant keeps. Null for a bill not paid
// online.
export function prepaidLedger(bill: BillSummary) {
  const payment = bill.online?.payment;
  if (!payment) return null;
  const refund = refundOnClose(bill) ?? 0;
  return { paid: payment.paidCents, refund, kept: payment.paidCents - refund };
}

// What a closed bill's recorded amount was: money received (collected, or paid online and kept by a
// no-show), a receivable never collected (an offline no-show), or only the bill (a zero closure).
export function closedAmountKind(
  bill: Pick<BillSummary, "closeReason" | "online">,
): "received" | "notReceived" | "bill" {
  if (bill.closeReason === "PAID") return "received";
  if (bill.closeReason === "NO_SHOW") return bill.online?.payment ? "received" : "notReceived";
  return "bill";
}

// A closed bill's refund: refunding until Stripe has made it, then refunded; null with nothing to give
// back or before closure.
export function refundState(bill: BillSummary) {
  const payment = bill.online?.payment;
  if (!payment?.refundCents) return null;
  return payment.refundedAt ? "refunded" : "refunding";
}

// What the bill would ask for with another fee; the coupon never applies to the fee.
export function totalWithFee(bill: BillSummary, fee: number) {
  const { items, discount } = billAmounts(bill);
  return bill.cancelledItemCount < bill.itemCount ? items - discount + fee : 0;
}

// The fee write carries the bill version it was read at; that version is its only duplicate guard, so
// nothing is persisted and an unknown result is checked by rereading the bill.
export function deliveryFeeRequest(bill: BillSummary, deliveryFeeCents: number) {
  return {
    path: `/api/owner/sessions/${bill.sessionId}/delivery-fee`,
    body: { expectedBillVersion: bill.billVersion, deliveryFeeCents },
  };
}

export function confirmationChanged(confirmation: Confirmation, bill: BillSummary) {
  const previous = confirmation.bill;
  return (
    previous.sessionId !== bill.sessionId ||
    bill.status !== "ACTIVE" ||
    previous.billVersion !== bill.billVersion ||
    previous.totalAmountCents !== bill.totalAmountCents ||
    previous.newItemCount !== bill.newItemCount ||
    previous.orderCount !== bill.orderCount ||
    previous.itemCount !== bill.itemCount ||
    previous.cancelledItemCount !== bill.cancelledItemCount
  );
}

export function readClosures(raw: string | null): PendingClosure[] {
  try {
    const rows: unknown = JSON.parse(raw ?? "null");
    if (!Array.isArray(rows)) return [];
    const result: PendingClosure[] = [];
    for (const row of rows) {
      if (
        row &&
        isUuid(row.sessionId) &&
        isCloseKind(row.kind) &&
        !result.some((x) => x.sessionId === row.sessionId)
      )
        result.push({ sessionId: row.sessionId, kind: row.kind });
    }
    return result;
  } catch {
    return [];
  }
}

export function closureRequest(confirmation: Confirmation) {
  const { bill, kind } = confirmation;
  const path = {
    PAID: `/api/owner/sessions/${bill.sessionId}/checkout`,
    NO_SHOW: `/api/owner/sessions/${bill.sessionId}/close-no-show`,
    EMPTY: `/api/staff/sessions/${bill.sessionId}/close-empty`,
    VOIDED: `/api/staff/sessions/${bill.sessionId}/close-void`,
  }[kind];
  const confirmed =
    kind === "PAID"
      ? {}
      : kind === "NO_SHOW"
        ? { noShowConfirmed: true }
        : { guestsLeftConfirmed: true };
  return {
    path,
    body: {
      expectedBillVersion: bill.billVersion,
      confirmedTotalCents: bill.totalAmountCents,
      ...confirmed,
    },
  };
}

// Recovery has no write body: the only possible automatic operation is a read of the original visit.
export const recoveryPath = (action: PendingClosure) => `/api/staff/sessions/${action.sessionId}`;

export type HistoryFilters = {
  fromDate?: string;
  toDate?: string;
  tableLabel?: string;
  closeReason?: CloseKind;
};
type BillingSearch = { sessionId?: string };
export type HistorySearch = BillingSearch & HistoryFilters;
export function billingSearch(search: Record<string, unknown>): BillingSearch {
  return { sessionId: isUuid(search.sessionId) ? search.sessionId : undefined };
}
// The history's quick date ranges; today is the restaurant's local date and every range ends on it or
// before. Today itself sends no dates: the server then follows the day past midnight.
export const HISTORY_RANGES = ["TODAY", "YESTERDAY", "WEEK", "MONTH"] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];
type HistoryDates = Pick<HistoryFilters, "fromDate" | "toDate">;
export function historyDates(range: HistoryRange, today: string): HistoryDates {
  const daysAgo = (days: number) => {
    const date = new Date(`${today}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString().slice(0, 10);
  };
  if (range === "YESTERDAY") return { fromDate: daysAgo(1), toDate: daysAgo(1) };
  if (range === "WEEK") return { fromDate: daysAgo(6), toDate: today };
  if (range === "MONTH") return { fromDate: `${today.slice(0, 8)}01`, toDate: today };
  return {};
}

// The range a search shows, or null for other dates. Early in a month two ranges can cover the same
// days, so the one picked last wins while it still fits.
export function historyRange(
  dates: HistoryDates,
  today: string,
  picked: HistoryRange | null,
): HistoryRange | null {
  const fits = (range: HistoryRange) => {
    const { fromDate = today, toDate = today } = historyDates(range, today);
    return (dates.fromDate ?? today) === fromDate && (dates.toDate ?? today) === toDate;
  };
  if (picked && fits(picked)) return picked;
  return HISTORY_RANGES.find(fits) ?? null;
}

export function historySearch(search: Record<string, unknown>): HistorySearch {
  const date = (v: unknown) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
  return {
    ...billingSearch(search),
    fromDate: date(search.fromDate),
    toDate: date(search.toDate),
    tableLabel:
      typeof search.tableLabel === "string"
        ? search.tableLabel.trim().slice(0, 50) || undefined
        : undefined,
    closeReason: isCloseKind(search.closeReason) ? search.closeReason : undefined,
  };
}
