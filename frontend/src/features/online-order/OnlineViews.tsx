import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bike, ChevronDown, Phone, ShoppingBag, type LucideIcon } from "lucide-react";
import { Notice, type NoticeTone } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { formatMoney, formatPickupDateTime } from "@/lib/format";
import type { Language } from "@/lib/language";
import { formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { RestaurantHeader, type BannerDecoration } from "@/features/public-menu/PublicMenuViews";
import { deviceStorage } from "@/features/public-menu/useGuestLanguage";
import { CartLines, EmptyCart } from "@/features/orders/OrderViews";
import { onlineOrderQuery, type OnlineMenu } from "./api";
import { onlineOrderMessages, type OnlineOrderMessage } from "./messages";
import { pickupMessages } from "@/features/online/pickup-messages";
import {
  clearOrderToken,
  forgetReservations,
  orderEnded,
  orderView,
  readOrderToken,
  readReservations,
} from "./state";
import type { useOnlineCart } from "./useOnlineCart";
import { useVerification } from "./useVerification";

// Always a button with the number on it, so customers see they can tap to call.
export function PhoneLink({
  phone,
  language,
  className,
}: {
  phone: string;
  language: Language;
  className?: string;
}) {
  return (
    <a href={`tel:${phone}`} className={cn(buttonVariants({ variant: "outline" }), className)}>
      <Phone aria-hidden="true" className="text-primary" />
      {onlineOrderMessages[language].callNumber(formatPhone(phone))}
    </a>
  );
}

// What the restaurant offers, as plain text: no border or fill, so it never reads as a button beside
// the real ones (the phone, the language switch). Only the services' names, never fees or minimums:
// those depend on the customer's distance, which checkout tells them.
function ServiceTag({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex items-center gap-1.5 whitespace-nowrap">
      <Icon aria-hidden="true" className="size-4.5 shrink-0" />
      {children}
    </li>
  );
}

export function OnlineHeader({
  name,
  phone,
  delivery,
  language,
  selectLanguage,
  action,
  decoration,
}: {
  name: string;
  phone: string | null;
  // Whether delivery is offered beside pickup; the menu passes it, other pages leave the services out
  // and may pass an action instead.
  delivery?: boolean;
  language: Language;
  selectLanguage: (value: Language) => void;
  action?: ReactNode;
  decoration?: BannerDecoration;
}) {
  const m = onlineOrderMessages[language];
  const services = delivery !== undefined;
  // Beside the services the number shows only where there is room, for customers without a phone at
  // hand; on the pages without them the phone takes their place, always with its number.
  const call = phone && (
    <a
      href={`tel:${phone}`}
      aria-label={m.callNumber(formatPhone(phone))}
      className={cn(
        buttonVariants({ variant: "banner" }),
        services && "min-w-11 px-0 max-sm:rounded-xl sm:px-4",
      )}
    >
      <Phone aria-hidden="true" className="size-4.5" />
      <span className={cn(services && "hidden sm:inline")}>{formatPhone(phone)}</span>
    </a>
  );
  return (
    <RestaurantHeader
      name={name}
      language={language}
      selectLanguage={selectLanguage}
      details={
        services ? (
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            <ServiceTag icon={ShoppingBag}>{m.pickup}</ServiceTag>
            {delivery && <ServiceTag icon={Bike}>{m.delivery}</ServiceTag>}
          </ul>
        ) : (
          call
        )
      }
      actions={services ? call : action}
      decoration={decoration}
    />
  );
}

function ContinuePayment({
  model,
  language,
  amount = null,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
  amount?: number | null;
}) {
  const source = useId();
  const m = onlineOrderMessages[language];
  return (
    <>
      <Button disabled={model.busy || !model.live} onClick={() => void model.pay(source)}>
        {m.continuePayment(amount === null ? null : formatMoney(amount, language))}
      </Button>
      {model.paymentError?.source === source && (
        <Notice tone="error" className="order-last basis-full">
          {m[model.paymentError.message]}
        </Notice>
      )}
    </>
  );
}

// Shared by the menu and cart sheet to explain disabled checkout and show an unfinished payment.
export function OrderingContextNotice({
  model,
  language,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
}) {
  const m = onlineOrderMessages[language];
  return (
    <>
      {model.waitingOrder && (
        <Notice
          action={
            <Link
              to="/o/$token"
              params={{ token: model.waitingOrder.statusToken }}
              className={buttonVariants({ variant: "outline" })}
            >
              {m.viewOrder}
            </Link>
          }
        >
          {m.browserPending}
        </Notice>
      )}
      {model.otherUnpaid && (
        <Notice
          tone="warning"
          action={
            <>
              {!model.otherUnpaid.paymentVerifying && (
                <ContinuePayment
                  key={model.otherUnpaid.statusToken}
                  model={model}
                  language={language}
                />
              )}
              <Link
                to="/o/$token"
                params={{ token: model.otherUnpaid.statusToken }}
                className={buttonVariants({ variant: "outline" })}
              >
                {m.viewOrder}
              </Link>
            </>
          }
        >
          {model.otherUnpaid.paymentVerifying ? m.verifyingPayment : m.otherUnpaid}
        </Notice>
      )}
      {model.contextFailed ? (
        <Notice
          tone="error"
          action={
            <Button
              variant="outline"
              disabled={model.contextRefreshing}
              onClick={model.refreshContext}
            >
              {m.retry}
            </Button>
          }
        >
          {m.contextFailed}
        </Notice>
      ) : model.contextChecking ? (
        <Notice>{m.contextChecking}</Notice>
      ) : null}
    </>
  );
}

// Reopening the menu points back to the latest order still in progress at this restaurant.
export function ActiveOrder({
  restaurantId,
  language,
}: {
  restaurantId: string;
  language: Language;
}) {
  const [token, setToken] = useState(() => {
    const storage = deviceStorage();
    return storage ? readOrderToken(restaurantId, storage) : null;
  });
  const query = useQuery({ ...onlineOrderQuery(token ?? ""), enabled: token !== null });
  const finished = query.data === null || (!!query.data && orderEnded(query.data));
  // An unconfirmed payment has its own notice.
  const unpaid = query.data?.phase === "AWAITING_PAYMENT";
  useEffect(() => {
    if (!token || !finished) return;
    const storage = deviceStorage();
    const next = storage ? clearOrderToken(restaurantId, token, storage) : null;
    // oxlint-disable-next-line react/set-state-in-effect
    setToken(next);
  }, [token, finished, restaurantId]);
  if (!token || !query.data || finished || unpaid) return null;
  const m = onlineOrderMessages[language];
  return (
    <Notice
      action={
        <Link to="/o/$token" params={{ token }} className={buttonVariants({ variant: "outline" })}>
          {m.viewOrder}
        </Link>
      }
    >
      {m.activeOrder}
    </Notice>
  );
}

export function RecentReservations({
  restaurantId,
  language,
  waitingToken,
}: {
  restaurantId: string;
  language: Language;
  waitingToken?: string;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(() => {
    const storage = deviceStorage();
    return storage ? readReservations(restaurantId, storage) : [];
  });
  const reservations = useMemo(
    () => saved.filter((reservation) => reservation.statusToken !== waitingToken),
    [saved, waitingToken],
  );
  const { orders, loading, failed } = useQueries({
    queries: reservations.map((reservation) => ({
      ...onlineOrderQuery(reservation.statusToken),
      enabled: open,
      refetchInterval: false as const,
      retry: false as const,
    })),
    combine: (results) => ({
      orders: results.map((result) => result.data),
      loading: results.some((result) => result.isLoading),
      failed: results.some((result) => result.isError || result.fetchStatus === "paused"),
    }),
  });
  useEffect(() => {
    const gone = reservations.filter((_, i) => orders[i] === null);
    if (gone.length === 0) return;
    const storage = deviceStorage();
    if (storage)
      forgetReservations(
        restaurantId,
        gone.map((entry) => entry.statusToken),
        storage,
      );
  }, [orders, reservations, restaurantId]);

  const shown = reservations.flatMap((reservation, i) =>
    orders[i] === null ? [] : [{ reservation, order: orders[i] }],
  );
  if (!open && shown.length === 0) return null;
  const m = pickupMessages[language];

  function toggle() {
    if (!open) {
      const storage = deviceStorage();
      if (storage) setSaved(readReservations(restaurantId, storage));
    }
    setOpen(!open);
  }

  return (
    <section className="space-y-2">
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {m.recent}
        <ChevronDown aria-hidden="true" className={cn("size-4", open && "rotate-180")} />
      </Button>
      <div id={panelId} hidden={!open} className="space-y-2">
        {open && (
          <>
            {loading && (
              <p role="status" className="text-sm text-muted-foreground">
                {m.recentLoading}
              </p>
            )}
            {failed && <Notice tone="warning">{m.recentReadFailed}</Notice>}
            {shown.length === 0 ? (
              <p role="status" className="text-sm text-muted-foreground">
                {m.recentEmpty}
              </p>
            ) : (
              <ul className="surface divide-y">
                {shown.map(({ reservation, order }) => (
                  <li key={reservation.statusToken}>
                    <Link
                      to="/o/$token"
                      params={{ token: reservation.statusToken }}
                      className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium tabular-nums">
                          #{reservation.number} ·{" "}
                          {formatPickupDateTime(reservation.requestedPickupAt, language)}
                        </span>
                        {order && (
                          <span className="block text-muted-foreground">
                            {
                              m.recentStatus[
                                order.closeReason === "VOIDED" ? "allCancelled" : orderView(order)
                              ]
                            }
                          </span>
                        )}
                      </span>
                      <span className="text-primary underline">{m.view}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// Business rejections the customer can act on are warnings; damage and storage problems are errors.
const messageTone = (message: OnlineOrderMessage): NoticeTone =>
  message === "storage" || message === "damaged" ? "error" : "warning";

// The result of the last action and any storage problem. A pending submission's own notice carries
// the phone, so these leave it out then.
export function MessageNotices({
  model,
  language,
  callAction,
  except,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
  callAction: ReactNode;
  // A message the page shows elsewhere, beside the field it is about.
  except?: readonly OnlineOrderMessage[];
}) {
  const m = onlineOrderMessages[language];
  return (
    <>
      {model.message && model.message !== "browserPending" && !except?.includes(model.message) && (
        <Notice
          tone={messageTone(model.message)}
          action={model.cart.pending ? undefined : callAction}
        >
          {m[model.message]}
        </Notice>
      )}
      {model.blocked && model.message !== model.blocked && (
        <Notice tone="error">{m[model.blocked]}</Notice>
      )}
    </>
  );
}

// The cart's order, stored but not paid yet (the customer came back from Stripe without paying): the
// next step is paying, or freeing the cart to change the order, which then never takes effect.
export function UnpaidNotice({
  model,
  language,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
}) {
  const m = onlineOrderMessages[language];
  const amount = model.amounts.payableCents;
  if (model.unpaid?.paymentVerifying)
    return (
      <Notice
        tone="warning"
        action={
          <Link
            to="/o/$token"
            params={{ token: model.unpaid.statusToken }}
            className={buttonVariants({ variant: "outline" })}
          >
            {m.viewOrder}
          </Link>
        }
      >
        {m.verifyingPayment}
      </Notice>
    );
  return (
    <Notice
      tone="warning"
      action={
        <>
          <ContinuePayment
            key={model.unpaid?.statusToken}
            model={model}
            language={language}
            amount={amount}
          />
          <Button variant="outline" disabled={model.busy} onClick={model.release}>
            {m.editOrder}
          </Button>
        </>
      }
    >
      {m.unpaidCart}
    </Notice>
  );
}

// A submission whose result is unknown: the cart stays locked until a GET finds the original, and only
// an explicit retry resends the same request. Once found unpaid, paying is the next step instead.
export function PendingNotice({
  model,
  language,
  retry,
  callAction,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
  retry: () => void;
  callAction: ReactNode;
}) {
  const m = onlineOrderMessages[language];
  if (model.unpaid) return <UnpaidNotice model={model} language={language} />;
  return (
    <Notice
      tone="warning"
      action={
        <>
          <Button variant="outline" disabled={model.busy} onClick={() => void model.recover()}>
            {m.lookup}
          </Button>
          <Button variant="outline" disabled={model.busy || !!model.blocked} onClick={retry}>
            {m.retryOriginal}
          </Button>
          {callAction}
        </>
      }
    >
      {m.unknown}
    </Notice>
  );
}

// The amounts above the footer's button, shared by the cart and the checkout page; the last line is what
// the customer pays. Before a delivery fee is known it is the items total.
export function AmountLines({
  model,
  language,
}: {
  model: ReturnType<typeof useOnlineCart>;
  language: Language;
}) {
  const m = onlineOrderMessages[language];
  const { coupon, itemsCents, discountCents, totalCents, deliveryFeeCents, payableCents } =
    model.amounts;
  const delivery = model.form.fulfillment === "DELIVERY";
  return (
    <div className="space-y-1">
      {coupon && (
        <>
          <p className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
            <span>{m.subtotal}</span>
            <span className="tabular-nums">{formatMoney(itemsCents, language)}</span>
          </p>
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 wrap-break-word">
              {m.couponApplied(coupon.code, coupon.percentOff)}
            </span>
            <span className="shrink-0 tabular-nums">−{formatMoney(discountCents, language)}</span>
          </p>
        </>
      )}
      {deliveryFeeCents !== null && (
        <>
          <p className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
            <span>{m.itemsTotal}</span>
            <span className="tabular-nums">{formatMoney(totalCents, language)}</span>
          </p>
          <p className="flex items-baseline justify-between gap-3 text-sm">
            <span>{m.deliveryFee}</span>
            <span className="tabular-nums">
              {deliveryFeeCents === 0 ? m.free : formatMoney(deliveryFeeCents, language)}
            </span>
          </p>
          {model.freeDeliveryShortfall > 0 && model.minOrderShortfall === 0 && (
            <p className="text-sm text-muted-foreground">
              {m.freeDeliveryRemaining(formatMoney(model.freeDeliveryShortfall, language))}
            </p>
          )}
        </>
      )}
      <p className="flex items-baseline justify-between gap-3 text-lg font-semibold">
        <span>
          {deliveryFeeCents === null && model.review && delivery ? m.itemsTotal : m.total}
        </span>
        <span className="text-xl tabular-nums">
          {payableCents === null ? "—" : formatMoney(payableCents, language)}
        </span>
      </p>
    </div>
  );
}

// The cart and any pending submission. Rendered once: a side column on wide screens, a bottom sheet on
// phones (which passes its close button as headerAction). Checkout opens its own page.
export function OnlineCartPanel({
  cart: model,
  data,
  language,
  checkout,
  closedNotice,
  headerAction,
}: {
  cart: ReturnType<typeof useOnlineCart>;
  data: OnlineMenu;
  language: Language;
  checkout: () => void;
  // Why the restaurant cannot take orders right now, or null while it can.
  closedNotice: string | null;
  headerAction?: ReactNode;
}) {
  const m = onlineOrderMessages[language];
  const phone = data.restaurant.publicPhone;
  const callAction = phone ? <PhoneLink phone={phone} language={language} /> : undefined;
  const verification = useVerification(model, data, language, callAction ?? null);
  const pending = model.cart.pending;
  const lines = model.cart.lines;
  const minOrderCents = model.minOrderCents;
  // Results of the footer's actions show beside them; while a submission is unresolved they belong
  // with the lookup and retry actions in the body instead.
  const footer = lines.length > 0;
  const noticesInFooter = footer && !pending;
  const notices = <MessageNotices model={model} language={language} callAction={callAction} />;
  // A fixed head and footer around a scrolling body, like the dish sheet: the total and the next
  // step stay in reach however long the cart grows. The sheet and the wide column only bound the
  // height; padding is the panel's own (the sheet exists below lg, the column from lg).
  // On short screens the lines and totals scroll together so warnings cannot squeeze out the lines.
  return (
    <section
      id="cart"
      aria-labelledby="cart-title"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      {/* In the phone sheet the handle strip above gives the rest of the top space. */}
      <div className="sticky top-0 z-10 flex shrink-0 items-start gap-2 bg-popover px-4 pt-2 pb-3 lg:px-5 lg:pt-5">
        <h2 id="cart-title" className="min-w-0 flex-1 text-lg font-semibold">
          {m.cart}
        </h2>
        {headerAction}
      </div>
      <div
        className={cn(
          "min-h-28 flex-1 space-y-4 overflow-y-auto px-4 lg:px-5 short:flex-none short:overflow-visible",
          footer ? "pb-4" : "pb-[max(1rem,env(safe-area-inset-bottom))] lg:pb-5",
        )}
      >
        {!noticesInFooter && notices}
        <OrderingContextNotice model={model} language={language} />
        {pending && !model.unpaid && verification.challenge}
        {pending && (
          <PendingNotice
            model={model}
            language={language}
            retry={() => void verification.submit(true)}
            callAction={callAction}
          />
        )}
        {!lines.length ? (
          <EmptyCart label={m.empty} />
        ) : (
          <CartLines
            lines={lines}
            editable={!pending}
            frozen={model.busy || !!pending}
            menu={data.menu}
            defaultLanguage={data.restaurant.defaultLanguage}
            language={language}
            change={model.line}
          />
        )}
        {lines.length > 0 && !pending && (
          <p className="text-xs leading-5 text-muted-foreground">{m.cartHint}</p>
        )}
      </div>
      {footer && (
        <div className="shrink-0 space-y-3 border-t px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] lg:px-5 lg:pb-5">
          {noticesInFooter && notices}
          <AmountLines model={model} language={language} />
          {/* Warnings like the checkout's reasons above its button. */}
          {model.minOrderShortfall > 0 && minOrderCents !== null && (
            <Notice tone="warning">
              {m.minOrderShort(
                formatMoney(minOrderCents, language),
                formatMoney(model.minOrderShortfall, language),
              )}
            </Notice>
          )}
          {!pending && (
            <>
              {closedNotice && <Notice tone="warning">{closedNotice}</Notice>}
              <Button
                size="lg"
                className="w-full"
                disabled={
                  model.busy || !!model.blocked || model.checkoutBlocked || closedNotice !== null
                }
                onClick={checkout}
              >
                {model.busy ? m.working : m.checkout}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
