import { useState } from "react";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { errorTranslations } from "@/lib/api-messages";
import { formatKm, formatMoney, formatNearTime, formatPickupDateTime } from "@/lib/format";
import { displayName, type Language } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { formatPhone } from "@/lib/phone";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { OnlinePendingPage, OnlinePendingRequest } from "./api";
import { CallIcon, DeliveryAddress, RouteIcon } from "./DeliveryAddress";
import { onlineOrdersMessages } from "./messages";
import type { Capture } from "./OnlineOrderDialogs";
import { pickupMessages } from "./pickup-messages";
import {
  bandMinOrderShortfall,
  deliveryFeeForTier,
  deliveryFeeFits,
  DELIVERY_MINUTES,
  formatCountdown,
  PICKUP_MINUTES,
  requestTimes,
  sameDeliveryTier,
  showsCountdown,
  type DeliveryTier,
} from "./state";
import type { useOnlineOrders } from "./useOnlineOrders";

// Less than this left: the countdown turns red, so someone decides before the request expires.
const URGENT_SECONDS = 180;

// An amount that never wraps between the euro sign and the digits inside a longer line.
const amount = (cents: number, language: Language) =>
  formatMoney(cents, language).replace(" ", "\u00a0");

const discountedTotal = (request: OnlinePendingRequest) =>
  request.itemsTotalCents - (request.coupon?.discountCents ?? 0);

// Who ordered, how, and how long staff still have to decide.
function RequestHeader({
  request,
  times,
  serverNow,
}: {
  request: OnlinePendingRequest;
  times: ReturnType<typeof requestTimes>;
  serverNow: number;
}) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  return (
    <header className="space-y-1">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="flex min-w-0 flex-wrap items-center gap-2 text-2xl font-bold">
          <span className="tabular-nums">#{request.number}</span>
          <Badge variant="secondary">{m.fulfillment[request.fulfillment]}</Badge>
          {request.paid && <Badge variant="success">{m.paid}</Badge>}
        </h3>
        {showsCountdown(times.remainingSeconds) ? (
          <div className="ml-auto max-w-full text-right text-sm">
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
          <div className="ml-auto max-w-full text-right text-sm tabular-nums">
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
  );
}

// What was ordered and what it is worth.
function RequestLines({ request }: { request: OnlinePendingRequest }) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const c = staffMessages[language];
  return (
    <>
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
                formatMoney(request.coupon.discountCents, language),
              )}
            </p>
            {request.fulfillment === "PICKUP" && request.heldCents === null && (
              <p className="font-semibold">
                {m.toCollect(formatMoney(discountedTotal(request), language))}
              </p>
            )}
          </>
        )}
        {request.heldCents !== null && (
          <p className="font-semibold text-success">
            {m.heldAmount(formatMoney(request.heldCents, language))}
          </p>
        )}
      </div>
    </>
  );
}

