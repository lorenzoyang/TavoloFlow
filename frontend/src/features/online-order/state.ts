// Pure online ordering rules for customers, node-tested: the tab's cart and its pending submission,
// the checkout form, the remembered status link and what the status page says.
import type {
  CouponPreview,
  DeliveryQuote,
  OnlineMenu,
  OnlineOrder,
  OnlineOrderingContext,
  OnlineSubmission,
  OnlineStatus,
  PickupCalendar,
} from "./api.ts";
import { isLanguage, type Language } from "../../lib/language.ts";
import { isUuid } from "../../lib/ids.ts";
import {
  deliveryFeeForTier,
  deliveryFeeFits,
  normalizeCouponCode,
  normalizePhone,
  validCouponPercent,
  type DeliveryTier,
} from "../online/state.ts";
import {
  CartError,
  cartKey,
  intentItems,
  restoreLines,
  totalCents,
  validateCart,
  type CartLine,
  type OrderLineInput,
} from "../orders/state.ts";

export type Fulfillment = "PICKUP" | "DELIVERY";
export type PaymentMethod = "OFFLINE" | "ONLINE";

// What the tab sends (submissionBody); saved and read back before the POST, so a lost result is
// recovered by GET. The address and notes are delivery only and null for pickup. The coupon carries the
// percentage the customer saw, which the server checks like a line's expected price; null without one.
// The delivery quote is the signed distance and the fee the customer saw for this address, null when
// the restaurant confirms the fee; its town and distance stay in the tab, so freeing an unpaid intent
// can refill checkout without a new lookup (checkoutFormFromIntent). An online payment also carries
// the customer's language, which the payment page speaks; null when paying the restaurant.
export type OnlineIntent = {
  clientRequestId: string;
  fulfillment: Fulfillment;
  customerName: string;
  customerPhone: string;
  requestedPickupAt?: string;
  deliveryAddress: string | null;
  deliveryNotes: string | null;
  items: OrderLineInput[];
  coupon: CouponPreview | null;
  deliveryQuote: {
    quote: string;
    feeCents: number;
    town: string | null;
    distanceMeters: number | null;
  } | null;
  paymentMethod: PaymentMethod;
  language: Language | null;
};

// The online cart of one restaurant in this tab. A pending submission freezes the lines. Version 4:
// lines carry the dish's sale price and the pending intent its coupon, delivery quote (with its town
// and distance) and payment method; other versions are damaged.
export type OnlineCart = {
  version: 4;
  restaurantId: string;
  lines: CartLine[];
  pending: OnlineIntent | null;
};

// Beside the QR carts (tavoloflow:cart:{restaurantId}:{tableId}), never sharing one with them.
export const onlineCartKey = (restaurantId: string) => cartKey(restaurantId, "online");

export const emptyOnlineCart = (restaurantId: string): OnlineCart => ({
  version: 4,
  restaurantId,
  lines: [],
  pending: null,
});

export const MAX_NAME_LENGTH = 30;
export const MAX_ADDRESS_LENGTH = 200;
export const MAX_DELIVERY_NOTES_LENGTH = 100;

// coupon is the code the restaurant confirmed at checkout (readCoupon), not what is being typed.
// quote is the server's answer for the address it was asked about, which counts only while the
// address is still the same (currentQuote). payment is the customer's own choice, null until made.
export type CheckoutForm = {
  fulfillment: Fulfillment;
  payment: PaymentMethod | null;
  pickupDate?: string;
  pickupTime?: string;
  name: string;
  phone: string;
  address: string;
  notes: string;
  coupon: CouponPreview | null;
  quote: AddressQuote | null;
};
export type AddressQuote = DeliveryQuote & { address: string };
export type CheckoutProblem = "name" | "phone" | "address" | "notes";

export const emptyCheckoutForm: CheckoutForm = {
  fulfillment: "PICKUP",
  payment: null,
  name: "",
  phone: "",
  address: "",
  notes: "",
  coupon: null,
  quote: null,
};

export function pickupTimeIssue(
  form: CheckoutForm,
  offeredTimes: string[] | null,
  refusedTime?: string,
) {
  if (form.fulfillment !== "PICKUP") return null;
  if (form.pickupTime)
    return form.pickupTime === refusedTime || !offeredTimes?.includes(form.pickupTime)
      ? "unavailable"
      : null;
  return form.pickupDate ? "missing" : null;
}

// Outside the hours only a scheduled pickup can be ordered (SCHEDULED_ONLY): delivery and "as soon as
// possible" give way to the first day offered, where the customer still picks the time. A form that
// already schedules a pickup comes back unchanged, so it can run on every refresh.
export function scheduledOnlyForm(
  form: CheckoutForm,
  calendar: PickupCalendar | null,
): CheckoutForm {
  if (form.fulfillment === "PICKUP" && (form.pickupDate || form.pickupTime)) return form;
  const date = calendar?.days[0]?.date;
  if (!date) return form;
  return { ...form, fulfillment: "PICKUP", pickupDate: date, pickupTime: undefined };
}

