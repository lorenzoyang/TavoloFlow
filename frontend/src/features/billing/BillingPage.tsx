import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Receipt } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { MasterDetail } from "@/components/master-detail";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SyncStatus } from "@/components/sync-status";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import type { CurrentAccount } from "@/features/accounts/api";
import { SessionName } from "@/components/session-name";
import { formatMoney, formatTime } from "@/lib/format";
import { syncIsFresh, syncIsStalled } from "@/lib/live-view";
import { sessionTitle } from "@/lib/session-label";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { activeSessionsQuery } from "./api";
import { ActiveBillPanel } from "./BillViews";
import { billingMessages } from "./messages";
import { refundOnClose, type BillSummary } from "./state";
import { useLiveView } from "@/lib/useLiveView";

export function OwnerOnlyNotice() {
  const m = billingMessages[useStaffLanguage()];
  return (
    <Notice
      tone="warning"
      action={
        <Link to="/staff/floor" className={buttonVariants({ variant: "outline" })}>
          {m.toFloor}
        </Link>
      }
    >
      {m.ownerOnly}
    </Notice>
  );
}
// What closing a bill paid online gives back, while dishes are cancelled.
function RefundSummary({ bill }: { bill: BillSummary }) {
  const language = useStaffLanguage();
  const refund = refundOnClose(bill);
  if (!refund) return null;
  return (
    <span className="block text-sm text-muted-foreground tabular-nums">
      {billingMessages[language].online.refundOnClose(formatMoney(refund, language))}
    </span>
  );
}

type Props = { sessionId?: string; select: (id: string) => void };
function BillingContent({ account, sessionId, select }: Props & { account: CurrentAccount }) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const view = useLiveView();
  const sessions = useQuery({
    ...activeSessionsQuery(account),
    enabled: view.active,
    refetchInterval: view.active ? 30_000 : false,
  });
  const [openedAt] = useState(Date.now);
  const { dataUpdatedAt: receivedAt, isError: failed } = sessions;
  // The list is read every 30 seconds, so it is late only some time after that.
  const stalled = syncIsStalled(
    syncIsFresh(receivedAt, view.now, view.resumeAfter, view.active, failed, 45_000),
    view.now,
    Math.max(view.resumeAfter, openedAt),
    view.active,
    failed,
  );
  const active = sessions.data?.items ?? [];
  const selected = active.find((bill) => bill.sessionId === sessionId);
  return (
    <div>
      <PageHeader
        title={m.title}
        status={<SyncStatus receivedAt={receivedAt} stalled={stalled} />}
        actions={
          <RefreshButton
            label={m.refreshTables}
            fetching={sessions.isFetching}
            disabled={!view.active}
            onClick={() => void sessions.refetch()}
          />
        }
      />
      {stalled && (
        <Notice tone="error" className="mb-5">
          {m.tablesError}
        </Notice>
      )}
      <MasterDetail
        open={!!sessionId}
        title={selected ? sessionTitle(selected, language) : m.bill}
        onClose={() => select("")}
        detail={
          sessionId && (
            <ActiveBillPanel
              key={`${account.restaurantId}:${account.userId}:${sessionId}`}
              account={account}
              sessionId={sessionId}
            />
          )
        }
      >
        {sessions.isPending && <LoadingState label={m.loadingTables} />}
        {sessions.data && active.length === 0 && (
          <EmptyState
            icon={Receipt}
            title={m.noVisits}
            description={m.noVisitsHint(account.services.dineIn, account.services.online)}
          />
        )}
        <div className="@container">
          <div className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-3">
            {active.map((bill) => (
              <button
                key={bill.sessionId}
                type="button"
                aria-pressed={sessionId === bill.sessionId}
                onClick={() => select(bill.sessionId)}
                className={cn(
                  "surface flex min-w-0 flex-col gap-2 p-4 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50",
                  sessionId === bill.sessionId && "ring-2 ring-primary",
                )}
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0 space-y-1">
                    <SessionName session={bill} className="text-xl leading-tight font-bold" />
                    <span className="block text-sm text-muted-foreground">
                      {bill.online
                        ? m.online.summary(formatTime(bill.openedAt, language))
                        : m.tableSummary(bill.orderCount, formatTime(bill.openedAt, language))}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="text-2xl leading-tight font-bold tabular-nums">
                      {formatMoney(bill.totalAmountCents, language)}
                    </span>
                    {/* Paid online, nothing is left to collect: say so with the amount, always. */}
                    {bill.online?.payment && <Badge variant="success">{m.online.paidBadge}</Badge>}
                    {bill.newItemCount > 0 && (
                      <Badge variant="warning">{m.pendingBadge(bill.newItemCount)}</Badge>
                    )}
                  </span>
                </span>
                <RefundSummary bill={bill} />
              </button>
            ))}
          </div>
        </div>
      </MasterDetail>
    </div>
  );
}
export function BillingPage(props: Props) {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        account.role === "OWNER" ? (
          <BillingContent
            key={`${account.restaurantId}:${account.userId}`}
            account={account}
            {...props}
          />
        ) : (
          <OwnerOnlyNotice />
        )
      }
    </AuthBoundary>
  );
}
