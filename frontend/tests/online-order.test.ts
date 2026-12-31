import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkoutBlock,
  checkoutFields,
  checkoutFormFromIntent,
  checkoutProblems,
  clearOrderToken,
  couponDiscountCents,
  createOnlineIntent,
  currentQuote,
  deliveryMinimumLabel,
  deliveryMinOrderCents,
  deliveryNote,
  deliveryShortfallCents,
  emptyOnlineCart,
  existingSubmission,
  feeRange,
  feeStatus,
  forgetReservations,
  omitRefusedPickupTime,
  amountDue,
  onlineCartAmounts,
  onlineCartKey,
  quotedDeliveryTier,
  nextCheckoutField,
  orderEnded,
  orderProgress,
  orderTokenKey,
  orderView,
  orderingIssue,
  otherUnpaidOrder,
  paymentChoice,
  paymentOptions,
  paymentLine,
  paymentSettling,
  paymentPage,
  pickupTimeIssue,
  PICKUP_TIMES_SHOWN,
  readOrderToken,
  readReservations,
  rememberOnlineOrder,
  restoreOnlineCart,
  saveOrderToken,
  scheduledOnlyForm,
  shownPickupTimes,
  statusCopy,
  submissionBody,
  submissionFailure,
  submissionOutcome,
  type AddressQuote,
  type OnlineCart,
  type OrderView,
} from "../src/features/online-order/state.ts";
import { freeDeliveryShortfall } from "../src/features/online/state.ts";
import { addItem, cartKey, CartError, editLine } from "../src/features/orders/state.ts";
import type { OnlineOrder } from "../src/features/online-order/api.ts";

const restaurant = "00000000-0000-4000-8000-000000000010";
const requestId = "00000000-0000-4000-8000-000000000011";
const item = {
  id: "00000000-0000-4000-8000-000000000001",
  categoryId: "category",
  nameZh: "拉面",
  nameIt: "Ramen",
  nameEn: "Ramen",
  descriptionZh: null,
  descriptionIt: null,
  descriptionEn: null,
  itemCode: "R1",
  priceCents: 1200,
  salePriceCents: null as number | null,
  isAvailable: true,
  allergenReviewed: true,
  allergenCodes: ["GLUTEN"],
  imageId: null,
  optionGroupIds: [] as string[],
};
// The payment checkout settled on; an offline intent ignores the language.
const offline = { method: "OFFLINE" as const, language: "it" as const };
const online = { method: "ONLINE" as const, language: "zh" as const };
const form = {
  fulfillment: "PICKUP" as const,
  payment: null as "OFFLINE" | "ONLINE" | null,
  name: "  Marco Rossi ",
  phone: "+39 333 123 4567",
  address: "",
  notes: "",
  coupon: null as { code: string; percentOff: number } | null,
  quote: null as AddressQuote | null,
};
const delivery = {
  ...form,
  fulfillment: "DELIVERY" as const,
  address: "  Via Roma 1, Milano ",
  notes: " Citofono 3 ",
};
const filled = (): OnlineCart =>
  editLine(addItem(addItem(emptyOnlineCart(restaurant), item), item), 0, {
    remark: " Poco brodo ",
  });
const throwsIssue = (fn: () => unknown, issue: string) =>
  assert.throws(fn, (e: unknown) => e instanceof CartError && e.issue === issue);

test("the online cart has its own key beside the QR carts", () => {
  assert.equal(onlineCartKey(restaurant), `tavoloflow:cart:${restaurant}:online`);
  assert.notEqual(onlineCartKey(restaurant), cartKey(restaurant, "table"));
});

test("checkout requires a trimmed name of 1-30 characters and the shared phone rule", () => {
  assert.deepEqual(checkoutProblems(form), []);
  const contact = (name: string, phone: string) => ({ ...form, name, phone });
  assert.deepEqual(checkoutProblems(contact("   ", "12345")), ["name", "phone"]);
  assert.deepEqual(checkoutProblems(contact("M".repeat(31), "3331234567")), ["name"]);
  assert.deepEqual(checkoutProblems(contact(` ${"M".repeat(30)} `, "3331234567")), []);
  assert.deepEqual(checkoutProblems(contact("Marco", "+39-333-1234567")), ["phone"]);
  assert.deepEqual(checkoutProblems(contact("Marco", "+1234567890123456")), ["phone"]);
  // Pickup ignores whatever the delivery fields hold.
  assert.deepEqual(checkoutProblems({ ...form, address: "", notes: "x".repeat(200) }), []);
});

test("delivery also needs an address of 1-200 characters and takes notes of up to 100", () => {
  assert.deepEqual(checkoutProblems(delivery), []);
  assert.deepEqual(checkoutProblems({ ...delivery, address: "   ", notes: "" }), ["address"]);
  assert.deepEqual(checkoutProblems({ ...delivery, address: ` ${"a".repeat(200)} ` }), []);
  assert.deepEqual(checkoutProblems({ ...delivery, address: "a".repeat(201) }), ["address"]);
  assert.deepEqual(checkoutProblems({ ...delivery, notes: ` ${"n".repeat(100)} ` }), []);
  assert.deepEqual(checkoutProblems({ ...delivery, notes: "n".repeat(101) }), ["notes"]);
  // In the fields' order, so checkout focuses the address before the name.
  assert.deepEqual(checkoutProblems({ ...delivery, name: "", address: "" }), ["address", "name"]);
});

test("a delivery asks for the address first, and Enter walks the fields without placing the order", () => {
  assert.deepEqual(checkoutFields("PICKUP"), ["name", "phone"]);
  assert.deepEqual(checkoutFields("DELIVERY"), ["address", "notes", "name", "phone"]);
  assert.equal(nextCheckoutField("DELIVERY", "address"), "notes");
  assert.equal(nextCheckoutField("DELIVERY", "notes"), "name");
  assert.equal(nextCheckoutField("DELIVERY", "name"), "phone");
  assert.equal(nextCheckoutField("DELIVERY", "phone"), null);
  assert.equal(nextCheckoutField("PICKUP", "name"), "phone");
  assert.equal(nextCheckoutField("PICKUP", "phone"), null);
  // A pickup has no address: Enter there (a field left from a delivery choice) goes nowhere.
  assert.equal(nextCheckoutField("PICKUP", "address"), null);
});

test("the fee summary spans the cheapest and dearest band up to the farthest", () => {
  assert.equal(feeRange([]), null);
  assert.deepEqual(
    feeRange([
      { maxMeters: 2000, feeCents: 100 },
      { maxMeters: 6000, feeCents: 300 },
      { maxMeters: 4000, feeCents: 200 },
    ]),
    { minCents: 100, maxCents: 300, maxMeters: 6000 },
  );
  assert.deepEqual(feeRange([{ maxMeters: 3000, feeCents: 0 }]), {
    minCents: 0,
    maxCents: 0,
    maxMeters: 3000,
  });
});

test("live availability distinguishes a closed restaurant from a disabled delivery choice", () => {
  const menu = { status: "OPEN" as const, restaurant: { deliveryEnabled: true } };
  const pickupOnly = { ...menu, restaurant: { deliveryEnabled: false } };
  assert.equal(orderingIssue(menu, "DELIVERY"), null);
  assert.equal(orderingIssue(pickupOnly), null);
  assert.equal(orderingIssue(pickupOnly, "DELIVERY"), "deliveryOff");
  assert.equal(orderingIssue(pickupOnly, "PICKUP"), null);
  const scheduled = { ...menu, status: "SCHEDULED_ONLY" as const };
  assert.equal(orderingIssue(scheduled, "PICKUP"), null);
  assert.equal(orderingIssue(scheduled, "DELIVERY"), "deliveryOff");
  for (const [status, reason] of [
    ["PAUSED", "paused"],
    ["CLOSED_HOURS", "closed"],
    ["BUSY", "busy"],
    ["SUSPENDED", "suspended"],
    ["NOT_OFFERED", "notOffered"],
  ] as const) {
    assert.equal(orderingIssue({ ...menu, status }), reason);
    assert.equal(orderingIssue({ ...pickupOnly, status }, "DELIVERY"), reason);
  }
});

