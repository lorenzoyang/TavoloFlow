import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History, SlidersHorizontal } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { FilterChips } from "@/components/filter-chips";
import { LoadingState } from "@/components/loading-state";
import { MasterDetail } from "@/components/master-detail";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { AuthBoundary } from "@/features/accounts/AuthBoundary";
import type { CurrentAccount } from "@/features/accounts/api";
import {
  calendarDate,
  formatCalendarDate,
  formatDateMinute,
  formatMoney,
  formatTime,
} from "@/lib/format";
import { errorMessage } from "@/lib/api";
import { sessionTitle } from "@/lib/session-label";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn, uniqueBy } from "@/lib/utils";
import { historyKey, readHistory } from "./api";
import { billingMessages, closeLabel } from "./messages";
import {
  closeBadges,
  HISTORY_RANGES,
  historyDates,
  historyRange,
  historySearch,
  refundState,
  type HistoryRange,
  type HistorySearch,
} from "./state";
import { HistoricalBill } from "./BillViews";
import { OwnerOnlyNotice } from "./BillingPage";

const label = "space-y-2 text-sm font-medium";
// A native date input needs about 160px for the date and its calendar button, more than half a
// phone-width card, so on phones each date takes its own row, like a field left without a partner.
const dateLabel = `${label} col-span-2 sm:col-span-1`;

