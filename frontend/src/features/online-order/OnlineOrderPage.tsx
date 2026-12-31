import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, ChefHat, Clock, CreditCard, RefreshCw, X, type LucideIcon } from "lucide-react";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card, CardContent } from "@/components/ui/card";
import { pickupMessages } from "@/features/online/pickup-messages";
import { ApiError, withTimeout } from "@/lib/api";
import { formatMoney, formatNearTime, formatPickupDateTime, formatTime } from "@/lib/format";
import { displayName, type Language } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { useDocumentTheme } from "@/lib/useDocumentTheme";
import { useOperations } from "@/lib/useOperations";
import { cn } from "@/lib/utils";
import { GuestFallback } from "@/features/public-menu/GuestFallback";
import { useRestaurantLanguage } from "@/features/public-menu/useGuestLanguage";
import { checkPayment, onlineOrderQuery, type OnlineOrder } from "./api";
import { onlineOrderError, onlineOrderMessages, type OnlineOrderMessage } from "./messages";
import { OnlineHeader, PhoneLink } from "./OnlineViews";
import {
  amountDue,
  orderEnded,
  orderProgress,
  orderView,
  paymentLine,
  paymentSettling,
  paymentPage,
  statusCopy,
  type OrderStep,
  type OrderView,
} from "./state";

// Each state's icon on a round badge. State colours keep one meaning in every theme; an accepted
// order in preparation takes the restaurant's own accent.
const failed = { Icon: X, className: "bg-destructive-soft text-destructive-soft-foreground" };
const done = { Icon: Check, className: "bg-success text-success-foreground" };
const viewIcons: Record<OrderView, { Icon: LucideIcon; className: string }> = {
  awaitingPayment: { Icon: CreditCard, className: "bg-warning text-warning-foreground" },
  paymentVerifying: { Icon: Clock, className: "bg-warning text-warning-foreground" },
  // Not paid, so nothing reached the restaurant: a plain end, not a failure to call about.
  unpaid: { Icon: X, className: "bg-muted text-muted-foreground" },
  waiting: { Icon: Clock, className: "bg-warning text-warning-foreground" },
  scheduled: { Icon: Clock, className: "bg-accent text-accent-foreground" },
  accepted: { Icon: Clock, className: "bg-accent text-accent-foreground" },
  preparing: { Icon: ChefHat, className: "bg-accent text-accent-foreground" },
  ready: done,
  collected: done,
  closed: { Icon: X, className: "bg-muted text-muted-foreground" },
  expired: failed,
  rejected: failed,
  allCancelled: failed,
};

// The steps of an order going ahead. Steps behind take the restaurant's colour; the current one takes
// its state's colour, with the same meaning as the badge above. Step 3 is past the last one: done.
const currentStep = [
  "bg-warning text-warning-foreground",
  "bg-accent text-accent-foreground ring-2 ring-primary",
  "bg-success text-success-foreground",
];
const stepIcons: LucideIcon[] = [Clock, ChefHat, Check];

