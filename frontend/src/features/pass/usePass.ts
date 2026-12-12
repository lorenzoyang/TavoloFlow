import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { CurrentAccount } from "@/features/accounts/api";
import { isSameAccount } from "@/features/accounts/queries";
import { passChime } from "@/lib/alert-sound";
import { ApiError, errorMessage, withTimeout } from "@/lib/api";
import { displayName } from "@/lib/language";
import {
  syncIsFresh,
  syncIsStalled,
  watermarkAdvanced,
  type WatermarkBaseline,
} from "@/lib/live-view";
import { sessionTitle } from "@/lib/session-label";
import { useAlertSound } from "@/lib/useAlertSound";
import { onLifecycleChange, useLiveView } from "@/lib/useLiveView";
import { useOperations } from "@/lib/useOperations";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { uniqueBy } from "@/lib/utils";
import { markServed, passKey, readPass, type PassItem, type PassPage } from "./api";
import { passMessages } from "./messages";
import { passSections, type PassTable } from "./state";

// Codes meaning another device or a closure got there first: the list, not this tap, is the truth.
const settled = new Set([
  "ORDER_ITEM_CHANGED",
  "ORDER_ITEM_NOT_FOUND",
  "SESSION_CLOSED",
  "SESSION_NOT_FOUND",
]);

// The pass screen: polls the dishes that are ready but not yet served, chimes when a new one is ready
// and marks a dish served, or a whole online order handed over. Serving is harmless to repeat, so it
// persists no pending marker.
export function usePass(account: CurrentAccount) {
  const client = useQueryClient();
  const language = useStaffLanguage();
  const m = passMessages[language];
  const { restaurantId, userId, role } = account;
  const key = useMemo(() => passKey({ restaurantId, userId }), [restaurantId, userId]);
  const sameAccount = useCallback(
    () => isSameAccount(client, { restaurantId, userId, role }),
    [client, restaurantId, userId, role],
  );

  const view = useLiveView();
  const [openedAt] = useState(Date.now);
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => readPass(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: view.active,
    refetchInterval: view.active ? 10_000 : false,
    refetchIntervalInBackground: false,
  });
  const head = query.data?.pages[0];
  const fresh = syncIsFresh(
    head?.receivedAt ?? 0,
    view.now,
    view.resumeAfter,
    view.active,
    query.isError,
  );
  const stalled = syncIsStalled(
    fresh,
    view.now,
    Math.max(view.resumeAfter, openedAt),
    view.active,
    query.isError,
  );

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string[]>([]);
  const { play, ...sound } = useAlertSound("tavoloflow:pass-sound", passChime);
  const baseline = useRef<WatermarkBaseline>(null);
  const ops = useOperations();

  const refresh = useCallback(() => client.invalidateQueries({ queryKey: key }), [client, key]);

  // Takes served dishes out of the cached list, after stopping older reads that could still hold them.
  async function removeServed(ids: readonly string[]) {
    await client.cancelQueries({ queryKey: key });
    client.setQueryData<InfiniteData<PassPage>>(key, (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              items: page.items.filter((i) => !ids.includes(i.id)),
            })),
          }
        : data,
    );
  }

  useEffect(() => {
    // Late write responses are discarded on lifecycle changes; the refreshed list shows what happened.
    const stop = onLifecycleChange(() => {
      ops.cancelAll();
      setBusy([]);
    });
    return () => {
      stop();
      void client.cancelQueries({ queryKey: key });
    };
  }, [ops, client, key]);

  useEffect(() => {
    let alive = true;
    baseline.current = null;
    void client.cancelQueries({ queryKey: key }).then(() => {
      if (alive && view.active) void refresh();
    });
    return () => {
      alive = false;
    };
  }, [view.active, view.resumeAfter, client, key, refresh]);

  useEffect(() => {
    if (!head || !view.active || head.receivedAt < view.resumeAfter) return;
    // Removing a served dish from the cache, or loading another page, is not a new poll.
    if (baseline.current && head.receivedAt <= baseline.current.at) return;
    const result = watermarkAdvanced(baseline.current, head.latestReadyAt, head.receivedAt);
    baseline.current = result.baseline;
    if (result.advanced) {
      // Server arrivals are an external event, announced even when audio is disabled.
      setNotice(m.arrived(head.totalCount));
      play();
    }
  }, [head, view.active, view.resumeAfter, play, m]);

  // No pending marker is persisted: the write only applies to a READY dish not yet served, so a repeat
  // is harmless, and the list itself answers whether a lost request went through.
  async function serve(item: PassItem) {
    if (!fresh || !sameAccount()) return;
    const op = ops.start(item.id);
    if (!op) return;
    const current = () => op.isCurrent() && sameAccount();
    const table = sessionTitle(item, language);
    const label = `${table} · ${displayName(item, item.defaultLanguage, language).text} ×${item.quantity}`;
    setBusy((ids) => [...ids, item.id]);
    try {
      await markServed(item, withTimeout(op.signal));
      if (!current()) return;
      await removeServed([item.id]);
      if (!current()) return;
      setError("");
      setNotice(m.done(label));
      void refresh();
    } catch (e) {
      if (!current()) return;
      if (e instanceof ApiError && settled.has(e.code)) {
        setError("");
        setNotice(m.settled(label));
      } else {
        setNotice("");
        setError(errorMessage(e, m.unknown(label), language));
      }
      void refresh();
    } finally {
      if (op.finish()) setBusy((ids) => ids.filter((id) => id !== item.id));
    }
  }

  // An online order leaves as one bag: each of its waiting dishes is marked served in turn, through the
  // same conditional write as a single dish, and only once none of its dishes is still in the kitchen.
  // A dish another device or a closure already settled is skipped; any other failure stops the round,
  // and the refreshed list shows what is left, to tap again.
  async function handOver(table: PassTable) {
    if (!fresh || table.cooking || table.channel === "DINE_IN" || !sameAccount()) return;
    const op = ops.start(table.sessionId);
    if (!op) return;
    const current = () => op.isCurrent() && sameAccount();
    const label = sessionTitle(table, language);
    const served: string[] = [];
    setBusy((ids) => [...ids, table.sessionId]);
    try {
      for (const item of table.items) {
        try {
          await markServed(item, withTimeout(op.signal));
          served.push(item.id);
        } catch (e) {
          if (!(e instanceof ApiError && settled.has(e.code))) throw e;
        }
        if (!current()) return;
      }
      await removeServed(table.items.map((item) => item.id));
      if (!current()) return;
      setError("");
      setNotice(served.length > 0 ? m.handedOver(label, table.channel) : m.handoverSettled(label));
      void refresh();
    } catch (e) {
      if (!current()) return;
      setNotice("");
      setError(errorMessage(e, m.handoverUnknown(label), language));
      void refresh();
    } finally {
      if (op.finish()) setBusy((ids) => ids.filter((id) => id !== table.sessionId));
    }
  }

  const items = uniqueBy(
    (query.data?.pages ?? []).flatMap((page) => page.items),
    (item) => item.id,
  );
  return {
    query,
    head,
    items,
    sections: passSections(items),
    fresh,
    stalled,
    view,
    notice,
    error,
    busy,
    serve,
    handOver,
    refresh,
    ...sound,
  };
}
