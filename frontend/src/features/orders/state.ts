import type { MenuItem, OptionGroup } from "../menu/api.ts";
import { isUuid } from "../../lib/ids.ts";
import type { OrderItemStatus } from "./api.ts";
import { chosenOptions, selectionIssue, unitPriceCents, type ChosenOption } from "./options.ts";

// expectedUnitPriceCents includes the chosen options' deltas.
export type OrderLineInput = {
  menuItemId: string;
  quantity: number;
  expectedUnitPriceCents: number;
  remark: string | null;
  optionIds: string[];
};
export type OrderInput = {
  sessionId: string;
  clientRequestId: string;
  items: OrderLineInput[];
};
export type CartLine = {
  item: MenuItem;
  // Snapshots of the chosen options in display order, refreshed with the dish.
  options: ChosenOption[];
  quantity: number;
  remark: string;
};
// What the line rules below need from a cart; the QR cart and the online cart both have it. A pending
// request freezes the lines.
export type CartDraft = { lines: CartLine[]; pending: unknown };
// Version 3: every line carries its chosen options and its dish's sale price (null when not on sale).
// Any other saved version is treated as damaged.
export type Cart = {
  version: 3;
  restaurantId: string;
  tableId: string;
  sessionId: string | null;
  lines: CartLine[];
  pending: OrderInput | null;
};
type CartIssue = "limits" | "amount" | "unavailable" | "options" | "storage" | "damaged";
export class CartError extends Error {
  readonly issue: CartIssue;
  constructor(issue: CartIssue) {
    super(issue);
    this.issue = issue;
  }
}
export const cartKey = (restaurantId: string, tableId: string) =>
  `tavoloflow:cart:${restaurantId}:${tableId}`;
export const emptyCart = (
  restaurantId: string,
  tableId: string,
  sessionId: string | null,
): Cart => ({
  version: 3,
  restaurantId,
  tableId,
  sessionId,
  lines: [],
  pending: null,
});
const clean = (text: string) => text.trim();
export const linePrice = (line: Pick<CartLine, "item" | "options">) =>
  unitPriceCents(line.item, line.options);
export function totalCents(lines: CartLine[]): number {
  let total = 0n;
  for (const line of lines) {
    const price = linePrice(line);
    if (
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      !validPrices(line.item) ||
      !Number.isSafeInteger(price)
    )
      throw new CartError("amount");
    total += BigInt(price) * BigInt(line.quantity);
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new CartError("amount");
  return Number(total);
}

// How many portions of each dish a cart holds, whatever their options: the number on its add button.
export function portionCounts(
  lines: readonly { item: { id: string }; quantity: number }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines)
    counts.set(line.item.id, (counts.get(line.item.id) ?? 0) + line.quantity);
  return counts;
}

const MAX_LINES = 30;
export const MAX_LINE_QUANTITY = 20;
const MAX_PORTIONS = 100;
const portionCount = (lines: readonly CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);

export function validateCart<C extends CartDraft>(cart: C): C {
  if (
    cart.lines.length > MAX_LINES ||
    cart.lines.some(
      (l) =>
        !Number.isInteger(l.quantity) ||
        l.quantity < 1 ||
        l.quantity > MAX_LINE_QUANTITY ||
        l.remark.length > 200,
    ) ||
    portionCount(cart.lines) > MAX_PORTIONS
  )
    throw new CartError("limits");
  totalCents(cart.lines);
  return cart;
}

type LineChoice = {
  item: Pick<CartLine["item"], "id">;
  options: readonly { id: string }[];
  remark: string;
};
const optionKey = (line: LineChoice) => line.options.map((option) => option.id).join(",");

// The same dish with the same options and note is one line.
const sameLine = (a: LineChoice, b: LineChoice) =>
  a.item.id === b.item.id && optionKey(a) === optionKey(b) && clean(a.remark) === clean(b.remark);

// How many portions of this choice, in the menu's option order, the cart can still take: 0 when full.
export function addableQuantity(
  lines: readonly CartLine[],
  item: LineChoice["item"],
  options: LineChoice["options"],
) {
  const same = lines.find((line) => sameLine(line, { item, options, remark: "" }));
  if (!same && lines.length >= MAX_LINES) return 0;
  const line = MAX_LINE_QUANTITY - (same?.quantity ?? 0);
  return Math.max(0, Math.min(line, MAX_PORTIONS - portionCount(lines)));
}