test("the checkout button says the first reason it cannot go", () => {
  const ready = {
    live: true,
    contextReady: true,
    availabilityIssue: null,
    fee: "manual" as const,
    shortfallCents: 0,
    amountTooLarge: false,
    noPaymentMethod: false,
    settling: false,
    verifying: false,
  };
  assert.equal(checkoutBlock(ready), null);
  assert.equal(
    checkoutBlock({ ...ready, availabilityIssue: "paused", fee: "lookup" }),
    "unavailable",
  );
  assert.equal(
    checkoutBlock({ ...ready, availabilityIssue: "deliveryOff", fee: "OUT_OF_RANGE" }),
    "unavailable",
  );
  assert.equal(checkoutBlock({ ...ready, amountTooLarge: true }), "amount");
  assert.equal(checkoutBlock({ ...ready, live: false, contextReady: false }), "offline");
  assert.equal(checkoutBlock({ ...ready, contextReady: false, fee: "OUT_OF_RANGE" }), "context");
  assert.equal(checkoutBlock({ ...ready, fee: "OUT_OF_RANGE", shortfallCents: 400 }), "outOfRange");
  assert.equal(checkoutBlock({ ...ready, shortfallCents: 400, verifying: true }), "minOrder");
  // While the fee still has to be asked for, the same button asks for it.
  assert.equal(checkoutBlock({ ...ready, fee: "lookup", verifying: true }), null);
  assert.equal(checkoutBlock({ ...ready, fee: "lookup", shortfallCents: 1 }), "minOrder");
  // A fee that has just appeared holds the button a moment, before the security check counts.
  assert.equal(
    checkoutBlock({ ...ready, fee: "QUOTED", settling: true, verifying: true }),
    "settling",
  );
  assert.equal(checkoutBlock({ ...ready, fee: "UNKNOWN", verifying: true }), "verifying");
  assert.equal(checkoutBlock({ ...ready, fee: "UNKNOWN" }), null);
  // Online only, with a delivery fee the restaurant confirms itself: after the lookup, before the rest.
  const unpayable = { ...ready, fee: "UNKNOWN" as const, noPaymentMethod: true };
  assert.equal(checkoutBlock({ ...unpayable, settling: true }), "onlinePaymentNeedsFee");
  assert.equal(checkoutBlock({ ...unpayable, fee: "lookup" }), null);
  assert.equal(checkoutBlock({ ...unpayable, amountTooLarge: true }), "amount");
});

test("payment options follow the restaurant's mode, the schedule and the delivery fee", () => {
  const mode = (value: "OFFLINE_ONLY" | "ONLINE_ONLY" | "EITHER", prepay = true) => ({
    mode: value,
    prepayScheduledPickup: prepay,
    testMode: false,
  });
  const scheduled = { ...form, pickupTime: "2026-12-10T11:00:00Z" };
  const quoted = { ...delivery, quote: null };
  assert.deepEqual(paymentOptions(mode("OFFLINE_ONLY"), form, "manual"), ["OFFLINE"]);
  assert.deepEqual(paymentOptions(mode("OFFLINE_ONLY"), scheduled, "manual"), ["OFFLINE"]);
  assert.deepEqual(paymentOptions(mode("ONLINE_ONLY"), form, "manual"), ["ONLINE"]);
  assert.deepEqual(paymentOptions(mode("EITHER"), form, "manual"), ["OFFLINE", "ONLINE"]);
  // A scheduled pickup is paid ahead while the restaurant asks for it; a chosen date counts too.
  assert.deepEqual(paymentOptions(mode("EITHER"), scheduled, "manual"), ["ONLINE"]);
  assert.deepEqual(
    paymentOptions(mode("EITHER"), { ...form, pickupDate: "2026-12-10" }, "manual"),
    ["ONLINE"],
  );
  assert.deepEqual(paymentOptions(mode("EITHER", false), scheduled, "manual"), [
    "OFFLINE",
    "ONLINE",
  ]);
  // A delivery is paid online only at a quoted fee; until it is asked for, it may still get one.
  assert.deepEqual(paymentOptions(mode("EITHER"), quoted, "QUOTED"), ["OFFLINE", "ONLINE"]);
  assert.deepEqual(paymentOptions(mode("EITHER"), quoted, "lookup"), ["OFFLINE", "ONLINE"]);
  for (const fee of ["manual", "UNKNOWN", "OUT_OF_RANGE"] as const) {
    assert.deepEqual(paymentOptions(mode("EITHER"), quoted, fee), ["OFFLINE"], fee);
    assert.deepEqual(paymentOptions(mode("ONLINE_ONLY"), quoted, fee), [], fee);
  }
  assert.deepEqual(paymentOptions(mode("ONLINE_ONLY"), quoted, "QUOTED"), ["ONLINE"]);
  // Delivery has no schedule, even with a stale pickup time left in the form.
  assert.deepEqual(paymentOptions(mode("EITHER"), { ...quoted, pickupTime: "x" }, "QUOTED"), [
    "OFFLINE",
    "ONLINE",
  ]);
});

test("two payment methods are the customer's choice, one needs none, and none means no order", () => {
  assert.equal(paymentChoice(["OFFLINE", "ONLINE"], null), "choose");
  assert.equal(paymentChoice(["OFFLINE", "ONLINE"], "ONLINE"), "ONLINE");
  assert.equal(paymentChoice(["OFFLINE", "ONLINE"], "OFFLINE"), "OFFLINE");
  // A choice no longer offered gives way to the only method left.
  assert.equal(paymentChoice(["OFFLINE"], "ONLINE"), "OFFLINE");
  assert.equal(paymentChoice(["ONLINE"], null), "ONLINE");
  assert.equal(paymentChoice([], "ONLINE"), null);
});

test("an online intent carries the page's language and restores only exactly as saved", () => {
  const cart = filled();
  const intent = createOnlineIntent(cart, form, requestId, online);
  assert.equal(intent.paymentMethod, "ONLINE");
  assert.equal(intent.language, "zh");
  const saved = { ...cart, pending: intent };
  assert.deepEqual(restoreOnlineCart(JSON.stringify(saved), restaurant), saved);
  for (const pending of [
    { ...intent, paymentMethod: "OFFLINE" },
    { ...intent, language: null },
    { ...intent, language: "fr" },
    { ...intent, paymentMethod: "CARD" },
    { ...intent, paymentMethod: undefined },
  ])
    throwsIssue(
      () => restoreOnlineCart(JSON.stringify({ ...cart, pending }), restaurant),
      "damaged",
    );
  // An offline intent never keeps a language.
  throwsIssue(
    () =>
      restoreOnlineCart(
        JSON.stringify({
          ...cart,
          pending: { ...createOnlineIntent(cart, form, requestId, offline), language: "it" },
        }),
        restaurant,
      ),
    "damaged",
  );
  throwsIssue(
    () =>
      createOnlineIntent(cart, form, requestId, {
        method: "ONLINE",
        language: "fr" as unknown as "it",
      }),
    "limits",
  );
  throwsIssue(
    () =>
      createOnlineIntent(cart, form, requestId, {
        method: "CARD" as unknown as "ONLINE",
        language: "it",
      }),
    "limits",
  );
});

test("a stored submission is placed, paid now, still unpaid or lapsed", () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_1";
  assert.equal(submissionOutcome({}), "placed");
  assert.equal(submissionOutcome({ paymentStatus: "AUTHORIZED" }), "placed");
  assert.equal(submissionOutcome({ paymentStatus: "AWAITING", paymentUrl: url }), "pay");
  // A recovery read carries no page: the customer continues when they choose.
  assert.equal(submissionOutcome({ paymentStatus: "AWAITING" }), "unpaid");
  assert.equal(
    submissionOutcome({ paymentStatus: "AWAITING", paymentVerifying: true, paymentUrl: url }),
    "verifying",
  );
  assert.equal(submissionOutcome({ paymentStatus: "LAPSED" }), "lapsed");
  // The tab leaves only for an HTTPS page.
  for (const bad of [
    "http://checkout.stripe.com/x",
    "javascript:alert(1)",
    "/o/token",
    "not a url",
  ])
    assert.equal(submissionOutcome({ paymentStatus: "AWAITING", paymentUrl: bad }), "unpaid", bad);
  assert.equal(paymentPage(url), url);
  assert.equal(paymentPage(null), null);
});

