import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { DishPrice } from "@/components/dish-price";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { formatMoney } from "@/lib/format";
import { descriptionIn, displayName, type Language } from "@/lib/language";
import { useClosingContent } from "@/lib/useClosingContent";
import { cn } from "@/lib/utils";
import type { MenuItem, MenuOption, OptionGroup } from "@/features/menu/api";
import { DishPhoto } from "@/features/menu/ItemImage";
import { usePhoto } from "@/features/menu/usePhoto";
import { allergenNames, messages } from "@/features/public-menu/messages";
import { orderMessages } from "./messages";
import { QuantityStepper } from "./QuantityStepper";
import { addableQuantity, type CartLine } from "./state";
import {
  combinedAllergens,
  dishPriceCents,
  hasExtraCost,
  itemGroups,
  MAX_OPTIONS_PER_LINE,
  missingGroups,
  reconcileSelection,
  salePercentOff,
  unavailableReason,
  unitPriceCents,
} from "./options";

type Props = {
  item: MenuItem | null;
  groups: OptionGroup[];
  defaultLanguage: Language;
  language: Language;
  disabled: boolean;
  // The cart the dish goes to: it sets how many portions can still be added.
  lines: readonly CartLine[];
  // Guests also see the dish's photo, price, code and full description above its options; staff know
  // the menu and only choose options.
  details?: boolean;
  close: () => void;
  add: (item: MenuItem, optionIds: string[], quantity: number) => void;
};

// A dish's allergens, in full: a shortened list would read as complete. A dish whose allergens the
// restaurant has not reviewed says so instead; a reviewed empty list shows nothing.
export function AllergenLine({
  codes,
  reviewed,
  language,
}: {
  codes: readonly string[];
  reviewed: boolean;
  language: Language;
}) {
  const m = messages[language];
  if (!reviewed) return <p className="text-xs text-muted-foreground">{m.unreviewed}</p>;
  if (codes.length === 0) return null;
  return (
    <p className="text-xs leading-5 text-muted-foreground">
      <span className="font-medium text-foreground">{m.allergens}: </span>
      {codes.map((code) => allergenNames[language][code] ?? m.unreviewed).join("\u00a0· ")}
    </p>
  );
}

// One sheet per dish: what it is, then its options, then how many and the button that adds them. Required
// groups start empty: nothing is preselected, so every required choice is the guest's own.
export function DishSheet(props: Props) {
  // Adding the dish clears it at once; the sheet keeps showing the dish while it slides down.
  const item = useClosingContent(props.item !== null, props.item);
  return (
    <Drawer
      open={props.item !== null}
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
      showSwipeHandle
    >
      <DrawerContent className="mx-auto max-h-[90dvh] w-full max-w-xl">
        {item && <DishContent key={item.id} {...props} item={item} />}
      </DrawerContent>
    </Drawer>
  );
}

