import type { CurrentAccount } from "./api";

// Pure navigation rules, node-tested: which store pages each role sees for the services the platform
// turned on. navigation.ts adds the labels and icons.
export type StaffRoute =
  | "/staff"
  | "/staff/floor"
  | "/staff/kitchen"
  | "/staff/pass"
  | "/staff/orders"
  | "/staff/menu"
  | "/staff/tables"
  | "/staff/online"
  | "/staff/online-settings"
  | "/staff/history"
  | "/staff/settings"
  | "/staff/subscription";

export type NavAccount = Pick<CurrentAccount, "role" | "services">;

// The daily workspaces: the phone tab bar and the tablet/desktop rail show exactly these, in this order.
// The fourth workspace is each role's own service job: OWNER settles bills, STAFF carry ready dishes.
// Floor and Pass exist only with QR dine-in: without it an online order is handed over at its checkout,
// which only OWNER does, so STAFF have no fourth tab. The other tabs keep their order, so a shared
// tablet that switches accounts looks the same. Online ordering takes the last tab, since every order
// passes through it; the menu keeps a tab only while that leaves at most five, and otherwise moves to
// the home page.
const MAX_TABS = 5;
export function staffNavRoutes(account: NavAccount): StaffRoute[] {
  const job: StaffRoute[] =
    account.role === "OWNER" ? ["/staff/orders"] : account.services.dineIn ? ["/staff/pass"] : [];
  const tabs: StaffRoute[] = [
    "/staff",
    ...(account.services.dineIn ? (["/staff/floor"] as const) : []),
    "/staff/kitchen",
    ...job,
  ];
  if (!account.services.online) return [...tabs, "/staff/menu"];
  return tabs.length + 2 <= MAX_TABS
    ? [...tabs, "/staff/menu", "/staff/online"]
    : [...tabs, "/staff/online"];
}

// Less frequent pages, listed on the home page only.
export function staffManagementRoutes(account: NavAccount): StaffRoute[] {
  const service: StaffRoute[] = [
    ...(staffNavRoutes(account).includes("/staff/menu") ? [] : (["/staff/menu"] as const)),
    ...(account.services.dineIn ? (["/staff/tables"] as const) : []),
    ...(account.services.online ? (["/staff/online-settings"] as const) : []),
  ];
  if (account.role !== "OWNER") return service;
  // STAFF have Pass as a tab; OWNER's fourth tab is Bill, so Pass, which exists only with QR dine-in,
  // stays here for them.
  return [
    ...service,
    ...(account.services.dineIn ? (["/staff/pass"] as const) : []),
    "/staff/history",
    "/staff/settings",
    "/staff/subscription",
  ];
}

// Which installation steps fit this device. iPadOS reports a Mac user agent, so a Mac with a touch
// screen counts as an iPad (no Mac has one).
export type InstallDevice = "apple" | "android" | "desktop";
export function installDevice(userAgent: string, maxTouchPoints: number): InstallDevice {
  if (/iPhone|iPad|iPod/.test(userAgent) || (userAgent.includes("Macintosh") && maxTouchPoints > 1))
    return "apple";
  return /Android/.test(userAgent) ? "android" : "desktop";
}
