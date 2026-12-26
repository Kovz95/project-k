// Upcoming-earnings chips for scan result rows — sibling of seasonalNow /
// rowChips. Feed: /api/earnings-calendar (FMP forward calendar, server-cached
// 12h; empty in environments without the FMP key, so chips simply don't
// render there). An "E−4" chip means the name reports in 4 days — the single
// most common reason a mean-reversion pair trade gets blown up.
import { useEffect, useMemo, useState } from "react";
import { cachedCalendar, earningsIndex, loadCalendar, statusIn, type CalRow, type EarningsStatus } from "@/lib/earningsStatus";
export type { EarningsStatus };

/** Session-cached upcoming-earnings lookup. Lazy — pass enabled=false until rows exist. */
export function useEarningsNow(enabled: boolean): { statusFor: (ticker: string) => EarningsStatus | null } {
  const [rows, setRows] = useState<CalRow[]>(cachedCalendar() ?? []);
  useEffect(() => {
    if (!enabled || cachedCalendar()) return;
    let cancelled = false;
    void loadCalendar().then((r) => { if (!cancelled) setRows(r); });
    return () => { cancelled = true; };
  }, [enabled]);

  const map = useMemo(() => earningsIndex(rows), [rows]);

  return {
    statusFor: (ticker: string) => statusIn(map, ticker),
  };
}

/** "E−n" chip: red ≤2 days, amber ≤7, gray ≤14, hidden beyond that. */
export function EarningsChip({ ticker, status }: { ticker: string; status: EarningsStatus | null }) {
  if (!status || status.days > 14) return null;
  const cls =
    status.days <= 2
      ? "text-red-400 border-red-500/50 bg-red-500/15"
      : status.days <= 7
        ? "text-amber-800 dark:text-amber-400 border-amber-500/50 bg-amber-500/15"
        : "text-muted-foreground border-border bg-muted/30";
  const when = status.time === "bmo" ? " (pre-market)" : status.time === "amc" ? " (after close)" : "";
  const title =
    `${ticker}: earnings ${status.days === 0 ? "TODAY" : `in ${status.days}d`} — ${status.date}${when}` +
    (status.confirmed === true ? " · confirmed" : status.confirmed === false ? " · FMP projected (unconfirmed)" : "") +
    (status.epsEstimated !== null ? `, est EPS ${status.epsEstimated}` : "");
  return (
    <span
      className={`inline-flex items-center justify-center h-3.5 px-0.5 rounded-sm border text-[8px] font-bold leading-none align-middle cursor-help whitespace-nowrap ${cls}`}
      title={title}
      data-testid={`earn-chip-${ticker}`}
    >
      E−{status.days}
    </span>
  );
}