test("the intent sends trimmed contact details and the confirmed lines", () => {
  const intent = createOnlineIntent(filled(), form, requestId, offline);
  assert.deepEqual(intent, {
    clientRequestId: requestId,
    fulfillment: "PICKUP",
    customerName: "Marco Rossi",
    customerPhone: "+393331234567",
    deliveryAddress: null,
    deliveryNotes: null,
    items: [
      {
        menuItemId: item.id,
        quantity: 2,
        expectedUnitPriceCents: 1200,
        remark: "Poco brodo",
        optionIds: [],
      },
    ],
    coupon: null,
    deliveryQuote: null,
    paymentMethod: "OFFLINE",
    language: null,
  });
  throwsIssue(
    () => createOnlineIntent(emptyOnlineCart(restaurant), form, requestId, offline),
    "limits",
  );
  throwsIssue(() => createOnlineIntent(filled(), form, "not-a-uuid", offline), "limits");
  throwsIssue(
    () => createOnlineIntent(filled(), { ...form, phone: "123" }, requestId, offline),
    "limits",
  );
  throwsIssue(
    () => createOnlineIntent({ ...filled(), pending: intent }, form, requestId, offline),
    "limits",
  );
  // Pickup never sends an address, even if the form still holds one from switching back.
  assert.equal(
    createOnlineIntent(filled(), { ...form, address: "Via Roma 1" }, requestId, offline)
      .deliveryAddress,
    null,
  );
});

test("a delivery intent sends the trimmed address and notes, and blank notes as null", () => {
  const intent = createOnlineIntent(filled(), delivery, requestId, offline);
  assert.equal(intent.fulfillment, "DELIVERY");
  assert.equal(intent.deliveryAddress, "Via Roma 1, Milano");
  assert.equal(intent.deliveryNotes, "Citofono 3");
  assert.equal(
    createOnlineIntent(filled(), { ...delivery, notes: "   " }, requestId, offline).deliveryNotes,
    null,
  );
  throwsIssue(
    () => createOnlineIntent(filled(), { ...delivery, address: "" }, requestId, offline),
    "limits",
  );
  throwsIssue(
    () =>
      createOnlineIntent(
        filled(),
        { ...form, fulfillment: "COURIER" as unknown as "PICKUP" },
        requestId,
        offline,
      ),
    "limits",
  );

  // A saved delivery intent restores only with its exact address and notes.
  const cart = filled();
  const saved = { ...cart, pending: intent };
  assert.deepEqual(restoreOnlineCart(JSON.stringify(saved), restaurant), saved);
  for (const pending of [
    { ...intent, deliveryAddress: "Via Milano 2 " },
    { ...intent, deliveryAddress: null },
    { ...intent, fulfillment: "PICKUP" },
    { ...intent, deliveryNotes: undefined },
  ])
    throwsIssue(
      () => restoreOnlineCart(JSON.stringify({ ...cart, pending }), restaurant),
      "damaged",
    );
  // A pickup intent carrying an address was not written by this page.
  const pickup = createOnlineIntent(cart, form, requestId, offline);
  throwsIssue(
    () =>
      restoreOnlineCart(
        JSON.stringify({ ...cart, pending: { ...pickup, deliveryAddress: "Via Roma 1" } }),
        restaurant,
      ),
    "damaged",
  );
});

test("the delivery note follows the customer's language, then the restaurant's fallback", () => {
  const notes = {
    defaultLanguage: "zh" as const,
    deliveryNoteZh: "5 公里内免费",
    deliveryNoteIt: " Entro 5 km gratis ",
    deliveryNoteEn: null,
  };
  assert.deepEqual(deliveryNote(notes, "it"), { text: "Entro 5 km gratis", language: "it" });
  assert.deepEqual(deliveryNote(notes, "en"), { text: "5 公里内免费", language: "zh" });
  assert.deepEqual(deliveryNote({ ...notes, deliveryNoteZh: "  " }, "en"), {
    text: "Entro 5 km gratis",
    language: "it",
  });
  assert.equal(deliveryNote({ ...notes, deliveryNoteZh: null, deliveryNoteIt: null }, "zh"), null);
});

test("a saved cart restores only for its restaurant, with a pending intent matching its lines", () => {
  assert.deepEqual(restoreOnlineCart(null, restaurant), emptyOnlineCart(restaurant));
  const cart = filled();
  const pending = createOnlineIntent(cart, form, requestId, offline);
  const saved = JSON.stringify({ ...cart, pending });
  assert.deepEqual(restoreOnlineCart(saved, restaurant), { ...cart, pending });
  assert.deepEqual(restoreOnlineCart(JSON.stringify(cart), restaurant), cart);

  throwsIssue(() => restoreOnlineCart(saved, "00000000-0000-4000-8000-000000000099"), "damaged");
  throwsIssue(
    () => restoreOnlineCart(JSON.stringify({ ...cart, version: 3 }), restaurant),
    "damaged",
  );
  throwsIssue(() => restoreOnlineCart("{", restaurant), "damaged");
  // A pending intent whose price or phone no longer matches its frozen lines is never resent.
  const tampered = { ...pending, items: [{ ...pending.items[0], expectedUnitPriceCents: 1 }] };
  throwsIssue(
    () => restoreOnlineCart(JSON.stringify({ ...cart, pending: tampered }), restaurant),
    "damaged",
  );
  throwsIssue(
    () =>
      restoreOnlineCart(
        JSON.stringify({ ...cart, pending: { ...pending, customerPhone: "+39 333" } }),
        restaurant,
      ),
    "damaged",
  );
});

test("an understood rejection frees the cart; after an unknown result only one that proves nothing was stored", () => {
  for (const code of [
    "VALIDATION_FAILED",
    "MENU_CHANGED",
    "ONLINE_PAUSED",
    "ONLINE_CLOSED",
    "ONLINE_BUSY",
    "ONLINE_NOT_OFFERED",
    "SERVICE_SUSPENDED",
    "DELIVERY_NOT_OFFERED",
    "COUPON_INVALID",
    "DELIVERY_MIN_ORDER",
    "DELIVERY_QUOTE_INVALID",
    "ONLINE_PICKUP_SLOT_CHANGED",
    "ONLINE_LINK_NOT_FOUND",
    "CSRF_VALIDATION_FAILED",
    "RATE_LIMITED",
  ])
    assert.equal(submissionFailure(409, code, false), "editable", code);
  // A retry after an unknown result frees the cart only when the rejection proves no request was stored.
  for (const code of [
    "MENU_CHANGED",
    "ONLINE_CLOSED",
    "ONLINE_BUSY",
    "SERVICE_SUSPENDED",
    "COUPON_INVALID",
    "DELIVERY_MIN_ORDER",
    "DELIVERY_QUOTE_INVALID",
    "PAYMENT_METHOD_NOT_ALLOWED",
  ])
    assert.equal(submissionFailure(409, code, true), "editable", code);
  // The payment page could not be created after the request was stored: never freed.
  assert.equal(submissionFailure(503, "ONLINE_PAYMENT_UNAVAILABLE", false), "unknown");
  for (const code of [
    "VALIDATION_FAILED",
    "ONLINE_LINK_NOT_FOUND",
    "CSRF_VALIDATION_FAILED",
    "RATE_LIMITED",
    "SOMETHING_ELSE",
  ])
    assert.equal(submissionFailure(409, code, true), "unknown", code);
  assert.equal(submissionFailure(null, null, true), "unknown");
  assert.equal(submissionFailure(null, null, false), "unknown");
  assert.equal(submissionFailure(502, null, false), "unknown");
  assert.equal(submissionFailure(400, "SOMETHING_ELSE", false), "unknown");
});

