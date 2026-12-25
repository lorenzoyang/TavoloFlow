import type { ReactNode } from "react";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { DishPrice } from "@/components/dish-price";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { dishPriceCents } from "@/features/orders/options";
import { formatMoney } from "@/lib/format";
import { displayName } from "@/lib/language";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { Menu, MenuItem } from "./api";
import { ItemThumbnail } from "./ItemImage";
import type { MenuEditor } from "./MenuEditorSheet";
import { allergenLabel, menuMessages } from "./messages";

// The dishes as compact cards. Marking one sold out is the everyday task: its switch is always one tap,
// at the right for staff and beside the owner's edit actions below.
export function MenuDishList({
  menu,
  items,
  owner,
  disabled,
  showCategory,
  open,
  toggleAvailability,
  inlineResult,
}: {
  menu: Menu;
  items: MenuItem[];
  owner: boolean;
  disabled: boolean;
  // The list mixes categories (all dishes, or a search), so each dish names its own.
  showCategory: boolean;
  open: (editor: MenuEditor) => void;
  toggleAvailability: (item: MenuItem) => void;
  inlineResult: (id: string) => ReactNode;
}) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  const categoryNames = new Map(
    menu.categories.map((category) => [
      category.id,
      displayName(category, menu.defaultLanguage, language).text,
    ]),
  );
  const allergenNames = (codes: string[]) =>
    codes
      .map((code) =>
        allergenLabel(
          menu.allergens.find((option) => option.code === code) ?? { code, label: code },
          language,
        ),
      )
      .join(" · ");
  return (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {items.map((item) => {
        const name = displayName(item, menu.defaultLanguage, language).text;
        const toggle = (
          <Switch
            aria-label={m.availability(name)}
            checked={item.isAvailable}
            disabled={disabled || (!item.isAvailable && !item.allergenReviewed)}
            onCheckedChange={() => toggleAvailability(item)}
          />
        );
        return (
          <li key={item.id} className="surface flex min-w-0 flex-col gap-2 p-3">
            <div className="flex items-start gap-3">
              {item.imageId && (
                <ItemThumbnail
                  imageId={item.imageId}
                  className={cn("size-14", !item.isAvailable && "opacity-60 grayscale")}
                />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <h2
                  className={cn(
                    "font-semibold wrap-break-word",
                    !item.isAvailable && "text-muted-foreground",
                  )}
                >
                  {name}
                  {item.itemCode && (
                    <span className="ml-1.5 text-sm font-medium text-muted-foreground">
                      {item.itemCode}
                    </span>
                  )}
                </h2>
                {!owner && !item.isAvailable && <p className="text-sm font-medium">{m.soldOut}</p>}
                {showCategory && (
                  <p className="text-xs text-muted-foreground wrap-break-word">
                    {categoryNames.get(item.categoryId)}
                  </p>
                )}
                {item.allergenReviewed ? (
                  <p className="text-xs leading-5 text-muted-foreground">
                    {item.allergenCodes.length > 0
                      ? m.allergenLine(allergenNames(item.allergenCodes))
                      : m.reviewedEmpty}
                  </p>
                ) : (
                  <p className="text-sm text-destructive">{m.unreviewed}</p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <DishPrice
                  stacked
                  className="font-semibold"
                  regular={
                    item.salePriceCents === null ? null : formatMoney(item.priceCents, language)
                  }
                  regularLabel={m.regularPrice}
                >
                  {formatMoney(dishPriceCents(item), language)}
                </DishPrice>
                {!owner && toggle}
              </div>
            </div>
            {owner && (
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-2">
                {toggle}
                <span
                  className={cn(
                    "text-sm font-medium",
                    item.isAvailable ? "text-success" : "text-muted-foreground",
                  )}
                >
                  {item.isAvailable ? m.available : m.soldOut}
                </span>
                <Button
                  variant="ghost"
                  className="ml-auto px-2 sm:px-4"
                  disabled={disabled}
                  aria-label={m.editOf(name)}
                  onClick={() => open({ kind: "item", value: item, categoryId: item.categoryId })}
                >
                  <Pencil className="max-sm:hidden" />
                  {m.edit}
                </Button>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger
                    render={<Button variant="ghost" size="icon" aria-label={m.moreActions(name)} />}
                  >
                    <MoreHorizontal />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-auto min-w-44">
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={disabled}
                      onClick={() => open({ kind: "delete", resource: "items", id: item.id, name })}
                    >
                      <Trash2 />
                      {m.remove}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            {inlineResult(item.id)}
          </li>
        );
      })}
    </ul>
  );
}
