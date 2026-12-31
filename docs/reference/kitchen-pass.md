# Kitchen and pass

With QR dine-in, OWNER and STAFF use `/staff/kitchen` to process order lines and `/staff/pass`
to deliver ready dishes. Online-only restaurants handle orders on `/staff/online`.
Both use store authentication, first-password-change enforcement and trusted restaurant identity.
Writes require Store CSRF. Paused service, tables or ordering do not block existing kitchen/pass work.

## States and views

Each line is NEW, READY or CANCELLED. The only kitchen transitions are NEW → READY and NEW → CANCELLED,
for the entire quantity on that line. Neither role can cancel READY, undo a terminal state or process
a partial quantity. Cancellation requires human confirmation of table, dish and quantity, saying the
dish leaves the bill, with a prompt to check with the kitchen; no reason is stored.

An order remains NEW while any line is NEW, then becomes PROCESSED. `processedAt` is the latest terminal
line timestamp. Original snapshots, quantities and order total never change; payable amount excludes
CANCELLED lines. Actual cancellation increments the visit's bill version once; READY does not.

| Kitchen view    | Content                                            | Ordering                             |
| --------------- | -------------------------------------------------- | ------------------------------------ |
| Dishes, default | NEW lines grouped from loaded NEW orders           | Oldest entry `(queuedAt, id)` first |
| Orders          | NEW orders, including their terminal lines         | `(queuedAt, id)` ascending          |
| Processed       | PROCESSED orders, including fully cancelled orders | `(processedAt, id)` descending       |

Each device opens the kitchen on the view it last chose between Dishes and Orders:
`tavoloflow:kitchen-view` in localStorage holds `NEW` for Orders and is removed for Dishes. It is
shared by every restaurant and account on the device and survives logout. Choosing Processed leaves it
unchanged, so a screen never reopens on finished work. Without storage the page opens on Dishes and the
tabs still switch for that page.

Dishes and Orders share one NEW query. Dish grouping is client-side by `menuItemId`, or snapshot code
and names after deletion. Remarks and chosen options (size, sweetness, spice…) stay on their own
lines, shown as one summary such as "Size: Large · Toppings: Pearls, Coconut jelly". A group shows its oldest name, total
portions and longest wait; each line still invokes the individual endpoint. There is no batch write.
Kitchen cards omit allergen details; the guest's special requests remain in remarks.

While any line is NEW, terminal lines remain compactly in original position. The last NEW transition
moves the order to Processed, where full details remain visible. There is no separate cancelled tab or
whole-order action. Kitchen requests 100 orders per page; if more remain, Dishes warns that totals are
incomplete and offers load-more.

Kitchen cards show no prices, amounts or order IDs: the kitchen needs the dishes, the session name and
the times, and the bill lives on the bills page. In Orders and Processed, the order time includes the
date if it falls on a different calendar day in the restaurant's time zone. Orders, Dishes and the pass show
waiting time in minutes below one hour, hours and minutes below one day, and days and hours from one
day onward, omitting a zero remainder. In Dishes the first line's wait appears in the header.
Further lines show their own waits. A terminal line's state carries its time ("Ready 10:24",
"Cancelled 10:24"), and a processed card ends with "Processed 10:24".
A pending-action notice still names the order and line IDs, because it is the reference for checking the
result in history.

The kitchen and the pass share one screen layout (`components/queue-card.tsx`, `queue-screen.tsx`). The
header keeps the title, when the page last read the server (`SyncStatus`, a dot and the time on phones),
the device's sound and keep-screen-on switches and the refresh button. Keep-screen-on always has a
text label. Sound gains a label on wide screens. The kitchen's view tabs join that row from `lg`
and take their own row below it on narrower
screens, with the count of NEW orders on Orders. A short line under the tabs says what is left to do
(dishes and portions, and how many of them this screen shows when categories are hidden). Cards fill as
many columns as fit, one on phones. A card's header takes the colour of its longest wait: soft saffron
from 10 minutes and soft tomato from 20 in the kitchen, soft saffron from five minutes at the pass. Dish
names, options and remarks are large enough to read from a step away; a remark sits on the soft saffron
colour, and the line's "Ready" (or "Served") button is soft basil, beside the menu that holds Cancel.
The home page reads `pendingCount` alone (`limit=1`) for its kitchen tile, under its own query key.

### Category screens

Each device can hide categories in the Dishes view. The dialog positively selects shown categories,
requiring at least one when categories exist. Only hidden IDs are stored under
`tavoloflow:kitchen-hidden-categories:{restaurantId}` in localStorage, so newly added categories show
everywhere. This preference survives logout and has no API field or station entity.

