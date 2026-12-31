import { useRef } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { OrderIdentity } from "@/components/order-time";
import { Checkbox } from "@/components/ui/checkbox";
import { formatMoney } from "@/lib/format";
import { sessionTitle } from "@/lib/session-label";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { billingMessages, closureTexts } from "./messages";
import { billAmounts, prepaidLedger, type BillSummary, type Confirmation } from "./state";

// What a closure confirmation asks the owner to check: the amount to collect or record; for a bill paid
// online, where the payment goes instead, since nothing is collected; nothing for a zero bill.
function ClosureAmounts({ bill }: { bill: BillSummary }) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const ledger = prepaidLedger(bill);
  if (ledger)
    return (
      <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-1 tabular-nums">
        <dt>{m.online.ledgerPaid}</dt>
        <dd className="pl-3 text-right font-medium text-success-soft-foreground">
          {formatMoney(ledger.paid, language)}
        </dd>
        {ledger.refund > 0 && (
          <>
            <dt className="font-semibold text-warning-soft-foreground">
              {ledger.kept === 0 ? m.online.ledgerRefundAll : m.online.ledgerRefundCancelled}
            </dt>
            <dd className="pl-3 text-right font-semibold text-warning-soft-foreground">
              −{formatMoney(ledger.refund, language)}
            </dd>
            <dt className="border-t pt-1 font-semibold">{m.online.ledgerKept}</dt>
            <dd className="border-t pt-1 pl-3 text-right font-semibold">
              {formatMoney(ledger.kept, language)}
            </dd>
          </>
        )}
      </dl>
    );
  if (bill.totalAmountCents === 0) return null;
  return (
    <p className="text-2xl font-semibold tabular-nums">
      {m.checkAmount(formatMoney(bill.totalAmountCents, language))}
    </p>
  );
}

// The owner checks the frozen bill and ticks what they verified before it closes. The dialog keeps the
// words of that bill, also while it fades out.
export function ClosureDialog({
  confirmation,
  forceBackdrop,
  checked,
  setChecked,
  changed,
  locked,
  fresh,
  stalled,
  busy,
  submit,
  dismiss,
}: {
  confirmation: Confirmation | null;
  forceBackdrop?: boolean;
  checked: boolean;
  setChecked: (checked: boolean) => void;
  // The bill moved on since it was frozen: nothing can be confirmed any more.
  changed: boolean;
  locked: boolean;
  fresh: boolean;
  stalled?: boolean;
  busy: boolean;
  submit: () => void;
  dismiss: () => void;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const checkbox = useRef<HTMLElement>(null);
  const copy = confirmation && closureTexts(language, confirmation.kind, confirmation.bill);
  const bill = confirmation?.bill;
  const coupon = bill?.online?.coupon;
  return (
    <ConfirmDialog
      open={!!confirmation}
      forceBackdrop={forceBackdrop}
      title={
        copy
          ? confirmation.bill.online
            ? copy.title
            : `${copy.title} · ${sessionTitle(confirmation.bill, language)}`
          : ""
      }
      description={copy?.description}
      confirmLabel={copy?.label}
      cancelLabel={confirmation?.fromOrders ? undefined : m.backToBill}
      busy={busy}
      confirmDisabled={!checked || changed || locked || !fresh}
      initialFocus={checkbox}
      onConfirm={submit}
      onCancel={dismiss}
    >
      {bill && (
        <div className="space-y-4">
          {bill.online && (
            <OrderIdentity ticket={bill.online} channel={bill.channel} acceptedAt={bill.openedAt} />
          )}
          {confirmation?.fromOrders &&
            bill.channel === "DELIVERY" &&
            bill.online?.deliveryAddress && (
              <p className="text-sm font-medium wrap-break-word">{bill.online.deliveryAddress}</p>
            )}
          <ClosureAmounts bill={bill} />
          {bill.deliveryFeeCents !== null && billAmounts(bill).feeCounted && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {m.online.confirmFee(formatMoney(bill.deliveryFeeCents, language))}
            </p>
          )}
          {/* The till issues the receipt, so staff repeat the discount there. */}
          {coupon && coupon.discountCents > 0 && (
            <p className="text-sm text-muted-foreground tabular-nums wrap-break-word">
              {m.online.confirmCoupon(coupon.code, formatMoney(coupon.discountCents, language))}
            </p>
          )}
          {changed ? (
            <Notice tone="error">{m.changed}</Notice>
          ) : (
            stalled && <Notice tone="warning">{m.stalled}</Notice>
          )}
          {confirmation && (
            <label className="choice-row font-medium">
              <Checkbox
                ref={checkbox}
                checked={checked}
                disabled={locked || changed}
                onCheckedChange={setChecked}
              />
              {copy?.checked}
            </label>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}
