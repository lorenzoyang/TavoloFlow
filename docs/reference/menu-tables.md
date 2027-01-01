# Menu, tables and the public entrance

OWNER maintains menu content/photos, shared option groups and physical tables. STAFF reads both and
can change dish and option availability. Suspended restaurants can prepare their catalog without enabling guest ordering.
Guests browse `/q/{token}` anonymously; [joining and ordering](dining-ordering.md) add authorization.

## Menu APIs

Store APIs use the trusted `CurrentAccount.RestaurantId` and require the first password change.
Writes require Store CSRF; JSON DTOs reject unknown fields. Responses are `no-store` except a successful
public photo read.

| Method and path                                   | Role        | Success                                             |
| ------------------------------------------------- | ----------- | --------------------------------------------------- |
| `GET /api/staff/menu`                             | OWNER/STAFF | 200, complete menu without paging                   |
| `POST /api/owner/menu/categories`                 | OWNER       | 201, category                                       |
| `PUT /api/owner/menu/categories/{id}`             | OWNER       | 200, category                                       |
| `PUT /api/owner/menu/categories/order`            | OWNER       | 204                                                 |
| `PUT /api/owner/menu/categories/{categoryId}/items/order` | OWNER | 204                                            |
| `DELETE /api/owner/menu/categories/{id}`          | OWNER       | 204                                                 |
| `POST /api/owner/menu/items`                      | OWNER       | 201, item initially available                       |
| `PUT /api/owner/menu/items/{id}`                  | OWNER       | 200, item preserving availability/photo             |
| `DELETE /api/owner/menu/items/{id}`               | OWNER       | 204                                                 |
| `PATCH /api/staff/menu-items/{id}/availability`   | OWNER/STAFF | 200, item                                           |
| `POST /api/owner/menu/option-groups`              | OWNER       | 201, option group                                   |
| `PUT /api/owner/menu/option-groups/{id}`          | OWNER       | 200, option group preserving option availability    |
| `DELETE /api/owner/menu/option-groups/{id}`       | OWNER       | 204, options and dish links removed                 |
| `PUT /api/owner/menu/option-groups/order`         | OWNER       | 204                                                 |
| `PATCH /api/staff/menu-options/{id}/availability` | OWNER/STAFF | 200, option                                         |
| `PUT /api/owner/menu/items/{id}/image`            | OWNER       | 200, item with new `imageId`                        |
| `DELETE /api/owner/menu/items/{id}/image`         | OWNER       | 200, item with null `imageId`; repeat also succeeds |
| `GET /api/public/menu-images/{imageId}`           | Anonymous   | 200, `image/webp`                                   |

Menu response: `restaurantId`, `defaultLanguage`, `availableLanguages`, `categories`, `items`,
`optionGroups` and `allergens`. Categories sort by their restaurant-wide position, then ID; items follow
that category order, sorting by their category-local position and then item ID. Option groups sort by their
restaurant-wide position. Category response is `id/nameZh/nameIt/nameEn`. Items also carry
`categoryId`, `itemCode`, three descriptions, `priceCents`, nullable `salePriceCents`, `allergenCodes`,
`allergenReviewed`, `isAvailable`, nullable `imageId` and `optionGroupIds` (in group order). The QR and
online bootstraps return the same item fields.

Category input contains the three names. An item content request is:

```json
{
  "categoryId": "00000000-0000-4000-8000-000000000001",
  "itemCode": "M01",
  "nameZh": null,
  "nameIt": "Ramen di esempio",
  "nameEn": "Example ramen",
  "descriptionZh": null,
  "descriptionIt": null,
  "descriptionEn": "An example description, not ingredient advice.",
  "priceCents": 1250,
  "salePriceCents": null,
  "allergenCodes": ["GLUTEN", "SOY"],
  "allergenReviewed": true,
  "optionGroupIds": ["00000000-0000-4000-8000-000000000002"]
}
```

