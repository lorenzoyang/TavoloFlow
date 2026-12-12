import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Minus, Plus, ShoppingBag } from "lucide-react";
import { LoadingState } from "@/components/loading-state";
import { Notice, type NoticeTone } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { displayName, type Language } from "@/lib/language";
import type { PublicMenu } from "@/features/public-menu/api";
import type { useGuestVisit } from "@/features/guests/useGuestVisit";
import { accessOutcome } from "@/features/guests/state";
import { ApiError } from "@/lib/api";
import { cn, uniqueBy } from "@/lib/utils";
import { ordersKey, readOrders, type Order, type OrderItemStatus } from "./api";
import { orderMessages, type OrderMessage } from "./messages";
import { linePrice, totalCents, type CartLine } from "./state";
import { selectionIssue } from "./options";
import { optionNames, optionSummary } from "@/lib/options";
import type { useCart } from "./useCart";
import { formatMoney, formatTime } from "@/lib/format";

type Guest = ReturnType<typeof useGuestVisit>;

const statusBadge = {
  NEW: "secondary",
  READY: "success",
  CANCELLED: "outline",
} as const satisfies Record<OrderItemStatus, "secondary" | "success" | "outline">;

// Success is the only good news; menu changes and pauses are recoverable, never alarming errors.
const messageTone = (message: OrderMessage): NoticeTone =>
  message === "success" ? "success" : message === "unverified" ? "info" : "warning";

