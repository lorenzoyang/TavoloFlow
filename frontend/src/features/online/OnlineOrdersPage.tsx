import { useEffect, useState } from "react";
import { ChevronDown, ShoppingBag } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SyncStatus } from "@/components/sync-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import type { CurrentAccount } from "@/features/accounts/api";
import { ServiceNotOffered } from "@/features/accounts/ServiceNotOffered";
import { closeOrderNotifications } from "@/features/push/device";
import { errorTranslations } from "@/lib/api-messages";
import {
  formatKm,
  formatMoney,
  formatNearTime,
  formatPickupDateTime,
  formatTime,
} from "@/lib/format";
import { displayName, type Language } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { formatPhone } from "@/lib/phone";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type {
  OnlineActiveOrder,
  OnlineNotAcceptedRequest,
  OnlinePendingPage,
  OnlinePendingRequest,
} from "./api";
import { CallIcon, ContactActions, DeliveryAddress, RouteIcon } from "./DeliveryAddress";
import { pickupMessages } from "./pickup-messages";
import { onlineOrdersMessages } from "./messages";
import {
  activeProgress,
  bandMinOrderShortfall,
  deliveryFeeForTier,
  deliveryFeeFits,
  DELIVERY_MINUTES,
  formatCountdown,
  PICKUP_MINUTES,
  rejectReasons,
  requestTimes,
  reservationCancelReasons,
  sameDeliveryTier,
  showsCountdown,
  type DeliveryTier,
  type RejectReason,
  type ReservationCancelReason,
} from "./state";
import { useOnlineOrders } from "./useOnlineOrders";

type Model = ReturnType<typeof useOnlineOrders>;

const progressBadges = { preparing: "warning", ready: "success", cancelled: "outline" } as const;

// Less than this left: the countdown turns red, so someone decides before the request expires.
const URGENT_SECONDS = 180;

// An amount that never wraps between the euro sign and the digits inside a longer line.
const amount = (cents: number, language: Language) =>
  formatMoney(cents, language).replace(" ", "\u00a0");

// A prepaid request is charged when it is accepted, so its time opens a confirmation first.
type Capture = { request: OnlinePendingRequest; minutes: number; label: string };

