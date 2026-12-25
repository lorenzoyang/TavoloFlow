import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney, formatPickupDateTime, formatTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { OnlineActiveOrder } from "./api";
import { ContactActions, DeliveryAddress } from "./DeliveryAddress";
import { onlineOrdersMessages } from "./messages";
import { pickupMessages } from "./pickup-messages";
import { activeProgress } from "./state";

const progressBadges = { preparing: "warning", ready: "success", cancelled: "outline" } as const;

// Read only: the one place STAFF find an accepted customer's phone, since the kitchen and pass never
// show it and STAFF have no bills page.
export function ActiveOrderCard({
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
          <h3 className="flex flex-wrap items-center gap-2 text-xl font-bold">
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
