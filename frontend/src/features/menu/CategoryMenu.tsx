import { ArrowDownUp, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { displayName } from "@/lib/language";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import type { Category, Menu, MenuItem } from "./api";
import type { MenuEditor } from "./MenuEditorSheet";
import { menuMessages } from "./messages";

// The owner's less frequent category work, beside the category filter: all categories first, then the
// one the filter shows.
export function CategoryMenu({
  menu,
  selected,
  items,
  disabled,
  reordering,
  open,
  sortCategories,
}: {
  menu: Menu;
  selected: Category | undefined;
  // The selected category's dishes, in their order.
  items: MenuItem[];
  disabled: boolean;
  // Sorting starts from the current order, so it also waits for a fresh menu.
  reordering: boolean;
  open: (editor: MenuEditor) => void;
  sortCategories: () => void;
}) {
  const language = useStaffLanguage();
  const m = menuMessages[language];
  const name = selected && displayName(selected, menu.defaultLanguage, language).text;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            aria-label={m.manageCategories}
            className="max-sm:size-11 max-sm:px-0"
          />
        }
      >
        <MoreHorizontal />
        <span className="max-sm:hidden">{m.manageCategories}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        <DropdownMenuItem disabled={disabled} onClick={() => open({ kind: "category" })}>
          <Plus />
          {m.addCategory}
        </DropdownMenuItem>
        {menu.categories.length > 1 && (
          <DropdownMenuItem disabled={disabled || !reordering} onClick={sortCategories}>
            <ArrowDownUp />
            {m.sortCategories}
          </DropdownMenuItem>
        )}
        {menu.categories.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="max-w-60 leading-5 font-normal wrap-break-word">
                {name ?? m.pickCategory}
              </DropdownMenuLabel>
              {selected && name && (
                <>
                  {items.length > 1 && (
                    <DropdownMenuItem
                      disabled={disabled || !reordering}
                      onClick={() =>
                        open({
                          kind: "item-order",
                          snapshot: {
                            category: selected,
                            defaultLanguage: menu.defaultLanguage,
                            items,
                          },
                        })
                      }
                    >
                      <ArrowDownUp />
                      {m.sortItems}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    disabled={disabled}
                    onClick={() => open({ kind: "category", value: selected })}
                  >
                    <Pencil />
                    {m.editCategory}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={disabled}
                    onClick={() =>
                      open({ kind: "delete", resource: "categories", id: selected.id, name })
                    }
                  >
                    <Trash2 />
                    {m.removeCategory}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
