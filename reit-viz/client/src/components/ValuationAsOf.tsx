// As-of dates beside valuations (docs/live-valuation-plan.md §4.4, P3):
//   <ValuationAsOfChip metrics={[metric]} tickers={rows} />   page / table chip; nothing when
//                                                             no metric is a valuation
//   <EvHeldMark metric={m} />                                 "held" beside an EV metric's name
//   <ValuationRowMark ticker={t} metrics={[…]} />             only on a row that is older
//   <DailyValuationMark series={pane} />                      hourly bars: the multiple is one value a day
// Cell tooltips: valuationTitle(asOf, ticker, metric) from @/lib/valuationAsOf.
import { useMemo } from "react";
import { Clock3 } from "lucide-react";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { asOfDetail, asOfText, EV_HELD_WHY, isHeldEv, olderThanRest, shortDay, summarizeAsOf, useValuationAsOf, valuationKind } from "@/lib/valuationAsOf";
import { cn } from "@/lib/utils";

type Names = readonly (string | null | undefined)[];

export function ValuationAsOfChip({ metrics, tickers, asOf, compact, className, testId = "valuation-asof" }: {
  /** The metrics on show; omit on a page that always shows price multiples. */
  metrics?: Names;
  /** The names on show (pairs "A/B" ok); omit for the whole workbook. */
  tickers?: Names;
  /** The page shows this past day instead of the latest one. */
  asOf?: string | null;
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  const data = useValuationAsOf();
  const hidden = useExcludedTickers("workbook");
  const mKey = metrics ? JSON.stringify(metrics) : null, tKey = tickers ? JSON.stringify(tickers) : null;
  const s = useMemo(
    () => summarizeAsOf(data, mKey ? JSON.parse(mKey) : undefined, tKey ? JSON.parse(tKey) : undefined, hidden, asOf),
    [data, mKey, tKey, hidden, asOf],
  );
  if (!s) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded border border-border/60 bg-muted/40 px-1.5 text-[10px] leading-4 font-normal text-muted-foreground",
        s.older.length > 0 && "border-amber-500/40 text-amber-800 dark:text-amber-300",
        className,
      )}
      title={asOfDetail(s)}
      data-testid={testId}
    >
      <Clock3 className="h-2.5 w-2.5 flex-shrink-0" aria-hidden />
      {asOfText(s, compact)}
    </span>
  );
}

/** Beside a valuation drawn on hourly bars: it has one value a day, so it steps at each close
 *  instead of moving with the hourly price. `note` adds how the page uses it. */
export function DailyValuationMark({ series, note, testId = "valuation-daily" }: {
  series: readonly { metric: string; visible?: boolean; lastDay?: string }[];
  note?: string;
  testId?: string;
}) {
  const days = [...new Set(series.flatMap((s) => (s.visible !== false && valuationKind(s.metric) && s.lastDay ? [s.lastDay] : [])))].sort();
  if (!days.length) return null;
  return (
    <span
      className="whitespace-nowrap rounded border border-border/60 bg-muted/40 px-1 text-[9px] leading-4 text-muted-foreground"
      title={`This valuation has one value a day, at the close: the last is ${days[days.length - 1]}. It doesn't move with the hourly price.${note ? ` ${note}` : ""}`}
      data-testid={testId}
    >
      daily · as of close {days.map((d) => shortDay(d, days[days.length - 1])).join(" / ")}
    </span>
  );
}

/** "held" beside an EV metric: its value is the workbook day's, not today's price. */
export function EvHeldMark({ metric, className }: { metric: string | null | undefined; className?: string }) {
  // The dates are read only where there is an EV metric: pickers list hundreds of others.
  return isHeldEv(metric) ? <Held className={className} /> : null;
}
function Held({ className }: { className?: string }) {
  const data = useValuationAsOf();
  // Without added days every metric is the workbook's: nothing to set apart.
  if (data && !data.extendedThrough) return null;
  const day = data?.workbookLastDate;
  return (
    <span
      className={cn("ml-1 inline-block rounded bg-muted px-1 align-baseline text-[9px] font-normal leading-[13px] text-muted-foreground", className)}
      title={`Held: EV as of the workbook${day ? ` (${shortDay(day, data?.extendedThrough)})` : ""}. ${EV_HELD_WHY}.`}
      data-testid="ev-held"
    >
      held
    </span>
  );
}

/** A small clock on a row whose multiples are older than the page's; nothing on the others. */
export function ValuationRowMark({ ticker, metrics, className }: { ticker: string; metrics?: Names; className?: string }) {
  const old = olderThanRest(useValuationAsOf(), ticker, metrics);
  if (!old) return null;
  return (
    <span className={cn("ml-1 inline-flex align-middle text-amber-700 dark:text-amber-400", className)} title={`Valuation as of ${old.date}: ${old.why}`} data-testid={`valuation-older-${ticker}`}>
      <Clock3 className="h-2.5 w-2.5" aria-label={`Valuation as of ${old.date}`} />
    </span>
  );
}
