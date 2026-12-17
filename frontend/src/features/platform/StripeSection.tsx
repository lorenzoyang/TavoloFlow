import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { PAYMENT_MODES, paymentDeliveryWarning, type PaymentMode } from "@/features/online/state";
import { ApiError } from "@/lib/api";
import { onLifecycleChange } from "@/lib/useLiveView";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { connectStripe, disconnectStripe, setPayment } from "./api";
import { Section, SettingRow } from "./ManagementViews";
import {
  STRIPE_PERMISSIONS,
  STRIPE_PERMISSION_NAMES,
  isRestrictedKey,
  isTestKey,
  missingPermissions,
  type Restaurant,
  type StripeConnection,
  type StripePermission,
} from "./state";
import type { useManagement } from "./useManagement";
import { stripeMessages } from "./stripe-messages";

type Payment = Restaurant["payment"];
type Confirmation =
  | { kind: "connect" | "replace"; testMode: boolean; last4: string; from: StripeConnection | null }
  | { kind: "disconnect"; from: StripeConnection }
  | { kind: "payment"; from: Payment; to: Payment };
// The section's two editors: the key, and how customers pay.
export type StripeEditor = "stripe" | "payment";

const samePayment = (a: Payment, b: Payment) =>
  a.mode === b.mode && a.prepayScheduledPickup === b.prepayScheduledPickup;

const sameConnection = (a: StripeConnection | null, b: StripeConnection | null) =>
  a?.last4 === b?.last4 && a?.testMode === b?.testMode && a?.connectedAt === b?.connectedAt;

