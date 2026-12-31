import { useEffect, useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { OpenedAt, OrderTime } from "@/components/order-time";
import { RefreshButton } from "@/components/refresh-button";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { accountMessages } from "@/features/accounts/messages";
import type { CurrentAccount } from "@/features/accounts/api";
import { BillOrder } from "@/features/billing/BillViews";
import { ClosureDialog } from "@/features/billing/ClosureDialog";
import { DeliveryFeeDialog, type FeeEdit } from "@/features/billing/DeliveryFeeDialog";
import { OrderPayment } from "@/features/billing/OrderSummary";
import { billingMessages, closureTexts } from "@/features/billing/messages";
import {
  billAmounts,
  canEditDeliveryFee,
  confirmationChanged,
  type Confirmation,
  type BillSummary,
} from "@/features/billing/state";
import { useBill } from "@/features/billing/useBill";
import { useDeliveryFee } from "@/features/billing/useDeliveryFee";
import { kitchenMessages } from "@/features/kitchen/messages";
import { errorMessage } from "@/lib/api";
import { formatCents, formatMoney, RESTAURANT_TIME_ZONE } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { CancelDishDialog, type DishCancellation } from "./CancelDishDialog";
import { ContactActions, DeliveryAddress } from "./DeliveryAddress";
import { onlineOrdersMessages } from "./messages";
import { pickupMessages } from "./pickup-messages";
import { canCancelPickup } from "./state";
import type { OnlineActiveOrder } from "./api";
import type { useOnlineOrders } from "./useOnlineOrders";
import type { OrderActions } from "./useOrderActions";
import { workspaceMessages } from "./workspace-messages";

export function ClosedOrderNotice({ id }: { id: string }) {
  const language = useStaffLanguage();
  return (
    <Notice tone="warning">
      {workspaceMessages[language].gone}
      <Link
        className={buttonVariants({ variant: "outline", className: "mt-2 w-full" })}
        to="/staff/online"
        search={{ tab: "history", sessionId: id }}
      >
        {accountMessages[language].nav.history.label}
      </Link>
    </Notice>
  );
}

export function OnlineDetail({
  account,
  active,
  actions,
  model,
  onCancel,
}: {
  account: CurrentAccount;
  active: OnlineActiveOrder;
  actions: OrderActions;
  model: ReturnType<typeof useOnlineOrders>;
  onCancel: (order: OnlineActiveOrder) => void;
}) {
  const language = useStaffLanguage();
  const m = workspaceMessages[language];
  const b = billingMessages[language];
  const k = kitchenMessages[language];
  const o = onlineOrdersMessages[language];
  const id = active.sessionId;
  const detail = useBill(account, id);
  const fees = useDeliveryFee(account);
  const actionsId = useId();
  const actionArea = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState<FeeEdit | null>(null);
  const [cancel, setCancel] = useState<DishCancellation | null>(null);
  const [noShowBill, setNoShowBill] = useState<Confirmation | null>(null);
  const [checked, setChecked] = useState(false);
  const bill = detail.head?.summary;
  const order = detail.orders[0];
  const online = bill?.online;

  // Reveal only the clipped part on expansion. Polling must not move the reader's view.
  useEffect(() => {
    const area = actionArea.current;
    if (!expanded || !area) return;
    const pane = area.closest('[data-slot="detail-scroll"]');
    if (!pane) return;
    const overflow = area.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom;
    if (overflow <= 0) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    pane.scrollBy({ top: Math.ceil(overflow), behavior: reduced ? "instant" : "smooth" });
  }, [expanded]);

  const refresh = (
    <RefreshButton
      label={b.refresh}
      fetching={detail.query.isFetching}
      disabled={!model.view.active}
      onClick={() => {
        void detail.refresh();
        model.refresh();
      }}
    />
  );
  if (detail.closed) return <ClosedOrderNotice id={id} />;
  if (!bill || !online || !order) {
    const error = detail.query.error ?? detail.session.error;
    return error || detail.stalled ? (
      <Notice tone="error" action={refresh}>
        {error ? errorMessage(error, undefined, language) : b.stalled}
      </Notice>
    ) : (
      <LoadingState label={o.loading} />
    );
  }
  const totals = billAmounts(bill);
  const canCancel = canCancelPickup(active, model.now, true);
  const consistent =
    bill.totalAmountCents === active.totalAmountCents &&
    bill.newItemCount === active.newItemCount &&
    detail.session.data?.billVersion === bill.billVersion;
  const fresh = model.activeFresh && detail.fresh && consistent;
  const stale =
    detail.stalled || (!consistent && !detail.query.isFetching && !detail.session.isFetching);
  const locked = actions.locked(id) || fees.busy;
  const disabled = locked || !fresh;
  const canEdit = canEditDeliveryFee(bill, account.role) && !!totals.feeCounted;
  const cancelable = order.items.filter((item) => item.status === "NEW");
  const noShow = bill.totalAmountCents > 0 && account.role === "OWNER";
  const hasActions = canCancel || noShow || canEdit || cancelable.length > 0;
  const changed = (snapshot: BillSummary) =>
    confirmationChanged({ bill: snapshot, kind: "PAID" }, bill);
  const selected = cancel?.item;
  const cancelChanged =
    !!cancel &&
    (changed(cancel.bill) || (!!selected && !cancelable.some((i) => i.id === selected.id)));
  const money = (cents: number) => formatMoney(cents, language);
  const paid = online.payment?.paidCents ?? null;
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <OrderTime ticket={online} channel={bill.channel} now={model.now} />
          <OpenedAt at={bill.openedAt} now={model.now} appointment={online.requestedPickupAt} />
        </div>
        {refresh}
      </div>
      <div>
        <p className="font-semibold wrap-break-word">{online.customerName}</p>
        {online.customerPhone && (
          <p className="text-sm tabular-nums">{formatPhone(online.customerPhone)}</p>
        )}
      </div>
      {online.deliveryAddress && (
        <DeliveryAddress address={online.deliveryAddress} notes={online.deliveryNotes} />
      )}
      <ContactActions phone={online.customerPhone} address={online.deliveryAddress} />
      <BillOrder
        order={order}
        history={false}
        onlineDetail
        timeZone={RESTAURANT_TIME_ZONE}
        scheduled={false}
        now={model.now}
      />
      <div className="space-y-1 border-t pt-3 text-right text-sm tabular-nums">
        <p>{o.subtotal(money(totals.items))}</p>
        {totals.coupon && (
          <p className="wrap-break-word">
            {o.coupon(totals.coupon.code, totals.coupon.percentOff, money(totals.discount))}
          </p>
        )}
        {totals.fee !== null && (
          <p>
            {totals.feeCounted
              ? b.online.deliveryFee + " · " + money(totals.fee)
              : b.online.feeNotCounted}
          </p>
        )}
        <OrderPayment paid={paid} total={bill.totalAmountCents} detail />
      </div>
      {fees.notice && <Notice tone={fees.notice.tone}>{fees.notice.text}</Notice>}
      {stale && <Notice tone="warning">{b.stalled}</Notice>}
      {hasActions && (
        <div ref={actionArea} className="mb-4 border-y py-1">
          <Button
            variant="ghost"
            className="w-full justify-between px-2 text-base aria-expanded:bg-transparent aria-expanded:text-foreground"
            ref={trigger}
            aria-expanded={expanded}
            aria-controls={actionsId}
            onClick={() => setExpanded(!expanded)}
          >
            {m.orderActions}
            <ChevronDown aria-hidden className={expanded ? "rotate-180" : ""} />
          </Button>
          <div
            id={actionsId}
            role="group"
            aria-label={m.orderActions}
            hidden={!expanded}
            className="grid grid-cols-1 gap-2 pt-1 pb-2"
          >
            {cancelable.length > 0 && (
              <Button
                variant="outline"
                aria-haspopup="dialog"
                disabled={disabled}
                onClick={() => {
                  actions.clear();
                  fees.clearNotice();
                  setCancel({
                    bill,
                    items: cancelable,
                    item: cancelable.length === 1 ? cancelable[0] : null,
                  });
                }}
              >
                {k.cancelItem}
              </Button>
            )}
            {canCancel && (
              <Button
                variant="outline"
                className="text-destructive"
                disabled={disabled}
                onClick={() => {
                  actions.clear();
                  onCancel(active);
                }}
              >
                {pickupMessages[language].cancel}
              </Button>
            )}
            {canEdit && (
              <Button
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  actions.clear();
                  fees.clearNotice();
                  setEdit({ bill, text: formatCents(totals.fee!) });
                }}
              >
                {b.online.editFee}
              </Button>
            )}
            {noShow && (
              <Button
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  actions.clear();
                  setChecked(false);
                  setNoShowBill({ kind: "NO_SHOW", bill, fromOrders: true });
                }}
              >
                {closureTexts(language, "NO_SHOW", bill).button}
              </Button>
            )}
          </div>
        </div>
      )}
      <ClosureDialog
        confirmation={noShowBill}
        forceBackdrop
        checked={checked}
        setChecked={setChecked}
        changed={!!noShowBill && changed(noShowBill.bill)}
        locked={locked}
        fresh={fresh}
        stalled={stale}
        busy={actions.closure.busy.includes(id)}
        dismiss={() => setNoShowBill(null)}
        submit={() => {
          if (!noShowBill || disabled || !checked || changed(noShowBill.bill)) return;
          void actions.closure.close(noShowBill).then(() => setNoShowBill(null));
        }}
      />
      <DeliveryFeeDialog
        edit={edit}
        forceBackdrop
        setEdit={setEdit}
        changed={!!edit && changed(edit.bill)}
        locked={locked}
        fresh={fresh}
        busy={fees.busy}
        save={async (snapshot, amount) => {
          if (disabled || changed(snapshot.bill)) return;
          await fees.save(snapshot.bill, amount);
          setEdit(null);
        }}
      />
      <CancelDishDialog
        cancel={cancel}
        setCancel={setCancel}
        defaultLanguage={order.defaultLanguage}
        changed={cancelChanged}
        disabled={disabled}
        busy={actions.lines.busy.includes(order.id)}
        onConfirm={async () => {
          if (!selected || disabled || cancelChanged) return;
          const result = await actions.lines.perform(order, selected, "cancel");
          setCancel(null);
          if (result) {
            setExpanded(false);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }
        }}
      />
    </div>
  );
}