// A rejected time can still be in the menu snapshot while its replacement is loading.
export function omitRefusedPickupTime(calendar: PickupCalendar | null, refusedTime?: string) {
  if (!calendar || !refusedTime) return calendar;
  const days = calendar.days.flatMap((day) => {
    const periods = day.periods
      .map((times) => times.filter((time) => time !== refusedTime))
      .filter((times) => times.length > 0);
    return periods.length ? [{ ...day, periods }] : [];
  });
  return { ...calendar, days };
}

// How many of a slot's pickup times show before "More times": a long slot of quarter hours would
// otherwise push the contact fields screens away. A slot with only a few more stays whole, and so does
// one whose chosen time is further on, so the choice is always in view.
export const PICKUP_TIMES_SHOWN = 8;
const PICKUP_TIMES_FOLDED_ABOVE = 12;

export function shownPickupTimes(times: string[], selected: string | undefined, expanded: boolean) {
  const whole =
    expanded ||
    times.length <= PICKUP_TIMES_FOLDED_ABOVE ||
    (selected !== undefined && times.indexOf(selected) >= PICKUP_TIMES_SHOWN);
  return whole
    ? { shown: times, hidden: 0 }
    : { shown: times.slice(0, PICKUP_TIMES_SHOWN), hidden: times.length - PICKUP_TIMES_SHOWN };
}

// The server's rounding (OnlineCoupons.DiscountCents): the percentage of the dishes, down to the cent.
export const couponDiscountCents = (itemsCents: number, percentOff: number) =>
  Number((BigInt(itemsCents) * BigInt(percentOff)) / 100n);

type QuoteForm = Pick<CheckoutForm, "fulfillment" | "address" | "quote">;

// The fee lookup for the address now in the form; null when there is none or the address changed.
// The quote was asked for with the trimmed text the order sends, which the server binds it to, so
// any other change, spacing included, needs a new lookup.
export const currentQuote = (form: Pick<CheckoutForm, "address" | "quote">) =>
  form.quote && form.quote.address === form.address.trim() ? form.quote : null;

// What checkout says about the delivery fee for this address: the answer while automatic quotes
// apply, or "lookup" until it is asked for; without them "manual" (the restaurant confirms the fee).
// A fee already quoted stays either way, since the amounts and the order carry it.
export type FeeStatus = "manual" | "lookup" | DeliveryQuote["result"];
export function feeStatus(form: QuoteForm, autoQuote: boolean): FeeStatus {
  const result = currentQuote(form)?.result;
  if (result === "QUOTED") return result;
  return autoQuote ? (result ?? "lookup") : "manual";
}

// How customers may pay, the server's OnlinePaymentOptions: offline only, online only, or either,
// where a scheduled pickup must be paid online while the restaurant asks for it. An online payment
// holds exactly what acceptance charges, so a delivery whose fee the restaurant still has to confirm
// cannot be paid online. Until the fee is asked for, a delivery counts as priceable: the button asks
// for it first. Both methods come in the order checkout lists them; none means delivery cannot be paid.
export function paymentOptions(
  payment: OnlineMenu["payment"],
  form: QuoteForm & Pick<CheckoutForm, "pickupDate" | "pickupTime">,
  fee: FeeStatus,
): PaymentMethod[] {
  const unpriced = form.fulfillment === "DELIVERY" && fee !== "QUOTED" && fee !== "lookup";
  const scheduled = form.fulfillment === "PICKUP" && !!(form.pickupDate || form.pickupTime);
  const offline =
    payment.mode === "OFFLINE_ONLY" ||
    (payment.mode === "EITHER" && !(scheduled && payment.prepayScheduledPickup));
  const online = payment.mode !== "OFFLINE_ONLY" && !unpriced;
  return [...(offline ? ["OFFLINE" as const] : []), ...(online ? ["ONLINE" as const] : [])];
}

// The method the order will use: the only one offered, or the customer's choice among two, which is
// never made for them ("choose" until they pick); null when none is offered.
export function paymentChoice(
  options: readonly PaymentMethod[],
  chosen: PaymentMethod | null,
): PaymentMethod | "choose" | null {
  if (options.length === 0) return null;
  if (options.length === 1) return options[0];
  return chosen && options.includes(chosen) ? chosen : "choose";
}

// The signed distance for the current address and the final fee shown, or null; with the town and
// distance checkout shows.
function intentQuote(form: QuoteForm, finalFeeCents?: number): OnlineIntent["deliveryQuote"] {
  const quote = form.fulfillment === "DELIVERY" ? currentQuote(form) : null;
  return quote?.result === "QUOTED" && quote.quote && quote.feeCents !== null
    ? {
        quote: quote.quote,
        feeCents: finalFeeCents ?? quote.feeCents,
        town: quote.town,
        distanceMeters: quote.distanceMeters,
      }
    : null;
}

