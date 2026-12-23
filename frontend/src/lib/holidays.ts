// The holidays that can decorate the customer menus. The server decides when each one shows and says so
// in the menu it returns; the platform chooses which ones a restaurant has. Names live in
// features/platform/messages.ts, drawings in features/holidays/.
export const HOLIDAYS = ["CHRISTMAS", "LUNAR_NEW_YEAR", "EASTER", "HALLOWEEN"] as const;
export type Holiday = (typeof HOLIDAYS)[number];

// A page loaded before the server learned a new holiday shows no decoration for it.
export function isHoliday(value: unknown): value is Holiday {
  return typeof value === "string" && (HOLIDAYS as readonly string[]).includes(value);
}
