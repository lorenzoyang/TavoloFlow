import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Notice } from "@/components/notice";
import { RefreshButton } from "@/components/refresh-button";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import type { CurrentAccount } from "@/features/accounts/api";
import { errorMessage } from "@/lib/api";
import { formatCents, formatMoney, shortId } from "@/lib/format";
import { sessionTitle } from "@/lib/session-label";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { BillDetails } from "./BillViews";
import { ClosureDialog } from "./ClosureDialog";
import { DeliveryFeeDialog, type FeeEdit } from "./DeliveryFeeDialog";
import { billingMessages, closeLabel, closureTexts } from "./messages";
import {
  canEditDeliveryFee,
  closureKind,
  confirmationChanged,
  noShowAllowed,
  type BillSummary,
  type CloseKind,
  type Confirmation,
} from "./state";
import { useBill } from "./useBill";
import { useClosure } from "./useClosure";
import { useDeliveryFee } from "./useDeliveryFee";

// What stays on screen once the open bill has closed: how it ended, and for the owner the way to it.
function ClosedSummary({ session, owner }: { session: BillSummary; owner: boolean }) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  return (
    <div className="space-y-3 rounded-2xl bg-secondary p-4">
      <h3 className="text-lg font-semibold">
        {(session.online ? m.online.closedTitle : m.closedTitle)(sessionTitle(session, language))}
      </h3>
      <p>
        {m.closedSummary(
          closeLabel(language, session.closeReason!, session.channel),
          formatMoney(session.totalAmountCents, language),
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {session.online ? m.online.closedHint : m.closedHint}
      </p>
      {owner && (
        <Link
          to="/staff/history"
          search={{ sessionId: session.sessionId }}
          className={buttonVariants({ variant: "outline" })}
        >
          {m.toHistory}
        </Link>
      )}
    </div>
  );
}

// An open bill with everything that ends it: checkout and the other closures, the delivery fee
// correction, and the recovery of a closure whose result was lost.
export function ActiveBillPanel({
  account,
  sessionId,
}: {
  account: CurrentAccount;
  sessionId: string;
}) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const model = useBill(account, sessionId);
  const closure = useClosure(account);
  const fees = useDeliveryFee(account);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [checked, setChecked] = useState(false);
  const [feeEdit, setFeeEdit] = useState<FeeEdit | null>(null);
  const bill = model.head?.summary;
  const kind = bill ? closureKind(bill, account.role) : null;
  const changed = !!confirmation && (!bill || confirmationChanged(confirmation, bill));
  // Known from the session before the bill loads, so the title never changes channel.
  const naming = bill ?? model.session.data;
  // Closing a table nobody ordered at is rare (the guests left before ordering) and never the next
  // step after opening, which is ordering: it stays a secondary button below the bill.
  const closeLast = kind === "EMPTY";
  function confirm(next: CloseKind) {
    closure.clearFeedback();
    fees.clearNotice();
    setChecked(false);
    setConfirmation({ kind: next, bill: { ...bill! } });
  }
  const busy = closure.busy.includes(sessionId);
  // A fee correction and a closure never run together on one bill.
  const locked = busy || fees.busy || closure.pending.some((p) => p.sessionId === sessionId);
  const feeChanged =
    !!feeEdit && (!bill || confirmationChanged({ kind: "PAID", bill: feeEdit.bill }, bill));
  useEffect(() => {
    // Leaving the active view requires a fresh human confirmation when it returns.
    // oxlint-disable-next-line react/set-state-in-effect
    setConfirmation(null);
    setChecked(false);
    setFeeEdit(null);
  }, [model.view.resumeAfter]);
  function editFee() {
    closure.clearFeedback();
    fees.clearNotice();
    setFeeEdit({ bill: { ...bill! }, text: formatCents(bill!.deliveryFeeCents ?? 0) });
  }
  async function saveFee(editing: FeeEdit, fee: number) {
    if (feeChanged || !model.fresh || locked) return;
    await fees.save(editing.bill, fee);
    // Whatever happened, the bill is reread; a new correction starts from it.
    setFeeEdit((current) => (current === editing ? null : current));
  }
  async function submit() {
    if (!confirmation || !checked || changed || !model.fresh || locked) return;
    await closure.close(confirmation);
    // An older submission may finish after a visibility change and a new confirmation.
    setConfirmation((current) => (current === confirmation ? null : current));
  }
  function dismiss() {
    setConfirmation(null);
    setChecked(false);
  }
  return (
    <section aria-label={m.checkout} className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        {naming && (
          <h3 className="font-semibold">{naming.channel === "DINE_IN" ? m.bill : m.online.bill}</h3>
        )}
        <div className="ml-auto flex items-center gap-2">
          {bill?.newItemCount ? (
            <Link to="/staff/kitchen" className={buttonVariants({ variant: "outline" })}>
              {m.toKitchen}
            </Link>
          ) : null}
          <RefreshButton
            label={m.refresh}
            fetching={model.query.isFetching}
            disabled={!model.view.active}
            onClick={() => void model.refresh()}
          />
        </div>
      </div>
      {closure.notice && <Notice tone="success">{closure.notice}</Notice>}
      {fees.notice && <Notice tone={fees.notice.tone}>{fees.notice.text}</Notice>}
      {closure.error && (
        <Notice tone="error">
          {closure.error}
          {closure.conflict && (
            <p className="mt-2">
              {m.conflict(
                formatMoney(closure.conflict.totalAmountCents, language),
                closure.conflict.newItemCount,
              )}
            </p>
          )}
        </Notice>
      )}
      {closure.storageWarning && <Notice tone="warning">{m.storageWarning}</Notice>}
      {closure.pending.map((action) => (
        <Notice
          key={action.sessionId}
          tone="warning"
          action={
            <Button
              variant="outline"
              disabled={!model.view.active || closure.busy.includes(action.sessionId)}
              onClick={() => void closure.recover(action)}
            >
              {m.verify}
            </Button>
          }
        >
          {m.pending(shortId(action.sessionId))}
        </Notice>
      ))}
      {model.session.isError && (
        <Notice tone="error">{errorMessage(model.session.error, undefined, language)}</Notice>
      )}
      {model.closed && model.session.data ? (
        <ClosedSummary session={model.session.data} owner={account.role === "OWNER"} />
      ) : (
        <>
          {model.stalled && <Notice tone="warning">{m.stalled}</Notice>}
          {bill?.newItemCount ? (
            <Notice tone="warning">{m.waiting(bill.newItemCount)}</Notice>
          ) : null}
          {kind && !closeLast && (
            <Button
              size="lg"
              className="w-full"
              disabled={!model.fresh || locked}
              onClick={() => confirm(kind)}
            >
              {bill && closureTexts(language, kind, bill).button}
            </Button>
          )}
          {bill && noShowAllowed(bill, account.role) && (
            <Button
              size="lg"
              variant="outline"
              className="w-full"
              disabled={!model.fresh || locked}
              onClick={() => confirm("NO_SHOW")}
            >
              {closureTexts(language, "NO_SHOW", bill).button}
            </Button>
          )}
          {bill &&
            !kind &&
            bill.newItemCount === 0 &&
            account.role === "STAFF" &&
            bill.totalAmountCents > 0 && (
              <p className="text-sm text-muted-foreground">{m.ownerCollects}</p>
            )}
          <BillDetails
            model={model}
            feeAction={
              bill && canEditDeliveryFee(bill, account.role)
                ? { disabled: !model.fresh || locked, onClick: editFee }
                : undefined
            }
          />
          {kind && closeLast && bill && (
            <Button
              size="lg"
              variant="outline"
              className="w-full"
              disabled={!model.fresh || locked}
              onClick={() => confirm(kind)}
            >
              {closureTexts(language, kind, bill).button}
            </Button>
          )}
          <ClosureDialog
            confirmation={confirmation}
            checked={checked}
            setChecked={setChecked}
            changed={changed}
            locked={locked}
            fresh={model.fresh}
            busy={busy}
            submit={() => void submit()}
            dismiss={dismiss}
          />
          <DeliveryFeeDialog
            edit={feeEdit}
            setEdit={setFeeEdit}
            changed={feeChanged}
            locked={locked}
            fresh={model.fresh}
            busy={fees.busy}
            save={(edit, fee) => void saveFee(edit, fee)}
          />
        </>
      )}
    </section>
  );
}