// The checkout panel and mobile bar share these amounts. A pending intent keeps its own coupon and
// delivery fee, including none; a form's coupon and quoted fee count only while reviewing the order.
// totalCents is the dishes after the coupon, which the delivery minimum compares; payableCents adds
// the quoted fee.
export function onlineCartAmounts(
  cart: OnlineCart,
  review: OnlineCart | null,
  form: Pick<CheckoutForm, "coupon"> & QuoteForm,
  tier: DeliveryTier | null = null,
) {
  const itemsCents = totalCents(review?.lines ?? cart.lines);
  const coupon = cart.pending ? cart.pending.coupon : review ? form.coupon : null;
  const discountCents = coupon ? couponDiscountCents(itemsCents, coupon.percentOff) : 0;
  const total = itemsCents - discountCents;
  const deliveryFeeCents = cart.pending
    ? (cart.pending.deliveryQuote?.feeCents ?? null)
    : review && tier && form.fulfillment === "DELIVERY"
      ? deliveryFeeForTier(tier, total)
      : null;
  return {
    itemsCents,
    coupon,
    discountCents,
    totalCents: total,
    deliveryFeeCents,
    payableCents: deliveryFeeFits(itemsCents, deliveryFeeCents ?? 0)
      ? total + (deliveryFeeCents ?? 0)
      : null,
  };
}

export function quotedDeliveryTier(form: QuoteForm, tiers: readonly DeliveryTier[]) {
  const quote = form.fulfillment === "DELIVERY" ? currentQuote(form) : null;
  const meters = quote?.distanceMeters;
  return quote?.result === "QUOTED" && meters != null
    ? (tiers.find((tier) => meters <= tier.maxMeters) ?? null)
    : null;
}

// The lowest minimum order of the bands, or null when there are no bands or some band has none.
function lowestMinOrderCents(tiers: readonly DeliveryTier[]) {
  const minimums = tiers.map((tier) => tier.minOrderCents);
  return minimums.length && minimums.every((cents) => cents != null)
    ? Math.min(...(minimums as number[]))
    : null;
}

// The minimum a delivery order must reach, the server's OnlineDelivery.MinOrderCents: the quoted
// band's; before a quote, or without one, the lowest any band asks, none when some band asks none. The
// band of an order without a quote is only known on acceptance, where staff see whether it falls short.
export const deliveryMinOrderCents = (
  tiers: readonly DeliveryTier[],
  quotedTier: DeliveryTier | null,
) => (quotedTier ? quotedTier.minOrderCents : lowestMinOrderCents(tiers));

// What the delivery choice says about the minimum: the one amount when every band asks the same, the
// lowest with "from" when they differ; null when some band asks none, since an order there may be lower.
export function deliveryMinimumLabel(tiers: readonly DeliveryTier[]) {
  const cents = lowestMinOrderCents(tiers);
  return cents === null
    ? null
    : { cents, varies: tiers.some((tier) => tier.minOrderCents !== cents) };
}

// How much a delivery order still lacks to reach the minimum: 0 when it does or there is none. Pass
// onlineCartAmounts' total: during checkout it is the dishes after the coupon, which the server compares
// (OnlineDelivery.DiscountedItemsCents); the fee never counts.
export const deliveryShortfallCents = (totalCents: number, minOrderCents: number | null) =>
  minOrderCents === null ? 0 : Math.max(0, minOrderCents - totalCents);

const validQuote = (quote: OnlineIntent["deliveryQuote"]) =>
  quote === null ||
  (typeof quote.quote === "string" &&
    quote.quote.length > 0 &&
    quote.quote.length <= 4096 &&
    Number.isSafeInteger(quote.feeCents) &&
    quote.feeCents >= 0 &&
    (quote.town === null || (typeof quote.town === "string" && quote.town.length > 0)) &&
    (quote.distanceMeters === null ||
      (Number.isSafeInteger(quote.distanceMeters) && quote.distanceMeters > 0)));

const validCoupon = (coupon: CouponPreview | null) =>
  coupon === null ||
  (normalizeCouponCode(coupon.code) === coupon.code && validCouponPercent(coupon.percentOff));

// The checkout fields in the order they appear: a delivery asks for the address first, right under
// the choice that opens it, because the address decides whether and for how much the restaurant
// delivers; the contact details follow.
export const checkoutFields = (fulfillment: Fulfillment): CheckoutProblem[] =>
  fulfillment === "DELIVERY" ? ["address", "notes", "name", "phone"] : ["name", "phone"];

// Where Enter moves from a field: the next one, or null on the last (which closes the keyboard).
// Enter never places the order.
export function nextCheckoutField(
  fulfillment: Fulfillment,
  field: CheckoutProblem,
): CheckoutProblem | null {
  const fields = checkoutFields(fulfillment);
  const index = fields.indexOf(field);
  return index >= 0 && index < fields.length - 1 ? fields[index + 1] : null;
}

