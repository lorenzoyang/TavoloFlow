# Online ordering

Online ordering lets customers order from a restaurant's own link, `/r/{slug}`, and collect in store
or, where the restaurant delivers, have it delivered.
It was built in steps on `feature/online-ordering`; the design and the steps are in
[the design document](../zh-CN/online-ordering-design.md) (Chinese). This reference describes what exists today:
the per-restaurant services and link, the restaurant's online settings, the data model of online
requests, the customer APIs (menu, submission, recovery and status), the customer pages, and the staff
side: the pending banner and ringing, the online orders page, acceptance and rejection, and how
accepted online orders appear in the kitchen, the pass (with QR dine-in), bills and history, plus
lock-screen push of new orders to staff devices and optional online payment by card hold through the
restaurant's own Stripe account.

## Services and link

The platform turns QR dine-in and online ordering on per restaurant and sets the online link. The
contracts (`services`, `slug`, `SERVICE_HAS_OPEN_WORK`, `SLUG_CONFLICT`, `DINE_IN_NOT_OFFERED`) are in
[accounts and platform](accounts-platform.md#services-and-online-link). Store identity carries
`services: { dineIn, online }`. With both services, Online orders is the last tab and Menu moves to
Home to keep five tabs. With online ordering alone, both roles start in
[Orders](#online-only-restaurants) and have Menu and Manage beside it. Online ordering settings
(`/staff/online-settings`) is reached from Home or Manage. Disabled services show a "service not
offered" state. This navigation follows services independently of the card payment mode.

## Settings APIs

| Method and path                  | Role         | Input → result                                                   |
| -------------------------------- | ------------ | ---------------------------------------------------------------- |
| `GET /api/staff/online/settings` | STAFF, OWNER | → settings                                                       |
| `PUT /api/staff/online/pause`    | STAFF, OWNER | `{ until: "SLOT" \| "TODAY" }` → settings                        |
| `DELETE /api/staff/online/pause` | STAFF, OWNER | → settings (resumes)                                             |
| `PUT /api/owner/online/hours`    | OWNER        | `{ slots: [{ weekday, opensMinute, closesMinute }] }` → settings |
| `PATCH /api/owner/online/phone`  | OWNER        | `{ publicPhone }`, blank clears → settings                       |
| `PUT /api/owner/online/pickup`   | OWNER        | `{ minNoticeMinutes, maxDaysAhead? }` → settings |
| `PUT /api/owner/online/delivery` | OWNER        | `{ enabled, noteZh, noteIt, noteEn, tiers: [{ maxMeters, feeCents, minOrderCents, freeDeliveryMinCents }] }` → settings |
| `POST /api/owner/online/coupons` | OWNER        | `{ code, percentOff, validUntil }` → settings                    |
| `DELETE /api/owner/online/coupons/{id}` | OWNER | → settings (also when already gone)                              |

Settings are `{ slug, publicPhone, hours, pausedUntil, status, nextOpensAt, currentSlotEndsAt,
deliveryEnabled, deliveryNoteZh, deliveryNoteIt, deliveryNoteEn,
deliveryOriginLat, deliveryOriginLng, deliveryTiers, deliveryAutoQuote, coupons, pickupMinNoticeMinutes,
pickupMaxDaysAhead, paymentMode, prepayScheduledPickup, stripe }`, where `stripe` is `{ testMode }` or
null without a Stripe connection.
Each band is `{ maxMeters, feeCents, freeDeliveryMinCents }`, nearest first, and each coupon is
`{ id, code, percentOff, validUntil, expired }`, ordered by code.
`hours` are ordered by weekday and opening time. `pausedUntil` is null once the pause has lapsed.
`nextOpensAt` accompanies `CLOSED_HOURS` (null when the week has no slots) and `SCHEDULED_ONLY`. `currentSlotEndsAt`
is set while a slot accepts orders. Times are UTC. Delivery never changes `status`: pickup stays
possible whether or not the restaurant delivers. `deliveryAutoQuote` here only says whether the server
has a Geoapify key (`IDeliveryRouting.Enabled`), so the delivery card can describe automatic or manual
fees before the platform sets the location and the owner saves the bands; while delivery is on, which
needs both, it matches the bootstrap's flag. The settings also carry the location and the payment mode
the platform set, for display only.

The read is one Repeatable Read snapshot. Every write owns a transaction, takes restaurant UPDATE
(so a later submission holding restaurant SHARE sees the old or the new settings, never half), rejects
a restaurant without online ordering with `ONLINE_NOT_OFFERED` (409) and returns the fresh settings.
Inputs reject unknown fields. Writes send their target, persist no pending marker and have no
automatic retry. Editing and resetting are disabled during a save. Writes use `useOperations` and
abort/ignore late results after lifecycle or identity changes. On a current success the page cancels
older settings reads, caches the returned settings and clears that save's draft. Failure keeps the
draft; existing 60-second polling and ordinary focus/reconnect reads reveal later changes. There is
no extra post-write GET, pending marker or recovery loop.

## Hours

Each weekday has at most two slots in the restaurant's local time, stored in `online_hours` as
minutes of the day. A slot opens at `opensMinute` and stops taking orders at `closesMinute`
(exclusive, up to 1440 = midnight), so slots never cross midnight; the second slot of a day starts no
earlier than the first ends. The end is the last moment to order, not the closing time. Saving
replaces the whole week; the server numbers the slots by opening time. Invalid weeks return
`VALIDATION_FAILED`.

Comparisons use local wall-clock minutes from the injected `TimeProvider`: a slot accepts orders when
`opensMinute <= now < closesMinute`. `nextOpensAt` is the next slot start within seven days, converted
to UTC. A spring jump moves the opening to the first real minute still in the slot, skipping a slot
that disappears entirely. During an autumn overlap, the next opening and the end of a current-slot
pause use the next applicable occurrence in real time, including a reopening when clocks go back. Calendar rules live in `Online/OnlineSchedule.cs`
and are unit-tested with Europe/Rome DST dates.

## Scheduled pickup

An OWNER can enable scheduled pickup under online ordering settings. `PUT /api/owner/online/pickup`
takes `{ minNoticeMinutes, maxDaysAhead? }` and returns `pickupMinNoticeMinutes` and
`pickupMaxDaysAhead` with the settings. Send a null minimum notice to switch off new reservations
and keep the saved range. The editor starts at 60 minutes when first enabled. The available notice
values are 30, 45, 60, 90 and 120 minutes. The range can end tomorrow (1, the default), three
days ahead (3) or seven days ahead (7), inclusive, with today as day zero in the restaurant's time
zone. Omitting the range keeps the saved value.

Bootstrap returns `pickupCalendar { today, days: [{ date, periods }] }`. Dates use the restaurant's
calendar and each element in `periods` lists the available UTC instants in one online slot. Days
and periods with no available times are omitted. `pickupTimes` provides the same instants as a
flat list for earlier pages. Both fields are null when scheduling is off. When scheduling is on but
the restaurant takes neither orders nor bookings (any status other than `OPEN` and `SCHEDULED_ONLY`)
or no time qualifies, the lists are empty. Times fall on local quarter hours before each slot's
exclusive end, meet the minimum notice and allow at least 10 minutes of preparation in the same slot.
The notice counts from now while a slot is open, otherwise from the next opening
(`OnlinePickup.DecisionOpensAt`), when someone is there to confirm. The calendar skips nonexistent wall times and uses the first
occurrence of repeated times. Checkout's time selector shows a slot whole up to twelve times;
a longer one shows its first eight and "More times (until 22:15)", which reveals the rest and moves
the focus to the first time it revealed, and a slot whose chosen time lies further on stays whole
(`shownPickupTimes`).

A pickup submission can set `requestedPickupAt` to one of these times. The server validates it
against the current range, hours and notice after checking for a duplicate. A stale or disabled option returns
`ONLINE_PICKUP_SLOT_CHANGED` and leaves the cart editable. If the selected time becomes
unavailable, the checkout footer offers to return to the time selector. The original time is included in an
appointment's receipt, recovery and ordering-context response. The order number and idempotency
rules apply as usual.

Outside the hours customers can still book a pickup: the status is `SCHEDULED_ONLY` (see
[Availability](#availability)) while scheduling is on, the next opening is at most six days away (an
online payment's card hold lasts seven) and the calendar offers a time. Only a scheduled pickup can be
sent then; an immediate order or a delivery gets `ONLINE_CLOSED` with `nextOpensAt`. The decision
deadline comes from `OnlinePickup.DecideBy`. A booking sent at night normally waits until ten past
opening. For a card payment the deadline also depends on when the hold was authorized and how much
preparation time remains (see [online payment](#online-payment)). Staff can accept before opening.
The lock-screen notification goes out as soon as the booking reaches staff and names the pickup
(`pickupAt`). The bootstrap adds `confirmBy`, `DecideBy` of now, only
with `SCHEDULED_ONLY`. A pause, a closed online service or the 20-request cap stop bookings as they stop
orders. The customer pages say the restaurant confirms as soon as someone sees the booking, by that
time at the latest: the menu notice (neutral, in place of the usual line), the checkout (no
fulfillment choice and no "as soon as possible", with one line saying delivery opens with the hours),
and the status page while it waits, which also asks the customer to come back before pickup and to
copy the link, since nothing else tells them the result. The Orders page says “After hours · Scheduled
pickup only”. The settings badge says “Bookings only” and the explanation gives the next opening.
The pickup card explains that bookings can arrive outside the hours and must be confirmed within
ten minutes of opening.

Both modes preserve the customer's requested time as `estimatedAt`. With QR dine-in, staff
choose a feasible preparation lead of 10, 20, 30 or 45 minutes. Acceptance checks the start
still fits the same opening slot and has not passed (`ONLINE_PICKUP_PREP_TIME_UNAVAILABLE`).
The order waits until that kitchen start. Staff see the start, and customers can follow readiness.
Without dine-in, staff accept the requested time directly. The order has no kitchen start, enters
In progress immediately and keeps the scheduled pickup label. Customers can copy the status link. The menu keeps a collapsed entry
for up to five recent reservations on that device. Each link stores only the status token, order
number, expiry and pickup time. It does not store a payment URL. Expanding it reads and displays their statuses,
including rejected and expired results while the link still answers. Only links confirmed as gone
are removed. The status link remains valid for 24 hours after the order ends.

![Scheduled pickup at checkout and on the confirmed order status page](../images/scheduled-pickup-en.webp)

Until kitchen release (mixed) or the agreed pickup time (online-only), STAFF or OWNER can cancel an accepted reservation through
`POST /api/staff/online/sessions/{id}/cancel-reservation` with an optional `{ reason }`. It accepts
`SOLD_OUT`, `CANNOT_PREPARE_ON_TIME` and `CUSTOMER_REQUEST`. An empty body, `{}` and a null reason
all mean that no reason was supplied. The write cancels the lines, closes the bill as `VOIDED` at
zero and stores the reason under the same session lock and transaction. The first successful
cancellation fixes the reason, and a repeat returns 204. Replays use the stored kitchen start
when present and otherwise the agreed pickup time, even after a change of service mode.
Online-only orders may already have cancelled lines if all remaining lines are NEW.
At or after the cutoff a new cancellation returns
`ONLINE_RESERVATION_CHANGED` (409). If the result is uncertain or refused, the confirmation stays
open with feedback and the staff list refreshes. Work released to the kitchen follows the standard
kitchen and bill operations.

A cancelled reservation shows who cancelled it, the original pickup time, the reason if supplied
and that no payment is due; a prepaid one leaves that out, because its payment line says the whole
payment is refunded, and the staff confirmation says so too (Stripe keeps its fee). If the restaurant has a public phone number, the status card says that
customers can call with questions and the phone button appears in the shared header.

![Staff cancellation confirmation and the cancelled reservation shown to the customer](../images/reservation-cancellation-en.webp)

## Delivery settings

Restaurant-run delivery is an OWNER setting on `restaurants`: `delivery_enabled` (default false) and an
optional note per language (`delivery_note_zh`, `delivery_note_it`, `delivery_note_en`, up to 500
characters each once trimmed; blank is stored as NULL) with the delivery area and fee rules. The
write replaces the switch, the three notes and every band together, under restaurant UPDATE like the
other settings; `enabled` is required and longer notes return `VALIDATION_FAILED`. Notes are optional:
without one, checkout only says that the restaurant confirms the fee. Minimum orders belong to the
bands (below): they apply to delivery only and compare what the restaurant receives for the dishes,
their total after the coupon, excluding the fee (`OnlineDelivery.DiscountedItemsCents`).

Fees go by road distance from the restaurant. The platform administrator pastes the restaurant's
coordinates on the restaurant page (`PATCH /api/platform/restaurants/{id}/delivery-origin`, see
[accounts and platform](accounts-platform.md#settings-set-by-the-platform)) as Google Maps copies them after a right click on a computer and a click on the numbers: decimal degrees with a
point, latitude first, a comma, then the longitude (`43.88015, 11.09612`, Google's own example being
`41.40338, 2.17403`; `41,40338, 2,17403` is refused). The hint recommends a computer and only
mentions that a long press on a phone shows them but makes them awkward to copy, because the phone
apps show a dropped pin's coordinates only briefly. Share links hold no coordinates. The placeholder
reads "e.g. …" so an empty field never looks filled, and both the platform page and the owner's
delivery card link to that point to check the pin (`parseOrigin`, `originMapsUrl`). They are stored in `delivery_origin_lat`/`delivery_origin_lng`
(`numeric(8,6)`/`numeric(9,6)`, rounded to six decimals, both or neither, in range:
`ck_restaurant_delivery_origin`) and never leave staff and platform pages. The fee bands live in `delivery_tiers`
(`(restaurant_id, max_meters)` key, `max_meters` 1–30,000, `fee_cents` from 0 for free,
`min_order_cents` and `free_delivery_min_cents` each optional, whole cents above 0 within the
safe-integer range (`ck_delivery_tier_min_order`, `ck_delivery_tier_free_delivery_min`), and a
threshold strictly above the same band's minimum (`ck_delivery_tier_free_above_min`: a threshold at
or below the minimum would make the band always free, so its fee should be 0 instead),
`ON DELETE CASCADE`): at most eight at distinct distances (one per kilometre up to 8 km fits), sent
in any order and returned nearest first; the farthest is the delivery limit. The page edits them in
kilometres with one decimal. The owner's write sends `tiers` (required, empty for none) and replaces
the bands whole like the week of hours; every band must send both `minOrderCents` and
`freeDeliveryMinCents` (null for none, `[JsonRequired]`, so a page from before per-band minimums
fails instead of clearing them), a top-level `minOrderCents` is an unknown field, and an amount of 0
or less or a threshold not above its band's minimum returns `VALIDATION_FAILED`. The write never
changes the coordinates. Turning delivery on needs stored coordinates, checked
under the restaurant UPDATE lock, and at least one band, otherwise `VALIDATION_FAILED`;
`ck_restaurant_delivery_ready` keeps the coordinates in the database while delivery is on (bands, in
another table, are the write's check), so the platform cannot clear them while delivery is on. The `DeliveryTiers` migration turned delivery off for every
restaurant, none of which had coordinates or bands. The `DeliveryTierMinimum` migration (2026-12-19)
replaced the restaurant-wide `delivery_min_order_cents` with the per-band column: it copied each
restaurant's minimum into all of its bands, then dropped the restaurant column, and widened
`reject_reason` for `BELOW_MIN_ORDER`. Where the free-delivery threshold was at or below the old
minimum, every qualifying order already had free delivery because both limits use the discounted
food subtotal. Before adding the constraint, the migration sets those fees to zero and clears those
thresholds, including for restaurants with delivery off. Other fees and thresholds stay unchanged.
The switch turns the whole card on, so it comes
first, under the title, whose badge shows the saved state (on or off) whatever the unsaved switch
says; below the switch, a changed but unsaved value says it applies once saved. Then come the
location line (the stored point with a link to check it, or a request to contact the platform),
bands, minimum orders, free-delivery thresholds and notes. Minimum orders come before thresholds
because each threshold must be above its band's minimum. Each band can ask its `minOrderCents` and
waive its base fee when the food subtotal after coupons reaches its `freeDeliveryMinCents`. Both
amounts are set the same way (`TierAmountSettings`): one group per amount, listing its bands, with an
editor that takes the amount and ticks the bands it applies to, so a common minimum is typed once
and the bands still differ where needed. The minimum section says that bands without a minimum take
any amount. Matching amounts appear together with an Edit action. Done closes the editor and keeps
changes in the card; it refuses an amount that would clash with the other amount of a ticked band
and says which amount to clear (a threshold must exceed the highest ticked minimum, a minimum must
stay below the lowest ticked threshold, `tierAmountLimit`). Only one group editor is open at a time:
while one is open the other section, the bands and Save are disabled. Unchecking a band clears its
amount once saved. Remove clears the whole group, as does choosing Done with every band unchecked.
The card states when removed thresholds will restore the base fee. A save that still finds a
threshold not above its band's minimum (`tierAmountConflict`) names the band in the footer and
focuses the free-delivery section. Folded, the card shows its bands as the same table customers see
at checkout (`components/delivery-bands-table.tsx`): distance and fee, plus a minimum column when a
band has a minimum and a free-delivery column when a paid band has a threshold. Save delivery applies the
changes together with the rest of the delivery settings. While the card has changes, its save and
discard buttons stay in view within the card, above the staff tabs on phones. The same action area
shows the save result. New bands start with no minimum and no threshold. The intro describes automatic fees
when `deliveryAutoQuote` is true, otherwise bands picked on acceptance. Turning the switch on without
a stored location or a band fails the save check, which scrolls to the location line or the add-band
button. With `ONLINE_ONLY`, delivery on and no automatic quotes, the card warns that customers cannot
place delivery orders and that the platform changes the payment mode (`paymentDeliveryWarning`).

Owner editor screenshots (the minimum order editor open for one group, free delivery below) are
available in [English](../images/free-delivery-settings-en.webp),
[Italian](../images/free-delivery-settings-it.webp) and [Chinese](../images/free-delivery-settings-zh.webp).

Turning delivery off keeps the notes, the coordinates and the bands with their amounts and only
stops new delivery submissions; waiting delivery requests can still be accepted or rejected and
accepted ones close as usual. Without automatic quotes the fee is chosen on acceptance: whoever
accepts picks a band (see the online orders page).

## Automatic delivery quotes

Production Compose passes the optional deployment-wide `GEOAPIFY_API_KEY` to `Geoapify:ApiKey`. An
empty value turns quotes off. Before stopping the API, `install-release.sh` runs the startup
validator in the new image with the actual Compose environment. On an installed release,
`tf.sh apply-geoapify-key` runs the same check before recreating the API. These checks neither
disclose the value nor contact Geoapify. The bootstrap exposes `deliveryAutoQuote` when a key,
restaurant coordinates and bands are present. With automatic quotes off, checkout shows the price
list and whoever accepts picks a band.

`POST /api/public/r/{slug}/delivery-quote` `{ address }` is anonymous with the public CSRF token, a
POST so the address stays out of URLs and access logs; it changes nothing and persists no browser
marker. The address is trimmed with whitespace collapsed (`OnlineDelivery.NormalizeAddress`) and must
have 1–200 characters (`VALIDATION_FAILED`); an unknown slug is `ONLINE_LINK_NOT_FOUND`. The service
reads the restaurant, availability and bands in one Repeatable Read snapshot and ends it before any
network call. Geoapify is called only while ordering is `OPEN`, delivery is on, automatic quotes apply
and the daily caps allow; everything else answers `UNKNOWN`. Every business result is 200 (input
errors, an unknown link and the per-IP budget answer as usual):

| `result` | Meaning |
| --- | --- |
| `QUOTED` | `town` (Geoapify's `city`, may be null), `distanceMeters`, the nearest matching band's base `feeCents`, and the signed `quote` |
| `OUT_OF_RANGE` | The road distance is beyond the farthest band, or the address was found only outside the search circle; `town` as found, `distanceMeters` when routed |
| `UNKNOWN` | No automatic quote: not found precisely enough, a malformed answer, an outage, a cap, or no automatic quotes here |

Geoapify is called through its EU endpoint, `api-eu.geoapify.com`, the one its data processing
agreement keeps inside the EU. A quote costs at most two credits:
`/v1/geocode/search` with the address, `filter=circle:lng,lat,r`
around the restaurant (`r` is the farthest band plus 5 km, `SearchMarginMeters`, so farther matches are
priced as out of range), `bias=proximity:lng,lat`, `lang=it` (towns as customers write them, "Firenze"
rather than "Florence": every restaurant is in Italy; `OnlineDelivery.PlaceNamesLanguage`) and `limit=1`;
then, for a precise match, `/v1/routing` with
`waypoints=lat,lng|lat,lng` and `mode=drive`, taking the route's `distance` in metres with Geoapify's
default free-flow traffic to keep the calculated distance stable. Only a `building` or `amenity` match whose
`rank.confidence_street_level` is between 0.9 and 1 inclusive is priced (`OnlineDelivery.QuotableMatches`,
`MinStreetConfidence`): a street without its number can lie kilometres from the house on a long road,
and a typo can match another street. A malformed answer (missing or out-of-range coordinates, a route without
its distance or with a negative one) is not priced either. When the circle holds no precise match, the
same search runs once more without the filter, still biased to the restaurant, instead of the route: a
precise match whose straight-line distance (`OnlineDelivery.StraightMeters`) exceeds the circle is
`OUT_OF_RANGE` with its town and no distance, since the road is never shorter; anything else stays
`UNKNOWN`. An address in another town therefore says so, and a typo that matches far away shows the
town it matched. A failed first search is not repeated. Both rules come from a 27-address spike in Prato and may need
adjusting with real orders. The named `geoapify` HttpClient has a 5-second timeout, no redirects, no
retries and no loggers, because the key travels in the URL; a failure logs one warning with the HTTP
status or exception type and never the address, key, coordinates or a response body.

`DeliveryQuoteLimits` keeps two process-local `FixedWindowLimiter`s of one day, checked just before
calling Geoapify: per restaurant (`Geoapify:DailyQuotesPerRestaurant`, 200) and site-wide
(`Geoapify:DailyQuotes`, 1200). Windows start at the first quote and reset on restart. A local cap
or a request refused by Geoapify falls back to the price list. Geoapify also applies its own credit
and request limits. Per IP, quotes have a separate budget
(`OnlineRateLimits:QuotesPerIpPerTenMinutes`, 10) and leave the submission budget available.

`DeliveryQuotes` signs a quote with Data Protection whose purpose names the restaurant
(`TavoloFlow.Online.DeliveryQuote.v1`, like join codes), over the normalized address, the restaurant's
coordinates, the distance and an expiry 30 minutes after the time from `TimeProvider`. The submission
checks it without calling Geoapify again (see below), so a customer can neither forge a fee nor reuse
another restaurant's or address's quote. A quote becomes stale when the owner changes the starting
coordinates or the current bands no longer cover its distance. With a valid distance, checkout can
show the updated fee when the fee settings change.

## Coupons

A coupon is a code the owner shares (Instagram, flyers, delivery bags) for a percentage off the dishes of
online orders, never QR dine-in. Each is one `online_coupons` row: `code` (3–20 letters or digits, stored
uppercase and unique per restaurant: `uq_online_coupon_code`, `ck_online_coupon_code`), `percent_off`
(whole, 1–50: `ck_online_coupon_percent`, so an online bill with any dish left stays positive and PAID
still works) and an optional inclusive `valid_until`, the last local business date it works. Codes can
be used any number of times; without customer accounts there is no once-per-customer or first-order
rule. `Online/OnlineCoupons.cs` holds the only copy of the rules: `Normalize` (trim and uppercase, then
the format), `IsValid(coupon, businessDate)` with the date from `TimeProvider`, and `DiscountCents`.

Coupons are created and deleted, never edited. Creation trims and uppercases the code, refuses a
`validUntil` before the restaurant's local today (`VALIDATION_FAILED`), an existing code
(`COUPON_CODE_TAKEN`, 409, checked first so a repeated create explains itself) and a 51st coupon
(`COUPON_LIMIT`, 409). Deleting removes only the restaurant's own row and returns the settings even when
nothing was left to delete. Both writes follow the settings rules above: restaurant UPDATE (which also
serializes the code and limit checks), `ONLINE_NOT_OFFERED`, the fresh settings and no pending marker.
`expired` compares `valid_until` with the restaurant's local date, and nothing deletes expired coupons;
the owner deletes them when they want. Turning online ordering off keeps the coupons.

## Payment mode

Online payment is built in steps 12–15 of design §17 (`docs/zh-CN/online-ordering-design.md`). Steps
12 and 13 are done: the mode reaches checkout and customers can hold the amount on their card
([online payment](#online-payment)). Step 14 is done too: it captures the hold on acceptance
([staff decisions](#staff-decisions)), releases the holds of orders that did not go ahead, refunds
what a closed bill no longer charges ([payment settlement](#payment-settlement)) and keeps the Stripe
connection while payments are pending ([pending payments](accounts-platform.md#pending-payments)).
Step 15 added the privacy text and the guides, and its last part, a full test-mode run on the real
domain with a demo restaurant, passed after the release (2026-12-12). No restaurant connects a live key
before the open points of design §17.11 (accounting, privacy review) are answered.
Every restaurant stays `OFFLINE_ONLY` until the platform chooses otherwise. The platform connects the restaurant's own Stripe account
([accounts and platform](accounts-platform.md#stripe-connection)); the platform then chooses how
customers pay for online orders, at the owner's request.

| Rule           | Contract                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modes          | `OFFLINE_ONLY` (default, every existing restaurant), `ONLINE_ONLY` or `EITHER` (`restaurants.payment_mode`, `ck_restaurant_payment_mode`)                                  |
| Prepay switch  | `prepayScheduledPickup` (default true): with `EITHER`, scheduled pickups must be paid online; stored as sent and ignored by the other modes                                |
| Stripe needed  | `ONLINE_ONLY` or `EITHER` without a `stripe_accounts` row returns `STRIPE_NOT_CONNECTED` (409); disconnecting resets the mode to `OFFLINE_ONLY` in the same transaction |
| Write          | A platform write (`PUT /api/platform/restaurants/{id}/payment`): restaurant UPDATE, `RESTAURANT_NOT_FOUND`, `ONLINE_NOT_OFFERED` (409), `VALIDATION_FAILED` for another mode or a missing field, the actor logged, the restaurant summary and the `payment` management pending marker |
| Later requests | A change applies to later submissions only; submitted requests keep the payment method they were submitted with                                                       |

The platform sets it in the restaurant page's Online payment section, below the connection and only
while online ordering is on: the three modes as radio choices, each with one line on what customers
do, and the prepay switch only under `EITHER`. Without a connection the online choices are disabled.
Saving opens the management confirmation, which names the new mode and says it applies to later
orders only. With `ONLINE_ONLY`, delivery on and no automatic quotes (`paymentDeliveryWarning` over the
detail's `delivery { enabled, autoQuote }`: no Geoapify key, or no coordinates or bands), the form
warns that delivery orders could not be placed, because an online payment holds exactly what
acceptance charges and an unpriced delivery can only be paid in person; the owner's delivery card
repeats the warning. Store pages only show the result: the status card's "Customers pay" line, for
OWNER and STAFF, with the prepay rule under `EITHER` and, in test mode, that only test cards work.

## Online payment

A customer paying online holds the amount on their card through the restaurant's own Stripe account;
the restaurant sees the order only once the hold is placed. `Online/OnlinePaymentOptions.Allows` is the
server's only copy of which methods an order may use, and `paymentOptions` in
`features/online-order/state.ts` the browser's:

| Mode           | Offline (pay the restaurant)                                    | Online (card hold)                                  |
| -------------- | --------------------------------------------------------------- | --------------------------------------------------- |
| `OFFLINE_ONLY` | always                                                          | never                                               |
| `ONLINE_ONLY`  | never                                                           | unless a delivery has no quoted fee                 |
| `EITHER`       | unless a scheduled pickup while `prepayScheduledPickup` is on   | unless a delivery has no quoted fee                 |

A hold is exactly what acceptance will charge, so a delivery whose fee the restaurant confirms on
acceptance (no automatic quote, or `UNKNOWN`) can only be paid in person; under `ONLINE_ONLY` it cannot
be ordered at all.

**Checkout.** The bootstrap returns `payment: { mode, prepayScheduledPickup, testMode }`. The payment
comes after the contact fields, because it depends on the fulfillment, the address's fee and the
pickup time. Two methods are a choice nothing preselects: a missing choice is a field problem the
button reveals and focuses. One method is a line saying which, and why when the restaurant allows
both (a prepaid reservation, or an unpriced delivery). Before a delivery fee is asked for, a delivery
still counts as payable online, since the button asks for the fee first. No method left is the
`onlinePaymentNeedsFee` reason above the button: complete the address and calculate again (`UNKNOWN`) or
delivery cannot be ordered (the restaurant confirms fees), both with "Switch to pickup" and the phone.
Online says right above the button, which reads "Pay X €", that the amount is held now and charged
only if the restaurant accepts. The rest of the hold's terms sit under the payment choice while online
is the method: if the restaurant does not accept (a rejection, or no answer within ten minutes), the hold
is released; once accepted, an order not collected (for a delivery, refused or with nobody to receive
it) is not refunded. Test mode adds "Test mode: no real charge".

**Submission.** The body adds `paymentMethod` (`OFFLINE` or `ONLINE`; left out means `OFFLINE`, so pages
loaded before online payment still order where offline is allowed) and `language` (`zh`, `it` or `en`,
required for `ONLINE`, the language of the payment page). After the delivery fee checks the server
refuses a method the rules exclude with `PAYMENT_METHOD_NOT_ALLOWED` (409); like the other gates it
comes after the duplicate check, so the browser frees the intent and rereads the menu. An online
request stores `payment_method`, `payment_amount_cents` (the dishes after the coupon plus the quoted
fee) and `payment_language`, sets `expires_at` to submission + 35 minutes (Stripe's payment pages last
at least 30) and enqueues no push. After the commit, and after a repeat's rollback, `OnlinePayments`
opens the payment page outside any transaction; the answer adds:

| Field           | Value                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `paymentStatus` | `AWAITING` (outcome unknown), `AUTHORIZED` (hold recorded) or `LAPSED` (expired unpaid), omitted offline |
| `paymentVerifying` | Present and true only while a stored checkout has passed its payment deadline without a confirmed outcome |
| `paymentUrl`    | Stripe's payment page, only in a POST's answer while the customer can still pay |
| `expiresAt`     | payment deadline while awaiting the hold, then the staff decision deadline described below |

Recovery by client request ID returns the same fields without `paymentUrl`. A page that cannot be
created (Stripe unreachable, the key refused, the connection gone) is `ONLINE_PAYMENT_UNAVAILABLE` (503)
with the request kept; the browser treats it as an unknown result.

**Payment page.** Retries use the same parameters because Stripe rejects an idempotency key
reused with different parameters. The restaurant link stays fixed while payment is pending.
The request uses key `checkout:{requestId}`, `client_reference_id` the request ID (so
a webhook finds the request even when the page's ID was never stored), `mode=payment` with one inline
line "Ordine #12" in the row's language and its amount, `payment_intent_data[capture_method]=manual`,
`allowed_payment_method_types[]=card`, `wallet_options[link][display]=never` (no Link), `locale` the
row's language, `expires_at` the row's, success `{Stripe:PublicOrigin}/o/{token}` and cancel
`{Stripe:PublicOrigin}/r/{slug}`. The page's ID is stored by a conditional update; its URL never is.
After creating or retrieving a page, the server checks the stored page ID, request state and
current payment deadline again before returning the URL. A page saved after the deadline
remains available to settlement only.
The update runs under the restaurant's SHARE lock and only while the key that created the page is
still the restaurant's connection (`StripeAccess.IsCurrentAsync`): a stored page is a
[pending payment](accounts-platform.md#pending-payments), so the platform's key replacement,
disconnection and deletion (restaurant UPDATE) either find it or come first. A page made with a key
the platform has meanwhile replaced or removed is neither stored nor offered: the answer is
`ONLINE_PAYMENT_UNAVAILABLE`, and paying again creates the page with the current key.
Known limit: a page first created more than five minutes after submission falls under Stripe's
30-minute minimum and is refused, so the customer changes the order and submits again.

**The hold.** `OnlinePayments.RecordAsync` is the only write, shared by the webhook and the payment
check. It reads the page back with `payment_intent.latest_charge` expanded and requires this request's
`client_reference_id` and stored page ID, `status = complete`, a payment intent in `requires_capture`,
the page total, intent amount and capturable amount all equal to `payment_amount_cents`, and the
restaurant's currency. It locks the restaurant SHARE and then the request UPDATE, rechecks a request neither
decided nor authorized, and writes `authorized_at` (the charge's creation time, kept within
`[submitted_at, now]`), `payment_intent_id`, the page ID and `expires_at` = authorization + 10 minutes
(a scheduled pickup: `OnlinePickup.DecideBy` from the authorization, so a booking paid at night waits
for the opening + 10 minutes). Staff must accept before the shortest preparation would start
(currently ten minutes before pickup). If authorization comes at or after that cutoff, the request
expires immediately. Settlement releases the hold without the request entering the pending list
or sending a notification. The payment page keeps its 35-minute window.
A pause, closing time or the 20-request cap does not invalidate an existing submission. If the
platform turned online ordering off after the payment window expired, the hold keeps that expired
deadline. Settlement then releases the hold or refunds a capture. Only a hold still waiting for staff
enqueues a push with `paid: true`. A page that fails the checks writes nothing and logs the failed check.
A refused key (401, 403) sets `stripe_accounts.failed_at` and the next successful call clears it.
Both updates apply only while the connection used for the call is still current.

**Payment check.** `POST /api/public/online-orders/{token}/payment-check` (public CSRF, no body, 30 per
IP per ten minutes, `OnlineRateLimits:PaymentChecksPerIpPerTenMinutes`) returns `{ paymentUrl }`: the
payment page while the request still awaits payment (created if missing), otherwise null; a completed
page records the hold on the way. While payment is possible the status page calls it once on
arrival (the return from Stripe usually beats the webhook) and again for "Pay X €". The check
records only what Stripe confirms, so repeating it is harmless and needs no browser marker.

**At the payment deadline.** A stored checkout can have a valid hold that Stripe has yet to report.
While there is no authorization and `payment_settled_at` is null, customer receipts keep `AWAITING`
and the status page keeps `AWAITING_PAYMENT`, both with `paymentVerifying: true`. The cart keeps its
original intent. The menu, checkout and status page warn against ordering again and poll with GET
only. They offer neither another payment nor an edit or resubmission. A webhook or settlement can
still confirm the hold. Once settlement rules it out the result becomes `LAPSED` / `EXPIRED`.
An expired request without a stored page can lapse immediately because no link was offered.

**Webhook.** `POST /api/webhooks/stripe/{restaurantId}` is called by Stripe, not a browser: anonymous,
`[ExternalCallback]` so the global CSRF filter skips it, outside the customer rate limits, at most
64 KiB. The raw body is checked against `Stripe-Signature` (`t` and every `v1`, HMAC-SHA256 over
`{t}.{body}` with the restaurant's decrypted signing secret, compared in constant time, timestamps
within five minutes of `TimeProvider`).

| Case                                                                          | Answer                                 |
| ----------------------------------------------------------------------------- | -------------------------------------- |
| No connection, no secret, a missing, malformed, wrong or stale signature      | 400 `STRIPE_SIGNATURE_INVALID`         |
| `checkout.session.completed` for one of its requests                          | 204 after the hold write (or nothing)  |
| Another event type, another page, a hold already recorded, an unreadable body | 204                                    |
| Stripe unavailable while reading the page back                                | 503 (Stripe retries for three days)    |

`Stripe:DevelopmentWebhookSecret` (a `whsec_` value, accepted only in Development; startup fails
otherwise) signs connections that have no stored secret: locally no webhook is created, and
`stripe listen` forwards events with its own secret.

**Back on the menu.** Cancelling on Stripe returns to `/r/{slug}`. The tab kept the cart and its
intent, so the GET recovery finds the request `AWAITING`: the phone cart bar reads "Awaiting payment"
with the amount, and the cart (also the top of the phone menu) offers "Continue paying X €" (the payment check, then the page) and "Change order", which frees the
intent and keeps the dishes; the unpaid request lapses on its own, and a payment still made on its
page counts. A failed payment check shows its error beside the button that started it, including
on the menu with the cart closed. Recovering `AUTHORIZED` clears the cart. Customers already on the menu stay there.
If checkout is still open, its history entry is replaced by the order status page.
`LAPSED` frees the intent and says
the order never reached the restaurant. Both ways of freeing the intent refill checkout from it
(`checkoutFormFromIntent`): fulfillment, payment method, name, phone, address and notes, coupon, pickup
time and delivery quote. The intent keeps the quote's town and distance for this (the request body,
`submissionBody`, leaves them out, since the server refuses unknown fields), so checkout shows the
quote again and reprices the fee for changed dishes from the saved distance and the current bands,
without asking Geoapify again; a changed address needs a new lookup, a quote past its 30 minutes is
refused with `DELIVERY_QUOTE_INVALID` as usual, and a pickup time no longer offered asks for another.

`ordering-context` also returns `awaitingPayment` for this browser's latest payable or verifying
submission within the status link lifetime. Every successful submission, offline too, clears both
linkage keys of the same browser's older payable or verifying requests in its own transaction.
This keeps a superseded request from resurfacing after "Change order", closing the tab or ordering
from another tab. Clearing the keys is what makes this durable: a query for "no newer
request from this browser" would fail once acceptance clears the newer request's keys. The old
payment page stays open until it lapses; a hold the customer still places on it is recorded as usual
and staff see the request, but it takes no browser or IP slot. A verifying payment pauses checkout
in the browser and offers only the status link, even if the customer previously left its payment page.
For a payable request the menu offers to continue paying or view it unless it is the cart's own,
one given up on in this tab or an order of this browser is waiting for staff
(`otherUnpaidOrder`): paying it would put a second
order before staff, and the device's remembered order link would point to the unpaid one. The menu's
"order in progress" link skips orders awaiting payment.

Still accepted: reloading after "Change order" without ordering again offers that unpaid order again
(the customer holds no other); paying an old payment page still open in another tab counts, and staff
can reject one of the two paid orders; a tab still showing its own frozen unpaid cart after the
customer ordered from another tab still offers to continue paying it, since that tab reads its own
request by ID.

**Logs.** Keys, signing secrets, signatures, webhook bodies, payment URLs, amounts and customer data
are never logged; failures log the restaurant, the operation and Stripe's status or error code.

### Payment settlement

`StripeSettlement` (`Payments/StripeSettlement.cs`, design §17.7) gives customers their money back.
`StripeSettlementWorker`, a hosted service, runs one round at startup and then every minute, or
sooner when `SettlementSignal` wakes it: after a prepaid request is rejected, after a captured
acceptance whose transaction failed, and after a closure with a refund due. A single loop never
overlaps itself; repeated wakes merge into one.

A round finds the restaurants with work through two partial indexes and takes at most 50 rows of
each kind per restaurant, reading and decrypting the connection once. When more rows remain, the
next round resumes after the last timestamp and ID processed for that restaurant and kind. At the end
of the list or on restart, it starts again with the oldest outstanding rows. This lets later payments
proceed even when an entire batch keeps failing. A key Stripe refuses sets
`failed_at` (as every call does) and skips that restaurant's other rows until the next round, so one
restaurant never holds up the others; rows that need Stripe wait while the restaurant has no
connection. Stripe is always called outside transactions; every write is conditional.

**Requests that ended without acceptance** (online, rejected or past `expires_at`,
`payment_settled_at` NULL). The settlement first locks the request row (UPDATE) in a short transaction
and rechecks it with the time from `TimeProvider`, so an acceptance holding the row finishes first
and an accepted request is left alone. Then:

| State                                   | Settlement                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| no payment page (it could not be created) | settled, no call                                                                                          |
| page `expired`                          | settled                                                                                                       |
| page `open`                             | next round (Stripe lapses it at `expires_at` or a little later)                                             |
| page `complete`, hold never recorded    | `RecordAsync` records the hold. It waits for staff only if online ordering is enabled and its decision deadline is still ahead |
| hold `requires_capture`                 | cancelled (`POST /v1/payment_intents/{id}/cancel`, key `cancel:{requestId}`), settled once Stripe answers `canceled` |
| hold `succeeded` (captured, no order)   | `captured_at` written, the whole payment refunded (`refund:{requestId}:{amount}`), settled                   |
| hold `canceled`                         | settled                                                                                                       |

The final settlement update checks that the request still qualifies and that the page ID,
payment intent ID and authorization time match the values inspected in this round. A concurrent
change leaves the new state for the next round.

**Closed sessions with a refund due** (`refund_due_cents > 0`, `refunded_at` NULL,
`ix_dining_sessions_refund_due`). The settlement reads the payment intent with its charge, requires
`succeeded`, and refunds only `refund_due_cents` less the charge's `amount_refunded`
(`POST /v1/refunds`, key `refund:{sessionId}:{amount}`); then it sets `refunded_at`. A lost answer
therefore never refunds twice, and what the owner already refunded by hand in Stripe's dashboard
counts. If the expanded charge or its refund total is unavailable, settlement waits for a new
read before issuing any refund. An unknown checkout status also leaves the payment unsettled.
Stripe must return the requested Checkout session ID on reads and the requested payment intent
ID on reads, captures and hold releases before the application can confirm the result.

Any other state or failure leaves the row for the next round and logs one warning with the
operation, the restaurant and the outcome. A refund must match the intent and amount and have
status `succeeded` or `pending`. Other responses, including `requires_action`, leave the row
unsettled (the idempotency key can return the same answer for 24 hours). A refund that fails after
Stripe accepted it shows only in Stripe's dashboard. `RecordAsync` and `OpenAsync` ignore settled
requests, so a late webhook can never put one back before staff. Until a row is settled the platform
cannot disconnect Stripe or delete the restaurant, and only a key of the same Stripe account can
replace the connection ([pending payments](accounts-platform.md#pending-payments)).

## Pause

`restaurants.online_paused_until` holds the end of a pause, and the pause lapses once that time
passes; nothing clears it on a schedule. `SLOT` pauses until the current slot ends and returns
`ONLINE_CLOSED` (409) outside the hours. `TODAY` pauses until the next local midnight and works at any
time, for an unexpected day off; several days off are an hours change. Resuming clears the column.

## Availability

`OnlineAvailability.Evaluate` is the only rule for whether customers can order online now. The
settings page, the online menu and submissions all call it (through `OnlineAvailability.ReadAsync`,
which loads the hours and counts waiting requests in the caller's transaction). In order:

| Status         | When                                                  |
| -------------- | ----------------------------------------------------- |
| `SUSPENDED`    | The restaurant's service is not ACTIVE                |
| `NOT_OFFERED`  | Online ordering is off or the public phone is missing |
| `PAUSED`       | `online_paused_until` is in the future                |
| `SCHEDULED_ONLY` | No slot contains the current local time, but scheduled pickup is on, the next opening is at most six days away and the calendar offers a time (`BUSY` instead at 20 waiting requests) |
| `CLOSED_HOURS` | No slot contains the current local time               |
| `BUSY`         | 20 requests are waiting for acceptance                |
| `OPEN`         | Otherwise                                             |

`BUSY` comes last, so closed hours or a pause explain themselves first. `IsOpen` means `OPEN` only, so
delivery quotes stay off outside the hours; `AcceptsOrders` is `OPEN` or `SCHEDULED_ONLY`, which the
pickup calendar and the submission use. Only waiting requests count
(`OnlineRequestState.Waiting`); expired ones never fill the cap.

## Data model

A submission is one `online_requests` row, with optional legacy-compatible browser/IP source digests. Acceptance, rejection and expiry are derived, never stored
as a status:

| Phase              | Rule                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `ACCEPTED`         | `accepted_at` is set (with `estimated_at` and `session_id`)                               |
| `REJECTED`         | `rejected_at` is set (`reject_reason` optional)                                           |
| `AWAITING_PAYMENT` | neither, online and not yet authorized, and now is before `expires_at` (submission + 35 min) |
| `WAITING`          | neither, offline or authorized, and now is before `expires_at` (submission or hold + 10 min for immediate orders, `OnlinePickup.DecideBy` for reservations) |
| `EXPIRED`          | neither, and now is at or after `expires_at`                                              |

`Online/OnlineRequestState` holds the only copy of this rule: `Undecided`, `Waiting` and
`AwaitingPayment` for queries (time ranges of the partial index `ix_online_requests_waiting`, never a
history scan), `Unsettled` for the payment settlement (online payments that ended unaccepted and are
not settled, through `ix_online_requests_unsettled`), `NotAccepted` for the staff list of requests
that ended unaccepted in the last 24 hours (through `ix_online_requests_unaccepted`) and `Phase` in
memory. Staff, the cap and the per-browser and per-IP slots use
`Waiting`, so a request awaiting payment reaches none of them. Now always comes from `TimeProvider` as a parameter, never SQL `now()`, so expired requests can
neither fill the waiting cap nor block switching online ordering off. The platform services switch
already uses it: turning online ordering off is refused while a request is undecided (waiting or
awaiting payment) or an online session is ACTIVE; turning dine-in off looks only at ACTIVE dine-in sessions.
The customer-only verification indication leaves these internal phases, the settlement scan and
the status link's 24-hour limit unchanged. `PendingCheckout` uses `ix_online_requests_unsettled`
to include unresolved checkouts when reading or removing the browser link.

`online_requests` keeps the daily number (`business_date`, `number`, unique per restaurant and day,
shared by pickup and delivery), a random status token, the fulfillment (`PICKUP`/`DELIVERY`), the
customer's contact (nullable so it can be cleared after 30 days; address and notes are delivery only),
the default language and item total at submission, and `lines`: a jsonb array of `OrderLineSnapshot`,
the same snapshot fields as an order item with options nested as in `options_snapshot`.
`OrderLineSnapshot.ToOrderItem` is the only conversion to an order item, and QR orders already build
their items through it; `OrderLineSnapshotTests` fails when an order item gains a snapshot field the
line does not carry. `lines.menuItemId` is not a foreign key, so dish deletion never touches requests.
Check constraints allow at most one decision, only before `expires_at`, with the three acceptance
columns set together and `OUT_OF_RANGE` and `BELOW_MIN_ORDER` only for delivery
(`ck_online_request_reject_reason`). `coupon_code` and `coupon_percent_off` copy
the coupon a submission used, set together or both NULL (`ck_online_request_coupon`); they are not a
foreign key, so deleting or expiring the coupon never changes requests or bills.
`payment_method` (`OFFLINE` default, so every earlier request) with `payment_amount_cents`,
`payment_language`, `checkout_session_id`, `payment_intent_id` and `authorized_at` hold an online payment;
`ck_online_request_payment` keeps them all NULL offline, requires the amount (positive, within
JavaScript's safe range), a language and, for delivery, a quoted fee online, sets `authorized_at` and
`payment_intent_id` together and only with a page ID, and lets only authorized online requests be
accepted or rejected. `captured_at` records when acceptance captured the hold: NULL offline, only
after `authorized_at`, and required on every accepted online request; the settlement also writes it
for a capture whose order was never created. `payment_settled_at` marks an online request that ended
unaccepted and whose money the settlement has dealt with (hold released, page lapsed or capture
refunded): only on unaccepted online requests that are rejected or expired at that time. The partial
index `ix_online_requests_unsettled` (`restaurant_id, expires_at` where online, unaccepted and
unsettled) lists the candidates.

`online_counters` holds each restaurant-day's last number. Accepted online orders become
`dining_sessions` rows with `channel` `PICKUP` or `DELIVERY` (dine-in visits are `DINE_IN`): no table,
table label or join code, `delivery_fee_cents` required for delivery only, and `NO_SHOW` as their own
closure reason while `EMPTY` stays dine-in only. `online_paid_cents` is the amount captured on
acceptance, the request's `payment_amount_cents`; `ck_session_online_payment` allows it only on online
channels, between 1 and JavaScript's safe range, with `refund_due_cents` (set at closure, 0 to the
payment) and `refunded_at` (only for a positive refund, never before closure); see the billing
reference. Every new table cascades from the restaurant; the
request's session link is a composite `(session_id, restaurant_id)` key.

## Customer APIs

All are anonymous under `/api/public` (Guest scheme, no login needed). The submission is a write, so
it carries a CSRF token from `GET /api/public/csrf`; the browser must send the antiforgery cookie
(`credentials: same-origin`).
The customer APIs explicitly select Guest authentication while allowing anonymous access, so Store
and Platform sign-ins can coexist in the same browser without affecting online ordering. If a Guest
cookie is present, both CSRF issuance and submission use that identity; no Guest login is required.
CSRF issuance also initializes the independent browser marker described below.

| Method and path                                                    | Result                                        |
| ------------------------------------------------------------------ | --------------------------------------------- |
| `GET /api/public/r/{slug}/bootstrap`                               | Restaurant, status, `nextOpensAt`, menu, `turnstile`, `pickupCalendar`, `pickupTimes`, `payment` |
| `GET /api/public/r/{slug}/ordering-context` | `{ pending, awaitingPayment }`: this browser’s waiting submission and its latest submission while it awaits payment, each or null |
| `GET /api/public/r/{slug}/coupons/{code}`                          | `{ code, percentOff }`, or 404 `COUPON_INVALID` |
| `POST /api/public/r/{slug}/delivery-quote`                         | `{ result, town, distanceMeters, feeCents, quote }` (see [automatic delivery quotes](#automatic-delivery-quotes)) |
| `POST /api/public/r/{slug}/requests`                               | 201 first time, 200 repeat: submission result |
| `GET /api/public/r/{slug}/requests/by-client-id/{clientRequestId}` | Submission result, or 404 "not found yet"     |
| `GET /api/public/online-orders/{token}`                            | Status page                                   |
| `POST /api/public/online-orders/{token}/payment-check`             | `{ paymentUrl }` (see [online payment](#online-payment)) |

### Submission and query abuse protection

`OnlineRateLimitMiddleware` applies endpoint metadata after routing and before authentication, CSRF
and model binding. Every submission attempt counts, including invalid JSON, invalid CSRF and repeats.
Each endpoint family has its own per-IP budget across restaurants; a rejection is `RATE_LIMITED` (429)
with `Retry-After`, the ordinary error envelope and `Cache-Control: no-store`.

| `OnlineRateLimits` setting | Default |
| --- | --- |
| `SubmissionsPerIpPerMinute` | 3 |
| `SubmissionsPerIpPerTenMinutes` | 10 |
| `MaxWaitingPerIp` | 5, per restaurant |
| `MenusPerIpPerMinute` | 120 |
| `StatusChecksPerIpPerMinute` | 240 |
| `RecoveriesPerIpPerMinute` | 60 |
| `ContextChecksPerIpPerMinute` | 120 |
| `CouponChecksPerIpPerTenMinutes` | 30 |
| `QuotesPerIpPerTenMinutes` | 10 |
| `PaymentChecksPerIpPerTenMinutes` | 30 |

Configure these through normal .NET configuration, for example
`OnlineRateLimits__MaxWaitingPerIp=5` on the API process. With production Compose, pass an override
through the API service’s `environment` section; adding it only to the host `.env` does not forward it. Frequency counters remain process-local and reset on restart;
waiting slots are checked in PostgreSQL and apply across API instances. Neither controls notification
behavior. Optional deployment-wide Turnstile verification is described below.

`OnlineBrowser` uses Data Protection to sign a random 32-byte marker in the host-only
`TavoloFlow.OnlineBrowser` cookie: HttpOnly, SameSite=Strict, path `/api/public`, Secure outside
Development (and on local HTTPS), fixed 30-day expiry without sliding renewal. It is independent of
Store, Platform and Guest authentication. `GET /api/public/csrf` and
`GET /api/public/r/{slug}/ordering-context` create or replace a missing, invalid or expired marker.
Submission requires a valid marker (`ONLINE_BROWSER_REQUIRED`, 400, otherwise), rather than minting
one during the POST. Clearing cookies can replace a marker; IP protections still apply.

The anonymous `GET /api/public/r/{slug}/ordering-context` uses same-origin credentials and reads
`pending` and `awaitingPayment` for this browser and restaurant from one database snapshot. A hold
confirmed during the read cannot put the same request in both fields. No phone lookup or other
customers' orders are exposed. Ordinary public menu, recovery and status reads still
omit cookies. A restaurant's legacy requests without source metadata retain their original recovery
links and count toward the restaurant's 20-request cap, but have no inferred browser/IP owner.

Every new request records restaurant-scoped SHA-256 digests `browser_key` and `ip_key`, both present
or both NULL (`ck_online_request_source`). The IP comes from `RemoteIpAddress` after trusted-proxy
processing, with IPv4-mapped IPv6 normalized; unavailable IPs share the `unknown` bucket. These are
linkage keys, not anonymization guarantees. They are never returned or logged. Acceptance and
rejection clear them in their own conditional update, because a decided request no longer occupies a
waiting slot. A payable or verifying request loses them when the same browser submits again
successfully (see [Back on the menu](#online-payment)). Other expired requests keep them until the
contact cleanup of the next successful submission clears data older than 30 days. The existing waiting index bounds source checks; there are
no extra queue counters or cleanup jobs.

After the existing request-ID duplicate check, inside the same restaurant submission transaction:

- An existing waiting request for this browser rejects a new ID with `ONLINE_BROWSER_PENDING` (409)
  and `existingSubmission: { statusToken, number, expiresAt, requestedPickupAt? }`.
- Five waiting requests from this IP reject a new ID with `ONLINE_IP_WAITING_LIMIT` (409), without
  disclosing any of those orders.
- Accepted, rejected and expired requests release their slots through `OnlineRequestState.Waiting`.
  Failed submissions roll back their daily number. An original request ID still returns its stored
  result before source limits; repeated POSTs remain subject to the outer frequency budget.

These two source-cap codes prove the current ID was not stored and may free an unknown intent.
`RATE_LIMITED` and `ONLINE_BROWSER_REQUIRED` occur before that proof and must retain an unknown intent.
GET recovery has its own budget and does not depend on the browser marker.

### Turnstile verification

Turnstile is deployment-wide, not a restaurant setting. `Turnstile:Enabled` defaults to true in
Production and false elsewhere; explicit false keeps the local source/rate protections without
loading any verification script or calling Cloudflare. When enabled, `SiteKey`, `SecretKey` and
`Hostname` are required. Known official dummy key pairs are allowed only in Development; they omit
action/cdata and return `example.com`, so only that recognized mode skips those response checks.
Missing values, placeholders, unpaired test keys and production dummy keys fail startup.

The menu bootstrap includes `turnstile: { siteKey } | null`. It never exposes the secret key.
`POST .../requests` accepts the optional transport-only `turnstileToken` (at most 2048 characters when
verification is enabled); it is not part of `OnlineIntent`, the saved cart or any order snapshot.
The cart uses version 4. The service first validates business input, resolves the restaurant and
looks for a committed original request. A found original returns without a provider call. Otherwise
`OnlineVerification` calls the fixed HTTPS Siteverify endpoint outside every database transaction,
with a five-second timeout, no redirects and no automatic retry. Only the secret and proof are sent;
no customer contact, menu contents or recovery credentials are sent or logged.

For real keys, success requires the configured hostname, `action=online_order`, and `cdata` equal to
lowercase SHA-256 of UTF-8 `restaurantIdN:clientRequestIdN` (GUIDs without hyphens, lowercase). The
frontend uses `@noble/hashes` SHA-256, including on plain-HTTP development phones; the server uses
.NET SHA-256. Binding prevents one proof from creating orders with different IDs or restaurants,
including during Cloudflare's token-redemption convergence window. The existing transaction then
rechecks the original ID under the restaurant submission lock before source/menu checks and insert.
There is no new database state or migration.

Invalid, missing, expired or mismatched proofs return `ONLINE_VERIFICATION_FAILED` (400). Timeout,
provider/network failure, invalid response or a provider-side secret error returns
`ONLINE_VERIFICATION_UNAVAILABLE` (503). Neither code proves absence of another in-flight original:
a first understood 400 frees its intent, while an unknown-result retry retains it; a 503 retains the
intent like other server failures. These codes must not enter the after-duplicate-check rejection list.
No failed verification allocates a number, waiting slot or notification.

Each failure inside the provider exchange logs one warning with the error code and a safe detail: the
provider's HTTP status, Cloudflare's `error-codes`, `empty response`, or the failed check
(`hostname mismatch`, `action mismatch`, `cdata mismatch`), so a wrong secret or hostname is
distinguishable from an outage. Network failures log the exception type. Keys, proofs, request IDs and
response bodies are never logged.

The widget is loaded only in checkout or an unknown-intent cart. A request ID is prepared before
verification, but the complete intent is still saved only immediately before POST. The Managed
widget uses flexible width, light theme and the customer's interface language. A proof expires or
is cleared after a submission attempt; key, language, request or component changes invalidate old
callbacks. Failed loading/rendering offers retry and the restaurant's phone. It never automatically
posts an order. GET recovery is independent; manual retry first GETs the original, and only a 404
allows the same saved intent to be retried with a fresh proof. Browsing and status/privacy pages do
not load the script. The privacy page's security verification section explains the optional direct
Cloudflare connection: Cloudflare processes the IP address and technical browser/device information,
possibly outside the EU/EEA, under its Turnstile privacy policy.

Production Compose passes `TURNSTILE_ENABLED` (default true), `TURNSTILE_SITE_KEY` and
`TURNSTILE_SECRET_KEY`; the expected hostname comes from `DOMAIN`, not the request's Host header.
Create one Managed widget for that host, without pre-clearance; no DNS/CDN migration is needed.
`validate-turnstile.py` checks configuration offline before the installer loads an image or stops an
installed API. It cannot verify a key's authenticity or the dashboard's hostname settings: perform a
real-browser check with real keys before accepting customers. Infrastructure smoke tests explicitly
disable verification and separately test failed preflight without stopping the existing API.

Tests: `OnlineVerificationTests` and `FakeTurnstileService` cover proof binding/replay, provider
errors, configuration, recovery, concurrency without provider-held database locks and notifications;
`tests/verification.test.ts` covers the cross-runtime binding vector and stale proof contexts.
See [Cloudflare validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
and [testing](https://developers.cloudflare.com/turnstile/troubleshooting/testing/).

### Menu and submission contracts

The bootstrap reads restaurant, hours, waiting count and `MenuReader` in one Repeatable Read
transaction. It returns `restaurant { id, name, currencyCode, defaultLanguage, theme, holiday,
publicPhone, deliveryEnabled, deliveryNoteZh, deliveryNoteIt, deliveryNoteEn, deliveryTiers,
deliveryAutoQuote }` (`holiday` as in [holiday decorations](menu-tables.md#holiday-decorations); the
bands nearest first, each `{ maxMeters, feeCents, minOrderCents, freeDeliveryMinCents }`, never
the coordinates), `status`, `nextOpensAt`,
`confirmBy` (with `SCHEDULED_ONLY` only), `turnstile`, `pickupCalendar`, `pickupTimes` and the same
`menu` as the QR bootstrap. The menu is shown in every status.
An invalid or unknown slug is `ONLINE_LINK_NOT_FOUND` (404).

The coupon check trims and uppercases the typed code and answers `{ code, percentOff }` when the
restaurant has it and its `valid_until` has not passed in the restaurant's local date; otherwise
(unknown, expired, another restaurant's, or not a code at all) `COUPON_INVALID` (404). It is limited to
30 checks per IP address per ten minutes (`OnlineRateLimits:CouponChecksPerIpPerTenMinutes`,
`RATE_LIMITED`), so codes cannot be guessed by trying them all.

The submission body is `{ clientRequestId, fulfillment, customerName, customerPhone, deliveryAddress?,
deliveryNotes?, items, coupon?, deliveryQuote?, turnstileToken?, requestedPickupAt?, paymentMethod?,
language? }` (the last two in [online payment](#online-payment)).
The body limit is 128 KiB. Unknown fields are rejected. `items` uses the QR order line format and the shared
`OrderLines` checks (1–30 lines, 1–20 portions each, 100 in all, 200-character remarks, `optionIds`
required). The name is trimmed to 1–30 characters and the phone follows `InputRules.NormalizePhone`.
Pickup can carry a requested pickup instant. Delivery takes a trimmed address of 1–200 characters and
optional notes (doorbell, floor) of up to 100. `coupon` is null or `{ code, percentOff }`: the code the coupon
check confirmed and the percentage the customer saw, both required (a malformed one is
`VALIDATION_FAILED`). `deliveryQuote` is null or `{ quote, feeCents }`, delivery only: the signed quote
for this address and the final fee the customer saw, including any waiver. The server then:

1. Validates the format (`VALIDATION_FAILED`) before any write.
2. Finds the restaurant by slug and checks a committed original, then verifies a new request outside
   all locks when Turnstile is enabled. Begins the transaction and locks the restaurant SHARE,
   rechecking the slug.
3. Acquires the restaurant's transaction advisory submission lock, keyed by `hashtextextended` of
   `tavoloflow:online-submission:` plus the restaurant ID. Only then reads time and the local business
   date and takes the next number with `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on
   `online_counters`. The submission lock serializes one restaurant across midnight too, making both
   duplicate detection and the 20-request cap safe; other restaurants proceed independently.
4. Returns the stored result of an existing `(restaurant, clientRequestId)` and rolls back, so a repeat
   skips every later gate and uses no number.
5. Requires `OPEN`, or `SCHEDULED_ONLY` for a scheduled pickup: `SERVICE_SUSPENDED`,
   `ONLINE_NOT_OFFERED`, `ONLINE_PAUSED`, `ONLINE_CLOSED` (with `nextOpensAt` when the week has a slot;
   also an immediate order or a delivery under `SCHEDULED_ONLY`) or `ONLINE_BUSY` (all 409). A requested pickup time must
   still be offered, otherwise `ONLINE_PICKUP_SLOT_CHANGED` (409). A delivery request also needs
   the restaurant's delivery switch, otherwise `DELIVERY_NOT_OFFERED` (409); pickup never depends on it.
   A delivery quote must unprotect for this restaurant, be for the same normalized address and the
   restaurant's current coordinates, not have expired at the time read in step 3, and still be covered
   by a current band, otherwise `DELIVERY_QUOTE_INVALID` (409). Settings writes take restaurant UPDATE,
   so the coordinates and bands stay stable under the SHARE lock.
   A coupon must exist, still be valid on the business date read in step 3 and have the sent
   percentage, otherwise `COUPON_INVALID` (409): a coupon deleted and created again with another
   percentage is refused, never applied silently. Coupon writes take restaurant UPDATE, so the SHARE
   lock from step 2 sees each coupon whole or not at all.
6. Checks dishes, options, availability and prices like QR orders (`MENU_CHANGED` with `changes`) and
   builds the line snapshots. A delivery request whose dishes, priced by the server and less the
   coupon, are below its minimum is `DELIVERY_MIN_ORDER` (409); pickup has no minimum. The minimum
   (`OnlineDelivery.MinOrderCents`) is the quoted band's; without a quote the band is known only on
   acceptance, so the request is held to the lowest minimum of all bands, and to none when any band
   has none or there are no bands. Staff then see whether it reaches the picked band's own minimum.
   For a verified distance, the server computes the applicable fee from the same discounted subtotal
   and the current band. A different fee from the one submitted returns `DELIVERY_FEE_CHANGED` (409)
   after the duplicate check. The undiscounted dishes plus the final fee must fit in a JavaScript
   safe integer. An excess returns `DELIVERY_TOTAL_TOO_LARGE` (409) and the transaction rolls back.
7. Inserts the request with a random 32-byte Base64URL status token. Offline requests expire ten minutes
   after submission or at `OnlinePickup.DecideBy` for a reservation. Online payments begin with the
   35-minute payment window. The row stores the coupon's code and percentage and a quote's fee and
   distance (`delivery_fee_cents`, `delivery_distance_meters`). The constraint
   `ck_online_request_delivery_quote` permits this pair only on deliveries and requires both or neither. The API
   returns `{ statusToken, number, expiresAt, requestedPickupAt? }`, omitting the time for immediate
   orders. Acceptance uses the stored coupon and quoted fee.
8. In the same transaction, clears the name, phone, address, notes and source digests of the restaurant's requests
   submitted more than 30 days before this one (`OnlineRequestService.ContactRetention`), reading only
   uncleared rows through `ix_online_requests_contact`. The lines stay. There is no background job: a
   restaurant's old contact data is cleared by its next submission.

A rejected submission rolls back and uses no number. Submissions use both the minute and ten-minute
per-IP budgets above (`RATE_LIMITED` with `Retry-After`).
Repeats and rejected submissions roll back, cleanup included.

Recovery takes the random `clientRequestId` as its credential: only the submitting device knows it. It
returns the same receipt as submission. `ONLINE_REQUEST_NOT_FOUND` (404) only means the
request has not been found yet, and a slug that no longer exists is `ONLINE_LINK_NOT_FOUND`.

The status page reads one Repeatable Read snapshot by token (`ONLINE_ORDER_NOT_FOUND`, 404, for an
unknown token). It returns `restaurant { id, name, slug, currencyCode, defaultLanguage, theme, publicPhone,
dineInEnabled }`, `number`, `customerName`, `fulfillment`, `submittedAt`, `expiresAt`, `phase` (`AWAITING_PAYMENT`,
`WAITING`, `EXPIRED`, `REJECTED` or `ACCEPTED`), the optional `paymentVerifying` flag,
`rejectReason`, `estimatedAt`, `sessionStatus` and
`closeReason` once accepted, `items`, `coupon` (`{ code, percentOff, discountCents }` or null),
`deliveryFeeCents` (a quoted fee before acceptance, the session's after), `totalAmountCents`,
`requestedPickupAt`, `awaitingPreparation`, `pickupTimeReached`, the nullable
`reservationCancelReason` and `payment` (null offline). An online payment includes `amountCents`,
`authorized`, `captured`, `testMode`, `released`, `refundCents` and `refunded`. Before acceptance
the items are the submitted snapshot (`status` null) and the total is the submitted item
total less the coupon's discount (`OnlineCoupons.DiscountCents`, rounded down) plus any quoted fee; after acceptance they are the order items with their status and the
total is the session's bill amount (`SessionSummaries`, with the fee while any dish counts and the
bill's own coupon discount, which follows cancellations). It
never returns the customer's phone, an address or any request or session ID. From 24 hours after the
order ended (`OnlineOrderStatusService.LinkLifetime`) the link returns `ONLINE_ORDER_NOT_FOUND`: the
end is the expiry, the rejection or the accepted order's session closure (`OnlineRequestState.EndedAt`),
so an order still waiting or in progress keeps its link. The page then says the order has ended, and
the menu forgets the remembered token.

## Customer pages

`features/online-order/` serves four anonymous routes outside the staff and platform layouts; none
links a manifest, and Caddy's SPA fallback lists `/r` and `/o` beside `/q`.

| Route                | Page                                                                      |
| -------------------- | ------------------------------------------------------------------------- |
| `/r/{slug}`          | Menu and cart (`OnlineMenuPage`)                                          |
| `/r/{slug}/checkout` | Checkout (`OnlineCheckoutPage`), nested under the menu                    |
| `/r/{slug}/privacy`  | Privacy notice (`PrivacyPage`; the route file is `r.$slug_.privacy.tsx`)  |
| `/o/{token}`         | Order status (`OnlineOrderPage`)                                          |

Query keys use the `public` prefix, so staff sign-in and sign-out never clear them:
`["public", "online", slug]` for the bootstrap (reread every 30 seconds, shared by the menu and the
privacy page) and `["public", "online-order", token]` for the status page (every 10 seconds while
visible and online, stopping once the order has ended). Reads use `publicRequest`; the submission uses
`publicWrite`, which fetches the public CSRF token and sends same-origin credentials for the
antiforgery cookie. The language follows the QR menu's rule and storage key
(`tavoloflow:menu-language:{restaurantId}`), so a customer's choice is shared by a restaurant's QR and
online pages; the status response carries the restaurant `id` for this. Screens without a restaurant
follow the [device rule](menu-tables.md#anonymous-bootstrap-and-guest-browsing). Loaded pages apply the
restaurant theme; only the menu shows
[holiday decorations](menu-tables.md#holiday-decorations).

The menu reuses the QR page's `MenuList` and its
[category directory](menu-tables.md#anonymous-bootstrap-and-guest-browsing), the dish sheet,
`CartBar` and the cart's line list
(`CartLines`); their props take any cart with `{ lines, pending }`, and the pure line rules in
`orders/state.ts` (`addItem`, `editLine`, `refreshCart`, `validateCart`) are generic over it. As on the
QR page, the phone cart sheet and the dish sheet are history steps (`lib/useHistorySheet.ts`), so
the back gesture closes them instead of leaving the page, and the menu keeps its scroll position; like
the close buttons, a swipe down closes them and the category directory once their content is at the
top. The header
shows the restaurant's phone as a `tel:` button in every status (an icon on phones, with the full number
as its accessible name; the number beside it on wider screens), and the services offered as plain text
with icons on one row, never styled like a button: "Pickup" and, with delivery, "Delivery". The header
names no fee or minimum order: both depend on the customer's distance, which the menu does not know, so
checkout tells them (the delivery option's minimum, then the quote or the price list), and the header
keeps the same height in every language.
The order status and privacy pages show the phone with its number in the header's second row, beside
the status page's reread. Customer pages and staff order and bill cards group
digits for display. Dial links use the stored phone. A status other than `OPEN` or `SCHEDULED_ONLY` is
explained by a text-only notice below it and keeps the checkout closed; browsing and building a cart
stay possible. The cart repeats the reason as a warning above its disabled button, and the phone cart
bar adds "can't order right now" after the count, so a customer scrolled past the notice still sees it. A remembered order still in
progress shows "you have an order in progress" with a link to its status page.

The menu also reads the same-origin ordering context on load, focus/reconnect and before checkout.
While a request waits, it refreshes that context every ten seconds while visible and online. The menu
and cart stay editable, but checkout is blocked with the existing order's link. A context failure
retains known data, blocks checkout and offers an explicit GET retry. Acceptance, rejection or expiry
releases checkout after the next read. A submission-time browser conflict keeps the new cart and
shows the old order separately; it never clears the new cart as if it had succeeded. All new notices
are available in Chinese, Italian and English.

The version 4 cart lives in `sessionStorage` under `tavoloflow:cart:{restaurantId}:online`, separate
from QR carts but subject to the same limits. Lines carry the dish's sale price. The pending intent
holds the coupon, delivery quote (with the town and distance checkout shows, never sent), any
requested pickup time, the payment method and, online, the payment page's language. Other versions are discarded as
damaged. The cart is a bottom sheet on phones and a side column from `lg`. At heights up to
`30rem`, dishes and totals scroll together so warnings leave the dishes reachable.
Checkout is a page of its own, `/r/{slug}/checkout`, at every width.
"Checkout" rereads the bootstrap, allows `OPEN` or scheduled pickup under
`SCHEDULED_ONLY`, refreshes the lines’ prices and choices and opens
the page. The route nests under the menu: `OnlineMenuPage` keeps `useOnlineCart`, passes it through
`OnlineCheckoutContext`, hides the menu (still mounted) and renders the page in its outlet, so the
cart, the checkout form and the menu's images survive, and the system back gesture returns to the
menu where it was scrolled (the router scrolls every navigation to the top, so the menu restores its
position on `onRendered`). The page exists only for a reviewed cart: a reload, a saved link or a
return from the status page replaces it with the menu. Most refusals that free the cart return to it
with a notice. A refused pickup time keeps checkout open so the customer can choose another time.
The header's back arrow and the system back return to the menu with
the cart open again; "Add dishes" (below) returns with it closed. Leaving keeps the cart and the form,
cancels in-flight checkout preparation and keeps any submission or recovery in progress. Closing the
mobile cart with system back also cancels preparation, so a late read cannot reopen checkout. The header
also has the language switch. The page scrolls as an ordinary document. The footer sticks to the
bottom except at heights up to `30rem`, when it scrolls with the form to leave room for the fields.

The page shows the read-only lines, then the form in dependency order (`checkoutFields`): with
delivery on, a pickup/delivery choice whose delivery option states the minimum when every band has
one (`deliveryMinimumLabel`): "min. € 15.00" when they are all the same, "min. from € 15.00" with the
lowest when they differ, nothing when a band has none. When scheduling is
enabled, pickup defaults to immediate. Choosing to schedule opens the available dates and the
times for the selected date. A chosen time appears alongside a button to change it and a note that
the restaurant confirms it after submission. For delivery the form shows the
address (placeholder "street, number, town"), the optional doorbell/floor notes and the delivery
details; below a separator, name and phone (validated like the server, with one hint line); a "Have a
coupon code?" link that opens the coupon field, an immediate preparation hint where applicable, and a
privacy notice. The checkout link announces that it opens the privacy page in a new tab
(`target="_blank"`, `rel="noopener"`), keeping the form and reviewed cart in the original tab.
Enter never places the order: it moves to the next field
(`nextCheckoutField`), the last field only closes the keyboard, the address asks for the fee while
automatic quotes still need it (closing the keyboard, so the answer above the button shows), the
coupon field applies the code, and an Enter that confirms an input method's composition is ignored.
The footer's button is outside the form and of type `button`, so implicit form submission cannot place
an order either. Field problems show once the button is tried, in the fields' order
(`checkoutProblems`), and the first one takes the focus. When moving between fields or showing a
problem, checkout scrolls only as needed to keep the field and its hint above the sticky footer
and within the visible area when the keyboard opens.

"Apply" trims and uppercases the code, asks the coupon check and, on success, keeps
`{ code, percentOff }` in the checkout form: the totals then show the subtotal, the coupon line with
its discount (`couponDiscountCents`, rounded down like the server) and the discounted total, and
"Remove" drops it. The checkout and the mobile cart bar share `onlineCartAmounts`: a coupon counts
while confirming, and an unresolved submission keeps the coupon saved in its intent, including after a
reload. Ordinary cart editing shows the item total before the coupon. An unusable code says so right
under the coupon field, scrolled into view, until the code is edited (never in the footer), without
touching the cart. While a delivery has no fee yet, the total is labelled as the items total;
the delivery privacy line also names the address.

The footer holds the amounts, the one reason the button cannot be tapped and the button.
`checkoutBlock` picks the first reason: offline, the ordering context unknown or blocked (its own
notice, with the waiting order's link or a retry), ordering or delivery unavailable, out of range,
below the minimum, total too large, no payment method, a fee that has just appeared, the security
check. While a delivery needs a quote the button reads "Calculate delivery fee". Only the address
needs to be filled in for this step. Connectivity, ordering context, availability and amount checks
still apply. Below the minimum (`deliveryShortfallCents` against `deliveryMinOrderCents`, the server's rule:
the quoted band's minimum, otherwise the lowest band's; on the total after the coupon, as the server
compares) the reason reads "minimum X, Y to go" with "Add dishes" and "Switch to pickup"; ordinary
cart editing shows the same line with the item total, so customers who went back to add dishes see
what is still missing. A `DELIVERY_MIN_ORDER` refusal frees the intent, says the dishes don't reach the
minimum and rereads the menu.

The delivery details under the address (`DeliveryDetails`) show, without automatic quotes, the price
list as a table with one row per band (`DeliveryBandsTable`, shared with the owner's folded delivery
card): distance ("within 3 km", `formatKm`) and fee ("free" for a free band), plus a minimum column
when some band has a minimum and a free-delivery column when some paid band has a threshold, with
"—" where a band has none; then "no delivery beyond" the farthest band and a line saying the
restaurant confirms the fee from the road distance, which the status page shows after acceptance.
When the bands ask different minimums, that line adds that the dishes must reach the minimum for the
customer's distance. Then the restaurant's note in the customer's language (falling back to
the default language, then Italian, Chinese and English; `deliveryNote` in `state.ts`); and, whenever
automatic quotes apply or a quote is shown, "Powered by Geoapify · © OpenStreetMap contributors",
linked to geoapify.com and OpenStreetMap's copyright page.

With automatic quotes (`deliveryAutoQuote`), the fee of the typed address is asked for only when the
customer taps the footer's "Calculate delivery fee" or presses Enter in the address (`lookupFee`; a
failed request counts as `UNKNOWN`), so no address goes to Geoapify unasked. Until then the details
say the address goes to the map service and sum the bands up in one line (`feeRange`: the lowest and
highest fee as amounts, "€ 0.00–€ 5.00", "free" only when every band is, and the farthest distance). The request sends the trimmed text the order will send, which
the server binds the quote to, and the answer belongs to that text only: any other change, spacing
included, makes it stale (`currentQuote`, `feeStatus`) and the button asks again. If automatic quotes
stop meanwhile, a `QUOTED` answer keeps counting for the amounts, the order and the credits, while any
other answer falls back to the price list. Any answer holds the button for a second (`settling`), so
repeated taps cannot place the order before the customer has seen the fee. `QUOTED` shows as a
success, "delivery to {town} · {distance} · fee X", with the question "not {town}? add the town or
postcode and calculate again" (a fee of 0 reads "free", there and in the footer), and the footer
shows the items total, the fee and the total. The fee uses the band's threshold and updates with the
discounted subtotal. If the customer meets the delivery minimum but falls short of free delivery,
the footer shows the remaining amount. `OUT_OF_RANGE` puts "this address is in {town}, outside the
delivery area" (without a town, "this address is outside the delivery area") above the disabled button, with "Switch to pickup" and the
phone, and shows the price list. `UNKNOWN` shows the price list and,
above the button, asks for the house number and town (only house-level matches are priced, so a
street without its number is the usual cause) while letting the customer order, the restaurant then
confirming the fee from the price list. The delivery privacy line says the
data go to the restaurant, without "only", since the address may also reach Geoapify and Google Maps
(see the privacy page). Checkout and the waiting order show the measured distance in kilometres
to metre precision, so a price above a band boundary never looks like a price on that boundary.
The intent carries `deliveryQuote: { quote, feeCents }` (null otherwise),
saved and read back with the rest; a `DELIVERY_QUOTE_INVALID` refusal frees the intent, drops the
quote so checkout asks again, and rereads the menu. `DELIVERY_FEE_CHANGED` likewise returns the
customer to the cart for another review, keeping any available distance and refreshing the fee
settings. Checkout blocks a new order when the dishes plus the final delivery fee exceed the
supported amount. A saved intent from an earlier client still permits lookup by its original ID.
If the restaurant stops taking orders while checkout is open, the next menu refresh explains why
beside the disabled button. The form stays filled in and becomes usable again when ordering resumes.
If the restaurant turns off delivery after the customer selected it, checkout keeps the selection
and address, hides delivery prices and offers "Switch to pickup". This also applies when returning
to checkout. A new delivery requires delivery to be enabled again. The scheduled-pickup-only rule
still applies outside opening hours. These checks leave lookup and explicit retry of an unresolved
submission available. A `DELIVERY_NOT_OFFERED` refusal also explains the pickup option.
Placing the order builds the
intent (request ID from `randomUuid`, fulfillment, trimmed name, normalized phone, trimmed address and
notes for delivery and null for pickup, lines with confirmed prices, the confirmed coupon or null),
writes it into the cart and reads
it back before the POST; blocked storage allows editing but not sending. A saved intent must match its
frozen lines and fields exactly or the cart is reported damaged.

On success the cart is cleared and the page opens `/o/{token}`. Immediate orders keep their status
token per restaurant in `localStorage` (`tavoloflow:online-order:{restaurantId}`). When an order
ends or is unknown, the page clears its link only if it still matches, preserving a newer order
saved in another tab. An understood rejection of a first attempt frees the cart and says why, with the
restaurant's phone. A lost or failed response keeps the intent pending: the page recovers by
`GET .../requests/by-client-id/{id}` on mount and every 30 seconds while pending, never by POST, and
offers "check the result", "send again" (the identical saved request with a fresh CSRF token, so it
cannot order twice) and the phone, in plain words: it cannot confirm yet whether the order was sent,
and the cart cannot change until then. After an unknown result, a retry frees the intent only when it is rejected with a code
the server returns after its duplicate check (`SERVICE_SUSPENDED`, `ONLINE_NOT_OFFERED`,
`ONLINE_PAUSED`, `ONLINE_CLOSED`, `ONLINE_BUSY`, `DELIVERY_NOT_OFFERED`, `COUPON_INVALID`,
`DELIVERY_MIN_ORDER`, `DELIVERY_QUOTE_INVALID`, `DELIVERY_FEE_CHANGED`, `DELIVERY_TOTAL_TOO_LARGE`, `ONLINE_PICKUP_SLOT_CHANGED`,
`ONLINE_BROWSER_PENDING`, `ONLINE_IP_WAITING_LIMIT`,
`MENU_CHANGED`): that check
runs inside the transaction holding the restaurant's cross-day submission lock and the day's counter
row, so such a rejection proves no request with
that ID was stored. Format, link, CSRF and rate-limit rejections come earlier and keep the intent
(`submissionFailure` in `state.ts`). A `COUPON_INVALID` refusal also drops the coupon from the form, so
the next checkout shows the full total. Leaving the foreground or going offline cancels the request in
flight.

The status page shows the number, the customer's name, the submission and estimated times, the dishes
(cancelled ones struck through and not charged), the coupon line while it takes something off, and the
total. Its status card puts each state's icon
beside the status line (state colours, with the restaurant's accent while the order is prepared) and,
once accepted, the estimated time in large type on its own. `state.ts` derives what it says from
`phase`, `sessionStatus`, `closeReason` and the dish statuses (`orderView`, `statusCopy`): waiting,
expired, rejected with or without a reason, preparing (with the estimated time), ready, all dishes
cancelled, completed (`PAID`) and closed (`NO_SHOW` or `VOIDED`), with pickup and delivery wording
where the customer's next step differs. When the order did not go ahead (expired, rejected, all
dishes cancelled) the status line is a short headline ("Order not accepted") and the reason, when
there is one, follows on its own line (`statusReason`). An `OUT_OF_RANGE` rejection's reason reads
"this address is outside the delivery area": a restaurant may refuse a quoted address too, one inside
the distance but outside the area its note describes, so the wording never contradicts the quote. A
`BELOW_MIN_ORDER` rejection's reason says the order did not reach the minimum for the customer's
distance and suggests adding dishes and ordering again, or choosing pickup. The public menu and order status include `restaurant.dineInEnabled` from the current restaurant.
When false, the status page omits the entire progress line and uses "Accepted" with the agreed
pickup or delivery time throughout the active order, including scheduled pickups and overdue
orders. The menu's recent reservations use the same rule. All-cancelled, rejected, expired, payment,
refund and closed states still take precedence where applicable. A clock or READY line never
announces that an online-only order is ready. AUTO_CLOSED keeps the agreed time, accepted status,
phone and payment information even if QR dine-in is enabled later. It ends the menu's active-order
entry and ordinary polling. Pending refunds continue to refresh.

With QR dine-in the progress line has three steps: sent, accepted and ready.
There is no collected or delivered step: the customer meets staff at the handover, pass taps are
optional and the owner may close the bill much later, so the page could not know in time. A `PAID`
closure shows every step done and the neutral "order completed".
A delivery order names itself "Delivery · name"; while it has no fee yet (waiting without a quote) its
total is labelled as the items total with "delivery fee to be confirmed" below it, and once quoted or
accepted the fee appears above the total
(struck through and not charged when every dish is cancelled). An online payment adds one line once
the card is held (`paymentLine`), so the customer can tell which step the money is at: the held amount
while the restaurant decides; for an order that did not go ahead, "the hold is released automatically"
until the settlement has released it, then "the hold was released, the bank may take a few days";
"Paid online X €" once accepted and captured, followed, while the open bill is below the payment
because the restaurant cancelled dishes, by what closing will refund ("refunded when the restaurant
closes the order", naming the difference, or "in full" when every dish is cancelled); and after a
closure with a refund, or a capture whose order was never created, "will be refunded" and then "refunded, usually within 5–10 business days",
naming the cancelled dishes' amount or the whole payment. A closure with nothing to refund keeps "Paid
online". The status response's `payment` carries `released`, `refundCents` and `refunded` for this, and
the page keeps polling an ended order while a release or refund is still pending (`paymentSettling`).
An order paid to the restaurant has the same line once accepted, for a positive open or automatically closed bill:
"Pay at pickup X €" or "Pay on delivery X €" with the bill amount (`amountDue`), without naming cash or
card, since restaurants take both. When the order did not go ahead (expired, rejected, all cancelled) the phone moves from the header
into the status card. Customers cannot cancel; the page says to call instead.

The privacy page opens with a few plain lines "in short" (only for this order, no analytics or
advertising, deleted after 30 days, ask the restaurant), then the full notice. It names the
restaurant as controller and TavoloFlow as processor (data stored with
the hosting provider TavoloFlow uses), and lists the data (name and phone, and the address for a
delivery, are required to order), purpose, legal basis (performance of the customer's own order;
the anti-abuse measures, browser and IP digests and Turnstile, on legitimate interest, Article
6(1)(f)), retention, the customer's rights (portability included, and objection to the
legitimate-interest measures), the browser storage used, the optional security verification (a
transfer outside the EU/EEA relies on the EU-U.S. Data Privacy Framework or standard contractual
clauses, as does Google's under map services) and, under map services: with automatic
quotes, that the delivery address goes to Geoapify (processed in the EU) only to compute the road
distance once the customer asks for the fee ("Calculate delivery fee", or Enter in the address), with
request logs normally kept at most
24 hours and details of individual requests up to 2 months in exceptional cases such as suspicious
or fraudulent activity, and that the order keeps the distance and fee but not the point found; and
that staff may open the address in Google Maps to deliver, so Google receives it, possibly outside
the EU. Retention states the actual mechanism:
contact data is deleted by the restaurant's next successful online submission once 30 days have
passed, and backup copies remain for at most 7 more days (`deploy/backup.sh` keeps seven days). No
scheduled cleanup is implemented; whether to add one is left to the pre-release privacy review.

An online payment section follows map services and is always shown, like the other two, opening
with "when the restaurant offers online payment and you choose it". It says the customer pays on
Stripe's page (a card, Apple Pay or Google Pay) and the full card number and security code go only
to Stripe; that the page asks for an email, the cardholder's name and the billing country, and
Stripe also processes the IP address and browser and device details to complete the payment and
prevent fraud; that TavoloFlow sends Stripe only the amount, one "Order #12" line, the page
language, the request's random ID and the return addresses (the parameters `StripeClient` sends:
never name, phone, address or dishes); that the money goes to the restaurant's own Stripe account,
where the restaurant sees the payment with the email, cardholder name, card brand and last four
digits, and Stripe emails a receipt if the restaurant turned receipts on; that the order keeps the
payment method, amount, Stripe's payment ID and the hold, capture, release and refund times as the
restaurant's records, but not the email or name typed on Stripe's page (the server never reads
`customer_details`); and that Stripe processes this under its own privacy policy, possibly outside
the EU, relying by its own account on the EU-U.S. Data Privacy Framework or standard contractual
clauses. The summary adds that the card number is typed only on Stripe's page; collected data,
purposes ("hold, capture and refund") and retention ("online payments also keep Stripe's payment
ID") point to the section. The text states facts only: Stripe's legal role, whether it belongs in
the restaurant's data processing agreement, the legal basis of the payment and of Stripe's own
fraud checks, the transfer wording, keeping the payment ID and the no-refund-after-acceptance
wording at checkout are questions for the pre-release privacy review.

The global lock order is restaurant → table → session, restaurant → menu item, restaurant → online
request, and restaurant → submission advisory lock → daily counter. Submission advisory locks are
transaction-scoped and release on commit or rollback.

## Staff decisions

| Method and path                               | Role        | Input → result                                                                    |
| --------------------------------------------- | ----------- | --------------------------------------------------------------------------------- |
| `GET /api/staff/online/pending`               | STAFF/OWNER | `{ items, now, delivery }`: every waiting request, first to expire first, with contact and lines |
| `GET /api/staff/online/active`                | STAFF/OWNER | `{ items }`: accepted orders whose session is ACTIVE, oldest acceptance first     |
| `GET /api/staff/online/not-accepted`          | STAFF/OWNER | `{ items, now }`: requests staff saw that ended unaccepted in the last 24 hours, newest ended first |
| `POST /api/staff/online/requests/{id}/accept` | STAFF/OWNER | `{ estimatedMinutes, deliveryFeeCents, deliveryTierMaxMeters }` → the active order (see below) |
| `POST /api/staff/online/requests/{id}/reject` | STAFF/OWNER | `{ reason }`: null, `SOLD_OUT`, `BUSY`, `CLOSING` (`OUT_OF_RANGE`, `BELOW_MIN_ORDER` delivery) → 204 |
| `POST /api/staff/online/sessions/{id}/cancel-reservation` | STAFF/OWNER | `{ reason? }` → 204 before the applicable cancellation cutoff |

The pending list reads requests, service mode, opening hours and delivery settings in one
repeatable-read snapshot. It uses `OnlineRequestState.Waiting` with the time from `TimeProvider`. It has no
paging or limit and returns `now` for the page's countdown. It is ordered by `expires_at`, then ID,
because the time of card authorization and the pickup time can change which order expires first.
Each item carries `paid` (the hold is placed), shown as a
neutral "Card hold" badge beside the number, and `heldCents`, the held amount (null until the hold).
Each pending item carries the number, fulfillment, name, phone, delivery address
and notes, submission and expiry times, the default language, the submitted lines (the status page's
line shape), the item total, `coupon` (`{ code, percentOff, discountCents }` on that total, or
null) and, for an accepted automatic quote, `deliveryFeeCents` and `deliveryDistanceMeters` (both null
otherwise). Reservations carry `requestedPickupAt` and `availablePreparationMinutes` (null without dine-in). With dine-in the choices
are empty when none still fit. Both fields are null for immediate orders. `delivery` is null unless a delivery request waits; then it is
`{ originLat, originLng, tiers }`, the restaurant's current coordinates and bands (read only then,
because the banner polls this list on every staff page). Active orders come from `dining_sessions` through the partial index
`ix_dining_sessions_active` (`restaurant_id, opened_at` where ACTIVE), never a history scan. They are
built from the sessions' bill summaries (`SessionSummaries.Project`), so their amount is the bill's
own, and carry the number, channel, contact and address, acceptance (the session's opening) and
estimated times, line counts (`itemCount`, `newItemCount`, `readyItemCount`), `coupon` (the bill's,
discount on the dishes still charged), `deliveryFeeCents` (delivery only), `totalAmountCents` (the
amount to collect), `paidCents` (captured on acceptance, null offline), `requestedPickupAt`,
`kitchenStartsAt` and `awaitingPreparation`.

The not-accepted list reads `OnlineRequestState.NotAccepted`: offline or authorized requests (staff
never saw one awaiting payment) without `accepted_at`, rejected in the last 24 hours or expired in
them, through the partial index `ix_online_requests_unaccepted` (`restaurant_id, expires_at` where
`accepted_at IS NULL`; a rejection always precedes the expiry, so the expiry bounds both). It is
ordered by the end (the rejection, otherwise the expiry), newest first, then ID. Each item carries the
number, fulfillment, `outcome` (`EXPIRED` or `REJECTED`, with `rejectReason`), name and phone,
`submittedAt`, `endedAt`, `requestedPickupAt`, the default language, the submitted lines, `amountCents`
(dishes less the coupon, plus a quoted fee) and `paid` (the hold was placed; the settlement releases
it). It exists so a notification tapped late, or a request a colleague already decided, still leads
somewhere: staff can call the customer.

Acceptance locks restaurant SHARE, then the request row UPDATE (`RowLocks.OnlineRequestAsync`; global
order restaurant → online request), and requires the request to be still waiting at the current time,
otherwise `ONLINE_REQUEST_CHANGED` (409). A waiting request left over from an older deployment
with online ordering switched off returns `ONLINE_NOT_OFFERED` (409) before capture. A suspended
restaurant returns `SERVICE_SUSPENDED`. A pause, the current hours, sold-out items and the delivery
switch do not affect acceptance. Prices come from the submitted snapshot. `estimatedMinutes` is
15, 30, 45, 60, 75 or 90 for delivery and for immediate pickup without QR dine-in. With QR
dine-in immediate pickup takes 10, 20, 30 or 45. Scheduled pickup uses the feasible
preparation leads from 10, 20, 30 and 45 with dine-in. Without it, omit `estimatedMinutes`
for reservations. Supplying a lead fails validation. A delivery estimate covers
preparation and travel from acceptance to arrival. A quoted delivery keeps its stored fee.
Pickup and quoted delivery take neither delivery field. For manual delivery, the staff member
sends the chosen current band's `deliveryTierMaxMeters` and the
final `deliveryFeeCents` shown in the card. The server recomputes the fee under the same restaurant
lock from the current band and the request's submitted subtotal and coupon. A changed fee or a band
that no longer exists returns `DELIVERY_FEE_CHANGED` (409) so staff can review the refreshed choices. Omitting either field returns
`VALIDATION_FAILED` (400), including when no band has a free-delivery threshold. The selected
band’s minimum remains a warning for staff at acceptance. The fee is a non-negative
whole-cent amount within the safe range for the undiscounted items plus the final fee. Acceptance
returns `409 DELIVERY_TOTAL_TOO_LARGE` for an oversized quote stored by an older release. Staff can
still reject that request. When accepting, the server checks inside the same transaction
which dishes still exist (menu writers and dish deletion hold restaurant UPDATE, so this cannot
interleave), creates the ACTIVE `PICKUP` or `DELIVERY` session (the request's
fulfillment, opened now, bill version 1, with the delivery fee on delivery), its single order (`created_at` now, the request's client request ID, total and
default language) and the items through `OrderLineSnapshot.ToOrderItem` (a deleted dish leaves
`menu_item_id` null with the snapshot kept), then sets `accepted_at`, `estimated_at` and `session_id`
and clears the source digests. Immediate orders use acceptance plus the chosen minutes as their
estimate and enter the kitchen at acceptance. Scheduled pickup keeps the requested time as its
estimate. Only mixed restaurants schedule a kitchen start.

**Prepaid acceptance.** An online payment (always a pickup or a quoted delivery, so staff never pick a
band for it) is captured before its order exists, because a refusal after the capture could only be
refunded, and Stripe keeps its fee on refunds:

1. Without locks, `PlanAsync` checks everything that could still refuse: the request still waiting,
   online ordering enabled, the restaurant active, the minutes among the choices, the reservation's
   preparation start and the delivery fields.
2. Outside any transaction, each explicit acceptance reads the current PaymentIntent with its latest
   charge. The intent ID, currency and amount must match the request, and the charge must
   explicitly report zero refunded. Missing charge data or any refund prevents acceptance.
   A full `requires_capture` hold with nothing received is captured while the deadline still allows it
   (`POST /v1/payment_intents/{id}/capture`, key `capture:{requestId}`). Both calls share ten seconds.
   An existing `succeeded` payment, including a manual capture in Stripe, needs no second capture.
   In both cases acceptance requires `succeeded` with the matching currency and full amount received.
3. The transaction above runs `PlanAsync` again under its locks, creates the order and writes
   `captured_at` with the acceptance and `online_paid_cents` on the session.

A failed capture (Stripe unavailable, the key refused, a lost answer, an unexpected result) rereads the
phase: an ended request returns `ONLINE_REQUEST_CHANGED`, a waiting one `ONLINE_PAYMENT_CAPTURE_FAILED`
(503), which the page treats as definitive because nothing was written. A refused key sets
`stripe_accounts.failed_at`, and the next successful call clears it. When the capture succeeds but the
transaction refuses (the restaurant was suspended meanwhile, say), the request keeps waiting and
accepting again checks the current charge. Stripe's [idempotency records](https://docs.stripe.com/api/idempotent_requests)
can expire before a reservation's decision deadline, and a cached response cannot show a later refund.
When the request ends during capture, the failed acceptance wakes settlement immediately
to refund the payment in full.

Rejection owns a transaction and locks only the request row UPDATE. It then reads time from
`TimeProvider`, checks `OnlineRequestState.Phase` and conditionally updates the still-waiting row with
the optional reason, clearing its source digests; `OUT_OF_RANGE` or `BELOW_MIN_ORDER` on a pickup
request is `VALIDATION_FAILED`. A request that is no longer
waiting, including one that expired while waiting for the lock, returns `ONLINE_REQUEST_CHANGED`;
an unknown or foreign ID `ONLINE_REQUEST_NOT_FOUND` (404).
Neither write persists a browser pending marker: both apply only to a waiting request, so a repeat just
gets `ONLINE_REQUEST_CHANGED`, and the pending list itself shows whether a lost write went through.

### Banner and ringing

With online ordering on, `StaffLayout` mounts `OnlinePendingBanner` for signed-in staff. It polls
`GET /api/staff/online/pending` every 10 seconds while the page is visible and online (store key
`["online-pending", restaurantId, userId]`, shared with the online orders page) and, while requests
wait, shows a sticky saffron banner with the total to accept, a neutral count of card holds where
applicable and a "View" button. At the 20-request cap a separate line explains that customers
cannot order. The mixed-mode online orders page omits "View". The banner sounds `onlineRing` (low-high pairs)
or `onlineRingTwice` (the same ring twice) while any request has a card hold. It repeats every
3 seconds while requests wait and the shared `syncIsFresh` rule passes (successful read under
30 seconds old, visible and online, refreshed since resume). A failed, stale or paused view stops the ringing; cached counts remain
visible without a separate unsynchronized state. There is no mute or device switch: `useAlertSound(null, …)` is always on, and the kitchen's sound switch does not
touch it. The banner stays mounted at zero so the first tap anywhere can unlock audio. On the online
orders page a blocked or unsupported audio warning appears even before the first order. While orders
wait the banner itself carries the warning. The kitchen and pass pages show their own
sound notice when audio is blocked or unsupported (marked `data-sound-prompt`), and the banner hides
its tap line while such a notice is on the page (`:root:has([data-sound-prompt])`), so a screen asks
for one tap only once. With the kitchen or pass sound switched off on the device their notice is absent
and the banner's line returns, because the online ringing cannot be muted. On wide screens the
detail column uses the banner's current height for its sticky top offset and available height.

### Online orders page

Both layouts offer [Screen on](pwa.md#browser-installation-and-audio) beside Refresh on supported
devices. It tries to keep the visible page awake by default, independently of ringing. The device
shares this choice with Kitchen and Pass. Opening a detail or switching
between All, In progress and History keeps the same screen lock and pending order monitor.

#### Online-only restaurants

When online ordering is the only service, `/staff/online` is the first tab. Both roles work from
the same list. Each row gives the number, channel, pickup name or delivery address, deadline or
appointment and payment. An unpriced delivery shows a subtotal, with the fee still to add.
The pending list and banner refresh every ten seconds. New requests still ring and keep
their existing push notifications. The settings link shows restrictions and pauses.

- **All** lists waiting requests, accepted orders and the last day’s unaccepted requests.
- **In progress** sorts every accepted open order by target time, including future reservations.
  The list follows the server even when the target has just passed.
- **History** shares the full bill list, date ranges, filters and details with Manage. Its header
  shows the history query's own last successful update and Refresh rereads that query. An order
  leaving the active list refreshes history. A vanished selection links to the closed bill.

The three tabs share a header and a centered list up to 48rem wide. The URL selects the request or
session. A phone opens a sheet and wide screens expand to accommodate a detail column.
Staff see contacts, notes, amounts, options and any fee or coupon. A scheduled pickup requires
one acceptance tap for offline payment. Capturing a card hold still requires confirmation.
There is no preparation timer, release reminder or manual completion action. Manual READY,
whole-order handover and PAID checkout return `ONLINE_ORDER_AUTO_CLOSURE` (409).

Until [automatic closure](billing-history.md#closure-conditions-and-transaction), **Order actions**
appears below the total when at least one action is available. It starts collapsed for each order
and expands below the heading. If the actions extend below the visible detail, the detail scrolls
just enough to reveal them, instantly with reduced motion. Refreshes never repeat this scroll.
Staff can cancel a dish or an eligible reservation. Only the OWNER can correct a delivery fee or
record a no-show or failed delivery. Each action opens a dialog that dims the order behind it,
including when the detail is open in a phone sheet.

**Cancel dish** opens a single dialog. Staff pick a NEW line by its name, quantity, options, remarks
and amount. A single eligible line goes straight to confirmation. Before cancelling the entire line,
staff see the recalculated total and any refund. Cancelling the last dish immediately voids the bill.
Unknown results use GET-only recovery. Automatic closure leaves the customer’s agreed time visible
and makes no claim about collection or delivery.

![Orders and pickup estimates in an online-only restaurant](../images/online-only-en.png)

#### Restaurants with both services

`/staff/online` (the last tab, so without a back link) lists the pending requests. Counts show "–"
until the first read. When only active orders remain, the pending count shows zero and the active
orders follow immediately. Each pending card starts with its number, fulfillment and any card hold.
In the last ten minutes (`showsCountdown`) the card shows elapsed time and time left to accept
by the server's clock (`requestTimes`, red under three minutes). Earlier, a booking shows when it was placed and
when to confirm it by. Times use the restaurant calendar described below.
The name and phone sit beside a 44px call button (`CallIcon`, outlined in the restaurant's primary
colour, labelled "Call +39 …" for screen readers). The requested pickup time, dishes, options and
remarks follow. Delivery and orders with coupons show the subtotal. Coupons show their code and
discount. Pickup shows the amount to collect or the amount held. A delivery then shows the address
and doorbell notes, with a labelled Google Maps button (`MapButton`) beside them. "Route" opens
driving directions from the restaurant's coordinates to the customer's address (`routeUrl`) so staff
can check the distance before choosing a band. Without coordinates, "Map" searches for the address
(`mapsUrl`). The line above the times explains whether a tap accepts immediately or leads to charge
confirmation, with a small outlined red "Reject" button on its right. Times are soft buttons in the
restaurant's accent colour. Pickup offers 10, 20, 30 or 45 minutes, two per row on phones and four
on larger screens. A reservation shows the requested date and time and offers only
the preparation times that still fit. A quoted delivery shows "delivery fee X · about Y km · quoted to the
customer", with no band to pick and its times enabled at once. Any other delivery first takes a band,
picked from the restaurant's current ones (compact cells, four to a row, so eight bands fit two rows,
"≤ 3 km" in every language over the calculated fee or "Free", under "Delivery band (by route
distance)"; without bands the card says to call the customer or reject. Changes to the selected band
clear the selection, and a conflict message appears in the card). The card then shows one total
after discounts, with the included delivery fee beside it or underneath.
When the dishes after the coupon fall short of the picked band's minimum, a warning below says "below
this band's minimum order X, Y short" (`bandMinOrderShortfall`); it never blocks, because the
customer could only be held to the lowest band's minimum at submission, so staff accept anyway, call
or reject with "below the minimum order". Delivery times run from 15 to 90 minutes in 15-minute steps,
three per row on phones and six when the card has room. Until a required band is picked, the times
are disabled and the line above them says to pick the band first.
A card request shows "X € held, charged on acceptance" instead of the
amount to collect, and a tap on its time opens `ConfirmDialog` ("Accept #12 and charge", naming the
amount and the time) because it charges the card; offline requests keep one tap. A failed capture
shows on its card, like a changed fee, with retry, reject or call as the ways on. Reject opens `ConfirmDialog` with an optional reason (a card request's dialog adds that the hold
on the customer's card is released automatically, and a reservation's asks staff to call the customer,
who may not open the status page again); "outside the delivery area" and "below the minimum order"
are offered for delivery only (`rejectReasons`). Writes are blocked while
the list is failed, stale or not refreshed since resume (`syncIsFresh`); every outcome rereads the
pending, active, kitchen, pass and bills views. In both layouts, an explicit
`ONLINE_PAYMENT_CAPTURE_FAILED` (503) explains that the request was not accepted. After a lost
accept or reject response, that request stays locked until a new successful pending read. If
the read fails, staff can refresh. The next read reports whether the request is still waiting.
The page never resends a decision automatically.
Below, the In progress list shows each accepted order's number, name, estimated or agreed time, the
amount to collect (with the delivery fee it includes, while it counts, and a "coupon taken off" line)
or "Paid online X €",
phone, delivery address, "Call" and "Open in Maps" as labelled buttons side by side (`ContactActions`,
a plain search, also used by the bills page)
and progress (cooking, ready or all cancelled): the only place STAFF see an accepted customer's
phone and address, and what a rider collects, since the kitchen and pass never show them and STAFF have
no bills page. A ready order with a positive bill gives OWNER a link to that exact session on the
bills page. Closing that detail returns to Online. Selecting a different bill restores normal list
navigation. Prepaid orders show what was paid and any expected refund, with a reminder to collect
nothing further.

Reservations awaiting preparation appear last, in pickup-time order. Each shows its pickup date and
the automatic kitchen start. Cancellation requires both the server's awaiting flag and a start still
in the future. The confirmation distinguishes keeping and cancelling the reservation. It includes the
customer, dated acceptance and pickup, the optional reason and any full refund. Rejection and card
capture confirmations also identify the original request by customer and submission date.
Both confirmations follow the pending list and the restaurant clock. A missing or expired request
disables confirmation and shows a warning in the dialog. Capture also requires the chosen preparation
time to remain available and its start to be no earlier than now. Staff actions check the latest
cached pending list and time again on tap before sending.

The header tracks the oldest successful read of the three lists. If only some lists stall, it reports
a partial update and each affected section explains which data may be stale. Pending freshness gates
acceptance and rejection. Active freshness gates reservation cancellation. A failed read of the
not-accepted list alone leaves both available.

Last, while it has any, a collapsed outline row "Not accepted in the last 24 hours · N" opens the
not-accepted list (`aria-expanded`): a hint that staff can call the customer to ask whether they
still want it, then muted cards with the number, fulfillment and outcome badges ("Timed out",
"Rejected"), name, phone with the call icon (the only action), a reservation's time, a one-line dish
summary, "06:02 ordered · 10:10 timed out" with any reason, the amount and, when paid, that the money
returns to the customer by itself. It polls with the pending and active lists and is reread after
every decision.

### Kitchen, pass, bills and history

Kitchen orders, pass items and bill summaries carry `channel` (`DINE_IN`, `PICKUP`, `DELIVERY`) and a
nullable `tableLabel`. Kitchen and pass add `online: { number, customerName, estimatedAt, requestedPickupAt }` (never the
phone or address); bill summaries add `online: { number, customerName, customerPhone, estimatedAt,
deliveryAddress, deliveryNotes, coupon, requestedPickupAt, kitchenStartsAt, payment }` and `deliveryFeeCents`; the bill total already takes the
coupon off (see the billing reference) and `payment` is `{ paidCents, refundCents, refundedAt }` once
paid online.
`lib/session-label.ts` names the table or online ticket. On kitchen and pass tickets the name wraps
and the target time has its own row. Staff screens distinguish expected delivery, expected pickup
and a scheduled pickup with its date, weekday and time. The kitchen start is a separate event.
`lib/staff-time.ts` uses Rome calendar days, with the pending list's server clock when available.
Times on the current day can omit the date. Adjacent days say yesterday or tomorrow. Other dates
include the month and day, plus the year across a year boundary. Open visits from previous days get
a reminder, deferred for advance bookings until after their pickup day.

Blue identifies a time or appointment. For dishes still in preparation, a warning starts five
minutes before the target, then turns red with the delay once the target passes. Ready orders past
the target prompt staff to check handover. These cues never change the order or payment state.

With QR dine-in, the bills page lists every ACTIVE session in
all channels from `GET /api/staff/sessions/active` (see [billing](billing-history.md)). A delivery bill
shows the dishes and the fee apart (the fee struck through once every dish is cancelled), the address
link and doorbell notes, and lets OWNER correct the fee before closure
(`PATCH /api/owner/sessions/{id}/delivery-fee`, see
[billing](billing-history.md#delivery-fee-correction)). In this layout online orders close through the existing
paths: PAID ("collected, check payment"; for delivery "delivered, check payment"; a prepaid bill reads
"Collected" or "Delivered" with nothing to collect) and VOIDED (after
telling the customer), plus `NO_SHOW` ("customer didn't come"; for delivery "not delivered": refused
or unreachable), OWNER-only through
`POST /api/owner/sessions/{id}/close-no-show` with PAID's conditions (see
[billing](billing-history.md#closure-conditions-and-transaction)); an online session always has its
order, so EMPTY returns `SESSION_HAS_ORDERS`. A prepaid bill's fee cannot be corrected
(`SESSION_PREPAID`), and every closure of a prepaid bill stores the refund due, the payment less the
final bill, which the [payment settlement](#payment-settlement) pays back (see
[billing](billing-history.md#bill-responses)). Closed online
orders appear in history as "Pickup #12" or "Delivery #12", with `NO_SHOW` worded by channel; the
table filter does not match them.

## Lock-screen push

Staff devices can receive a system notification for every new online request, including card
requests once the hold is recorded, so a locked phone or
a backgrounded app still hears about it; the page's own polling and ringing stay unchanged. Push is a
reminder only: a lost notification is acceptable and nothing depends on delivery.

### Server configuration

`WebPush:PrivateKey` is the VAPID P-256 private key as 64 hex characters (`openssl rand -hex 32`); the
public key browsers subscribe with is derived from it (`Push/PushKeys`). `WebPush:Subject` is the
`https:` or `mailto:` contact push services may use. Both empty turns push off (development, tests, the
demo and CI); only one set, a malformed key or a key outside the curve fails startup
(`PushOptionsValidator`, `ValidateOnStart`). Changing the key invalidates every device's subscription.
Production requires it: `deploy/compose.yaml` maps `VAPID_PRIVATE_KEY` from the server's `.env` (64 hex
characters and a valid P-256 private scalar, both checked by `install-release.sh` before the running
API stops) and sets the subject to `https://{DOMAIN}`; backups include `.env`, and so the key. The smoke
test rejects missing and invalid keys without stopping the old API, then checks that the public key is
identical across upgrade, restart, saved-configuration restore and rollback. Real push delivery remains
a manual device check.

### Device registration

| Method and path                       | Role        | Input → result                                               |
| ------------------------------------- | ----------- | ------------------------------------------------------------ |
| `GET /api/staff/push/key`             | STAFF/OWNER | `{ publicKey }`, null while push is off                      |
| `PUT /api/staff/push/subscription`    | STAFF/OWNER | `{ endpoint, p256dh, auth, language }` → 204                 |
| `DELETE /api/staff/push/subscription` | STAFF/OWNER | `{ endpoint }` → 204; only this restaurant's row, idempotent |

Both writes need the store CSRF token and an account that has changed its first password. The PUT
validates the device first (`VALIDATION_FAILED` with field errors): the endpoint must be an HTTPS URL
on the default port without credentials whose host is a known browser push service
(`fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com`, `*.notify.windows.com`;
`Push/PushEndpoints`), at most 2048 characters, because the server POSTs to it; `p256dh` must be a
base64url P-256 point and `auth` a 16-byte secret; `language` is `zh`, `it` or `en`. It then returns
`PUSH_NOT_CONFIGURED` (409) while push is off and `ONLINE_NOT_OFFERED` without online ordering.

The endpoint identifies the device, so the PUT is an upsert on `uq_push_subscription_endpoint`: saving
again updates the keys and language, and signing in on the device with another account, even of another
restaurant, moves the row there. The row records the account, its current `credential_version` and the
expiry of the store sign-in that registered it (the fixed 30-day ticket, read during cookie validation).
A restaurant keeps at most 20 devices that still receive (`PUSH_DEVICE_LIMIT`, 409); concurrent
registrations may pass this soft cap together. Neither write needs a browser pending marker: both are
idempotent.

`PushTargets` uses the same rule for cleanup and recipient selection. The account must be active
with no password change pending, its credential version must match the registration, and the
registering sign-in must still be valid. Registering deletes lapsed rows for the restaurant before
counting the cap. Deleting the account or the restaurant cascades.

### Devices in the browser

Home (首页) offers the switch while online ordering is on and the server has a key. One shared
controller confirms registration through a successful PUT, and reconciles on sign-in, language/password
changes, foreground return, focus and reconnect. A failed PUT keeps the browser subscription but shows
an unconfirmed state with retry and turn-off actions. A rotated endpoint is uploaded at the next check;
there is no service-worker background resubscription or retry timer.

Signing out pauses registration and waits for in-flight work, then sends the current browser endpoint
as `pushEndpoint` to `POST /api/auth/logout`. The server revokes that restaurant's row before clearing
the cookie. If the Service Worker API, staff registration or PushManager is absent, logout proceeds
without an endpoint. Actual browser-read or revocation failures leave the user signed in. The browser
subscription remains for the next sign-in. Already-dispatched notifications may still arrive. Browser
details are in [the staff PWA](pwa.md#lock-screen-push).

### Sending

Only a committed first offline submission notifies: `OnlineRequestService.SubmitAsync` enqueues the
restaurant, the number and the request's expiry after `CommitAsync`; repeats (200), rejected
submissions and online submissions never do. An online request notifies once its hold is recorded
(`OnlinePayments`, after its commit, with the new expiry and `paid`).
`PushQueue` is an in-process bounded channel (100 items, the oldest dropped when full) that accepts
nothing while push is off. The `PushSender` background service reads it one item at a time. It skips
expired requests and deletes the restaurant's lapsed devices through `PushTargets`. Both the order
sender and the administrator reminder sender read the time again from `TimeProvider` after cleanup
and recheck eligibility in the query that selects recipients. An account change that commits before
that query takes effect for this batch. A device already selected may still receive the notification.
`WebPushDelivery` sends to the remaining devices in parallel through the `push` HttpClient (10-second
timeout, no redirects) with `Lib.Net.Http.WebPush`: VAPID authentication (`Authorization: vapid t=…,
k=…`), aes128gcm encryption for that device, `TTL` the seconds left until `expires_at` and
`Urgency: high`; the TTL is capped at 24 hours (`PushSender.MaxTtl`), because a booking can wait days
for the opening and the pending list stays the reminder. The encrypted payload is only
`{ "number": 12, "language": "zh" }`, plus `"paid": true` for a hold (the staff worker then adds
"(card hold)" to the title, same tag) and `"pickupAt"` for a scheduled pickup (the title becomes "New booking
#12 · pickup Sat 12:30", in the restaurant's time zone): no name, phone, address or ID,
because notifications pass through the browser vendors' push servers.
The [subscription reminder worker](restaurant-subscriptions.md#notices-and-follow-up) shares this
delivery code. Both senders reuse the same VAPID JWT for a given push service origin, following
[Apple's guidance on refresh frequency](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers).
Each API process caches up to 128 origins in memory. It signs once on a cache miss, even for
concurrent sends, and stops reusing the 12-hour token five minutes before expiry. Restarting clears
the cache. Each message is still encrypted separately for its device.

Delivery is best effort. A restart loses queued items and failed deliveries are never retried. When
a push service returns 404 or 410, the sender deletes the registration only if the restaurant, ID
and `updated_at` still match the values read before the send.
Re-registering an endpoint advances `updated_at` even within the same microsecond. Other failures
are logged with their status code or exception type. The named `push` HttpClient disables its default loggers
because their URI paths contain endpoint secrets. Endpoints, keys and payloads are never logged.

## Phone

`InputRules.NormalizePhone` removes whitespace and accepts an optional `+` and 6–15 digits, stored
without spaces (`ck_restaurant_public_phone`, `ck_online_request_phone`). It validates restaurant and
customer phones; the frontend repeats it in `features/online/state.ts`. It accepts national and
international forms and adds no country code, so the hints do: checkout asks customers with a foreign
number to start with `+` and the country code, and the OWNER phone card suggests `+39`, so customers
with a foreign SIM can call the restaurant.

## Settings page

`/staff/online-settings` (from Home or Manage, with a back link) shows the status, the full online link with copy
and open actions, and its QR PNG, generated in the browser with the table QR options and the same
`VITE_PUBLIC_BASE_URL` origin rule (`publicMenuUrl` accepts `/r/{slug}`). STAFF and OWNER pause or
resume; OWNER also edits the phone, the week, scheduled pickup, delivery (the switch, bands, per-band
minimum orders and free-delivery thresholds, and three note fields; the location is read-only) and coupons (a list with the percentage, last day or
an expired badge, a delete button behind `ConfirmDialog`, and a create form with code, percentage and
an optional date input). A partial date is refused with a translated field message; only a genuinely
empty control means no expiry. Submission reads the date control's current value and `validity.badInput`
again, because partial native date edits can leave the value empty without firing React's `onChange`.
A missing phone or week is explained in one warning. The status card also says how customers pay, for both
roles, and tells OWNER that the platform sets it. OWNER's page starts with a row of jump buttons
(hours, scheduled pickup, delivery, coupons) that scroll to a card and focus it without adding
a history entry. The jump accounts for the current banner height. STAFF have no jump buttons.
Invalid phone numbers, hours and coupon fields receive focus, with hour errors by the relevant day.
The hours and delivery cards show a summary until their edit button opens the form. Consecutive
days with the same slots share a line (`hourRuns`), and
delivery shows its bands as a table with their minimum orders and free-delivery thresholds. A save or Cancel
(which discards the draft) folds the form again and returns focus to the edit button. Each card shows
its own saved or failed result beside the button that sent it; editing the card again clears a saved result (a failure stays until
the next attempt), so "saved" never stands beside unsaved changes. The page top keeps only read
errors.
The hours editor picks each time from a menu of quarter hours in 24-hour form (`OPENING_MINUTES`,
00:00–23:45, and `CLOSING_MINUTES`, 00:15–24:00), never a native time input, whose AM/PM display
follows the device; the status card also writes a slot or pause ending at midnight as 24:00
(`formatClosingTime`, `formatWeekdayClosingTime`). Each day with slots offers "Copy to other days":
a dialog ticks every other day by default and replaces the ticked days' slots in the draft
(`copyDay`), which the owner still saves. The query key is
`["online-settings", restaurantId, userId]`; the visible page rereads it every 60 seconds because
slots and pauses change with the clock. Local form edits survive background refreshes until saved or
discarded.

## Verification entry points

- `RestaurantServicesTests`: service and link validation, open work (including expired, rejected and
  waiting requests and ACTIVE online sessions), the dine-in gate and the race with opening a table.
- `ApplicationDbContextTests`: channel and request check constraints and the cascade of hours, counters
  and requests (accepted ones with their sessions) on restaurant deletion; `OrderLineSnapshotTests`:
  the snapshot field correspondence and the `lines` JSON round trip; `ApiEnumTests`: multi-word enum
  text such as `DINE_IN`.
- `OnlineScheduleTests`: slot boundaries, adjacent slots, `nextOpensAt`, DST gap and repeated hour,
  end of day, pickup candidates and the availability order, including `BUSY` last; outside the hours
  `SCHEDULED_ONLY` only with scheduled pickup on and a time to offer, the notice counted from the
  opening, and `DecideBy` waiting for the next opening at most six days ahead.
- `OnlinePickupTests`: accepted reservations hold outside the kitchen until preparation, the request
  keeps its selected pickup time, and cancellation before preparation voids the bill at zero; outside
  the hours the bootstrap's `SCHEDULED_ONLY` and `confirmBy`, an immediate order refused, a booking
  waiting until ten past opening and accepted before it, and a pause closing bookings.
- `OnlineOrderingTests`: bootstrap statuses and unknown links; numbers per local business date without
  gaps; repeats (also concurrent) returning the stored result; hour boundaries, summer time, a lapsing
  pause and every gate code; delivery only while its switch is on (address and notes stored, a repeat
  still answered after turning it off, pickup unaffected); an unquoted delivery held to the lowest
  band's minimum after the coupon and to none when a band has none; input validation and CSRF; `MENU_CHANGED` and option snapshots; the cap
  counting only waiting requests (twenty expired ones never block); the rate limit; recovery scoped to
  the restaurant; every status-page phase without private fields; and the race between a submission
  and switching online ordering off (`LockGate`).
- `OnlineCouponTests`: OWNER-only coupon creation (normalized codes, per-restaurant uniqueness,
  validation, the inclusive last day in the restaurant's zone), idempotent deletion scoped to the
  restaurant, the 50-coupon limit, `ONLINE_NOT_OFFERED` and the coupon check constraints; the coupon
  check (case-insensitive, per restaurant, expiry, rate limit); submissions snapshotting the coupon, the
  status page discount, a repeat answered after the coupon's deletion, and `COUPON_INVALID` for unknown,
  expired or re-created codes without using a number; the pending, active, bill, status and history
  amounts through acceptance, a cancellation (rounding down), PAID, the fee correction and a fully
  cancelled delivery voided at zero.
- `OnlineSettingsTests`: OWNER-only phone, hours and delivery (trimmed notes, blank as null, 500
  characters, notes kept when off; per-band minimums and thresholds read back, a threshold equal to or
  below its band's minimum refused, both amounts required on every band, the old top-level minimum
  refused, eight bands saved and nine refused), validation, whole-week replacement, both pauses
  lapsing with `TestClock.Set`, `ONLINE_CLOSED`, `ONLINE_NOT_OFFERED`, `SUSPENDED`, the database
  constraints and the cascade on restaurant deletion.
- `OnlinePaymentTests`: the payment rules for every mode, the prepay switch and unquoted delivery,
  `PAYMENT_METHOD_NOT_ALLOWED` after the duplicate check; the payment page's parameters (amount,
  line, locale, URLs, expiry, idempotency key) and no push on submission; the return check recording
  the hold once with one paid push and its TTL, repeats changing nothing, the pending order by expiry;
  a booking's hold recorded outside the hours waiting for the opening, with `pickupAt` in its push;
  verification across expiry, a delayed webhook racing settlement, the status link lifetime,
  a hold learned too late and a confirmed unpaid page never reaching staff, a page that
  cannot be created (503, kept for a retry that gets the same page) and `failed_at` set and cleared;
  awaiting payment taking no browser slot but keeping online ordering on.
- `OnlinePaymentCaptureTests`: acceptance capturing once before the order (a coupon and a quoted
  delivery fee in the captured total, the bill's `payment`, the active list's `paidCents`, the status
  page's `captured`), offline acceptance never calling Stripe, a Stripe outage and a revoked key
  answering `ONLINE_PAYMENT_CAPTURE_FAILED` with the request still waiting and `failed_at` set then
  cleared, recovery after a lost response even after the idempotency key expires, manual captures,
  refunds before a retry, competing acceptances, refusals before the capture (minutes,
  suspended, expired) never capturing, a capture refused under the locks accepted later without
  capturing twice, a rejection or expiry during the capture creating no order, and
  `SESSION_PREPAID` for a prepaid delivery's fee.
- `StripeSettlementTests`: rejected and expired holds released once each with `cancel:` keys and a
  second round calling nothing; unpaid requests settled from their pages (no page without a call, an
  expired page at once, an open one in a later round) and a late webhook on a settled request
  recording nothing; holds whose notice was lost recorded first, the late one released next round
  and the one within its ten minutes left waiting for staff; a capture whose order was never created
  refunded in full after a Stripe outage, the status page going from "will be refunded" to
  "refunded", and no key, ID or amount in the logs; an acceptance holding the request row making the
  settlement wait, then neither release nor refund; every closure refunding the payment less the
  final bill (PAID and NO_SHOW with and without a cancelled dish, VOIDED) with `refund:` keys, history
  and the status page; a cancelled prepaid reservation refunded in full; lost cancel and refund
  answers and a dashboard refund never paying twice; a refused key skipping only its restaurant until
  it works again, with `failed_at` set and cleared; the hosted worker woken by a rejection and a
  closure.
- `PendingPaymentsTests`: disconnecting refused by an unpaid page, a hold, a rejected hold not yet
  released, an open prepaid order and a refund due, then allowed once settled (a request whose page
  was never created never blocks it); a replacement key of another account refused after reading the
  page, then the payment intent, and one of the same account accepted, capturing and, after the old key
  was revoked, letting the settlement release a hold, with no key, account or ID in the logs; a page
  stored during a replacement refusing it once and removing its webhook; a page created while the key
  was replaced or disconnected neither stored nor offered, and a repeat paying with the new key;
  deletion refused while suspended with an open prepaid order and a refund due, then cascading.
- `StripeWebhookTests`: a signed completion recorded once, repeats and ignored events answering 204;
  missing, malformed, foreign, changed, old and future signatures and restaurants without a connection
  refused; pages still open, short or uncapturable holds writing nothing and a Stripe outage answering
  503 until it recovers; the development secret only for connections without their own and refused in
  Production; logs free of keys, secrets, signatures, payment pages, tokens, names and amounts.
- `PaymentSettingsTests`: the default `OFFLINE_ONLY`, OWNER-only writes, `STRIPE_NOT_CONNECTED` for
  online choices without a connection, mode and field validation, all three modes once connected and
  `ONLINE_NOT_OFFERED`; `StripeConnectionTests` covers disconnecting back to `OFFLINE_ONLY`.
- `OnlineStaffTests`: the pending list (only waiting requests, oldest first, expiry at `expires_at`,
  other restaurants hidden, server time), the not-accepted list (expired and rejected requests of the
  last 24 hours, newest first, without accepted, unpaid, older, waiting or other restaurants' ones), acceptance creating the session, order and items at the
  acceptance time with options and allergens, the kitchen ticket and watermark, the expiry boundary,
  invalid minutes, `SERVICE_SUSPENDED`, pause/hours/sold-out ignored, repeats
  and foreign IDs, rejection reasons, accept/reject races (exactly one wins), acceptance racing dish
  deletion (`LockGate`), and an accepted order through ready, pass, checkout, VOIDED, the EMPTY refusal,
  the active sessions list and history; `NO_SHOW` (OWNER only, online only, PAID's conditions,
  repeat, closure stamping, status page and history filter); delivery acceptance (fee required, 0
  allowed, overflow, delivery times, pickup without a fee, the delivery switch ignored, `OUT_OF_RANGE`,
  `BELOW_MIN_ORDER` for delivery only and shown on the status page and the not-accepted list)
  and the delivery bill (fee in PAID and NO_SHOW totals and history, a fully cancelled delivery voided
  at zero) and the OWNER fee correction (version, `SESSION_NOT_DELIVERY`, unchanged fee, overflow,
  a frozen checkout after a change, closed sessions).
- `PushSubscriptionTests`: key derivation against RFC 8291's example key and invalid configuration,
  startup with half the configuration, push off, device validation and the accepted push services,
  the endpoint upsert moving between accounts and restaurants, the 20-device cap counting only devices
  that still receive, scoped idempotent removal and the cascades.
- `OnlinePushTests` (a fake push service captures every request): only first submissions notify, every
  device of the restaurant and no other; the VAPID header verified against the public key, `TTL`,
  `Urgency` and `aes128gcm`, with the payload decrypted per RFC 8291 independently of the library; OWNER
  reset, own password change (and registering again), an inactive account, a pending password change
  and an expired sign-in stopping devices and deleting their rows; 404/410 deleting only that device;
  push off sending nothing; a booking's `pickupAt` and its TTL capped at a day; logout preventing later
  sends to that device; and logging at Trace exposing no endpoint, keys or payload. The tests also
  cover concurrent signing, reuse across staff and administrator sends, isolation by origin and
  refresh before expiry. `PushTargetTests` changes the credential version and advances the clock
  between cleanup and recipient selection for both senders.
- `PushLogoutTests` covers scoped and repeated removal,
  compatibility, validation, first-password/online-off access and a database deletion failure that
  preserves the cookie for manual retry.
- `OnlineOrderingTests` also covers the 30-day contact cleanup (strictly older, own restaurant only,
  rolled back with a rejected submission) and the status link's 24-hour limit after expiry, rejection
  and closure, while an active order keeps its link.
- `OnlineConcurrencyTests`: cross-midnight retries after commit or rollback; the cap across midnight
  and independent restaurant locks; rejection waiting past expiry; acceptance racing service disable
  (including expiry while waiting) and suspension, with both lock acquisition orders.
- Abuse protection: `OnlineAbuseTests` covers independent rate budgets, invalid attempts, cookies,
  concurrent browser/IP slots, recovery, number rollback and slot release.
- Frontend: `tests/online.test.ts` (phone, hours choices, week validation, banner, countdown on
  the server's clock and when it shows, progress, session labels), `tests/pwa.test.ts` (the booking's
  notification title), `tests/lib.test.ts` (`formatNearTime`), `tests/kitchen.test.ts` (shared freshness for writes
  and ringing), `tests/navigation.test.ts`,
  the `/r/{slug}` cases in `tests/public-menu.test.ts`, and `tests/online-order.test.ts` (cart key,
  checkout rules, the form outside the hours (`scheduledOnlyForm`), intent and restore, failure
  disposition including retries after an unknown result,
  remembered status link, every status-page state).
- At 320px and in landscape, check that the cart lines, delivery minimum, checkout fields and
  actions remain reachable. Open the privacy notice after filling in a delivery address and
  verify the address is still there when returning to the checkout tab. Check a paid request's
  header and scroll to both rejection actions. On a tablet, keep a table open while the pending
  banner appears and disappears and verify the staff order controls stay accessible.
- Manual: at 360px in zh, it and en, browse, choose options, check the form errors, place an order
  and follow it to the status page; open the privacy page; reopen the menu to see the order in
  progress; simulate a lost response (recovered by GET, one POST), a request that never arrived
  (manual retry resends it unchanged), a reload during an unknown result, and a retry rejected by a
  pause (the cart is freed); pause and check that the checkout stays closed. Press Enter in every
  field and check that it moves on and never submits. With a delivery cart below the minimum, use
  "Add dishes", add a dish and check out again: the form is kept and the shortfall updated. Ask for
  the fee of an address without a house number, with one, and beyond the bands, and tap again right
  after an answer. Use the back arrow, the system back and a reload on the checkout page, and the back
  gesture (an iPhone's edge swipe, the browser's back) with the cart or a dish's options open. Close
  the cart with system back during a delayed checkout read and verify that the cart remains editable
  after the read finishes. Pause and resume orders with checkout open, then disable delivery with
  an address filled in and check the explicit switch to pickup. Leave during an unresolved
  submission and verify that the original request remains available to recover. Staff side at 360px in zh,
  it and en: the banner and its tap hint on every staff page, the ringing continuing with the kitchen
  sound off, the tabs with Online last (and the menu on 首页 with dine-in on), the call and route
  buttons and the band cells, accept and reject (with the dialog), a lost accept response, the kitchen, pass, bills and
  history labels with a 30-character name, checkout of a pickup order, and closing one as not
  collected with the history filter. Keep a confirmation open while another device handles the
  request, the request expires or a preparation time becomes unavailable. Check that the dialog
  explains the change and sends no write.
  In an online-only store also check direct reservation acceptance, paused ordering,
  automatic closure, the History tab and a long delivery with a minimum shortfall at 360px and 1024×768. Simulate a
  declined capture separately from a lost response followed by a failed read.