// A guest's view of an order: what was ordered and what it costs. The order's ID, the allergens the
// guest already saw on the menu and the original total before cancellations stay out of it.
function OrderCard({ order, language }: { order: Order; language: Language }) {
  const m = orderMessages[language];
  const cancelled = order.items.every((line) => line.status === "CANCELLED");
  return (
    <article className="space-y-3 rounded-2xl border bg-card p-4 shadow-xs">
      <header className="flex items-start justify-between gap-3">
        <p className="font-medium tabular-nums">{formatTime(order.createdAt, language)}</p>
        <Badge variant={order.status === "NEW" ? "secondary" : cancelled ? "outline" : "success"}>
          {m[order.status]}
        </Badge>
      </header>
      <ul className="divide-y">
        {order.items.map((line) => {
          const name = displayName(line, order.defaultLanguage, language);
          return (
            <li
              key={line.id}
              className={cn(
                "space-y-1 py-2.5",
                line.status === "CANCELLED" && "text-muted-foreground",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <p lang={name.language} className="min-w-0 font-medium wrap-break-word">
                  {line.itemCode && (
                    <span className="mr-2 text-xs text-muted-foreground">{line.itemCode}</span>
                  )}
                  {line.quantity} × {name.text}
                </p>
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    line.status === "CANCELLED" && "line-through",
                  )}
                >
                  {formatMoney(line.unitPriceCents * line.quantity, language)}
                </span>
              </div>
              {line.options.length > 0 && (
                <p className="text-sm text-muted-foreground wrap-break-word">
                  {optionSummary(line.options, order.defaultLanguage, language)}
                </p>
              )}
              <Badge variant={statusBadge[line.status]}>
                {m[line.status]}
                {line.status === "CANCELLED" && ` · ${m.notCharged}`}
              </Badge>
              {line.remark && (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-break-word">
                  {m.remark}: {line.remark}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {/* Cancelled dishes are struck through above; the total counts only the others. */}
      <p className="flex items-baseline justify-between gap-3 border-t pt-3 font-semibold">
        <span>{m.total}</span>
        <span className="tabular-nums">{formatMoney(order.payableAmountCents, language)}</span>
      </p>
    </article>
  );
}

// The cart, its review step and the receipt. Rendered once: a side column on wide screens, a bottom
// sheet on phones, which adds its close button beside the title and closes itself through
// onUnverified/onDone.
// A cart without dishes, shared by the QR and online carts; each passes its own wording.
export function EmptyCart({ label }: { label: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center text-muted-foreground">
      <span className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <ShoppingBag aria-hidden="true" className="size-5" />
      </span>
      <p>{label}</p>
    </div>
  );
}

export function CartPanel({
  cart: model,
  guest,
  data,
  language,
  headerAction,
  onUnverified,
  onDone,
}: {
  cart: ReturnType<typeof useCart>;
  guest: Guest;
  data: PublicMenu;
  language: Language;
  headerAction?: ReactNode;
  onUnverified?: () => void;
  onDone?: () => void;
}) {
  const m = orderMessages[language];
  const frozen = model.busy || !!model.cart.pending || !!model.review;
  const lines = model.review?.cart.lines ?? model.cart.lines;
  const total = totalCents(lines);
  if (guest.visit.ended)
    return model.message === "endedPending" ? <Notice>{m.endedPending}</Notice> : null;
  return (
    <section id="cart" aria-labelledby="cart-title" className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="cart-title" className="text-lg font-semibold">
            {model.review ? m.confirming : m.cart}
          </h2>
          {!model.review && <p className="mt-1 text-sm text-muted-foreground">{m.cartHint}</p>}
        </div>
        {headerAction}
      </div>
      {model.message && <Notice tone={messageTone(model.message)}>{m[model.message]}</Notice>}
      {model.blocked && model.message !== model.blocked && (
        <Notice tone="error">{m[model.blocked]}</Notice>
      )}
      {model.cart.pending && (
        <Notice
          tone="warning"
          action={
            <>
              <Button
                variant="outline"
                disabled={model.busy || !guest.verified}
                onClick={() => void model.recover()}
              >
                {m.lookup}
              </Button>
              <Button
                variant="outline"
                disabled={model.busy || !guest.verified || !!model.blocked}
                onClick={() => void model.retry()}
              >
                {m.retry}
              </Button>
            </>
          }
        >
          {m.unknown}
        </Notice>
      )}
      {model.review && (
        <div className="space-y-1 rounded-xl bg-secondary p-4">
          <p className="text-lg font-semibold wrap-break-word">
            {data.restaurant.name} · {model.review.tableLabel}
          </p>
          <p className="text-sm leading-6">{m.reviewHint}</p>
          {model.review.newVisit && <p className="text-sm font-medium">{m.newVisit}</p>}
        </div>
      )}
      {!lines.length ? (
        model.message !== "success" && <EmptyCart label={m.empty} />
      ) : (
        <CartLines
          lines={lines}
          editable={!model.review}
          frozen={frozen}
          menu={data.menu}
          defaultLanguage={data.restaurant.defaultLanguage}
          language={language}
          change={model.line}
        />
      )}
      {lines.length > 0 && (
        <>
          <p className="flex items-baseline justify-between gap-3 border-t pt-4 text-lg font-semibold">
            <span>{m.total}</span>
            <span className="text-xl tabular-nums">{formatMoney(total, language)}</span>
          </p>
          {model.review ? (
            <div className="grid gap-2">
              <Button
                size="lg"
                disabled={model.busy || !guest.verified || !!model.blocked}
                onClick={() => void model.confirm()}
              >
                {model.busy ? m.busy : m.confirm}
              </Button>
              <Button variant="outline" size="lg" disabled={model.busy} onClick={model.back}>
                {m.back}
              </Button>
            </div>
          ) : (
            <Button
              size="lg"
              className="w-full"
              disabled={model.busy || !!model.cart.pending || !!model.blocked || guest.stale}
              onClick={() => {
                // Phones close the sheet first so the join control the page focuses is reachable.
                if (!guest.verified && guest.visit.sessionId) onUnverified?.();
                void model.prepare();
              }}
            >
              {model.busy ? m.busy : m.review}
            </Button>
          )}
        </>
      )}
      {model.receipt && <OrderCard order={model.receipt} language={language} />}
      {model.receipt && onDone && (
        <Button variant="outline" size="lg" className="w-full" onClick={onDone}>
          {m.keepOrdering}
        </Button>
      )}
    </section>
  );
}

export function TableOrders({
  guest,
  data,
  language,
}: {
  guest: Guest;
  data: PublicMenu;
  language: Language;
}) {
  const sessionId = guest.visit.sessionId ?? "";
  const m = orderMessages[language];
  const query = useInfiniteQuery({
    queryKey: ordersKey(data.restaurant.id, data.table.id, sessionId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => readOrders(sessionId, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: guest.verified && !!sessionId && !guest.visit.ended,
    refetchInterval: guest.verified ? 30_000 : false,
  });
  const handled = useRef<unknown>(null);
  const invalidate = guest.invalidate;
  useEffect(() => {
    if (query.error === handled.current) return;
    handled.current = query.error;
    if (query.error instanceof ApiError && accessOutcome(query.error.code))
      invalidate(query.error.code);
  }, [query.error, invalidate]);
  if (!guest.verified || guest.visit.ended) return null;
  const pages = query.data?.pages ?? [];
  const orders = uniqueBy(
    pages.flatMap((p) => p.items),
    (o) => o.id,
  );
  const anyCancelled = orders.some((order) =>
    order.items.some((line) => line.status === "CANCELLED"),
  );
  // The page header's refresh button also reloads these orders.
  return (
    <section id="table-orders" aria-labelledby="orders-title" className="space-y-4">
      <div>
        <h2 id="orders-title" className="text-lg font-semibold">
          {m.orders}
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{m.ordersHint}</p>
      </div>
      {pages.length > 0 && (
        <div className="space-y-1 rounded-2xl bg-secondary p-4">
          <p className="flex items-center justify-between gap-3">
            <span className="font-medium">{m.tableTotal}</span>
            <span className="shrink-0 text-xl font-semibold tabular-nums">
              {formatMoney(pages[0].totalAmountCents, language)}
            </span>
          </p>
          {anyCancelled && <p className="text-sm text-muted-foreground">{m.cancelledNotCharged}</p>}
        </div>
      )}
      {query.isError && <Notice tone="warning">{m.stale}</Notice>}
      {query.dataUpdatedAt > 0 && (
        <p className="text-xs text-muted-foreground">
          {m.updatedAt(formatTime(query.dataUpdatedAt, language))}
        </p>
      )}
      {query.isPending && <LoadingState label={m.busy} />}
      {!query.isPending && !orders.length && !query.isError && (
        <p className="py-6 text-center text-muted-foreground">{m.noOrders}</p>
      )}
      {orders.map((order) => (
        <OrderCard key={order.id} order={order} language={language} />
      ))}
      {query.hasNextPage && (
        <Button
          variant="outline"
          className="w-full"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          {m.more}
        </Button>
      )}
    </section>
  );
}

// The cart's lines: editable with quantity and note controls, or read-only while the order is
// reviewed. Each line is checked against the current menu, which may have sold out a dish or choice.
// Most dishes need no note, so a line without one offers a small "Add note" link instead of a field.
export function CartLines({
  lines,
  editable,
  frozen,
  menu,
  defaultLanguage,
  language,
  change,
}: {
  lines: CartLine[];
  editable: boolean;
  frozen: boolean;
  menu: PublicMenu["menu"];
  defaultLanguage: Language;
  language: Language;
  change: (index: number, patch: Partial<Pick<CartLine, "quantity" | "remark">>) => void;
}) {
  const m = orderMessages[language];
  // The line whose note field is open while it may still be empty: opened from its link or focused.
  // Leaving the field empty folds it back into the link; a line with a note always shows its field.
  const [noteOpen, setNoteOpen] = useState<number | null>(null);
  return (
    <ul className="divide-y">
      {lines.map((line, index) => {
        const name = displayName(line.item, defaultLanguage, language);
        const currentItem = menu.items.find((i) => i.id === line.item.id);
        const available = currentItem?.isAvailable && currentItem.allergenReviewed;
        // The choice was valid when added; the menu may have changed or sold out an option since.
        const optionsValid =
          !currentItem ||
          selectionIssue(
            currentItem,
            menu.optionGroups,
            line.options.map((option) => option.id),
          ) === null;
        const unit = linePrice(line);
        return (
          <li key={index} className="space-y-2.5 py-3.5">
            <div className="flex items-start justify-between gap-3">
              <p lang={name.language} className="min-w-0 font-medium wrap-break-word">
                {!editable && `${line.quantity} × `}
                {name.text}
              </p>
              <p className="shrink-0 font-semibold tabular-nums">
                {formatMoney(unit * line.quantity, language)}
              </p>
            </div>
            {line.options.length > 0 && (
              <p className="text-sm text-muted-foreground wrap-break-word">
                {optionNames(line.options, defaultLanguage, language)}
              </p>
            )}
            {!available && <p className="text-sm text-destructive">{m.unavailable}</p>}
            {available && !optionsValid && (
              <p className="text-sm text-destructive">{m.optionsChanged}</p>
            )}
            {!editable ? (
              line.remark && (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-break-word">
                  {m.remark}: {line.remark}
                </p>
              )
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-full"
                    aria-label={`${m.decrease}: ${name.text}`}
                    disabled={frozen}
                    onClick={() => change(index, { quantity: line.quantity - 1 })}
                  >
                    <Minus />
                  </Button>
                  <span
                    className="min-w-8 text-center text-lg font-semibold tabular-nums"
                    aria-label={m.quantity}
                  >
                    {line.quantity}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-full"
                    aria-label={`${m.increase}: ${name.text}`}
                    disabled={frozen || !available || !optionsValid || line.quantity >= 20}
                    onClick={() => change(index, { quantity: line.quantity + 1 })}
                  >
                    <Plus />
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {m.unitPrice(formatMoney(unit, language))}
                  </span>
                  <Button
                    variant="ghost"
                    className="ml-auto px-3 text-[0.8rem]"
                    disabled={frozen}
                    onClick={() => change(index, { quantity: 0 })}
                    aria-label={`${m.remove}: ${name.text}`}
                  >
                    {m.remove}
                  </Button>
                </div>
                {line.remark.trim() !== "" || noteOpen === index ? (
                  <Input
                    maxLength={200}
                    placeholder={m.remarkPlaceholder}
                    aria-label={`${m.remark} · ${name.text}`}
                    value={line.remark}
                    disabled={frozen}
                    // Mounted by its link: the field takes the focus the link had.
                    autoFocus={noteOpen === index}
                    onFocus={() => setNoteOpen(index)}
                    onBlur={() => setNoteOpen((open) => (open === index ? null : open))}
                    onChange={(event) => change(index, { remark: event.target.value })}
                  />
                ) : (
                  // One line of text; the hit area reaches into the spacing around it.
                  <Button
                    variant="link"
                    className="relative flex min-h-0 w-fit gap-1 px-0 py-0 after:absolute after:-inset-x-2 after:-inset-y-2.5"
                    aria-label={`${m.addRemark} · ${name.text}`}
                    disabled={frozen}
                    onClick={() => setNoteOpen(index)}
                  >
                    <Plus />
                    {m.addRemark}
                  </Button>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
