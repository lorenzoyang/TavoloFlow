import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// A dish's price. While the dish is on sale, its regular price stands struck through before the sale
// price, with a hidden label so screen readers don't read two bare amounts. Guest and store pages pass
// the label in their own language; stacked puts the regular price on its own line for narrow columns.
// Customer menus also pass percentOff, a small badge that makes the sale stand out while scrolling.
export function DishPrice({
  children,
  regular,
  regularLabel,
  percentOff = null,
  stacked = false,
  className,
}: {
  children: ReactNode;
  regular: string | null;
  regularLabel: string;
  percentOff?: number | null;
  stacked?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "tabular-nums",
        stacked ? "flex flex-col items-end" : "inline-flex flex-wrap items-baseline gap-x-1.5",
        className,
      )}
    >
      {regular && (
        <s className="text-sm font-normal whitespace-nowrap text-muted-foreground">
          <span className="sr-only">{regularLabel} </span>
          {regular}
        </s>
      )}
      <span className="whitespace-nowrap">{children}</span>
      {percentOff !== null && (
        <Badge variant="soft" className="h-5 self-center px-1.5 font-semibold">
          −{percentOff}%
        </Badge>
      )}
    </span>
  );
}