// The server's rules: a trimmed name of 1-30 characters and the shared phone rule; delivery also needs
// an address of 1-200 characters and takes optional notes of up to 100. Pickup ignores both. The
// problems come in the fields' order, so the first one is where checkout puts the focus.
export function checkoutProblems(form: CheckoutForm): CheckoutProblem[] {
  const name = form.name.trim();
  const address = form.address.trim();
  const delivery = form.fulfillment === "DELIVERY";
  const problems = new Set<CheckoutProblem>([
    ...(name.length < 1 || name.length > MAX_NAME_LENGTH ? (["name"] as const) : []),
    ...(normalizePhone(form.phone) === null ? (["phone"] as const) : []),
    ...(delivery && (address.length < 1 || address.length > MAX_ADDRESS_LENGTH)
      ? (["address"] as const)
      : []),
    ...(delivery && form.notes.trim().length > MAX_DELIVERY_NOTES_LENGTH
      ? (["notes"] as const)
      : []),
  ]);
  return checkoutFields(form.fulfillment).filter((field) => problems.has(field));
}

// The lowest and highest band fee and the farthest distance, for the one-line summary checkout shows
// before an automatic quote; null without bands.
export function feeRange(tiers: readonly { maxMeters: number; feeCents: number }[]) {
  if (!tiers.length) return null;
  const fees = tiers.map((tier) => tier.feeCents);
  return {
    minCents: Math.min(...fees),
    maxCents: Math.max(...fees),
    maxMeters: Math.max(...tiers.map((tier) => tier.maxMeters)),
  };
}

// The menu and cart only need the restaurant status. Once in checkout, a poll can
// also disallow the chosen fulfillment. Keep that choice until the customer changes it.
const closedMessages = {
  BUSY: "busy",
  PAUSED: "paused",
  CLOSED_HOURS: "closed",
  NOT_OFFERED: "notOffered",
  SUSPENDED: "suspended",
} as const satisfies Record<Exclude<OnlineStatus, "OPEN" | "SCHEDULED_ONLY">, string>;

type OrderingIssue = (typeof closedMessages)[keyof typeof closedMessages] | "deliveryOff";

export function orderingIssue(
  menu: { status: OnlineStatus; restaurant: { deliveryEnabled: boolean } },
  fulfillment?: Fulfillment,
): OrderingIssue | null {
  if (menu.status !== "OPEN" && menu.status !== "SCHEDULED_ONLY")
    return closedMessages[menu.status];
  if (
    fulfillment === "DELIVERY" &&
    (!menu.restaurant.deliveryEnabled || menu.status === "SCHEDULED_ONLY")
  )
    return "deliveryOff";
  return null;
}

// Why "Place order" cannot be tapped now, shown right above it; null when it can. The first reason
// wins: the browser must be live, the context known and ordering open. The address must be in range
// and the dishes must reach the minimum. While the fee still has to be asked for, the same button asks
// for it, so nothing else blocks. A restaurant taking only online payments cannot take a delivery
// whose fee it confirms itself (paymentOptions offers nothing). A fee that has just appeared holds the
// button for a moment, so a repeated tap cannot place the order before the customer has seen it; then
// the security check.
export type CheckoutBlock =
  | "offline"
  | "context"
  | "unavailable"
  | "outOfRange"
  | "minOrder"
  | "amount"
  | "onlinePaymentNeedsFee"
  | "settling"
  | "verifying";
export function checkoutBlock(state: {
  live: boolean;
  contextReady: boolean;
  availabilityIssue: OrderingIssue | null;
  fee: FeeStatus;
  shortfallCents: number;
  amountTooLarge: boolean;
  noPaymentMethod: boolean;
  settling: boolean;
  verifying: boolean;
}): CheckoutBlock | null {
  if (!state.live) return "offline";
  if (!state.contextReady) return "context";
  if (state.availabilityIssue) return "unavailable";
  if (state.fee === "OUT_OF_RANGE") return "outOfRange";
  if (state.shortfallCents > 0) return "minOrder";
  if (state.amountTooLarge) return "amount";
  if (state.fee === "lookup") return null;
  if (state.noPaymentMethod) return "onlinePaymentNeedsFee";
  if (state.settling) return "settling";
  if (state.verifying) return "verifying";
  return null;
}

// The restaurant's delivery note in the customer's language, falling back like dish descriptions:
// the restaurant's default language, then Italian, Chinese and English.
export function deliveryNote(
  restaurant: Pick<
    OnlineMenu["restaurant"],
    "defaultLanguage" | "deliveryNoteZh" | "deliveryNoteIt" | "deliveryNoteEn"
  >,
  language: Language,
): { text: string; language: Language } | null {
  const notes = {
    zh: restaurant.deliveryNoteZh,
    it: restaurant.deliveryNoteIt,
    en: restaurant.deliveryNoteEn,
  };
  const order = new Set<Language>([language, restaurant.defaultLanguage, "it", "zh", "en"]);
  for (const key of order) {
    const text = notes[key]?.trim();
    if (text) return { text, language: key };
  }
  return null;
}

