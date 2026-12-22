import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ExternalLink, Plus, X } from "lucide-react";
import { DeliveryBandsTable } from "@/components/delivery-bands-table";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { reveal } from "@/features/menu/form-values";
import { LANGUAGES } from "@/lib/language";
import { staffMessages } from "@/lib/staff-messages";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { cn } from "@/lib/utils";
import { saveDelivery } from "./api";
import { onlineMessages } from "./messages";
import { TierAmountSettings, type TierAmountEdit } from "./TierAmountSettings";
import {
  deliveryAutoQuotes,
  deliveryDraft,
  deliveryInput,
  emptyTierDraft,
  MAX_DELIVERY_NOTE_LENGTH,
  MAX_DELIVERY_TIERS,
  originMapsUrl,
  paymentDeliveryWarning,
  sameDelivery,
  tierAmountIds,
  type DeliveryDraft,
  type TierAmount,
  type TierDraft,
} from "./state";
import type { SettingsCardProps } from "./settings-card";
import { useCardEditor } from "./useCardEditor";
import { SettingsTitle } from "./SettingsTitle";

// OWNER: the switch, the fee bands with their minimum orders and free-delivery thresholds, and the note
// per language, saved together like the week of hours. The restaurant's location, which the platform
// sets, shows read-only. Folded, the card shows its bands as a table; the form opens from the edit
// button and folds again after a save or Cancel. The two band amounts are set in groups, minimums
// first, because each band's threshold must be above its minimum. In
// the form the switch turns the whole card on, so it comes first, and the badge beside the title shows
// the saved state: a switch changed but not saved never reads as delivery being on. Turning it on
// still needs the location and a band when saving.
export function DeliverySettingsCard({
  settings,
  busy,
  send,
  feedback,
  edited,
}: SettingsCardProps) {
  const language = useStaffLanguage();
  const m = onlineMessages[language];
  const { editing, headingRef, editRef, open, close } = useCardEditor(edited);
  // The local edit survives background refreshes until it is saved or discarded.
  const [draft, setDraft] = useState<DeliveryDraft | null>(null);
  // The open group editor, one at a time: which amount, which group, and the draft it started from.
  const [amountEdit, setAmountEdit] = useState<{
    kind: TierAmount;
    selection: NonNullable<TierAmountEdit>;
    snapshot: DeliveryDraft;
  } | null>(null);
  const [validation, setValidation] = useState<{ message: string; field: string } | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const value = draft ?? amountEdit?.snapshot ?? deliveryDraft(settings);
  const hasOrigin = settings.deliveryOriginLat !== null;
  const parsed = deliveryInput(value, hasOrigin);
  const unchanged = draft === null || (parsed.ok && sameDelivery(parsed.input, settings));
  // Unsaved changes keep the save button and its result in view at the bottom of the screen.
  const keepActionsInView = !unchanged;
  // Fields are marked only after a failed save, beside its message.
  const problem = validation && !parsed.ok ? parsed.problem : null;
  // With online payment only, an unpriced delivery cannot be ordered: warn while the draft offers it.
  const paymentWarning = paymentDeliveryWarning(settings.paymentMode, {
    enabled: value.enabled,
    autoQuote: deliveryAutoQuotes({ ...settings, deliveryTiers: value.tiers }),
  });
  useLayoutEffect(() => {
    if (!validation) return;
    const actions = actionsRef.current;
    const field = document.getElementById(validation.field);
    if (!actions || !field) return;
    // Center the field in the space above the footer, including the newly rendered error.
    field.style.setProperty(
      "scroll-margin-bottom",
      `calc(var(--staff-bottom-bar-height) + ${actions.offsetHeight}px)`,
    );
    reveal(field);
    return () => {
      field.style.removeProperty("scroll-margin-bottom");
    };
  }, [validation]);
  const edit = (next: DeliveryDraft) => {
    edited();
    setValidation(null);
    setDraft(next);
  };
  const editTier = (index: number, patch: Partial<TierDraft>) =>
    edit({
      ...value,
      tiers: value.tiers.map((tier, i) => (i === index ? { ...tier, ...patch } : tier)),
    });
  const tierProblem = (index: number, part: "km" | "fee") =>
    problem?.field === "tier" &&
    problem.index === index &&
    (problem.part === part || (part === "km" && problem.part === "repeated"));
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || amountEdit !== null) return;
    if (!parsed.ok) {
      const { problem } = parsed;
      const [message, field] =
        problem.field === "location"
          ? [m.locationRequired, "delivery-location"]
          : problem.field === "tier"
            ? problem.part === "fee"
              ? [m.tierFeeInvalid(problem.index + 1), `delivery-tier-fee-${problem.index}`]
              : [
                  (problem.part === "km" ? m.tierKmInvalid : m.tierRepeated)(problem.index + 1),
                  `delivery-tier-km-${problem.index}`,
                ]
            : problem.field === "tierAmounts"
              ? [
                  m.tierAmountsInvalid(problem.index + 1),
                  tierAmountIds("freeDeliveryMinCents").title,
                ]
              : problem.field === "note"
                ? [
                    m.deliveryTooLong(m.noteLanguages[problem.language]),
                    `delivery-note-${problem.language}`,
                  ]
                : [m.setupIncomplete, "delivery-add-tier"];
      setValidation({ message, field });
      return;
    }
    setValidation(null);
    send(
      (signal) => saveDelivery(parsed.input, signal),
      () => {
        setDraft(null);
        close();
      },
    );
  }
  function cancel() {
    setDraft(null);
    setValidation(null);
    setAmountEdit(null);
    close();
  }
  const title = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <SettingsTitle ref={headingRef}>{m.deliveryTitle}</SettingsTitle>
      <Badge
        variant={settings.deliveryEnabled ? "success" : "outline"}
        className="whitespace-nowrap"
      >
        {settings.deliveryEnabled ? m.deliveryStatusOn : m.deliveryStatusOff}
      </Badge>
    </div>
  );
  if (!editing)
    return (
      <Card>
        <CardContent className="space-y-4">
          {title}
          {paymentDeliveryWarning(settings.paymentMode, {
            enabled: settings.deliveryEnabled,
            autoQuote: deliveryAutoQuotes(settings),
          }) && <Notice tone="warning">{m.paymentDeliveryWarning}</Notice>}
          <DeliverySummary settings={settings} />
          <DeliveryLocation settings={settings} />
          {feedback}
          <Button ref={editRef} variant="outline" onClick={open}>
            {settings.deliveryTiers.length ? m.editDelivery : m.setUpDelivery}
          </Button>
        </CardContent>
      </Card>
    );
  return (
    // Clip the card corners without making the card the sticky footer's scroll container.
    <Card className="overflow-clip">
      <CardContent>
        <form className="space-y-5" onSubmit={save} noValidate>
          <div className="space-y-1">
            {title}
            <p className="text-sm leading-6 text-muted-foreground">
              {settings.deliveryAutoQuote ? m.deliveryHintAuto : m.deliveryHint}
            </p>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p id="delivery-enabled" className="font-medium">
                {m.deliveryEnabled}
              </p>
              <p className="text-sm leading-5 text-muted-foreground">
                {value.enabled === settings.deliveryEnabled
                  ? value.enabled
                    ? m.deliveryOn
                    : m.deliveryOff
                  : value.enabled
                    ? m.deliveryPendingOn
                    : m.deliveryPendingOff}
              </p>
            </div>
            <Switch
              aria-labelledby="delivery-enabled"
              checked={value.enabled}
              disabled={busy}
              onCheckedChange={(enabled) => edit({ ...value, enabled })}
            />
          </div>
          {paymentWarning && <Notice tone="warning">{m.paymentDeliveryWarning}</Notice>}
          <DeliveryLocation
            settings={settings}
            id="delivery-location"
            invalid={problem?.field === "location"}
          />
          <fieldset
            className="space-y-2"
            aria-describedby="delivery-tiers-hint"
            disabled={amountEdit !== null}
          >
            <legend className="text-sm font-medium">{m.tiersTitle}</legend>
            <p id="delivery-tiers-hint" className="text-sm leading-6 text-muted-foreground">
              {m.tiersHint}
            </p>
            {value.tiers.map((tier, index) => (
              <div key={index} className="flex items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label
                    htmlFor={`delivery-tier-km-${index}`}
                    className={cn("text-xs", index > 0 && "sr-only")}
                  >
                    {index === 0 ? m.tierKm : m.tierKmLabel(index + 1)}
                  </Label>
                  <Input
                    id={`delivery-tier-km-${index}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={tier.km}
                    disabled={busy}
                    aria-invalid={tierProblem(index, "km")}
                    onChange={(event) => editTier(index, { km: event.target.value })}
                  />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label
                    htmlFor={`delivery-tier-fee-${index}`}
                    className={cn("text-xs", index > 0 && "sr-only")}
                  >
                    {index === 0 ? m.tierFee : m.tierFeeLabel(index + 1)}
                  </Label>
                  <Input
                    id={`delivery-tier-fee-${index}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={tier.fee}
                    disabled={busy}
                    aria-invalid={tierProblem(index, "fee")}
                    onChange={(event) => editTier(index, { fee: event.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={m.removeTier(index + 1)}
                  onClick={() =>
                    edit({ ...value, tiers: value.tiers.filter((_, i) => i !== index) })
                  }
                >
                  <X />
                </Button>
              </div>
            ))}
            <Button
              id="delivery-add-tier"
              type="button"
              variant="ghost"
              disabled={busy || value.tiers.length >= MAX_DELIVERY_TIERS}
              onClick={() => edit({ ...value, tiers: [...value.tiers, emptyTierDraft] })}
            >
              <Plus />
              {m.addTier}
            </Button>
          </fieldset>
          {(["minOrderCents", "freeDeliveryMinCents"] as const).map((kind) => (
            <TierAmountSettings
              key={kind}
              kind={kind}
              tiers={value.tiers}
              savedTiers={draft ? settings.deliveryTiers : undefined}
              editing={amountEdit?.kind === kind ? amountEdit.selection : null}
              locked={amountEdit !== null && amountEdit.kind !== kind}
              busy={busy}
              onEdit={(selection) =>
                setAmountEdit(selection === null ? null : { kind, selection, snapshot: value })
              }
              onApply={(tiers) => {
                if (tiers.some((tier, index) => tier[kind] !== value.tiers[index][kind]))
                  edit({ ...value, tiers });
                setAmountEdit(null);
              }}
            />
          ))}
          {LANGUAGES.map((language) => (
            <div key={language} className="space-y-2">
              <Label htmlFor={`delivery-note-${language}`}>
                {m.deliveryNote(m.noteLanguages[language])}
              </Label>
              <Textarea
                id={`delivery-note-${language}`}
                lang={language}
                rows={3}
                maxLength={MAX_DELIVERY_NOTE_LENGTH}
                placeholder={m.deliveryPlaceholder}
                value={value.notes[language]}
                disabled={busy}
                aria-invalid={problem?.field === "note" && problem.language === language}
                onChange={(event) =>
                  edit({ ...value, notes: { ...value.notes, [language]: event.target.value } })
                }
              />
            </div>
          ))}
          <div
            ref={actionsRef}
            className={cn(
              "space-y-3 bg-card",
              keepActionsInView && "sticky bottom-(--staff-bottom-bar-height) z-10 border-t py-3",
            )}
          >
            {validation ? <Notice tone="error">{validation.message}</Notice> : feedback}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                className="px-3 md:px-4"
                disabled={busy || unchanged || amountEdit !== null}
              >
                {m.saveDelivery}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="px-3 md:px-4"
                disabled={busy}
                onClick={cancel}
              >
                {staffMessages[language].cancel}
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

// The restaurant's point for delivery routes: only the platform sets it, so the owner sees whether it
// is there and can check it on a map. A failed save check focuses it when delivery needs it.
function DeliveryLocation({
  settings,
  id,
  invalid = false,
}: {
  settings: SettingsCardProps["settings"];
  id?: string;
  invalid?: boolean;
}) {
  const m = onlineMessages[useStaffLanguage()];
  const { deliveryOriginLat: lat, deliveryOriginLng: lng } = settings;
  return (
    <div
      id={id}
      tabIndex={id ? -1 : undefined}
      className="scroll-mt-28 text-sm leading-6 outline-none"
    >
      <p className="font-medium">{m.locationLabel}</p>
      {lat !== null && lng !== null ? (
        <p className="text-muted-foreground">
          {m.locationSet}{" "}
          <a
            href={originMapsUrl({ lat, lng })}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
          >
            {m.originCheck}
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
        </p>
      ) : (
        <p className={cn(invalid ? "text-destructive" : "text-muted-foreground")}>
          {m.locationMissing}
        </p>
      )}
    </div>
  );
}

// The saved bands, nearest first, with their minimum orders and free-delivery thresholds: the same
// table customers see at checkout.
function DeliverySummary({ settings }: { settings: SettingsCardProps["settings"] }) {
  const language = useStaffLanguage();
  const m = onlineMessages[language];
  if (!settings.deliveryEnabled)
    return <p className="text-sm text-muted-foreground">{m.deliveryOff}</p>;
  return (
    <DeliveryBandsTable
      tiers={[...settings.deliveryTiers].sort((a, b) => a.maxMeters - b.maxMeters)}
      language={language}
      labels={m.bandsTable}
    />
  );
}
