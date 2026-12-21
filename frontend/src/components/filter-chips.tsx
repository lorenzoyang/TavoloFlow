import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type FilterChip = { value: string; label: string; lang?: string };

// A single-choice filter. Phones swipe one row sideways instead of wrapping into several rows;
// wide screens wrap it.
export function FilterChips({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: FilterChip[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <nav
      aria-label={label}
      className="flex gap-0.5 overflow-x-auto py-1 scrollbar-none lg:flex-wrap lg:overflow-visible [&::-webkit-scrollbar]:hidden"
    >
      {items.map((item) => {
        const pressed = item.value === value;
        return (
          <Button
            key={item.value}
            variant={pressed ? "default" : "ghost"}
            aria-pressed={pressed}
            lang={item.lang}
            className={cn("rounded-full", !pressed && "text-muted-foreground")}
            onClick={() => onChange(item.value)}
          >
            <span className="max-w-56 truncate">{item.label}</span>
          </Button>
        );
      })}
    </nav>
  );
}
