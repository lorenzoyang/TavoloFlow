import { formatTime } from "@/lib/format";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";

// When a live page last read the server, beside its title. The dot is green while the page is current
// and red once updates have stopped, which the page then explains in a notice. Phones show the time alone.
export function SyncStatus({ receivedAt, stalled }: { receivedAt?: number; stalled: boolean }) {
  const language = useStaffLanguage();
  const c = staffMessages[language];
  const time = receivedAt ? formatTime(receivedAt, language) : null;
  return (
    <p className="flex items-center gap-1.5 text-sm whitespace-nowrap text-muted-foreground tabular-nums">
      <span
        aria-hidden="true"
        className={cn(
          "size-2 shrink-0 rounded-full",
          stalled ? "bg-destructive" : time ? "bg-success" : "bg-muted-foreground/40",
        )}
      />
      {time && (
        <span aria-hidden="true" className="sm:hidden">
          {time}
        </span>
      )}
      <span className={cn(time && "sr-only sm:not-sr-only")}>
        {time ? c.synced(time) : c.notSynced}
      </span>
    </p>
  );
}