test("the status link is remembered per restaurant and ignored when malformed", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  const token = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd";
  assert.equal(readOrderToken(restaurant, storage), null);
  saveOrderToken(restaurant, token, storage);
  assert.equal(values.get(orderTokenKey(restaurant)), token);
  assert.equal(readOrderToken(restaurant, storage), token);
  assert.equal(readOrderToken("other", storage), null);
  values.set(orderTokenKey(restaurant), "../not a token");
  assert.equal(readOrderToken(restaurant, storage), null);
  const newer = "n".repeat(43);
  saveOrderToken(restaurant, newer, storage);
  assert.equal(clearOrderToken(restaurant, token, storage), newer);
  assert.equal(readOrderToken(restaurant, storage), newer);
  assert.equal(clearOrderToken(restaurant, newer, storage), null);
  assert.equal(values.size, 0);
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readOrderToken(restaurant, broken), null);
  saveOrderToken(restaurant, token, broken);
  clearOrderToken(restaurant, token, broken);
});

type Status = Pick<
  OnlineOrder,
  | "phase"
  | "sessionStatus"
  | "closeReason"
  | "items"
  | "fulfillment"
  | "rejectReason"
  | "totalAmountCents"
> &
  Partial<Pick<OnlineOrder, "payment" | "paymentVerifying">>;
const line = (status: OnlineOrder["items"][number]["status"]) => ({
  itemCode: null,
  nameZh: null,
  nameIt: "Ramen",
  nameEn: null,
  unitPriceCents: 1200,
  quantity: 1,
  remark: null,
  options: [],
  status,
});
const order = (patch: Partial<Status>): Status => ({
  phase: "ACCEPTED",
  sessionStatus: "ACTIVE",
  closeReason: null,
  items: [line("NEW")],
  fulfillment: "PICKUP",
  rejectReason: null,
  totalAmountCents: 2400,
  ...patch,
});

test("the status page follows the phase, then the session and its dishes", () => {
  const cases: [Partial<Status>, string, string, boolean][] = [
    [{ phase: "WAITING", sessionStatus: null, items: [line(null)] }, "waiting", "waiting", false],
    [
      {
        phase: "AWAITING_PAYMENT",
        sessionStatus: null,
        payment: {
          amountCents: 2400,
          authorized: false,
          captured: false,
          testMode: false,
          released: false,
          refundCents: null,
          refunded: false,
        },
      },
      "awaitingPayment",
      "awaitingPayment",
      false,
    ],
    [
      { phase: "AWAITING_PAYMENT", sessionStatus: null, paymentVerifying: true },
      "paymentVerifying",
      "paymentVerifying",
      false,
    ],
    // Expired before payment: nothing reached the restaurant.
    [
      {
        phase: "EXPIRED",
        sessionStatus: null,
        payment: {
          amountCents: 2400,
          authorized: false,
          captured: false,
          testMode: false,
          released: false,
          refundCents: null,
          refunded: false,
        },
      },
      "unpaid",
      "unpaid",
      true,
    ],
    // Paid, but the restaurant did not confirm in time: an ordinary expiry, whose hold is released.
    [
      {
        phase: "EXPIRED",
        sessionStatus: null,
        payment: {
          amountCents: 2400,
          authorized: true,
          captured: false,
          testMode: false,
          released: false,
          refundCents: null,
          refunded: false,
        },
      },
      "expired",
      "expired",
      true,
    ],
    [{ phase: "EXPIRED", sessionStatus: null, items: [line(null)] }, "expired", "expired", true],
    [
      { phase: "REJECTED", sessionStatus: null, rejectReason: "SOLD_OUT" },
      "rejected",
      "rejectedSoldOut",
      true,
    ],
    [
      { phase: "REJECTED", sessionStatus: null, rejectReason: "BUSY" },
      "rejected",
      "rejectedBusy",
      true,
    ],
    [
      { phase: "REJECTED", sessionStatus: null, rejectReason: "CLOSING" },
      "rejected",
      "rejectedClosing",
      true,
    ],
    [
      {
        phase: "REJECTED",
        sessionStatus: null,
        rejectReason: "OUT_OF_RANGE",
        fulfillment: "DELIVERY",
      },
      "rejected",
      "rejectedOutOfRange",
      true,
    ],
    [
      {
        phase: "REJECTED",
        sessionStatus: null,
        rejectReason: "BELOW_MIN_ORDER",
        fulfillment: "DELIVERY",
      },
      "rejected",
      "rejectedBelowMinOrder",
      true,
    ],
    [{ phase: "REJECTED", sessionStatus: null }, "rejected", "rejectedNoReason", true],
    [{ items: [line("NEW"), line("READY")] }, "preparing", "preparingPickup", false],
    [{ fulfillment: "DELIVERY" }, "preparing", "preparingDelivery", false],
    [{ items: [line("READY"), line("CANCELLED")] }, "ready", "readyPickup", false],
    [{ items: [line("READY")], fulfillment: "DELIVERY" }, "ready", "readyDelivery", false],
    [{ items: [line("CANCELLED"), line("CANCELLED")] }, "allCancelled", "allCancelled", false],
    [{ sessionStatus: "CLOSED", closeReason: "PAID" }, "collected", "completed", true],
    [
      { sessionStatus: "CLOSED", closeReason: "PAID", fulfillment: "DELIVERY" },
      "collected",
      "completed",
      true,
    ],
    [{ sessionStatus: "CLOSED", closeReason: "NO_SHOW" }, "closed", "closed", true],
    [
      { sessionStatus: "CLOSED", closeReason: "VOIDED", items: [line("CANCELLED")] },
      "closed",
      "closed",
      true,
    ],
  ];
  for (const [patch, view, copy, ended] of cases) {
    const value = order(patch);
    assert.equal(orderView(value), view, JSON.stringify(patch));
    assert.equal(statusCopy(value), copy, JSON.stringify(patch));
    assert.equal(orderEnded(value), ended, JSON.stringify(patch));
  }
});

// The card is held while the restaurant decides, charged on acceptance and released otherwise; a
// closure or a charge without an order refunds, and the page keeps reading until that step is done.
test("the payment line follows the hold, the charge, the release and the refund", () => {
  const paid = (
    authorized: boolean,
    captured: boolean,
    settled: { released?: boolean; refundCents?: number | null; refunded?: boolean } = {},
  ) => ({
    payment: {
      amountCents: 2400,
      authorized,
      captured,
      testMode: false,
      released: false,
      refundCents: null,
      refunded: false,
      ...settled,
    },
  });
  const unaccepted = { sessionStatus: null, items: [line(null)] };
  const cases: [Partial<OnlineOrder>, string | null, boolean][] = [
    [{}, null, false],
    [{ phase: "AWAITING_PAYMENT", ...unaccepted, ...paid(false, false) }, null, false],
    [{ phase: "EXPIRED", ...unaccepted, ...paid(false, false) }, null, false],
    [{ phase: "WAITING", ...unaccepted, ...paid(true, false) }, "held", false],
    [{ phase: "EXPIRED", ...unaccepted, ...paid(true, false) }, "releasing", true],
    [{ phase: "REJECTED", ...unaccepted, ...paid(true, false) }, "releasing", true],
    [
      { phase: "REJECTED", ...unaccepted, ...paid(true, false, { released: true }) },
      "released",
      false,
    ],
    // Charged, but the order was never created: refunded in full.
    [
      { phase: "EXPIRED", ...unaccepted, ...paid(true, true, { refundCents: 2400 }) },
      "refunding",
      true,
    ],
    [
      {
        phase: "EXPIRED",
        ...unaccepted,
        ...paid(true, true, { refundCents: 2400, refunded: true }),
      },
      "refunded",
      false,
    ],
    [paid(true, true), "paid", false],
    // Accepted and still open with dishes cancelled: closing will refund the difference, or everything.
    [{ totalAmountCents: 1700, ...paid(true, true) }, "refundOnClose", false],
    [
      { items: [line("CANCELLED")], totalAmountCents: 0, ...paid(true, true) },
      "refundOnClose",
      false,
    ],
    [{ sessionStatus: "CLOSED", closeReason: "PAID", ...paid(true, true) }, "paid", false],
    [
      { sessionStatus: "CLOSED", closeReason: "PAID", ...paid(true, true, { refundCents: 0 }) },
      "paid",
      false,
    ],
    [
      {
        sessionStatus: "CLOSED",
        closeReason: "NO_SHOW",
        ...paid(true, true, { refundCents: 1200 }),
      },
      "refunding",
      true,
    ],
    [
      {
        sessionStatus: "CLOSED",
        closeReason: "VOIDED",
        ...paid(true, true, { refundCents: 2400, refunded: true }),
      },
      "refunded",
      false,
    ],
  ];
  for (const [patch, expected, settling] of cases) {
    const value = order(patch);
    assert.equal(paymentLine(value), expected, JSON.stringify(patch));
    assert.equal(paymentSettling(value), settling, JSON.stringify(patch));
  }
});

