import type { ReactNode, Ref } from "react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { pickupMessages } from "@/features/online/pickup-messages";
import { formatMoney } from "@/lib/format";
import type { OnlineCheckoutContextValue } from "./checkout-context";
import { onlineOrderMessages } from "./messages";
import { AmountLines, MessageNotices, OrderingContextNotice } from "./OnlineViews";
import { checkoutBlock, type FeeStatus } from "./state";

export function CheckoutFooter({
  ref,
  checkout,
  callAction,
  fee,
  verifying,
  next,
  reselectPickup,
}: {
  ref: Ref<HTMLElement>;
  checkout: OnlineCheckoutContextValue;
  callAction: ReactNode;
  fee: FeeStatus;
  verifying: boolean;
  next: () => void;
  reselectPickup: () => void;
}) {
  const { cart: model, language, leave } = checkout;
  const m = onlineOrderMessages[language];
  const pickupCopy = pickupMessages[language];
  const minOrderCents = model.minOrderCents;
  const pending = model.cart.pending;
  const stalePickup = model.pickupIssue === "unavailable";
  const block = checkoutBlock({
    live: model.live,
    contextReady: model.contextReady,
    availabilityIssue: model.availabilityIssue,
    fee,
    shortfallCents: model.minOrderShortfall,
    amountTooLarge: model.amounts.payableCents === null,
    noPaymentMethod: model.payment === null,
    settling: model.settling,
    verifying,
  });
  const pickup = (
    <Button
      variant="outline"
      disabled={model.busy}
      onClick={() => model.editPickup({ fulfillment: "PICKUP" })}
    >
      {m.switchToPickup}
    </Button>
  );
  // The one reason the button cannot be tapped, right above it; a fee the restaurant still has to
  // confirm is said there too, though the order can go.
  let reason: ReactNode = null;
  if (block === "offline") reason = <Notice tone="warning">{m.offlineNow}</Notice>;
  else if (block === "context")
    reason = <OrderingContextNotice model={model} language={language} />;
  else if (block === "unavailable" && model.availabilityIssue)
    reason = (
      <Notice
        tone="warning"
        action={model.availabilityIssue === "deliveryOff" ? pickup : callAction}
      >
        {m[model.availabilityIssue]}
      </Notice>
    );
  else if (block === "outOfRange")
    reason = (
      <Notice
        tone="warning"
        action={
          <>
            {pickup}
            {callAction}
          </>
        }
      >
        {/* Where the address was found, so a customer who meant another place can tell. */}
        {model.quote?.town ? m.outOfRangeTown(model.quote.town) : m.outOfRange}
      </Notice>
    );
  else if (block === "minOrder" && minOrderCents !== null)
    reason = (
      <Notice
        tone="warning"
        action={
          <>
            <Button variant="outline" onClick={() => leave(false)}>
              {m.addMore}
            </Button>
            {pickup}
          </>
        }
      >
        {m.minOrderShort(
          formatMoney(minOrderCents, language),
          formatMoney(model.minOrderShortfall, language),
        )}
      </Notice>
    );
  else if (block === "amount") reason = <Notice tone="error">{m.amount}</Notice>;
  else if (block === "onlinePaymentNeedsFee")
    reason = (
      <Notice
        tone="warning"
        action={
          <>
            {pickup}
            {callAction}
          </>
        }
      >
        {/* An address that could not be priced can be completed; a fee the restaurant confirms
            itself cannot be paid ahead. */}
        {fee === "UNKNOWN" ? m.onlineNeedsQuote : m.onlineNoDelivery}
      </Notice>
    );
  else if (block === "verifying")
    reason = (
      <p role="status" className="text-sm leading-6 text-muted-foreground">
        {m.verifying}
      </p>
    );
  else if (block === null && fee === "UNKNOWN")
    reason = <Notice tone="warning">{m.quoteUnknown}</Notice>;

  // An online payment says, right beside its button, what tapping it does to the card.
  const payable = model.amounts.payableCents;
  const payOnline = model.payment === "ONLINE" && fee !== "lookup" && payable !== null;
  return (
    <footer ref={ref} className="sticky bottom-0 z-10 border-t bg-background short:static">
      <div className="mx-auto max-w-xl space-y-3 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {/* A refused coupon shows under its own field instead. */}
        {!pending && (
          <MessageNotices
            model={model}
            language={language}
            callAction={callAction}
            except={["couponInvalid", "pickupSlotChanged"]}
          />
        )}
        {!pending && stalePickup && (
          <Notice
            tone="error"
            action={
              <Button variant="outline" onClick={reselectPickup}>
                {pickupCopy.reselectTime}
              </Button>
            }
          >
            <span id="online-pickup-problem">{pickupCopy.chooseAgain}</span>
          </Notice>
        )}
        <AmountLines model={model} language={language} />
        {!pending && reason}
        {!pending && payOnline && !model.availabilityIssue && (
          <p className="text-xs leading-5 text-muted-foreground">
            {m.holdTerms(formatMoney(payable, language))}
          </p>
        )}
        {!pending && (
          <Button
            size="lg"
            className="w-full"
            disabled={model.busy || !!model.blocked || block !== null || stalePickup}
            onClick={next}
          >
            {model.busy
              ? m.working
              : fee === "lookup"
                ? m.lookupFee
                : payOnline
                  ? m.payNow(formatMoney(payable, language))
                  : m.placeOrder}
          </Button>
        )}
      </div>
    </footer>
  );
}