// The restaurant's own Stripe account, and below it how online customers pay. The pasted key lives
// only in this component's state and the request that sends it: never in a query or mutation cache or
// session storage, and it leaves the screen when the editor closes, the page hides or the device goes
// offline.
export function StripeSection({
  restaurantId,
  restaurantName,
  connection,
  online,
  payment,
  delivery,
  locked,
  confirmLocked,
  editing,
  setEditing,
  run,
  onStart,
  feedback,
}: {
  restaurantId: string;
  restaurantName: string;
  connection: StripeConnection | null;
  online: boolean;
  payment: Payment;
  delivery: Restaurant["delivery"];
  locked: boolean;
  confirmLocked: boolean;
  editing: StripeEditor | null;
  setEditing: (editor: StripeEditor | null) => void;
  run: ReturnType<typeof useManagement>["run"];
  onStart: () => void;
  feedback: ReactNode;
}) {
  const s = stripeMessages[useStaffLanguage()];
  const keyEditing = editing === "stripe";
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState("");
  const [missing, setMissing] = useState<StripePermission[]>([]);
  // The confirmation outlives its dialog, so the closing dialog keeps its text.
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The payment form's choice, from the saved value each time the form opens.
  const [draft, setDraft] = useState<Payment>(payment);
  const changed =
    !!confirmation &&
    (confirmation.kind === "payment"
      ? !samePayment(confirmation.from, payment) ||
        (confirmation.to.mode !== "OFFLINE_ONLY" && !connection)
      : !sameConnection(confirmation.from, connection));
  // Another row's editor may close this one: the key leaves with it.
  const [wasEditing, setWasEditing] = useState(keyEditing);
  if (wasEditing !== keyEditing) {
    setWasEditing(keyEditing);
    if (!keyEditing) {
      setKey("");
      setKeyError("");
      setMissing([]);
    }
  }

  useEffect(
    () =>
      onLifecycleChange(() => {
        if (document.visibilityState === "visible" && navigator.onLine) return;
        setKey("");
        setConfirming(false);
      }),
    [],
  );

  const close = () => {
    setKey("");
    setKeyError("");
    setMissing([]);
    setEditing(null);
  };
  const openPayment = () => {
    setDraft(payment);
    setEditing("payment");
  };
  // Money moves differently from then on, so the choice goes through the confirmation.
  const proposePayment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked) return;
    if (samePayment(draft, payment)) setEditing(null);
    else ask({ kind: "payment", from: payment, to: draft });
  };
  const ask = (c: Confirmation) => {
    if (locked) return;
    setConfirmation(c);
    setConfirming(true);
  };
  const propose = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (locked) return;
    if (!isRestrictedKey(key)) {
      setKeyError(s.keyInvalid);
      return;
    }
    setKeyError("");
    ask({
      kind: connection ? "replace" : "connect",
      testMode: isTestKey(key),
      last4: key.trim().slice(-4),
      from: connection,
    });
  };
  const submit = async () => {
    if (!confirming || !confirmation || confirmLocked || changed) return;
    const c = confirmation;
    setConfirming(false);
    onStart();
    if (c.kind === "payment") {
      if (
        await run({ kind: "payment", restaurantId }, (signal) =>
          setPayment(restaurantId, c.to, signal),
        )
      )
        setEditing(null);
      return;
    }
    if (c.kind === "disconnect") {
      await run({ kind: "stripe", restaurantId }, (signal) =>
        disconnectStripe(restaurantId, signal),
      );
      return;
    }
    const value = key;
    setMissing([]);
    const saved = await run({ kind: "stripe", restaurantId }, (signal) =>
      connectStripe(restaurantId, value, signal).catch((error: unknown) => {
        if (error instanceof ApiError && error.code === "STRIPE_PERMISSIONS_MISSING")
          setMissing(missingPermissions(error.body));
        throw error;
      }),
    );
    if (saved) close();
  };

  return (
    <Section title={s.title} description={s.description}>
      <div className="divide-y">
        <div>
          <SettingRow
            label={s.account}
            value={connection ? s.connected(connection.testMode, connection.last4) : s.notConnected}
          >
            {!keyEditing && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={locked} onClick={() => setEditing("stripe")}>
                  {connection ? s.replace : s.connect}
                </Button>
                {connection && (
                  <Button
                    variant="outline"
                    className="text-destructive"
                    disabled={locked}
                    onClick={() => ask({ kind: "disconnect", from: connection })}
                  >
                    {s.disconnect}
                  </Button>
                )}
              </div>
            )}
          </SettingRow>
          {keyEditing && (
            <form
              onSubmit={propose}
              className="ml-1 space-y-3 border-l-2 pb-3 pl-4"
              aria-label={s.form}
              noValidate
            >
              <ol className="list-decimal space-y-1 pl-5 text-sm leading-6">
                <li>{s.stepOpen}</li>
                <li>
                  {s.stepPermissions}
                  <ul className="mt-1 list-disc pl-5">
                    {STRIPE_PERMISSIONS.map((permission) => (
                      <li key={permission}>{STRIPE_PERMISSION_NAMES[permission]}</li>
                    ))}
                  </ul>
                </li>
                <li>{s.stepPaste}</li>
              </ol>
              <div className="space-y-2">
                <Label htmlFor="stripe-restricted-key">{s.keyField}</Label>
                <Input
                  id="stripe-restricted-key"
                  type="password"
                  value={key}
                  onChange={(event) => {
                    setKey(event.target.value);
                    setKeyError("");
                    setMissing([]);
                  }}
                  maxLength={300}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="stripe-restricted-key-hint"
                  aria-invalid={!!keyError}
                />
                <p id="stripe-restricted-key-hint" className="text-sm text-muted-foreground">
                  {s.keyHint}
                </p>
              </div>
              {keyError && <Notice tone="error">{keyError}</Notice>}
              {missing.length > 0 && (
                <Notice tone="error">
                  {s.missing(missing.map((p) => STRIPE_PERMISSION_NAMES[p]).join(", "))}
                </Notice>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={locked}>
                  {s.checkContinue}
                </Button>
                <Button type="button" variant="outline" onClick={close}>
                  {s.cancel}
                </Button>
              </div>
            </form>
          )}
        </div>
        {connection && (
          <SettingRow
            nested
            label={s.webhook}
            value={connection.webhook ? s.webhookOn : s.webhookOff}
          />
        )}
        {/* Only online orders are paid this way; the server refuses the write without them. */}
        {online && (
          <div>
            <SettingRow
              label={s.payment}
              value={s.paymentValue(payment.mode, payment.prepayScheduledPickup)}
            >
              {editing !== "payment" && (
                <Button variant="outline" disabled={locked} onClick={openPayment}>
                  {s.edit}
                </Button>
              )}
            </SettingRow>
            {editing === "payment" && (
              <PaymentForm
                value={draft}
                onChange={setDraft}
                connected={!!connection}
                delivery={delivery}
                locked={locked}
                onSubmit={proposePayment}
                onCancel={() => setEditing(null)}
              />
            )}
          </div>
        )}
      </div>
      {connection?.failedAt && (
        <Notice tone="error" className="mt-3">
          {s.failed}
        </Notice>
      )}
      {/* The list of missing permissions already says what the generic result would. */}
      {missing.length === 0 && feedback}
      <ConfirmDialog
        open={confirming && !!confirmation}
        title={
          confirmation
            ? `${confirmation.kind === "payment" ? s.paymentTitle : s.titles[confirmation.kind]} · ${restaurantName}`
            : ""
        }
        description={
          confirmation?.kind === "disconnect"
            ? s.disconnectHint
            : confirmation?.kind === "payment"
              ? s.paymentHint(confirmation.to.mode, confirmation.to.prepayScheduledPickup)
              : confirmation
                ? [
                    s.connectHint(confirmation.testMode, confirmation.last4),
                    confirmation.from && s.replaceHint(confirmation.from.last4),
                  ]
                    .filter(Boolean)
                    .join(" ")
                : undefined
        }
        confirmLabel={confirmation?.kind === "disconnect" ? s.disconnect : s.confirm}
        cancelLabel={s.cancel}
        tone={confirmation?.kind === "disconnect" ? "destructive" : "default"}
        confirmDisabled={confirmLocked || changed}
        onConfirm={() => void submit()}
        onCancel={() => setConfirming(false)}
      >
        {changed && (
          <Notice tone="error">
            {confirmation?.kind === "payment" ? s.paymentChanged : s.stateChanged}
          </Notice>
        )}
      </ConfirmDialog>
    </Section>
  );
}

