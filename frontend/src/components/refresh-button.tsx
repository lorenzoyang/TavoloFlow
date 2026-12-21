import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The quiet reread every live page keeps in its header; it turns while the page reads.
export function RefreshButton({
  label,
  fetching,
  disabled,
  onClick,
}: {
  label: string;
  fetching: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled || fetching}
      onClick={onClick}
    >
      <RefreshCw className={cn(fetching && "animate-spin")} />
    </Button>
  );
}