Use an actual category UUID and restaurant-reviewed ingredients/allergens. Item content input excludes
`isAvailable` and `imageId`. `optionGroupIds` is required and replaces the dish's option groups; send
an empty array for none.

`salePriceCents` puts the dish on sale. It is always sent: null charges `priceCents`, and a body
without the field is `VALIDATION_FAILED`, so a page loaded before sale prices existed cannot end a sale
by leaving it out. Otherwise it must be positive whole cents below `priceCents` (`VALIDATION_FAILED`
on `salePriceCents`, repeated by `ck_item_sale_price`). It is part of the content save, so it needs the allergen review like any price
change, and only OWNER sets it. There is no schedule: the owner clears it to end the sale. QR and online
orders charge the sale price plus the full option deltas (`OrderOptions.Resolve`); order snapshots keep
only the charged `unitPriceCents`, so kitchen, bills and history never see the regular price. Staff and
guest menus show the regular price struck through before the sale price (`DishPrice`). Availability uses `{ "isAvailable": false }`. This endpoint updates only its own setting.

## Content, language and concurrency

- Trim names, descriptions and item codes; blank optional values become null. Require at least one
  nonblank name. Category names allow 100 characters, item names 150 and codes 40. A description needs
  a name in the same language. Non-null codes are case-sensitive and unique per restaurant.
- Prices are integer cents in `1..9007199254740991`. Forms accept decimal strings with a dot or comma
  and up to two decimal places, without currency symbols or thousands separators. Do not calculate
  cents with `parseFloat(value) * 100`.
- Every item content save requires `allergenReviewed: true`, including sold-out items. Validate the 14
  supported application codes, deduplicate them and store canonical ordering. Old unreviewed data may
  be viewed or made unavailable, but restoring it requires OWNER review. An empty reviewed array means
  no declarable allergen was identified, not absence of cross-contact.
