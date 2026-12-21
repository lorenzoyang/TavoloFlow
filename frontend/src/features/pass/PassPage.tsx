import type { ReactNode } from "react";
import { Check, HandPlatter } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { SessionName } from "@/components/session-name";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { LineRemark, QueueCard, QueueGrid, WaitTime } from "@/components/queue-card";
import {
  QueueDeviceNotices,
  QueueScreenActions,
  QueueStaleNotice,
} from "@/components/queue-screen";
import { SyncStatus } from "@/components/sync-status";
import { Button } from "@/components/ui/button";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import type { CurrentAccount } from "@/features/accounts/api";
import { staffNavItems } from "@/features/accounts/navigation";
import { ServiceNotOffered } from "@/features/accounts/ServiceNotOffered";
import { displayName } from "@/lib/language";
import { optionSummary } from "@/lib/options";
import { sessionTitle } from "@/lib/session-label";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { useWakeLock } from "@/lib/useWakeLock";
import { passMessages } from "./messages";
import { passWaitLevel, type PassTable } from "./state";
import { usePass } from "./usePass";

type Model = ReturnType<typeof usePass>;

const waitedMinutes = (readyAt: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(readyAt)) / 60_000));

function DishWait({ item, model }: { item: PassTable["items"][number]; model: Model }) {
  const m = passMessages[useStaffLanguage()];
  const minutes = waitedMinutes(item.readyAt, model.view.now);
  return (
    <WaitTime level={passWaitLevel(minutes)}>
      {minutes === 0 ? m.justReady : m.waited(minutes)}
    </WaitTime>
  );
}

// Dishes arrive in ready order, so the first has waited longest and colours the card's header.
const cardLevel = (table: PassTable, model: Model) =>
  passWaitLevel(waitedMinutes(table.items[0].readyAt, model.view.now));

// A dish's name, options and remark, as the counter checks it before it leaves; aside sits beside
// the name.
function DishLines({ item, aside }: { item: PassTable["items"][number]; aside?: ReactNode }) {
  const language = useStaffLanguage();
  const name = displayName(item, item.defaultLanguage, language);
  return (
    <>
      <div className="flex items-start gap-3">
        <p
          lang={name.language}
          className="min-w-0 flex-1 text-lg leading-snug font-bold wrap-break-word"
        >
          {item.itemCode && (
            <span className="mr-2 text-sm font-semibold text-muted-foreground">
              {item.itemCode}
            </span>
          )}
          {name.text} ×{item.quantity}
        </p>
        {aside}
      </div>
      {item.options.length > 0 && (
        <p className="text-base leading-snug font-medium wrap-break-word">
          {optionSummary(item.options, item.defaultLanguage, language)}
        </p>
      )}
      {item.remark && <LineRemark>{item.remark}</LineRemark>}
    </>
  );
}

// A dine-in visit: dishes go to the table one at a time, each with its own "served".
function TableCard({ table, model }: { table: PassTable; model: Model }) {
  const language = useStaffLanguage();
  const m = passMessages[language];
  return (
    <QueueCard
      level={cardLevel(table, model)}
      header={
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="min-w-0 text-3xl leading-tight font-bold">
            <SessionName session={table} />
          </h3>
          <span className="shrink-0 text-sm font-medium text-muted-foreground">
            {m.toServe(table.items.length)}
          </span>
        </div>
      }
    >
      <ul className="divide-y">
        {table.items.map((item) => {
          const name = displayName(item, item.defaultLanguage, language);
          return (
            <li key={item.id} className="space-y-2 px-4 py-3">
              <DishLines item={item} aside={<DishWait item={item} model={model} />} />
              <Button
                variant="success"
                className="w-full font-semibold"
                disabled={!model.fresh || model.busy.includes(item.id)}
                aria-label={m.servedLabel(sessionTitle(table, language), name.text)}
                onClick={() => void model.serve(item)}
              >
                <Check />
                {m.served}
              </Button>
            </li>
          );
        })}
      </ul>
    </QueueCard>
  );
}

