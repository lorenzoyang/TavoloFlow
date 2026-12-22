# Billing and closed history

OWNER confirms offline collection in `/staff/orders` or the selected Floor visit. The bills page lists
every ACTIVE session: dine-in visits and accepted online orders. STAFF can read an active bill on Floor
and close qualifying EMPTY/VOIDED visits. Closed history at `/staff/history` is
OWNER-only. The system records confirmation of offline payment, not a payment transaction. An online
order paid online was charged when staff accepted it, through the restaurant's own Stripe account; its
closure records the handover and the refund due, which the payment settlement pays back.

## APIs and permissions

Store endpoints use trusted restaurant identity, require the first password change and return
`Cache-Control: no-store`. Writes need Store CSRF; request DTOs reject unknown fields.

| Method and path                               | Role        | Input / success                                                                        |
| --------------------------------------------- | ----------- | -------------------------------------------------------------------------------------- |
| `GET /api/staff/sessions/active`              | STAFF/OWNER | `{ items }`: every ACTIVE session's summary, oldest first                              |
| `GET /api/staff/sessions/{id}/bill`           | STAFF/OWNER | Active bill; cursor, limit default 50/max 100                                          |
| `POST /api/owner/sessions/{id}/checkout`      | OWNER       | `{ expectedBillVersion, confirmedTotalCents }` → closed summary                        |
| `POST /api/owner/sessions/{id}/close-no-show` | OWNER       | `{ expectedBillVersion, confirmedTotalCents, noShowConfirmed: true }` → closed summary |
| `PATCH /api/owner/sessions/{id}/delivery-fee` | OWNER       | `{ expectedBillVersion, deliveryFeeCents }` → active summary                           |
| `POST /api/staff/sessions/{id}/close-empty`   | STAFF/OWNER | Zero-bill input → closed summary                                                       |
| `POST /api/staff/sessions/{id}/close-void`    | STAFF/OWNER | Zero-bill input → closed summary                                                       |
| `GET /api/owner/history`                      | OWNER       | Resolved filters and paged closed summaries                                            |
| `GET /api/owner/history/{id}`                 | OWNER       | Closed bill; cursor, limit default 50/max 100                                          |
| `GET /api/staff/sessions/{id}`                | STAFF/OWNER | Summary of the original active/closed visit for recovery                               |

Zero-bill input is `{ expectedBillVersion, confirmedTotalCents: 0, guestsLeftConfirmed: true }`.
Closing succeeds with 200 and the shared summary. It never returns codes, credentials or client request
IDs. Platform identity cannot perform these operations.

## Bill responses

A bill is `{ summary, orders, nextCursor }`. The shared summary has:

```text
sessionId, channel, tableId, tableLabel, online, status, openedAt, closedAt, closeReason,
deliveryFeeCents, billVersion, orderCount, itemCount, newItemCount, cancelledItemCount,
totalAmountCents
```

Bill orders include `isStaffPlaced`, which identifies orders taken by staff for an open dining
table. Bill details show this in the order header beside its time; history also shows the order ID.