// The three ways customers can pay, each with what customers do. Online choices need the Stripe
// connection; the prepay switch only matters when customers choose.
function PaymentForm({
  value,
  onChange,
  connected,
  delivery,
  locked,
  onSubmit,
  onCancel,
}: {
  value: Payment;
  onChange: (value: Payment) => void;
  connected: boolean;
  delivery: Restaurant["delivery"];
  locked: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const s = stripeMessages[useStaffLanguage()];
  return (
    <form
      onSubmit={onSubmit}
      className="ml-1 space-y-3 border-l-2 pb-3 pl-4"
      aria-label={s.paymentForm}
    >
      {!connected && <Notice>{s.paymentNeedsStripe}</Notice>}
      <RadioGroup
        aria-label={s.payment}
        value={value.mode}
        onValueChange={(mode) => onChange({ ...value, mode: mode as PaymentMode })}
      >
        {PAYMENT_MODES.map((mode) => (
          <label
            key={mode}
            className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors has-data-checked:border-primary/40 has-data-checked:bg-accent has-data-disabled:cursor-not-allowed has-data-disabled:opacity-60"
          >
            <RadioGroupItem
              value={mode}
              disabled={!connected && mode !== "OFFLINE_ONLY"}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block font-medium">{s.modes[mode]}</span>
              <span className="block text-muted-foreground">{s.modeHints[mode]}</span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {value.mode === "EITHER" && (
        <div>
          <Label className="min-h-11 justify-between gap-3">
            {s.prepay}
            <Switch
              checked={value.prepayScheduledPickup}
              onCheckedChange={(prepayScheduledPickup) =>
                onChange({ ...value, prepayScheduledPickup })
              }
            />
          </Label>
          <p className="text-sm text-muted-foreground">{s.prepayHint}</p>
        </div>
      )}
      {delivery && paymentDeliveryWarning(value.mode, delivery) && (
        <Notice tone="warning">{s.paymentDeliveryWarning}</Notice>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={locked}>
          {s.save}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {s.cancel}
        </Button>
      </div>
    </form>
  );
}
