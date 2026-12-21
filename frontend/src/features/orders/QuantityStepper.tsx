import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Language } from "@/lib/language";
import { cn } from "@/lib/utils";
import { orderMessages } from "./messages";

// Portions of one dish, in the dish sheet and on each cart line. The caller decides the limits; name
// tells the lines of a cart apart.
export function QuantityStepper({
  quantity,
  change,
  canDecrease,
  canIncrease,
  name,
  language,
  className,
}: {
  quantity: number;
  change: (quantity: number) => void;
  canDecrease: boolean;
  canIncrease: boolean;
  name: string;
  language: Language;
  className?: string;
}) {
  const m = orderMessages[language];
  return (
    <div
      role="group"
      aria-label={`${m.quantity}: ${name}`}
      className={cn("flex w-fit shrink-0 items-center rounded-lg bg-secondary", className)}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${m.decrease}: ${name}`}
        disabled={!canDecrease}
        onClick={() => change(quantity - 1)}
      >
        <Minus />
      </Button>
      <span aria-live="polite" className="min-w-7 text-center text-lg font-semibold tabular-nums">
        {quantity}
      </span>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${m.increase}: ${name}`}
        disabled={!canIncrease}
        onClick={() => change(quantity + 1)}
      >
        <Plus />
      </Button>
    </div>
  );
}
