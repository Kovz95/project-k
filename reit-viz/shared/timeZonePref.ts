// The saved time zone choice (docs/time-zone-plan.md §3, §12), as the browser
// (client/src/lib/timeZone.ts) writes it and the push sender
// (server/stockAlerts/push) reads it.

/** Follow the device's own zone. */
export const AUTO_TIME_ZONE = "auto";
/** Named when the setting covered only Stock Alerts; kept so a saved pick still counts. */
export const TIME_ZONE_KEY = "stock-alerts:time-zone:v1";

export function isTimeZone(v: unknown): v is string {
  if (typeof v !== "string" || !v || v.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

/** The zone a device shows times in: the one picked for every device, else its own; undefined if neither is known. */
export function zoneForDevice(pref: unknown, deviceZone: unknown): string | undefined {
  if (pref !== AUTO_TIME_ZONE && isTimeZone(pref)) return pref;
  return isTimeZone(deviceZone) ? deviceZone : undefined;
}