function merge(lines: CartLine[]) {
  const result: CartLine[] = [];
  for (const line of lines) {
    const same = result.find((l) => sameLine(l, line));
    if (same) same.quantity += line.quantity;
    else result.push({ ...line });
  }
  return result;
}

// The caller passes the menu's groups, so a dish with options is added only with a complete choice.
export function addItem<C extends CartDraft>(
  cart: C,
  item: MenuItem,
  groups: readonly OptionGroup[] = [],
  optionIds: readonly string[] = [],
  quantity = 1,
): C {
  if (cart.pending) return cart;
  if (!item.isAvailable || !item.allergenReviewed) throw new CartError("unavailable");
  if (selectionIssue(item, groups, optionIds)) throw new CartError("options");
  const options = chosenOptions(item, groups, optionIds);
  return validateCart({
    ...cart,
    lines: merge([...cart.lines, { item, options, quantity, remark: "" }]),
  });
}
export function editLine<C extends CartDraft>(
  cart: C,
  index: number,
  patch: Partial<Pick<CartLine, "quantity" | "remark">>,
): C {
  if (cart.pending) return cart;
  return validateCart({
    ...cart,
    lines: merge(
      cart.lines.flatMap((line, i) =>
        i !== index ? [line] : patch.quantity === 0 ? [] : [{ ...line, ...patch }],
      ),
    ),
  });
}
// Lines take the current dish and option details; a choice that no longer fits stops the review.
export function refreshCart<C extends CartDraft>(
  cart: C,
  menu: MenuItem[],
  groups: readonly OptionGroup[] = [],
): C {
  const lines = cart.lines.map((line) => {
    const item = menu.find((i) => i.id === line.item.id);
    if (!item || !item.isAvailable || !item.allergenReviewed) throw new CartError("unavailable");
    const ids = line.options.map((option) => option.id);
    if (selectionIssue(item, groups, ids)) throw new CartError("options");
    return { ...line, item, options: chosenOptions(item, groups, ids) };
  });
  return validateCart({ ...cart, lines });
}
export function createIntent(cart: Cart, sessionId: string, requestId: string): OrderInput {
  validateCart(cart);
  if (!cart.lines.length || cart.pending || !isUuid(sessionId) || !isUuid(requestId))
    throw new CartError("limits");
  return { sessionId, clientRequestId: requestId, items: intentItems(cart.lines) };
}

// The order lines a submission sends, with the prices the customer confirmed.
export function intentItems(lines: CartLine[]): OrderLineInput[] {
  return lines.map((l) => ({
    menuItemId: l.item.id,
    quantity: l.quantity,
    expectedUnitPriceCents: linePrice(l),
    remark: clean(l.remark) || null,
    optionIds: l.options.map((option) => option.id),
  }));
}

// The server's rule: a positive price, and a sale price, when set, positive and below it.
const validPrices = ({
  priceCents,
  salePriceCents,
}: Pick<MenuItem, "priceCents" | "salePriceCents">) =>
  Number.isSafeInteger(priceCents) &&
  priceCents > 0 &&
  (salePriceCents === null ||
    (Number.isSafeInteger(salePriceCents) && salePriceCents > 0 && salePriceCents < priceCents));

function validItem(value: unknown): value is MenuItem {
  if (!value || typeof value !== "object") return false;
  const item = value as MenuItem;
  return (
    isUuid(item.id) &&
    typeof item.categoryId === "string" &&
    Array.isArray(item.optionGroupIds) &&
    item.optionGroupIds.every((x) => isUuid(x)) &&
    validPrices(item) &&
    typeof item.isAvailable === "boolean" &&
    typeof item.allergenReviewed === "boolean" &&
    Array.isArray(item.allergenCodes) &&
    item.allergenCodes.every((x) => typeof x === "string") &&
    [item.nameZh, item.nameIt, item.nameEn].some((x) => typeof x === "string" && x.trim()) &&
    [
      item.nameZh,
      item.nameIt,
      item.nameEn,
      item.itemCode,
      item.descriptionZh,
      item.descriptionIt,
      item.descriptionEn,
    ].every((x) => x === null || typeof x === "string")
  );
}

function validOption(value: unknown): value is ChosenOption {
  if (!value || typeof value !== "object") return false;
  const option = value as ChosenOption;
  const names = [option.nameZh, option.nameIt, option.nameEn];
  return (
    isUuid(option.id) &&
    isUuid(option.groupId) &&
    names.every((x) => x === null || typeof x === "string") &&
    names.some((x) => typeof x === "string" && x.trim() !== "") &&
    Number.isSafeInteger(option.priceDeltaCents) &&
    option.priceDeltaCents >= 0
  );
}

