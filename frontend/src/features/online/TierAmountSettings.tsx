import { useRef, useState } from "react";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { reveal } from "@/features/menu/form-values";
import { formatCents, formatKm, formatMoney, parsePrice } from "@/lib/format";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { onlineMessages } from "./messages";
import {
  applyTierAmount,
  deliveryTierRanges,
  restoresBaseDeliveryFee,
  tierAmountIds,
  tierAmountLimit,
  type DeliveryTier,
  type TierAmount,
  type TierDraft,
} from "./state";

// The group being edited: its amount, a new group, or none.
export type TierAmountEdit = number | "new" | null;

// One band amount (the minimum order or the free-delivery threshold), set the same way: one group per
// amount listing its bands, with an editor that picks an amount and ticks the bands it applies to. Only
// one group editor is open on the card at a time (locked while the other amount's is open).
export function TierAmountSettings({
  kind,
  tiers,
  savedTiers,
  editing,
  locked,
  busy,
  onEdit,
  onApply,
}: {
  kind: TierAmount;
  tiers: TierDraft[];
  savedTiers?: DeliveryTier[];
  editing: TierAmountEdit;
  locked: boolean;
  busy: boolean;
  onEdit: (edit: TierAmountEdit) => void;
  onApply: (tiers: TierDraft[]) => void;
}) {
  const language = useStaffLanguage();
  const messages = onlineMessages[language];
  const m = kind === "minOrderCents" ? messages.minOrder : messages.freeDelivery;
  const ids = tierAmountIds(kind);
  const ranges = deliveryTierRanges(tiers);
  const groups = new Map<number, string[]>();
  for (const band of ranges ?? []) {
    const amount = tiers[band.index][kind];
    if (amount === null) continue;
    const distances = groups.get(amount) ?? [];
    groups.set(amount, [...distances, formatKm(band.maxMeters, language)]);
  }
  const unavailable = busy || locked || editing !== null;
  return (
    <section className="space-y-2 border-t pt-4" aria-labelledby={ids.title}>
      <h3 id={ids.title} tabIndex={-1} className="scroll-mt-28 text-sm font-medium outline-none">
        {m.title}
      </h3>
      {kind === "minOrderCents" && (
        <p className="text-sm leading-6 text-muted-foreground">{messages.minOrder.note}</p>
      )}
      {groups.size > 0 && (
        <ul className="divide-y border-y">
          {[...groups].map(([amount, bands]) => (
            <li key={amount} className="flex items-center justify-between gap-2 py-1">
              <div className="min-w-0 space-y-1 py-1">
                <p className="text-sm font-medium wrap-break-word">
                  {m.summary(formatMoney(amount, language))}
                </p>
                <p className="text-sm wrap-break-word text-muted-foreground">
                  {bands.join(m.bandSeparator)}
                  {m.bandSuffix}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={unavailable}
                aria-label={m.edit(formatMoney(amount, language))}
                onClick={() => onEdit(amount)}
              >
                {m.editAction}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {kind === "freeDeliveryMinCents" &&
        ranges &&
        savedTiers &&
        restoresBaseDeliveryFee(tiers, savedTiers) && (
          <Notice>{messages.freeDelivery.removalPending}</Notice>
        )}
      {editing !== null && ranges ? (
        <AmountEditor
          kind={kind}
          tiers={tiers}
          ranges={ranges}
          original={editing === "new" ? null : editing}
          busy={busy}
          cancel={() => onEdit(null)}
          apply={onApply}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={busy || locked || !ranges?.length}
          onClick={() => onEdit("new")}
        >
          {m.add}
        </Button>
      )}
    </section>
  );
}

function AmountEditor({
  kind,
  tiers,
  ranges,
  original,
  busy,
  cancel,
  apply,
}: {
  kind: TierAmount;
  tiers: TierDraft[];
  ranges: NonNullable<ReturnType<typeof deliveryTierRanges>>;
  original: number | null;
  busy: boolean;
  cancel: () => void;
  apply: (tiers: TierDraft[]) => void;
}) {
  const language = useStaffLanguage();
  const messages = onlineMessages[language];
  const m = kind === "minOrderCents" ? messages.minOrder : messages.freeDelivery;
  const ids = tierAmountIds(kind);
  const [amount, setAmount] = useState(original === null ? "" : formatCents(original));
  const [selected, setSelected] = useState<number[]>(() =>
    original === null
      ? []
      : ranges.flatMap(({ index }) => (tiers[index][kind] === original ? [index] : [])),
  );
  // A free-delivery threshold must be above the minimum order of each band it applies to, and a
  // minimum below each threshold: limit is the amount the editor's own amount ran into.
  const [problem, setProblem] = useState<
    { kind: "amount" } | { kind: "bands" } | { kind: "limit"; cents: number } | null
  >(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const allRef = useRef<HTMLButtonElement>(null);
  const removing = selected.length === 0 && original !== null;

  function removeGroup() {
    apply(applyTierAmount(tiers, kind, original, [], null));
  }

  function submit() {
    if (removing) {
      removeGroup();
      return;
    }
    const cents = parsePrice(amount);
    if (cents === null) {
      setProblem({ kind: "amount" });
      reveal(amountRef.current);
      return;
    }
    if (selected.length === 0) {
      setProblem({ kind: "bands" });
      reveal(allRef.current);
      return;
    }
    const limit = tierAmountLimit(tiers, kind, selected, cents);
    if (limit !== null) {
      setProblem({ kind: "limit", cents: limit });
      reveal(amountRef.current);
      return;
    }
    apply(applyTierAmount(tiers, kind, original, selected, cents));
  }

  return (
    <div className="space-y-3 rounded-xl border p-3">
      <div className="space-y-2">
        <Label htmlFor={ids.amount}>{m.minimum}</Label>
        <Input
          id={ids.amount}
          ref={amountRef}
          className="max-w-40"
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          disabled={busy}
          aria-invalid={problem?.kind === "amount" || problem?.kind === "limit"}
          aria-describedby={ids.hint}
          onChange={(event) => {
            setAmount(event.target.value);
            setProblem(null);
          }}
        />
        <p id={ids.hint} className="text-sm text-muted-foreground">
          {m.hint}
        </p>
      </div>
      <fieldset disabled={busy}>
        <legend className="text-sm font-medium">{m.bands}</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <Checkbox
            ref={allRef}
            checked={selected.length === ranges.length}
            indeterminate={selected.length > 0 && selected.length < ranges.length}
            onCheckedChange={(checked) => {
              setSelected(checked ? ranges.map(({ index }) => index) : []);
              setProblem(null);
            }}
          />
          {m.all}
        </label>
        <ul className="divide-y border-y">
          {ranges.map(({ index, minMeters, maxMeters }) => {
            const current = tiers[index][kind];
            const checked = selected.includes(index);
            const max = formatKm(maxMeters, language);
            return (
              <li key={index}>
                <label className="flex min-h-11 items-center gap-3 py-2 text-sm">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(next) => {
                      setSelected((previous) =>
                        next ? [...previous, index] : previous.filter((item) => item !== index),
                      );
                      setProblem(null);
                    }}
                  />
                  <span className="min-w-0">
                    {minMeters === 0 ? m.within(max) : m.range(formatKm(minMeters, language), max)}
                    {current !== null && current !== original && (
                      <span className="block text-muted-foreground">
                        {(checked ? m.replace : m.current)(formatMoney(current, language))}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      {problem && (
        <Notice tone="error">
          {problem.kind === "amount"
            ? m.amountProblem
            : problem.kind === "bands"
              ? m.bandsProblem
              : m.limit(formatMoney(problem.cents, language))}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={submit}>
          {m.done}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          {staffMessages[language].cancel}
        </Button>
        {original !== null && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={removeGroup}
          >
            {m.remove}
          </Button>
        )}
      </div>
    </div>
  );
}
