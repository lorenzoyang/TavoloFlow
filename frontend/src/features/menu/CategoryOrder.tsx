import { useId, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { displayName } from "@/lib/language";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import type { Menu } from "./api";
import { menuMessages } from "./messages";

// The restaurant's categories with arrows that save each step at once, opened from "Manage categories".
export function CategoryOrder({
  menu,
  disabled,
  move,
  close,
  result,
}: {
  menu: Menu;
  disabled: boolean;
  move: (index: number, by: number) => void;
  close: () => void;
  // The last step's saved or failed notice.
  result: ReactNode;
}) {
  const id = useId();
  const language = useStaffLanguage();
  const m = menuMessages[language];
  return (
    <section aria-labelledby={id} className="surface space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id={id} className="font-semibold">
            {m.sortCategories}
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">{m.categoryOrderHint}</p>
        </div>
        <Button variant="outline" onClick={close}>
          {staffMessages[language].close}
        </Button>
      </div>
      <ol className="divide-y">
        {menu.categories.map((category, index) => {
          const name = displayName(category, menu.defaultLanguage, language).text;
          return (
            <li key={category.id} className="flex items-center gap-3 py-2">
              <span className="min-w-0 flex-1 text-sm font-medium wrap-break-word">{name}</span>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={m.moveUp(name)}
                  disabled={disabled || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={m.moveDown(name)}
                  disabled={disabled || index === menu.categories.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      {result}
    </section>
  );
}
