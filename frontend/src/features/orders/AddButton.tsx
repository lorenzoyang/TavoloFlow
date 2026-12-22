import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

// Adds a dish to a cart: a small round button inside a 44px tap area. Once the dish is in the cart it
// is filled and carries the number of portions; a new count remounts the number to replay its pop.
export function AddButton({
  label,
  count,
  disabled,
  add,
  className,
}: {
  label: string;
  count: number;
  disabled: boolean;
  add: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={add}
      className={cn(
        "group relative flex size-11 shrink-0 items-center justify-center outline-none",
        className,
      )}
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