// An order paid to the restaurant says what to pay at pickup or on delivery while its bill is open.
test("an accepted offline order asks for its open bill", () => {
  const unaccepted = { sessionStatus: null, items: [line(null)] };
  const cases: [Partial<Status>, number | null][] = [
    [{}, 2400],
    [{ fulfillment: "DELIVERY", totalAmountCents: 2200 }, 2200],
    [{ items: [line("READY")] }, 2400],
    [{ phase: "WAITING", ...unaccepted }, null],
    [{ phase: "REJECTED", ...unaccepted }, null],
    [{ sessionStatus: "CLOSED", closeReason: "PAID" }, null],
    [{ items: [line("CANCELLED")], totalAmountCents: 0 }, null],
    [
      {
        payment: {
          amountCents: 2400,
          authorized: true,
          captured: true,
          testMode: false,
          released: false,
          refundCents: null,
          refunded: false,
        },
      },
      null,
    ],
  ];
  for (const [patch, expected] of cases)
    assert.equal(amountDue(order(patch)), expected, JSON.stringify(patch));
});

// Three steps (sent, accepted, ready); a collected order is past the last one, every step done.
test("only an order going ahead shows its progress", () => {
  const expected: Record<OrderView, number | null> = {
    awaitingPayment: null,
    paymentVerifying: null,
    unpaid: null,
    accepted: null,
    waiting: 0,
    preparing: 1,
    scheduled: 1,
    ready: 2,
    collected: 3,
    expired: null,
    rejected: null,
    allCancelled: null,
    closed: null,
  };
  for (const [view, step] of Object.entries(expected))
    assert.equal(orderProgress(view as OrderView), step, view);
});

test("a confirmed coupon travels in the intent and restores only exactly as saved", () => {
  const coupon = { code: "ESTATE10", percentOff: 10 };
  const cart = filled();
  const intent = createOnlineIntent(cart, { ...form, coupon }, requestId, offline);
  assert.deepEqual(intent.coupon, coupon);
  const saved = { ...cart, pending: intent };
  assert.deepEqual(restoreOnlineCart(JSON.stringify(saved), restaurant), saved);
  // Damaged coupons never restore: one this page would not have confirmed, or a missing field.
  for (const changed of [
    { ...intent, coupon: { code: "estate10", percentOff: 10 } },
    { ...intent, coupon: undefined },
    { ...intent, coupon: { code: "ESTATE10" } },
  ])
    throwsIssue(
      () => restoreOnlineCart(JSON.stringify({ ...cart, pending: changed }), restaurant),
      "damaged",
    );
  // Only a code the restaurant confirmed (normalized, 1-50 %) can be sent.
  for (const bad of [
    { code: "estate10", percentOff: 10 },
    { code: "ESTATE10", percentOff: 0 },
    { code: "ESTATE10", percentOff: 51 },
    { code: "ES", percentOff: 10 },
  ])
    throwsIssue(
      () => createOnlineIntent(cart, { ...form, coupon: bad }, requestId, offline),
      "limits",
    );
});

test("the coupon discount rounds down to the cent like the server", () => {
  assert.equal(couponDiscountCents(2400, 10), 240);
  assert.equal(couponDiscountCents(1999, 15), 299);
  assert.equal(couponDiscountCents(1, 50), 0);
  assert.equal(
    couponDiscountCents(Number.MAX_SAFE_INTEGER, 50),
    Math.floor(Number.MAX_SAFE_INTEGER / 2),
  );
});

test("the panel and bar apply a coupon only during checkout, using the reviewed sale price", () => {
  const cart = addItem(emptyOnlineCart(restaurant), item);
  const review = addItem(emptyOnlineCart(restaurant), { ...item, salePriceCents: 990 });
  const coupon = { code: "ESTATE15", percentOff: 15 };
  const checkout = { ...form, coupon };

  // A coupon retained in the form does not discount the ordinary cart or a cart returned for editing.
  assert.deepEqual(onlineCartAmounts(cart, null, checkout), {
    itemsCents: 1200,
    coupon: null,
    discountCents: 0,
    totalCents: 1200,
    deliveryFeeCents: null,
    payableCents: 1200,
  });
  assert.deepEqual(onlineCartAmounts(cart, review, checkout), {
    itemsCents: 990,
    coupon,
    discountCents: 148,
    totalCents: 842,
    deliveryFeeCents: null,
    payableCents: 842,
  });
  assert.deepEqual(onlineCartAmounts(cart, review, form), {
    itemsCents: 990,
    coupon: null,
    discountCents: 0,
    totalCents: 990,
    deliveryFeeCents: null,
    payableCents: 990,
  });
});

test("the delivery minimum compares the total shown, which takes the coupon off during checkout", () => {
  const cart = addItem(addItem(emptyOnlineCart(restaurant), item), item);
  const checkout = { ...delivery, coupon: { code: "ESTATE10", percentOff: 10 } };
  const shown = (review: OnlineCart | null) => onlineCartAmounts(cart, review, checkout).totalCents;
  assert.equal(deliveryShortfallCents(shown(null), null), 0);
  // 24 € of dishes reach 24 € while editing; with 10% off at checkout they fall 2.40 € short.
  assert.equal(deliveryShortfallCents(shown(null), 2400), 0);
  assert.equal(deliveryShortfallCents(shown(cart), 2400), 240);
  assert.equal(deliveryShortfallCents(shown(cart), 2160), 0);
  assert.equal(deliveryShortfallCents(shown(cart), 2161), 1);
});

test("a delivery must reach its band's minimum: the quoted band's, otherwise the lowest band's", () => {
  const band = (maxMeters: number, minOrderCents: number | null) => ({
    maxMeters,
    feeCents: 200,
    minOrderCents,
    freeDeliveryMinCents: null,
  });
  const tiers = [band(3000, 1500), band(6000, 2500), band(9000, 3000)];
  // Quoted: the band the address falls in, even when it has none.
  assert.equal(deliveryMinOrderCents(tiers, tiers[1]), 2500);
  assert.equal(deliveryMinOrderCents([band(3000, null)], band(3000, null)), null);
  // Not quoted: the lowest any band asks, whatever their order; nothing when one band asks nothing,
  // because the order may be for that band, and nothing without bands.
  assert.equal(deliveryMinOrderCents([tiers[2], tiers[0], tiers[1]], null), 1500);
  assert.equal(deliveryMinOrderCents([...tiers, band(12_000, null)], null), null);
  assert.equal(deliveryMinOrderCents([], null), null);

  // The delivery choice names the one minimum, or the lowest "from" when they differ.
  assert.deepEqual(deliveryMinimumLabel(tiers), { cents: 1500, varies: true });
  assert.deepEqual(deliveryMinimumLabel([band(3000, 1500), band(6000, 1500)]), {
    cents: 1500,
    varies: false,
  });
  assert.equal(deliveryMinimumLabel([band(3000, null), band(6000, 2500)]), null);
  assert.equal(deliveryMinimumLabel([]), null);
});

