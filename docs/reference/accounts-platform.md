# Accounts and platform administration

Store pages use OWNER/STAFF accounts; platform pages use an independent administrator identity.
Guest authorization is described in [dining and ordering](dining-ordering.md). Restaurant fees have a
separate [subscription contract](restaurant-subscriptions.md).

## Identity and security

The default Browser authentication selector forwards by request path:

| Path              | Scheme   | Cookie                                      | Lifetime                             |
| ----------------- | -------- | ------------------------------------------- | ------------------------------------ |
| `/api/platform/*` | Platform | `TavoloFlow.Platform`, Path `/api/platform` | Fixed 30-day persistent ticket       |
| `/api/public/*`   | Guest    | `TavoloFlow.Guest`, Path `/api/public`      | Fixed 12-hour browser-session ticket |
| Other paths       | Store    | `TavoloFlow.Store`, Path `/`                | Fixed 30-day persistent ticket       |

None uses sliding renewal. Cookies are HttpOnly and SameSite=Lax, without a Domain attribute; production
requires Secure, while Development follows the request scheme. All three identities can coexist.
Store and platform principals are checked against active state and credential version on each request.
Guest operations validate the bound visit against current business state. Platform identity does not
grant store permissions.

The production and demo proxies serve the application as a top-level page. Their response headers
deny framing and MIME sniffing, prevent document base changes and embedded objects, and limit
referrers to the origin so QR and order-status paths stay out of request headers.

Every controller write, including login, needs `X-CSRF-TOKEN`. Fetch a fresh token from that identity's
CSRF endpoint before writing. Additional data binds even anonymous tokens to Store, Platform or Guest.
The CSRF cookie is HttpOnly and SameSite=Strict. A token from another scope cannot authorize the write.
Responses use `Cache-Control: no-store`.

Store business endpoints require the first password change to be complete. Only self-account
operations use the weaker StoreAccount policy. OWNER satisfies staff permissions; both tenant and
role come from `CurrentAccount`, never from the request body. Platform administration uses
`CurrentPlatformAccount` instead.

