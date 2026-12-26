// A check the alert checker skipped before reading any price: the alert had already fired that day (an alert
// fires at most once a day on its exchange's calendar, so an hourly alert that fires at 10:40 is skipped for
// the rest of the session), or it was off. Its audit row has no prices, no evaluation and no error, like a row
// whose prices failed but for the error, so it used to read as "no price data". The checker writes why in
// trigger_reason (stockalert/alert/checker.go, SkipAlreadyTriggered / SkipDisabled, since 2026-12-26); a row
// from before has none. The alert app's own counts use the same rule (alert_service's auditSkipped).

export type AuditSkipRow = {
  priceDataPulled?: boolean; conditionsEvaluated?: boolean; alertTriggered?: boolean;
  triggerReason?: string | null; errorMessage?: string | null;
};

export const AUDIT_SKIP_REASONS: Record<string, string> = {
  already_triggered_today: "already fired that day",
  // An hourly alert that may fire again within the day is held to once a bar (alerts.repeat_within_day).
  already_triggered_this_bar: "already fired on this bar",
  // An hourly alert on a future whose contract didn't trade in the hour that closed.
  no_new_bar: "no new candle: it didn't trade this hour",
  disabled: "alert is off",
};

/** Why the check wasn't made, or null for a check that was (fired or not, with prices or without). */
export function auditSkipReason(r: AuditSkipRow): string | null {
  if (r.priceDataPulled || r.conditionsEvaluated || r.alertTriggered) return null;
  if ((r.errorMessage ?? "").trim() !== "") return null;
  return AUDIT_SKIP_REASONS[r.triggerReason ?? ""] ?? "already fired that day, or the alert was off";
}
