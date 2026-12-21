import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronUp, Plus, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { DishPrice } from "@/components/dish-price";
import { EmptyState } from "@/components/empty-state";
import { LanguageToggle } from "@/components/language-toggle";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/format";
import { displayName, type Language } from "@/lib/language";
import { useHistorySheet } from "@/lib/useHistorySheet";
import { cn } from "@/lib/utils";
import type { MenuItem, OptionGroup } from "@/features/menu/api";
import { DishPhoto } from "@/features/menu/ItemImage";
import { usePhoto } from "@/features/menu/usePhoto";
import { AllergenLine, DishSheet } from "@/features/orders/DishSheet";
import { orderMessages } from "@/features/orders/messages";
import {
  dishPriceCents,
  hasExtraCost,
  itemGroups,
  unavailableReason,
} from "@/features/orders/options";
import { totalCents, type CartLine } from "@/features/orders/state";
import type { PublicMenu } from "./api";
import { MenuCategoryNav } from "./MenuCategoryNav";
import { messages } from "./messages";
import { categoryHeadingId, useCategorySpy } from "./useCategorySpy";
import { useFallbackLanguage } from "./useGuestLanguage";

// What the menu reads from a cart; the QR cart (useCart) and the online cart (useOnlineCart) both have it.
export type MenuCart = {
  cart: { lines: CartLine[]; pending: unknown };
  busy: boolean;
  review: unknown;
  add: (item: MenuItem, optionIds?: string[], quantity?: number) => void;
};
// The menu and the language its names fall back to: the QR and online bootstraps both carry them.
type MenuData = { restaurant: { defaultLanguage: Language }; menu: PublicMenu["menu"] };

