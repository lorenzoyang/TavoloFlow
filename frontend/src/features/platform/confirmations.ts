import {
  deleteRestaurant,
  resetAccountPassword,
  setAccountActive,
  setJoinCodeRequired,
  setServices,
  setServiceStatus,
  setSlug,
} from "./api";
import type { platformMessages } from "./messages";
import type { Confirmation, PendingManagement } from "./state";

type Messages = (typeof platformMessages)["zh"];

// What confirming changes, in the dialog's words.
export function describe(c: Exclude<Confirmation, { kind: "delete" }>, m: Messages) {
  if (c.kind === "status") return c.status === "ACTIVE" ? m.suspendHint : m.activateHint;
  if (c.kind === "joinCode") return c.required ? m.codeOffHint : m.codeOnHint;
  if (c.kind === "services")
    return [
      c.from.dineIn !== c.to.dineIn && (c.to.dineIn ? m.dineInOnHint : m.dineInOffHint),
      c.from.online !== c.to.online && (c.to.online ? m.onlineOnHint : m.onlineOffHint),
    ]
      .filter(Boolean)
      .join(" ");
  if (c.kind === "slug") return c.from ? m.slugChangeHint(c.from, c.to) : m.slugSetHint(c.to);
  return m.accountHint(
    c.account.role,
    c.account.username,
    c.kind === "reset" ? m.resetHint : c.account.isActive ? m.disableHint : m.enableHint,
  );
}

export function titleOf(c: Exclude<Confirmation, { kind: "delete" }>, m: Messages) {
  if (c.kind === "status") return c.status === "ACTIVE" ? m.titles.suspend : m.titles.activate;
  if (c.kind === "joinCode") return c.required ? m.titles.codeOff : m.titles.codeOn;
  if (c.kind === "services")
    return c.from.dineIn !== c.to.dineIn
      ? c.to.dineIn
        ? m.titles.dineInOn
        : m.titles.dineInOff
      : c.to.online
        ? m.titles.onlineOn
        : m.titles.onlineOff;
  if (c.kind === "slug") return c.from ? m.titles.slugChange : m.titles.slugSet;
  return m.accountTitle(
    c.account.role,
    c.kind === "reset" ? "reset" : c.account.isActive ? "disable" : "enable",
  );
}

// The write a confirmation stands for: the marker stored before it is sent, and the request.
export function confirmedWrite(
  c: Confirmation,
  restaurantId: string,
): { action: PendingManagement; send: (signal: AbortSignal) => Promise<unknown> } {
  const action = { kind: c.kind, restaurantId };
  switch (c.kind) {
    case "delete":
      return { action, send: (signal) => deleteRestaurant(restaurantId, signal) };
    case "status": {
      const next = c.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
      return { action, send: (signal) => setServiceStatus(restaurantId, next, signal) };
    }
    case "joinCode":
      return { action, send: (signal) => setJoinCodeRequired(restaurantId, !c.required, signal) };
    case "services":
      return { action, send: (signal) => setServices(restaurantId, c.to, signal) };
    case "slug":
      return { action, send: (signal) => setSlug(restaurantId, c.to, signal) };
    default: {
      const { account } = c;
      return {
        action: { ...action, userId: account.id, expectedVersion: account.credentialVersion },
        send: (signal) =>
          c.kind === "reset"
            ? resetAccountPassword(restaurantId, account, signal)
            : setAccountActive(restaurantId, account, !account.isActive, signal),
      };
    }
  }
}
