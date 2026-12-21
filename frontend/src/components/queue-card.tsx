import type { ReactNode } from "react";
import { Timer } from "lucide-react";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";

// How long work has waited, readable across the room: the kitchen and the pass share these colours.
export type WaitLevel = "normal" | "late" | "overdue";
const headers: Record<WaitLevel, string> = {
  normal: "bg-muted",
  late: "bg-warning-soft",
  overdue: "bg-destructive-soft",
};
const times: Record<WaitLevel, string> = {
  normal: "",
  late: "text-warning-soft-foreground",
  overdue: "text-destructive-soft-foreground",
};

// As many columns as fit, one on phones: cards never get narrower than a phone's.
export function QueueGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18.5rem),1fr))] items-start gap-4">
      {children}
    </div>
  );
}

// One card of a queue. Its header takes the colour of the longest wait inside it.
export function QueueCard({
  level = "normal",
  header,
  className,
  children,
}: {
  level?: WaitLevel;
  header: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article className={cn("surface min-w-0 overflow-hidden", className)}>
      <header className={cn("px-4 py-3", headers[level])}>{header}</header>
      {children}
    </article>
  );
}

export function WaitTime({ level, children }: { level: WaitLevel; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 font-bold whitespace-nowrap tabular-nums",
        times[level],
      )}
    >
      <Timer aria-hidden="true" className="size-4.5" />
      {children}
    </span>
  );
}

// What the guest asked for, on every line that is still to do.
export function LineRemark({ children }: { children: string }) {
  const c = staffMessages[useStaffLanguage()];
  return (
    <p className="rounded-lg bg-warning-soft px-3 py-2 text-base font-semibold whitespace-pre-wrap wrap-break-word text-warning-soft-foreground">
      {c.remark(children)}
    </p>
  );
}
