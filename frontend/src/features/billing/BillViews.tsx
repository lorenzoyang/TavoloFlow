import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CurrentAccount } from "@/features/accounts/api";
import type { KitchenOrder } from "@/features/kitchen/api";
import { ContactActions, DeliveryAddress } from "@/features/online/DeliveryAddress";
import { displayName } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { formatPhone } from "@/lib/phone";
import {
  formatDateTime,
  formatMoney,
  formatNearTime,
  formatTime,
  RESTAURANT_TIME_ZONE,
  shortId,
} from "@/lib/format";
import { errorMessage } from "@/lib/api";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { billingMessages, closeLabel } from "./messages";
import {
  billAmounts,
  closeBadges,
  closedAmountKind,
  refundOnClose,
  refundState,
  type BillSummary,
} from "./state";
import { useBill } from "./useBill";

const itemColors = {
  NEW: "text-warning-soft-foreground",
  READY: "text-success-soft-foreground",
  CANCELLED: "text-muted-foreground",
} as const;

// One order of a bill. An open bill shows what checkout needs: each line's dishes, options, remark,
// price and state, with the unit price only for several portions, and for a table the time of each
// round; the order's ID, exact times, amounts and dish codes stay in history, for disputes.
function BillOrder({
  order,
  timeZone,
  history,
}: {
  order: KitchenOrder;
  timeZone: string;
  history: boolean;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const c = staffMessages[language];
  return (
    <article className="space-y-2 border-t pt-4">
      {history ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
              <span>
                {formatDateTime(order.createdAt, language, timeZone)} · #{shortId(order.id)}
              </span>
              {order.isStaffPlaced && <span>{m.staffPlaced}</span>}
            </div>
            <span className="font-semibold tabular-nums">
              {m.orderDishes(formatMoney(order.payableAmountCents, language))}
            </span>
          </header>
          {order.payableAmountCents !== order.totalAmountCents && (
            <p className="text-sm text-muted-foreground">
              {m.originalTotal(formatMoney(order.totalAmountCents, language))}
            </p>
          )}
        </>
      ) : (
        order.channel === "DINE_IN" && (
          <header className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span>{formatTime(order.createdAt, language, timeZone)}</span>
            {order.isStaffPlaced && <span>{m.staffPlaced}</span>}
          </header>
        )
      )}
      <ul className="divide-y">
        {order.items.map((item) => {
          const name = displayName(item, order.defaultLanguage, language);
          return (
            <li key={item.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <p
                  lang={name.language}
                  className={cn(
                    "min-w-0 font-medium wrap-break-word",
                    item.status === "CANCELLED" && "text-muted-foreground line-through",
                  )}
                >
                  {history && item.itemCode && (
                    <span className="mr-2 text-muted-foreground">{item.itemCode}</span>
                  )}
                  {item.quantity} × {name.text}
                </p>
                <p
                  className={cn(
                    "shrink-0 tabular-nums",
                    item.status === "CANCELLED" && "text-muted-foreground line-through",
                  )}
                >
                  {formatMoney(item.unitPriceCents * item.quantity, language)}
                </p>
              </div>
              {item.options.length > 0 && (
                <p className="text-sm text-muted-foreground wrap-break-word">
                  {optionSummary(item.options, order.defaultLanguage, language)}
                </p>
              )}
              {/* In history a dish was made or cancelled at its exact time, which follows below. */}
              {!(history && item.status === "READY" && item.readyAt) && (
                <p className={cn("text-sm font-medium", itemColors[item.status])}>
                  {m.item[item.status]}
                </p>
              )}
              {item.quantity > 1 && (
                <p className="text-xs text-muted-foreground">
                  {m.unitPrice(formatMoney(item.unitPriceCents, language))}
                </p>
              )}
              {item.remark && (
                <p className="text-sm whitespace-pre-wrap wrap-break-word">
                  {c.remark(item.remark)}
                </p>
              )}
              {history && item.readyAt && (
                <p className="text-xs text-muted-foreground">
                  {m.readyAt(formatDateTime(item.readyAt, language, timeZone))}
                </p>
              )}
              {history && item.cancelledAt && (
                <p className="text-xs text-muted-foreground">
                  {m.cancelledAt(formatDateTime(item.cancelledAt, language, timeZone))}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </article>
  );
}

// A bill paid online: what closing refunds, then whether Stripe has made the refund.
function RefundLine({ bill }: { bill: BillSummary }) {
  const language = useStaffLanguage();
  const m = billingMessages[language].online;
  const refund = refundOnClose(bill);
  if (!refund) return null;
  const amount = formatMoney(refund, language);
  const state = refundState(bill);
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      {state === "refunded"
        ? m.refunded(amount)
        : state === "refunding"
          ? m.refunding(amount)
          : m.refundOnClose(amount)}
    </p>
  );
}

// The owner's correction of an open delivery's fee, started from the fee's own row.
type FeeAction = { disabled: boolean; onClick: () => void };

function BillTotal({
  bill,
  timeZone,
  feeAction,
}: {
  bill: BillSummary;
  timeZone: string;
  feeAction?: FeeAction;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const online = bill.online;
  const amounts = billAmounts(bill);
  // A closed bill keeps the exact times; an open one only needs to say since when.
  const opened = bill.closedAt
    ? formatDateTime(bill.openedAt, language, timeZone)
    : formatNearTime(bill.openedAt, language, undefined, timeZone);
  const closed = bill.closedAt && formatDateTime(bill.closedAt, language, timeZone);
  // A table that never ordered has nothing to count: it only needs its guests gone.
  const empty = bill.orderCount === 0;
  return (
    <div className="space-y-2 rounded-2xl bg-secondary p-4">
      <div className="flex items-center justify-between gap-3">
        <p className={cn("min-w-0", empty ? "font-medium" : "text-sm text-muted-foreground")}>
          {empty
            ? m.noOrders
            : bill.status === "CLOSED"
              ? m.closedAmount[closedAmountKind(bill)]
              : online?.payment
                ? m.online.billTotal
                : online
                  ? m.online.totalDue
                  : m.totalDue}
        </p>
        {bill.closeReason && (
          <Badge variant={closeBadges[bill.closeReason]}>
            {closeLabel(language, bill.closeReason, bill.channel)}
          </Badge>
        )}
      </div>
      {!empty && (
        <p className="text-3xl leading-tight font-bold tabular-nums">
          {formatMoney(bill.totalAmountCents, language)}
        </p>
      )}
      {online?.payment && (
        <p className="text-sm font-medium text-success tabular-nums">
          {m.online.paidOnline(formatMoney(online.payment.paidCents, language))}
        </p>
      )}
      <RefundLine bill={bill} />
      {(amounts.fee !== null || amounts.coupon) && (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 text-sm">
          <dt className="text-muted-foreground">{m.online.itemsAmount}</dt>
          <dd className="text-right tabular-nums">{formatMoney(amounts.items, language)}</dd>
          {amounts.coupon && (
            <>
              <dt className="text-muted-foreground wrap-break-word">
                {m.online.coupon(amounts.coupon.code, amounts.coupon.percentOff)}
              </dt>
              <dd className="text-right tabular-nums">
                −{formatMoney(amounts.discount, language)}
              </dd>
            </>
          )}
          {amounts.fee !== null && (
            <>
              <dt className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                {m.online.deliveryFee}
                {feeAction && (
                  <Button
                    variant="outline"
                    aria-label={m.online.editFee}
                    disabled={feeAction.disabled}
                    onClick={feeAction.onClick}
                  >
                    {m.online.editFeeShort}
                  </Button>
                )}
              </dt>
              <dd
                className={cn(
                  "self-center text-right tabular-nums",
                  !amounts.feeCounted && "text-muted-foreground line-through",
                )}
              >
                {formatMoney(amounts.fee, language)}
              </dd>
              {!amounts.feeCounted && (
                <dd className="col-span-2 text-xs text-muted-foreground">
                  {m.online.feeNotCounted}
                </dd>
              )}
            </>
          )}
        </dl>
      )}
      {/* Only a table's rounds need counting: an online order is always one order. */}
      {!online && !empty && (
        <p className="text-sm text-muted-foreground">
          {m.counts(bill.orderCount, bill.itemCount, bill.newItemCount, bill.cancelledItemCount)}
        </p>
      )}
      {online && (
        <div className="space-y-2 border-t pt-2">
          {online.customerName && (
            <p className="font-medium wrap-break-word">{online.customerName}</p>
          )}
          {online.customerPhone && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {formatPhone(online.customerPhone)}
            </p>
          )}
          {bill.status === "ACTIVE" && (
            <p className="text-sm">
              {m.online.estimated(formatTime(online.estimatedAt, language, timeZone))}
            </p>
          )}
          {bill.channel === "DELIVERY" && online.deliveryAddress && (
            <DeliveryAddress address={online.deliveryAddress} notes={online.deliveryNotes} />
          )}
          <ContactActions
            phone={online.customerPhone}
            address={bill.channel === "DELIVERY" ? online.deliveryAddress : null}
          />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {online ? m.online.times(opened, closed) : m.times(opened, closed)}
      </p>
    </div>
  );
}

// A bill's amounts and orders, open or closed.
export function BillDetails({
  model,
  history = false,
  timeZone = RESTAURANT_TIME_ZONE,
  feeAction,
}: {
  model: ReturnType<typeof useBill>;
  history?: boolean;
  timeZone?: string;
  feeAction?: FeeAction;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const bill = model.head?.summary;
  return (
    <section aria-label={m.details} className="space-y-4">
      {model.query.isError && (
        <Notice tone="error">{errorMessage(model.query.error, m.readError, language)}</Notice>
      )}
      {!bill && !model.query.isError && <LoadingState label={m.loading} />}
      {bill && (
        <>
          <BillTotal bill={bill} timeZone={timeZone} feeAction={feeAction} />
          {/* Only while some orders are not loaded; the amount above always counts them all. */}
          {model.query.hasNextPage && (
            <p className="text-sm leading-6 text-muted-foreground">
              {m.shown(model.orders.length, bill.orderCount)}
            </p>
          )}
          {model.orders.map((order) => (
            <BillOrder key={order.id} order={order} timeZone={timeZone} history={history} />
          ))}
          {model.query.hasNextPage && (
            <Button
              variant="outline"
              className="w-full"
              disabled={!model.view.active || model.query.isFetching}
              onClick={() => void model.query.fetchNextPage()}
            >
              {m.loadMore}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

export function HistoricalBill({
  account,
  sessionId,
  timeZone,
}: {
  account: CurrentAccount;
  sessionId: string;
  timeZone?: string;
}) {
  const m = billingMessages[useStaffLanguage()];
  const model = useBill(account, sessionId, true);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm leading-6 text-muted-foreground">{m.historyHint}</p>
        <RefreshButton
          label={m.refreshHistoryDetail}
          fetching={model.query.isFetching}
          disabled={!model.view.active}
          onClick={() => void model.refresh()}
        />
      </div>
      <BillDetails model={model} history timeZone={timeZone} />
    </div>
  );
}