// payment is the method paymentChoice settled on; language is the page's, for the payment page.
export function createOnlineIntent(
  cart: OnlineCart,
  form: CheckoutForm,
  requestId: string,
  payment: { method: PaymentMethod; language: Language },
  finalDeliveryFeeCents?: number,
): OnlineIntent {
  const intent = checkoutIntent(cart, form, requestId, payment, finalDeliveryFeeCents);
  if (
    intent.deliveryQuote &&
    !deliveryFeeFits(totalCents(cart.lines), intent.deliveryQuote.feeCents)
  )
    throw new CartError("amount");
  return intent;
}

// Older tabs can already have submitted a quote above the limit. Restore its original ID and
// body for lookup, even though a new checkout with these amounts is refused.
function checkoutIntent(
  cart: OnlineCart,
  form: CheckoutForm,
  requestId: string,
  payment: { method: PaymentMethod; language: Language | null },
  finalDeliveryFeeCents?: number,
): OnlineIntent {
  validateCart(cart);
  const phone = normalizePhone(form.phone);
  if (!cart.lines.length || cart.pending || !isUuid(requestId) || !phone)
    throw new CartError("limits");
  if (form.fulfillment !== "PICKUP" && form.fulfillment !== "DELIVERY")
    throw new CartError("limits");
  if (checkoutProblems(form).length || !validCoupon(form.coupon)) throw new CartError("limits");
  const deliveryQuote = intentQuote(form, finalDeliveryFeeCents);
  if (!validQuote(deliveryQuote)) throw new CartError("limits");
  const delivery = form.fulfillment === "DELIVERY";
  if (form.pickupDate && !form.pickupTime) throw new CartError("limits");
  if (form.pickupTime !== undefined && (delivery || !validTime(form.pickupTime)))
    throw new CartError("limits");
  const online = payment.method === "ONLINE";
  if (!online && payment.method !== "OFFLINE") throw new CartError("limits");
  if (online && !isLanguage(payment.language)) throw new CartError("limits");
  return {
    ...(form.pickupTime ? { requestedPickupAt: form.pickupTime } : {}),
    clientRequestId: requestId,
    fulfillment: form.fulfillment,
    customerName: form.name.trim(),
    customerPhone: phone,
    deliveryAddress: delivery ? form.address.trim() : null,
    deliveryNotes: delivery ? form.notes.trim() || null : null,
    items: intentItems(cart.lines),
    coupon: form.coupon && { code: form.coupon.code, percentOff: form.coupon.percentOff },
    deliveryQuote,
    paymentMethod: payment.method,
    language: online ? payment.language : null,
  };
}

// The request body: the intent without its quote's town and distance, which only checkout shows (the
// server refuses fields it does not know).
export function submissionBody({ deliveryQuote, ...intent }: OnlineIntent) {
  return {
    ...intent,
    deliveryQuote: deliveryQuote && {
      quote: deliveryQuote.quote,
      feeCents: deliveryQuote.feeCents,
    },
  };
}

// The checkout form an intent was made from, so freeing an unpaid intent never makes the customer fill
// checkout again: the choices and contact details as sent, the coupon and the delivery quote, whose
// saved distance reprices the fee for changed dishes without a new lookup (its fee is the one the order
// sent, but checkout always prices from the distance and the current bands). The pickup date is the
// calendar day that still offers the saved time; a time no longer offered gets none, and checkout's
// pickupTimeIssue asks for another.
export function checkoutFormFromIntent(
  intent: OnlineIntent,
  calendar: PickupCalendar | null,
): CheckoutForm {
  const time = intent.requestedPickupAt;
  const date = time
    ? calendar?.days.find((day) => day.periods.some((times) => times.includes(time)))?.date
    : undefined;
  const address = intent.deliveryAddress ?? "";
  const quote = intent.deliveryQuote;
  return {
    fulfillment: intent.fulfillment,
    payment: intent.paymentMethod,
    ...(date ? { pickupDate: date } : {}),
    ...(time !== undefined ? { pickupTime: time } : {}),
    name: intent.customerName,
    phone: intent.customerPhone,
    address,
    notes: intent.deliveryNotes ?? "",
    coupon: intent.coupon,
    quote: quote && {
      address,
      result: "QUOTED",
      town: quote.town,
      distanceMeters: quote.distanceMeters,
      feeCents: quote.feeCents,
      quote: quote.quote,
    },
  };
}

const validTime = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

