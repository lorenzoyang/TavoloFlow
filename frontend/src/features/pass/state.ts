import type { SessionNaming } from "../../lib/session-label.ts";
import type { PassItem } from "./api.ts";

// One visit's waiting dishes. cooking: its order still has dishes in the kitchen, so an online order
// is not complete yet.
export type PassTable = SessionNaming & { sessionId: string; items: PassItem[]; cooking: boolean };

// One card per visit. Dishes arrive oldest-ready first, so the table waiting longest comes first and
// each card keeps its dishes in ready order.
export function groupByTable(items: readonly PassItem[]): PassTable[] {
  const tables = new Map<string, PassTable>();
  for (const item of items) {
    const table = tables.get(item.sessionId) ?? {
      sessionId: item.sessionId,
      channel: item.channel,
      tableLabel: item.tableLabel,
      online: item.online,
      items: [],
      cooking: false,
    };
    table.items.push(item);
    table.cooking ||= item.orderStatus === "NEW";
    tables.set(item.sessionId, table);
  }
  return [...tables.values()];
}

// Dine-in dishes are served to the table one at a time; an online order leaves the counter as one bag,
// handed to the customer or the rider. Both keep the longest wait first.
export function passSections(items: readonly PassItem[]) {
  const tables = groupByTable(items);
  return {
    dineIn: tables.filter((table) => table.channel === "DINE_IN"),
    online: tables.filter((table) => table.channel !== "DINE_IN"),
  };
}

// How long a dish has waited at the pass. A display choice only: nothing is blocked or reordered.
export function passWaitLevel(minutes: number): "normal" | "late" {
  return minutes >= 5 ? "late" : "normal";
}
