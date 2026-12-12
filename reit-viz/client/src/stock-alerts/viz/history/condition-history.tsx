// "How did this do before?": the past dates these conditions turned true for
// one name or ratio, and what its price did over the next 5, 10, 20 and 60
// trading days, beside what it did from any day. On Add Alert it opens under the
// conditions; on a Scanner result it opens in a dialog.
//
// It is a record. The page says what it can't show: prices from March 2021
// only, few companies that have since delisted, and small counts.

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { formatCalendarDay, formatMatchDate } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/stock-alerts/components/ui/dialog";
import type { TestableSetup } from "@/stock-alerts/viz/test-setup";
import { getConditionHistory, type ConditionHistory, type ConditionHistoryStats } from "./condition-history-actions";

/** Fewer past dates than this is greyed: too few to mean much. */
export const FEW = 20;
const SHOWN = 12;
const NAMES: Record<string, string> = { "1h": "hourly", hourly: "hourly", "1d": "daily", daily: "daily", "1wk": "weekly", weekly: "weekly", "1mo": "monthly", monthly: "monthly" };

const pct = (v: number | null, digits = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`);
const tone = (v: number | null) => (v == null || v === 0 ? "" : v > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400");
const nameOf = (s: TestableSetup) => (s.ticker2 ? `${s.ticker}/${s.ticker2}` : s.ticker);

export function ConditionHistoryPanel({ setup }: { setup: TestableSetup }) {
  const tv = useTimeView();
  const [all, setAll] = React.useState(false);
  const timeframe = setup.timeframe ?? setup.groups[0].timeframe;
  const q = useQuery({
    queryKey: ["condition-history", setup],
    queryFn: () => getConditionHistory({ ticker: setup.ticker, ticker2: setup.ticker2, timeframe, groups: setup.groups, logic: setup.logic }),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  if (q.isPending) return <p className="text-sm text-muted-foreground" data-testid="history-loading">Testing every past bar of {nameOf(setup)}…</p>;
  if (q.error) return <p className="text-sm text-destructive" data-testid="history-error">No record: {q.error.message}</p>;
  const h: ConditionHistory = q.data;
  const bar = (b: string) => (b.includes("T") ? formatMatchDate(b, tv) : formatCalendarDay(b));
  const what = setup.ticker2 ? "ratio" : "price";
  const fires = all ? h.fires : h.fires.slice(0, SHOWN);

  return (
    <div className="space-y-3 text-sm" data-testid="condition-history">
      <p data-testid="history-summary">
        <span className="font-medium">
          {h.fires.length ? `Turned true ${h.fires.length} time${h.fires.length === 1 ? "" : "s"}` : "Never turned true"}
        </span>{" "}
        for {nameOf(setup)} between {bar(h.from)} and {bar(h.to)}, over {h.barsTested.toLocaleString("en-US")} {NAMES[timeframe] ?? timeframe} bars.{" "}
        {h.trueNow ? "True on the latest bar." : "Not true on the latest bar."}
      </p>

      {h.fires.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] tabular-nums sm:text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 text-left font-medium" rowSpan={2}>Days<span className="hidden sm:inline"> later</span></th>
                  <th className="border-b px-1 py-1 sm:px-2 text-center font-medium" colSpan={4}>After this signal</th>
                  <th className="border-b px-1 py-1 sm:px-2 text-center font-medium" colSpan={3}>After any day</th>
                </tr>
                <tr>
                  {["Dates", "Avg", "Median", "Up", "Avg", "Median", "Up"].map((t, i) => (
                    <th key={i} className="px-1 py-1 sm:px-2 text-right font-medium">{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {h.horizons.map((row) => {
                  const few = row.signal.n < FEW;
                  const cells = (s: ConditionHistoryStats, plain: boolean) =>
                    [s.mean, s.median].map((v, i) => (
                      <td key={i} className={`px-1 py-1 sm:px-2 text-right ${plain ? "" : tone(v)}`}>{pct(v)}</td>
                    )).concat(<td key="up" className="px-1 py-1 sm:px-2 text-right">{s.up == null ? "—" : `${s.up.toFixed(0)}%`}</td>);
                  return (
                    <tr key={row.days} className="border-t" data-testid={`history-row-${row.days}`} data-few={few || undefined}>
                      <td className="py-1 pr-2">{row.days}</td>
                      <td className={`px-1 py-1 sm:px-2 text-right ${few ? "text-muted-foreground" : ""}`}>{row.signal.n}</td>
                      {few
                        ? React.Children.map(cells(row.signal, true), (c) => React.cloneElement(c, { className: `${c.props.className} text-muted-foreground opacity-60` }))
                        : cells(row.signal, false)}
                      {cells(row.anyDay, true)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {h.horizons.some((r) => r.signal.n < FEW) && (
            <p className="text-xs text-muted-foreground" data-testid="history-few">Greyed: fewer than {FEW} past dates, too few to mean much.</p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] tabular-nums sm:text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 text-left font-medium">Turned true</th>
                  <th className="px-1 py-1 sm:px-2 text-right font-medium">{setup.ticker2 ? "Ratio" : "Close"}</th>
                  {h.horizons.map((r) => <th key={r.days} className="px-1 py-1 sm:px-2 text-right font-medium">{r.days} days</th>)}
                </tr>
              </thead>
              <tbody data-testid="history-dates">
                {fires.map((f) => (
                  <tr key={f.bar} className="border-t">
                    <td className="whitespace-nowrap py-1 pr-2" title={`Measured from the close on ${formatCalendarDay(f.entryDate)}`}>{bar(f.bar)}</td>
                    <td className="px-1 py-1 sm:px-2 text-right">{f.close.toFixed(setup.ticker2 && f.close < 10 ? 4 : 2)}</td>
                    {f.returns.map((r, i) => <td key={i} className={`px-1 py-1 sm:px-2 text-right ${tone(r)}`}>{pct(r)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {h.fires.length > fires.length && (
              <button type="button" className="mt-1 text-xs underline" onClick={() => setAll(true)} data-testid="history-all">
                Show all {h.fires.length} dates
              </button>
            )}
          </div>
        </>
      )}

      <p className="text-xs text-muted-foreground" data-testid="history-limits">
        Counted on the first bar the conditions are true, not on every bar they stay true. Returns are the {what}&apos;s change over that many trading days from that day&apos;s
        close, before dividends and costs; — means that day hasn&apos;t come yet. Dates close together share the same days. Prices start in March 2021
        at the earliest, and few companies that have since delisted are in the database, which flatters buying. This is a record of what happened, not a
        recommendation.
      </p>
    </div>
  );
}

const TITLE = "How did this do before?";

function HistoryTrigger({ label, className, ...rest }: { label?: boolean; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 rounded-md text-muted-foreground hover:text-primary disabled:opacity-50 ${className ?? (label ? "h-8 border px-2.5 text-sm" : "h-7 w-7")}`}
      aria-label={label ? undefined : TITLE}
      data-viz-only
      {...rest}
    >
      <History className={label ? "h-4 w-4" : "h-3.5 w-3.5"} />
      {label && TITLE}
    </button>
  );
}

