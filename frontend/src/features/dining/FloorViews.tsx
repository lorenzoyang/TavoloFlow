import { KeyRound, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney, formatTime } from "@/lib/format";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { CodeResult, FloorTable } from "./api";
import { diningMessages } from "./messages";

// A dining table is a white card with its waiting dishes and amount; a free one is only an outline,
// which opens on tap. The label has the first line to itself and never breaks inside a word: a long one
// ends in an ellipsis, with the whole label in the accessible name and the tooltip, and opening or
// selecting the table names it in full.
export function TableTile({
  table,
  selected,
  disabled,
  onSelect,
}: {
  table: FloorTable;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const language = useStaffLanguage();
  const m = diningMessages[language];
  const session = table.session;
  const status = session
    ? m.tileStatus(session.newItemCount, formatMoney(session.totalAmountCents, language))
    : table.isEnabled
      ? m.tileFree
      : m.disabled;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={session ? selected : undefined}
      aria-label={m.tile(table.tableLabel, status)}
      title={table.tableLabel}
      onClick={onSelect}
      className={cn(
        "surface flex min-h-32 min-w-0 flex-col justify-between gap-2 p-2.5 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 @md:p-3.5",
        !session && "border-foreground/15 bg-transparent text-muted-foreground shadow-none",
        !session && !table.isEnabled && "border-dashed bg-muted",
        selected && "ring-2 ring-primary",
      )}
    >
      <span className="block w-full space-y-1.5">
        <span className="block truncate text-2xl leading-tight font-bold">{table.tableLabel}</span>
        {!!session?.newItemCount && (
          <Badge variant="warning" className="font-semibold tabular-nums">
            {m.waiting} {session.newItemCount}
          </Badge>
        )}
      </span>
      {session ? (
        <span className="block">
          <span className="block font-semibold tabular-nums @md:text-lg">
            {formatMoney(session.totalAmountCents, language)}
          </span>
          <span className="block text-xs text-muted-foreground tabular-nums">
            {m.openedAt(formatTime(session.openedAt, language))}
          </span>
        </span>
      ) : (
        <span className="flex w-full items-center justify-between gap-2 text-sm">
          {table.isEnabled ? m.freeShort : m.disabled}
          {table.isEnabled && <Plus aria-hidden="true" className="size-4 shrink-0" />}
        </span>
      )}
    </button>
  );
}

// The visit's join code, shown on request to tell the guests of this table.
export function JoinCode({
  sessionId,
  code,
  disabled,
  viewCode,
}: {
  sessionId: string;
  code: CodeResult | null;
  disabled: boolean;
  viewCode: () => void;
}) {
  const m = diningMessages[useStaffLanguage()];
  if (code?.sessionId !== sessionId)
    return (
      <Button variant="outline" className="w-full" disabled={disabled} onClick={viewCode}>
        <KeyRound />
        {m.showCode}
      </Button>
    );
  return (
    <div className="space-y-2 rounded-2xl bg-accent p-4">
      <label htmlFor="staff-join-code" className="text-sm font-medium">
        {m.codeLabel}
      </label>
      <Input
        id="staff-join-code"
        readOnly
        value={code.joinCode}
        className="h-16 bg-card pl-[0.5em] text-center font-mono text-4xl font-semibold tracking-[0.5em] md:text-4xl"
        onFocus={(e) => e.target.select()}
      />
    </div>
  );
}
