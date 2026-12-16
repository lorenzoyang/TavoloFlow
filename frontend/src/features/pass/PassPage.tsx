import type { ReactNode } from "react";
import { Check, HandPlatter } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { SessionName } from "@/components/session-name";
import { LoadingState } from "@/components/loading-state";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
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
import { cn } from "@/lib/utils";
import { passMessages } from "./messages";
import { passWaitLevel, type PassTable } from "./state";
import { usePass } from "./usePass";
import { QueueDeviceNotices, QueueScreenActions, QueueSyncStatus } from "@/components/queue-screen";

const waitStyles = {
  normal: "bg-secondary text-secondary-foreground",
  late: "bg-warning text-warning-foreground",
};

type Model = ReturnType<typeof usePass>;

const waitedMinutes = (readyAt: string, now: number) =>
  Math.max(0, Math.floor((now - Date.parse(readyAt)) / 60_000));

function WaitBadge({ minutes }: { minutes: number }) {
  const m = passMessages[useStaffLanguage()];
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2.5 py-0.5 text-sm font-medium tabular-nums",
        waitStyles[passWaitLevel(minutes)],
      )}
    >
      {minutes === 0 ? m.justReady : m.waited(minutes)}
    </span>
  );
}

// A dish's name, options and remark, as the counter checks it before it leaves; aside sits beside
// the name.
function DishLines({ item, aside }: { item: PassTable["items"][number]; aside?: ReactNode }) {
  const language = useStaffLanguage();
  const c = staffMessages[language];
  const name = displayName(item, item.defaultLanguage, language);
  return (
    <>
      <div className="flex items-start gap-3">
        <p
          lang={name.language}
          className="min-w-0 flex-1 text-lg leading-7 font-medium wrap-break-word"
        >
          {item.itemCode && (
            <span className="mr-2 text-sm text-muted-foreground">{item.itemCode}</span>
          )}
          {name.text} ×{item.quantity}
        </p>
        {aside}
      </div>
      {item.options.length > 0 && (
        <p className="font-medium wrap-break-word">
          {optionSummary(item.options, item.defaultLanguage, language)}
        </p>
      )}
      {item.remark && (
        <p className="rounded-lg bg-secondary px-2.5 py-1.5 text-sm whitespace-pre-wrap wrap-break-word">
          {c.remark(item.remark)}
        </p>
      )}
    </>
  );
}

// A dine-in visit: dishes go to the table one at a time, each with its own "served".
function TableCard({ table, model }: { table: PassTable; model: Model }) {
  const language = useStaffLanguage();
  const m = passMessages[language];
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-2xl border bg-card p-4 shadow-xs">
      <header className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-3xl font-bold">
          <SessionName session={table} />
        </h3>
        <span className="shrink-0 text-sm text-muted-foreground">
          {m.toServe(table.items.length)}
        </span>
      </header>
      <ul className="divide-y border-t">
        {table.items.map((item) => {
          const name = displayName(item, item.defaultLanguage, language);
          return (
            <li key={item.id} className="space-y-2 py-3">
              <DishLines
                item={item}
                aside={<WaitBadge minutes={waitedMinutes(item.readyAt, model.view.now)} />}
              />
              <Button
                className="w-full"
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
    </article>
  );
}

// An online order leaves the counter as one bag: its dishes are listed for checking, and one tap hands
// them all over, worded by channel. The tap waits until none of the order's dishes is in the kitchen.
function OnlineCard({ table, model }: { table: PassTable; model: Model }) {
  const language = useStaffLanguage();
  const m = passMessages[language];
  const action = m.handOver[table.channel === "DELIVERY" ? "DELIVERY" : "PICKUP"];
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs">
      <header className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-3xl font-bold">
          <SessionName session={table} />
        </h3>
        {/* Dishes arrive in ready order, so the first has waited longest. */}
        <WaitBadge minutes={waitedMinutes(table.items[0].readyAt, model.view.now)} />
      </header>
      <ul className="divide-y border-y">
        {table.items.map((item) => (
          <li key={item.id} className="space-y-2 py-2.5">
            <DishLines item={item} />
          </li>
        ))}
      </ul>
      {table.cooking && <Notice tone="warning">{m.stillCooking}</Notice>}
      <Button
        size="lg"
        className="w-full"
        disabled={!model.fresh || table.cooking || model.busy.includes(table.sessionId)}
        aria-label={m.handOverLabel(sessionTitle(table, language), action)}
        onClick={() => void model.handOver(table)}
      >
        <Check />
        {action}
      </Button>
    </article>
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
  const description = both ? m.description.both : m.description.dineIn;
  const sections = [
    ["dineIn", model.sections.dineIn],
    ["online", model.sections.online],
  ] as const;
  return (
    <div>
      <PageHeader
        title={m.title}
        description={description}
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
      <div className="mb-5 space-y-3">
        <QueueSyncStatus
          total={m.totalToServe(model.head?.totalCount ?? "—")}
          receivedAt={model.head?.receivedAt}
          stalled={model.stalled}
          active={model.view.active}
          pending={model.query.isPending}
          messages={m}
        />
        {model.notice && <Notice>{model.notice}</Notice>}
        {(model.error || model.query.isError) && (
          <Notice tone="error">{model.error || m.readError}</Notice>
        )}
        <QueueDeviceNotices audio={model} wakeLock={wakeLock} />
      </div>
      <div className="space-y-6">
        {model.query.isPending && <LoadingState label={m.loading} />}
        {!model.query.isPending && !model.query.isError && model.items.length === 0 && (
          <EmptyState icon={HandPlatter} title={m.empty} />
        )}
        {sections.map(
          ([kind, tables]) =>
            tables.length > 0 && (
              <section key={kind} aria-labelledby={`pass-${kind}`} className="space-y-3">
                <h2 id={`pass-${kind}`} className={both ? "text-lg font-semibold" : "sr-only"}>
                  {m.sections[kind]}
                </h2>
                <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
                  {tables.map((table) =>
                    kind === "dineIn" ? (
                      <TableCard key={table.sessionId} table={table} model={model} />
                    ) : (
                      <OnlineCard key={table.sessionId} table={table} model={model} />
                    ),
                  )}
                </div>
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
