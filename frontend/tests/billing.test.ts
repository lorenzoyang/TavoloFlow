import test from "node:test";
import assert from "node:assert/strict";
import {
  billAmounts,
  canEditDeliveryFee,
  closedAmountKind,
  closureCopy,
  closureKind,
  confirmationChanged,
  closureRequest,
  readClosures,
  recoveryPath,
  historyDates,
  historyRange,
  historySearch,
  closureKey,
  deliveryFeeRequest,
  noShowAllowed,
  prepaidLedger,
  refundOnClose,
  refundState,
  totalWithFee,
  type BillSummary,
  type Confirmation,
} from "../src/features/billing/state.ts";

const id = "11111111-1111-4111-8111-111111111111";
const bill: BillSummary = {
  sessionId: id,
  channel: "DINE_IN",
  tableId: id,
  tableLabel: "8",
  online: null,
  status: "ACTIVE",
  openedAt: "2026-10-23T12:00:00Z",
  closedAt: null,
  closeReason: null,
  deliveryFeeCents: null,
  billVersion: 3,
  orderCount: 2,
  itemCount: 2,
  newItemCount: 0,
  cancelledItemCount: 0,
  totalAmountCents: 1400,
};

test("only the owner can pay a positive bill; NEW or CLOSED blocks closure", () => {
  assert.equal(closureKind(bill, "OWNER"), "PAID");
  assert.equal(closureKind(bill, "STAFF"), null);
  assert.equal(closureKind({ ...bill, newItemCount: 1 }, "OWNER"), null);
  assert.equal(closureKind({ ...bill, status: "CLOSED" }, "OWNER"), null);
});
test("empty and fully cancelled visits have different zero closure rules", () => {
  assert.equal(closureKind({ ...bill, orderCount: 0, totalAmountCents: 0 }, "STAFF"), "EMPTY");
  assert.equal(
    closureKind({ ...bill, cancelledItemCount: 2, totalAmountCents: 0 }, "STAFF"),
    "VOIDED",
  );
  assert.equal(closureKind({ ...bill, cancelledItemCount: 1, totalAmountCents: 0 }, "OWNER"), null);
});
test("confirmation keeps its original amount and version after a background change", () => {
  const snapshot: Confirmation = { kind: "PAID", bill: { ...bill } };
  const updated = { ...bill, billVersion: 4, totalAmountCents: 2100 };
  assert.equal(confirmationChanged(snapshot, updated), true);
  assert.deepEqual(closureRequest(snapshot), {
    path: `/api/owner/sessions/${id}/checkout`,
    body: { expectedBillVersion: 3, confirmedTotalCents: 1400 },
  });
  assert.equal(confirmationChanged(snapshot, { ...bill }), false);
});
test("closure or a changed visit invalidates the old confirmation", () => {
  const snapshot: Confirmation = { kind: "PAID", bill };
  assert.equal(confirmationChanged(snapshot, { ...bill, status: "CLOSED" }), true);
  assert.equal(confirmationChanged(snapshot, { ...bill, sessionId: "other" }), true);
  assert.equal(confirmationChanged(snapshot, { ...bill, newItemCount: 1 }), true);
});
test("zero closure explicitly confirms departure and never uses checkout", () => {
  for (const kind of ["EMPTY", "VOIDED"] as const) {
    const request = closureRequest({ kind, bill: { ...bill, totalAmountCents: 0 } });
    assert.equal(
      request.path,
      `/api/staff/sessions/${id}/${kind === "EMPTY" ? "close-empty" : "close-void"}`,
    );
    assert.deepEqual(request.body, {
      expectedBillVersion: 3,
      confirmedTotalCents: 0,
      guestsLeftConfirmed: true,
    });
  }
});
test("reload recovery retains only original visit and closure kind", () => {
  const rows = readClosures(
    JSON.stringify([
      { sessionId: id, kind: "PAID", amount: 1400, secret: "ignored" },
      { sessionId: id, kind: "EMPTY" },
      { sessionId: "bad", kind: "PAID" },
    ]),
  );
  assert.deepEqual(rows, [{ sessionId: id, kind: "PAID" }]);
  assert.equal(recoveryPath(rows[0]), `/api/staff/sessions/${id}`);
  assert.deepEqual(readClosures("broken"), []);
  assert.deepEqual(readClosures("{}"), []);
});
test("history URL keeps exact filter values and validates session identifiers", () => {
  assert.deepEqual(
    historySearch({
      sessionId: id,
      fromDate: "2026-10-23",
      toDate: "2026-10-25",
      tableLabel: " 8 ",
      closeReason: "VOIDED",
    }),
    {
      sessionId: id,
      fromDate: "2026-10-23",
      toDate: "2026-10-25",
      tableLabel: "8",
      closeReason: "VOIDED",
    },
  );
  const invalid = historySearch({
    sessionId: "../../other",
    closeReason: "unknown",
    fromDate: "bad",
  });
  assert.equal(invalid.sessionId, undefined);
  assert.equal(invalid.closeReason, undefined);
  assert.equal(invalid.fromDate, undefined);
});
test("pending closure metadata is scoped to the account and restaurant", () => {
  assert.notEqual(closureKey("restaurant", "owner"), closureKey("restaurant", "staff"));
  assert.notEqual(closureKey("restaurant", "owner"), closureKey("other", "owner"));
});

