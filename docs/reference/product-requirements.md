# Qiao TavoloFlow: product requirements

This document defines the current MVP's business scope and acceptance baseline.
Feature documents describe implementation contracts; migrations define the deployed schema.

## Product and audience

Qiao TavoloFlow is a dine-in QR ordering system for small restaurants.
Guests order from their phones, staff operate the floor and kitchen, and owners confirm offline payment.
Restaurants can also take pickup and delivery orders online, optionally paid by card through their own Stripe account.
The system supports multiple restaurants within one deployment.

The business application and API share one public HTTPS origin, for example `https://app.example.com`.
Other hosts, such as a marketing site on the parent domain, are not part of this application.
The technical project name, namespaces and internal identifiers remain TavoloFlow.

## Roles and permissions

| Role                   | Capabilities                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Guest                  | Browse without an account; join the current visit; order and view that table's submitted orders                                           |
| STAFF                  | Open visits, manage incoming work, mark dishes served, toggle availability/ordering, read active bills and close qualifying zero bills    |
| OWNER                  | All staff capabilities plus menu/table maintenance, payment confirmation, closed history, staff password reset and subscriptions          |
| Platform administrator | Create/manage restaurants and store accounts, turn services on, connect Stripe and choose how customers pay, set themes, holiday decorations, menu language, delivery location and join-code policy, manage periods and fees |

Each restaurant has at most one shared OWNER and one shared STAFF account.
Multiple devices may use the same account; individual employee/device sessions are not managed.
Platform identity grants no store-order, bill or join-code access.
Store and platform users can operate in Chinese, Italian or English.
Their language is a shared device preference; guests choose separately for each restaurant.

## End-to-end visit

### 1. Restaurant preparation

