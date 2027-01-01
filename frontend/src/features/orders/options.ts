import type { MenuItem, MenuOption, OptionGroup } from "../menu/api.ts";
import type { Names } from "../../lib/language.ts";

// Pure, node-tested option rules shared by the dish sheet and the cart. The server applies the
// same rules again when the order arrives (OrderOptions.Resolve).

// What a cart line keeps of each chosen option, like the dish snapshot it keeps.
export type ChosenOption = Names & { id: string; groupId: string; priceDeltaCents: number };
export type SelectionIssue = "missing" | "tooMany" | "unavailable" | "unknown";
type Dish = Pick<MenuItem, "optionGroupIds">;
export const MAX_OPTIONS_PER_LINE = 50;

// The dish's groups in the restaurant-wide order.
export function itemGroups(item: Dish, groups: readonly OptionGroup[]): OptionGroup[] {
  const ids = new Set(item.optionGroupIds);
  return groups.filter((group) => ids.has(group.id));
}

const picked = (group: OptionGroup, chosen: ReadonlySet<string>) =>
  group.options.filter((option) => chosen.has(option.id));

// An open sheet follows menu refreshes. If a group's maximum shrinks below the choices
// still available, leave that group for the customer to choose again.
export function reconcileSelection(groups: readonly OptionGroup[], optionIds: readonly string[]) {
  const chosen = new Set(optionIds);
  const kept = new Set<string>();
  for (const group of groups) {
    const available = picked(group, chosen).filter((option) => option.isAvailable);
    if (available.length <= group.maxSelect) {
      for (const option of available) kept.add(option.id);
    }
  }
  return optionIds.filter((id) => kept.has(id));
}

// The required groups that still lack choices, in display order.
export function missingGroups(
  item: Dish,
  groups: readonly OptionGroup[],
  optionIds: readonly string[],
): OptionGroup[] {
  const chosen = new Set(optionIds);
  return itemGroups(item, groups).filter((group) => picked(group, chosen).length < group.minSelect);
}

// Null when the choice fits the dish's current groups.
export function selectionIssue(
  item: Dish,
  groups: readonly OptionGroup[],
  optionIds: readonly string[],
): SelectionIssue | null {
  if (optionIds.length > MAX_OPTIONS_PER_LINE) return "tooMany";
  const chosen = new Set(optionIds);
  if (chosen.size !== optionIds.length) return "unknown";
  let matched = 0;
  let issue: SelectionIssue | null = null;
  for (const group of itemGroups(item, groups)) {
    const options = picked(group, chosen);
    matched += options.length;
    if (options.some((option) => !option.isAvailable)) issue ??= "unavailable";
    else if (options.length > group.maxSelect) issue ??= "tooMany";
    else if (options.length < group.minSelect) issue ??= "missing";
  }
  return matched === chosen.size ? issue : "unknown";
}

// The chosen options in display order: group order, then each option's order within its group.
export function chosenOptions(
  item: Dish,
  groups: readonly OptionGroup[],
  optionIds: readonly string[],
): ChosenOption[] {
  const chosen = new Set(optionIds);
  return itemGroups(item, groups).flatMap((group) =>
    picked(group, chosen).map((option) => ({
      id: option.id,
      groupId: option.groupId,
      nameZh: option.nameZh,
      nameIt: option.nameIt,
      nameEn: option.nameEn,
      priceDeltaCents: option.priceDeltaCents,
    })),
  );
}

// What one portion of the dish costs before options: its sale price while it is on sale.
export const dishPriceCents = (item: Pick<MenuItem, "priceCents" | "salePriceCents">) =>
  item.salePriceCents ?? item.priceCents;

// How much the sale takes off the regular price, in whole percent rounded down so the menu never
// promises more than it gives; null without a sale, or with one below 1%.
export function salePercentOff(
  item: Pick<MenuItem, "priceCents" | "salePriceCents">,
): number | null {
  if (item.salePriceCents === null) return null;
  const percent = Math.floor(((item.priceCents - item.salePriceCents) * 100) / item.priceCents);
  return percent > 0 ? percent : null;
}

// The price of one portion with its options, which a sale never reduces. An unsafe sum fails
// Number.isSafeInteger for the caller.
export function unitPriceCents(
  item: Pick<MenuItem, "priceCents" | "salePriceCents">,
  options: readonly Pick<MenuOption, "priceDeltaCents">[],
): number {
  return Number(
    options.reduce(
      (sum, option) => sum + BigInt(option.priceDeltaCents),
      BigInt(dishPriceCents(item)),
    ),
  );
}

// Every required group still has enough options that aren't sold out.
export function optionsInStock(item: Dish, groups: readonly OptionGroup[]): boolean {
  return itemGroups(item, groups).every(
    (group) => group.options.filter((option) => option.isAvailable).length >= group.minSelect,
  );
}

// Why a dish cannot enter the cart, or null when it can. Being sold out comes first, so the menu card
// and the dish sheet name the same reason.
export function unavailableReason(
  item: Pick<MenuItem, "isAvailable" | "allergenReviewed" | "optionGroupIds">,
  groups: readonly OptionGroup[],
): "SOLD_OUT" | "UNREVIEWED" | null {
  if (!item.isAvailable || !optionsInStock(item, groups)) return "SOLD_OUT";
  return item.allergenReviewed ? null : "UNREVIEWED";
}

export function orderable(
  item: Pick<MenuItem, "isAvailable" | "allergenReviewed" | "optionGroupIds">,
  groups: readonly OptionGroup[],
): boolean {
  return unavailableReason(item, groups) === null;
}

// Some option costs extra, so the menu shows the dish's price as a starting price.
export function hasExtraCost(item: Dish, groups: readonly OptionGroup[]): boolean {
  return itemGroups(item, groups).some((group) =>
    group.options.some((option) => option.priceDeltaCents > 0),
  );
}

// The dish's allergens followed by the chosen options' own, without repeats.
export function combinedAllergens(
  item: Pick<MenuItem, "allergenCodes">,
  options: readonly Pick<MenuOption, "allergenCodes">[],
): string[] {
  return [
    ...new Set([...item.allergenCodes, ...options.flatMap((option) => option.allergenCodes)]),
  ];
}
