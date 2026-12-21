import { queryOptions } from "@tanstack/react-query";
import type { AccountScope } from "@/features/accounts/api";
import type { Order } from "@/features/orders/api";
import { confirmedOrder } from "@/features/orders/response";
import { request, write } from "@/lib/api";
import { namesSession, type SessionNaming } from "@/lib/session-label";
import { storeKey } from "@/lib/store-views";
import type { OrderStatus } from "./state";

export type KitchenOrder = Order &
  SessionNaming & {
    processedAt: string | null;
    queuedAt?: string;
    isStaffPlaced?: boolean;
  };
export type KitchenPage = {
  items: KitchenOrder[];
  nextCursor: string | null;
  totalCount: number;
  pendingCount: number;
  latestQueuedAt: string | null;
  latestCreatedAt?: string | null;
  receivedAt: number;
};
export const kitchenKey = (account: AccountScope) => storeKey("kitchen", account);
export async function readKitchen(
  status: OrderStatus,
  cursor: string | null,
  signal: AbortSignal,
): Promise<KitchenPage> {
  // The server's maximum page: the dish view can only merge the orders it has loaded.
  const params = new URLSearchParams({ status, limit: "100" });
  if (cursor) params.set("cursor", cursor);
  const result = await request<Omit<KitchenPage, "receivedAt">>(`/api/staff/orders?${params}`, {
    signal,
  });
  return { ...result, receivedAt: Date.now() };
}
// How many orders wait for the kitchen, for the home page. Its key is not under kitchenKey, whose entries
// the kitchen page updates as pages of orders.
export const kitchenCountQuery = (account: AccountScope) =>
  queryOptions({
    queryKey: storeKey("kitchen-count", account),
    queryFn: async ({ signal }) =>
      (
        await request<Pick<KitchenPage, "pendingCount">>("/api/staff/orders?status=NEW&limit=1", {
          signal,
        })
      ).pendingCount,
    refetchInterval: 30_000,
  });
function confirmedKitchenOrder(order: KitchenOrder, id: string) {
  confirmedOrder(order, order.sessionId);
  if (
    order.id !== id ||
    !namesSession(order) ||
    (order.status === "NEW"
      ? order.processedAt !== null
      : typeof order.processedAt !== "string" || !Number.isFinite(Date.parse(order.processedAt)))
  )
    throw new Error("Invalid kitchen order response");
  return order;
}
export const readKitchenOrder = async (id: string, signal: AbortSignal) =>
  confirmedKitchenOrder(await request<KitchenOrder>(`/api/staff/orders/${id}`, { signal }), id);

// Both transitions only accept NEW items. A lost race returns ORDER_ITEM_CHANGED.
export const markReady = async (id: string, itemId: string, signal: AbortSignal) =>
  confirmedKitchenOrder(
    await write<KitchenOrder>(`/api/staff/orders/${id}/items/${itemId}/ready`, "POST", {}, signal),
    id,
  );
export const cancelItem = async (id: string, itemId: string, signal: AbortSignal) =>
  confirmedKitchenOrder(
    await write<KitchenOrder>(`/api/staff/orders/${id}/items/${itemId}/cancel`, "POST", {}, signal),
    id,
  );