Passwords accept 6–128 characters, including six digits, and cannot be all whitespace. Passwords are
not trimmed; a new password must differ from the current one. Usernames are trimmed and lowercased,
with a maximum of 50 characters. If PostgreSQL casing rules reject a normalized store username,
creation returns `VALIDATION_FAILED` and rolls back the restaurant and both accounts.
PasswordHasher stores one-way hashes. Password changes update the
hash, first-change flag and credential version in one conditional statement, then issue a new cookie.
Concurrent changes against one version have at most one winner. Other devices' old tickets fail on
their next request. Logout removes the current browser's cookie after revoking its supplied push
endpoint; there is no device-session table. Store and platform push writes reject null characters
in endpoints, including removals during logout. Invalid input leaves the sign-in intact.
Lock-screen push devices (`push_subscriptions`) record the credential version and sign-in expiry that
registered them, so a password change, reset or deactivation stops their notifications without any
credential write touching them; see [online ordering](online-ordering.md#lock-screen-push).

Store logout accepts an optional nullable `pushEndpoint` of at most 2048 characters; `{}` remains
compatible. Unknown fields are rejected. The endpoint is removed only inside the current restaurant,
before the cookie is cleared, even before the first password change or with online ordering/push off.
Missing rows are harmless. A deletion failure returns an error and leaves the cookie in place.
The client logs out without an endpoint when the Service Worker API, staff worker registration or
PushManager is absent. Actual failures while looking up the registration or reading its subscription
fail logout and keep the user signed in.
Notifications already handed to a push service may still arrive. Legacy clients sending `{}` have only
the original cookie logout behavior and should reload to use the coordinated device revocation.

## Account APIs

| Method and path                           | Input                                  | Result                           |
| ----------------------------------------- | -------------------------------------- | -------------------------------- |
| `GET /api/auth/csrf`                      | Anonymous or current Store identity    | `{ token }`                      |
| `POST /api/auth/login`                    | `{ username, password }`               | Store identity and cookie        |
| `GET /api/auth/me`                        | Store cookie                           | Store identity                   |
| `POST /api/auth/change-password`          | `{ currentPassword, newPassword }`     | Store identity and new cookie    |
| `POST /api/auth/logout`                   | `{ pushEndpoint? }`                       | 204                              |
| `GET /api/platform/auth/csrf`             | Anonymous or current Platform identity | `{ token }`                      |
| `POST /api/platform/auth/login`           | `{ username, password }`               | Platform identity and cookie     |
| `GET /api/platform/auth/me`               | Platform cookie                        | Platform identity                |
| `POST /api/platform/auth/change-password` | `{ currentPassword, newPassword }`     | Platform identity and new cookie |
| `POST /api/platform/auth/logout`          | Optional `{ pushEndpoint }`            | 204                              |

Store identity contains `userId`, `username`, `role`, `restaurantId`, `restaurantName`,
`restaurantTheme`, `services: { dineIn, online }` and `mustChangePassword`. `services` decides the store
navigation; a platform change reaches open pages at their next identity refresh. Platform identity contains `userId`, `username` and
`role: PLATFORM_ADMIN`. Neither contains hashes, tickets, guest codes or subscription/contact data.

Without QR dine-in both roles use Orders, Menu and Manage. The staff entry, Kitchen and Bill
redirect to Orders. Manage (`/staff/manage`) hosts account, device and management controls without
the Now tiles. OWNER and STAFF can read the entire restaurant history in all modes,
including totals, contact details while retained and payment/refund information. Fee corrections,
no-show and owner settings remain OWNER-only.
With QR dine-in, Manage redirects to Home.

With QR dine-in the store home page (首页) is titled with `restaurantName` and the role. Its "Now" section has one tile
per service the restaurant offers: tables in use (dine-in, from the floor read), orders waiting for the
kitchen (`pendingCount` of `GET /api/staff/orders?status=NEW&limit=1`) and online requests to accept
(online ordering, from the pending list, in the warning colour while any wait). OWNER also sees the number of bills
ready to close across all channels, including prepaid orders. Home polls the same active sessions
as Bill every 30 seconds while visible and online. Both use `canSettle`, excluding empty and fully
cancelled visits and anything with NEW lines. Four tiles form two rows on a phone. Each tile opens its
page and shows "–", never 0, while its number cannot be read. The management entries and the account
card (username, language, password and sign-out) follow. Entry descriptions reflect the signed-in
role. For example, STAFF can check table status while OWNER can also manage tables and QR codes.
Saved links to owner-only pages offer STAFF a way back to Home or, in online-only restaurants,
Manage. Disabled service pages link to `/staff`, which opens Home or Orders.

Errors share `{ code, message, requestId, errors? }`:

| HTTP/code                                               | Meaning                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| 400 `VALIDATION_FAILED` / `CSRF_VALIDATION_FAILED`      | Invalid input or wrong/expired CSRF token                          |
| 400 `CURRENT_PASSWORD_INCORRECT` / `PASSWORD_UNCHANGED` | Correct the password form                                          |
| 401 `INVALID_CREDENTIALS`                               | Same response for absent, inactive and incorrect-password accounts |
| 401 `UNAUTHENTICATED`                                   | Sign in again                                                      |
| 403 `PASSWORD_CHANGE_REQUIRED` / `FORBIDDEN`            | First change required or insufficient role                         |
| 409 `CREDENTIALS_CHANGED`                               | The current caller's credentials changed; sign in again            |
| 429 `RATE_LIMITED`                                      | Wait for `Retry-After`                                             |

Store limits default to 30 logins/IP/minute, 10/normalized username/five minutes and 5 password
changes/account/minute under `AccountRateLimits`. Platform has its own instance/configuration under
`PlatformRateLimits`. Counts include successful attempts, reset on process restart and are not a
distributed limiter.

## Initialization and account recovery

Apply migrations explicitly before maintenance commands. The [root README](../../README.md) has the
quick start; the full [local development guide](../en/local-development.md) has the details. Normal API startup
does not seed accounts or apply migrations.

### Platform bootstrap

Configure `PlatformBootstrap:Username` and `PlatformBootstrap:Password` through local user secrets or
environment variables, then run from the repository root:

```bash
dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-platform-admin
```

The command creates the first platform administrator and exits. Repeating it preserves existing
credentials and active state. Password recovery uses `--reset-platform-password` with the existing
username; it invalidates old credentials without enabling an inactive account. These two commands
also support Production, using the configured production environment; follow the
[self-hosting guide](../en/self-hosting.md) there. There is no anonymous HTTP bootstrap endpoint.
Do not put actual passwords in application arguments, Git or shared terminal output.

### Development store accounts

For a native development database, configure these user-secret keys (or their double-underscore
environment-variable equivalents):

| Key                              | Example or requirement            |
| -------------------------------- | --------------------------------- |
| `DevelopmentSeed:RestaurantId`   | A chosen non-empty UUID           |
| `DevelopmentSeed:RestaurantName` | Your development restaurant name  |
| `DevelopmentSeed:Owner:Username` | `dev.owner`                       |
| `DevelopmentSeed:Owner:Password` | Your local password               |
| `DevelopmentSeed:Staff:Username` | `dev.staff`, different from OWNER |
| `DevelopmentSeed:Staff:Password` | Your local password               |

```bash
dotnet run --project backend/TavoloFlow.Api --launch-profile http -- --seed-dev-accounts
```

This Development-only command writes the restaurant/accounts atomically and exits. It creates a
SUSPENDED restaurant with ordering off and first password change required. Matching restaurant/name/
account ownership on a repeat preserves all existing data, including changed passwords and service
state. Conflicting or incomplete data fails without overwriting it. Use the platform UI to activate
the restaurant, then enable ordering in Floor; direct database edits are not the normal setup path.
For a prepared empty environment, the Docker demo is simpler.

## Restaurant administration APIs

All paths below require Platform except the two OWNER staff endpoints. Management DTOs reject unknown
fields. Temporary passwords appear only in successful create/reset responses, never read responses.

| Method and path                                                     | Input / result                                                                                                                                                           |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/platform/restaurants`                                     | `search`, `status`, `subscriptionStatus`, `sort`, `page`, `pageSize` → `{ items, totalCount, page, pageSize }`                                                           |
| `POST /api/platform/restaurants`                                    | Client-chosen `id`, name/language, distinct OWNER/STAFF usernames and optional settings → 201 `{ restaurant, credentials }`                                              |
| `GET /api/platform/restaurants/{id}`                                | `{ restaurant, accounts }`, including account credential versions                                                                                                        |
| `PATCH /api/platform/restaurants/{id}/service-status`               | `{ status }`, `ACTIVE` or `SUSPENDED` → restaurant summary                                                                                                               |
| `PATCH /api/platform/restaurants/{id}/google-maps-url`              | `{ googleMapsUrl }`, blank clears → restaurant summary                                                                                                                   |
| `PATCH /api/platform/restaurants/{id}/join-code-required`           | `{ joinCodeRequired }` → restaurant summary                                                                                                                              |
| `PATCH /api/platform/restaurants/{id}/theme`                        | `{ theme }` → restaurant summary                                                                                                                                         |
| `PATCH /api/platform/restaurants/{id}/holidays`                     | `{ holidays }`, any of the four codes, empty for none → restaurant summary with every holiday's dates                                                                    |
| `PATCH /api/platform/restaurants/{id}/default-language`             | `{ defaultLanguage }`, `zh`, `it` or `en` → restaurant summary                                                                                                           |
| `PATCH /api/platform/restaurants/{id}/delivery-origin`              | `{ originLat, originLng }`, both or neither; not cleared while delivery is on → restaurant summary                                                                       |
| `PUT /api/platform/restaurants/{id}/payment`                        | `{ mode, prepayScheduledPickup }` → restaurant summary; online choices need a Stripe connection                                                                          |
| `PATCH /api/platform/restaurants/{id}/services`                     | `{ dineIn, online }`, both required → restaurant summary                                                                                                                 |
| `PATCH /api/platform/restaurants/{id}/slug`                         | `{ slug }`, required, never cleared → restaurant summary                                                                                                                 |
| `PUT /api/platform/restaurants/{id}/stripe`                         | `{ restrictedKey }` → `{ testMode, last4, webhook, connectedAt, failedAt }`; while payments are pending, only a key of the same Stripe account (`PAYMENTS_PENDING`, 409) |
| `DELETE /api/platform/restaurants/{id}/stripe`                      | Idempotent → 204; resets the payment mode to `OFFLINE_ONLY`; `PAYMENTS_PENDING` (409) while payments are pending                                                         |
| `PATCH /api/platform/restaurants/{id}/users/{userId}/active`        | `{ isActive, expectedCredentialVersion }` → managed account                                                                                                              |
| `POST /api/platform/restaurants/{id}/users/{userId}/reset-password` | `{ expectedCredentialVersion }` → `{ account, temporaryPassword }`                                                                                                       |
| `DELETE /api/platform/restaurants/{id}`                             | SUSPENDED without pending payments → 204; otherwise `RESTAURANT_NOT_SUSPENDED` or `PAYMENTS_PENDING` (409)                                                               |
| `GET /api/owner/staff`                                              | Trusted owner's restaurant → managed STAFF account                                                                                                                       |
| `POST /api/owner/staff/reset-password`                              | `{ expectedCredentialVersion }` → temporary STAFF credentials                                                                                                            |

List paging defaults to 20, at most 100 per page; `status` is ACTIVE/SUSPENDED. Name search uses a
substring. Subscription filters and expiry sorting are described in
[subscriptions](restaurant-subscriptions.md). Default order is newest creation/ID first. The list page
keeps its filters and page in the URL search, so returning from a restaurant restores them; restaurants
are created on their own page, `/platform/restaurants/new`.

Creation atomically saves the client-selected UUID, SUSPENDED restaurant, EUR/Europe/Rome defaults,
ordering off and both accounts. It requires `services: { dineIn, online }` (at least one on) and takes
`slug`, required when online ordering is on. Optional settings include `googleMapsUrl`, `joinCodeRequired` (true),
`theme` (TERRACOTTA), `ownerContact`, `defaultMonthlyFeeCents` and `initialPeriod`. Initial period/payment
creation shares the transaction. Existing UUIDs return `RESTAURANT_EXISTS`; unique-key races can return
`CREATE_CONFLICT`, with no partial restaurant; a taken online link returns `SLUG_CONFLICT`.

Suspending takes restaurant UPDATE and turns ordering off, coordinating with opening/joining/ordering.
Restoring ACTIVE leaves ordering off. Suspension does not disable accounts or prevent existing kitchen
work and bill closure. Account reset preserves active state; actual active-state changes increment the
credential version. Target-version conflicts are `ACCOUNT_CHANGED`, not a current-caller auth failure.

Permanent deletion runs in one transaction: it locks the restaurant UPDATE, requires SUSPENDED, refuses
[pending payments](#pending-payments) and deletes. Status writes take the same lock, so a concurrent
reactivation cannot slip in. PostgreSQL cascades all tenant data, including photos, subscriptions,
active visits and unpaid/closed bills. Active visits do not block it; the platform cannot close bills
itself. Missing/repeated deletion returns `RESTAURANT_NOT_FOUND` (404); an active restaurant returns
`RESTAURANT_NOT_SUSPENDED` (409), checked before `PAYMENTS_PENDING` (409).
The UI requires the typed restaurant name in a confirmation dialog that lists the consequences. The
application logs actor, restaurant ID and name; backup copies remain until normal backup retention
removes them. The deletion reads the Stripe connection under the restaurant lock before it cascades.
After commit, the controller attempts to remove that connection's webhook from Stripe.

## Presentation settings

Changes to the theme, holidays, map URL, join-code requirement, menu language and online link each
change one column and return the restaurant snapshot taken under the same transaction lock. The response reflects that
write even if another administrator changes the same setting immediately afterwards.

Only the platform sets a restaurant theme: TERRACOTTA, LACQUER, INDIGO, INK or TARO. The update changes
only that field, sends the target value and needs no confirmation. Themes set the brand colors (main
action, selected state, focus ring) for signed-in staff and customer pages. The shared banner on the QR
menu, online menu, order status and privacy pages has a theme-specific gradient and pattern, and its
buttons take a theme-specific fill. Platform theme choices preview the same banner styles. All themes
share the neutral surfaces and text, state colors, fonts, radius and layout. `restaurantTheme` in
store identity and `restaurant.theme` in public bootstrap feed `useDocumentTheme` on `<html>`,
including portals. Sign-in, first password change and platform pages use the default palette.

The platform also chooses which holidays decorate a restaurant's two customer menus: `CHRISTMAS` and
`EASTER` by default, `LUNAR_NEW_YEAR` and `HALLOWEEN` on request. `PATCH …/holidays` replaces the whole
list (required; empty turns every decoration off; repeated codes are ignored and unknown ones are
`VALIDATION_FAILED`) without confirmation, like the theme. Decorations appear and end by themselves on
the [holiday dates](menu-tables.md#holiday-decorations). The restaurant detail and the write's answer
carry `holidays: [{ holiday, enabled, startsOn, endsOn }]`, all four in a fixed order with the season
that is running or comes next; list and other write summaries return null. The new-restaurant form does
not ask: a new restaurant starts with the defaults.

The optional map URL is platform-only and reserved for a future public restaurant list. It must be an
HTTPS Google Maps link (`maps.app.goo.gl`, `maps.google.*`, or `google.*/maps`), at most 2048 characters.
Creation and updates store the scheme as `https://` and preserve the case of the share code and query.
Store, guest and subscription responses do not expose it. Map, theme and holiday writes leave the
subscription version unchanged. The join-code switch is also a single-field target-value update, but
uses the confirmation dialog and waits for guest joins' restaurant SHARE locks. It preserves existing
guest grants.

## Services and online link

The platform turns QR dine-in and online ordering on per restaurant. The summary returns
`services: { dineIn, online }` and `slug`. Defaults are dine-in on, online off and no link; the database
keeps at least one service on (`ck_restaurant_services`) and a link whenever online is on
(`ck_restaurant_online_slug`).

| Rule             | Contract                                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Services write   | Both target values; takes restaurant UPDATE, so it waits for opening/joining/ordering SHARE locks. An ACTIVE online session blocks changes to dine-in while online stays enabled (409 `SERVICE_HAS_OPEN_WORK`), including future pickups. Undecided requests may follow the new mode                                               |
| Open work        | Turning dine-in off while an ACTIVE dine-in session exists, or online off while a request is undecided (waiting for staff or awaiting its online payment) or an online session is ACTIVE, returns `SERVICE_HAS_OPEN_WORK` (409) |
| Invalid services | Both off, a missing value or online without a link returns `VALIDATION_FAILED`                                                                                                       |
| Link format      | 3–40 lowercase letters, digits and hyphens, no hyphen at either end (`InputRules.IsSlug`, `ck_restaurant_slug`); otherwise `VALIDATION_FAILED`                                       |
| Link uniqueness  | Global (`uq_restaurant_slug`); a taken link returns `SLUG_CONFLICT` (409) on creation or change                                                                                      |
| Link change      | Single-column update; the old `/r/{slug}` and its printed QR codes stop working at once, table QR codes stay valid. The link is never cleared, so turning online back on restores it |
| Accepting orders | `ordering_enabled` belongs to dine-in only; the services write leaves it untouched                                                                                                   |

Changing the online link takes the restaurant UPDATE lock. A request still awaiting a card
hold blocks a different link with `SLUG_CHANGE_PAYMENT_PENDING` (409), even if the payment page
ID has yet to be saved. Each request stops blocking the change on authorization or at the end of
its 35-minute payment window. Saving the current link and editing other settings remain possible.

An expired payment window allows the platform to turn online ordering off. If a hold is discovered
while the service is off, it stays expired for [settlement](online-ordering.md#online-payment).

The restaurant's own online settings (public phone, hours, pause, delivery bands and coupons) are in
[online ordering](online-ordering.md). Both writes log the actor, use the usual management pending marker and sit behind the
management confirmation dialog, which spells out the consequences. Without dine-in, opening, guest joining,
guest code reads and QR orders return `DINE_IN_NOT_OFFERED` (409), and so does turning accepting-orders
on; see [dining and ordering](dining-ordering.md). Store navigation drops Floor and Tables, and those
pages show a "service not offered" state for saved links.

## Settings set by the platform

Three restaurant settings that owners rarely change and easily get wrong are set only by the platform,
from the detail page. Each write logs the actor and the restaurant (never coordinates), returns the
restaurant summary and uses the usual management pending marker (`language`, `origin`, `payment`). The
summary returns `deliveryOrigin { lat, lng } | null` and `payment { mode, prepayScheduledPickup }`; the
detail read alone adds `delivery { enabled, autoQuote }`, which the payment form's warning needs.

| Setting           | Contract                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Menu language     | `PATCH …/default-language` `{ defaultLanguage }`: a single-column update like the theme (`VALIDATION_FAILED` outside `zh`/`it`/`en`), in the appearance section without confirmation; see [menu and tables](menu-tables.md) |
| Delivery location | `PATCH …/delivery-origin` `{ originLat, originLng }`: both or neither through `OnlineDelivery.Origin`, under restaurant UPDATE; clearing while delivery is on is `VALIDATION_FAILED`; allowed without online ordering. Pasted below the online link without confirmation and parsed by `parseOrigin` |
| Customer payment  | `PUT …/payment` `{ mode, prepayScheduledPickup }`: restaurant UPDATE, `ONLINE_NOT_OFFERED` without online ordering, `STRIPE_NOT_CONNECTED` for online choices without a connection; in the Online payment section behind the management confirmation; see [online ordering](online-ordering.md#payment-mode) |

Store pages only show the results: the menu's language order, the delivery card's location line and
the status card's payment line.

## Stripe connection

Online payment (design §17 of `docs/zh-CN/online-ordering-design.md`) charges through each restaurant's
own Stripe account. Only the platform connects one, by pasting a restricted key that the restaurant
created in its Stripe dashboard with Write on Checkout Sessions, Payment Intents, Charges and Refunds
and Webhook Endpoints, and None on everything else. Write includes read. The detail summary returns
`stripe` (null when not connected), the list never does, and no response ever contains the key.

| Rule             | Contract                                                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Key format       | Trimmed `^rk_(live\|test)_[A-Za-z0-9]{24,247}$` (`StripeKeys`, repeated by the page's `isRestrictedKey`); secret (`sk_`) and publishable keys fail with `VALIDATION_FAILED` on `restrictedKey` before Stripe is called        |
| Test mode        | Decided by the prefix: `rk_test_` (sandboxes too) takes only Stripe test cards                                                                                                                                                |
| Permissions      | Four write probes with deliberately invalid parameters, run in parallel outside any transaction; Stripe checks permissions before parameters, so 400/404 means granted and 403 missing, and the probes create nothing         |
| Errors           | 401 `STRIPE_KEY_REJECTED` (400); missing writes `STRIPE_PERMISSIONS_MISSING` (400, `missing` in setup order); timeouts, 429, 5xx and other refusals `STRIPE_UNAVAILABLE` (503). All come before anything is stored            |
| Webhook          | Created only when `Stripe:PublicOrigin` is HTTPS, at `{origin}/api/webhooks/stripe/{restaurantId}`, for `checkout.session.completed`, with the pinned API version; its signing secret comes only from the create response     |
| Storage          | Restaurant UPDATE lock, then one `stripe_accounts` row: the key and signing secret under restaurant-bound Data Protection purposes, `key_last4`, `test_mode`, the webhook ID, `connected_at`; reconnecting clears `failed_at` |
| Clean-up         | After the commit, best effort: the previous key deletes its own webhook (it may be another Stripe account), then the new key deletes this restaurant's other webhooks at the same URL; a failed commit deletes the new one    |
| Disconnect       | Restaurant UPDATE lock, deletes the row and resets `payment_mode` to `OFFLINE_ONLY` in one transaction, then deletes the webhook; a key that no longer decrypts still disconnects and leaves the webhook in Stripe            |
| Pending payments | Disconnecting returns `PAYMENTS_PENDING` (409) under the lock; replacing needs a key of the same Stripe account ([pending payments](#pending-payments))                                                                       |

In the single API process, requests to connect or replace a key run one at a time per restaurant
from the account check through webhook cleanup. This keeps a cleanup from deleting a concurrent replacement's webhook.
The permission checks can run concurrently. No database transaction spans a Stripe call.

Every Stripe call carries the restaurant's key as a per-request Bearer and `Stripe-Version:
2026-11-18.endive`, through the named `stripe` HttpClient (10-second timeout, no redirects, no
loggers). A failure logs one warning with the operation, restaurant, HTTP status and Stripe's error
type and code, never Stripe's message, which repeats the key's last four characters and the account ID.
Connections log the actor, restaurant, test mode and whether a webhook was created.

`Stripe:PublicOrigin` must be a bare HTTP(S) origin and HTTPS in Production, checked at startup. The
production Compose passes `https://${DOMAIN}` and needs no new `.env` variable; Development uses
`http://localhost:5173` and the demo `http://127.0.0.1:8080`, so local connections work without a
webhook (Stripe cannot reach localhost). Payments are then confirmed by the status page's return check
(and by the settlement, which records a hold whose notice never arrived); locally `stripe listen` forwards webhooks signed with
`Stripe:DevelopmentWebhookSecret`, which only connections without a stored secret accept
([online payment](online-ordering.md#online-payment)). A payment call that finds the key refused sets
`failedAt`; the next successful call clears it.

The restaurant page shows an "Online payment" section after the services. The key stays in component
state and the request closure only, never in a query or mutation cache or session storage, and clears
when the editor closes (including when another row's editor opens), the page hides, the device goes
offline or the connection succeeds. Connecting, replacing and disconnecting go through the confirmation
dialog and share the `stripe` management pending marker; because `STRIPE_UNAVAILABLE` precedes any
write, the page treats it as a definitive failure despite its 503 status. `PAYMENTS_PENDING` is a 409,
so it settles the write too; a refused key stays in the open editor. The disconnect and replace
confirmations say that pending payments refuse them, and a connected restaurant's deletion dialog adds
the same line.

### Pending payments

While the settlement ([online ordering](online-ordering.md#payment-settlement)) still has to release a
hold or make a refund, it needs the restaurant's Stripe account. `Payments/PendingPayments.cs` lists
those payments, each from a partial index of open rows:

- an online payment's request neither accepted nor settled whose payment page was stored: awaiting
  payment, held for staff, or rejected or expired and not yet released
  (`ix_online_requests_unsettled`);
- an ACTIVE session with `online_paid_cents` (`ix_dining_sessions_active`);
- a closed session whose `refund_due_cents` is positive and not yet refunded
  (`ix_dining_sessions_refund_due`).

A request whose payment page was never stored holds no money and keeps nothing: counting it would stop
a revoked key from being replaced, because every online-payment submission would then add one.

| Write          | Rule                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Disconnect     | Under the restaurant UPDATE lock, after the "not connected" no-op: `PAYMENTS_PENDING` (409). A key that no longer decrypts cannot be disconnected then, only replaced                                                                                                     |
| Replace        | After the permission probes and before the webhook, the new key reads one pending payment, its payment intent or else its page; Stripe's 404 for another account's object, or the other mode's, is `PAYMENTS_PENDING`. This read never marks the stored connection failed |
| Replace (lock) | Under the restaurant UPDATE lock, pending payments must have been checked against the connection still stored (same key ciphertext); otherwise `PAYMENTS_PENDING`, and the webhook just created is deleted                                                                |
| Delete         | Under the restaurant UPDATE lock, after the SUSPENDED check: `PAYMENTS_PENDING` (409)                                                                                                                                                                                     |

One read is enough because every pending payment comes from the stored connection: a payment page is
stored only under the restaurant's SHARE lock while the key that created it is still connected
(`StripeAccess.IsCurrentAsync`), otherwise the customer gets `ONLINE_PAYMENT_UNAVAILABLE` and paying
again uses the current key. A page stored between the check and the lock refuses the replacement once;
the platform retries and the new key then reads it. A suspended restaurant gains no new pending payment
(submissions and acceptance refuse it, and a page needs the SHARE lock), so deletion waits only for the
requests in flight to end and be released, the owner to close open prepaid orders (store pages keep
working while suspended) and Stripe to accept the refunds.

Known limits: a restaurant that closed or lost its Stripe account keeps its pending payments, the
connection and the restaurant until a future platform override; moving to another Stripe account, or
from a test key to a live one, waits until everything is settled, and the platform can choose offline
payment first so no new payment starts (a request awaiting payment ends within 35 minutes, and the
settlement releases it within a minute); a refund Stripe accepted and failed later is no longer pending
(see [payment settlement](online-ordering.md#payment-settlement)).

## Frontend state and unknown results

`AuthBoundary` observes the shared identity query; route loaders do not duplicate `/me`. Store query
keys include restaurant/account IDs. Platform uses its own identity, HTTP/CSRF helpers and `platform`
query prefix. Identity changes cancel and clear only the appropriate caches; unrelated guest/public
and other-identity state survives. A background network error is not proof of logout and preserves
forms; an actual auth rejection clears protected data.

Identity reads, login and password changes time out after 15 seconds.
Login, password changes and logout have no automatic retry or offline queue. Recheck identity after an
unknown result. Management operations save only scoped identifiers and expected versions before writes;
recovery uses GET. A missing create target does not prove an old request cannot arrive: an explicit
create retry uses the original UUID. A 404 for a non-create marker clears the missing target.
Reset recovery can observe a new version, but cannot retrieve a lost password or prove which actor
changed it. A fresh reset requires another human confirmation against the latest version.

Secret-bearing management writes use direct promises instead of Query/Mutation caches. Temporary
passwords stay in component memory and clear on hiding, navigation, identity change or dismissal.
Pages discard late results after lifecycle/identity changes. Subscription writes use a different
[version-based recovery policy](restaurant-subscriptions.md#dates-amounts-and-collection).

## Verification entry points

- Backend: [account tests](../../backend/TavoloFlow.Api.Tests/AccountTests.cs),
  [development seeder tests](../../backend/TavoloFlow.Api.Tests/DevelopmentAccountSeederTests.cs),
  [platform identity tests](../../backend/TavoloFlow.Api.Tests/PlatformAccountTests.cs),
  [management tests](../../backend/TavoloFlow.Api.Tests/PlatformManagementTests.cs),
  [Stripe connection tests](../../backend/TavoloFlow.Api.Tests/StripeConnectionTests.cs),
  [holiday tests](../../backend/TavoloFlow.Api.Tests/HolidaysTests.cs) and
  [pending payment tests](../../backend/TavoloFlow.Api.Tests/PendingPaymentsTests.cs), against
  the offline [fake Stripe](../../backend/TavoloFlow.Api.Tests/FakeStripeService.cs).
- Frontend: [platform recovery and Stripe key tests](../../frontend/tests/platform.test.ts),
  [language/query-scope tests](../../frontend/tests/lib.test.ts) and
  [theme tests](../../frontend/tests/theme.test.ts).
- Manual: log into Store and Platform in one browser; change/reset credentials from another device;
  drop create/reset responses and verify GET-only recovery; check deletion confirmation, two-tenant
  isolation and 360px forms in all languages.

Source entry points: [BrowserSecurity](../../backend/TavoloFlow.Api/Common/BrowserSecurity.cs),
[account contracts](../../backend/TavoloFlow.Api/Accounts/AccountContracts.cs),
[administration contracts](../../backend/TavoloFlow.Api/Platform/AdministrationContracts.cs) and
[RestaurantAdministration](../../backend/TavoloFlow.Api/Platform/RestaurantAdministration.cs).
