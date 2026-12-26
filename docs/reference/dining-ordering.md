# Dining, guest access and ordering

Staff use `/staff/floor` to open visits and toggle new ordering. Guests use the fixed table entrance
`/q/{token}` to browse, join and order. OWNER and STAFF may open visits and close qualifying zero bills;
payment confirmation is OWNER-only. All closures are specified in [billing](billing-history.md).

## Visit identity and entrance rules

Every row of `dining_sessions` is a session; its `channel` says which kind. This document covers
`DINE_IN` visits at a table. Accepted online orders are `PICKUP` or `DELIVERY` sessions without a
table, table label or join code ([online ordering](online-ordering.md#data-model)); the table and
join-code rules below never apply to them. Session-derived `tableLabel` fields (kitchen, pass, bills)
are therefore nullable on the server, though only acceptance, still to be built, can create such a
session.

| Value        | Purpose                                                                     |
| ------------ | --------------------------------------------------------------------------- |
| QR token     | Stable public table entrance; no order-reading or submission permission     |
| Session ID   | One visit, with a new ID for each opening; CLOSED never reopens             |
| Join code    | Four shared characters for joining a visit when required; encrypted at rest |
| Guest cookie | Protected grant bound to restaurant, table and visit; contains no code      |

Codes use secure random characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`. The server trims and
uppercases input. Purpose-bound Data Protection includes restaurant, table and session identity;
moving ciphertext between visits does not work. Undecryptable ciphertext gives
`503 JOIN_CODE_UNAVAILABLE`, not a silently regenerated code. The UI preserves raw input while typing
to avoid disrupting IME composition; normalization happens on the server.

Only the platform controls `joinCodeRequired`, default true. Opening always generates/encrypts a code,
but responds with null and hides it on Floor when codes are disabled. Re-enabling codes therefore works
for already open visits and preserves existing grants. The switch is read under restaurant SHARE;
platform updates wait for in-flight joins.

Without codes, an unverified guest page attempts automatic joining once per visit and mounted page.
After failure or later grant invalidation it offers a join button, avoiding tabs at different tables
continually replacing the same cookie. A refused join rereads bootstrap in case codes were enabled.
The normal request omits the code. Code-free joining ignores the supplied value within the DTO's
32-character input limit; code format and matching are checked only when the restaurant requires it.
The Session ID, JSON shape, entrance checks and rate limits still apply in either mode.

| State change                        | Opening / guest joining / guest code read | Existing guest order reads / staff work                                    |
| ----------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------- |
| Ordering paused                     | Allowed                                   | Allowed; new submissions refused                                           |
| Service suspended or table disabled | Refused                                   | Existing valid grants may read orders; staff may finish work/close bills   |
| Dine-in not offered                 | Refused (`DINE_IN_NOT_OFFERED`)           | Cannot coexist with an ACTIVE visit: the platform switch refuses open work |
| Visit CLOSED                        | Refused for that visit                    | Guest protected reads/writes refused; staff may reconcile its summary      |

Anonymous menu browsing stays available through pauses. Staff code reading needs an ACTIVE visit but
is not blocked by service/table pauses. One browser has one Guest cookie; joining a second visit
replaces it. BroadcastChannel asks other tabs to recheck access without broadcasting codes/tickets.
Each protected operation checks live database binding/state; a remaining cookie is not proof of access.

## Floor and guest APIs

Store endpoints require the first password change and trusted restaurant identity. Guest endpoints use
the independent Guest cookie. Writes use the matching CSRF scope; JSON DTOs reject unknown fields.
All responses here are `Cache-Control: no-store`.

| Method and path                           | Input                                     | Success                                                                                        |
| ----------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /api/staff/floor`                    | Store cookie                              | `{ serviceStatus, orderingEnabled, joinCodeRequired, tables }`                                 |
| `POST /api/staff/tables/{tableId}/open`   | No business input                         | 201 `{ session, joinCode }`                                                                    |
| `GET /api/staff/sessions/{id}`            | Original visit ID                         | Shared bill summary, including CLOSED visits                                                   |
| `GET /api/staff/sessions/{id}/join-code`  | ACTIVE visit                              | `{ sessionId, joinCode }`                                                                      |
| `PATCH /api/staff/accepting-orders`       | `{ enabled }`                             | `{ orderingEnabled }`                                                                          |
| `GET /api/public/csrf`                    | Anonymous or Guest identity               | `{ token }`                                                                                    |
| `POST /api/public/qr/{token}/join`        | `{ sessionId, joinCode? }`                | Cookie and `{ restaurantId, tableId, sessionId }`                                              |
| `GET /api/public/sessions/{id}/access`    | Bound Guest cookie                        | `{ restaurantId, tableId, sessionId, status, serviceStatus, isTableEnabled, orderingEnabled }` |
| `GET /api/public/sessions/{id}/join-code` | Bound Guest cookie and available entrance | `{ sessionId, joinCode }`                                                                      |

Each Floor table is `{ id, tableLabel, isEnabled, session }`. Its nullable session is
`{ id, openedAt, orderCount, newItemCount, totalAmountCents }`. This small nested `id` differs from
the shared bill summary's `sessionId`. Opening returns that full summary under `session` and a nullable
`joinCode`. Summary fields and closure inputs are defined in [billing](billing-history.md#bill-responses).
Floor entrance data, tables and aggregates come from one Repeatable Read snapshot.
The Floor switch pauses new guest QR submissions across the restaurant. Staff can still take
orders for an open table, and guests can still browse and read previously submitted table orders.
Turning it off asks first in a `ConfirmDialog` (it stops every table at once); turning it on applies
at once. The write sends the target value (`{ enabled }`), so a state changed meanwhile on another device
is never flipped the wrong way. While paused, the switch card takes the warning colours and says in bold
that QR ordering is paused and staff take the orders.

The Floor header shows when the page last read the server (`SyncStatus`) and, above the tiles, the
number of tables in use, free tables and dishes waiting in the kitchen. An open table is a white card
and a free table only an outline, so the tables in use stand out. Each tile puts the table label alone
on its first line, cut with an ellipsis when it does not fit (the full label is in the tile's accessible
name and tooltip, and in the opening confirmation and detail titles). An open table shows the count of
dishes still in the kitchen under its label, then the amount and its opening time; a free table shows
"Free" with the plus sign. With join codes on, the detail of an open table offers "Show join code",
which opens the code in large type, ready to read out. A just-opened table's detail offers "Close
empty table" as an outlined button below the empty bill, so taking the order stays the one primary
action.

Joining returns no code. Guest cookies are HttpOnly, Path `/api/public`, fixed 12-hour session tickets
without sliding renewal. Identity selection, CSRF scope and production cookie policy are shared with
[accounts](accounts-platform.md#identity-and-security). Anonymous bootstrap still omits credentials;
guest reads/writes never trigger store logout handling.

Join limits default to 60 attempts/IP/minute and 30/session/five minutes under `GuestRateLimits`.
Successful and failed attempts count. These are in-memory, single-instance limits with no queue;
restarts reset them. Multi-instance deployments need a shared or edge limiting design.

## Order APIs and snapshots

| Method and path                                               | Input                                 | Success                                                         |
| ------------------------------------------------------------- | ------------------------------------- | --------------------------------------------------------------- |
| `POST /api/public/orders`                                     | Saved intent below, Guest cookie/CSRF | 201 for a new order, 200 for an existing request ID             |
| `GET /api/public/sessions/{id}/orders`                        | `cursor`, `limit` default 50/max 100  | `{ items, nextCursor, totalAmountCents }`                       |
| `GET /api/public/sessions/{id}/orders/by-request/{requestId}` | Original visit and UUID               | Original order, or 404 `ORDER_NOT_FOUND` if not currently found |
| `POST /api/staff/sessions/{id}/orders`                         | `{ clientRequestId, items }`, Store cookie/CSRF | Same order response and 201/200 semantics |
| `GET /api/staff/sessions/{id}/orders/by-request/{requestId}`   | Original visit and UUID, Store cookie | Original staff-placed order, or 404 `ORDER_NOT_FOUND` |

```json
{
  "sessionId": "00000000-0000-4000-8000-000000000001",
  "clientRequestId": "00000000-0000-4000-8000-000000000002",
  "items": [
    {
      "menuItemId": "00000000-0000-4000-8000-000000000003",
      "quantity": 2,
      "remark": "Less salt",
      "expectedUnitPriceCents": 1400,
      "optionIds": ["00000000-0000-4000-8000-000000000004"]
    }
  ]
}
```

Use actual resource IDs. Orders have no whole-order remark. `optionIds` lists the chosen
[options](menu-tables.md#option-groups) (required; at most 50, distinct; empty for none) and
`expectedUnitPriceCents` is the dish price (its `salePriceCents` while the dish is on sale) plus their
deltas. Response fields are `id`, `sessionId`,
`status`, `createdAt`, `defaultLanguage`, `totalAmountCents`, `payableAmountCents` and `items`.
Each item contains `id`, nullable `menuItemId`, `itemCode`, three names, `allergenCodes`,
`unitPriceCents`, `quantity`, nullable `remark`, `options`, `status`, `readyAt` and `cancelledAt`.
Each option is the snapshot `groupNameZh/It/En`, `nameZh/It/En` and `priceDeltaCents`, in display
order (group order, then option order).
Client request IDs, tickets, codes and serving timestamps are not returned in this order DTO.

The guest's table orders name one state per order: Received while any dish is still to do, then Ready,
or Cancelled when every dish was (`orderHeadline` in `features/orders/state.ts`). A dish names its own
state only when it differs from its order's, such as the one already ready or cancelled.

The staff endpoints are available to OWNER and STAFF through the Floor's **Take order** action.
They resolve the tenant from the authenticated store account and the table from its original ACTIVE
dine-in visit. Staff use the same menu, dish sheet (without the photo and description), cart limits
and review as guests. A search box above the categories finds dishes across the whole menu while
staff type: every typed word must appear in the dish code or its name in any language, ignoring case
and accents, and an exact code comes first (`searchDishes` in `features/menu/dish-search.ts`, shared
with menu management). It has a clear button that returns to the categories and a message when nothing
matches; Enter only closes the keyboard. As on the guest menu, a dish's add button shows how many
portions the cart already holds. Ordering requires an active restaurant service, enabled dine-in and
an enabled table. The QR ordering switch only gates the guest entry point. The kitchen and the
guest's table order list include both kinds of orders. `orders.is_staff_placed` records which path
created the order for bill detail display.

Staff open dish options as a browser history step. Back, the close button or a swipe down dismisses
the sheet and restores the scroll position in the Floor detail. Returning from the order or sending it brings staff back to
the same visit. When staff open an order link directly, its Back button shows that visit's detail.
In the review dialog, the table title wraps and the list of dishes can scroll while the action
buttons stay within the viewport.

The staff draft and frozen request live in tab storage keyed by restaurant, account and visit.
Recovery only reads the original staff submission. An explicit retry of that same payload and ID
is available after a lookup has returned `ORDER_NOT_FOUND`. A definitively rejected first submission
can return to the draft. If the visit closes with an unknown result, staff check the original bill
through the owner. The draft never follows a table into its next visit.

Original order totals and names/codes/allergens/prices/options remain immutable snapshots.
`unitPriceCents` already includes the option deltas, so every bill sum stays
`unitPriceCents × quantity`; `allergenCodes` is the dish's codes plus the chosen options', in
canonical order. Options are stored as the `order_items.options_snapshot` JSON array, never as links. Payable amount is
the sum of uncancelled lines. The list total covers the entire visit's uncancelled items, not just its
page. Orders sort by `(createdAt, id)` descending; the cursor binds the session. Guest reads require
an ACTIVE bound visit, even when ordering/service/table availability is paused.

`409 MENU_CHANGED` includes `changes` with `menuItemId`, `reason`, `currentUnitPriceCents` and
`isAvailable`. Reasons are MISSING, UNAVAILABLE, OPTIONS_CHANGED and PRICE_CHANGED. OPTIONS_CHANGED
means the choice no longer fits the dish's current groups: an option is gone, sold out or from a group
the dish doesn't use, or a group's count is outside its minimum/maximum. PRICE_CHANGED compares the
dish price (sale price while on sale) plus deltas and returns that current unit price; starting or ending
a sale therefore reprices open carts like any price edit. Refresh the menu and require another
confirmation; do not silently remove lines or submit at a new price. A first definitively refused
intent may unlock; an already unknown intent follows the stricter recovery rule below.

## Transaction and lock boundaries

| Operation                                   | Locks, in order                                                  |
| ------------------------------------------- | ---------------------------------------------------------------- |
| Open visit                                  | Restaurant SHARE → table UPDATE; check no ACTIVE visit, insert   |
| Join / guest code read                      | Restaurant SHARE → table SHARE → session SHARE                   |
| Create order                                | Restaurant SHARE → table SHARE → session UPDATE                  |
| Read table orders / staff code              | Session SHARE                                                    |
| Kitchen transition / served write / closure | Session UPDATE                                                   |
| Set accepting orders                        | Restaurant UPDATE; enabling additionally requires ACTIVE service |

Every new visit starts at bill version 1. Never acquire restaurant/table locks after locking a session.
`RowLocks` runs inside a transaction
owned by its caller; catalog deletion services own their own transactions. The active-visit unique
index is the final opening safeguard.

Order creation first validates the request envelope, identity binding and ACTIVE visit, then looks up
the original `(session_id, client_request_id)`. A replay from the same entry point returns it before first-submission input,
service, price and availability gates. JSON parsing, identity and CSRF still have to pass. A duplicate
with different business content cannot create a second order. Reusing a request ID from the other
entry point returns `VALIDATION_FAILED`. Closed visits do not permit recovery.

For a first submission, restaurant SHARE coordinates with menu writers' UPDATE and table SHARE with
enablement changes. The server validates quantities, allergens/review, availability and current prices,
resolves each line's options against the dish's groups (`OrderOptions.Resolve`), then saves the
entire order and snapshots and increments `BillVersion` once in the same transaction. Option groups
are menu data, so the same restaurant SHARE lock keeps them stable.
The session lock serializes same-visit submission, cancellation and closure; different visits can
proceed in parallel. Reads hold session SHARE without subsequently locking the entrance.

Guest, staff and online order submissions accept JSON bodies up to 128 KiB. This accommodates
30 lines with 50 option IDs and 200 escaped remark characters each. Each line allows 1–20 portions
and the entire order allows 1–30 lines and at most 100 portions.
Remarks are trimmed; blank becomes null. Check each line, order and accumulated payable bill against
`9,007,199,254,740,991` cents and prevent bill-version overflow. First submission and cancellation can
return `BILL_LIMIT_REACHED`; an existing intent still recovers before first-submission amount checks.

## Frontend state and unknown results

Carts use tab-local sessionStorage keyed by `tavoloflow:cart:{restaurantId}:{tableId}` and retain
the observed visit (null before opening). Same item, same options and trimmed remark merge;
differing options or remarks stay separate. In the cart (QR, online and staff), a line without a note
shows a small "Add note" link that opens and focuses its field; a field left empty folds back into the
link, and a line with a note always shows its field. Carts are version 3: each line keeps a snapshot of its
dish (including its nullable sale price) and its chosen options (id, group id, names, delta), refreshed
with the dish before review; other versions are discarded as damaged; a choice that no
longer fits stops the review (`CartError("options")`) and the line asks to be removed and added
again. Option rules shared by the dish sheet and the cart live in the node-tested
`features/orders/options.ts`. The first opened visit requires explicit confirmation. An old visit's
draft never moves to a new visit. UUIDv4 generation uses secure `getRandomValues`, including HTTP
LAN environments.

Before POST, save and read back the complete intent. Storage failure allows editing but blocks
submission; pending intents freeze edits. Server order responses are not persisted locally.
The phone cart is a browser history step. Reloading with a cleared cart skips that step and shows the
menu. A saved draft or pending submission can still restore the cart.

| Situation                                 | Required recovery                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| Submission succeeds or GET finds original | Validate original and payable totals, then clear matching intent/draft                     |
| Timeout, network/parse failure or 5xx     | Keep intent frozen; revalidate original access, then GET by original request ID            |
| Lookup is 404                             | Still unknown; continue checking or offer explicit original-request retry                  |
| Guest retries                             | Same ID/body, fresh CSRF; a rejection does not release a previously unknown intent         |
| First submission definitively rejected    | Keep draft, release that intent and ask for correction/reconfirmation                      |
| Authorization expires/is replaced         | Hide/remove protected responses, retain original intent; rejoin that visit before recovery |
| Visit closes/is replaced                  | Clear visit draft/protected state; direct an unknown result to staff                       |

There is no discard-and-use-a-new-ID button for an unknown order. A delayed original could still arrive.
Foreground checks run about every 30 seconds, with revalidation on reload/reconnect/resume. Guest query
keys include `guest`, restaurant, table and session, and survive unrelated store identity changes.

Floor writes have a 15-second timeout. Their markers contain `{ kind: "open", tableId }` for opening
or `{ kind: "accepting", enabled }` for the accepting-orders switch, under a storage key scoped to
restaurant and account. They contain no codes. After an unknown open, GET current Floor state: show an
existing visit for staff review or require fresh confirmation if empty. A delayed old open remains
possible because opening has no request-level idempotency key. Accepting-orders recovery also uses GET
and a new explicit action.
Closure markers store the original session ID separately; closure recovery always queries that visit,
as described in [billing](billing-history.md).

Guest join with an unknown result recovers through access GET; a received cookie can restore access.
The client does not automatically resubmit an unknown join. Bootstrap/access polling detects closure;
the page stores an ended marker and requires an explicit return to browsing before a new visit.
A joined guest sees a check beside the table label in the banner; where codes are on, the banner's
button shows and hides the visit's code, which opens below it.
Codes live only in short-lived component memory and clear on hiding, offline state, access rechecks
and visit changes. Abort requests and discard late results on identity/lifecycle changes.

## Errors and verification

Important errors: `GUEST_AUTH_REQUIRED` and `JOIN_CODE_INCORRECT` (401), `GUEST_SESSION_MISMATCH` (403),
`QR_NOT_FOUND`, `TABLE_NOT_FOUND`, `SESSION_NOT_FOUND`, `ORDER_NOT_FOUND` (404), and
`SESSION_ALREADY_ACTIVE`, `SESSION_CLOSED`, `SERVICE_SUSPENDED`, `DINE_IN_NOT_OFFERED`, `TABLE_DISABLED`, `ORDERING_PAUSED`,
`MENU_CHANGED` (reasons above), `BILL_LIMIT_REACHED` (409). `RATE_LIMITED` includes Retry-After. A mismatch never changes
the intended target or deletes another tab's valid guest cookie.

Sources: [DiningService](../../backend/TavoloFlow.Api/Dining/DiningService.cs),
[GuestService](../../backend/TavoloFlow.Api/Guests/GuestService.cs),
[OrderService](../../backend/TavoloFlow.Api/Ordering/OrderService.cs),
[order contracts](../../backend/TavoloFlow.Api/Ordering/OrderContracts.cs),
[cart hook](../../frontend/src/features/orders/useCart.ts).

Tests: [dining/guest integration](../../backend/TavoloFlow.Api.Tests/DiningAndGuestTests.cs),
[order integration](../../backend/TavoloFlow.Api.Tests/OrderTests.cs),
[guest state](../../frontend/tests/dining-guest.test.ts),
[cart/order recovery](../../frontend/tests/orders.test.ts).
Manually exercise concurrent duplicate intents, a price change after confirmation, lost successful
responses, blocked storage, cross-tab grant replacement, closure during recovery and all languages at
360px. Use an isolated test environment; do not replay sample orders against a live restaurant.