// Saved lines read back from storage, copied field by field; throws when any line is damaged.
export function restoreLines(value: unknown): CartLine[] {
  const lines = value as CartLine[];
  if (
    !Array.isArray(lines) ||
    lines.some(
      (l) =>
        !l ||
        !validItem(l.item) ||
        typeof l.remark !== "string" ||
        !Array.isArray(l.options) ||
        !l.options.every(validOption),
    )
  )
    throw new Error();
  return lines.map((l) => ({
    item: l.item,
    options: l.options.map((o) => ({
      id: o.id,
      groupId: o.groupId,
      nameZh: o.nameZh,
      nameIt: o.nameIt,
      nameEn: o.nameEn,
      priceDeltaCents: o.priceDeltaCents,
    })),
    quantity: l.quantity,
    remark: l.remark,
  }));
}

export function restoreCart(raw: string | null, fallback: Cart): Cart {
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw) as Cart;
    if (
      value.version !== 3 ||
      value.restaurantId !== fallback.restaurantId ||
      value.tableId !== fallback.tableId ||
      (value.sessionId !== null && !isUuid(value.sessionId))
    )
      throw new Error();
    const cart: Cart = validateCart({
      version: 3,
      restaurantId: value.restaurantId,
      tableId: value.tableId,
      sessionId: value.sessionId,
      lines: restoreLines(value.lines),
      pending: null,
    });
    if (value.pending !== null) {
      const p = value.pending;
      if (!p || p.sessionId !== cart.sessionId || !isUuid(p.clientRequestId)) throw new Error();
      const expected = createIntent(cart, p.sessionId, p.clientRequestId);
      // A pending request must match its frozen draft exactly; damaged data must never become a new submission.
      if (
        JSON.stringify(expected) !==
        JSON.stringify({
          sessionId: p.sessionId,
          clientRequestId: p.clientRequestId,
          items: p.items?.map((l) => ({
            menuItemId: l.menuItemId,
            quantity: l.quantity,
            expectedUnitPriceCents: l.expectedUnitPriceCents,
            remark: l.remark,
            optionIds: l.optionIds,
          })),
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

export function persistCart(
  storage: Pick<Storage, "setItem" | "getItem">,
  key: string,
  cart: CartDraft,
) {
  const raw = JSON.stringify(cart);
  try {
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) throw new Error();
  } catch {
    throw new CartError("storage");
  }
}

// The one state an order's heading shows a guest: received while the kitchen still has any of it,
// cancelled when every dish is, ready otherwise. A line repeats its own state only when it differs.
export function orderHeadline(order: {
  status: "NEW" | "PROCESSED";
  items: readonly { status: OrderItemStatus }[];
}): OrderItemStatus {
  if (order.status === "NEW") return "NEW";
  return order.items.every((line) => line.status === "CANCELLED") ? "CANCELLED" : "READY";
}

type FailureDisposition = "ended" | "reauthenticate" | "editable" | "unknown";
export function submissionFailure(
  status: number | null,
  code: string | null,
  wasUnknown: boolean,
): FailureDisposition {
  if (
    [
      "SESSION_CLOSED",
      "SESSION_NOT_FOUND",
      "QR_NOT_FOUND",
      "TABLE_NOT_FOUND",
      "RESTAURANT_NOT_FOUND",
    ].includes(code ?? "")
  )
    return "ended";
  if (status === 401 || code === "GUEST_SESSION_MISMATCH" || code === "GUEST_ACCESS_DENIED")
    return "reauthenticate";
  if (wasUnknown || status === null || status >= 500 || code === "ORDER_NOT_FOUND")
    return "unknown";
  // Only an understood business rejection can release a first attempt. A proxy's malformed 4xx is not proof of failure.
  return [
    "VALIDATION_FAILED",
    "MENU_CHANGED",
    "ORDERING_PAUSED",
    "SERVICE_SUSPENDED",
    "DINE_IN_NOT_OFFERED",
    "TABLE_DISABLED",
    "BILL_LIMIT_REACHED",
    "CSRF_VALIDATION_FAILED",
    "RATE_LIMITED",
  ].includes(code ?? "")
    ? "editable"
    : "unknown";
}
