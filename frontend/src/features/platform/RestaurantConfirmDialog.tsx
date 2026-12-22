import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Notice } from "@/components/notice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStaffLanguage } from "@/lib/useStaffLanguage";
import { describe, titleOf } from "./confirmations";
import { platformMessages } from "./messages";
import type { Confirmation, Restaurant } from "./state";

// The confirmation in front of the restaurant page's writes. Deleting also asks for the restaurant's
// typed name, which guards against deleting the wrong one and lives only here.
export function RestaurantConfirmDialog({
  confirmation,
  restaurant,
  outdated,
  locked,
  onConfirm,
  onCancel,
}: {
  confirmation: Confirmation | null;
  restaurant: Restaurant;
  // The restaurant changed since the question was asked.
  outdated: boolean;
  locked: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const m = platformMessages[useStaffLanguage()];
  const [typedName, setTypedName] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const deleting = confirmation?.kind === "delete";
  const disabled = locked || outdated || (deleting && typedName.trim() !== restaurant.name);
  return (
    <ConfirmDialog
      open={!!confirmation}
      title={
        !confirmation
          ? ""
          : confirmation.kind === "delete"
            ? m.deleteTitle(restaurant.name)
            : `${titleOf(confirmation, m)} · ${restaurant.name}`
      }
      description={
        confirmation && confirmation.kind !== "delete" ? describe(confirmation, m) : undefined
      }
      confirmLabel={deleting ? m.deleteForever : m.confirm}
      cancelLabel={m.cancel}
      tone={deleting ? "destructive" : "default"}
      confirmDisabled={disabled}
      initialFocus={deleting ? nameInput : undefined}
      onConfirm={() => {
        if (disabled) return;
        setTypedName("");
        onConfirm();
      }}
      onCancel={() => {
        setTypedName("");
        onCancel();
      }}
    >
      {deleting && (
        <div className="space-y-4">
          <ul className="list-disc space-y-1 pl-5 text-sm leading-6">
            {m.deleteConsequences.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {restaurant.stripe && <li>{m.deletePayments}</li>}
          </ul>
          <div className="space-y-2">
            <Label htmlFor="delete-restaurant-name">{m.typeName(restaurant.name)}</Label>
            <Input
              ref={nameInput}
              id="delete-restaurant-name"
              value={typedName}
              onChange={(event) => setTypedName(event.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
      )}
      {outdated && <Notice tone="error">{m.stateChanged}</Notice>}
    </ConfirmDialog>
  );
}