test("an unknown submission keeps its saved coupon amount after reload, ahead of the form", () => {
  const cart = addItem(emptyOnlineCart(restaurant), { ...item, salePriceCents: 990 });
  const coupon = { code: "ESTATE15", percentOff: 15 };
  const pending = createOnlineIntent(cart, { ...form, coupon }, requestId, offline);
  const restored = restoreOnlineCart(JSON.stringify({ ...cart, pending }), restaurant);
  const expected = {
    itemsCents: 990,
    coupon,
    discountCents: 148,
    totalCents: 842,
    deliveryFeeCents: null,
    payableCents: 842,
  };

  assert.deepEqual(onlineCartAmounts(restored, null, form), expected);
  assert.deepEqual(
    onlineCartAmounts(restored, cart, { ...form, coupon: { code: "ALTRO50", percentOff: 50 } }),
    expected,
  );

  // An explicit null in the saved intent must not fall back to a coupon in the checkout form.
  const withoutCoupon = { ...cart, pending: createOnlineIntent(cart, form, requestId, offline) };
  assert.deepEqual(onlineCartAmounts(withoutCoupon, cart, { coupon }), {
    itemsCents: 990,
    coupon: null,
    discountCents: 0,
    totalCents: 990,
    deliveryFeeCents: null,
    payableCents: 990,
  });
});

test("source-cap refusals prove an unknown submission was not stored, browser-cookie failures do not", () => {
  for (const code of ["ONLINE_BROWSER_PENDING", "ONLINE_IP_WAITING_LIMIT"]) {
    assert.equal(submissionFailure(409, code, false), "editable");
    assert.equal(submissionFailure(409, code, true), "editable");
  }
  assert.equal(submissionFailure(400, "ONLINE_BROWSER_REQUIRED", false), "editable");
  assert.equal(submissionFailure(400, "ONLINE_BROWSER_REQUIRED", true), "unknown");
});

test("a browser conflict link requires a valid token, number and expiry", () => {
  const submission = { statusToken: "A".repeat(43), number: 1, expiresAt: "2026-11-16T12:10:00Z" };
  assert.deepEqual(existingSubmission(submission), submission);
  for (const value of [
    null,
    {},
    { ...submission, number: -1 },
    { ...submission, statusToken: "/unsafe" },
    { ...submission, expiresAt: "invalid" },
  ]) {
    assert.equal(existingSubmission(value), null);
  }
});

test("Turnstile failure frees a first rejected intent but preserves an unknown result", () => {
  assert.equal(submissionFailure(400, "ONLINE_VERIFICATION_FAILED", false), "editable");
  assert.equal(submissionFailure(400, "ONLINE_VERIFICATION_FAILED", true), "unknown");
  assert.equal(submissionFailure(503, "ONLINE_VERIFICATION_UNAVAILABLE", false), "unknown");
  assert.equal(submissionFailure(503, "ONLINE_VERIFICATION_UNAVAILABLE", true), "unknown");
});

const quoted: AddressQuote = {
  address: "Via Roma 1, Milano",
  result: "QUOTED",
  town: "Milano",
  distanceMeters: 2500,
  feeCents: 200,
  quote: "signed-quote",
};

test("a delivery quote counts only for the address it was asked about", () => {
  const form = { ...delivery, quote: quoted };
  assert.equal(currentQuote(form), quoted);
  assert.equal(feeStatus(form, true), "QUOTED");
  // A quote already given stays with the amounts and the order even if automatic quotes stop; any
  // other answer goes back to the price list then.
  assert.equal(feeStatus(form, false), "QUOTED");
  assert.equal(feeStatus({ ...delivery, quote: null }, false), "manual");
  const outOfRange = { ...quoted, result: "OUT_OF_RANGE" as const, feeCents: null, quote: null };
  assert.equal(feeStatus({ ...form, quote: outOfRange }, false), "manual");
  // Surrounding spaces don't change the address; any other change, spacing included, needs a new
  // lookup, because the server binds the quote to this text.
  assert.equal(feeStatus({ ...form, address: " Via Roma 1, Milano " }, true), "QUOTED");
  assert.equal(feeStatus({ ...form, address: "Via Roma  1, Milano" }, true), "lookup");
  assert.equal(feeStatus({ ...form, address: "Via Roma 10, Milano" }, true), "lookup");
  assert.equal(feeStatus({ ...delivery, quote: null }, true), "lookup");
  assert.equal(
    feeStatus({ ...form, quote: { ...quoted, result: "OUT_OF_RANGE", feeCents: null } }, true),
    "OUT_OF_RANGE",
  );

  assert.deepEqual(createOnlineIntent(filled(), form, requestId, offline).deliveryQuote, {
    quote: "signed-quote",
    feeCents: 200,
    town: "Milano",
    distanceMeters: 2500,
  });
  for (const other of [
    { ...form, fulfillment: "PICKUP" as const },
    { ...form, address: "Via Roma 10, Milano" },
    { ...form, quote: { ...quoted, result: "UNKNOWN" as const, feeCents: null, quote: null } },
  ])
    assert.equal(createOnlineIntent(filled(), other, requestId, offline).deliveryQuote, null);
});

test("a quoted fee joins the total during checkout and stays with an unknown submission", () => {
  const cart = filled();
  const form = { ...delivery, quote: quoted };
  const tier = { maxMeters: 3000, feeCents: 200, minOrderCents: null, freeDeliveryMinCents: null };
  const amounts = onlineCartAmounts(cart, cart, form, tier);
  assert.equal(amounts.deliveryFeeCents, 200);
  assert.equal(amounts.payableCents, amounts.totalCents + 200);
  // Editing the cart shows the dishes only; the delivery minimum never counts the fee.
  assert.equal(onlineCartAmounts(cart, null, form).deliveryFeeCents, null);

  const pending = createOnlineIntent(cart, form, requestId, offline);
  const saved = JSON.stringify({ ...cart, pending });
  const restored = restoreOnlineCart(saved, restaurant);
  assert.deepEqual(restored.pending, pending);
  assert.equal(onlineCartAmounts(restored, null, { ...delivery }).deliveryFeeCents, 200);
  // A pickup intent never carries a quote: such a saved intent is damaged.
  throwsIssue(
    () =>
      restoreOnlineCart(
        JSON.stringify({ ...cart, pending: { ...pending, fulfillment: "PICKUP" } }),
        restaurant,
      ),
    "damaged",
  );
});

test("checkout reprices the matching band after a coupon and freezes the fee actually shown", () => {
  const cart = filled();
  const form = { ...delivery, quote: quoted };
  const tiers = [
    { maxMeters: 2000, feeCents: 100, minOrderCents: null, freeDeliveryMinCents: 2400 },
    { maxMeters: 4000, feeCents: 200, minOrderCents: null, freeDeliveryMinCents: 2400 },
    { maxMeters: 6000, feeCents: 400, minOrderCents: null, freeDeliveryMinCents: 3000 },
  ];
  const band = quotedDeliveryTier(form, tiers);
  assert.equal(band, tiers[1]);
  assert.equal(
    quotedDeliveryTier({ ...form, quote: { ...quoted, distanceMeters: 5000 } }, tiers),
    tiers[2],
  );
  assert.equal(quotedDeliveryTier({ ...form, address: "Other address" }, tiers), null);
  const free = onlineCartAmounts(cart, cart, form, band);
  assert.equal(free.deliveryFeeCents, 0);
  const withCoupon = { ...form, coupon: { code: "EAT10", percentOff: 10 } };
  const discounted = onlineCartAmounts(cart, cart, withCoupon, band);
  assert.deepEqual(
    [discounted.totalCents, discounted.deliveryFeeCents, discounted.payableCents],
    [2160, 200, 2360],
  );
  assert.equal(freeDeliveryShortfall(band!, discounted.totalCents), 240);
  const pending = createOnlineIntent(cart, form, requestId, offline, free.deliveryFeeCents!);
  assert.deepEqual(pending.deliveryQuote, {
    quote: "signed-quote",
    feeCents: 0,
    town: "Milano",
    distanceMeters: 2500,
  });
  const restored = restoreOnlineCart(JSON.stringify({ ...cart, pending }), restaurant);
  assert.equal(onlineCartAmounts(restored, cart, withCoupon, tiers[2]).deliveryFeeCents, 0);
  assert.equal(submissionFailure(409, "DELIVERY_FEE_CHANGED", true), "editable");
});

