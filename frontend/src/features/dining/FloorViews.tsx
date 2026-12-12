import { KeyRound, Plus } from "lucide-react";
import { LoadingState } from "@/components/loading-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BillSummary } from "@/features/billing/state";
import { formatDateTime, formatMoney, formatTime } from "@/lib/format";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { CodeResult, FloorTable } from "./api";
import { diningMessages } from "./messages";

// Empty tables open on tap; dining tables show their opening time, unsent kitchen work and amount.
// The label has the first line to itself and never breaks inside a word: a long one ends in an ellipsis,
// with the whole label in the accessible name and the tooltip, and opening or selecting the table names
// it in full.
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
        "flex min-h-28 min-w-0 flex-col justify-between gap-2 rounded-2xl border p-3 text-left shadow-xs transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        session
          ? "border-primary/25 bg-accent hover:border-primary/60"
          : table.isEnabled
            ? "bg-card hover:border-primary/40"
            : "border-dashed bg-muted/70 shadow-none",
        selected && "ring-2 ring-primary",
      )}
    >
      <span className="block truncate text-2xl leading-tight font-semibold">
        {table.tableLabel}
      </span>
      {session ? (
        <span className="space-y-0.5">
          <span className="block text-xs text-muted-foreground">
            {m.openedAt(formatTime(session.openedAt, language))}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold tabular-nums">
              {formatMoney(session.totalAmountCents, language)}
            </span>
            {session.newItemCount > 0 && <Badge variant="warning">{session.newItemCount}</Badge>}
          </span>
        </span>
      ) : (
        <span className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          {table.isEnabled ? m.freeShort : m.disabled}
          {table.isEnabled && <Plus aria-hidden="true" className="size-4 shrink-0" />}
        </span>
      )}
    </button>
  );
}

// The selected visit: status, the join code on request (only where the restaurant requires one),
// then its bill (rendered by the caller).
export function SessionSummary({
  session,
  codeRequired,
  code,
  disabled,
  viewCode,
}: {
  session: BillSummary | undefined;
  codeRequired: boolean;
  code: CodeResult | null;
  disabled: boolean;
  viewCode: () => void;
}) {
  const language = useStaffLanguage();
  const m = diningMessages[language];
  if (!session) return <LoadingState label={m.loadingVisit} />;
  const active = session.status === "ACTIVE";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <Badge variant={active ? "default" : "secondary"}>{active ? m.active : m.ended}</Badge>
        <span>{m.openedOn(formatDateTime(session.openedAt, language))}</span>
        {active && <span>{m.orders(session.orderCount)}</span>}
      </div>
      {active &&
        codeRequired &&
        (code?.sessionId === session.sessionId ? (
          <div className="space-y-2 rounded-2xl border border-primary/25 bg-accent p-4">
            <label htmlFor="staff-join-code" className="text-sm font-medium">
              {m.codeLabel}
            </label>
            <Input
              id="staff-join-code"
              readOnly
              value={code.joinCode}
              className="h-16 bg-card pl-[0.5em] text-center font-mono text-4xl font-semibold tracking-[0.5em]"
              onFocus={(e) => e.target.select()}
            />
          </div>
        ) : (
          <Button variant="outline" className="w-full" disabled={disabled} onClick={viewCode}>
            <KeyRound />
            {m.showCode}
          </Button>
        ))}
    </div>
  );
}
