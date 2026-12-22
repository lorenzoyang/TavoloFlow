import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

// A page's "add" action. Phones show only the plus, so the title or search beside it keeps its width.
export function CreateButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      aria-label={label}
      className="max-sm:size-11 max-sm:px-0"
      disabled={disabled}
      onClick={onClick}
    >
      <Plus />
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}