function OrderProgress({
  step,
  delivery,
  language,
}: {
  step: OrderStep;
  delivery: boolean;
  language: Language;
}) {
  const m = onlineOrderMessages[language].progress;
  const labels = [m.sent, m.accepted, delivery ? m.readyDelivery : m.readyPickup];
  return (
    <ol aria-label={onlineOrderMessages[language].progressLabel} className="grid grid-cols-3 pt-1">
      {labels.map((label, index) => {
        const Icon = index < step ? Check : stepIcons[index];
        return (
          <li
            key={index}
            aria-current={index === step ? "step" : undefined}
            className={cn(
              // The line from the previous step's centre to this one; the dots (z-10) paint over its
              // ends, also over the next step's line, which comes later in the page.
              "relative flex min-w-0 flex-col items-center gap-1.5 text-center text-xs leading-4 before:absolute before:top-3.5 before:right-1/2 before:-left-1/2 before:h-0.5 before:-translate-y-1/2 first:before:hidden",
              index <= step ? "before:bg-primary" : "before:bg-border",
            )}
          >
            <span
              className={cn(
                "relative z-10 flex size-7 items-center justify-center rounded-full",
                index < step
                  ? "bg-primary text-primary-foreground"
                  : index === step
                    ? currentStep[index]
                    : "border bg-card text-muted-foreground",
              )}
            >
              {index > step ? (
                <span className="font-medium tabular-nums">{index + 1}</span>
              ) : (
                <Icon aria-hidden="true" className="size-4" />
              )}
            </span>
            <span className={index > step ? "text-muted-foreground" : "font-medium"}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// The payment of an order not paid yet. Arriving back from Stripe checks it once, which records a
// hold Stripe has placed before its webhook arrives; paying asks for the page again and leaves for it.
// No marker is persisted: the check changes nothing but that record, so repeating it is harmless, and
// without a page the order was paid, lapsed or decided, which the refreshed status shows.
function usePayment(token: string, awaiting: boolean, refresh: () => void) {
  const ops = useOperations();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<OnlineOrderMessage | null>(null);
  const check = useCallback(
    async (open: boolean) => {
      const op = ops.start("payment");
      if (!op) return;
      setBusy(true);
      setFailure(null);
      try {
        const { paymentUrl } = await checkPayment(token, withTimeout(op.signal));
        if (!op.isCurrent()) return;
        const page = paymentPage(paymentUrl);
        if (open && page) window.location.assign(page);
        else refresh();
      } catch (e) {
        // The check on arrival stays quiet; the status keeps polling.
        if (open && op.isCurrent())
          setFailure(e instanceof ApiError ? onlineOrderError(e.code) : "offline");
      } finally {
        if (op.finish()) setBusy(false);
      }
    },
    [ops, token, refresh],
  );
  const checked = useRef(false);
  useEffect(() => {
    if (!awaiting || checked.current) return;
    checked.current = true;
    void check(false);
  }, [awaiting, check]);
  return { busy, failure, pay: () => void check(true) };
}

function OrderContent({
  token,
  order,
  error,
  refreshing,
  refresh,
}: {
  token: string;
  order: OnlineOrder;
  error: boolean;
  refreshing: boolean;
  refresh: () => void;
}) {
  const [language, selectLanguage] = useRestaurantLanguage(
    order.restaurant.id,
    order.restaurant.defaultLanguage,
  );
  useDocumentTheme(order.restaurant.theme);
  const [copied, setCopied] = useState<boolean | null>(null);
  const m = onlineOrderMessages[language];
  const view = orderView(order);
  const step = orderProgress(view, order.restaurant.dineInEnabled);
  const ended = orderEnded(order);
  const payment = usePayment(token, view === "awaitingPayment", refresh);
  const delivery = order.fulfillment === "DELIVERY";
  const paid = paymentLine(order);
  const paidCents = order.payment?.amountCents ?? 0;
  const paidAmount = formatMoney(paidCents, language);
  const refundCents = order.payment?.refundCents ?? 0;
  const refund = formatMoney(refundCents, language);
  const full = refundCents === paidCents;
  const due = amountDue(order);
  // One line about the money: the online payment's step, or what to pay the restaurant.
  const paymentText = paid
    ? {
        held: () => m.paymentHeld(paidAmount),
        releasing: () => m.paymentReleasing(paidAmount),
        released: () => m.paymentReleased(paidAmount),
        paid: () => m.paymentPaid(paidAmount),
        refundOnClose: () =>
          m.paymentRefundOnClose(
            paidAmount,
            formatMoney(paidCents - order.totalAmountCents, language),
            order.totalAmountCents === 0,
          ),
        refunding: () => m.paymentRefunding(paidAmount, refund, full),
        refunded: () => m.paymentRefunded(paidAmount, refund, full),
      }[paid]()
    : due !== null && m.amountDue(formatMoney(due, language), delivery);
  const phone = order.restaurant.publicPhone;
  // When the order did not go ahead, calling the restaurant is the customer's next step.
  const callFirst = view === "expired" || view === "rejected" || view === "allCancelled";
  const success = view === "ready" || view === "collected";
  const { Icon, className: iconClass } = viewIcons[view];
  const copy = statusCopy(order);
  const reason = m.statusReason[copy];
  // While the order is prepared, the estimated time is the one thing to remember: it stands alone.
  const pickup = pickupMessages[language];
  const reservationTime = order.requestedPickupAt;
  const cancelledReservation = reservationTime !== null && order.closeReason === "VOIDED";
  const appointmentTime = reservationTime && formatPickupDateTime(reservationTime, language);
  const cancellationReason = order.reservationCancelReason
    ? pickup.cancelReasons[order.reservationCancelReason]
    : null;
  const estimate =
    !reservationTime && (view === "preparing" || view === "accepted") && order.estimatedAt
      ? formatTime(order.estimatedAt, language)
      : null;
  let reservationStatus: string | null = null;
  if (reservationTime && view === "preparing")
    reservationStatus = order.pickupTimeReached ? pickup.delayed : pickup.preparing;
  if (cancelledReservation) reservationStatus = pickup.cancelledByRestaurant;

  async function copyOrderLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  // A delivery without an automatic quote has no fee until the restaurant confirms it on acceptance.
  const itemsOnly = delivery && order.deliveryFeeCents === null;
  const feePending = itemsOnly && order.phase === "WAITING";
  return (
    <div lang={language} className="min-h-dvh">
      <OnlineHeader
        name={order.restaurant.name}
        phone={callFirst ? null : phone}
        language={language}
        selectLanguage={selectLanguage}
        action={
          ended ? undefined : (
            <Button
              variant="banner"
              size="icon"
              aria-label={m.refresh}
              disabled={refreshing}
              onClick={refresh}
            >
              <RefreshCw className={cn(refreshing && "animate-spin")} />
            </Button>
          )
        }
      />
      <main className="mx-auto max-w-lg space-y-5 px-4 pt-5 pb-12">
        <Card>
          <CardContent className="space-y-4">
            <h2 className="sr-only">{m.orderTitle}</h2>
            <div className="flex items-start justify-between gap-3">
              <div
                role="status"
                aria-describedby={
                  cancelledReservation ? "reservation-cancellation-details" : undefined
                }
                className="min-w-0 flex-1 space-y-3"
              >
                <p className="flex items-start gap-3 text-xl leading-snug font-semibold">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-full",
                      iconClass,
                    )}
                  >
                    <Icon className="size-5" />
                  </span>
                  <span className={cn("min-w-0 pt-1 wrap-break-word", success && "text-success")}>
                    {reservationStatus ?? (estimate ? m.accepted : m.status[copy])}
                  </span>
                </p>
                {/* A short headline, then why, aligned with the headline's text. */}
                {reason && <p className="pl-12 leading-6 text-muted-foreground">{reason}</p>}
                {appointmentTime && !cancelledReservation && (
                  <p className="font-display text-xl font-semibold tabular-nums">
                    {pickup.appointment(appointmentTime)}
                  </p>
                )}
                {estimate && (
                  <div>
                    <p className="font-display text-5xl font-semibold tabular-nums">{estimate}</p>
                    <p className="mt-1 text-muted-foreground">
                      {delivery ? m.deliveryAround : m.pickupAround}
                    </p>
                  </div>
                )}
              </div>
              <div className="shrink-0 text-right">
                <p className="text-xs text-muted-foreground">{m.numberLabel}</p>
                <p className="font-display text-3xl font-semibold tabular-nums">
                  {m.orderNumber(order.number)}
                </p>
              </div>
            </div>
            {cancelledReservation && appointmentTime && (
              <div id="reservation-cancellation-details" className="space-y-1 text-sm leading-6">
                <p className="text-muted-foreground tabular-nums">
                  {pickup.originalPickupTime(appointmentTime)}
                </p>
                {cancellationReason && <p>{pickup.cancelReasonDetail(cancellationReason)}</p>}
                {order.payment ? (
                  phone && <p className="text-muted-foreground">{pickup.cancelledCall}</p>
                ) : (
                  <p className="text-muted-foreground">{pickup.cancelledNotice(!!phone)}</p>
                )}
              </div>
            )}
            {/* Outside the status region, so a step change is announced once, by the status text. */}
            {step !== null && <OrderProgress step={step} delivery={delivery} language={language} />}
            {view === "waiting" && (
              <p className="text-sm leading-6">
                {/* Chinese sentences follow each other without a space. */}
                {/* A reservation may wait for the next opening, but the restaurant can confirm it
                    any time before. */}
                {[
                  reservationTime
                    ? pickup.confirmBy(formatNearTime(order.expiresAt, language))
                    : m.waitingHint(formatTime(order.expiresAt, language)),
                  m.updating,
                ].join(language === "zh" ? "" : " ")}
              </p>
            )}
            {view === "awaitingPayment" && order.payment && (
              <div className="space-y-3">
                <Button size="lg" className="w-full" disabled={payment.busy} onClick={payment.pay}>
                  {payment.busy
                    ? m.working
                    : m.goPay(formatMoney(order.payment.amountCents, language))}
                </Button>
                {payment.failure && <Notice tone="warning">{m[payment.failure]}</Notice>}
              </div>
            )}
            {paymentText && <p className="text-sm leading-6">{paymentText}</p>}
            {order.payment?.testMode && (!ended || paymentSettling(order)) && (
              <p className="text-sm text-muted-foreground">{m.testMode}</p>
            )}
            {/* When the order did not go ahead, calling is the next step: the phone moves here. */}
            {callFirst && phone && (
              <PhoneLink phone={phone} language={language} className="w-full" />
            )}
            {reservationTime && (
              <>
                {/* A customer who booked hours ahead may not keep this page open: say to come back. */}
                {view === "waiting" && (
                  <p className="text-sm leading-6 text-muted-foreground">{pickup.checkBack}</p>
                )}
                <Button variant="outline" onClick={() => void copyOrderLink()}>
                  {pickup.copy}
                </Button>
                {copied !== null && (
                  <Notice tone={copied ? "success" : "warning"}>
                    {copied ? pickup.copied : pickup.copyFailed}
                  </Notice>
                )}
              </>
            )}
            <p className="border-t pt-3 text-sm text-muted-foreground wrap-break-word">
              {order.customerName &&
                `${(delivery ? m.deliveryFor : m.pickupFor)(order.customerName)} · `}
              {m.submittedAt(formatTime(order.submittedAt, language))}
            </p>
          </CardContent>
        </Card>
        {error && (
          <Notice
            tone="error"
            action={
              <Button variant="outline" disabled={refreshing} onClick={refresh}>
                <RefreshCw />
                {m.retry}
              </Button>
            }
          >
            {m.orderStale}
          </Notice>
        )}
        <section aria-labelledby="order-items" className="space-y-3">
          <h2 id="order-items" className="font-semibold">
            {m.items}
          </h2>
          <ul className="surface divide-y px-4">
            {order.items.map((item, index) => {
              const name = displayName(item, order.restaurant.defaultLanguage, language);
              const cancelled = item.status === "CANCELLED";
              return (
                <li
                  key={index}
                  className={cn("space-y-1 py-3", cancelled && "text-muted-foreground")}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p lang={name.language} className="min-w-0 font-medium wrap-break-word">
                      {item.quantity} × {name.text}
                    </p>
                    <span className={cn("shrink-0 tabular-nums", cancelled && "line-through")}>
                      {formatMoney(item.unitPriceCents * item.quantity, language)}
                    </span>
                  </div>
                  {item.options.length > 0 && (
                    <p className="text-sm text-muted-foreground wrap-break-word">
                      {optionSummary(item.options, order.restaurant.defaultLanguage, language)}
                    </p>
                  )}
                  {item.remark && (
                    <p className="text-sm whitespace-pre-wrap text-muted-foreground wrap-break-word">
                      {m.remark}: {item.remark}
                    </p>
                  )}
                  {cancelled && (
                    <Badge variant="outline">
                      {m.cancelled} · {m.notCharged}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
          {/* The total already takes the coupon off the dishes still charged. */}
          {order.coupon && order.coupon.discountCents > 0 && (
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 wrap-break-word">
                {m.couponApplied(order.coupon.code, order.coupon.percentOff)}
              </span>
              <span className="shrink-0 tabular-nums">
                −{formatMoney(order.coupon.discountCents, language)}
              </span>
            </div>
          )}
          {order.deliveryFeeCents !== null && (
            <div className="flex items-baseline justify-between gap-3">
              <span>{m.deliveryFee}</span>
              {/* With every dish cancelled the fee is not charged either. */}
              <span
                className={cn(
                  "tabular-nums",
                  view === "allCancelled" && "text-muted-foreground line-through",
                )}
              >
                {order.deliveryFeeCents === 0
                  ? m.free
                  : formatMoney(order.deliveryFeeCents, language)}
              </span>
            </div>
          )}
          {order.deliveryFeeCents !== null && view === "allCancelled" && (
            <Badge variant="outline">{m.notCharged}</Badge>
          )}
          <p className="flex items-baseline justify-between gap-3 text-lg font-semibold">
            <span>{itemsOnly ? m.itemsTotal : m.total}</span>
            <span className="tabular-nums">{formatMoney(order.totalAmountCents, language)}</span>
          </p>
          {feePending && <p className="text-sm text-muted-foreground">{m.feePending}</p>}
        </section>
        {/* Before payment the restaurant cannot see the order, so there is nothing to call about. */}
        {(!ended || order.closeReason === "AUTO_CLOSED") && order.phase !== "AWAITING_PAYMENT" && (
          <p className="text-sm text-muted-foreground">{m.cannotCancel}</p>
        )}
        {order.restaurant.slug && (
          <Link
            to="/r/$slug"
            params={{ slug: order.restaurant.slug }}
            className={cn(buttonVariants({ variant: "outline" }), "w-full")}
          >
            {m.backToMenu}
          </Link>
        )}
      </main>
    </div>
  );
}

// The customer's status page, opened from the secret link the submission returned.
export function OnlineOrderPage({ token }: { token: string }) {
  const query = useQuery(onlineOrderQuery(token));
  if (query.data)
    return (
      <OrderContent
        token={token}
        order={query.data}
        error={query.isError || query.fetchStatus === "paused"}
        refreshing={query.isFetching}
        refresh={() => void query.refetch()}
      />
    );
  const failed = query.isError || query.fetchStatus === "paused";
  return (
    <GuestFallback title={(language) => onlineOrderMessages[language].orderTitle}>
      {(language) => {
        const m = onlineOrderMessages[language];
        return (
          <>
            <Notice tone={query.data === null || failed ? "error" : "info"}>
              {query.data === null ? m.ended : failed ? m.orderError : m.orderLoading}
            </Notice>
            {query.data !== null && (
              <Button
                variant="outline"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                <RefreshCw />
                {m.retry}
              </Button>
            )}
          </>
        );
      }}
    </GuestFallback>
  );
}