function PendingCard({
  request,
  page,
  model,
  onReject,
  onCapture,
}: {
  request: OnlinePendingRequest;
  page: OnlinePendingPage;
  model: Model;
  onReject: (request: OnlinePendingRequest) => void;
  onCapture: (capture: Capture) => void;
}) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const c = staffMessages[language];
  const times = requestTimes(request, page.now, page.receivedAt, model.view.now);
  const disabled = !model.fresh || !!model.busy || times.remainingSeconds === 0;
  const delivery = request.fulfillment === "DELIVERY";
  const pickup = pickupMessages[language];
  const reservation = request.requestedPickupAt;
  const serverNow = Date.parse(page.now) + Math.max(0, model.view.now - page.receivedAt);
  const minutesFit = (minutes: number) =>
    !reservation ||
    (request.availablePreparationMinutes?.includes(minutes) &&
      Date.parse(reservation) - minutes * 60_000 >= serverNow);
  // Delivery is accepted with one of the restaurant's current fee bands, picked by the road distance
  // on the route from the restaurant. A band edited or removed meanwhile is no longer picked, so a
  // new fee is never sent without being chosen again.
  const tiers = page.delivery?.tiers ?? [];
  const origin =
    page.delivery?.originLat != null && page.delivery.originLng != null
      ? { lat: page.delivery.originLat, lng: page.delivery.originLng }
      : null;
  const [picked, setPicked] = useState<DeliveryTier | "changed" | null>(null);
  // A fee quoted to the customer is kept as it is; acceptance sends none.
  const quoted = request.deliveryFeeCents;
  const tier =
    picked && picked !== "changed" ? tiers.find((t) => sameDeliveryTier(t, picked)) : null;
  // Don't restore a stale choice if a later poll happens to bring back the original band.
  if (picked && picked !== "changed" && !tier) setPicked("changed");
  const discount = request.coupon?.discountCents ?? 0;
  const due = request.itemsTotalCents - discount;
  const fee = quoted ?? (tier ? deliveryFeeForTier(tier, due) : null);
  const amountTooLarge = fee !== null && !deliveryFeeFits(request.itemsTotalCents, fee);
  const tierLabelId = `delivery-tier-${request.id}`;
  // What was ordered comes right after who and how long, the contact being only a small icon: staff
  // decide from the dishes and the times, and call only when in doubt.
  return (
    <article className="surface space-y-3 p-4">
      <header className="space-y-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className="flex items-center gap-2 text-2xl font-bold">
            <span className="tabular-nums">#{request.number}</span>
            <Badge variant="secondary">{m.fulfillment[request.fulfillment]}</Badge>
            {request.paid && <Badge variant="success">{m.paid}</Badge>}
          </h3>
          {showsCountdown(times.remainingSeconds) ? (
            <div className="shrink-0 text-right text-sm">
              <p className="text-muted-foreground">{m.waited(times.waitedMinutes)}</p>
              <p
                className={cn(
                  "font-semibold tabular-nums",
                  times.remainingSeconds < URGENT_SECONDS && "text-destructive",
                )}
              >
                {m.remaining(formatCountdown(times.remainingSeconds))}
              </p>
            </div>
          ) : (
            // A reservation made outside the hours waits for the opening: by when, not how long.
            <div className="shrink-0 text-right text-sm tabular-nums">
              <p className="text-muted-foreground">
                {m.submittedAt(formatNearTime(request.submittedAt, language, serverNow))}
              </p>
              <p className="font-semibold">
                {m.confirmBy(formatNearTime(request.expiresAt, language, serverNow))}
              </p>
            </div>
          )}
        </div>
        {(request.customerName || request.customerPhone) && (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              {request.customerName && (
                <p className="text-lg font-medium wrap-break-word">{request.customerName}</p>
              )}
              {request.customerPhone && (
                <p className="text-sm text-muted-foreground tabular-nums">
                  {formatPhone(request.customerPhone)}
                </p>
              )}
            </div>
            {request.customerPhone && <CallIcon phone={request.customerPhone} />}
          </div>
        )}
      </header>
      {reservation && (
        <p className="text-base font-semibold tabular-nums">
          {pickup.appointment(formatPickupDateTime(reservation, language))}
        </p>
      )}
      <ul className="divide-y border-y">
        {request.items.map((line, index) => {
          const name = displayName(line, request.defaultLanguage, language);
          return (
            <li key={index} className="space-y-1 py-2">
              <div className="flex items-start justify-between gap-3">
                <p lang={name.language} className="min-w-0 font-medium wrap-break-word">
                  {line.quantity} × {name.text}
                </p>
                <p className="shrink-0 tabular-nums">
                  {formatMoney(line.unitPriceCents * line.quantity, language)}
                </p>
              </div>
              {line.options.length > 0 && (
                <p className="text-sm text-muted-foreground wrap-break-word">
                  {optionSummary(line.options, request.defaultLanguage, language)}
                </p>
              )}
              {line.remark && (
                <p className="rounded-lg bg-warning-soft px-2.5 py-1.5 text-sm whitespace-pre-wrap wrap-break-word">
                  {c.remark(line.remark)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <div className="space-y-1 text-right tabular-nums">
        <p className="font-semibold">
          {m.subtotal(formatMoney(request.itemsTotalCents, language))}
        </p>
        {request.coupon && (
          <>
            <p className="text-sm wrap-break-word">
              {m.coupon(
                request.coupon.code,
                request.coupon.percentOff,
                formatMoney(discount, language),
              )}
            </p>
            {!delivery && request.heldCents === null && (
              <p className="font-semibold">{m.toCollect(formatMoney(due, language))}</p>
            )}
          </>
        )}
        {request.heldCents !== null && (
          <p className="font-semibold text-success">
            {m.heldAmount(formatMoney(request.heldCents, language))}
          </p>
        )}
      </div>
      <div className="space-y-2">
        {delivery && (
          <div className="space-y-2">
            {/* The address decides the band, so it sits right above the band choice. */}
            {request.deliveryAddress && (
              <DeliveryAddress
                address={request.deliveryAddress}
                notes={request.deliveryNotes}
                action={<RouteIcon address={request.deliveryAddress} origin={origin} />}
              />
            )}
            {quoted !== null ? (
              <p className="text-sm font-medium">
                {m.quotedFee(
                  quoted === 0 ? m.free : amount(quoted, language),
                  formatKm(request.deliveryDistanceMeters ?? 0, language),
                )}
              </p>
            ) : (
              <p id={tierLabelId} className="text-sm font-medium">
                {m.tierChoice}
              </p>
            )}
            {quoted !== null ? null : tiers.length === 0 ? (
              <Notice tone="warning">{m.noTiers}</Notice>
            ) : (
              // Compact cells, four to a row: up to eight bands fit in two rows, and "≤ 3 km" fits a
              // phone's quarter width. The radio covers its cell, so the whole cell is the target;
              // the picked one is filled.
              <RadioGroup
                aria-labelledby={tierLabelId}
                value={tier ? String(tier.maxMeters) : ""}
                disabled={disabled}
                onValueChange={(value) =>
                  setPicked(tiers.find((t) => String(t.maxMeters) === value) ?? null)
                }
                className="grid-cols-4"
              >
                {tiers.map((tier) => {
                  const bandFee = deliveryFeeForTier(tier, due);
                  return (
                    <label
                      key={tier.maxMeters}
                      className="relative flex min-h-14 min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border px-1 py-2 text-center text-sm font-medium tabular-nums transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-data-checked:border-primary has-data-checked:bg-accent has-data-checked:text-accent-foreground has-data-disabled:cursor-not-allowed has-data-disabled:opacity-50"
                    >
                      <RadioGroupItem
                        value={String(tier.maxMeters)}
                        className="absolute inset-0 size-auto aspect-auto rounded-xl border-0 opacity-0"
                      />
                      <span className="min-w-0 wrap-break-word">
                        {m.tierDistance(formatKm(tier.maxMeters, language))}
                      </span>
                      <span className="min-w-0">
                        {bandFee === 0 ? m.free : amount(bandFee, language)}
                      </span>
                    </label>
                  );
                })}
              </RadioGroup>
            )}
            {picked === "changed" && (
              <Notice tone="warning">{errorTranslations[language].DELIVERY_FEE_CHANGED}</Notice>
            )}
            {amountTooLarge && (
              <Notice tone="error">{errorTranslations[language].DELIVERY_TOTAL_TOO_LARGE}</Notice>
            )}
            {fee !== null && !amountTooLarge && (
              <p className="rounded-xl bg-secondary px-3 py-2 text-sm font-semibold tabular-nums">
                {request.coupon
                  ? m.deliveryTotalWithCoupon(
                      amount(request.itemsTotalCents, language),
                      amount(discount, language),
                      amount(fee, language),
                      amount(due + fee, language),
                    )
                  : m.deliveryTotal(
                      amount(request.itemsTotalCents, language),
                      amount(fee, language),
                      amount(request.itemsTotalCents + fee, language),
                    )}
              </p>
            )}
            {/* Without a quote the customer could only be held to the lowest band's minimum; the
                picked band's own minimum is a warning, never a block: staff may still accept, call or
                reject as below the minimum. */}
            {quoted === null && tier && bandMinOrderShortfall(tier, due) > 0 && (
              <Notice tone="warning">
                {m.belowBandMinimum(
                  amount(tier.minOrderCents ?? 0, language),
                  amount(bandMinOrderShortfall(tier, due), language),
                )}
              </Notice>
            )}
          </div>
        )}
        {model.notice?.requestId === request.id && (
          <Notice tone={model.notice.tone}>{model.notice.text}</Notice>
        )}
        {/* The times stay disabled until a band is picked: say so where they are. Rejecting, the other
            way out, sits beside it as a secondary action that opens a confirmation. */}
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm font-medium">
            {!delivery
              ? reservation
                ? pickup.prepChoice
                : m.acceptWith
              : quoted === null && tiers.length > 0 && fee === null
                ? m.acceptAfterBand
                : m.acceptWithDelivery}
          </p>
          <Button
            variant="outline"
            className="shrink-0 text-destructive hover:text-destructive"
            disabled={disabled}
            onClick={() => onReject(request)}
          >
            {m.reject}
          </Button>
        </div>
        {reservation && !PICKUP_MINUTES.some(minutesFit) && (
          <Notice tone="warning">{pickup.noPrepOptions}</Notice>
        )}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(delivery ? DELIVERY_MINUTES : PICKUP_MINUTES).map((minutes) => {
            const label = delivery
              ? m.acceptDeliveryLabel(request.number, minutes)
              : reservation
                ? pickup.prepLabel(minutes)
                : m.acceptLabel(request.number, minutes);
            return (
              <Button
                key={minutes}
                variant="soft"
                size="lg"
                disabled={
                  disabled || !minutesFit(minutes) || amountTooLarge || (delivery && fee === null)
                }
                aria-label={label}
                onClick={async () => {
                  // Prepaid requests are pickups or quoted deliveries: no band to send.
                  if (request.heldCents !== null) {
                    onCapture({ request, minutes, label });
                    return;
                  }
                  const manual = delivery && quoted === null;
                  const accepted = await model.accept(
                    request,
                    minutes,
                    manual ? fee : null,
                    manual ? (tier?.maxMeters ?? null) : null,
                  );
                  if (!accepted) setPicked(null);
                }}
              >
                {m.minutes(minutes)}
              </Button>
            );
          })}
        </div>
      </div>
    </article>
  );
}

// Read only: the one place STAFF find an accepted customer's phone, since the kitchen and pass never
// show it and STAFF have no bills page.
function ActiveCard({
  order,
  disabled,
  onCancel,
}: {
  order: OnlineActiveOrder;
  disabled: boolean;
  onCancel: () => void;
}) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const progress = activeProgress(order);
  const pickup = pickupMessages[language];
  return (
    <article className="surface min-w-0 space-y-2 p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-xl font-bold">
            <span className="tabular-nums">#{order.number}</span>
            <Badge variant="secondary">{m.fulfillment[order.channel]}</Badge>
          </h3>
          {order.customerName && (
            <p className="font-medium wrap-break-word">{order.customerName}</p>
          )}
          {order.customerPhone && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {formatPhone(order.customerPhone)}
            </p>
          )}
        </div>
        {order.awaitingPreparation ? (
          <Badge variant="secondary">{pickup.title}</Badge>
        ) : (
          <Badge variant={progressBadges[progress]}>{m.progress[progress]}</Badge>
        )}
      </header>
      {order.requestedPickupAt ? (
        <p className="font-semibold tabular-nums">
          {pickup.appointment(formatPickupDateTime(order.requestedPickupAt, language))}
        </p>
      ) : (
        <p className="text-sm">{m.estimated(formatTime(order.estimatedAt, language))}</p>
      )}
      {order.awaitingPreparation && order.kitchenStartsAt && (
        <p className="text-sm tabular-nums">
          {pickup.entersKitchen(formatTime(order.kitchenStartsAt, language))}
        </p>
      )}
      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span
          className={cn("font-semibold tabular-nums", order.paidCents !== null && "text-success")}
        >
          {order.paidCents !== null
            ? m.paidOnline(formatMoney(order.paidCents, language))
            : m.toCollect(formatMoney(order.totalAmountCents, language))}
        </span>
        {order.deliveryFeeCents !== null && progress !== "cancelled" && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {m.feeIncluded(formatMoney(order.deliveryFeeCents, language))}
          </span>
        )}
      </p>
      {order.coupon && progress !== "cancelled" && (
        <p className="text-sm text-muted-foreground wrap-break-word">
          {m.couponIncluded(order.coupon.code, order.coupon.percentOff)}
        </p>
      )}
      {order.channel === "DELIVERY" && order.deliveryAddress && (
        <DeliveryAddress address={order.deliveryAddress} notes={order.deliveryNotes} />
      )}
      <ContactActions
        phone={order.customerPhone}
        address={order.channel === "DELIVERY" ? order.deliveryAddress : null}
      />
      {order.awaitingPreparation && (
        <Button
          variant="outline"
          className="w-full text-destructive"
          disabled={disabled}
          onClick={onCancel}
        >
          {pickup.cancel}
        </Button>
      )}
    </article>
  );
}

// Read only and muted: a request that ended without acceptance in the last day, so a late notification
// tap still finds it and staff can call the customer back. Calling is the only action.
function NotAcceptedCard({ request }: { request: OnlineNotAcceptedRequest }) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const pickup = pickupMessages[language];
  const dishes = request.items
    .map(
      (line) => `${line.quantity} × ${displayName(line, request.defaultLanguage, language).text}`,
    )
    .join(m.itemSeparator);
  const ended = formatNearTime(request.endedAt, language);
  return (
    <article className="min-w-0 space-y-2 rounded-2xl border bg-muted/40 p-4 text-sm">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <span className="tabular-nums">#{request.number}</span>
            <Badge variant="secondary">{m.fulfillment[request.fulfillment]}</Badge>
            <Badge variant="outline" className="whitespace-nowrap">
              {m.outcome[request.outcome]}
            </Badge>
          </h3>
          {request.customerName && (
            <p className="font-medium wrap-break-word">{request.customerName}</p>
          )}
          {request.customerPhone && (
            <p className="text-muted-foreground tabular-nums">
              {formatPhone(request.customerPhone)}
            </p>
          )}
        </div>
        {request.customerPhone && <CallIcon phone={request.customerPhone} />}
      </header>
      {request.requestedPickupAt && (
        <p className="font-medium tabular-nums">
          {pickup.appointment(formatPickupDateTime(request.requestedPickupAt, language))}
        </p>
      )}
      <p className="text-muted-foreground wrap-break-word">{dishes}</p>
      <p className="text-muted-foreground tabular-nums">
        {m.endedTimes(formatNearTime(request.submittedAt, language), ended, request.outcome)}
        {request.rejectReason && ` · ${m.reasons[request.rejectReason]}`}
      </p>
      <p className="font-medium tabular-nums">{formatMoney(request.amountCents, language)}</p>
      {request.paid && <p className="text-muted-foreground">{m.notAcceptedPaid}</p>}
    </article>
  );
}

// Collapsed by default below the orders that matter now; shown only while it has something.
function NotAcceptedSection({ requests }: { requests: OnlineNotAcceptedRequest[] }) {
  const m = onlineOrdersMessages[useStaffLanguage()];
  const [open, setOpen] = useState(false);
  if (requests.length === 0) return null;
  return (
    <section aria-label={m.notAcceptedTitle(requests.length)} className="mt-8 space-y-3">
      <Button
        variant="outline"
        className="w-full justify-between text-muted-foreground"
        aria-expanded={open}
        aria-controls="online-not-accepted"
        onClick={() => setOpen(!open)}
      >
        {m.notAcceptedTitle(requests.length)}
        <ChevronDown
          data-icon="inline-end"
          className={cn("transition-transform", open && "rotate-180")}
        />
      </Button>
      {open && (
        <div id="online-not-accepted" className="space-y-3">
          <p className="text-sm text-muted-foreground">{m.notAcceptedHint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {requests.map((request) => (
              <NotAcceptedCard key={request.id} request={request} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function OnlineOrdersContent({ account }: { account: CurrentAccount }) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const pickup = pickupMessages[language];
  const model = useOnlineOrders(account);
  const [cancelling, setCancelling] = useState<OnlineActiveOrder | null>(null);
  const [cancelReason, setCancelReason] = useState<ReservationCancelReason | null>(null);
  const [rejecting, setRejecting] = useState<OnlinePendingRequest | null>(null);
  const [capturing, setCapturing] = useState<Capture | null>(null);
  const [reason, setReason] = useState<RejectReason | null>(null);
  const page = model.pending.data;
  const active = [...(model.active.data?.items ?? [])].sort((a, b) => {
    if (!a.awaitingPreparation || !b.awaitingPreparation)
      return Number(!!a.awaitingPreparation) - Number(!!b.awaitingPreparation);
    return Date.parse(a.estimatedAt) - Date.parse(b.estimatedAt);
  });
  const fetching = model.pending.isFetching || model.active.isFetching;
  const cancelAvailable = active.some(
    (order) => order.sessionId === cancelling?.sessionId && order.awaitingPreparation,
  );
  const cancelNotice =
    cancelling && model.notice?.requestId === cancelling.sessionId ? model.notice : null;
  // Opening the page, or returning to it, answers the lock-screen notifications on this device.
  useEffect(() => {
    if (model.view.active) void closeOrderNotifications().catch(() => undefined);
  }, [model.view.active]);
  async function reject() {
    if (!rejecting) return;
    await model.reject(rejecting, reason);
    setRejecting(null);
  }
  // Every outcome shows on the card or the page, like rejection, so the dialog closes either way.
  async function capture() {
    if (!capturing) return;
    await model.accept(capturing.request, capturing.minutes, null, null);
    setCapturing(null);
  }
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={m.title}
        status={<SyncStatus receivedAt={model.pending.data?.receivedAt} stalled={model.stalled} />}
        actions={
          <RefreshButton
            label={m.refresh}
            fetching={fetching}
            disabled={!model.view.active}
            onClick={model.refresh}
          />
        }
      />
      <div className="space-y-3">
        {model.notice && !model.notice.requestId && (
          <Notice tone={model.notice.tone}>{model.notice.text}</Notice>
        )}
        {(model.pending.isError || model.active.isError || model.notAccepted.isError) && (
          <Notice tone="error">{m.readError}</Notice>
        )}
        {model.stalled && !model.pending.isError && <Notice tone="warning">{m.stale}</Notice>}
      </div>
      <section aria-labelledby="online-pending" className="mt-4 space-y-3">
        <h2 id="online-pending" className="text-lg font-semibold">
          {m.pendingTitle(page?.items.length ?? 0)}
        </h2>
        {!page && model.pending.isPending && <LoadingState label={m.loading} />}
        {page && page.items.length === 0 && (
          <EmptyState icon={ShoppingBag} title={m.noPending} description={m.noPendingHint} />
        )}
        {page?.items.map((request) => (
          <PendingCard
            key={request.id}
            request={request}
            page={page}
            model={model}
            onReject={(target) => {
              setReason(null);
              setRejecting(target);
            }}
            onCapture={(target) => {
              model.clearNotice();
              setCapturing(target);
            }}
          />
        ))}
      </section>
      <section aria-labelledby="online-active" className="mt-8 space-y-3">
        <h2 id="online-active" className="text-lg font-semibold">
          {m.activeTitle(active.length)}
        </h2>
        {model.active.data && active.length === 0 && (
          <p className="text-sm leading-6 text-muted-foreground">
            {m.noActive} · {m.noActiveHint}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {active.map((order) => (
            <ActiveCard
              key={order.sessionId}
              order={order}
              disabled={!model.activeFresh || !!model.busy}
              onCancel={() => {
                model.clearNotice();
                setCancelReason(null);
                setCancelling(order);
              }}
            />
          ))}
        </div>
      </section>
      <NotAcceptedSection requests={model.notAccepted.data?.items ?? []} />
      <ConfirmDialog
        open={!!cancelling}
        tone="destructive"
        title={cancelling ? `${pickup.cancel} #${cancelling.number}` : pickup.cancel}
        description={cancelAvailable && !cancelNotice ? pickup.cancelHint : undefined}
        confirmLabel={cancelAvailable ? pickup.cancel : undefined}
        cancelLabel={cancelNotice || !cancelAvailable ? staffMessages[language].close : undefined}
        busy={!!cancelling && model.busy === cancelling.sessionId}
        confirmDisabled={!model.activeFresh || model.active.isFetching || !!model.busy}
        onConfirm={async () => {
          if (cancelling && (await model.cancelPickup(cancelling.sessionId, cancelReason)))
            setCancelling(null);
        }}
        onCancel={() => {
          if (cancelNotice) model.clearNotice();
          setCancelling(null);
        }}
      >
        {cancelAvailable && !cancelNotice && cancelling?.paidCents != null && (
          <p className="text-sm font-medium">
            {pickup.cancelRefund(formatMoney(cancelling.paidCents, language))}
          </p>
        )}
        {cancelAvailable && (
          <div className="space-y-2">
            <Label htmlFor="reservation-cancel-reason">{pickup.cancelReason}</Label>
            <NativeSelect
              id="reservation-cancel-reason"
              className="w-full"
              value={cancelReason ?? ""}
              disabled={model.busy === cancelling?.sessionId}
              onChange={(event) => {
                const value = event.target.value as ReservationCancelReason | "";
                setCancelReason(value || null);
              }}
            >
              <NativeSelectOption value="">{pickup.noCancelReason}</NativeSelectOption>
              {reservationCancelReasons.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {pickup.cancelReasons[value]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
        {cancelNotice && <Notice tone={cancelNotice.tone}>{cancelNotice.text}</Notice>}
        {!cancelAvailable && !cancelNotice && (
          <Notice tone="warning">{pickup.cancelUnavailable}</Notice>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!capturing}
        title={capturing ? m.captureTitle(capturing.request.number) : ""}
        description={
          capturing?.request.heldCents != null
            ? m.captureHint(formatMoney(capturing.request.heldCents, language))
            : undefined
        }
        confirmLabel={m.captureConfirm}
        busy={!!capturing && model.busy === capturing.request.id}
        confirmDisabled={!model.fresh || !!model.busy}
        onConfirm={() => void capture()}
        onCancel={() => setCapturing(null)}
      >
        {capturing && <p className="text-sm font-medium">{capturing.label}</p>}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!rejecting}
        tone="destructive"
        title={rejecting ? m.rejectTitle(rejecting.number) : ""}
        description={m.rejectHint}
        confirmLabel={m.rejectConfirm}
        busy={!!rejecting && model.busy === rejecting.id}
        confirmDisabled={!model.fresh || !!model.busy}
        onConfirm={() => void reject()}
        onCancel={() => setRejecting(null)}
      >
        <RadioGroup
          value={reason ?? "NONE"}
          onValueChange={(value) => setReason(value === "NONE" ? null : (value as RejectReason))}
          aria-label={m.rejectHint}
        >
          {(["NONE", ...rejectReasons(rejecting?.fulfillment ?? "PICKUP")] as const).map(
            (value) => (
              <label
                key={value}
                className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium transition-colors has-data-checked:border-primary/40 has-data-checked:bg-accent"
              >
                <RadioGroupItem value={value} />
                {value === "NONE" ? m.noReason : m.reasons[value]}
              </label>
            ),
          )}
        </RadioGroup>
        {/* After the reasons, which the hint's colon leads into. */}
        {rejecting?.heldCents != null && (
          <p className="text-sm font-medium">
            {m.rejectRelease(formatMoney(rejecting.heldCents, language))}
          </p>
        )}
        {/* Whoever booked ahead may not look at the order page again before coming. */}
        {rejecting?.requestedPickupAt && (
          <p className="text-sm font-medium">{m.rejectReservationCall}</p>
        )}
      </ConfirmDialog>
    </div>
  );
}

export function OnlineOrdersPage() {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        account.services.online ? (
          <OnlineOrdersContent
            key={`${account.restaurantId}:${account.userId}`}
            account={account}
          />
        ) : (
          <ServiceNotOffered messages={onlineOrdersMessages} backToHome />
        )
      }
    </AuthBoundary>
  );
}
