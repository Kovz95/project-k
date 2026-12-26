// "At most once a day" (alerts.repeat_within_day, migration 035). An alert fires at most once a day on its
// exchange's calendar: after it fires, the checker skips it until the next day. An hourly alert can lift that cap
// and is then held to once a bar instead (stockalert/alert/checker.go, firedOnNewestBar). The checker reads the
// setting on hourly runs only, so only an hourly alert is offered the choice and only one stores it.
// Pure: Add Alert, the edit page and the tests read it.

/** The alert's own timeframe is hourly, in any spelling the alert app stores ("1h", "hourly"). */
export function isHourlyTimeframe(timeframe: string | null | undefined): boolean {
  const t = (timeframe ?? "").trim().toLowerCase();
  return t === "1h" || t === "hourly" || t === "60m" || t === "1hr";
}

/** What an alert stores for the box: true (fire again within the day) only for an hourly alert with the box unticked. */
export function repeatWithinDayFor(timeframe: string | null | undefined, oncePerDay: boolean): boolean {
  return isHourlyTimeframe(timeframe) && !oncePerDay;
}

export const ONCE_A_DAY_LABEL = "At most once a day";
export const ONCE_A_DAY_HELP =
  "After it fires, wait for the next trading day. Untick to let it fire on every hourly candle the conditions hold on; with \"Alert once per setup\" ticked too, on each candle they become true.";
