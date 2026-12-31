import { useRef } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { OrderIdentity } from "@/components/order-time";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { typedDeliveryFee } from "@/features/online/state";
import { formatMoney } from "@/lib/format";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { billingMessages } from "./messages";
import { billAmounts, totalWithFee, type BillSummary } from "./state";

// The fee being corrected, frozen with the bill it was read from.
export type FeeEdit = { bill: BillSummary; text: string };

// The owner's correction of an open delivery's fee, with the total it leads to.
export function DeliveryFeeDialog({
  edit,
  forceBackdrop,
  setEdit,
  changed,
  locked,
  fresh,
  busy,
  save,
}: {
  edit: FeeEdit | null;
  forceBackdrop?: boolean;
  setEdit: (edit: FeeEdit | null) => void;
  // The bill moved on since it was frozen: this correction no longer applies.
  changed: boolean;
  locked: boolean;
  fresh: boolean;
  busy: boolean;
  save: (edit: FeeEdit, feeCents: number) => void;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const input = useRef<HTMLInputElement>(null);
  const fee = edit && typedDeliveryFee(edit.text, billAmounts(edit.bill).items);
  return (
    <ConfirmDialog
      open={!!edit}
      forceBackdrop={forceBackdrop}
      title={m.online.editFee}
      description={m.online.editFeeHint}
      confirmLabel={m.online.saveFee}
      cancelLabel={m.backToBill}
      busy={busy}
      confirmDisabled={
        fee === null || fee === edit?.bill.deliveryFeeCents || changed || locked || !fresh
      }
      initialFocus={input}
      onConfirm={() => {
        if (edit && fee !== null) save(edit, fee);
      }}
      onCancel={() => setEdit(null)}
    >
      {edit && (
        <div className="space-y-2">
          {edit.bill.online && (
            <OrderIdentity
              ticket={edit.bill.online}
              channel={edit.bill.channel}
              acceptedAt={edit.bill.openedAt}
            />
          )}
          {changed && <Notice tone="error">{m.changed}</Notice>}
          <Label htmlFor="delivery-fee-edit">{m.online.feeLabel}</Label>
          <Input
            id="delivery-fee-edit"
            ref={input}
            inputMode="decimal"
            autoComplete="off"
            value={edit.text}
            disabled={locked || changed}
            aria-invalid={fee === null}
            aria-describedby="delivery-fee-edit-hint"
            onChange={(event) => setEdit({ ...edit, text: event.target.value })}
          />
          <p
            id="delivery-fee-edit-hint"
            className={cn(
              "text-sm",
              fee === null ? "text-destructive" : "font-semibold tabular-nums",
            )}
          >
            {fee === null
              ? m.online.feeInvalid
              : m.online.newTotal(formatMoney(totalWithFee(edit.bill, fee), language))}
          </p>
        </div>
      )}
    </ConfirmDialog>
  );
}