- Default language is a restaurant preference set only by the platform (`zh`, `it`, `en`; `PATCH
  /api/platform/restaurants/{id}/default-language`, see
  [accounts and platform](accounts-platform.md#settings-set-by-the-platform)), valid even for an empty
  menu or missing translation. Content edits, deletions and availability never repair or replace it.
- `availableLanguages` is read-only metadata derived from loaded category/item names, including empty
  categories and sold-out items. Descriptions do not add languages; the metadata does not constrain
  default or interface language choices.
- General name fallback is default → Italian → Chinese → English, deduplicated. A caller's selected
  language comes first; staff uses the device interface language. Descriptions follow the resolved
  name language and are omitted if absent there.

Menu reads use one Repeatable Read transaction for content/settings. Content and availability writes
lock restaurant UPDATE first, serializing menu changes and coordinating with ordering's restaurant
SHARE. Item deletion calls `CatalogDeletionService` directly: its own transaction takes restaurant
UPDATE then item UPDATE, clears historical links and deletes the item. Do not add an outer transaction.
Category deletion requires an empty category. All snapshots survive catalog deletion.

Category order is one restaurant-wide setting shared by the staff menu, QR menu and online menu in
every language. New categories append after the current maximum position; renaming preserves position,
and deletion may leave gaps. The migration backfills positions per restaurant in the previous ID order.
`PUT /api/owner/menu/categories/order` takes `{ "categoryIds": [...] }`: an exact permutation of every
current category ID (an empty array for an empty menu). Null, duplicate, missing, extra or foreign IDs
receive `409 CATEGORIES_CHANGED`, with no partial changes. The write uses the same restaurant UPDATE
lock as category creation/deletion, then assigns consecutive positions from zero in one transaction.
Positions are non-negative and need not be unique in the database. Repeating a target order is harmless;
concurrent reorderings of the same category set use last-write-wins. Category content requests cannot
set position. The OWNER's sorting list opens from "Manage categories" on the menu page, uses up/down
buttons and saves each move immediately; the "All dishes" filter stays first. After a conflict or
unknown result, reread and check before moving again; writes are not retried automatically.

Concurrent content saves use last-write-wins. A content save never overwrites availability, the photo
or default language. Category name edits also preserve position. Form snapshots survive background
refresh; drafts are not persisted on closing the form. Writes are not automatically retried or queued
offline. After an unknown result, reread and compare before resubmitting: category/item creation has
no idempotency key. A known successful write
followed by refresh failure is reported separately.

The category, dish and option group forms show the name (and a dish's description) in the menu's
default language at editor opening. Background refresh never remaps fields to another language.
The other two languages fold behind an "Other languages" button whose marks say
which already have a name. Folded inputs stay in the form and are always sent. The fold starts open
when only another language has a name, and opens itself when the server marks one of its fields. Each
option shows its default-language name beside its extra price, with its other names and allergens
folded the same way. A failed "at least one name" check therefore always lands on a visible field. The
allergen checklist shows compact names in two columns (three from `sm`); "What each allergen covers"
adds each description. The allergen review checkbox is unchanged.

## Menu page

The page serves its everyday task first: finding a dish and marking it sold out. One row holds the
search box and, for OWNER, "Add dish"; the category chips follow, with OWNER's "Manage categories" menu
beside them. The search finds dishes across every category by code or by name in any language, ignoring
case and accents (`searchDishes` in `features/menu/dish-search.ts`, shared with staff ordering);
choosing a category clears it.

Below the wide breakpoint the category row scrolls horizontally. Choosing a category brings it
to the centre as far as the row allows, instantly with reduced motion. The edges fade where more
categories are offscreen, except during keyboard focus. A long name truncates before its dish count.
A background refresh leaves the row where the user scrolled it. Wide screens wrap the chips.
The owner's outlined "Manage categories" button
stays beside the row and uses just its text on phones.

"Manage categories" holds the less frequent work: add a category, sort the categories, and sort the
dishes of, rename or delete the category the chips show. While they show all dishes, it says to choose
a category first.

Each dish is a compact card with its photo, name, code, price and allergens, plus its category while
the list mixes several. A label beside each switch shows availability. STAFF find it under the price
and OWNER on the action row with "Edit" and a "⋯" menu that deletes the dish. The editor header
identifies the dish, category or option group being edited, including the dish code when present.
Menu and table writes started from a card show their result there. When saving succeeds but the
subsequent read fails, a warning offers to refresh the list with a GET. An empty menu offers "Add category" first, then "Add dish".

## Dish order within a category

Each dish has a non-negative `menu_items.position` within its category. All menu readers use that
order in every language. The migration preserves the previous ID order separately for each restaurant
and category; demo imports assign positions in fixture order. Creating a dish or moving it to another
category appends after the destination's maximum position, under the restaurant UPDATE lock. Other
content edits preserve position. Deleting or moving a dish leaves gaps; readers show a continuous list.

`PUT /api/owner/menu/categories/{categoryId}/items/order` takes `{ "itemIds": [...] }`: every current
dish in this restaurant's category, including sold-out and unreviewed dishes. An existing empty category
accepts an empty array. Missing/foreign categories return `MENU_RESOURCE_NOT_FOUND` (404); null,
duplicate, missing, extra, foreign or other-category dish IDs return `CATEGORY_ITEMS_CHANGED` (409).
Validation and assignment of consecutive positions from zero happen inside one `MenuWrites` transaction.
Only position changes are tracked, with one `SaveChangesAsync` so EF batches the writes. No position
uniqueness constraint is needed. Repeating the same target is harmless; concurrent same-set reorderings
use last-write-wins. This endpoint changes no content, availability, photo or option links and needs
no allergen review. Content DTOs do not accept position.

OWNER selects a category with at least two dishes, then opens the dish-order form in the existing
editor sheet. The compact list shows names, prices and up/down controls. Moves edit an in-memory
snapshot; Save submits once, Cancel discards it, and background reads never replace the draft.
Submission disables editing/closing; success closes the sheet and refreshes the menu while keeping
the selected category. A successful save followed by failed refresh is reported separately.
The form uses the menu page's shared mutation and feedback, with a 15-second request timeout.
Failures retain the editable draft and allow another explicit save, including after an unknown result;
there is no automatic write retry or persisted draft. A member conflict offers a menu reread by GET.
Rereading leaves the open draft intact: close and reopen ordering to start with the newly read menu.
If the category was deleted, close the form and refresh the menu. Background reads never reset an
open form through a changing key. Shared identity checks prevent late successes from updating another
account's UI/cache; a result from an unmounted page cannot close a newly mounted page's editor.

## Option groups

Option groups are a restaurant-wide library that dishes share: sizes, sweetness, ice, toppings, spice
level or extras. They are generic, never drink-specific. A group has three names, `minSelect` and
`maxSelect`, which are its whole rule (`1/1` a required single choice, `0/3` up to three optional
extras), and 1–30 options. Each option has three names, `priceDeltaCents` (`0..9007199254740991`,
added to the dish price per portion), its own `allergenCodes` and `isAvailable`. A restaurant has at
most 50 groups and a dish at most 10. Saving a dish or a shared group checks that the sum of
`minSelect` across each affected dish's groups fits the 50 choices allowed on one order line.
Exceeding this limit returns `VALIDATION_FAILED` and rolls back the save. Optional choices may
exceed 50 in total. Required groups are never preselected for the guest.

```json
{
  "nameZh": "杯型",
  "nameIt": "Formato",
  "nameEn": "Size",
  "minSelect": 1,
  "maxSelect": 1,
  "options": [
    {
      "id": "…existing option…",
      "nameZh": "中杯",
      "nameIt": "Media",
      "nameEn": "Regular",
      "priceDeltaCents": 0,
      "allergenCodes": []
    },
    {
      "id": null,
      "nameZh": "大杯",
      "nameIt": "Grande",
      "nameEn": "Large",
      "priceDeltaCents": 100,
      "allergenCodes": []
    }
  ],
  "menuItemIds": ["00000000-0000-4000-8000-000000000003"],
  "allergenReviewed": true
}
```

- A save replaces the whole group: options sent with their id are edited in place and keep their
  availability, options without an id are added (available), options left out are deleted, and the
  array order is the option order. `menuItemIds` replaces the dishes that use the group. Foreign ids
  return `MENU_RESOURCE_NOT_FOUND`. `0 <= minSelect <= maxSelect <= options`, `maxSelect >= 1`.
  Send `minSelect` and every option's `priceDeltaCents` even when zero. Omitting either returns
  `VALIDATION_FAILED` and leaves the shared group unchanged.
- Every save requires `allergenReviewed: true`, as for dishes; options store canonical allergen codes.
  Orders add the chosen options' allergens to the dish's, so the dish never has to list them. Like the
  dish editor, the group editor keeps an existing group's review ticked and clears it when an option's
  allergens change or an option is added. It lists the options before the selection rule, because the
  maximum choices can't exceed the number of options.
- Display order is one restaurant-wide `position`; each dish shows its own groups in that relative
  order. New groups come last. The order endpoint takes `{ "groupIds": [...] }`, exactly the current
  groups in their new order, so a repeat changes nothing; a list made from an outdated menu returns
  `OPTION_GROUPS_CHANGED` (409).
- Links can be set from either side: the dish's `optionGroupIds` or the group's `menuItemIds`.
  Deleting a group, a dish or the restaurant removes options and links through `ON DELETE CASCADE`;
  order snapshots keep the chosen options.
- All option writes lock restaurant UPDATE first (`MenuWrites`), like every other menu write, so an
  order's restaurant SHARE lock always prices and snapshots a consistent menu. Option names do not
  count towards `availableLanguages`.

Templates (size, sugar, ice/temperature, toppings, spice) are frontend constants
(`features/menu/option-templates.ts`) with names in all three languages that only prefill a new
group's form; prices start at zero and allergens unchecked. The same picker can copy one of the
restaurant's groups, for the same options under another rule or other prices: the form starts with its
names, rule, options, prices and allergens, but no dishes and an unticked review, and saving creates a
new group with new options that keeps no link to the original. Group names need not be unique.
"Add from dishes" adds one option per ticked dish, in menu order, with the dish's names (cut to the
100-character option limit) and allergens and no extra price, copied once with no link: later dish
edits, sold-out included, never reach the option, and the dish form reminds the owner to update such
options' allergens. A set menu is a dish with required groups; its choices stay options of one order line, so kitchen dish counts and
station screens do not split them. Ice and temperature share one group, so no
rule between groups is needed. Out of scope: rules between options, several portions of one option, a
price per dish inside a shared group, negative deltas and combos.

## Dish photos

Upload the raw file body, without multipart. Detection uses content, not the submitted Content-Type.
The server accepts JPEG/PNG/WebP up to 15 MiB and 50 million decoded pixels. SkiaSharp applies EXIF
orientation, converts to sRGB, center-crops to 640×640 and encodes WebP at quality 80 without metadata.
Uploaded bytes are never served unchanged. Decode/encode happens before acquiring transaction locks.

Photo writes then take the restaurant-before-item lock order and atomically replace `menu_item_images`
and the item's `image_id`. There is one optional photo per item. Menu queries do not load photo bytes;
image changes need no allergen review. Content/availability writes do not change photos.

Each upload has a new random ID. Successful public reads return
`Cache-Control: public, max-age=31536000, immutable` and `X-Content-Type-Options: nosniff`.
The production Caddy image route preserves that cache policy; absent/replaced/deleted URLs return 404.
Deleting an item cascades its photo. Order snapshots never contain images. The browser persists no
photo-write recovery marker; a menu reread shows the current image. The production API publishes for
`linux-x64` to avoid bundling native SkiaSharp libraries for every platform.

## Table APIs and deletion

| Method and path                        | Role        | Success                             |
| -------------------------------------- | ----------- | ----------------------------------- |
| `GET /api/staff/tables`                | OWNER/STAFF | 200, `TableResponse[]` sorted by ID |
| `POST /api/owner/tables`               | OWNER       | 201, enabled table                  |
| `PATCH /api/owner/tables/{id}/label`   | OWNER       | 200, renamed table                  |
| `PATCH /api/owner/tables/{id}/enabled` | OWNER       | 200, table                          |
| `DELETE /api/owner/tables/{id}`        | OWNER       | 204                                 |

Create/rename input is `{ "tableLabel": "8" }`; enablement is `{ "isEnabled": false }`.
Each table row shows its label and whether there is an open visit. Only enabled tables without a
visit show "Free". A disabled table with an open visit still shows that visit. OWNER has a labelled
switch, a direct QR button and a "⋯" menu with rename and delete. An open visit disables deletion
and the menu explains why. "Add table" sits in the page header and in the empty list. STAFF see
table status only, including a "Disabled" badge. The read-only table and online ordering links wrap
on small screens and select their full URL on focus.
Labels are trimmed, 1–50 characters and case-sensitive unique per restaurant. Response fields are
`id`, `tableLabel`, `isEnabled`, `qrPath` and nullable `activeSessionId`.

The server generates a fixed 32-byte random Base64URL QR token. `qrPath` is `/q/{token}`. Renaming or
disabling a table preserves the ID/token. Rename and enablement are separate field-only updates under
the table UPDATE lock, also used by opening and deletion.

Deletion uses `CatalogDeletionService`'s own transaction. ACTIVE visits block it. Otherwise CLOSED
visits lose their `table_id` link but retain label snapshots, tenant and bill history. Recreating the
same label gets a new ID/token; the old QR becomes invalid. There is no rotate/reset endpoint.

## QR images and printable cards

`TableQr` generates a 1024×1024 black/white PNG locally with `qrcode`: medium error correction and
four-module margin. The dialog offers both the plain QR PNG and a printable table-card PNG containing
restaurant name and table label. Copy/open actions use the same URL; no external QR service receives it.
If clipboard access fails, select the read-only URL manually.

Optional `VITE_PUBLIC_BASE_URL` must be an HTTP(S) origin without credentials, path, query or fragment.
Blank uses the current browser origin; invalid configuration blocks URL generation. It is a public
build-time setting, not an API host configuration. Existing printed codes keep their original URL
after a host/port change and need reprinting or an old-address redirect.

Release builds use the deployment's public origin; other hosts on the same domain are not QR origins.
For release builds, use the [frontend configuration notes](../../frontend/README.md#deployment-and-qr-origin).
Phone/LAN setup, including Windows/WSL forwarding, is in the
[local development guide](../en/local-development.md#part-4-testing-from-a-phone).

## Anonymous bootstrap and guest browsing

`GET /api/public/qr/{token}/bootstrap` returns:

| Field             | Content                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `restaurant`      | `id`, `name`, `currencyCode`, `defaultLanguage`, `serviceStatus`, `dineInEnabled`, `orderingEnabled`, `joinCodeRequired`, `theme`, `holiday` |
| `table`           | `id`, `tableLabel`, `isEnabled`                                                                                                              |
| `activeSessionId` | Nullable ACTIVE visit ID; not a credential                                                                                                   |
| `menu`            | `availableLanguages`, `categories`, `items`, `optionGroups` using the menu DTOs, including `imageId`                                         |

Ownership comes only from the QR token. `PublicMenuService` reads entrance and menu in one Repeatable
Read transaction; `MenuReader` does not start another. Bootstrap creates no visit and exposes no code,
orders, bill, account, subscription/contact information or platform-only map URL.

`publicRequest` omits credentials and store-auth failure handling. The guest route stays outside store
AuthBoundary and never fetches store `/me`. The anonymous query key is `["public", "qr", token]` and
survives store login/logout. Bootstrap refreshes every 30 seconds while foreground polling is allowed,
and on focus/reconnect; the menu has no permanent refresh button, and a failed read offers its retry
in the warning. Access and ordering use separate guest-scoped requests.

Suspended service, dine-in that the platform has not turned on (`dineInEnabled: false`), disabled table
and paused ordering still permit menu browsing. The primary entrance notice prioritizes service
suspension or missing dine-in (the same guest copy), disabled table, paused ordering, then no open visit. Guests can
always select zh/it/en: explicit choices persist per restaurant; otherwise use the owner's default,
not browser language. Blocked storage retains the current in-memory choice. An explicit choice is also
saved as the device's last one (`tavoloflow:guest-language`), read only by the QR and online screens that
have no restaurant: loading, an invalid link, an ended order or a failed first read. These keep the
language the tab already shows, otherwise the device's last choice, then the first supported browser
language, then English; a choice made there saves only the device key and does not carry into a
restaurant that loads afterwards. Guest pages set `<html lang>`, which sheets in portals inherit.

A confirmed `QR_NOT_FOUND` replaces cached menu data and hides the old menu. Network failures retain
earlier data with a warning. Sold-out dishes remain visible.
After guests join a table, a compact status row confirms access and offers the join code when
required. The code opens inline and can be copied.

The QR and online menus are one continuous page: every category has its heading, in menu order, and
there is no "All" filter. A sticky single-row category bar sits on top: tapping a category brings its
heading under the bar, and the bar marks the category being read as the page scrolls
(`useCategorySpy`, with its pure rules in `features/public-menu/category-spy.ts`): the last heading
that has reached the bar's lower edge, the last category once the page ends (a short last category can
never bring its heading up), and a tapped category until the page moves from where the tap left it.
Nothing is tracked while the menu is hidden behind the checkout. The jump to a heading is instant,
never a long scroll. The bar keeps the marked category in its middle, so the ones before and after it
show too: a change glides the row there however far, because a row jumping sideways reads as a
flash, most of all under the directory as it closes; the first paint, a resize and reduced motion move
it at once (`centeredScroll`). Only the colour marks the category, never a bolder label
that would push the others along. The row scrolls only sideways, and a pressed category does not sink
like other buttons: a row taller than its bar let a swipe drag it up and down on iOS. When the
category buttons exceed the available width, a fixed list icon button labelled Categories opens a
scrollable directory in menu order. The right edge fades while more categories can be scrolled into view and clears at the end or
when a category button has visible keyboard focus. A category picked in the directory is shown while
the directory is still closing, so the menu and the category row are already in place when it has
gone; its heading then takes focus. Closing the directory with the back gesture or dismissing it keeps
the scroll position.

On both menus each dish is a row between thin lines: the name with its code, the price, at most two
lines of the description and the allergens on the left, and the photo (112px, rounded) on the right.
A photo still loading shows a grey square and fades in once it arrives, so a jump to a far category
never makes photos pop in; one the browser already has shows at once (`DishPhoto`).
A dish without a photo uses the same row without a placeholder, and the add button keeps one right
edge with or without a photo; once the dish is in the cart the button is filled and shows the number of
portions. From the widest screens the rows form two columns. Rows list declared allergens in full,
never shortened, omit the line for a reviewed empty list, and show a pending-review message for
unreviewed dishes. Both menus show a cross-contact notice in the footer.
A dish on sale shows its regular price struck through before the sale price, with a "−N%" badge in the
restaurant's brand colour here and in the dish sheet: whole percent, rounded down, and none below 1%
(`salePercentOff` in `features/orders/options.ts`, also shown in the owner's dish form). A tap anywhere on a row
but its add button opens the dish sheet (`features/orders/DishSheet.tsx`), a bottom sheet of at most
90% of the screen height: the photo across its width (a 4:3 crop of the stored square, at most 40% of
the screen height), the name, code and price, the full description, the allergens of the dish and of the
options chosen so far, the option groups, then a quantity stepper beside an "Add · price" button whose
price is for every portion. The stepper starts at 1 and stops at what the line and the cart still take
(20 per line, 100 portions, `addableQuantity` in `features/orders/state.ts`). A sold-out or unreviewed
dish still opens; the sheet names the reason above the disabled button (`unavailableReason` in
`features/orders/options.ts`, shared with the row). The add button puts one portion of a dish without
option groups straight into the cart. If no more portions fit, it opens the sheet to explain the limit.
A dish with option groups opens its sheet, its price reads "from" when an option costs extra,
and it shows as sold out once a required group has fewer
options in stock than its minimum. While required choices are missing, the disabled button displays
up to two lines of group names. The full names remain in the picker and in the button's accessible
name. The sheet also checks the limit of 50 options across all groups on one line. A menu refresh
removes deleted or sold-out choices from the open sheet and tells the customer to check the selection.
If the remaining choices exceed a group's new maximum, that group is cleared for a fresh choice.
Staff take orders with the same sheet without the photo, code, price and description.
The dish sheet and the phone cart sheet are history steps (`lib/useHistorySheet.ts`):
the back gesture closes them rather than leaving the menu, which keeps its scroll position. They and
the category directory are drawers (`components/ui/drawer.tsx`) with a handle strip on top: a swipe
down closes them once their content is scrolled to the top, past half the sheet or with a flick, and
each keeps its close button. Over the photo the dish sheet's close button is solid, so it shows on
light and dark dishes alike.
The restaurant theme applies after bootstrap loads; invalid/loading entrances keep the default theme.

## Holiday decorations

On four holidays the QR and online menus are decorated: a small scene along the banner's bottom edge
for the whole season and, each time the page is opened, snow, firecracker paper, petals or leaves that
fall once for five seconds behind the text. The [platform](accounts-platform.md#presentation-settings)
turns each holiday on or off per restaurant. `restaurant.holiday` in both bootstraps is the code to
show today, or null; `Holidays` owns the dates, and [the fall](../../frontend/src/features/holidays/fall.ts)
and [the scenes](../../frontend/src/features/holidays/HolidayDecoration.tsx) own the drawings.

| Code             | First day                       | Last day                             | Default |
| ---------------- | ------------------------------- | ------------------------------------ | ------- |
| `CHRISTMAS`      | 8 December                      | 6 January                            | On      |
| `LUNAR_NEW_YEAR` | 7 days before the lunar new year | Lantern Festival, 14 days after it   | Off     |
| `EASTER`         | 7 days before Easter Sunday     | Easter Monday                        | On      |
| `HALLOWEEN`      | 24 October                      | 31 October                           | Off     |

Days are the restaurant's local days on the server's clock. Lunar New Year and Easter are calculated,
so nothing needs yearly maintenance, and no two seasons overlap. An open menu changes at its next
30-second read. A page that does not know a code shows no decoration.

Decorations take no taps, are hidden from screen readers and stay behind text, photos and sheets. The
fall never repeats after a menu reread or a return from checkout or an order, only when the page is
opened or reloaded; its canvases are removed when it ends. With reduced motion only the still scene
shows. Checkout, order status, privacy, staff and platform pages are never decorated.

## Errors and verification

Menu names, descriptions, option labels, item codes and table labels reject U+0000 with
`VALIDATION_FAILED` (400) and identify the affected field. PostgreSQL cannot store this character.

Common errors include `VALIDATION_FAILED` (400), `MENU_RESOURCE_NOT_FOUND`, `TABLE_NOT_FOUND` and
`QR_NOT_FOUND` (404), plus conflicts `ITEM_CODE_CONFLICT`, `CATEGORY_NOT_EMPTY`,
`ALLERGEN_REVIEW_REQUIRED`, `CATEGORIES_CHANGED`, `CATEGORY_ITEMS_CHANGED`, `OPTION_GROUPS_CHANGED`, `TABLE_LABEL_CONFLICT` and
`TABLE_HAS_ACTIVE_SESSION` (409).
Photo errors are `IMAGE_INVALID` (400), `IMAGE_TOO_LARGE` (413) and `MENU_IMAGE_NOT_FOUND` (404).
Account/CSRF errors follow [accounts](accounts-platform.md).

Sources: [menu DTOs](../../backend/TavoloFlow.Api/Menus/MenuContracts.cs),
[menu service](../../backend/TavoloFlow.Api/Menus/MenuService.cs),
[option service](../../backend/TavoloFlow.Api/Menus/MenuOptionService.cs),
[image pipeline](../../backend/TavoloFlow.Api/Menus/MenuImages.cs),
[table service](../../backend/TavoloFlow.Api/Tables/TableService.cs) and
[public reader](../../backend/TavoloFlow.Api/Menus/PublicMenuService.cs).

Tests: [menu integration](../../backend/TavoloFlow.Api.Tests/MenuTests.cs),
[category-order migration](../../backend/TavoloFlow.Api.Tests/CategoryOrderMigrationTests.cs),
[dish-order migration](../../backend/TavoloFlow.Api.Tests/ItemOrderMigrationTests.cs),
[option groups](../../backend/TavoloFlow.Api.Tests/MenuOptionTests.cs),
[tables/bootstrap integration](../../backend/TavoloFlow.Api.Tests/TableAndPublicMenuTests.cs),
[language](../../frontend/tests/menu-language.test.ts),
[public menu/QR](../../frontend/tests/public-menu.test.ts) and holiday
[dates](../../backend/TavoloFlow.Api.Tests/HolidaysTests.cs) and
[decorations](../../frontend/tests/holidays.test.ts).
Manually check category sorting, dish-order drafts and their conflict/unknown-result rereads,
simultaneous price/availability edits, unknown create results, photo replacement,
plain/card PNG downloads, invalid versus offline QR behavior, and 360px forms in every language.

The category/dish migration tests seed their starting schemas through SQL with explicit IDs and only
the columns present at those versions. Current EF entities are used for verification after upgrading,
so future model fields do not change how the legacy fixtures are inserted.