// Reads the tab's saved cart. A pending submission must match its frozen lines exactly: damaged data
// must never become a new submission.
export function restoreOnlineCart(raw: string | null, restaurantId: string): OnlineCart {
  if (raw === null) return emptyOnlineCart(restaurantId);
  try {
    const value = JSON.parse(raw) as OnlineCart;
    if (value.version !== 4 || value.restaurantId !== restaurantId) throw new Error();
    const cart: OnlineCart = validateCart({
      version: 4,
      restaurantId,
      lines: restoreLines(value.lines),
      pending: null,
    });
    if (value.pending !== null) {
      const p = value.pending;
      if (!p || !isUuid(p.clientRequestId)) throw new Error();
      const expected = checkoutIntent(cart, checkoutFormFromIntent(p, null), p.clientRequestId, {
        method: p.paymentMethod,
        language: p.language,
      });
      if (
        JSON.stringify(expected) !==
        JSON.stringify({
          ...(p.requestedPickupAt === undefined ? {} : { requestedPickupAt: p.requestedPickupAt }),
          clientRequestId: p.clientRequestId,
          fulfillment: p.fulfillment,
          customerName: p.customerName,
          customerPhone: p.customerPhone,
          deliveryAddress: p.deliveryAddress,
          deliveryNotes: p.deliveryNotes,
          items: p.items?.map((l) => ({
            menuItemId: l.menuItemId,
            quantity: l.quantity,
            expectedUnitPriceCents: l.expectedUnitPriceCents,
            remark: l.remark,
            optionIds: l.optionIds,
          })),
          coupon: p.coupon && { code: p.coupon.code, percentOff: p.coupon.percentOff },
          deliveryQuote: p.deliveryQuote && {
            quote: p.deliveryQuote.quote,
            feeCents: p.deliveryQuote.feeCents,
            town: p.deliveryQuote.town,
            distanceMeters: p.deliveryQuote.distanceMeters,
          },
          paymentMethod: p.paymentMethod,
          language: p.language,
        })
      )
        throw new Error();
      cart.pending = expected;
    }
    return cart;
  } catch {
    throw new CartError("damaged");
  }
}

type FailureDisposition = "editable" | "unknown";

// The server returns these only after its duplicate check, inside the transaction holding the restaurant's
// cross-day submission lock and the day's counter row: no request with that ID was stored, so a retry
// may free the cart too.
const rejectedAfterDuplicateCheck = [
  "MENU_CHANGED",
  "ONLINE_PICKUP_SLOT_CHANGED",
  "ONLINE_PAUSED",
  "ONLINE_CLOSED",
  "ONLINE_BUSY",
  "ONLINE_NOT_OFFERED",
  "SERVICE_SUSPENDED",
  "DELIVERY_NOT_OFFERED",
  "COUPON_INVALID",
  "DELIVERY_MIN_ORDER",
  "DELIVERY_QUOTE_INVALID",
  "DELIVERY_FEE_CHANGED",
  "DELIVERY_TOTAL_TOO_LARGE",
  "ONLINE_BROWSER_PENDING",
  "ONLINE_IP_WAITING_LIMIT",
  "PAYMENT_METHOD_NOT_ALLOWED",
];

// Whether a failed submission frees the cart. Any understood rejection of a first attempt does. After an
// unknown result, a retry frees it only on a rejection that proves the original was never stored; the
// others (format, link, CSRF, rate limit) come before the duplicate check, so the intent stays.
export function submissionFailure(
  status: number | null,
  code: string | null,
  wasUnknown: boolean,
): FailureDisposition {
  if (status === null || status >= 500) return "unknown";
  if (rejectedAfterDuplicateCheck.includes(code ?? "")) return "editable";
  if (wasUnknown) return "unknown";
  return [
    "VALIDATION_FAILED",
    "ONLINE_LINK_NOT_FOUND",
    "CSRF_VALIDATION_FAILED",
    "RATE_LIMITED",
    "ONLINE_BROWSER_REQUIRED",
    "ONLINE_VERIFICATION_FAILED",
  ].includes(code ?? "")
    ? "editable"
    : "unknown";
}

// Stripe's payment page, only over HTTPS: the tab leaves for it, so anything else is refused.
export function paymentPage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

// What a stored submission means for the tab. placed: offline, or the online hold is already placed,
// so the order is with the restaurant. pay: Stripe's payment page to open now (only a POST's answer
// carries it). unpaid: stored but not paid yet; the page is fetched when the customer continues.
// verifying: the page can no longer be offered, but settlement can still find a hold.
// lapsed: the payment page expired unpaid, so the request never reached the restaurant.
export type SubmissionOutcome = "placed" | "pay" | "unpaid" | "verifying" | "lapsed";
export function submissionOutcome(
  result: Pick<OnlineSubmission, "paymentStatus" | "paymentUrl" | "paymentVerifying">,
): SubmissionOutcome {
  if (result.paymentVerifying) return "verifying";
  if (result.paymentStatus === "AWAITING") return paymentPage(result.paymentUrl) ? "pay" : "unpaid";
  return result.paymentStatus === "LAPSED" ? "lapsed" : "placed";
}

// The unpaid order of this browser that the menu offers to finish paying (the ordering context's
// awaitingPayment): skip the cart's own and a page given up on in this tab. Once Stripe's
// outcome needs checking, show the warning even for a page the customer left.
export function otherUnpaidOrder(
  context: OnlineOrderingContext | undefined,
  skip: { own: string | undefined; released: string | null },
): OnlineSubmission | null {
  const unpaid = context?.awaitingPayment;
  if (!unpaid || context.pending) return null;
  if (unpaid.statusToken === skip.own) return null;
  return unpaid.statusToken === skip.released && !unpaid.paymentVerifying ? null : unpaid;
}