test("the request body leaves the quote's town and distance in the tab", () => {
  const cart = filled();
  const intent = createOnlineIntent(cart, { ...delivery, quote: quoted }, requestId, online);
  const { deliveryQuote, ...rest } = intent;
  assert.deepEqual(deliveryQuote, {
    quote: "signed-quote",
    feeCents: 200,
    town: "Milano",
    distanceMeters: 2500,
  });
  assert.deepEqual(submissionBody(intent), {
    ...rest,
    deliveryQuote: { quote: "signed-quote", feeCents: 200 },
  });
  const pickup = createOnlineIntent(cart, form, requestId, offline);
  assert.deepEqual(submissionBody(pickup), pickup);

  // A town may be unknown; otherwise the saved town and distance must be as the server gave them.
  const noTown = { ...intent, deliveryQuote: { ...deliveryQuote!, town: null } };
  assert.deepEqual(
    restoreOnlineCart(JSON.stringify({ ...cart, pending: noTown }), restaurant).pending,
    noTown,
  );
  for (const quote of [
    { ...deliveryQuote!, town: undefined },
    { ...deliveryQuote!, town: "" },
    { ...deliveryQuote!, town: 5 },
    { ...deliveryQuote!, distanceMeters: undefined },
    { ...deliveryQuote!, distanceMeters: 0 },
    { ...deliveryQuote!, distanceMeters: 1.5 },
    { ...deliveryQuote!, distanceMeters: "2500" },
  ])
    throwsIssue(
      () =>
        restoreOnlineCart(
          JSON.stringify({ ...cart, pending: { ...intent, deliveryQuote: quote } }),
          restaurant,
        ),
      "damaged",
    );
});

test("freeing an unpaid intent refills checkout as the order was sent, its quote included", () => {
  const cart = filled();
  const sent = {
    ...delivery,
    payment: "ONLINE" as const,
    coupon: { code: "EAT10", percentOff: 10 },
    quote: quoted,
  };
  const tiers = [
    { maxMeters: 2000, feeCents: 100, minOrderCents: null, freeDeliveryMinCents: null },
    { maxMeters: 4000, feeCents: 300, minOrderCents: null, freeDeliveryMinCents: 3000 },
  ];
  // Two ramen less 10% stay below the band's free delivery.
  const fee = onlineCartAmounts(
    cart,
    cart,
    sent,
    quotedDeliveryTier(sent, tiers),
  ).deliveryFeeCents!;
  assert.equal(fee, 300);
  const intent = createOnlineIntent(cart, sent, requestId, online, fee);
  const refilled = checkoutFormFromIntent(intent, null);
  assert.deepEqual(refilled, {
    fulfillment: "DELIVERY",
    payment: "ONLINE",
    name: "Marco Rossi",
    phone: "+393331234567",
    address: "Via Roma 1, Milano",
    notes: "Citofono 3",
    coupon: { code: "EAT10", percentOff: 10 },
    quote: { ...quoted, feeCents: 300 },
  });
  // Checking out again unchanged sends the same request.
  assert.deepEqual(createOnlineIntent(cart, refilled, requestId, online, fee), intent);

  // The saved distance prices changed dishes with the current bands, without a new lookup.
  assert.equal(feeStatus(refilled, true), "QUOTED");
  assert.equal(currentQuote(refilled), refilled.quote);
  assert.equal(quotedDeliveryTier(refilled, tiers), tiers[1]);
  const more = addItem(cart, item);
  assert.equal(onlineCartAmounts(more, more, refilled, tiers[1]).deliveryFeeCents, 0);
  // Another address needs a lookup again.
  assert.equal(feeStatus({ ...refilled, address: "Via Roma 10, Milano" }, true), "lookup");
});

test("a refilled reservation keeps its time while offered, and otherwise asks for another", () => {
  const cart = filled();
  const time = "2026-11-22T17:00:00Z";
  const today = { date: "2026-11-21", periods: [["2026-11-21T17:00:00Z"]] };
  const tomorrow = { date: "2026-11-22", periods: [["2026-11-22T16:45:00Z", time]] };
  const calendar = { today: today.date, days: [today, tomorrow] };
  const offered = calendar.days.flatMap((day) => day.periods.flat());
  const scheduled = {
    ...form,
    payment: "ONLINE" as const,
    pickupDate: tomorrow.date,
    pickupTime: time,
  };
  const intent = createOnlineIntent(cart, scheduled, requestId, online);
  const refilled = checkoutFormFromIntent(intent, calendar);
  assert.deepEqual([refilled.pickupDate, refilled.pickupTime], [tomorrow.date, time]);
  assert.equal(pickupTimeIssue(refilled, offered), null);
  assert.deepEqual(
    paymentOptions(
      { mode: "EITHER", prepayScheduledPickup: true, testMode: true },
      refilled,
      "manual",
    ),
    ["ONLINE"],
  );
  assert.deepEqual(createOnlineIntent(cart, refilled, requestId, online), intent);

  // The time is no longer offered: no day, and checkout asks for another time.
  const stale = checkoutFormFromIntent(intent, { ...calendar, days: [today] });
  assert.deepEqual([stale.pickupDate, stale.pickupTime], [undefined, time]);
  assert.equal(pickupTimeIssue(stale, today.periods.flat()), "unavailable");

  // An immediate pickup restores without a time.
  assert.deepEqual(
    checkoutFormFromIntent(createOnlineIntent(cart, form, requestId, online), calendar),
    {
      fulfillment: "PICKUP",
      payment: "ONLINE",
      name: "Marco Rossi",
      phone: "+393331234567",
      address: "",
      notes: "",
      coupon: null,
      quote: null,
    },
  );
});

test("the menu offers paying another unpaid order only while nothing waits for the restaurant", () => {
  const order = (token: string, number: number) => ({
    statusToken: token.repeat(43),
    number,
    expiresAt: "2026-11-21T11:35:00Z",
  });
  const unpaid = order("a", 5);
  const waiting = order("b", 6);
  const none = { own: undefined, released: null };
  assert.equal(otherUnpaidOrder(undefined, none), null);
  assert.equal(otherUnpaidOrder({ pending: null, awaitingPayment: null }, none), null);
  assert.equal(otherUnpaidOrder({ pending: null, awaitingPayment: unpaid }, none), unpaid);
  assert.equal(otherUnpaidOrder({ pending: waiting, awaitingPayment: unpaid }, none), null);
  // Never the cart's own order, nor one given up on in this tab.
  const context = { pending: null, awaitingPayment: unpaid };
  assert.equal(otherUnpaidOrder(context, { own: unpaid.statusToken, released: null }), null);
  assert.equal(otherUnpaidOrder(context, { own: undefined, released: unpaid.statusToken }), null);
  const verifying = { ...unpaid, paymentVerifying: true };
  assert.equal(
    otherUnpaidOrder(
      { pending: null, awaitingPayment: verifying },
      { own: undefined, released: unpaid.statusToken },
    ),
    verifying,
  );
  assert.equal(
    otherUnpaidOrder(context, { own: "c".repeat(43), released: "d".repeat(43) }),
    unpaid,
  );
});