test("an online order the owner could check out may instead close as not collected", () => {
  const online = {
    ...bill,
    channel: "PICKUP" as const,
    tableId: null,
    tableLabel: null,
    online: {
      number: 12,
      customerName: "Marco",
      customerPhone: "+393331234567",
      estimatedAt: "2026-10-23T12:30:00Z",
      deliveryAddress: null,
      deliveryNotes: null,
      coupon: null,
      payment: null,
    },
  };
  assert.equal(noShowAllowed(online, "OWNER"), true);
  assert.equal(noShowAllowed(online, "STAFF"), false);
  assert.equal(noShowAllowed(bill, "OWNER"), false);
  assert.equal(noShowAllowed({ ...online, newItemCount: 1 }, "OWNER"), false);
  assert.equal(
    noShowAllowed({ ...online, totalAmountCents: 0, cancelledItemCount: 2 }, "OWNER"),
    false,
  );
  assert.deepEqual(closureRequest({ kind: "NO_SHOW", bill: online }), {
    path: `/api/owner/sessions/${id}/close-no-show`,
    body: { expectedBillVersion: 3, confirmedTotalCents: 1400, noShowConfirmed: true },
  });
  assert.deepEqual(readClosures(JSON.stringify([{ sessionId: id, kind: "NO_SHOW" }])), [
    { sessionId: id, kind: "NO_SHOW" },
  ]);
  assert.equal(historySearch({ closeReason: "NO_SHOW" }).closeReason, "NO_SHOW");
});

test("a delivery bill splits into dishes and a fee that stops counting once every dish is cancelled", () => {
  const delivery = {
    ...bill,
    channel: "DELIVERY" as const,
    tableLabel: null,
    deliveryFeeCents: 300,
    itemCount: 2,
    cancelledItemCount: 1,
    totalAmountCents: 1500,
  };
  assert.deepEqual(billAmounts(delivery), {
    fee: 300,
    feeCounted: true,
    coupon: null,
    discount: 0,
    items: 1200,
  });
  assert.deepEqual(billAmounts({ ...delivery, cancelledItemCount: 2, totalAmountCents: 0 }), {
    fee: 300,
    feeCounted: false,
    coupon: null,
    discount: 0,
    items: 0,
  });
  assert.deepEqual(billAmounts(bill), {
    fee: null,
    feeCounted: false,
    coupon: null,
    discount: 0,
    items: bill.totalAmountCents,
  });
  assert.equal(totalWithFee(delivery, 150), 1350);
  assert.equal(totalWithFee({ ...delivery, cancelledItemCount: 2, totalAmountCents: 0 }, 150), 0);

  assert.equal(canEditDeliveryFee(delivery, "OWNER"), true);
  assert.equal(canEditDeliveryFee(delivery, "STAFF"), false);
  assert.equal(canEditDeliveryFee({ ...delivery, status: "CLOSED" }, "OWNER"), false);
  assert.equal(canEditDeliveryFee({ ...delivery, channel: "PICKUP" }, "OWNER"), false);
  // Paid online with its fee on acceptance: the fee can no longer change.
  const prepaid: BillSummary = {
    ...delivery,
    online: {
      number: 4,
      customerName: "Marco",
      customerPhone: "+393331234567",
      estimatedAt: "2026-10-23T12:30:00Z",
      deliveryAddress: "Via Roma 1",
      deliveryNotes: null,
      coupon: null,
      payment: { paidCents: 1500, refundCents: null, refundedAt: null },
    },
  };
  assert.equal(canEditDeliveryFee(prepaid, "OWNER"), false);
  assert.equal(
    canEditDeliveryFee({ ...prepaid, online: { ...prepaid.online!, payment: null } }, "OWNER"),
    true,
  );
  assert.deepEqual(deliveryFeeRequest({ ...delivery, billVersion: 3 }, 150), {
    path: `/api/owner/sessions/${delivery.sessionId}/delivery-fee`,
    body: { expectedBillVersion: 3, deliveryFeeCents: 150 },
  });
});