/** Add Alert: the button, and the record under it. It stays on the conditions it
 *  was run for, and says so when the form has moved on. */
export function ConditionHistoryInline({ setup, children }: { setup: TestableSetup | null; children?: React.ReactNode }) {
  const [ran, setRan] = React.useState<TestableSetup | null>(null);
  const changed = ran && JSON.stringify(ran) !== JSON.stringify(setup);
  return (
    <div className="w-full space-y-3" data-viz-only>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {children}
        <HistoryTrigger
          label
          disabled={!setup}
          aria-expanded={!!ran}
          title={setup ? "The past dates these conditions turned true for this name, and what came next" : "Pick a ticker and add a condition first"}
          onClick={() => setRan(ran && !changed ? null : setup)}
          data-testid="sa-history"
        />
      </div>
      {ran && (
        <div className="rounded-md border p-3">
          {changed && (
            <p className="mb-2 text-xs text-amber-800 dark:text-amber-400" data-testid="history-changed">
              The ticker or conditions have changed since.{" "}
              {setup && <button type="button" className="underline" onClick={() => setRan(setup)}>Test the new ones</button>}
            </p>
          )}
          <ConditionHistoryPanel key={JSON.stringify(ran)} setup={ran} />
        </div>
      )}
    </div>
  );
}

/** A Scanner result: an icon that opens the record in a dialog. */
export function ConditionHistoryButton({ setup, className }: { setup: TestableSetup; className?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    // The row itself opens the chart: nothing here may reach it.
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <HistoryTrigger className={className} title={`${TITLE} The past dates these conditions turned true for ${nameOf(setup)}`} onClick={() => setOpen(true)} data-testid="sa-history" />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[min(760px,95vw)]">
          <DialogHeader>
            <DialogTitle>{nameOf(setup)}: how did this do before?</DialogTitle>
            <DialogDescription className="break-words font-mono text-xs">
              {setup.groups.map((g) => `${setup.groups.length > 1 ? `${NAMES[g.timeframe] ?? g.timeframe}: ` : ""}${g.conditions.join(g.logic === "OR" ? " or " : " and ")}`).join(setup.logic === "OR" ? "  or  " : "  and  ")}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[75vh] overflow-y-auto">{open && <ConditionHistoryPanel setup={setup} />}</div>
        </DialogContent>
      </Dialog>
    </span>
  );
}