type Props = { search: HistorySearch; navigate: (search: HistorySearch) => void };
function HistoryContent({ account, search, navigate }: Props & { account: CurrentAccount }) {
  const language = useStaffLanguage();
  const m = billingMessages[language];
  const c = staffMessages[language];
  const filters = useMemo(
    () => ({
      fromDate: search.fromDate,
      toDate: search.toDate,
      tableLabel: search.tableLabel,
      closeReason: search.closeReason,
    }),
    [search.fromDate, search.toDate, search.tableLabel, search.closeReason],
  );
  const query = useInfiniteQuery({
    queryKey: [...historyKey(account), filters],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => readHistory(filters, pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const head = query.data?.pages[0];
  const rows = uniqueBy(
    (query.data?.pages ?? []).flatMap((p) => p.items),
    (s) => s.sessionId,
  );
  const oneDay = head !== undefined && head.fromDate === head.toDate;
  // The restaurant's day at the last read; a range tapped later starts from the day it is tapped.
  const [openedAt] = useState(Date.now);
  const [picked, setPicked] = useState<HistoryRange | null>(null);
  const range = historyRange(
    filters,
    calendarDate(Math.max(query.dataUpdatedAt, openedAt), head?.timeZone),
    picked,
  );
  const [filtering, setFiltering] = useState(false);
  // Dates outside the quick ranges count as a filter too: no chip shows them.
  const filterCount = [range === null, search.tableLabel, search.closeReason].filter(
    Boolean,
  ).length;
  const clear = () => {
    setFiltering(false);
    navigate(range === null ? {} : { fromDate: search.fromDate, toDate: search.toDate });
  };
  const selected = rows.find((row) => row.sessionId === search.sessionId);
  return (
    <div>
      <PageHeader
        title={m.historyTitle}
        back={{ to: "/staff", label: c.home }}
        actions={
          <RefreshButton
            label={m.refreshHistory}
            fetching={query.isFetching}
            onClick={() => void query.refetch()}
          />
        }
      />
      <div className="mb-4 flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <FilterChips
            label={m.rangeLabel}
            value={range ?? ""}
            onChange={(value) => {
              const next = value as HistoryRange;
              setPicked(next);
              navigate({
                tableLabel: search.tableLabel,
                closeReason: search.closeReason,
                ...historyDates(next, calendarDate(Date.now(), head?.timeZone)),
              });
            }}
            items={HISTORY_RANGES.map((value) => ({ value, label: m.ranges[value] }))}
          />
        </div>
        <Button
          variant="outline"
          aria-expanded={filtering}
          aria-controls={filtering ? "history-filters" : undefined}
          onClick={() => setFiltering(!filtering)}
        >
          <SlidersHorizontal className="max-sm:hidden" />
          {m.filters}
          {filterCount > 0 && (
            <Badge variant="soft" className="h-5 px-1.5">
              {filterCount}
            </Badge>
          )}
        </Button>
      </div>
      {filtering && (
        <form
          key={JSON.stringify(filters) + (head?.fromDate ?? "") + (head?.toDate ?? "")}
          id="history-filters"
          className="surface mb-4 grid grid-cols-2 gap-3 p-4 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.currentTarget));
            setFiltering(false);
            navigate(historySearch(data));
          }}
        >
          <label className={dateLabel}>
            <span className="block">{m.fromDate}</span>
            <Input
              name="fromDate"
              type="date"
              required
              defaultValue={search.fromDate ?? head?.fromDate ?? ""}
            />
          </label>
          <label className={dateLabel}>
            <span className="block">{m.toDate}</span>
            <Input
              name="toDate"
              type="date"
              required
              defaultValue={search.toDate ?? head?.toDate ?? ""}
            />
          </label>
          {/* Only dine-in bills have a table; without the table filter the reason takes its row. */}
          {account.services.dineIn && (
            <label className={label}>
              <span className="block">{m.tableLabel}</span>
              <Input name="tableLabel" maxLength={50} defaultValue={search.tableLabel ?? ""} />
            </label>
          )}
          <label className={account.services.dineIn ? label : dateLabel}>
            <span className="block">{m.closeReason}</span>
            <NativeSelect
              id="history-close-reason"
              name="closeReason"
              defaultValue={search.closeReason ?? ""}
              className="w-full"
            >
              <NativeSelectOption value="">{m.all}</NativeSelectOption>
              {Object.entries(m.close).map(([value, text]) => (
                <NativeSelectOption key={value} value={value}>
                  {text}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <div className="col-span-2 flex flex-wrap gap-2 lg:col-span-4">
            <Button type="submit">{m.search}</Button>
            <Button type="button" variant="outline" onClick={clear}>
              {m.clearFilters}
            </Button>
          </div>
        </form>
      )}
      {query.isError && (
        <Notice tone="error" className="mb-5">
          {errorMessage(query.error, m.historyError, language)}
        </Notice>
      )}
      <MasterDetail
        open={!!search.sessionId}
        title={selected ? m.historyDetailOf(sessionTitle(selected, language)) : m.historyDetail}
        onClose={() => navigate(filters)}
        detail={
          search.sessionId && (
            <HistoricalBill
              key={`${account.userId}:${search.sessionId}`}
              account={account}
              sessionId={search.sessionId}
              timeZone={head?.timeZone}
            />
          )
        }
      >
        {query.isPending && <LoadingState label={m.loadingHistory} />}
        {head && (
          <p className="mb-3 text-sm wrap-break-word text-muted-foreground">
            {[
              oneDay
                ? formatCalendarDate(head.fromDate, language)
                : m.dateRange(
                    formatCalendarDate(head.fromDate, language),
                    formatCalendarDate(head.toDate, language),
                  ),
              search.tableLabel,
              search.closeReason && m.close[search.closeReason],
              m.billCount(head.totalCount),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {head && rows.length === 0 && (
          <EmptyState
            icon={History}
            title={m.noHistory}
            action={
              filterCount > 0 && (
                <Button variant="outline" onClick={clear}>
                  {m.clearFilters}
                </Button>
              )
            }
          />
        )}
        <div className="space-y-3">
          {rows.map((row) => (
            <button
              key={row.sessionId}
              type="button"
              aria-pressed={row.sessionId === search.sessionId}
              onClick={() =>
                navigate({
                  ...filters,
                  fromDate: head!.fromDate,
                  toDate: head!.toDate,
                  sessionId: row.sessionId,
                })
              }
              className={cn(
                "surface flex w-full items-center gap-3 p-4 text-left transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50",
                row.sessionId === search.sessionId && "ring-2 ring-primary",
              )}
            >
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 text-lg font-semibold wrap-break-word">
                    {sessionTitle(row, language)}
                  </span>
                  <Badge variant={closeBadges[row.closeReason!]}>
                    {closeLabel(language, row.closeReason!, row.channel)}
                  </Badge>
                  {row.online?.payment && <Badge variant="outline">{m.online.paidBadge}</Badge>}
                  {refundState(row) === "refunding" && (
                    <Badge variant="warning">{m.online.refundingBadge}</Badge>
                  )}
                </span>
                <span className="block text-sm text-muted-foreground">
                  {m.closedAt(
                    (oneDay ? formatTime : formatDateMinute)(
                      row.closedAt!,
                      language,
                      head?.timeZone,
                    ),
                  )}
                </span>
              </span>
              <span className="shrink-0 text-lg font-bold tabular-nums">
                {formatMoney(row.totalAmountCents, language)}
              </span>
            </button>
          ))}
        </div>
        {query.hasNextPage && (
          <Button
            variant="outline"
            className="mt-3 w-full"
            disabled={query.isFetching}
            onClick={() => void query.fetchNextPage()}
          >
            {m.loadMoreHistory}
          </Button>
        )}
      </MasterDetail>
    </div>
  );
}
export function HistoryPage(props: Props) {
  return (
    <AuthBoundary mode="account">
      {(account) =>
        account.role === "OWNER" ? (
          <HistoryContent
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