// An online order leaves the counter as one bag: its dishes are listed for checking, and one tap hands
// them all over, worded by channel. The tap waits until none of the order's dishes is in the kitchen.
function OnlineCard({ table, model }: { table: PassTable; model: Model }) {
  const language = useStaffLanguage();
  const m = passMessages[language];
  const action = m.handOver[table.channel === "DELIVERY" ? "DELIVERY" : "PICKUP"];
  return (
    <QueueCard
      level={cardLevel(table, model)}
      header={
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-3xl leading-tight font-bold">
            <SessionName session={table} />
          </h3>
          <DishWait item={table.items[0]} model={model} />
        </div>
      }
    >
      <ul className="divide-y border-b">
        {table.items.map((item) => (
          <li key={item.id} className="space-y-2 px-4 py-3">
            <DishLines item={item} />
          </li>
        ))}
      </ul>
      <div className="space-y-3 p-4">
        {table.cooking && <Notice tone="warning">{m.stillCooking}</Notice>}
        <Button
          variant="success"
          size="lg"
          className="w-full font-semibold"
          disabled={!model.fresh || table.cooking || model.busy.includes(table.sessionId)}
          aria-label={m.handOverLabel(sessionTitle(table, language), action)}
          onClick={() => void model.handOver(table)}
        >
          <Check />
          {action}
        </Button>
      </div>
    </QueueCard>
  );
}

function PassContent({ account }: { account: CurrentAccount }) {
  const language = useStaffLanguage();
  const m = passMessages[language];
  const c = staffMessages[language];
  const model = usePass(account);
  const wakeLock = useWakeLock();
  // Only pages outside the tabs link back: Pass is a STAFF tab but an OWNER Home entry.
  const isTab = staffNavItems(account, language).some((item) => item.to === "/staff/pass");
  // Pass exists only with QR dine-in, so section titles matter once online ordering adds its orders.
  const both = account.services.online;
  const sections = [
    ["dineIn", model.sections.dineIn],
    ["online", model.sections.online],
  ] as const;
  return (
    <div>
      <PageHeader
        title={m.title}
        status={<SyncStatus receivedAt={model.head?.receivedAt} stalled={model.stalled} />}
        back={isTab ? undefined : { to: "/staff", label: c.home }}
        actions={
          <QueueScreenActions
            audio={model}
            wakeLock={wakeLock}
            active={model.view.active}
            fetching={model.query.isFetching}
            refresh={model.refresh}
            refreshLabel={m.refresh}
          />
        }
      />
      <div className="mb-5 space-y-3 empty:hidden">
        {model.stalled && (
          <QueueStaleNotice
            receivedAt={model.head?.receivedAt}
            active={model.view.active}
            pending={model.query.isPending}
            messages={m}
          />
        )}
        {model.notice && <Notice>{model.notice}</Notice>}
        {(model.error || model.query.isError) && (
          <Notice tone="error">{model.error || m.readError}</Notice>
        )}
        <QueueDeviceNotices audio={model} wakeLock={wakeLock} />
      </div>
      <div className="space-y-6">
        {model.query.isPending && <LoadingState label={m.loading} />}
        {!model.query.isPending && !model.query.isError && model.items.length === 0 && (
          <EmptyState
            icon={HandPlatter}
            title={m.empty}
            description={both ? m.description.both : m.description.dineIn}
          />
        )}
        {!!model.head?.totalCount && (
          <p className="text-sm text-muted-foreground">{m.totalToServe(model.head.totalCount)}</p>
        )}
        {sections.map(
          ([kind, tables]) =>
            tables.length > 0 && (
              <section key={kind} aria-labelledby={`pass-${kind}`} className="space-y-3">
                <h2 id={`pass-${kind}`} className={both ? "text-lg font-semibold" : "sr-only"}>
                  {m.sections[kind]}
                </h2>
                <QueueGrid>
                  {tables.map((table) =>
                    kind === "dineIn" ? (
                      <TableCard key={table.sessionId} table={table} model={model} />
                    ) : (
                      <OnlineCard key={table.sessionId} table={table} model={model} />
                    ),
                  )}
                </QueueGrid>
              </section>
            ),
        )}
        {model.query.hasNextPage && (
          <Button
            variant="outline"
            className="w-full"
            disabled={!model.view.active || model.query.isFetching}
            onClick={() => void model.query.fetchNextPage()}
          >
            {m.loadMore}
          </Button>
        )}
      </div>
    </div>
  );
}

export function PassPage() {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        // Without QR dine-in an online order is handed over at its checkout, so there is no pass.
        account.services.dineIn ? (
          <PassContent key={`${account.restaurantId}:${account.userId}`} account={account} />
        ) : (
          <ServiceNotOffered messages={passMessages} backToHome />
        )
      }
    </AuthBoundary>
  );
}