function DishContent({
  item,
  groups,
  defaultLanguage,
  language,
  disabled,
  lines,
  details = false,
  add,
}: Props & { item: MenuItem }) {
  const m = orderMessages[language];
  const menu = messages[language];
  const [selected, setSelected] = useState<string[]>([]);
  const [choicesChanged, setChoicesChanged] = useState(false);
  const [wanted, setWanted] = useState(1);
  const photo = usePhoto(details ? item.imageId : null);
  const own = itemGroups(item, groups);
  const kept = reconcileSelection(own, selected);
  if (kept.length < selected.length) {
    setSelected(kept);
    setChoicesChanged(true);
  }
  const tooMany = selected.length > MAX_OPTIONS_PER_LINE;
  const options = own.flatMap((group) => group.options).filter((o) => selected.includes(o.id));
  const missing = missingGroups(item, groups, selected);
  const reason = unavailableReason(item, groups);
  const needsChoice = !reason && missing.length > 0;
  const price = unitPriceCents(item, options);
  // Another choice of options may already be in the cart, with less room left.
  const room = addableQuantity(lines, item, options);
  const quantity = Math.max(1, Math.min(wanted, room));
  const name = displayName(item, defaultLanguage, language);
  const description = details ? descriptionIn(item, name.language) : null;
  const dishPrice = formatMoney(dishPriceCents(item), language);
  const label = (value: Parameters<typeof displayName>[0]) =>
    displayName(value, defaultLanguage, language);
  const inGroup = (group: OptionGroup) =>
    selected.filter((id) => group.options.some((option) => option.id === id));
  function choose(group: OptionGroup, ids: string[]) {
    setChoicesChanged(false);
    const others = selected.filter((id) => !group.options.some((option) => option.id === id));
    setSelected([...others, ...ids]);
  }
  return (
    <>
      {/* Below the handle strip, outside the scrolling content, so it is always within reach: the way
          to close for anyone who does not swipe. Over a photo it is solid, with a shadow and a ring,
          so it stands out on a white plate as on a dark dish; no backdrop blur, which Chromium painted
          in the wrong colour on the indigo theme. It then sits inside the photo's corner, 12px from
          its top and right edges. */}
      <DrawerClose
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.close}
            className={cn(
              "absolute top-8 right-3 z-10 rounded-full",
              photo.shown && "right-7 bg-card shadow-md ring-1 ring-foreground/10 hover:bg-card",
            )}
          />
        }
      >
        <X />
      </DrawerClose>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Inside the sheet's side margins, with the card photos' rounded corners, so it never looks
            wider than the rounded sheet above it. */}
        {photo.shown && (
          <div className="px-4">
            <DishPhoto
              imageId={photo.shown}
              onError={photo.fail}
              className={cn(
                "aspect-4/3 max-h-[40dvh] w-full",
                reason === "SOLD_OUT" && "opacity-60 grayscale",
              )}
            />
          </div>
        )}
        <div className="space-y-2 px-4 pt-5 pb-4">
          {/* Without a photo the first row leaves room for the close button. */}
          <div className={cn("space-y-1", !photo.shown && "pr-12")}>
            <DrawerTitle
              lang={name.language}
              className="text-xl leading-snug font-bold tracking-tight wrap-break-word sm:text-2xl"
            >
              {name.text}
              {details && item.itemCode && (
                <span className="ml-2 text-sm font-medium tracking-normal text-muted-foreground">
                  {item.itemCode}
                </span>
              )}
            </DrawerTitle>
            {details && (
              <DishPrice
                className="text-lg font-semibold"
                regular={
                  item.salePriceCents === null ? null : formatMoney(item.priceCents, language)
                }
                regularLabel={m.regularPrice}
                percentOff={salePercentOff(item)}
              >
                {hasExtraCost(item, groups) ? m.fromPrice(dishPrice) : dishPrice}
              </DishPrice>
            )}
          </div>
          {description && (
            <p
              lang={name.language}
              className="leading-6 whitespace-pre-wrap text-muted-foreground wrap-break-word"
            >
              {description}
            </p>
          )}
          {/* The dish's allergens and those of the options chosen so far. A pending review is
              said once, beside the button it disables. */}
          {reason !== "UNREVIEWED" && (
            <AllergenLine
              codes={combinedAllergens(item, options)}
              reviewed={item.allergenReviewed}
              language={language}
            />
          )}
        </div>
        {own.length > 0 && (
          <div className="space-y-6 px-4 pt-2 pb-4">
            {own.map((group) => {
              const groupName = label(group);
              const chosen = inGroup(group);
              const heading = (
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span
                    lang={groupName.language}
                    className="min-w-0 text-lg font-bold wrap-break-word"
                  >
                    {groupName.text}
                  </span>
                  <span
                    className={cn(
                      "text-sm whitespace-nowrap",
                      missing.includes(group) ? "text-warning-foreground" : "text-muted-foreground",
                    )}
                  >
                    {m.rule(group.minSelect, group.maxSelect)}
                    {group.maxSelect > 1 && ` · ${chosen.length}/${group.maxSelect}`}
                  </span>
                </span>
              );
              // A required single choice is a radio group; anything else is a checklist with a
              // maximum, where a single optional choice is replaced by tapping another.
              if (group.minSelect > 0 && group.maxSelect === 1)
                return (
                  <fieldset key={group.id}>
                    <legend className="w-full pb-1">{heading}</legend>
                    <RadioGroup
                      className="gap-0 divide-y"
                      value={chosen[0] ?? null}
                      onValueChange={(value) => choose(group, [String(value)])}
                      aria-label={groupName.text}
                    >
                      {group.options.map((option) => (
                        <OptionRow
                          key={option.id}
                          option={option}
                          label={label(option)}
                          language={language}
                          soldOut={menu.soldOut}
                          dimmed={!option.isAvailable}
                          control={
                            <RadioGroupItem value={option.id} disabled={!option.isAvailable} />
                          }
                        />
                      ))}
                    </RadioGroup>
                  </fieldset>
                );
              return (
                <fieldset key={group.id} className="divide-y">
                  <legend className="w-full pb-1">{heading}</legend>
                  {group.options.map((option) => {
                    const checked = chosen.includes(option.id);
                    const full = group.maxSelect > 1 && chosen.length >= group.maxSelect;
                    // At the maximum, the other options rest until one is unchecked.
                    const blocked = !option.isAvailable || (!checked && full);
                    return (
                      <OptionRow
                        key={option.id}
                        option={option}
                        label={label(option)}
                        language={language}
                        soldOut={menu.soldOut}
                        dimmed={blocked}
                        control={
                          <Checkbox
                            checked={checked}
                            disabled={blocked}
                            onCheckedChange={(next) =>
                              choose(
                                group,
                                !next
                                  ? chosen.filter((id) => id !== option.id)
                                  : group.maxSelect === 1
                                    ? [option.id]
                                    : [...chosen, option.id],
                              )
                            }
                          />
                        }
                      />
                    );
                  })}
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
      <div className="space-y-2 border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* Why the button rests, beside the button itself, since the header may be scrolled away. */}
        {reason && (
          <p className="text-center text-sm text-muted-foreground">
            {reason === "SOLD_OUT" ? menu.soldOut : menu.unreviewed}
          </p>
        )}
        {!reason && (tooMany || choicesChanged || room === 0) && (
          <p role="status" className="text-center text-sm text-muted-foreground">
            {tooMany
              ? m.optionLimit(MAX_OPTIONS_PER_LINE)
              : room === 0
                ? m.limits
                : m.choicesChanged}
          </p>
        )}
        <div className="flex items-center gap-3">
          <QuantityStepper
            className="h-12"
            quantity={quantity}
            change={setWanted}
            canDecrease={!disabled && quantity > 1}
            canIncrease={!disabled && reason === null && quantity < room}
            name={name.text}
            language={language}
          />
          <Button
            size="lg"
            className="min-w-0 flex-1 px-3"
            disabled={disabled || reason !== null || missing.length > 0 || tooMany || room === 0}
            onClick={() => add(item, selected, quantity)}
          >
            {/* Group names are restaurant text and may be one long word. */}
            <span className={cn("min-w-0 wrap-break-word", needsChoice && "line-clamp-2")}>
              {needsChoice
                ? m.chooseGroups(missing.map((group) => label(group).text).join(" · "))
                : m.addFor(formatMoney(price * quantity, language))}
            </span>
          </Button>
        </div>
      </div>
    </>
  );
}

function OptionRow({
  option,
  label,
  language,
  soldOut,
  dimmed,
  control,
}: {
  option: MenuOption;
  label: { text: string; language: Language };
  language: Language;
  soldOut: string;
  dimmed: boolean;
  control: ReactNode;
}) {
  const m = orderMessages[language];
  return (
    <label
      className={cn(
        "flex min-h-13 min-w-0 cursor-pointer items-center gap-3 py-2.5 has-data-checked:font-semibold",
        dimmed && "cursor-not-allowed text-muted-foreground",
      )}
    >
      {control}
      <span className="min-w-0 flex-1">
        <span lang={label.language} className="wrap-break-word">
          {label.text}
        </span>
        {option.allergenCodes.length > 0 && (
          <span className="block text-xs font-normal text-muted-foreground">
            {option.allergenCodes.map((code) => allergenNames[language][code] ?? code).join(" · ")}
          </span>
        )}
      </span>
      <span className="shrink-0 text-right font-normal text-muted-foreground tabular-nums">
        {!option.isAvailable
          ? soldOut
          : option.priceDeltaCents > 0 && m.extra(formatMoney(option.priceDeltaCents, language))}
      </span>
    </label>
  );
}
