import { useEffect, useRef } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { billingMessages } from "@/features/billing/messages";
import type { BillSummary } from "@/features/billing/state";
import { kitchenMessages } from "@/features/kitchen/messages";
import type { OrderLine } from "@/features/orders/api";
import { formatMoney } from "@/lib/format";
import { displayName, type Language } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { onlineOrdersMessages } from "./messages";
import { totalAfterCancellation } from "./workspace";
import { workspaceMessages } from "./workspace-messages";

// Keep the choices and the price preview on the same bill through both steps.
export type DishCancellation = { bill: BillSummary; items: OrderLine[]; item: OrderLine | null };

export function CancelDishDialog({
  cancel,
  setCancel,
  defaultLanguage,
  changed,
  disabled,
  busy,
  onConfirm,
}: {
  cancel: DishCancellation | null;
  setCancel: (value: DishCancellation | null) => void;
  defaultLanguage: Language;
  changed: boolean;
  disabled: boolean;
  busy: boolean;
  onConfirm: () => void;
}) {
  const language = useStaffLanguage();
  const m = workspaceMessages[language];
  const b = billingMessages[language];
  const k = kitchenMessages[language];
  const staff = staffMessages[language];
  const body = useRef<HTMLDivElement>(null);
  const item = cancel?.item;
  const back = cancel && item && cancel.items.length > 1 && !changed;
  const number = cancel?.bill.online ? "#" + cancel.bill.online.number : "";
  const money = (cents: number) => formatMoney(cents, language);
  const dish = (line: OrderLine) =>
    `${b.quantity(line.quantity)} ${line.itemCode ? line.itemCode + " " : ""}${displayName(line, defaultLanguage, language).text}`;
  const details = (line: OrderLine) =>
    [
      optionSummary(line.options, defaultLanguage, language),
      line.remark && staff.remark(line.remark),
    ]
      .filter(Boolean)
      .join(" · ");
  const amount = (line: OrderLine) => money(line.unitPriceCents * line.quantity);
  const after = cancel && item ? totalAfterCancellation(cancel.bill, item) : null;
  const paid = cancel?.bill.online?.payment?.paidCents;

  // The selected button disappears when the dialog moves to the confirmation.
  useEffect(() => {
    if (cancel) body.current?.focus({ preventScroll: true });
  }, [cancel]);

  return (
    <ConfirmDialog
      open={!!cancel}
      forceBackdrop
      title={item ? k.cancelTitle(number) : `${m.chooseDish} · ${number}`}
      contentClassName="grid-rows-[auto_minmax(0,1fr)_auto]"
      initialFocus={body}
      cancelLabel={back ? staff.back : staff.close}
      onCancel={() => setCancel(back ? { ...cancel, item: null } : null)}
      tone="destructive"
      confirmLabel={item ? k.confirmCancel : undefined}
      confirmDisabled={disabled || changed}
      busy={busy}
      onConfirm={onConfirm}
    >
      {cancel && (
        <div
          key={item?.id ?? "choices"}
          ref={body}
          tabIndex={-1}
          className="-m-1 min-h-0 min-w-0 space-y-2 overflow-y-auto overscroll-contain p-1 wrap-break-word outline-none"
        >
          {changed ? (
            <Notice tone="error">{b.changed}</Notice>
          ) : disabled && !busy ? (
            <Notice tone="warning">{onlineOrdersMessages[language].activeStale}</Notice>
          ) : null}
          {item && after !== null ? (
            <>
              <p>
                {m.cancelLine(
                  [dish(item), details(item)].filter(Boolean).join(" · "),
                  amount(item),
                )}
              </p>
              <p className="font-semibold tabular-nums">
                {b.online.billTotal} · {money(cancel.bill.totalAmountCents)} → {money(after)}
              </p>
              {after === 0 && <p className="font-semibold">{m.voidLast}</p>}
              {paid !== undefined && <p>{b.online.refundOnClose(money(paid - after))}</p>}
            </>
          ) : (
            cancel.items.map((line) => {
              const extra = details(line);
              return (
                <Button
                  key={line.id}
                  variant="outline"
                  className="w-full items-start justify-between px-3 py-3 text-left"
                  disabled={disabled || changed}
                  onClick={() => setCancel({ ...cancel, item: line })}
                >
                  <span className="min-w-0 wrap-break-word">
                    {dish(line)}
                    {extra && (
                      <span className="mt-1 block font-normal text-muted-foreground">{extra}</span>
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums">{amount(line)}</span>
                </Button>
              );
            })
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}
