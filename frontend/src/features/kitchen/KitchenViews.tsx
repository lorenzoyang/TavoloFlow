import { useMemo } from "react";
import { Check, MoreHorizontal } from "lucide-react";
import { LineRemark, QueueCard, WaitTime } from "@/components/queue-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { OrderLine } from "@/features/orders/api";
import { formatTime, minutesSince } from "@/lib/format";
import { displayName } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { sessionDetail, sessionTitle } from "@/lib/session-label";
import { SessionName } from "@/components/session-name";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { KitchenOrder } from "./api";
import { formatKitchenOrderTime, formatKitchenWait, kitchenMessages } from "./messages";
import { waitLevel, type DishGroup } from "./state";

// What a card needs from the page to act on one of its lines.
export type LineControls = {
  now: number;
  // One operation at a time per order, and none on a view that is not known to be current.
  isLocked: (order: KitchenOrder) => boolean;
  ready: (order: KitchenOrder, line: OrderLine) => void;
  // Opens the confirmation; nothing is cancelled without it.
  cancel: (order: KitchenOrder, line: OrderLine) => void;
};

const waitedMinutes = (now: number, order: KitchenOrder) =>
  minutesSince(order.queuedAt ?? order.createdAt, now);

function LineActions({
  order,
  line,
  label,
  controls,
}: {
  order: KitchenOrder;
  line: OrderLine;
  label: string;
  controls: LineControls;
}) {
  const m = kitchenMessages[useStaffLanguage()];
  const locked = controls.isLocked(order);
  return (
    <>
      <Button
        variant="success"
        className="flex-1 font-semibold"
        disabled={locked}
        onClick={() => controls.ready(order, line)}
      >
        <Check />
        {m.ready}
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              disabled={locked}
              aria-label={m.moreActions(label)}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            variant="destructive"
            disabled={locked}
            onClick={() => controls.cancel(order, line)}
          >
            {m.cancelItem}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

// Every NEW line of one dish across the loaded orders, the longest wait first. Each line is still
// written on its own, so recovery and locking stay per order exactly as on the tickets.
export function DishCard({ group, controls }: { group: DishGroup; controls: LineControls }) {
  const language = useStaffLanguage();
  const m = kitchenMessages[language];
  const first = group.lines[0];
  const name = displayName(first.line, first.order.defaultLanguage, language);
  const minutes = waitedMinutes(controls.now, first.order);
  const level = waitLevel(minutes);
  return (
    <QueueCard
      level={level}
      header={
        // The total keeps its own column, so a long name never pushes it onto a line of its own.
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 lang={name.language} className="text-xl leading-tight font-bold wrap-break-word">
              {first.line.itemCode && (
                <span className="mr-2 text-sm font-semibold text-muted-foreground">
                  {first.line.itemCode}
                </span>
              )}
              {name.text}
            </h2>
            <WaitTime level={level}>{formatKitchenWait(minutes, language)}</WaitTime>
          </div>
          <span className="shrink-0 text-3xl leading-none font-bold tabular-nums">
            ×{group.quantity}
          </span>
        </div>
      }
    >
      <ul className="divide-y">
        {group.lines.map(({ order, line }) => (
          <li key={line.id} className="space-y-2 px-4 py-3">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-lg leading-snug font-bold wrap-break-word">
                  {sessionTitle(order, language)} ×{line.quantity}
                </p>
                <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground tabular-nums">
                  {/* The header already shows the longest wait, which is the first line's. */}
                  {group.lines.length > 1 && (
                    <span className="min-w-0 wrap-break-word">
                      {formatKitchenWait(waitedMinutes(controls.now, order), language)}
                    </span>
                  )}
                  {order.online && !order.online.requestedPickupAt && (
                    <span className="whitespace-nowrap">
                      {m.estimated(formatTime(order.online.estimatedAt, language))}
                    </span>
                  )}
                </p>
              </div>
              <div className="-mr-2 flex shrink-0 gap-1">
                <LineActions
                  order={order}
                  line={line}
                  label={`${sessionTitle(order, language)} · ${name.text}`}
                  controls={controls}
                />
              </div>
            </div>
            {order.online?.requestedPickupAt && (
              <p className="text-base font-semibold tabular-nums">
                {sessionDetail(order, language)?.time}
              </p>
            )}
            {/* Full width below the buttons, so a phone shows the choices on one or two lines. */}
            {line.options.length > 0 && (
              <p className="text-base leading-snug font-medium wrap-break-word">
                {optionSummary(line.options, order.defaultLanguage, language)}
              </p>
            )}
            {line.remark && <LineRemark>{line.remark}</LineRemark>}
          </li>
        ))}
      </ul>
    </QueueCard>
  );
}

// Keep every line in its original position until the whole ticket is processed. The kitchen sees what to
// make and when: no amounts, no order IDs, times to the minute.
export function OrderTicket({
  order,
  today,
  controls,
}: {
  order: KitchenOrder;
  today: string;
  controls: LineControls;
}) {
  const language = useStaffLanguage();
  const m = kitchenMessages[language];
  const c = staffMessages[language];
  const orderedAt = useMemo(
    () => formatKitchenOrderTime(order.createdAt, today, language),
    [order.createdAt, today, language],
  );
  const cancelled = order.items.every((i) => i.status === "CANCELLED");
  const waiting = order.items.filter((i) => i.status === "NEW").length;
  const minutes = waitedMinutes(controls.now, order);
  const level = order.status === "NEW" ? waitLevel(minutes) : "normal";
  return (
    <QueueCard
      level={level}
      className={cn(cancelled && "bg-muted/60")}
      header={
        <>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <h2 className="min-w-0 grow basis-32 text-2xl leading-tight font-bold">
              <SessionName session={order} />
            </h2>
            {order.status === "NEW" ? (
              <WaitTime level={level}>{formatKitchenWait(minutes, language)}</WaitTime>
            ) : (
              <Badge variant={cancelled ? "outline" : "success"}>
                {cancelled ? m.allCancelled : m.processed}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground tabular-nums">
            <time dateTime={order.createdAt}>{orderedAt}</time>
            {waiting > 0 && <span>{m.itemsWaiting(waiting, order.items.length)}</span>}
            {order.status === "PROCESSED" && order.processedAt && (
              <span>{m.processedAt(formatTime(order.processedAt, language))}</span>
            )}
          </p>
        </>
      }
    >
      <ul className="divide-y">
        {order.items.map((line) => {
          const name = displayName(line, order.defaultLanguage, language);
          const compact = order.status === "NEW" && line.status !== "NEW";
          return (
            <li
              key={line.id}
              className={cn(
                "space-y-2 px-4 py-3",
                compact && "space-y-0.5 py-2 text-sm text-muted-foreground",
              )}
            >
              <div className="flex items-start gap-2">
                {line.status === "READY" && (
                  <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
                )}
                <p
                  lang={name.language}
                  className={cn(
                    "min-w-0 flex-1 font-medium wrap-break-word",
                    !compact && "text-lg leading-snug",
                    line.status === "NEW" && "font-bold",
                    line.status === "CANCELLED" && "text-muted-foreground line-through",
                  )}
                >
                  {line.itemCode && (
                    <span className="mr-2 text-sm font-semibold text-muted-foreground">
                      {line.itemCode}
                    </span>
                  )}
                  {name.text} ×{line.quantity}
                </p>
                {/* A full card adds the time to the state; a compact line keeps the state alone. */}
                {line.status !== "NEW" && (
                  <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                    {!compact && line.status === "READY" && line.readyAt
                      ? m.readyAt(formatTime(line.readyAt, language))
                      : !compact && line.status === "CANCELLED" && line.cancelledAt
                        ? m.cancelledAt(formatTime(line.cancelledAt, language))
                        : m.item[line.status]}
                  </span>
                )}
              </div>
              {line.options.length > 0 && (
                <p
                  className={cn(
                    "wrap-break-word",
                    !compact && "text-base leading-snug font-medium",
                    line.status === "CANCELLED" && "text-muted-foreground line-through",
                  )}
                >
                  {optionSummary(line.options, order.defaultLanguage, language)}
                </p>
              )}
              {line.remark &&
                (line.status === "NEW" ? (
                  <LineRemark>{line.remark}</LineRemark>
                ) : (
                  !compact && (
                    <p className="text-sm whitespace-pre-wrap wrap-break-word text-muted-foreground">
                      {c.remark(line.remark)}
                    </p>
                  )
                ))}
              {line.status === "NEW" && (
                <div className="-mr-2 flex gap-1">
                  <LineActions order={order} line={line} label={name.text} controls={controls} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </QueueCard>
  );
}
