// The saved time zone and clock choices (docs/time-zone-plan.md §3, §12;
// docs/clock-format-plan.md), as the browser (client/src/lib/timeZone.ts)
// writes them and the push sender (server/stockAlerts/push) reads them.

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

// ── 12-hour or 24-hour ──

/** "9:40 PM" or "21:40". */
export type Clock = "12h" | "24h";
export const CLOCK_KEY = "reit-viz:clock:v1";
export const DEFAULT_CLOCK: Clock = "12h";

export const isClock = (v: unknown): v is Clock => v === "12h" || v === "24h";

/** The saved clock, or the default when there is none or it can't be read. */
export const clockOf = (pref: unknown): Clock => (isClock(pref) ? pref : DEFAULT_CLOCK);

/**
 * How a device's notifications write a time: its zone (as zoneForDevice) in the
 * picked clock. Undefined when the zone isn't known and the clock is 12-hour,
 * which is how the stored New York text already reads; a 24-hour pick rewrites
 * that text in New York time.
 */
export function viewForDevice(zonePref: unknown, clockPref: unknown, deviceZone: unknown): { zone: string; clock: Clock } | undefined {
  const clock = clockOf(clockPref);
  const zone = zoneForDevice(zonePref, deviceZone) ?? (clock === "24h" ? "America/New_York" : undefined);
  return zone ? { zone, clock } : undefined;
}