test("a quoted delivery must fit before discounts, including during unknown-result recovery", () => {
  const cart = filled();
  const form = { ...delivery, quote: quoted, coupon: { code: "EAT10", percentOff: 10 } };
  const feeAtLimit = Number.MAX_SAFE_INTEGER - 2400;
  const band = {
    maxMeters: 3000,
    feeCents: feeAtLimit,
    minOrderCents: null,
    freeDeliveryMinCents: null,
  };
  const good = createOnlineIntent(cart, form, requestId, offline, feeAtLimit);
  assert.equal(
    onlineCartAmounts(cart, cart, form, band).payableCents,
    Number.MAX_SAFE_INTEGER - 240,
  );
  const tooHigh = { ...band, feeCents: feeAtLimit + 1 };
  assert.equal(onlineCartAmounts(cart, cart, form, tooHigh).payableCents, null);
  throwsIssue(() => createOnlineIntent(cart, form, requestId, offline, tooHigh.feeCents), "amount");
  assert.equal(
    onlineCartAmounts(cart, cart, form, { ...tooHigh, freeDeliveryMinCents: 2160 }).payableCents,
    2160,
  );
  assert.equal(createOnlineIntent(cart, form, requestId, offline, 0).deliveryQuote?.feeCents, 0);

  const legacy = { ...good, deliveryQuote: { ...good.deliveryQuote!, feeCents: tooHigh.feeCents } };
  const restored = restoreOnlineCart(JSON.stringify({ ...cart, pending: legacy }), restaurant);
  assert.deepEqual(restored.pending, legacy);
  assert.equal(onlineCartAmounts(restored, null, form).payableCents, null);
  assert.equal(submissionFailure(409, "DELIVERY_TOTAL_TOO_LARGE", true), "editable");
});

test("scheduled pickup travels with the original frozen submission", () => {
  const cart = filled();
  const pickupTime = "2026-11-22T11:00:00Z";
  const pending = createOnlineIntent(cart, { ...form, pickupTime }, requestId, offline);
  assert.equal(pending.requestedPickupAt, pickupTime);
  assert.deepEqual(
    restoreOnlineCart(JSON.stringify({ ...cart, pending }), restaurant).pending,
    pending,
  );
  throwsIssue(
    () => createOnlineIntent(cart, { ...delivery, pickupTime }, requestId, offline),
    "limits",
  );
});

test("starting a reservation requires an explicit, currently offered pickup time", () => {
  const date = "2026-11-28";
  const time = "2026-11-28T17:00:00Z";
  const cart = addItem(emptyOnlineCart(restaurant), item, []);
  const draft = { ...form, pickupDate: date };
  const selected = { ...draft, pickupTime: time };
  assert.equal(pickupTimeIssue(form, []), null);
  assert.equal(pickupTimeIssue(draft, [time]), "missing");
  assert.throws(() => createOnlineIntent(cart, draft, requestId, offline), CartError);
  assert.equal(pickupTimeIssue(selected, [time]), null);
  assert.equal(pickupTimeIssue(selected, []), "unavailable");
  assert.equal(pickupTimeIssue(selected, [time], time), "unavailable");
});

test("outside the hours the form schedules a pickup on the first day offered", () => {
  const calendar = {
    today: "2026-11-21",
    days: [{ date: "2026-11-21", periods: [["2026-11-21T10:30:00Z", "2026-11-21T10:45:00Z"]] }],
  };
  // As soon as possible and delivery both give way to a pickup still waiting for its time.
  const asap = scheduledOnlyForm(form, calendar);
  assert.deepEqual(
    [asap.fulfillment, asap.pickupDate, asap.pickupTime],
    ["PICKUP", "2026-11-21", undefined],
  );
  assert.equal(pickupTimeIssue(asap, calendar.days[0].periods[0]), "missing");
  const delivery = scheduledOnlyForm(
    { ...form, fulfillment: "DELIVERY", address: "Via Roma 1" },
    calendar,
  );
  assert.deepEqual([delivery.fulfillment, delivery.address], ["PICKUP", "Via Roma 1"]);
  // A pickup already scheduled stays as it is, the same object, so a refresh changes nothing.
  const chosen = { ...form, pickupDate: "2026-11-21", pickupTime: "2026-11-21T10:45:00Z" };
  assert.equal(scheduledOnlyForm(chosen, calendar), chosen);
  // Without a day to offer there is nothing to switch to.
  assert.equal(scheduledOnlyForm(form, { today: "2026-11-21", days: [] }), form);
});

test("a rejected time is hidden while its refreshed calendar is loading", () => {
  const time = "2026-11-22T17:00:00Z";
  const tomorrow = { date: "2026-11-22", periods: [[time]] };
  const nextDay = { date: "2026-11-23", periods: [["2026-11-23T17:00:00Z"]] };
  const calendar = { today: "2026-11-21", days: [tomorrow, nextDay] };
  assert.deepEqual(omitRefusedPickupTime(calendar, time), { ...calendar, days: [nextDay] });
  assert.equal(calendar.days.length, 2);
});

test("a long pickup slot shows its first times until the customer asks for more", () => {
  const quarters = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      new Date(Date.UTC(2026, 11, 12, 11, 30 + 15 * i)).toISOString(),
    );
  const lunch = quarters(12);
  const dinner = quarters(22);
  // A slot of three hours stays whole: folding would hide only a row.
  assert.deepEqual(shownPickupTimes(lunch, undefined, false), { shown: lunch, hidden: 0 });
  assert.deepEqual(shownPickupTimes(dinner, undefined, false), {
    shown: dinner.slice(0, PICKUP_TIMES_SHOWN),
    hidden: dinner.length - PICKUP_TIMES_SHOWN,
  });
  assert.deepEqual(shownPickupTimes(dinner, undefined, true), { shown: dinner, hidden: 0 });
  // A chosen time among the first ones keeps the slot folded; a later one keeps it in view.
  assert.equal(
    shownPickupTimes(dinner, dinner[2], false).hidden,
    dinner.length - PICKUP_TIMES_SHOWN,
  );
  assert.equal(shownPickupTimes(dinner, dinner[PICKUP_TIMES_SHOWN], false).hidden, 0);
  // A time chosen on another day leaves this one folded.
  assert.equal(
    shownPickupTimes(dinner, "2026-12-13T18:00:00.000Z", false).hidden,
    dinner.length - PICKUP_TIMES_SHOWN,
  );
});

test("a reservation stays findable after an immediate order is placed", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  const first = {
    statusToken: "a".repeat(43),
    number: 1,
    expiresAt: "2026-11-21T11:10:00Z",
    requestedPickupAt: "2026-11-22T11:00:00Z",
  };
  rememberOnlineOrder(
    restaurant,
    { ...first, paymentStatus: "AWAITING", paymentUrl: "https://checkout.stripe.test/session" },
    storage,
  );
  assert.deepEqual(JSON.parse([...values.values()][0]), [first]);
  rememberOnlineOrder(
    restaurant,
    { ...first, requestedPickupAt: undefined, statusToken: "b".repeat(43) },
    storage,
  );
  rememberOnlineOrder(restaurant, first, storage);
  assert.deepEqual(readReservations(restaurant, storage), [first]);
  assert.equal(readOrderToken(restaurant, storage), "b".repeat(43));
  assert.deepEqual(readReservations("another restaurant", storage), []);

  const newer = { ...first, statusToken: "c".repeat(43), number: 2 };
  rememberOnlineOrder(restaurant, newer, storage);
  rememberOnlineOrder("another restaurant", first, storage);
  forgetReservations(restaurant, [first.statusToken], storage);
  assert.deepEqual(readReservations(restaurant, storage), [newer]);
  assert.deepEqual(readReservations("another restaurant", storage), [first]);
  assert.equal(readOrderToken(restaurant, storage), "b".repeat(43));
});

test("a confirmed reservation shows its appointment until the kitchen release", () => {
  const booked = { ...order({}), awaitingPreparation: true };
  assert.equal(orderView(booked), "scheduled");
  assert.equal(statusCopy(booked), "scheduled");
  assert.equal(orderEnded(booked), false);
  assert.equal(orderView({ ...booked, awaitingPreparation: false }), "preparing");
  assert.equal(
    orderView({ ...booked, items: [line("READY")], awaitingPreparation: false }),
    "ready",
  );
});