The menu is fetched only while categories are hidden or being chosen; while hidden it refreshes every
five minutes. Missing/deleted dishes and a menu not yet loaded show on every screen. After a failed
refresh with cached data, current code retains the previous category mapping; a no-data failure shows
all dishes and a warning. Retaining cached filtering without a new cached-refresh warning is the
accepted policy. Category moves take effect at the next successful menu read. Orders and Processed
remain unfiltered.

## Kitchen APIs and transactions

| Method and path                                     | Input                                                                      | Success                                                            |
| --------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `GET /api/staff/orders`                             | `status=NEW` or `status=PROCESSED` (default NEW), cursor, limit 50/max 100 | `{ items, nextCursor, totalCount, pendingCount, latestQueuedAt }` |
| `GET /api/staff/orders/{id}`                        | Original order ID                                                          | Complete current kitchen order                                     |
| `POST /api/staff/orders/{id}/items/{itemId}/ready`  | No business fields                                                         | Complete order after NEW → READY                                   |
| `POST /api/staff/orders/{id}/items/{itemId}/cancel` | No business fields                                                         | Complete order after NEW → CANCELLED                               |

Kitchen order fields: `id`, `sessionId`, `channel`, `tableLabel`, `online`, `status`, `createdAt`, `queuedAt`,
`processedAt`, `defaultLanguage`, `totalAmountCents`, `payableAmountCents`, `isStaffPlaced` and the shared
[order line DTO](dining-ordering.md#order-apis-and-snapshots). `channel` is `DINE_IN`, `PICKUP` or
`DELIVERY`; dine-in orders have a `tableLabel` and a null `online`, accepted online orders a null
`tableLabel` and `online: { number, customerName, estimatedAt, requestedPickupAt }`, never the phone or address. Screens
name both through `lib/session-label.ts`. On both screens, online tickets show the expected pickup
or delivery, or the agreed pickup date and time, on their own row. In the dish view this row sits
below the controls without a separate customer name. Scheduled order tickets distinguish kitchen
entry from acceptance. Time warnings follow the [staff time rules](online-ordering.md#kitchen-pass-bills-and-history).
Orders are created when staff accept them, and
immediate orders enter the kitchen then. Scheduled orders enter on the first kitchen poll at or after their stored
preparation time. Counts, wait time, grouping, pagination and the arrival watermark use the kitchen
entry time (`queuedAt`), which is the creation time for immediate orders. A reservation cancelled before release is absent from both kitchen views and does not
advance the watermark. Responses contain no cancellation reason,
client request ID, code or credentials. All responses are `no-store`.

Lists contain only ACTIVE visits. Rows/counts come from one Repeatable Read snapshot. `totalCount`
counts released orders in the chosen status; `pendingCount` counts active NEW orders released to the kitchen. Cursors bind tenant,
status and position. `latestQueuedAt` is the maximum kitchen entry timestamp across both statuses and
closed visits, read through an index maximum for each status, not a count of historical orders.
Processing and closure do not move that maximum.

For active online orders at online-only restaurants, the API rejects manual READY and
whole-order handover with `ONLINE_ORDER_AUTO_CLOSURE` (409). Staff can still cancel NEW lines
and read the result. Automatic closure preserves any existing ready and served timestamps.

Single-order reads hold session SHARE and reject a closed visit. Until release, the reservation's
single-order read and item writes return `409 KITCHEN_ORDER_NOT_RELEASED`. Writes first resolve restaurant/
order/item binding, then take only session UPDATE. They never subsequently lock restaurant or table.
Reread state, conditionally update `status = 'NEW'`, increment bill version for cancellation, and
maintain order status/processed time in the same transaction. Line event time is clamped to order
creation; summary processed time is the maximum terminal time across its lines.

Wrong-tenant, missing or misbound write targets give `404 ORDER_ITEM_NOT_FOUND`; order GET uses
`ORDER_NOT_FOUND`. Duplicates, READY cancellation and races give `409 ORDER_ITEM_CHANGED`. Closed visits
give `SESSION_CLOSED`. A cancelling bill version at its limit gives `BILL_LIMIT_REACHED`.

## Pass APIs and delivery

The pass lists READY lines with null `servedAt` in ACTIVE visits, grouped by visit in the UI. Visits
sort by their earliest waiting line, and lines by ready time/ID. Waits of at least five minutes give the
card's header the soft warning colour without changing order. STAFF reach it from the tabs and OWNER from Home. Without QR
dine-in neither lists it and a saved link shows the "service not offered" page: in an online-only
restaurant both roles use [Orders](online-ordering.md#online-only-restaurants) for order details.
Kitchen redirects there too. Its line cancellation API remains available from order detail.
[Online-only automatic closure](billing-history.md#closure-conditions-and-transaction) finishes outstanding
lines in one transaction. These timestamps do not establish actual handover.

The page has two sections in that order: tables (dine-in) and pickup & delivery (online). Their headings
show only while the restaurant also offers online ordering; otherwise the tables section keeps its
heading for screen readers. The page explains itself only while it is empty. A table card keeps one "Served"
button per dish, because dishes go to the table as they are ready. An online card lists its dishes without
per-dish buttons and offers one button for the whole order, "Handed to customer" for pickup or "Handed
to rider" for delivery. While the order still has a dish in the kitchen (`orderStatus` is `NEW`) the button
is disabled and the card says the other dishes are still cooking, because an online order leaves the
restaurant at once.

Once a loaded page contains an online dish, the pass fetches remaining pages sequentially while
live. Online handover requires the final cursor and a unique dish count matching every page's total.
A failed continuation allows a manual retry. Loaded dine-in dishes remain actionable while fresh.
Each page is its own snapshot. The server checks the order again under the session lock.

| Method and path                                     | Input                                  | Success                                            |
| --------------------------------------------------- | -------------------------------------- | -------------------------------------------------- |
| `GET /api/staff/pass`                               | cursor, limit 50/max 100 (UI uses 100) | `{ items, nextCursor, totalCount, latestReadyAt }` |
| `POST /api/staff/orders/{id}/items/{itemId}/served` | No business fields                     | The updated dine-in pass item                      |
| `POST /api/staff/sessions/{sessionId}/handover`     | No business fields                     | `{ sessionId, servedCount }` (online lines stamped) |

Pass items contain `id`, `orderId`, `orderStatus` (`NEW` while any line of the order is still in the
kitchen, otherwise `PROCESSED`), `sessionId`, `channel`, `tableLabel`, `online` (as in the kitchen),
`defaultLanguage`, `itemCode`, three names, `quantity`, `remark`, the `options` snapshot, `readyAt` and
nullable `servedAt`. They contain no prices or request IDs. The explicit "served" action means
handed to the guest or pickup customer, and for a delivery order handed to the rider. Closure can also
write this field without a handover.

The list uses ascending `(readyAt, id)` keyset paging with tenant-bound cursors. Rows, count and
watermark come from one Repeatable Read snapshot. `latestReadyAt` is the restaurant-wide maximum ready
time of waiting READY lines; closure stamping keeps closed work out of that partial waiting index.

Both actions take the same session UPDATE lock as kitchen transitions and closure. They only stamp
lines where `status = 'READY' AND served_at IS NULL`. Existing timestamps and cancelled lines stay
untouched. Neither action changes order status, processing time, bill version or cancellation
eligibility. A closed visit returns `SESSION_CLOSED`. A repeat with nothing waiting returns
`ORDER_ITEM_CHANGED`.

- **Dine-in.** The server checks the tenant, order and line binding (`ORDER_ITEM_NOT_FOUND`) and
  stamps the dish at or after `readyAt`. Online lines return `ONLINE_HANDOVER_REQUIRED` so an older
  tablet cannot partially hand over an order. Reload the page after upgrading.
- **Pickup and delivery.** Pass sends one handover POST. The server requires the restaurant's active
  online session and its single order (`SESSION_NOT_FOUND` for other targets). The order must have
  reached its preparation time (`KITCHEN_ORDER_NOT_RELEASED`) and be PROCESSED with no NEW lines
  (`ONLINE_ORDER_NOT_READY`). In one transaction it counts the waiting lines and stamps them in one
  UPDATE with a shared time at least as late as `processedAt`. A count mismatch rolls the transaction
  back. This also finishes an older partial handover without changing earlier timestamps.

There is no SERVED enum state, undo, confirmation dialog or served history.

Closure does not require delivered dishes. In the same closure transaction, remaining unserved READY
lines are stamped served at closing time, clamped to ready time; previously served timestamps remain.
This applies to every closure reason, including VOIDED and NO_SHOW, and removes the visit's
unserved work from the waiting index. A closure-stamped `served_at` is not proof of actual customer
handover; VOIDED normally has no READY lines because its conditions require every line cancelled.
See [billing](billing-history.md).

## Synchronization, recovery and sound

Both screens poll every 10 seconds only while visible and online and refresh loaded pages. A failed,
offline, 30-second-old or not-yet-refreshed-after-resume view blocks writes. A three-second grace delays
routine synchronization warnings, not write gating; failures/offline status warn immediately. The
status line beside the green dot gives only the time of the last update ("Updated 13:16"); once the
view is stalled (red dot) it gives the full date and time of the last successful one.

An open cancellation dialog checks the line against the loaded pages of the NEW queue, including
updates from writes and recovery. If the line has changed or the whole order has left the queue,
the dialog explains the change and disables confirmation. The tap checks the cache again before
sending. The screen keeps no separate history of processed orders for these checks.

Kitchen persists minimal `{ orderId, sessionId, itemId, kind }` markers per tab/restaurant/account before
writing; one pending action blocks its order. The marker appears only once the result is unknown.
Recovery GETs the original order and target line. A terminal state is reported as observed, without
overwriting it. A still-NEW target releases the marker for a fresh human action; cancellation confirms
again. Legacy whole-order markers use null itemId and permit GET-only review. There is no automatic POST.

Pass persists no marker. After a lost response it reads the waiting list without replaying the POST.
Staff can tap again if the dish or order still appears after a successful refresh.
Kitchen writes invalidate kitchen, kitchen count, pass, Floor, dining, active online order and bill queries. Served writes refresh the pass
list itself. Old responses
are cancelled/discarded after hiding, disconnecting or changing identity; kitchen confirmation closes.

Sound is enabled by default, but playback depends on browser permissions and AudioContext state.
Page taps try to unlock audio; the UI requests a tap when necessary. Kitchen plays two rising tones;
pass plays three short high tones through shared `useAlertSound`/`AlertAudio`. Sound, wake-lock and
view settings are device preferences, not business state. The online order ringing (low-high pairs from
the banner on every staff page, played twice in a row while a request with a card hold waits, see
[online ordering](online-ordering.md#banner-and-ringing)) is separate: the kitchen and pass sound
switches never mute it.

First load, foreground resume and reconnect establish silent baselines. Kitchen views share a
restaurant-wide order watermark. Category-filtered screens compare their visible NEW line IDs only
while all NEW orders are loaded and the menu is available; otherwise they fall back to the global
timestamp. Pass compares its waiting-ready watermark. Only a strict increase during continuous polling
chimes; serving/closing can lower it silently. These are auxiliary foreground reminders, not durable
event delivery. Clock rollback or transactions committing out of timestamp order can add work without
advancing the maximum, so a new item can appear without an additional chime.

For a counter tablet in a restaurant with QR dine-in, install the [staff PWA](pwa.md), open Pass,
check that [Screen on](pwa.md#browser-installation-and-audio) is highlighted (on by default) and
set system volume. Optional OS Guided Access/screen pinning can restrict
navigation; the application itself has no screen lock. Relaunch starts at Home (`/staff`); Pass is a
tab for STAFF accounts and a Home entry for OWNER, so sign the counter tablet in as STAFF to keep Pass
one tap away in the side rail.

## Migration compatibility and verification

- `ItemLevelOrderProcessing` maps legacy NEW/READY/CANCELLED orders to item states and NEW/PROCESSED
  summaries, preserving snapshots/totals and compatible timestamps. These are historical order event
  times, not proof of individual dish preparation times. Its Down rejects incompatible downgrades.
- `RemoveOrderCancelReason` drops old reason text; Down cannot restore it.
- `AddOrderItemServedAt` stamps pre-existing READY lines served at ready time, preventing an initial
  backlog on introduction of Pass. `MarkServedAtClosure` stamps older closed visits' remaining work.
  The latter is data-only and cannot undo its stamps on Down.
- Deploy schema/API/frontend together using explicit migration bundles and refresh old pages after
  incompatible changes. Use a pre-upgrade backup for an incompatible rollback.

Sources: [KitchenService](../../backend/TavoloFlow.Api/Kitchen/KitchenService.cs),
[response contracts](../../backend/TavoloFlow.Api/Kitchen/KitchenContracts.cs),
[kitchen hook](../../frontend/src/features/kitchen/useKitchen.ts),
[pass hook](../../frontend/src/features/pass/usePass.ts),
[live-view rules](../../frontend/src/lib/live-view.ts),
[operation tracker](../../frontend/src/lib/operations.ts).

Tests: [kitchen/pass integration](../../backend/TavoloFlow.Api.Tests/KitchenTests.cs),
[online handover](../../backend/TavoloFlow.Api.Tests/OnlineStaffTests.cs),
[browser regressions](../../frontend/e2e/ordering.spec.ts),
[upgrade tests](../../backend/TavoloFlow.Api.Tests/ItemProcessingMigrationTests.cs),
[kitchen logic](../../frontend/tests/kitchen.test.ts), [pass logic](../../frontend/tests/pass.test.ts).
Manual scenarios: two devices race on one line, cancellation versus closure, lost responses with
GET-only recovery, category selection, multiple pages, first-load/resume sound baselines, offline write
gating and delivery/closure removing the correct waiting lines. Check phones and tablets in all languages.
Keep cancellation open while another device completes the last NEW line. After the next refresh,
verify that the order disappears and the dialog prevents cancellation.
