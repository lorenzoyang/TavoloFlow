import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronUp, Plus, RefreshCw, ShoppingBag, UtensilsCrossed } from "lucide-react";
import { DishPrice } from "@/components/dish-price";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatMoney } from "@/lib/format";
import { displayName, isLanguage, LANGUAGES, type Language } from "@/lib/language";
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
import { languageLabels, messages } from "./messages";
import { useFallbackLanguage } from "./useGuestLanguage";

const shortLabels: Record<Language, string> = { zh: "中文", it: "IT", en: "EN" };

// What the menu reads from a cart; the QR cart (useCart) and the online cart (useOnlineCart) both have it.
export type MenuCart = {
  cart: { lines: CartLine[]; pending: unknown };
  busy: boolean;
  review: unknown;
  add: (item: MenuItem, optionIds?: string[]) => void;
};
// The menu and the language its names fall back to: the QR and online bootstraps both carry them.
type MenuData = { restaurant: { defaultLanguage: Language }; menu: PublicMenu["menu"] };

export function LanguageToggle({
  language,
  select,
}: {
  language: Language;
  select: (value: Language) => void;
}) {
  return (
    <ToggleGroup
      aria-label={messages[language].languages}
      variant="outline"
      spacing={0}
      value={[language]}
      // Pressing the current language again would empty the group; keep the selection instead.
      onValueChange={(values) => {
        if (isLanguage(values[0])) select(values[0]);
      }}
    >
      {LANGUAGES.map((value) => (
        <ToggleGroupItem
          key={value}
          value={value}
          lang={value}
          aria-label={languageLabels[value]}
          className="bg-card px-2.5 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
        >
          {shortLabels[value]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export function MenuHeader({
  data,
  language,
  selectLanguage,
  refreshing,
  refresh,
}: {
  data: PublicMenu;
  language: Language;
  selectLanguage: (value: Language) => void;
  refreshing: boolean;
  refresh: () => void;
}) {
  const m = messages[language];
  return (
    <RestaurantHeader
      name={data.restaurant.name}
      language={language}
      selectLanguage={selectLanguage}
      details={
        <p className="grid min-h-11 grid-cols-1 content-center font-medium wrap-break-word">
          {m.table} {data.table.tableLabel}
        </p>
      }
      refresh={
        <Button
          variant="outline"
          size="icon"
          aria-label={m.retry}
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw className={cn(refreshing && "animate-spin")} />
        </Button>
      }
    />
  );
}

// The restaurant's themed banner is shared by the QR and online pages. The
// language switch keeps the name's row, so phones spend one row less on the header; details (the
// table, the services) and actions (the phone) sit below, with the refresh button at their right.
export function RestaurantHeader({
  name,
  language,
  selectLanguage,
  details,
  actions,
  refresh,
}: {
  name: string;
  language: Language;
  selectLanguage: (value: Language) => void;
  details?: ReactNode;
  actions?: ReactNode;
  refresh?: ReactNode;
}) {
  return (
    <header className="restaurant-banner border-b border-border/70 pt-safe">
      <div className="mx-auto max-w-6xl space-y-3 px-4 pt-5 pb-4">
        <div className="flex items-start justify-between gap-3">
          <h1 className="min-w-0 flex-1 pt-1.5 font-display text-2xl leading-tight font-semibold wrap-break-word sm:pt-1 sm:text-3xl">
            {name}
          </h1>
          <LanguageToggle language={language} select={selectLanguage} />
        </div>
        {(details || actions || refresh) && (
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-3 text-(--restaurant-banner-detail)">
              {details}
              {actions}
            </div>
            {refresh}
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
  const block = "animate-pulse rounded-lg bg-muted";
  return (
    <div lang={language} className="min-h-dvh">
      <p role="status" className="sr-only">
        {m.loading}
      </p>
      <div aria-hidden="true">
        <div className="border-b border-border/70 bg-linear-to-b from-accent to-background pt-safe">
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
            <div key={index} className="flex gap-3 rounded-2xl border bg-card p-4">
              <div className="min-w-0 flex-1 space-y-2.5">
                <div className={cn(block, "h-5 w-2/3")} />
                <div className={cn(block, "h-4 w-full")} />
                <div className={cn(block, "h-4 w-1/2")} />
              </div>
              <div className={cn(block, "size-24 shrink-0 rounded-xl")} />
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
  const addButton = (
    <Button
      size="icon-lg"
      // Above the card's stretched button, which opens the dish sheet.
      className={cn(
        "relative z-10 rounded-full",
        photo.shown && "absolute -right-2 -bottom-2 border-2 border-card shadow-sm",
      )}
      disabled={disabled || reason !== null}
      aria-label={`${orderMessages[language].add}: ${name.text}`}
      onClick={add}
    >
      <Plus />
      {/* Inverted against the button, so it stands out in every theme (ink's primary is nearly the
          foreground colour); a new count remounts it to replay the pop. */}
      {count > 0 && (
        <span
          key={count}
          className="absolute -top-1.5 -right-1.5 flex min-w-6 animate-in items-center justify-center rounded-full border-2 border-primary bg-card px-1 text-xs font-semibold text-primary tabular-nums duration-200 zoom-in-50"
        >
          {count}
        </span>
      )}
    </Button>
  );
  return (
    <li className="relative flex min-w-0 gap-3 rounded-2xl border bg-card p-4 shadow-xs transition-colors has-[[data-dish-open]:active]:bg-accent/60">
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 lang={name.language} className="text-base leading-snug font-semibold wrap-break-word">
          {/* Its overlay covers the card, photo included (z-1 lifts it over the photo's positioned
              frame), so a tap anywhere but the add button (z-10) opens the dish sheet; the name stays
              its accessible label. A block, so a long word in the name breaks inside the column
              instead of widening an inline button. */}
          <button
            type="button"
            data-dish-open=""
            onClick={open}
            className="block w-full cursor-pointer text-left wrap-break-word outline-none after:absolute after:inset-0 after:z-1 after:rounded-2xl after:transition-shadow focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {name.text}
          </button>
        </h3>
        {item.itemCode && (
          <p className="text-xs text-muted-foreground wrap-break-word">{item.itemCode}</p>
        )}
        {soldOut && <Badge variant="secondary">{m.soldOut}</Badge>}
        {description && (
          // Two lines at most, so a long description never stretches the card; the dish sheet shows
          // it in full. Allergens are never shortened.
          <p
            lang={name.language}
            className="line-clamp-2 text-sm leading-6 whitespace-pre-wrap text-muted-foreground wrap-break-word"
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
      {/* The text column never moves; a photo only fills the price column, with the add button
          on its corner so that button stays at the card's bottom right either way. */}
      <div className="flex shrink-0 flex-col items-end justify-between gap-3">
        <DishPrice
          stacked
          className="text-base leading-snug font-semibold text-primary"
          regular={item.salePriceCents === null ? null : formatMoney(item.priceCents, language)}
          regularLabel={orderMessages[language].regularPrice}
        >
          {hasExtraCost(item, groups) ? orderMessages[language].fromPrice(price) : price}
        </DishPrice>
        {photo.shown ? (
          <div className="relative mr-2 mb-2">
            <DishPhoto
              imageId={photo.shown}
              onError={photo.fail}
              // Two columns from xl make each card about a phone's width again.
              className={cn("size-24 sm:size-28 xl:size-24", soldOut && "opacity-60 grayscale")}
            />
            {addButton}
          </div>
        ) : (
          addButton
        )}
      </div>
    </li>
  );
}

// Categories filter the list; the chip bar stays reachable while scrolling a long menu.
export function MenuList({
  data,
  language,
  cart,
  categoryId,
  selectCategory,
}: {
  data: MenuData;
  language: Language;
  cart: MenuCart;
  categoryId: string;
  selectCategory: (id: string) => void;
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
  // A removed category falls back to the full menu.
  const selected = data.menu.categories.find((category) => category.id === categoryId);
  useEffect(() => {
    if (categoryId && !selected) selectCategory("");
  }, [categoryId, selected, selectCategory]);

  const empty = data.menu.items.length === 0;
  const categories = empty ? [] : selected ? [selected] : data.menu.categories;
  const chips = useMemo(
    () =>
      empty
        ? []
        : [
            { value: "", label: m.all },
            ...data.menu.categories.map((category) => {
              const name = displayName(category, data.restaurant.defaultLanguage, language);
              return { value: category.id, label: name.text, lang: name.language };
            }),
          ],
    [data.menu.categories, data.restaurant.defaultLanguage, empty, language, m.all],
  );
  const bar = useRef<HTMLDivElement>(null);
  const firstHeading = useRef<HTMLHeadingElement>(null);
  const [reveal, setReveal] = useState<{ focusHeading: boolean } | null>(null);
  function chooseCategory(id: string, focusHeading = false) {
    selectCategory(data.menu.categories.some((category) => category.id === id) ? id : "");
    setReveal({ focusHeading });
  }
  useLayoutEffect(() => {
    const heading = firstHeading.current;
    if (!reveal || !heading || !bar.current) return;
    if (reveal.focusHeading) heading.focus({ preventScroll: true });
    const top =
      window.scrollY + heading.getBoundingClientRect().top - bar.current.offsetHeight - 12;
    window.scrollTo({ top, behavior: "instant" });
  }, [reveal]);

  const counts = new Map<string, number>();
  for (const line of cart.cart.lines)
    counts.set(line.item.id, (counts.get(line.item.id) ?? 0) + line.quantity);
  const disabled = cart.busy || !!cart.cart.pending || !!cart.review;
  return (
    <div className="space-y-6">
      <MenuCategoryNav
        barRef={bar}
        language={language}
        items={chips}
        value={selected?.id ?? ""}
        select={chooseCategory}
      />
      {empty && <EmptyState icon={UtensilsCrossed} title={m.empty} />}
      {categories.map((category, index) => {
        const name = displayName(category, data.restaurant.defaultLanguage, language);
        const items = data.menu.items.filter((item) => item.categoryId === category.id);
        return (
          <section
            key={category.id}
            className="space-y-3"
            aria-labelledby={`category-${category.id}`}
          >
            <h2
              ref={index === 0 ? firstHeading : undefined}
              id={`category-${category.id}`}
              tabIndex={-1}
              lang={name.language}
              className="flex items-start gap-2.5 font-display text-xl font-semibold"
            >
              <span aria-hidden="true" className="mt-1 h-5 w-1 shrink-0 rounded-full bg-primary" />
              <span className="min-w-0 wrap-break-word">{name.text}</span>
            </h2>
            {items.length ? (
              <ul className="grid gap-3 xl:grid-cols-2">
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
              <p className="text-sm text-muted-foreground">{m.emptyCategory}</p>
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
        close={dish.hide}
        add={(item, optionIds) => {
          cart.add(item, optionIds);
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
          "mx-auto flex min-h-14 w-full max-w-lg items-center gap-3 rounded-2xl px-4 py-3 text-left shadow-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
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