// The restaurant's themed banner, shared by the QR and online pages. The language switch keeps the
// name's row, so phones spend one row less on the header; details (the table, the services or the phone)
// sit below, with actions (the phone, the status page's refresh) at their right.
export function RestaurantHeader({
  name,
  language,
  selectLanguage,
  details,
  actions,
}: {
  name: string;
  language: Language;
  selectLanguage: (value: Language) => void;
  details?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="restaurant-banner pt-safe">
      <div className="mx-auto max-w-6xl space-y-3 px-4 pt-4.5 pb-4">
        <div className="flex items-start justify-between gap-3">
          {/* A long name takes a smaller size on phones, so its words fit beside the switch
              instead of breaking. */}
          <h1
            className={cn(
              "min-w-0 flex-1 pt-1 font-display leading-tight font-semibold tracking-tight wrap-break-word sm:pt-0 sm:text-4xl",
              name.length > 20 ? "text-[1.375rem]" : "text-[1.75rem]",
            )}
          >
            {name}
          </h1>
          <LanguageToggle
            short
            label={messages[language].languages}
            language={language}
            select={selectLanguage}
          />
        </div>
        {(details || actions) && (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1 text-banner-detail">{details}</div>
            {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
          </div>
        )}
      </div>
    </header>
  );
}

// Shown while the first menu read is in flight. The restaurant, its colours and its language are not
// known yet, so it keeps the default palette and announces loading in the device's language.
export function MenuSkeleton() {
  const [language] = useFallbackLanguage();
  const m = messages[language];
  const block = "animate-pulse rounded-lg bg-foreground/6";
  return (
    <div lang={language} className="min-h-dvh">
      <p role="status" className="sr-only">
        {m.loading}
      </p>
      <div aria-hidden="true">
        <div className="bg-accent pt-safe">
          <div className="mx-auto max-w-6xl space-y-3 px-4 pt-5 pb-4">
            <div className="flex items-start justify-between gap-3">
              <div className={cn(block, "mt-1 h-8 w-48 min-w-0")} />
              <div className={cn(block, "h-11 w-34 shrink-0")} />
            </div>
            <div className={cn(block, "h-6 w-36")} />
          </div>
        </div>
        {/* From lg the right padding leaves the cart column's width (24rem plus its gap) empty. */}
        <div className="mx-auto max-w-6xl space-y-3 px-4 pt-5 lg:pr-108">
          <div className="flex gap-2 overflow-hidden py-1">
            {["w-20", "w-28", "w-24", "w-28"].map((width, index) => (
              <div key={index} className={cn(block, "h-11 shrink-0 rounded-full", width)} />
            ))}
          </div>
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex gap-3.5 border-b py-4">
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className={cn(block, "h-5 w-2/3")} />
                <div className={cn(block, "h-4 w-full")} />
                <div className={cn(block, "h-4 w-1/2")} />
              </div>
              <div className={cn(block, "size-28 shrink-0 rounded-2xl")} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DishRow({
  item,
  groups,
  language,
  defaultLanguage,
  count,
  open,
  add,
  disabled,
}: {
  item: MenuItem;
  groups: OptionGroup[];
  language: Language;
  defaultLanguage: Language;
  count: number;
  // Opens the dish sheet: the whole card is its button, apart from the add button.
  open: () => void;
  add: () => void;
  disabled: boolean;
}) {
  const m = messages[language];
  // A dish whose required choices have all sold out is sold out too.
  const reason = unavailableReason(item, groups);
  const soldOut = reason === "SOLD_OUT";
  const price = formatMoney(dishPriceCents(item), language);
  const name = displayName(item, defaultLanguage, language);
  const description = { zh: item.descriptionZh, it: item.descriptionIt, en: item.descriptionEn }[
    name.language
  ];
  const photo = usePhoto(item.imageId);
  return (
    <li className="relative flex min-w-0 gap-3.5 border-b py-4">
      <div className="min-w-0 flex-1 space-y-1">
        <h3
          lang={name.language}
          className={cn(
            "text-lg leading-snug font-semibold wrap-break-word",
            soldOut && "text-muted-foreground",
          )}
        >
          {/* Its overlay covers the row, photo included (z-1 lifts it over the photo's positioned
              frame), so a tap anywhere but the add button (z-10) opens the dish sheet; the name stays
              its accessible label. A block, so a long word in the name breaks inside the column
              instead of widening an inline button. */}
          <button
            type="button"
            data-dish-open=""
            onClick={open}
            className="block w-full cursor-pointer text-left wrap-break-word outline-none after:absolute after:-inset-x-2 after:inset-y-0 after:z-1 after:rounded-xl after:transition-colors focus-visible:after:ring-3 focus-visible:after:ring-ring/50 active:after:bg-foreground/5"
          >
            {name.text}
            {item.itemCode && (
              <span className="ml-1.5 text-sm font-medium text-muted-foreground">
                {item.itemCode}
              </span>
            )}
          </button>
        </h3>
        <DishPrice
          className="flex font-semibold"
          regular={item.salePriceCents === null ? null : formatMoney(item.priceCents, language)}
          regularLabel={orderMessages[language].regularPrice}
        >
          {hasExtraCost(item, groups) ? orderMessages[language].fromPrice(price) : price}
        </DishPrice>
        {soldOut && <Badge variant="secondary">{m.soldOut}</Badge>}
        {description && (
          // Two lines at most, so a long description never stretches the row; the dish sheet shows
          // it in full. Allergens are never shortened.
          <p
            lang={name.language}
            className="line-clamp-2 text-[0.9375rem] leading-normal whitespace-pre-wrap text-muted-foreground wrap-break-word"
          >
            {description}
          </p>
        )}
        <AllergenLine
          codes={item.allergenCodes}
          reviewed={item.allergenReviewed}
          language={language}
        />
      </div>
      {/* The add button keeps the same place at the row's right, on the photo's corner or alone. A
          dish without a photo leaves the width to its text. */}
      <div className={cn("relative shrink-0", photo.shown ? "size-28" : "w-11 self-stretch")}>
        {photo.shown && (
          <DishPhoto
            imageId={photo.shown}
            onError={photo.fail}
            className={cn("size-28 rounded-2xl", soldOut && "opacity-60 grayscale")}
          />
        )}
        <AddButton
          label={`${orderMessages[language].add}: ${name.text}`}
          count={count}
          disabled={disabled || reason !== null}
          add={add}
        />
      </div>
    </li>
  );
}

// A small round button inside a 44px tap area, above the row's stretched button. Once the dish is in
// the cart it is filled and carries the number of portions; a new count remounts it to replay the pop.
function AddButton({
  label,
  count,
  disabled,
  add,
}: {
  label: string;
  count: number;
  disabled: boolean;
  add: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={add}
      className="group absolute -right-1.5 -bottom-1.5 z-10 flex size-11 items-center justify-center outline-none"
    >
      <span
        className={cn(
          "flex size-9 items-center justify-center rounded-full border shadow-md transition-transform group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-active:scale-90 group-disabled:text-muted-foreground group-disabled:shadow-none",
          count > 0
            ? "border-primary bg-primary text-primary-foreground group-disabled:border-border group-disabled:bg-secondary"
            : "border-foreground/6 bg-card text-primary",
        )}
      >
        <Plus aria-hidden="true" strokeWidth={2.4} className="size-5" />
      </span>
      {count > 0 && (
        <span
          key={count}
          className="absolute -top-0.5 -right-0.5 flex h-5.5 min-w-5.5 animate-in items-center justify-center rounded-full border-2 border-primary bg-card px-1 text-xs font-semibold text-primary tabular-nums duration-200 zoom-in-50"
        >
          {count}
        </span>
      )}
    </button>
  );
}

// The whole menu as one page: the category bar stays on top, jumps to a category and follows the
// scrolling.
export function MenuList({
  data,
  language,
  cart,
}: {
  data: MenuData;
  language: Language;
  cart: MenuCart;
}) {
  const m = messages[language];
  const groups = data.menu.optionGroups;
  // The dish whose sheet is open: its details, its options and the button that adds it. The sheet is a
  // history step, so the back gesture closes it.
  const [shown, setShown] = useState<MenuItem | null>(null);
  const dish = useHistorySheet("dish");
  // Follows the refreshed menu: a dish that disappears closes its sheet (as does a reload, which keeps
  // the history step but not the dish).
  const shownItem = dish.open
    ? (data.menu.items.find((item) => item.id === shown?.id) ?? null)
    : null;
  const lostDish = dish.open && shownItem === null;
  useEffect(() => {
    if (lostDish) dish.hide();
  });
  const empty = data.menu.items.length === 0;
  const categories = useMemo(
    () =>
      (empty ? [] : data.menu.categories).map((category) => {
        const name = displayName(category, data.restaurant.defaultLanguage, language);
        return { id: category.id, label: name.text, lang: name.language };
      }),
    [data.menu.categories, data.restaurant.defaultLanguage, empty, language],
  );
  const bar = useRef<HTMLDivElement>(null);
  const spy = useCategorySpy(categories, bar);

  const counts = new Map<string, number>();
  for (const line of cart.cart.lines)
    counts.set(line.item.id, (counts.get(line.item.id) ?? 0) + line.quantity);
  const disabled = cart.busy || !!cart.cart.pending || !!cart.review;
  return (
    <div className="space-y-7">
      <MenuCategoryNav
        barRef={bar}
        language={language}
        items={categories}
        value={spy.active}
        select={spy.jump}
      />
      {empty && <EmptyState icon={UtensilsCrossed} title={m.empty} />}
      {categories.map((category) => {
        const items = data.menu.items.filter((item) => item.categoryId === category.id);
        return (
          <section key={category.id} aria-labelledby={categoryHeadingId(category.id)}>
            <h2
              id={categoryHeadingId(category.id)}
              tabIndex={-1}
              lang={category.lang}
              className="text-2xl leading-tight font-bold tracking-tight wrap-break-word outline-none"
            >
              {category.label}
            </h2>
            {items.length ? (
              <ul className="grid grid-cols-1 gap-x-9 xl:grid-cols-2">
                {items.map((item) => {
                  const open = () => {
                    setShown(item);
                    dish.show();
                  };
                  return (
                    <DishRow
                      key={item.id}
                      item={item}
                      groups={groups}
                      language={language}
                      defaultLanguage={data.restaurant.defaultLanguage}
                      count={counts.get(item.id) ?? 0}
                      open={open}
                      // A dish without options goes straight to the cart; one with options opens its
                      // sheet to choose them.
                      add={() => (itemGroups(item, groups).length ? open() : cart.add(item))}
                      disabled={disabled}
                    />
                  );
                })}
              </ul>
            ) : (
              <p className="border-b py-4 text-muted-foreground">{m.emptyCategory}</p>
            )}
          </section>
        );
      })}
      <DishSheet
        details
        item={shownItem}
        groups={groups}
        defaultLanguage={data.restaurant.defaultLanguage}
        language={language}
        disabled={disabled}
        lines={cart.cart.lines}
        close={dish.hide}
        add={(item, optionIds, quantity) => {
          cart.add(item, optionIds, quantity);
          dish.hide();
        }}
      />
    </div>
  );
}

// Phones only: the cart lives in a bottom sheet this bar opens.
export function CartBar({
  cart,
  amountCents,
  language,
  open,
  note,
  label,
}: {
  cart: Pick<MenuCart, "cart" | "review">;
  // Online checkout supplies its discounted total; QR carts use the sum of their lines.
  amountCents?: number | null;
  language: Language;
  open: () => void;
  // A short status after the count, such as the restaurant not taking orders right now.
  note?: string;
  // Replaces the bar's own wording, such as an online order waiting for its payment.
  label?: string;
}) {
  const m = orderMessages[language];
  const portions = cart.cart.lines.reduce((n, line) => n + line.quantity, 0);
  const pending = !!cart.cart.pending;
  return (
    <div className="pb-safe fixed inset-x-0 bottom-0 z-30 animate-in bg-linear-to-t from-background via-background/95 to-transparent px-4 pt-6 duration-200 fade-in slide-in-from-bottom-4">
      <button
        type="button"
        onClick={open}
        className={cn(
          "mx-auto flex min-h-14 w-full max-w-lg items-center gap-3 rounded-2xl px-4 py-3 text-left shadow-lg shadow-primary/25 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          pending ? "bg-warning text-warning-foreground" : "bg-primary text-primary-foreground",
        )}
      >
        <ShoppingBag aria-hidden="true" className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 font-medium">
          {label ?? (pending ? m.lookup : cart.review ? m.confirming : m.viewCart)}
          <span className="block text-sm opacity-85">
            {m.portionCount(portions)}
            {note && ` · ${note}`}
          </span>
        </span>
        <span className="text-lg font-semibold tabular-nums">
          {amountCents === null
            ? "—"
            : formatMoney(amountCents ?? totalCents(cart.cart.lines), language)}
        </span>
        <ChevronUp aria-hidden="true" className="size-5 shrink-0" />
      </button>
    </div>
  );
}