// Every closure refunds the payment less the final bill: nothing for a full bill, the cancelled dishes
// otherwise, everything for a voided one; refunding until Stripe has made it.
test("a bill paid online refunds what its closure no longer charges", () => {
  const prepaid = (
    totalAmountCents: number,
    payment: { refundCents: number | null; refundedAt: string | null },
    status: "ACTIVE" | "CLOSED" = "CLOSED",
  ): BillSummary => ({
    ...bill,
    channel: "PICKUP",
    tableId: null,
    tableLabel: null,
    status,
    totalAmountCents,
    online: {
      number: 4,
      customerName: "Marco",
      customerPhone: "+393331234567",
      estimatedAt: "2026-10-23T12:30:00Z",
      deliveryAddress: null,
      deliveryNotes: null,
      coupon: null,
      payment: { paidCents: 2400, ...payment },
    },
  });
  const unsettled = { refundCents: null, refundedAt: null };
  assert.equal(refundOnClose(bill), null);
  assert.equal(refundOnClose(prepaid(2400, unsettled, "ACTIVE")), 0);
  assert.equal(refundOnClose(prepaid(1200, unsettled, "ACTIVE")), 1200);
  assert.equal(refundOnClose(prepaid(0, unsettled, "ACTIVE")), 2400);
  assert.equal(refundState(prepaid(1200, unsettled, "ACTIVE")), null);
  // Closed: the stored refund, whatever the total says.
  assert.equal(refundOnClose(prepaid(2400, { refundCents: 0, refundedAt: null })), 0);
  assert.equal(refundState(prepaid(2400, { refundCents: 0, refundedAt: null })), null);
  assert.equal(refundOnClose(prepaid(1200, { refundCents: 1200, refundedAt: null })), 1200);
  assert.equal(refundState(prepaid(1200, { refundCents: 1200, refundedAt: null })), "refunding");
  const done = { refundCents: 2400, refundedAt: "2026-10-23T13:00:00Z" };
  assert.equal(refundState(prepaid(0, done)), "refunded");
});

test("an online coupon comes off the dishes, never the fee, and the bill total already includes it", () => {
  const coupon = { code: "ESTATE10", percentOff: 10, discountCents: 240 };
  const online = {
    number: 7,
    customerName: "Marco",
    estimatedAt: "2026-10-23T12:30:00Z",
    customerPhone: "+393331234567",
    deliveryAddress: "Via Roma 1",
    deliveryNotes: null,
    coupon,
    payment: null,
  };
  // 24.00 € of dishes, 2.40 € off and a 3.00 € fee.
  const delivery: BillSummary = {
    ...bill,
    channel: "DELIVERY",
    tableId: null,
    tableLabel: null,
    online,
    deliveryFeeCents: 300,
    totalAmountCents: 2400 - 240 + 300,
  };
  assert.deepEqual(billAmounts(delivery), {
    fee: 300,
    feeCounted: true,
    coupon,
    discount: 240,
    items: 2400,
  });
  // A new fee changes only the fee part.
  assert.equal(totalWithFee(delivery, 500), 2400 - 240 + 500);
  const pickup: BillSummary = {
    ...delivery,
    channel: "PICKUP",
    online: { ...online, deliveryAddress: null },
    deliveryFeeCents: null,
    totalAmountCents: 2160,
  };
  assert.deepEqual(billAmounts(pickup), {
    fee: null,
    feeCounted: false,
    coupon,
    discount: 240,
    items: 2400,
  });
});

// Each closure's words depend on the channel and on whether the customer paid online.
test("closures are worded for the channel and an online payment", () => {
  const online = (channel: "PICKUP" | "DELIVERY", paid: boolean): BillSummary => ({
    ...bill,
    channel,
    tableId: null,
    tableLabel: null,
    online: {
      number: 4,
      customerName: "Marco",
      customerPhone: "+393331234567",
      estimatedAt: "2026-10-23T12:30:00Z",
      deliveryAddress: channel === "DELIVERY" ? "Via Roma 1" : null,
      deliveryNotes: null,
      coupon: null,
      payment: paid ? { paidCents: 1400, refundCents: null, refundedAt: null } : null,
    },
  });
  assert.equal(closureCopy("PAID", bill), "paid");
  assert.equal(closureCopy("PAID", online("PICKUP", false)), "onlinePaid");
  assert.equal(closureCopy("PAID", online("DELIVERY", false)), "delivered");
  assert.equal(closureCopy("PAID", online("PICKUP", true)), "prepaid");
  assert.equal(closureCopy("PAID", online("DELIVERY", true)), "prepaidDelivered");
  assert.equal(closureCopy("NO_SHOW", online("PICKUP", false)), "noShow");
  assert.equal(closureCopy("NO_SHOW", online("PICKUP", true)), "prepaidNoShow");
  assert.equal(closureCopy("NO_SHOW", online("DELIVERY", false)), "notDelivered");
  assert.equal(closureCopy("NO_SHOW", online("DELIVERY", true)), "prepaidNotDelivered");
  for (const kind of ["VOIDED", "EMPTY"] as const) {
    assert.equal(closureCopy(kind, bill), "zero", kind);
    assert.equal(closureCopy(kind, online("PICKUP", false)), "onlineZero", kind);
    assert.equal(closureCopy(kind, online("DELIVERY", false)), "onlineZero", kind);
    // Paid online, closing a zero bill refunds everything.
    assert.equal(closureCopy(kind, online("PICKUP", true)), "prepaidZero", kind);
    assert.equal(closureCopy(kind, online("DELIVERY", true)), "prepaidZero", kind);
  }
});