`tableId`, `closedAt` and `closeReason` may be null as appropriate. `channel` is `DINE_IN`, `PICKUP` or
`DELIVERY`. Dine-in visits have `tableLabel` and a null `online`; accepted online orders have no table
and `online: { number, customerName, customerPhone, estimatedAt, deliveryAddress, deliveryNotes,
coupon, requestedPickupAt, kitchenStartsAt, payment }`. For scheduled pickup `requestedPickupAt` and
`kitchenStartsAt` give the agreed pickup time and kitchen start. Contact and address become null once
contact data is cleared. The `coupon` is `{ code, percentOff, discountCents }` when the customer used
one, else null. `payment` is `{ paidCents, refundCents, refundedAt }` when the customer paid online,
else null: `paidCents` is the amount captured on acceptance (`dining_sessions.online_paid_cents`, equal to
the bill total at that moment), `refundCents` the refund stored at closure (null while active) and
`refundedAt` when Stripe made it (null until then, and for a zero refund).
`deliveryFeeCents` is set
on delivery sessions only. It is the fee from the quote or the band confirmed on acceptance, with any
later owner correction. The active list reads only open sessions through the partial index
`ix_dining_sessions_active`, in one statement, ordered by opening time (for online orders, acceptance). Item counts count lines, not
portions. Active totals sum uncancelled unit-price × quantity across the entire visit, less an online
coupon's percentage of that sum (rounded down to the cent, `OnlineCoupons.DiscountCents`; the
percentage comes from the request, so a deleted coupon still counts), plus the delivery fee while any
line is not cancelled (a fully cancelled delivery is a zero bill that closes as VOIDED, its discount
zero too); `SessionSummaries.Project` is the only place that computes a bill amount. Coupons are at most
50 %, so a bill with any charged dish stays positive and PAID is unaffected. `coupon.discountCents`
follows the same uncancelled sum, so cancelling a dish lowers the discount in proportion; a closed
visit's lines no longer change, so it still matches the stored total. Closed totals come from stored
`closed_total_cents`, so PAID and NO_SHOW record the fee and the discount. Neither is a page subtotal; an
order's own amounts never include the fee or the discount, which belong to the session. The bills page
shows the dishes, the coupon line and the fee under the total, and the closure confirmation repeats the
coupon's discount, because the restaurant's till issues the receipt and needs the same discount.
A prepaid bill keeps the same total, labelled "Bill total", with "Paid online X €" under it in the
success colour, on the bills page and in history; the bills list marks it "Paid online" beside its
amount, whatever still waits in the kitchen, and history rows mark it too.

