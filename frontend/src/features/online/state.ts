// Pure online ordering rules, node-tested. They repeat the server's rules so forms can explain a
// mistake before sending; the server stays the authority.
import { formatCents, parsePrice } from "../../lib/format.ts";

export const MINUTES_PER_DAY = 1440;

// ISO weekday 1 (Monday) to 7 (Sunday), in the restaurant's local time.
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type OnlineHour = { weekday: number; opensMinute: number; closesMinute: number };

// Restaurant and customer phones: an optional + and 6-15 digits once whitespace is removed, the same
// rule as the server's InputRules.NormalizePhone. Returns the stored form, or null when invalid.
export function normalizePhone(value: string): string | null {
  const compact = value.replace(/\s/g, "");
  return /^\+?[0-9]{6,15}$/.test(compact) ? compact : null;
}

// "HH:MM" for display; a slot ending at midnight shows 24:00.
export function formatMinute(minute: number): string {
  const hours = Math.floor(minute / 60);
  return `${String(hours).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

// The hours editor's choices, every quarter hour like the pickup times the server offers from them.
// They are menus rather than time inputs, whose AM/PM display depends on the device, so every owner
// reads 24-hour times; a slot can open from 00:00 to 23:45 and take its last order up to 24:00.
const QUARTER_HOUR = 15;
export const OPENING_MINUTES = Array.from(
  { length: MINUTES_PER_DAY / QUARTER_HOUR },
  (_, index) => index * QUARTER_HOUR,
);
export const CLOSING_MINUTES = OPENING_MINUTES.map((minute) => minute + QUARTER_HOUR);

// Minutes of the local day, as the server stores them.
export type SlotDraft = { opens: number; closes: number };
export type WeekDraft = Record<number, SlotDraft[]>;

// One editable row list per weekday, from the saved hours.
export function weekDraft(hours: OnlineHour[]): WeekDraft {
  const week: WeekDraft = {};
  for (const day of WEEKDAYS)
    week[day] = hours
      .filter((hour) => hour.weekday === day)
      .sort((a, b) => a.opensMinute - b.opensMinute)
      .map((hour) => ({ opens: hour.opensMinute, closes: hour.closesMinute }));
  return week;
}

// Gives other weekdays the same slots as one day, replacing theirs; the owner still saves the week.
export function copyDay(week: WeekDraft, from: number, to: readonly number[]): WeekDraft {
  const copy = { ...week };
  for (const day of to)
    if (day !== from) copy[day] = (week[from] ?? []).map((slot) => ({ ...slot }));
  return copy;
}

// Consecutive weekdays with the same slots, for the hours card's summary: "Mon–Fri 12:00–14:30".
// Closed days form runs too, with no slots. Sunday and Monday are never joined.
export type HourRun = { from: number; to: number; slots: { opens: number; closes: number }[] };
export function hourRuns(hours: OnlineHour[]): HourRun[] {
  const runs: HourRun[] = [];
  for (const day of WEEKDAYS) {
    const slots = hours
      .filter((hour) => hour.weekday === day)
      .sort((a, b) => a.opensMinute - b.opensMinute)
      .map((hour) => ({ opens: hour.opensMinute, closes: hour.closesMinute }));
    const last = runs.at(-1);
    const same =
      last !== undefined &&
      last.slots.length === slots.length &&
      last.slots.every(
        (slot, index) => slot.opens === slots[index].opens && slot.closes === slots[index].closes,
      );
    if (same) last.to = day;
    else runs.push({ from: day, to: day, slots });
  }
  return runs;
}

export type WeekProblem = "order" | "overlap" | "tooMany";
export type WeekResult =
  { ok: true; hours: OnlineHour[] } | { ok: false; weekday: number; problem: WeekProblem };

// The server's rules: each weekday has at most two slots, each opening before it closes and never
// crossing midnight, and the second starting no earlier than the first ends.
export function weekHours(week: WeekDraft): WeekResult {
  const hours: OnlineHour[] = [];
  for (const weekday of WEEKDAYS) {
    const drafts = week[weekday] ?? [];
    if (drafts.length > 2) return { ok: false, weekday, problem: "tooMany" };
    const day: OnlineHour[] = [];
    for (const { opens, closes } of drafts) {
      if (opens >= closes) return { ok: false, weekday, problem: "order" };
      day.push({ weekday, opensMinute: opens, closesMinute: closes });
    }
    day.sort((a, b) => a.opensMinute - b.opensMinute);
    if (day.length === 2 && day[1].opensMinute < day[0].closesMinute)
      return { ok: false, weekday, problem: "overlap" };
    hours.push(...day);
  }
  return { ok: true, hours };
}

export function sameHours(a: OnlineHour[], b: OnlineHour[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (hour, index) =>
        hour.weekday === b[index].weekday &&
        hour.opensMinute === b[index].opensMinute &&
        hour.closesMinute === b[index].closesMinute,
    )
  );
}

// Delivery settings, saved together: the restaurant's coordinates, the fee bands (each with an optional
// minimum order and free-delivery threshold), an optional note per language and the switch, which needs
// the coordinates and a band. Blank notes are stored as null, like the server; each note takes at most
// 500 characters once trimmed.
export const MAX_DELIVERY_NOTE_LENGTH = 500;
// Eight bands fit the staff band choice in two rows of four on a phone: one per kilometre up to 8 km.
export const MAX_DELIVERY_TIERS = 8;
export const MAX_DELIVERY_METERS = 30_000;
// One fee band by road distance from the restaurant, nearest first; 0 cents is free delivery. Both
// optional amounts compare the dishes after the coupon, never the fee: the least a delivery in this
// band may come to, and from what it is free, which is always above the minimum.
export type DeliveryTier = {
  maxMeters: number;
  feeCents: number;
  minOrderCents: number | null;
  freeDeliveryMinCents: number | null;
};
// The two amounts a band may have, each set for a group of bands at once.
export type TierAmount = "minOrderCents" | "freeDeliveryMinCents";
export const deliveryFeeForTier = (tier: DeliveryTier, discountedItemsCents: number) =>
  tier.freeDeliveryMinCents != null && discountedItemsCents >= tier.freeDeliveryMinCents
    ? 0
    : tier.feeCents;

export const freeDeliveryShortfall = (tier: DeliveryTier, discountedItemsCents: number) =>
  tier.feeCents > 0 && tier.freeDeliveryMinCents != null
    ? Math.max(0, tier.freeDeliveryMinCents - discountedItemsCents)
    : 0;

// What the dishes after the coupon still lack to reach a band's minimum order: 0 when they reach it or
// the band has none. Shown on a delivery without a quote, whose band is picked on acceptance.
export const bandMinOrderShortfall = (
  tier: Pick<DeliveryTier, "minOrderCents">,
  discountedItemsCents: number,
) => (tier.minOrderCents == null ? 0 : Math.max(0, tier.minOrderCents - discountedItemsCents));
export type Coordinates = { lat: number; lng: number };
export type DeliveryNotes = { zh: string; it: string; en: string };
export type TierDraft = {
  km: string;
  fee: string;
  minOrderCents: number | null;
  freeDeliveryMinCents: number | null;
};
export type DeliveryDraft = {
  tiers: TierDraft[];
  notes: DeliveryNotes;
  enabled: boolean;
};
export type DeliverySettings = {
  deliveryEnabled: boolean;
  deliveryNoteZh: string | null;
  deliveryNoteIt: string | null;
  deliveryNoteEn: string | null;
  deliveryOriginLat: number | null;
  deliveryOriginLng: number | null;
  deliveryTiers: DeliveryTier[];
  // Whether this server prices delivery automatically (a Geoapify key is set): checkout then shows
  // the fee for the customer's address.
  deliveryAutoQuote: boolean;
};
// How customers pay for online orders (§17.3); without a Stripe connection only OFFLINE_ONLY saves.
export const PAYMENT_MODES = ["OFFLINE_ONLY", "ONLINE_ONLY", "EITHER"] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];
export type PaymentSettings = {
  paymentMode: PaymentMode;
  // Only applies with EITHER: scheduled pickups must then be paid online.
  prepayScheduledPickup: boolean;
  // The restaurant's Stripe connection, set by the platform; null when not connected.
  stripe: { testMode: boolean } | null;
};
// Whether checkout prices addresses automatically: a Geoapify key on the server, the restaurant's
// coordinates and its bands (the server's DeliveryQuoteService.AutoQuote).
export const deliveryAutoQuotes = (
  delivery: Pick<DeliverySettings, "deliveryAutoQuote" | "deliveryOriginLat"> & {
    deliveryTiers: readonly unknown[];
  },
) =>
  delivery.deliveryAutoQuote &&
  delivery.deliveryOriginLat !== null &&
  delivery.deliveryTiers.length > 0;
// An online payment holds exactly what acceptance charges, so a delivery whose fee checkout cannot
// compute can only be paid in person. With online payment only, delivery then cannot be ordered at
// all unless checkout prices addresses automatically. The platform's payment form reads both values
// from the restaurant detail; the owner's delivery card from its settings.
export const paymentDeliveryWarning = (
  mode: PaymentMode,
  delivery: { enabled: boolean; autoQuote: boolean },
) => mode === "ONLINE_ONLY" && delivery.enabled && !delivery.autoQuote;
export type DeliveryInput = {
  enabled: boolean;
  noteZh: string | null;
  noteIt: string | null;
  noteEn: string | null;
  tiers: DeliveryTier[];
};
// The first field to fix, in the form's order. With the switch on, "location" is the restaurant's
// point, which only the platform sets, and "setup" a missing band. "tierAmounts" is a band whose
// free-delivery threshold is not above its minimum order.
export type DeliveryProblem =
  | { field: "location" }
  | { field: "tier"; index: number; part: "km" | "fee" | "repeated" }
  | { field: "tierAmounts"; index: number }
  | { field: "note"; language: keyof DeliveryNotes }
  | { field: "setup" };

// The restaurant's point for delivery routes, which the platform pastes on the restaurant page.
// "43.880153, 11.096122", as Google Maps copies a point after a right click on a computer: decimal
// degrees with a point, latitude first, then a comma and the longitude. Rounded to six decimals like
// the server; null otherwise, such as a share link, which holds no coordinates.
export function parseOrigin(value: string): Coordinates | null {
  const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(value);
  if (!match) return null;
  const lat = Math.round(Number(match[1]) * 1e6) / 1e6;
  const lng = Math.round(Number(match[2]) * 1e6) / 1e6;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

// A pin on Google Maps, so the platform and the owner can check the stored point is the restaurant.
export const originMapsUrl = ({ lat, lng }: Coordinates) =>
  `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

// Kilometres with at most one decimal, "2.5" or "2,5": the band's distance in metres, 0.1-30 km.
function parseKm(value: string): number | null {
  const match = /^(\d{1,2})(?:[.,](\d))?$/.exec(value.trim());
  if (!match) return null;
  const meters = Number(match[1]) * 1000 + Number(match[2] ?? 0) * 100;
  return meters >= 100 && meters <= MAX_DELIVERY_METERS ? meters : null;
}

export const emptyTierDraft: TierDraft = {
  km: "",
  fee: "",
  minOrderCents: null,
  freeDeliveryMinCents: null,
};

export function deliveryTierRanges(tiers: TierDraft[]) {
  const ordered = tiers
    .map((tier, index) => ({ index, maxMeters: parseKm(tier.km) ?? 0 }))
    .sort((a, b) => a.maxMeters - b.maxMeters);
  if (ordered.some((tier, index) => tier.maxMeters === (ordered[index - 1]?.maxMeters ?? 0)))
    return null;
  return ordered.map((tier, index) => ({
    ...tier,
    minMeters: ordered[index - 1]?.maxMeters ?? 0,
  }));
}

// A group's edit: the selected bands take the amount (null removes it), and bands that had the group's
// original amount but are no longer selected lose it. The other bands keep theirs.
export function applyTierAmount(
  tiers: TierDraft[],
  kind: TierAmount,
  original: number | null,
  selected: number[],
  amount: number | null,
): TierDraft[] {
  return tiers.map((tier, index) => ({
    ...tier,
    [kind]: selected.includes(index) ? amount : tier[kind] === original ? null : tier[kind],
  }));
}

// The first band whose free-delivery threshold is not above its minimum order, or null. Such a band
// would always be free, so its fee should be 0 instead (the server's ck_delivery_tier_free_above_min).
export function tierAmountConflict(
  tiers: readonly Pick<TierDraft, "minOrderCents" | "freeDeliveryMinCents">[],
): number | null {
  const index = tiers.findIndex(
    (tier) =>
      tier.minOrderCents != null &&
      tier.freeDeliveryMinCents != null &&
      tier.freeDeliveryMinCents <= tier.minOrderCents,
  );
  return index < 0 ? null : index;
}

// The amount a group's new amount must clear on the bands it selects, or null when it does: a
// free-delivery threshold must be above the highest minimum order among them, a minimum order below
// the lowest threshold.
export function tierAmountLimit(
  tiers: readonly TierDraft[],
  kind: TierAmount,
  selected: readonly number[],
  amount: number,
): number | null {
  const others = selected.flatMap((index) => {
    const value =
      kind === "minOrderCents" ? tiers[index].freeDeliveryMinCents : tiers[index].minOrderCents;
    return value == null ? [] : [value];
  });
  if (!others.length) return null;
  if (kind === "freeDeliveryMinCents") {
    const highest = Math.max(...others);
    return amount <= highest ? highest : null;
  }
  const lowest = Math.min(...others);
  return amount >= lowest ? lowest : null;
}

// The group editors' element ids per amount; the delivery card focuses the free-delivery title after
// a failed save.
export const tierAmountIds = (kind: TierAmount) => {
  const prefix = kind === "minOrderCents" ? "min-order" : "free-delivery";
  return { title: `${prefix}-title`, amount: `${prefix}-amount`, hint: `${prefix}-hint` };
};

export function restoresBaseDeliveryFee(tiers: TierDraft[], savedTiers: DeliveryTier[]) {
  const waivedDistances = new Set(
    savedTiers.filter((tier) => tier.freeDeliveryMinCents != null).map((tier) => tier.maxMeters),
  );
  return tiers.some((tier) => {
    const maxMeters = parseKm(tier.km);
    return (
      tier.freeDeliveryMinCents === null && maxMeters !== null && waivedDistances.has(maxMeters)
    );
  });
}

export function deliveryDraft(settings: DeliverySettings): DeliveryDraft {
  return {
    tiers: settings.deliveryTiers.map((tier) => ({
      km: String(tier.maxMeters / 1000),
      fee: formatCents(tier.feeCents),
      minOrderCents: tier.minOrderCents ?? null,
      freeDeliveryMinCents: tier.freeDeliveryMinCents ?? null,
    })),
    notes: {
      zh: settings.deliveryNoteZh ?? "",
      it: settings.deliveryNoteIt ?? "",
      en: settings.deliveryNoteEn ?? "",
    },
    enabled: settings.deliveryEnabled,
  };
}

const note = (value: string) => value.trim() || null;

// The server's rules: up to eight bands at distinct distances (any order, saved nearest first) with a
// fee of 0 or more and a free-delivery threshold above the minimum order; delivery on needs the
// restaurant's stored coordinates (hasOrigin) and a band.
export function deliveryInput(
  draft: DeliveryDraft,
  hasOrigin: boolean,
): { ok: true; input: DeliveryInput } | { ok: false; problem: DeliveryProblem } {
  const tiers: DeliveryTier[] = [];
  for (const [index, tier] of draft.tiers.entries()) {
    const maxMeters = parseKm(tier.km);
    if (maxMeters === null) return { ok: false, problem: { field: "tier", index, part: "km" } };
    if (tiers.some((other) => other.maxMeters === maxMeters))
      return { ok: false, problem: { field: "tier", index, part: "repeated" } };
    const feeCents = parsePrice(tier.fee, true);
    if (feeCents === null) return { ok: false, problem: { field: "tier", index, part: "fee" } };
    tiers.push({
      maxMeters,
      feeCents,
      minOrderCents: tier.minOrderCents ?? null,
      freeDeliveryMinCents: tier.freeDeliveryMinCents ?? null,
    });
  }
  const conflict = tierAmountConflict(draft.tiers);
  if (conflict !== null) return { ok: false, problem: { field: "tierAmounts", index: conflict } };
  for (const language of ["zh", "it", "en"] as const)
    if ((note(draft.notes[language])?.length ?? 0) > MAX_DELIVERY_NOTE_LENGTH)
      return { ok: false, problem: { field: "note", language } };
  if (draft.enabled && !hasOrigin) return { ok: false, problem: { field: "location" } };
  if (draft.enabled && tiers.length === 0) return { ok: false, problem: { field: "setup" } };
  return {
    ok: true,
    input: {
      enabled: draft.enabled,
      noteZh: note(draft.notes.zh),
      noteIt: note(draft.notes.it),
      noteEn: note(draft.notes.en),
      tiers: tiers.sort((a, b) => a.maxMeters - b.maxMeters),
    },
  };
}

// A change to either threshold affects the staff decision, even if the current fee is unchanged.
export const sameDeliveryTier = (a: DeliveryTier, b: DeliveryTier) =>
  a.maxMeters === b.maxMeters &&
  a.feeCents === b.feeCents &&
  (a.minOrderCents ?? null) === (b.minOrderCents ?? null) &&
  (a.freeDeliveryMinCents ?? null) === (b.freeDeliveryMinCents ?? null);

export const sameDelivery = (input: DeliveryInput, settings: DeliverySettings) =>
  input.enabled === settings.deliveryEnabled &&
  input.noteZh === settings.deliveryNoteZh &&
  input.noteIt === settings.deliveryNoteIt &&
  input.noteEn === settings.deliveryNoteEn &&
  input.tiers.length === settings.deliveryTiers.length &&
  input.tiers.every((tier, index) => sameDeliveryTier(tier, settings.deliveryTiers[index]));

// Coupons: a code customers type, a whole percentage off the dishes and an optional last local day. The
// server's rules (OnlineCoupons): 3-20 letters or digits, stored uppercase; 1-50 percent.
export const COUPON_MIN_PERCENT = 1;
export const COUPON_MAX_PERCENT = 50;
export type OnlineCoupon = {
  id: string;
  code: string;
  percentOff: number;
  // yyyy-mm-dd, inclusive; null never expires.
  validUntil: string | null;
  expired: boolean;
};
export type CouponDraft = { code: string; percent: string; validUntil: string };
export type CouponInput = { code: string; percentOff: number; validUntil: string | null };
export type CouponProblem = "code" | "percent" | "date";
export const emptyCouponDraft: CouponDraft = { code: "", percent: "", validUntil: "" };

// Trimmed and uppercased like the server; null when it cannot be a code.
export function normalizeCouponCode(value: string): string | null {
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{3,20}$/.test(code) ? code : null;
}

export const validCouponPercent = (value: number) =>
  Number.isInteger(value) && value >= COUPON_MIN_PERCENT && value <= COUPON_MAX_PERCENT;

// An incomplete native date input also has an empty value; badInput keeps it apart from an intentional
// blank. The server checks the last day against the restaurant's local today.
export function couponInput(
  draft: CouponDraft,
  dateBadInput = false,
): { ok: true; input: CouponInput } | { ok: false; problems: CouponProblem[] } {
  const code = normalizeCouponCode(draft.code);
  const percent = /^\d{1,2}$/.test(draft.percent.trim()) ? Number(draft.percent.trim()) : NaN;
  const problems: CouponProblem[] = [
    ...(code === null ? (["code"] as const) : []),
    ...(validCouponPercent(percent) ? [] : (["percent"] as const)),
    ...(dateBadInput ? (["date"] as const) : []),
  ];
  if (problems.length || code === null) return { ok: false, problems };
  return {
    ok: true,
    input: { code, percentOff: percent, validUntil: draft.validUntil || null },
  };
}

// The submission cap (OnlineAvailability): with this many requests waiting, customers cannot order.
export const MAX_WAITING_REQUESTS = 20;

// The estimated-time choices for accepting an order, in minutes: ready to collect, or delivered.
export const PICKUP_MINUTES = [10, 20, 30, 45] as const;
export const DELIVERY_MINUTES = [30, 45, 60, 90] as const;

// Optional reasons staff give for rejecting; OUT_OF_RANGE and BELOW_MIN_ORDER are for delivery only.
export type RejectReason = "SOLD_OUT" | "BUSY" | "CLOSING" | "OUT_OF_RANGE" | "BELOW_MIN_ORDER";

export const reservationCancelReasons = [
  "SOLD_OUT",
  "CANNOT_PREPARE_ON_TIME",
  "CUSTOMER_REQUEST",
] as const;
export type ReservationCancelReason = (typeof reservationCancelReasons)[number];

export const rejectReasons = (fulfillment: "PICKUP" | "DELIVERY"): RejectReason[] =>
  fulfillment === "DELIVERY"
    ? ["SOLD_OUT", "BUSY", "CLOSING", "OUT_OF_RANGE", "BELOW_MIN_ORDER"]
    : ["SOLD_OUT", "BUSY", "CLOSING"];

// The bill must also fit before a coupon is deducted, as on the server.
export const deliveryFeeFits = (itemsCents: number, feeCents: number) =>
  Number.isSafeInteger(feeCents) &&
  feeCents >= 0 &&
  feeCents <= Number.MAX_SAFE_INTEGER - itemsCents;

// The delivery fee the OWNER types when correcting a bill, in cents: a decimal amount, 0 when free,
// and with the items still a safe integer like every bill. Null while it is not a valid fee.
export function typedDeliveryFee(value: string, itemsTotalCents: number): number | null {
  const fee = parsePrice(value, true);
  return fee !== null && deliveryFeeFits(itemsTotalCents, fee) ? fee : null;
}

// A plain Google Maps search link for a delivery address; nothing is sent until someone opens it.
export const mapsUrl = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

// The driving route from the restaurant to the customer's address as typed, so whoever accepts reads
// the road distance and picks the fee band; again nothing is sent until someone opens it.
export const routeUrl = ({ lat, lng }: Coordinates, address: string) =>
  `https://www.google.com/maps/dir/?api=1&origin=${lat},${lng}&destination=${encodeURIComponent(address)}&travelmode=driving`;

// The banner above every staff page: nothing at zero, the count while customers can still order, and
// a warning once the cap stops new orders.
export function pendingBanner(items: readonly { paid: boolean }[]) {
  const count = items.length;
  if (count <= 0) return null;
  return {
    full: count >= MAX_WAITING_REQUESTS,
    count,
    paid: items.filter((item) => item.paid).length,
  };
}

// Waited and remaining time of a request on the server's clock. The list carries the server's now,
// received at receivedAt on this device; the device clock only measures time since then.
export function requestTimes(
  request: { submittedAt: string; expiresAt: string },
  serverNow: string,
  receivedAt: number,
  now: number,
) {
  const at = Date.parse(serverNow) + Math.max(0, now - receivedAt);
  return {
    waitedMinutes: Math.max(0, Math.floor((at - Date.parse(request.submittedAt)) / 60_000)),
    remainingSeconds: Math.max(0, Math.ceil((Date.parse(request.expiresAt) - at) / 1000)),
  };
}

// Every request is decided within ten minutes of reaching staff, except a reservation made outside the
// hours, which waits for the opening: while more than this is left, its card shows by when to confirm
// instead of a countdown.
export const COUNTDOWN_SECONDS = 600;

export const showsCountdown = (remainingSeconds: number) => remainingSeconds <= COUNTDOWN_SECONDS;

// "7:05": minutes and seconds left before a request expires.
export function formatCountdown(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// An accepted order's progress: still cooking, ready (nothing waiting and something ready), or every
// dish cancelled.
export function activeProgress(order: { newItemCount: number; readyItemCount: number }) {
  if (order.newItemCount > 0) return "preparing" as const;
  return order.readyItemCount > 0 ? ("ready" as const) : ("cancelled" as const);
}