// A prepaid confirmation shows where the money goes instead of an amount to check.
test("a prepaid closure splits the payment into the refund and what the restaurant keeps", () => {
  const prepaid = (totalAmountCents: number, refundCents: number | null = null): BillSummary => ({
    ...bill,
    channel: "PICKUP",
    tableId: null,
    tableLabel: null,
    totalAmountCents,
    online: {
      number: 4,
      customerName: "Marco",
      customerPhone: "+393331234567",
      estimatedAt: "2026-10-23T12:30:00Z",
      deliveryAddress: null,
      deliveryNotes: null,
      coupon: null,
      payment: { paidCents: 3100, refundCents, refundedAt: null },
    },
  });
  assert.equal(prepaidLedger(bill), null);
  assert.deepEqual(prepaidLedger(prepaid(3100)), { paid: 3100, refund: 0, kept: 3100 });
  assert.deepEqual(prepaidLedger(prepaid(2100)), { paid: 3100, refund: 1000, kept: 2100 });
  assert.deepEqual(prepaidLedger(prepaid(0)), { paid: 3100, refund: 3100, kept: 0 });
  // Closed: the stored refund.
  assert.deepEqual(prepaidLedger(prepaid(2100, 1000)), { paid: 3100, refund: 1000, kept: 2100 });
});

test("a closed bill's amount is received, not received or only the bill", () => {
  const payment = { paidCents: 1400, refundCents: 0, refundedAt: null };
  const online = (paid: boolean) => ({
    number: 4,
    customerName: "Marco",
    customerPhone: null,
    estimatedAt: "2026-10-23T12:30:00Z",
    deliveryAddress: null,
    deliveryNotes: null,
    coupon: null,
    payment: paid ? payment : null,
  });
  assert.equal(closedAmountKind({ closeReason: "PAID", online: null }), "received");
  assert.equal(closedAmountKind({ closeReason: "PAID", online: online(true) }), "received");
  // A prepaid no-show keeps the money it was paid; an offline one never collected it.
  assert.equal(closedAmountKind({ closeReason: "NO_SHOW", online: online(true) }), "received");
  assert.equal(closedAmountKind({ closeReason: "NO_SHOW", online: online(false) }), "notReceived");
  assert.equal(closedAmountKind({ closeReason: "VOIDED", online: online(true) }), "bill");
  assert.equal(closedAmountKind({ closeReason: "EMPTY", online: null }), "bill");
});

test("the history's quick ranges end today and cross months", () => {
  assert.deepEqual(historyDates("TODAY", "2026-12-22"), {});
  assert.deepEqual(historyDates("YESTERDAY", "2027-01-01"), {
    fromDate: "2026-12-31",
    toDate: "2026-12-31",
  });
  assert.deepEqual(historyDates("WEEK", "2026-03-03"), {
    fromDate: "2026-02-25",
    toDate: "2026-03-03",
  });
  assert.deepEqual(historyDates("MONTH", "2026-12-22"), {
    fromDate: "2026-12-01",
    toDate: "2026-12-22",
  });
});

test("the history names the range its dates show, keeping the picked one where two agree", () => {
  const today = "2026-12-07";
  assert.equal(historyRange({}, today, null), "TODAY");
  assert.equal(historyRange({ fromDate: today, toDate: today }, today, null), "TODAY");
  const firstWeek = { fromDate: "2026-12-01", toDate: today };
  assert.equal(historyRange(firstWeek, today, null), "WEEK");
  assert.equal(historyRange(firstWeek, today, "MONTH"), "MONTH");
  assert.equal(historyRange({}, today, "MONTH"), "TODAY");
  assert.equal(historyRange({ fromDate: "2026-11-02", toDate: "2026-11-03" }, today, "WEEK"), null);
});