// Where a delivery goes and its fee: the one quoted to the customer, otherwise the band whoever accepts
// picks by the road distance on the route from the restaurant.
function DeliveryTerms({
  request,
  delivery,
  tier,
  pick,
  changed,
  fee,
  amountTooLarge,
  disabled,
}: {
  request: OnlinePendingRequest;
  delivery: OnlinePendingPage["delivery"];
  tier: DeliveryTier | null | undefined;
  pick: (tier: DeliveryTier | null) => void;
  // The picked band was edited or removed meanwhile.
  changed: boolean;
  fee: number | null;
  amountTooLarge: boolean;
  disabled: boolean;
}) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const tiers = delivery?.tiers ?? [];
  const origin =
    delivery?.originLat != null && delivery.originLng != null
      ? { lat: delivery.originLat, lng: delivery.originLng }
      : null;
  const quoted = request.deliveryFeeCents;
  const discount = request.coupon?.discountCents ?? 0;
  const due = discountedTotal(request);
  const tierLabelId = `delivery-tier-${request.id}`;
  return (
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
          onValueChange={(value) => pick(tiers.find((t) => String(t.maxMeters) === value) ?? null)}
          className="grid-cols-4"
        >
          {tiers.map((band) => {
            const bandFee = deliveryFeeForTier(band, due);
            return (
              <label
                key={band.maxMeters}
                className="relative flex min-h-14 min-w-0 cursor-pointer flex-col items-center justify-center rounded-xl border px-1 py-2 text-center text-sm font-medium tabular-nums transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-data-checked:border-primary has-data-checked:bg-accent has-data-checked:text-accent-foreground has-data-disabled:cursor-not-allowed has-data-disabled:opacity-50"
              >
                <RadioGroupItem
                  value={String(band.maxMeters)}
                  className="absolute inset-0 size-auto aspect-auto rounded-xl border-0 opacity-0 after:hidden"
                />
                <span className="min-w-0 wrap-break-word">
                  {m.tierDistance(formatKm(band.maxMeters, language))}
                </span>
                <span className="min-w-0">
                  {bandFee === 0 ? m.free : amount(bandFee, language)}
                </span>
              </label>
            );
          })}
        </RadioGroup>
      )}
      {changed && (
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
  );
}

// A request waiting for staff. What was ordered comes right after who and how long, the contact being only
// a small icon: staff decide from the dishes and the times, and call only when in doubt.
export function PendingRequestCard({
  request,
  page,
  model,
  onReject,
  onCapture,
}: {
  request: OnlinePendingRequest;
  page: OnlinePendingPage;
  model: ReturnType<typeof useOnlineOrders>;
  onReject: (request: OnlinePendingRequest) => void;
  onCapture: (capture: Capture) => void;
}) {
  const language = useStaffLanguage();
  const m = onlineOrdersMessages[language];
  const pickup = pickupMessages[language];
  const times = requestTimes(request, page.now, page.receivedAt, model.view.now);
  const disabled = !model.fresh || !!model.busy || times.remainingSeconds === 0;
  const delivery = request.fulfillment === "DELIVERY";
  const reservation = request.requestedPickupAt;
  const serverNow = Date.parse(page.now) + Math.max(0, model.view.now - page.receivedAt);
  const minutesFit = (minutes: number) =>
    !reservation ||
    (request.availablePreparationMinutes?.includes(minutes) &&
      Date.parse(reservation) - minutes * 60_000 >= serverNow);
  // Delivery is accepted with one of the restaurant's current fee bands. A band edited or removed
  // meanwhile is no longer picked, so a new fee is never sent without being chosen again.
  const tiers = page.delivery?.tiers ?? [];
  const [picked, setPicked] = useState<DeliveryTier | "changed" | null>(null);
  const tier =
    picked && picked !== "changed" ? tiers.find((t) => sameDeliveryTier(t, picked)) : null;
  // Don't restore a stale choice if a later poll happens to bring back the original band.
  if (picked && picked !== "changed" && !tier) setPicked("changed");
  // A fee quoted to the customer is kept as it is; acceptance sends none.
  const quoted = request.deliveryFeeCents;
  const fee = quoted ?? (tier ? deliveryFeeForTier(tier, discountedTotal(request)) : null);
  const amountTooLarge = fee !== null && !deliveryFeeFits(request.itemsTotalCents, fee);
  return (
    <article className="surface space-y-3 p-4">
      <RequestHeader request={request} times={times} serverNow={serverNow} />
      {reservation && (
        <p className="text-base font-semibold tabular-nums">
          {pickup.appointment(formatPickupDateTime(reservation, language))}
        </p>
      )}
      <RequestLines request={request} />
      <div className="space-y-2">
        {delivery && (
          <DeliveryTerms
            request={request}
            delivery={page.delivery}
            tier={tier}
            pick={setPicked}
            changed={picked === "changed"}
            fee={fee}
            amountTooLarge={amountTooLarge}
            disabled={disabled}
          />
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