The platform creates a suspended restaurant with ordering off and both store accounts atomically,
choosing its services: QR dine-in, online ordering or both, with a readable online link
when online ordering is on. Restaurants without dine-in have no floor or tables. Online ordering covers
immediate or scheduled pickup and restaurant-run delivery, paid on collection or delivery or, where
the platform turns it on at the owner's request, online: the card is held at checkout and charged only when staff accept, into
the restaurant's own Stripe account, which the platform connects (see
[online ordering](online-ordering.md#online-payment)). Staff accept each order first. Scheduled
pickup enters the kitchen at the preparation time selected by staff. Staff devices can turn on
lock-screen notifications of new orders (see [online ordering](online-ordering.md)).
Temporary passwords are shown only in the successful response.
The owner changes the initial password, prepares menu/allergens and creates tables with fixed QR codes.
The platform activates service; staff explicitly enable ordering.
Reactivating a restaurant never silently enables ordering.

### 2. Opening and guest access

Staff confirm the table and explicitly open a new visit.
A table has at most one ACTIVE visit; scanning its QR never opens one.
Every visit has a new identity and an encrypted four-character join code.
The platform may disable the requirement to enter that code for a restaurant.
In code-free mode the guest page attempts one automatic join per visit and page, then offers a button.
Re-enabling codes keeps already issued guest grants valid.

The QR is a public entrance, not an ordering credential.
Guests can browse before joining and while service or ordering is paused.
Successful joining issues a protected cookie bound to the restaurant, table and visit.
The browser can retain one guest visit identity at a time; joining another table replaces it.
Closing the visit invalidates its grants even if cookies remain in browsers.
A closed visit is never reopened.

### 3. Menu and cart

OWNER can reorder menu categories with up/down controls. Each move is saved immediately and applies
to the staff menu, QR menu and online menu in every language. New categories appear last.

OWNER can also reorder dishes within a selected category, using up/down controls followed by one save.
This order is shared by all menu readers and languages. New dishes and dishes moved into a category
appear last; editing within the same category preserves position. Deleting or moving dishes leaves
numeric gaps without visible empty places.

Guests can always choose Chinese, Italian or English.
Without an explicit guest choice, use the restaurant's default menu language.
Missing names follow a documented fallback; descriptions follow the resolved name's language.
Sold-out items remain visible but cannot be submitted.
Every item content save requires an explicit allergen review, including sold-out items.
An empty reviewed allergen list does not promise absence of cross-contact.

Dishes can use shared option groups: sizes, sweetness, ice, toppings for bubble tea, spice levels and
extras for ramen. A group is required or optional with a maximum number of choices; each option may add
a non-negative price and carry its own allergens, and can be sold out on its own. Guests choose every
required group themselves (nothing is preselected); the chosen options are snapshotted on the order
line and their prices are included in its unit price. Rules between options, several portions of one
option, per-dish prices inside a shared group and combos are out of scope.

OWNER can put a dish on sale with an optional sale price below its price. Every menu (staff, QR and
online) shows the regular price struck through beside it, and orders charge the sale price plus the
full option prices. A sale has no schedule: clearing the sale price ends it.

For online orders only, OWNER can create coupon codes: a whole percentage (1–50%) off the dishes, never
the delivery fee, usable any number of times until an optional last day or deletion. Customers apply a
code at checkout and see the discounted total; the bill keeps the discount in proportion when dishes
are cancelled, and staff repeat it on the till that issues the receipt (see
[online ordering](online-ordering.md#coupons)).

Delivery fees go by road distance. The platform sets the restaurant's location; OWNER sets up to
eight fee bands (the farthest is the delivery limit), each with an optional minimum order and an
optional free-delivery threshold above it, both compared with the dishes after the coupon. OWNER
applies either amount to several bands at once. A quoted order must reach its band's minimum; an
order without a quote must reach the lowest band's, and whoever accepts it sees a warning when it is
below the picked band's minimum, and may reject it as below the minimum order. With a deployment
Geoapify key, customers can ask for the fee at checkout. A successful
quote shows the fee before ordering and keeps it on acceptance. If the calculated road distance
exceeds the farthest band, checkout blocks the delivery request. With no key or when no quote or
range result is available, checkout shows the price list and whoever accepts the order checks the
route, picks a band, and confirms the fee calculated from its current rules. See
[automatic delivery quotes](online-ordering.md#automatic-delivery-quotes).

Production deployments enable Managed Turnstile verification for new online requests by default.
It is checked on the server and bound to restaurant/request; existing-result recovery remains
available during provider failures. Local development and Demo default to disabled. An explicit
deployment switch supports self-hosted use without the provider. See
[verification](online-ordering.md#turnstile-verification).

Online requests also have source limits: one waiting request per browser and restaurant, five per IP
and restaurant, and independent IP budgets for submissions and public reads. Browsing and cart editing
remain available while a request waits; checkout resumes after acceptance, rejection or expiry. The
browser marker requires a first-party cookie, no login or external verification service. See
[online ordering](online-ordering.md#submission-and-query-abuse-protection).

Carts are private to a browser tab and table, with the observed visit attached.
A draft made before opening requires explicit confirmation of its first visit.
Drafts from an ended visit never migrate into the next visit.
Limit one submission to 30 lines, 20 portions per line and 100 portions in total.
Each line may have a 200-character remark; there is no whole-order note.
The same dish with different options or remarks stays on separate lines.
Editing can continue with blocked storage, but submitting requires durable intent storage.

### 4. Submission and recovery

Guests confirm current items and prices before submitting.
On Floor, staff can take orders for an open dining table. The QR switch pauses guest submissions
across all tables while staff can still place orders. The kitchen and bill include both kinds.
Bill details identify staff-placed orders.
Each new intent has one saved request ID and the full original body before POST.
The server validates current access, visit state, availability and prices for a first submission.
Changed prices or availability require another explicit confirmation.
An existing request ID returns its original order before first-submission business gates.
Creating an order and its immutable snapshots is atomic and changes the bill version once.

An unknown result is not a failed order.
Automatic recovery uses GET; manual retry resends the identical ID/body with fresh CSRF.
A lookup returning 404 does not prove that a delayed submission cannot still succeed.
An unknown intent remains frozen after a subsequent retry rejection.
After closure, guests stop recovery and ask staff to check the original visit.

### 5. Kitchen and delivery

Kitchen defaults to a dish grouping, with order and processed views also available.
Each device may hide menu categories for its station; new categories appear by default.
Staff process an entire line quantity from NEW to READY or CANCELLED.
Cancellation requires human confirmation, but no reason; READY cannot be cancelled.
When no lines remain NEW, the order becomes PROCESSED.
Cancellation removes the line from the payable amount while retaining its snapshots.

The pass screen, offered only with QR dine-in, lists READY dishes waiting for delivery in ACTIVE visits, grouped by visit.
Marking a line served records a separate timestamp; it changes neither status nor bill version.
There is no undo, partial quantity, served history or delivery confirmation dialog.
Kitchen/pass poll every 10 seconds while visible and online.
Stale or unsynchronized screens block writes; arrival sounds are subject to browser audio permissions.

### 6. Bills and closure

Staff can read the complete active bill; only the owner confirms offline collection.
The system records that confirmation and cannot verify the actual transfer of money.
An online order paid by card was charged on acceptance; its closure records the handover and any
refund due (cancelled dishes, or everything for a voided bill), which the server makes through Stripe.
The confirmation freezes the visit, bill version and amount; polling cannot silently replace them.
The server recomputes and compares the bill atomically before closing.

| Reason  | Conditions                                                                                      | Role        |
| ------- | ----------------------------------------------------------------------------------------------- | ----------- |
| PAID    | Positive receivable, no NEW lines, matching version/amount, owner confirms collection           | OWNER       |
| EMPTY   | No orders ever placed, zero amount, matching version, guests confirmed gone                     | STAFF/OWNER |
| VOIDED  | Existing orders with every line CANCELLED, zero amount, matching version, guests confirmed gone | STAFF/OWNER |
| NO_SHOW | Online orders only: PAID's conditions, the customer did not collect or refused the delivery     | OWNER       |

Closure stores the final amount/time/reason and clears the encrypted code atomically.
It also marks remaining unserved READY lines served; delivery is not a prerequisite for closing.
Identical repeated closure returns the stored result; conflicting closure cannot rewrite it.
Service/table/ordering pauses do not prevent finishing existing work or closing bills.
Owners can query closed visits by local dates, historical table label and closure reason.
Catalog deletion preserves closed history and order snapshots.

## Platform service and fees

Restaurant service status, ordering state and subscription status are separate concepts.
The platform records non-overlapping service periods in calendar months and one full offline collection per period.
Payment never shifts agreed dates; renewals add periods.
Paid agreements are immutable. The owner acknowledges billing notices in the app. Administrators can receive consolidated renewal reminders through the administrator PWA.
Expiry and unpaid reminders warn without automatically suspending service or disabling ordering.
Owners read only their own subscription; STAFF and guests receive no contact or fee information.
Permanent deletion requires a suspended restaurant without pending online payments and removes all its tenant data after confirmation.

## Correctness and security boundaries

- Backend identity determines tenant and role; browser UI and supplied resource IDs do not grant access.
- Database constraints and transactions protect tenant relationships, unique visits and unique intents.
- Each visit starts at bill version 1; new orders and successful cancellations increment it, not readiness, delivery or closure.
- Store/platform cookies last a fixed 30 days; guest tickets last 12 hours, without sliding renewal.
- Password changes/reset invalidate older account credentials; logout affects the current browser only.
- Controller writes require identity-scoped CSRF; automatic writes are never retried or queued offline.
- Production uses HTTPS, same-origin requests and persisted Data Protection keys outside Git.
- Passwords, tickets and join codes are excluded from logs and browser persistence.
- Menu edits may overwrite prior edits; ordering still checks server prices and availability.
- Opening has no request-level idempotency key: delayed requests remain an accepted operational risk.
- Explicit release migrations and restorable backups are required; API startup never migrates the schema.

## Out of scope

Stripe Connect, payment methods other than cards and wallets on Stripe's page, online payment for QR
dine-in, refunds issued from the app, fiscal receipts, order printers, stock, third-party delivery
platforms, table reservations,
membership and loyalty schemes, fixed-amount, per-customer or dine-in coupons, scheduled sales,
all-you-can-eat rules, split bills and sales reports are outside this MVP.
There is no shared cart, WebSocket delivery or offline business operation queue; push notifications
are best-effort reminders of new online orders (once paid, for orders paid online) for staff devices and subscription renewals for administrator devices.
There is no QR/code rotation, device-specific grant revocation, menu publishing workflow,
staff entry of phone takeaway orders or complete audit-event history.
The staff and administrator areas are installable PWAs. Guests and customers use the website.

## Acceptance baseline

| Scenario                                     | Required outcome                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------- |
| Two restaurants and different roles          | No cross-tenant access or privilege substitution                                      |
| Two devices open the same table              | At most one ACTIVE visit                                                              |
| Lost opening response                        | GET reconciliation and a fresh human decision; no automatic second POST               |
| Code-required and code-free visits           | Correct joining behavior, grant binding and closure invalidation                      |
| Concurrent replay of one order intent        | One order and one bill-version increment                                              |
| Price/availability changes before submission | Reject stale confirmation; retain the guest draft                                     |
| Lost order response, reload and retry        | Recover the original intent without switching ID or visit                             |
| READY versus cancellation race               | One legal transition, immutable snapshots, correct payable amount                     |
| Pass delivery and closure                    | Served state does not affect billing; closed work leaves the pass queue               |
| New order/cancellation versus checkout       | Reject stale bill confirmation or reject writes to a closed visit                     |
| EMPTY, VOIDED and PAID                       | Distinct conditions and permissions; repeated closure cannot rewrite history          |
| Deleted catalog rows                         | Historical names, prices, amounts and labels remain readable                          |
| Account reset and expired cookies            | Old credentials rejected without disturbing unrelated identities                      |
| Subscription edits and lost responses        | Version-protected changes, read-only recovery, reminders without automatic suspension |
| Online payment held, rejected or expired     | Staff see only held payments; the hold is released, never charged                     |
| Online payment accepted and closed           | Charged once on acceptance; closure refunds exactly the cancelled part, at most once  |
| Stripe connection with payments pending      | Disconnection and deletion refused; only a key of the same Stripe account replaces it |

Use real PostgreSQL integration tests for constraints and locking, pure frontend tests for recovery
logic, and manual browser checks for the complete guest/staff flow. See the [documentation index](../README.md).