// The status link of the customer's latest order at a restaurant, kept on the device so reopening the
// menu can point back to an order still in progress.
export const orderTokenKey = (restaurantId: string) => `tavoloflow:online-order:${restaurantId}`;

// A browser conflict points to another order; it must never clear this cart as a successful submission.
export function existingSubmission(value: unknown): OnlineSubmission | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return typeof v.statusToken === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(v.statusToken) &&
    typeof v.number === "number" &&
    Number.isSafeInteger(v.number) &&
    v.number > 0 &&
    typeof v.expiresAt === "string" &&
    Number.isFinite(Date.parse(v.expiresAt))
    ? {
        statusToken: v.statusToken,
        number: v.number,
        expiresAt: v.expiresAt,
        ...(validTime(v.requestedPickupAt) ? { requestedPickupAt: v.requestedPickupAt } : {}),
      }
    : null;
}

export function readOrderToken(
  restaurantId: string,
  storage: Pick<Storage, "getItem">,
): string | null {
  try {
    const value = storage.getItem(orderTokenKey(restaurantId));
    return value && /^[A-Za-z0-9_-]{20,128}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveOrderToken(
  restaurantId: string,
  token: string,
  storage: Pick<Storage, "setItem">,
) {
  try {
    storage.setItem(orderTokenKey(restaurantId), token);
  } catch {
    /* Storage can be unavailable; the status page link still works. */
  }
}

// Another tab may already have saved a newer order. Keep its link and show it instead.
export function clearOrderToken(
  restaurantId: string,
  token: string,
  storage: Pick<Storage, "getItem" | "removeItem">,
): string | null {
  const current = readOrderToken(restaurantId, storage);
  if (current !== token) return current;
  try {
    storage.removeItem(orderTokenKey(restaurantId));
  } catch {
    /* Nothing to clear. */
  }
  return null;
}

const reservationKey = (restaurantId: string) => `tavoloflow:pickup-reservations:${restaurantId}`;

export function readReservations(
  restaurantId: string,
  storage: Pick<Storage, "getItem">,
): (OnlineSubmission & { requestedPickupAt: string })[] {
  try {
    const saved: unknown = JSON.parse(storage.getItem(reservationKey(restaurantId)) ?? "[]");
    return Array.isArray(saved)
      ? saved
          .map(existingSubmission)
          .filter(
            (order): order is OnlineSubmission & { requestedPickupAt: string } =>
              !!order?.requestedPickupAt,
          )
          .slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

// Only remove links the status endpoint has confirmed are gone. Read the current storage so a
// reservation saved by another tab since the list was opened is kept.
export function forgetReservations(
  restaurantId: string,
  tokens: readonly string[],
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  if (tokens.length === 0) return;
  try {
    const previous = readReservations(restaurantId, storage);
    const remaining = previous.filter((order) => !tokens.includes(order.statusToken));
    if (remaining.length !== previous.length)
      storage.setItem(reservationKey(restaurantId), JSON.stringify(remaining));
  } catch {
    // Results from the current read can still hide an invalid link.
  }
}

export function rememberOnlineOrder(
  restaurantId: string,
  order: OnlineSubmission,
  storage: Pick<Storage, "getItem" | "setItem">,
) {
  if (!order.requestedPickupAt) {
    saveOrderToken(restaurantId, order.statusToken, storage);
    return;
  }
  try {
    // Keep only the status link and its display fields, never a Checkout URL.
    const link = existingSubmission(order);
    if (!link?.requestedPickupAt) return;
    const previous = readReservations(restaurantId, storage);
    if (previous.some((item) => item.statusToken === link.statusToken)) return;
    storage.setItem(reservationKey(restaurantId), JSON.stringify([link, ...previous].slice(0, 5)));
  } catch {
    // The order page still has its direct URL.
  }
}

// What the status page shows, from the server's phase and, once accepted, the session and its dishes.
// The payment window can end before we learn whether a hold was placed.
export type OrderView =
  | "awaitingPayment"
  | "paymentVerifying"
  | "unpaid"
  | "waiting"
  | "expired"
  | "rejected"
  | "scheduled"
  | "accepted"
  | "preparing"
  | "ready"
  | "allCancelled"
  | "collected"
  | "closed";

type ViewInput = Pick<OnlineOrder, "phase" | "sessionStatus" | "closeReason" | "items"> &
  Partial<Pick<OnlineOrder, "awaitingPreparation" | "payment" | "paymentVerifying">> & {
    restaurant?: { dineInEnabled: boolean };
  };

export function orderView(order: ViewInput): OrderView {
  if (order.phase === "AWAITING_PAYMENT")
    return order.paymentVerifying ? "paymentVerifying" : "awaitingPayment";
  if (order.phase === "WAITING") return "waiting";
  if (order.phase === "EXPIRED") return order.payment?.authorized === false ? "unpaid" : "expired";
  if (order.phase === "REJECTED") return "rejected";
  if (order.closeReason === "AUTO_CLOSED") return "accepted";
  if (order.sessionStatus === "CLOSED")
    return order.closeReason === "PAID" ? "collected" : "closed";
  if (order.items.length > 0 && order.items.every((item) => item.status === "CANCELLED"))
    return "allCancelled";
  if (order.restaurant?.dineInEnabled === false) return "accepted";
  if (order.awaitingPreparation) return "scheduled";
  return order.items.some((item) => item.status === "NEW") ? "preparing" : "ready";
}

// What the status page says about an online payment once the card is held, so the customer can tell
// which step the money is at: the hold while the restaurant decides; the release when the order did not
// go ahead (releasing until it is done); the charge once accepted, with what closing will refund while
// the open bill is below the payment (refundOnClose: the restaurant cancelled dishes); and the refund
// at closure, or in full for a charge whose order was never created (refunding until Stripe has made
// it). A closure with nothing to refund keeps saying paid. Null for offline orders and before the hold.
export type PaymentLine =
  "held" | "paid" | "refundOnClose" | "releasing" | "released" | "refunding" | "refunded";

type PaymentInput = ViewInput & Pick<OnlineOrder, "totalAmountCents">;

export function paymentLine(order: PaymentInput): PaymentLine | null {
  const payment = order.payment;
  if (!payment?.authorized) return null;
  if (order.phase === "WAITING") return "held";
  if (payment.refundCents) return payment.refunded ? "refunded" : "refunding";
  if (order.phase === "ACCEPTED") {
    if (!payment.captured) return null;
    // Every closure refunds the payment less the final bill, so the difference is already known.
    return order.sessionStatus === "ACTIVE" && order.totalAmountCents < payment.amountCents
      ? "refundOnClose"
      : "paid";
  }
  if (order.phase === "EXPIRED" || order.phase === "REJECTED")
    return payment.released ? "released" : "releasing";
  return null;
}

// An automatic closure does not confirm offline collection. Keep the agreed amount visible.
export function amountDue(order: PaymentInput): number | null {
  if (
    order.payment ||
    order.phase !== "ACCEPTED" ||
    (order.sessionStatus !== "ACTIVE" && order.closeReason !== "AUTO_CLOSED")
  )
    return null;
  return order.totalAmountCents > 0 ? order.totalAmountCents : null;
}

// The hold or the refund is still to be settled: the page keeps reading an ended order until the
// customer sees it done.
export function paymentSettling(order: PaymentInput) {
  const line = paymentLine(order);
  return line === "releasing" || line === "refunding";
}

// Ended orders stop polling and no longer show as "in progress" on the menu.
export const orderEnded = (order: ViewInput) =>
  order.sessionStatus === "CLOSED" || ["unpaid", "expired", "rejected"].includes(orderView(order));

// How far an order going ahead has come: sent, accepted, ready. Nothing marks the handover reliably
// (pass taps are optional, the bill closes later), and the customer meets staff at that point, so the
// last step is ready; a collected order (`PAID`) shows every step done. Orders that did not go ahead,
// or closed without being collected, have no progress to show.
export type OrderStep = 0 | 1 | 2 | 3;
const steps: Partial<Record<OrderView, OrderStep>> = {
  waiting: 0,
  preparing: 1,
  scheduled: 1,
  ready: 2,
  collected: 3,
};
export const orderProgress = (view: OrderView, dineInEnabled = true): OrderStep | null =>
  dineInEnabled ? (steps[view] ?? null) : null;

// The message key of each state; pickup and delivery differ where the customer's next step does.
export type StatusCopy =
  | "awaitingPayment"
  | "paymentVerifying"
  | "unpaid"
  | "waiting"
  | "expired"
  | "rejectedSoldOut"
  | "rejectedBusy"
  | "rejectedClosing"
  | "rejectedOutOfRange"
  | "rejectedBelowMinOrder"
  | "rejectedNoReason"
  | "scheduled"
  | "accepted"
  | "preparingPickup"
  | "preparingDelivery"
  | "readyPickup"
  | "readyDelivery"
  | "allCancelled"
  | "completed"
  | "closed";

export function statusCopy(
  order: ViewInput & Pick<OnlineOrder, "fulfillment" | "rejectReason">,
): StatusCopy {
  const view = orderView(order);
  const delivery = order.fulfillment === "DELIVERY";
  switch (view) {
    case "scheduled":
      return "scheduled";
    case "rejected":
      return order.rejectReason === "SOLD_OUT"
        ? "rejectedSoldOut"
        : order.rejectReason === "BUSY"
          ? "rejectedBusy"
          : order.rejectReason === "CLOSING"
            ? "rejectedClosing"
            : order.rejectReason === "OUT_OF_RANGE"
              ? "rejectedOutOfRange"
              : order.rejectReason === "BELOW_MIN_ORDER"
                ? "rejectedBelowMinOrder"
                : "rejectedNoReason";
    case "preparing":
      return delivery ? "preparingDelivery" : "preparingPickup";
    case "ready":
      return delivery ? "readyDelivery" : "readyPickup";
    case "collected":
      return "completed";
    default:
      return view;
  }
}
