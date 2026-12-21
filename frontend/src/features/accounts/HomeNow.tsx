import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { HomeSection } from "@/components/home-section";
import { floorQuery } from "@/features/dining/api";
import { kitchenCountQuery } from "@/features/kitchen/api";
import { onlinePendingQuery } from "@/features/online/api";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import type { CurrentAccount } from "./api";
import { accountMessages } from "./messages";
import type { StaffRoute } from "./state";

// A number that could not be read shows as a dash, never as zero.
function count<T>({ data, isError, fetchStatus }: UseQueryResult<T>, read: (data: T) => number) {
  return data === undefined || isError || fetchStatus === "paused" ? null : read(data);
}

// What is going on right now, as far as the restaurant's services reach. Each number leads to the page
// that handles it.
export function HomeNow({ account }: { account: CurrentAccount }) {
  const m = accountMessages[useStaffLanguage()].now;
  const { dineIn, online } = account.services;
  const floor = useQuery({ ...floorQuery(account), enabled: dineIn });
  const kitchen = useQuery(kitchenCountQuery(account));
  // The pending banner above every page already polls this list.
  const pending = useQuery({ ...onlinePendingQuery(account), enabled: online });
  const waiting = count(pending, (page) => page.items.length);
  const tiles: { to: StaffRoute; label: string; value: number | null; urgent?: boolean }[] = [
    ...(dineIn
      ? [
          {
            to: "/staff/floor" as const,
            label: m.tables,
            value: count(floor, ({ tables }) => tables.filter((table) => table.session).length),
          },
        ]
      : []),
    { to: "/staff/kitchen", label: m.kitchen, value: count(kitchen, (total) => total) },
    ...(online
      ? [{ to: "/staff/online" as const, label: m.online, value: waiting, urgent: !!waiting }]
      : []),
  ];
  return (
    <HomeSection title={m.title}>
      <div className="grid auto-cols-fr grid-flow-col gap-3">
        {tiles.map(({ to, label, value, urgent }) => (
          <Link
            key={to}
            to={to}
            className={cn(
              "surface flex min-h-26 min-w-0 flex-col justify-between gap-3 p-3 transition-colors outline-none hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-ring/50 sm:p-4",
              urgent && "border-transparent bg-warning text-warning-foreground",
            )}
          >
            <span className="text-sm leading-tight font-medium wrap-break-word">{label}</span>
            <span className="text-3xl leading-none font-bold tabular-nums">{value ?? "–"}</span>
          </Link>
        ))}
      </div>
    </HomeSection>
  );
}
