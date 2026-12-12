import { useState } from "react";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { savePayment } from "./api";
import { paymentMessages } from "./payment-messages";
import type { SettingsCardProps } from "./settings-card";
import { PAYMENT_MODES, paymentDeliveryWarning, type PaymentMode } from "./state";

// How customers pay for online orders. Online choices need the restaurant's Stripe account, which
// only the platform connects; changes apply to later submissions.
export function PaymentSettingsCard({ settings, busy, send, feedback, edited }: SettingsCardProps) {
  const m = paymentMessages[useStaffLanguage()];
  const connected = settings.stripe !== null;
  const [draft, setDraft] = useState<{ mode: PaymentMode; prepay: boolean } | null>(null);
  const value = draft ?? {
    mode: settings.paymentMode,
    prepay: settings.prepayScheduledPickup,
  };
  const dirty =
    value.mode !== settings.paymentMode || value.prepay !== settings.prepayScheduledPickup;
  const edit = (next: NonNullable<typeof draft>) => {
    edited();
    setDraft(next);
  };
  return (
    <Card>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && dirty)
              send(
                (signal) => savePayment(value.mode, value.prepay, signal),
                () => setDraft(null),
              );
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="payment-mode" className="text-lg font-semibold">
              {m.title}
            </h2>
            {settings.stripe?.testMode && <Badge variant="outline">{m.testMode}</Badge>}
          </div>
          {!connected && <Notice>{m.notConnected}</Notice>}
          {settings.stripe?.testMode && <Notice>{m.testModeHint}</Notice>}
          <RadioGroup
            aria-labelledby="payment-mode"
            value={value.mode}
            disabled={busy}
            onValueChange={(mode) => edit({ ...value, mode: mode as PaymentMode })}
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
                  <span className="block font-medium">{m.modes[mode]}</span>
                  <span className="block text-muted-foreground">{m.modeHints[mode]}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {value.mode === "EITHER" && (
            <div>
              <Label className="min-h-11 justify-between gap-3">
                {m.prepay}
                <Switch
                  checked={value.prepay}
                  disabled={busy}
                  onCheckedChange={(prepay) => edit({ ...value, prepay })}
                />
              </Label>
              <p className="text-sm text-muted-foreground">{m.prepayHint}</p>
            </div>
          )}
          {paymentDeliveryWarning(value.mode, settings) && (
            <Notice tone="warning">{m.deliveryWarning}</Notice>
          )}
          <p className="text-sm text-muted-foreground">{m.futureOnly}</p>
          {feedback}
          <Button type="submit" disabled={busy || !dirty}>
            {m.save}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
