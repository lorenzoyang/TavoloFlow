import { formatKm, formatMoney } from "@/lib/format";
import type { Language } from "@/lib/language";
import { cn } from "@/lib/utils";

// The structure both the customer's bands and the owner's saved bands share; amounts are cents.
export type DeliveryBandRow = {
  maxMeters: number;
  feeCents: number;
  minOrderCents: number | null;
  freeDeliveryMinCents: number | null;
};

export type DeliveryBandsTableLabels = {
  distance: string;
  fee: string;
  minOrder: string;
  freeFrom: string;
  free: string;
  none: string;
  within: (distance: string) => string;
};

// The delivery price list, one row per band, nearest first: the customer's checkout and the owner's
// folded delivery card. The minimum column shows only when some band has a minimum, and the
// free-delivery column only when some paid band has a threshold, so a plain list stays two columns.
// A free band has no threshold to show. Callers pass their own copy, in the page's language.
export function DeliveryBandsTable({
  tiers,
  language,
  labels,
  className,
}: {
  tiers: readonly DeliveryBandRow[];
  language: Language;
  labels: DeliveryBandsTableLabels;
  className?: string;
}) {
  const showMinimum = tiers.some((tier) => tier.minOrderCents != null);
  const showFreeFrom = tiers.some((tier) => tier.feeCents > 0 && tier.freeDeliveryMinCents != null);
  const freeFrom = (tier: DeliveryBandRow) =>
    tier.feeCents > 0 ? tier.freeDeliveryMinCents : null;
  const amount = (cents: number | null) =>
    cents == null ? (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{labels.none}</span>
      </>
    ) : (
      formatMoney(cents, language)
    );
  const cell = "py-1.5 pl-3 text-right whitespace-nowrap tabular-nums first:pl-0 first:text-left";
  return (
    <table className={cn("w-full text-sm", className)}>
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th scope="col" className={cn(cell, "font-medium")}>
            {labels.distance}
          </th>
          <th scope="col" className={cn(cell, "font-medium")}>
            {labels.fee}
          </th>
          {showMinimum && (
            <th scope="col" className={cn(cell, "font-medium")}>
              {labels.minOrder}
            </th>
          )}
          {showFreeFrom && (
            <th scope="col" className={cn(cell, "font-medium")}>
              {labels.freeFrom}
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {tiers.map((tier) => (
          <tr key={tier.maxMeters} className="border-b last:border-b-0">
            <th scope="row" className={cn(cell, "font-normal")}>
              {labels.within(formatKm(tier.maxMeters, language))}
            </th>
            <td className={cell}>
              {tier.feeCents === 0 ? labels.free : formatMoney(tier.feeCents, language)}
            </td>
            {showMinimum && <td className={cell}>{amount(tier.minOrderCents)}</td>}
            {showFreeFrom && <td className={cell}>{amount(freeFrom(tier))}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