Every closure of a prepaid bill refunds the payment less the final bill (design §17.6, as changed on
2026-12-10): the closing update stores `refund_due_cents = max(online_paid_cents − closed total, 0)`.
PAID and NO_SHOW keep the final bill and give back only the dishes the restaurant cancelled (0 when none
were); VOIDED, including a cancelled reservation, gives back everything. A closure with a refund wakes the
settlement, which refunds through Stripe outside the transaction and then sets `refunded_at` (see
[online payment settlement](online-ordering.md#payment-settlement)). `ck_session_online_payment` keeps
`refund_due_cents` on closed prepaid sessions only, between 0 and the payment, and `refunded_at` only for
a positive refund, never before closure; `ix_dining_sessions_refund_due` holds the refunds still to
make. The active bill and the bills list show "Closing refunds the customer Y €" while dishes are
cancelled (`refundOnClose` in `billing/state.ts`); a closed bill shows "Refund pending: Y €" or
"Refunded to the customer: Y €" (`refundState`), and a history row with a refund still to make carries a
"Refund pending" badge. Closure writes and their recovery are unchanged: the refund is the settlement's
job, so an unknown closure result still recovers by GET.

Orders reuse the [kitchen DTO](kitchen-pass.md#kitchen-apis-and-transactions): original amount,
remaining payable amount, status and immutable line snapshots with READY/cancellation timestamps.
The bills list puts each session's name and its line of counts and opening time on the left (counts
that are zero are left out) and the amount on the
right, with the badges that need action under it: dishes still in the kitchen, "Paid online" and a
refund. An open bill's orders follow one another without cards of their own and show only what
checkout needs: each line's quantity, name, options, remark, price and state, the state as coloured
text (saffron to do, basil ready, muted cancelled) rather than a badge, the unit price only for several
portions, and for a table each round's time (online
orders have one order, so no header). History rows mark only the closure reason with a badge and
give the closing time to the minute, with the date unless the list covers a single day; history
cards add what disputes need: the order's status, exact time and ID, its remaining amount labelled
"dishes" (菜品, Piatti, Dishes), never "due", the original amount when it differs, dish codes and
READY/cancellation times. Only the bill total, which adds the delivery fee and takes off a coupon,
says what to collect. Online bills omit the order and line counts (one order each), and a table that
never ordered shows "This table ordered nothing" instead of a total. A line's unit price already
includes its chosen options' deltas; the options appear under its name. Cancelled lines retain
original prices and content and are shown as excluded from receivables. There is no cancellation
reason or whole-order note.

Bill paging is over **orders**, ascending `(createdAt, id)`, including all lines for each loaded order.
Cursors bind restaurant, visit, active/history mode and bill version. An old active-bill cursor after a
version change returns `409 BILL_CHANGED`; reset to page one. READY does not change that version, so
polling refreshes all loaded pages to obtain state updates. One response holds session SHARE while
reading totals/counts/orders, but multiple page requests are not one frozen database snapshot.

## Closure conditions and transaction

| Reason  | Preconditions                                                                                                                                              | Actor       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| PAID    | Positive receivable, no NEW lines, matching version/amount, confirmed offline collection (a prepaid bill: confirmed handover, nothing to collect)        | OWNER       |
| EMPTY   | No orders of any status, zero amount, matching version and guests-left confirmation                                                                        | STAFF/OWNER |
| VOIDED  | At least one order and every line CANCELLED, zero amount, matching version and guests-left confirmation                                                    | STAFF/OWNER |
| NO_SHOW | Online sessions only (`SESSION_NOT_ONLINE` otherwise); PAID's conditions and the customer-did-not-collect confirmation; records the uncollected receivable (a prepaid bill keeps it and refunds only cancelled dishes) | OWNER       |

A zero amount alone is insufficient for VOIDED. A visit that ever received an order cannot use EMPTY,
so an online session, which always has its order, never closes as EMPTY, and a zero online bill closes
as VOIDED, not NO_SHOW (`SESSION_NOT_PAYABLE`). For online orders the page words PAID as "collected,
check payment" and VOIDED as closing after telling the customer, and offers "customer didn't come"
(NO_SHOW) beside checkout whenever checkout is possible. Like every closure, NO_SHOW stamps the remaining
READY lines served, so the pass index keeps only open visits; the history filter keeps NO_SHOW
available even after online ordering is turned off.
For a prepaid online order checkout reads "Collected" or "Delivered", and its confirmation says the
customer already paid online, so there is nothing to collect; NO_SHOW's confirmation says prepared
dishes are not refunded and asks the owner to call the customer first; a fully cancelled prepaid bill
closes with "Close and refund Y €". Instead of an amount to check, every prepaid confirmation shows
where the money goes (`prepaidLedger` in `billing/state.ts`): what the customer paid and, when closing
refunds something, the refund (the cancelled dishes, or everything) and what the restaurant keeps.
Zero-bill confirmations show no amount either: dine-in confirms the guests left, online that the
customer was told. Otherwise the owner confirms money received outside the app; no payment provider
verifies it.

All reasons share `BillingService.CloseAsync`:

1. Start a transaction and lock only the target session UPDATE. Never acquire restaurant/table locks
   afterwards. Ordering, kitchen changes and delivery use the same session lock.
2. Read current bill state under that lock. If already closed, return its stored summary only for the
   identical reason/version/amount; otherwise reject with `SESSION_CLOSED`.
3. Compare version and amount and enforce the reason's conditions. A stale confirmation returns
   `BILL_CHANGED`; NEW lines return `ORDERS_PENDING`. Zero PAID returns `SESSION_NOT_PAYABLE`; invalid
   VOIDED returns `SESSION_NOT_VOIDABLE`; EMPTY with orders returns `SESSION_HAS_ORDERS`. Closure
   conflicts include `currentBill` for reconfirmation.
4. Atomically store CLOSED, reason, final amount/time and null code ciphertext. Do not increment
   BillVersion or modify order snapshots.
5. Stamp still-unserved READY lines served in the same transaction and commit. Existing serving times
   are preserved. This applies to every closure reason, including VOIDED and NO_SHOW; a closure-stamped
   `served_at` does not prove actual delivery to the customer. VOIDED currently requires every line
   cancelled, so it normally has no READY lines to stamp. Closure does not require staff to tap every
   delivery first.

Closing time is clamped to visit opening, the latest order `processedAt ?? createdAt`, and the latest
already recorded `servedAt` in this restaurant and visit. These reads share the existing session lock;
they acquire no restaurant/table row locks. Staff do not have to mark delivery before checkout. READY
lines still lacking a serving time are automatically stamped at closure (defensively clamped to ready
time); already served lines keep their original times. This prevents clock rollback from placing
closure before a recorded delivery. Existing closed history is not backfilled.

A new order/cancellation committed first invalidates the old confirmation; closure committed first
rejects later writes. Any intermediate failure rolls back the entire closure and delivery stamping.
Service suspension, disabled tables and paused ordering do not block closure. Closed visits never
reopen, and guest access is rejected through the existing live visit checks.

Before preparation, staff can [cancel a scheduled pickup](online-ordering.md#scheduled-pickup).
That operation cancels the lines and voids the bill at zero under the same session lock. It increments
the bill version for the cancellation and records the closure in the same transaction.

## Delivery fee correction

OWNER can correct an ACTIVE delivery's fee before closing it, for example after agreeing a new fee
by phone. The write takes only the session UPDATE lock, like closures and cancellations. It returns
`SESSION_NOT_FOUND`, `SESSION_CLOSED`, `BILL_CHANGED` (with `currentBill`) for a version other than the
current one, `SESSION_NOT_DELIVERY` (409, with `currentBill`) for pickup and dine-in sessions and
`SESSION_PREPAID` (409, with `currentBill`) for a delivery paid online, whose fee was charged with the
dishes on acceptance; the bills page offers no edit there (`canEditDeliveryFee`). The
fee is whole cents, 0 for free, and every ordered item plus the fee stays a safe integer
(`VALIDATION_FAILED`). A changed fee increments `bill_version`, so a confirmation frozen before it can
no longer close the bill; the same fee writes nothing and keeps the version.

The bills page offers "Edit delivery fee" on an ACTIVE delivery for OWNER, as a `ConfirmDialog` holding
the fee field (prefilled, with the new amount due) and frozen with the bill it was read from; a newer
bill invalidates it. The version is the write's only duplicate guard: a lost or repeated request just
gets `BILL_CHANGED`, so the browser persists no marker. Every outcome rereads the bill, and an unknown
result asks the owner to check the current fee before trying again. A fee correction and a closure of
the same bill never run together.

## Confirmation and unknown results

The selected session ID stays in URL search on Bill and Floor. OWNER-only pages check role before
mounting restricted queries. Activity polling runs every 30 seconds while visible/online, refreshing
on resume, reconnect and relevant writes. Failed, stale (30 seconds) or
not-yet-synchronized-after-resume bills cannot close. Routine initial/resume synchronization only
warns after a three-second grace; offline/errors warn immediately. This grace does not permit
writes. The bills page shows its last read time beside the title (`SyncStatus`) and warns when the
list itself is more than 45 seconds old.

Entering confirmation copies the displayed summary. Later polling cannot replace that snapshot. A
changed version, amount, order count or relevant state invalidates it. POST uses exactly the version
and amount the human saw; a preliminary GET is not a substitute for the server transaction.

Before writing, persist minimal `{ sessionId, kind }` per tab/restaurant/account. Never persist the
bill body, code or credentials. If storage fails, retain in-memory recovery and warn the operator to
check the result on the page before refreshing. The bill detail shows no visit ID; a pending closure
names the visit by its short reference (`shortId`), and the "showing N of M orders" note appears only
while more orders remain to load, since the amount always counts them all. Timeout, network failure and 5xx mean an unknown result.

| Original-session recovery result | UI behavior                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| CLOSED                           | Show actual reason/amount and ask staff to reconcile collection; do not attribute the closure to this attempt |
| ACTIVE                           | Reload bill and require a new human confirmation                                                              |
| Missing/inaccessible             | Stop automatic checking and request manual review; never target the table's next visit                        |
| GET fails                        | Retain marker and keep recovery read-only                                                                     |

Pending recovery blocks another closure of that visit. Recovery is always GET, never automatic POST.
Late requests cannot close the next visit because identity and confirmation bind the original session.
Lifecycle/identity changes cancel old work and discard responses. Successful closure invalidates Floor,
session, table, bill, kitchen and history data. The separate pass screen refreshes on its next poll/resume. Guest polling discovers closure and clears its own visit
state and protected responses.

## History filters

Four chips cover the usual questions: today, yesterday, the last 7 days (today included) and this
month so far. They send explicit dates counted from the restaurant's local day (`historyDates` in
`features/billing/state.ts`), except today, which is the page without dates. "Filters" folds the rest:
two dates, the table and the closure reason, sent together with "Search". Its badge counts the active
ones, with dates outside the chips counted as one, because no chip shows them. "Clear filters" keeps
the chosen quick range. The line above the list names the range, the filters and the number of bills.

Parameters: `fromDate`, `toDate` (`YYYY-MM-DD`), `tableLabel`, `closeReason`, cursor and limit. Omit both
dates to use the restaurant's local today from TimeProvider; explicit dates must be paired. Both dates
are inclusive for the operator, converted to UTC `[local start midnight, day after end midnight)`.
DST transitions can therefore produce 23- or 25-hour days.

Response: `{ items, nextCursor, totalCount, fromDate, toDate, timeZone }`. Order is `(closedAt, id)`
descending, default 50/max 100. Cursors retain resolved date bounds across midnight and bind restaurant,
historical table label and closure reason. Labels match trimmed, case-sensitive snapshots exactly.
PAID, EMPTY, VOIDED and NO_SHOW are all queryable regardless of currently enabled services.
Rows and bills name `NO_SHOW` by channel ("not collected" for pickup, "not delivered" for delivery,
`closeLabel`); the filter keeps one combined label. A closed bill labels its amount by what it was
(`closedAmountKind`): received for PAID and for a prepaid NO_SHOW, which keeps the payment; not
received for an offline NO_SHOW; the bill amount for VOIDED and EMPTY. The table filter appears only
while dine-in is offered. Detail lookup by session ID is independent of list filters.

Catalog deletion detaches nullable references, preserving original labels/names/prices and final totals.
There is no routine reopen/edit/delete-history business endpoint. Platform deletion of an entire
suspended restaurant is a separate explicitly destructive operation.

## Verification entry points

Sources: [BillingController](../../backend/TavoloFlow.Api/Controllers/BillingController.cs),
[bill and history reads](../../backend/TavoloFlow.Api/Billing/BillQueries.cs),
[bill changes and closures](../../backend/TavoloFlow.Api/Billing/BillingService.cs),
[summary projection](../../backend/TavoloFlow.Api/Dining/SessionSummaries.cs),
[bill hook](../../frontend/src/features/billing/useBill.ts),
[closure hook](../../frontend/src/features/billing/useClosure.ts),
[delivery fee hook](../../frontend/src/features/billing/useDeliveryFee.ts),
[pending markers](../../frontend/src/lib/usePendingMarkers.ts),
[refund settlement](../../backend/TavoloFlow.Api/Payments/StripeSettlement.cs).

Tests: [billing integration](../../backend/TavoloFlow.Api.Tests/BillingTests.cs),
[online bills and the delivery fee](../../backend/TavoloFlow.Api.Tests/OnlineStaffTests.cs),
[prepaid bills](../../backend/TavoloFlow.Api.Tests/OnlinePaymentCaptureTests.cs),
[closure refunds](../../backend/TavoloFlow.Api.Tests/StripeSettlementTests.cs) and
[frontend confirmation/recovery and delivery amounts](../../frontend/tests/billing.test.ts).
Manual checks: NEW blocks checkout; a concurrent addition invalidates a frozen amount; distinct zero
closures; lost checkout response followed by GET-only recovery; guest invalidation; multi-page bills;
DST/history filters; catalog deletion preserving snapshots; two owners confirming the same closure;
a prepaid bill with a cancelled dish shows the refund before closure, then "Refund pending" until
Stripe's refund and "Refunded to the customer" after it.
Use an isolated database. These are verification scenarios, not a current-version execution record.
