import { useCallback, useState } from "react";
import { Link } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadingState } from "@/components/loading-state";
import { MasterDetail } from "@/components/master-detail";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SyncStatus } from "@/components/sync-status";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import type { CurrentAccount } from "@/features/accounts/api";
import { ServiceNotOffered } from "@/features/accounts/ServiceNotOffered";
import { ActiveBillPanel } from "@/features/billing/ActiveBillPanel";
import { sessionTitle } from "@/lib/session-label";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { FloorTable } from "./api";
import { JoinCode, TableTile } from "./FloorViews";
import { diningMessages } from "./messages";
import { StaffOrderPanel } from "./StaffOrderPanel";
import { staffOrderMessages } from "./staff-order-messages";
import { useFloor } from "./useFloor";

type FloorProps = {
  sessionId?: string;
  ordering: boolean;
  select: (id: string) => void;
  showOrder: (sessionId: string, open: boolean) => void;
};

function FloorContent({
  account,
  sessionId: selected = "",
  ordering,
  select,
  showOrder,
}: FloorProps & { account: CurrentAccount }) {
  const language = useStaffLanguage();
  const m = diningMessages[language];
  const orderCopy = staffOrderMessages[language];
  const model = useFloor(account, selected, select);
  const { floor, session, busy, pending } = model;

  // Opening a table needs a human confirmation.
  const [confirmation, setConfirmation] = useState<FloorTable | null>(null);
  const [sentSession, setSentSession] = useState<string | null>(null);
  const orderSent = useCallback(() => {
    setSentSession(selected);
    showOrder(selected, false);
  }, [selected, showOrder]);
  async function confirmOpen() {
    if (!confirmation) return;
    await model.open(confirmation);
    setConfirmation(null);
  }
  // Pausing QR ordering stops every table at once, so it asks first; resuming does not.
  const [pausing, setPausing] = useState(false);
  async function confirmPause() {
    await model.setAccepting(false);
    setPausing(false);
  }

  const tables = floor.data?.tables ?? [];
  const selectedTable = tables.find((table) => table.session?.id === selected);
  const selectedTableId = session.data?.tableId ?? selectedTable?.id;
  const title = session.data
    ? sessionTitle(session.data, language)
    : (selectedTable?.tableLabel ?? m.visit);
  const counts = [
    [m.dining, tables.filter((table) => table.session).length],
    [m.free, tables.filter((table) => !table.session && table.isEnabled).length],
    [m.waiting, tables.reduce((n, table) => n + (table.session?.newItemCount ?? 0), 0)],
  ] as const;
  const writeLocked = busy || !!pending || !!confirmation || pausing;
  const canOrder =
    selectedTable?.isEnabled === true &&
    session.data?.status === "ACTIVE" &&
    floor.data?.serviceStatus === "ACTIVE" &&
    !floor.isError &&
    !session.isError &&
    !writeLocked;
  return (
    <div>
      <PageHeader
        title={m.title}
        status={
          <SyncStatus
            receivedAt={floor.dataUpdatedAt}
            stalled={floor.isError || floor.fetchStatus === "paused"}
          />
        }
        actions={
          <RefreshButton
            label={m.refresh}
            fetching={floor.isFetching}
            disabled={busy}
            onClick={() => void model.refresh()}
          />
        }
      />
      <div className="mb-5 space-y-3 empty:hidden">
        {floor.data?.serviceStatus === "SUSPENDED" && <Notice tone="warning">{m.suspended}</Notice>}
        {model.notice && <Notice>{model.notice}</Notice>}
        {(model.error || floor.isError || session.isError || floor.fetchStatus === "paused") && (
          <Notice tone="error">{model.error || m.readError}</Notice>
        )}
        {pending && (
          <Notice
            tone="warning"
            action={
              <Button disabled={busy} onClick={() => void model.recover()}>
                {m.verify}
              </Button>
            }
          >
            {m.pending(pending.kind)}
          </Notice>
        )}
        {/* While paused the card takes the warning colours, so a busy evening's pause is not
            forgotten once the rush is over. */}
        {floor.data && (
          <div
            className={cn(
              "surface flex items-center justify-between gap-4 px-4 py-3",
              !floor.data.orderingEnabled && "border-warning/60 bg-warning-soft",
            )}
          >
            <div className="min-w-0">
              <p id="accepting-orders" className="font-semibold">
                {m.accepting}
              </p>
              <p
                className={cn(
                  "text-sm leading-5",
                  floor.data.orderingEnabled ? "text-muted-foreground" : "font-semibold",
                )}
              >
                {floor.data.orderingEnabled ? m.acceptingOn : m.acceptingOff}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {busy && pending?.kind === "accepting" && <Spinner />}
              <Switch
                aria-labelledby="accepting-orders"
                checked={floor.data.orderingEnabled}
                disabled={writeLocked || floor.isError || floor.fetchStatus === "paused"}
                onCheckedChange={(checked) =>
                  checked ? void model.setAccepting(true) : setPausing(true)
                }
              />
            </div>
          </div>
        )}
      </div>
      <MasterDetail
        open={!!selected}
        title={title}
        onClose={() => select("")}
        detail={
          selected &&
          (ordering && selectedTableId ? (
            <StaffOrderPanel
              key={`${account.restaurantId}:${account.userId}:${selected}`}
              account={account}
              tableId={selectedTableId}
              tableTitle={title}
              sessionId={selected}
              canSubmit={canOrder}
              closed={session.data?.status === "CLOSED"}
              onBack={() => showOrder(selected, false)}
              onDone={orderSent}
            />
          ) : (
            <div className="space-y-4">
              {session.data?.status === "ACTIVE" && (floor.data?.joinCodeRequired ?? true) && (
                <JoinCode
                  sessionId={session.data.sessionId}
                  code={model.code}
                  disabled={busy || !!pending}
                  viewCode={() => void model.viewCode()}
                />
              )}
              {ordering && !session.isPending && <Notice tone="warning">{orderCopy.ended}</Notice>}
              {!ordering && sentSession === selected && (
                <Notice tone="success">{orderCopy.sent}</Notice>
              )}
              {!ordering &&
                session.data?.status === "ACTIVE" &&
                session.data.channel === "DINE_IN" && (
                  <Button
                    className="w-full"
                    disabled={writeLocked}
                    onClick={() => {
                      setSentSession(null);
                      showOrder(selected, true);
                    }}
                  >
                    {orderCopy.place}
                  </Button>
                )}
              <ActiveBillPanel
                key={`${account.restaurantId}:${account.userId}:${selected}`}
                account={account}
                sessionId={selected}
              />
            </div>
          ))
        }
      >
        {floor.isPending && <LoadingState label={m.loading} />}
        {floor.data?.tables.length === 0 && (
          <EmptyState
            icon={LayoutGrid}
            title={m.noTables}
            description={m.noTablesHint}
            action={
              <Link to="/staff/tables" className={buttonVariants({ variant: "outline" })}>
                {m.tablesLink}
              </Link>
            }
          />
        )}
        {tables.length > 0 && (
          <div className="@container space-y-3">
            <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
              {counts.map(([label, count]) => (
                <div key={label} className="flex items-baseline gap-1.5">
                  <dt>{label}</dt>
                  <dd className="text-base font-bold text-foreground tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
            <div className="grid grid-cols-3 gap-3 @md:grid-cols-4 @2xl:grid-cols-5 @4xl:grid-cols-6">
              {tables.map((table) => (
                <TableTile
                  key={table.id}
                  table={table}
                  selected={!!table.session && table.session.id === selected}
                  disabled={
                    writeLocked ||
                    (!table.session && (!table.isEnabled || floor.data?.serviceStatus !== "ACTIVE"))
                  }
                  onSelect={() => {
                    model.clearFeedback();
                    setSentSession(null);
                    if (table.session) select(table.session.id);
                    else setConfirmation(table);
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </MasterDetail>
      <ConfirmDialog
        open={!!confirmation}
        title={m.openTitle(confirmation?.tableLabel ?? "")}
        description={floor.data?.joinCodeRequired === false ? m.openHintNoCode : m.openHint}
        confirmLabel={m.confirmOpen}
        busy={busy}
        confirmDisabled={!!pending}
        onConfirm={() => void confirmOpen()}
        onCancel={() => setConfirmation(null)}
      />
      <ConfirmDialog
        open={pausing}
        title={m.pauseTitle}
        description={m.pauseHint}
        confirmLabel={m.pauseConfirm}
        busy={busy}
        confirmDisabled={!!pending}
        onConfirm={() => void confirmPause()}
        onCancel={() => setPausing(false)}
      />
    </div>
  );
}

export function FloorPage(props: FloorProps) {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        account.services.dineIn ? (
          <FloorContent
            key={`${account.restaurantId}:${account.userId}`}
            account={account}
            {...props}
          />
        ) : (
          <ServiceNotOffered messages={diningMessages} />
        )
      }
    </AuthBoundary>
  );
}
