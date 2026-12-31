import type { Language } from "@/lib/language";
import { formatMoney, formatWeekdayClosingTime } from "../../lib/format.ts";
import { staffMessages } from "../../lib/staff-messages.ts";
import { staffTime } from "../../lib/staff-time.ts";
import { billingMessages } from "../billing/messages.ts";
import type { OnlineActiveOrder, OnlinePendingRequest, OnlineSettings } from "./api.ts";
import { onlineMessages, onlineOrdersMessages } from "./messages.ts";
import { requestAmount } from "./state.ts";

const zh = {
  updated: (time: string) => `已更新 ${time}`,
  tabs: { all: "全部", progress: "进行中", history: "历史" },
  accept: "接单",
  voidLast: "最后一道菜取消后，订单会立即作废。",
  empty: "暂无订单",
  orderActions: "订单操作",
  chooseDish: "请选择要取消的菜品",
  review: "有取消或退款，请核对",
  cancelLine: (name: string, amount: string) =>
    `取消 ${name}（${amount}）？此操作无法撤销，优惠和配送费将重新计算。请告知顾客。`,
  gone: "该订单已处理或不再可用，请查看最新列表。",
  feePending: "另计配送费",
  statusUnknown: "暂时无法确认接单状态",
  scheduledOnly: "营业时间外 · 仅可预约自取",
  resume: (time: string) => `已暂停 · ${time} 恢复`,
  opens: (time: string) => `营业时间外 · ${time} 开始接单`,
};

export const workspaceMessages: Record<Language, typeof zh> = {
  zh,
  it: {
    updated: staffMessages.it.synced,
    tabs: { all: "Tutti", progress: "In corso", history: "Storico" },
    accept: "Accetta",
    voidLast: "Annullando l’ultimo piatto si annulla subito l’ordine.",
    empty: "Nessun ordine",
    orderActions: "Azioni ordine",
    chooseDish: "Scegli il piatto da annullare",
    review: "Verifica annullamenti o rimborsi",
    cancelLine: (name, amount) =>
      `Annullare ${name} (${amount})? L’operazione è definitiva. Sconto e consegna verranno ricalcolati. Avvisa il cliente.`,
    gone: "Ordine già gestito o non più disponibile. Controlla l’elenco aggiornato.",
    feePending: "Consegna da aggiungere",
    statusUnknown: "Stato degli ordini online non disponibile",
    scheduledOnly: "Fuori orario · Solo ritiri su prenotazione",
    resume: (time) => `In pausa · Ripresa ${time}`,
    opens: (time) => `Fuori orario · Riapertura ${time}`,
  },
  en: {
    updated: staffMessages.en.synced,
    tabs: { all: "All", progress: "In progress", history: "History" },
    accept: "Accept",
    voidLast: "Cancelling the last dish immediately voids this order.",
    empty: "No orders",
    orderActions: "Order actions",
    chooseDish: "Choose the dish to cancel",
    review: "Check cancellations or refunds",
    cancelLine: (name, amount) =>
      `Cancel ${name} (${amount})? This can’t be undone. The discount and delivery fee will be recalculated. Tell the customer.`,
    gone: "Order already handled or no longer available. Check the latest list.",
    feePending: "Delivery fee to add",
    statusUnknown: "Online ordering status unavailable",
    scheduledOnly: "After hours · Scheduled pickup only",
    resume: (time) => `Paused · Resumes ${time}`,
    opens: (time) => `Closed · Opens ${time}`,
  },
};

// Keep the list and the pinned title in agreement, even when the amount charged
// differs from the bill after a cancellation.
export function paymentLabel(order: OnlinePendingRequest | OnlineActiveOrder, language: Language) {
  const m = onlineOrdersMessages[language];
  const b = billingMessages[language].online;
  const money = (cents: number) => formatMoney(cents, language);
  if ("id" in order) {
    if (order.heldCents !== null) return m.cardHold + " · " + money(order.heldCents);
    const amount = money(requestAmount(order));
    return order.fulfillment === "DELIVERY" && order.deliveryFeeCents === null
      ? m.subtotal(amount)
      : m.toCollect(amount);
  }
  const total = money(order.totalAmountCents);
  if (order.paidCents === null)
    return order.totalAmountCents === 0 ? staffMessages[language].unpaidZero : m.toCollect(total);
  const paid = b.paidOnline(money(order.paidCents));
  return order.paidCents === order.totalAmountCents
    ? paid
    : paid + " · " + b.billTotal + " " + total;
}

export function orderingRestriction(
  settings: Pick<
    OnlineSettings,
    "status" | "publicPhone" | "hours" | "pausedUntil" | "nextOpensAt"
  >,
  language: Language,
  now: number,
) {
  const m = onlineMessages[language];
  const w = workspaceMessages[language];
  switch (settings.status) {
    case "OPEN":
      return null;
    case "BUSY":
      return m.busy;
    case "SUSPENDED":
      return m.suspended;
    case "SCHEDULED_ONLY":
      return w.scheduledOnly;
    case "PAUSED":
      return settings.pausedUntil
        ? w.resume(formatWeekdayClosingTime(settings.pausedUntil, language))
        : m.paused;
    case "CLOSED_HOURS":
    case "NOT_OFFERED": {
      const missing = [
        !settings.publicPhone && m.missingPhone,
        !settings.hours.length && m.missingHours,
      ].filter((reason) => typeof reason === "string");
      if (missing.length) return m.notTaking(missing);
      if (settings.status === "NOT_OFFERED") return m.notOffered;
      return settings.nextOpensAt
        ? w.opens(staffTime(settings.nextOpensAt, language, now))
        : m.closedHours;
    }
  }
}
