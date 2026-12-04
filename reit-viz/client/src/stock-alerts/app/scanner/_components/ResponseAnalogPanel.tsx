// Ported from stockalert/apps/ui/web/app/scanner/_components/ResponseAnalogPanel.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import type { ResponseAnalogsData, AnalogLegData } from "@/stock-alerts/actions/scanner-actions";
import { Skeleton } from "@/stock-alerts/components/ui/skeleton";

/**
 * The comparison behind an ind_response_* value for one scan result: the
 * current indicator leg, summary stats, and a table of every historical analog
 * leg ranked by price response, with the current leg slotted in at its rank.
 */

const fmtPct = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
const fmtNum = (v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : v.toFixed(digits);
const fmtDate = (iso: string | null) => (iso ? iso.slice(0, 10) : "—");

type Row =
  | { kind: "analog"; index: number; leg: AnalogLegData; response: number }
  | { kind: "current"; response: number };

export function ResponseAnalogPanel({
  data,
  isPending,
  error,
}: {
  data: ResponseAnalogsData | null;
  isPending: boolean;
  error: string | null;
}) {
  const rows = React.useMemo<Row[]>(() => {
    if (!data) return [];
    const out: Row[] = data.analogs.map((leg, index) => ({
      kind: "analog",
      index,
      leg,
      response: leg.responsePct,
    }));
    if (data.pricePct != null) out.push({ kind: "current", response: data.pricePct });
    // Weakest response first: that is the order the percentile ranks by.
    out.sort((a, b) => a.response - b.response);
    return out;
  }, [data]);

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive">
        Could not load analog legs: {error}
      </div>
    );
  }
  if (isPending || !data) {
    return <Skeleton className="h-40 w-full" />;
  }

  const dirWord = data.direction > 0 ? "up" : data.direction < 0 ? "down" : "no";
  const n = data.analogs.length;
  const enough = n >= data.minAnalogs;

  return (
    <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-sm font-semibold">Past comparable legs</h4>
        <span className="text-muted-foreground font-mono text-[10px]" title={data.label}>
          {data.inputLabel} · history {data.history} bars · reversal {fmtNum(data.reversal)}
        </span>
      </div>

      {data.direction === 0 ? (
        <p className="text-muted-foreground">
          No indicator leg is established yet for this ticker (not enough history to confirm a reversal).
        </p>
      ) : (
        <>
          <p>
            <span className="font-medium">Current {dirWord}-leg</span> since {fmtDate(data.legStartTime)} (
            {data.bars} bars): indicator moved <span className="font-medium">{fmtNum(data.indicatorMove)}</span>,
            price moved <span className="font-medium">{fmtPct(data.pricePct)}</span> in the indicator&apos;s direction.
            {n > 0 && (
              <>
                {" "}
                Across {n} past {dirWord}-leg{n === 1 ? "" : "s"} of at least that size, price had typically moved{" "}
                <span className="font-medium">{fmtPct(data.medianResponse)}</span> by the same point.
                {enough ? (
                  <>
                    {" "}
                    Percentile <span className="font-medium">{fmtNum(data.pctile, 0)}</span>, ratio{" "}
                    <span className="font-medium">{fmtNum(data.ratio, 2)}</span>.
                  </>
                ) : (
                  <> Fewer than {data.minAnalogs} analogs, so percentile and ratio are blank.</>
                )}
              </>
            )}
            {n === 0 && <> No past leg in the window reached this size, so there is nothing to compare against.</>}
          </p>

          {n > 0 && (
            <div className="max-h-64 overflow-auto rounded-md border bg-background">
              <table className="w-full text-[11px]">
                <thead className="bg-muted/60 sticky top-0">
                  <tr className="text-left">
                    <th className="px-2 py-1 font-medium">#</th>
                    <th className="px-2 py-1 font-medium">Leg start</th>
                    <th className="px-2 py-1 font-medium">Leg end</th>
                    <th className="px-2 py-1 text-right font-medium">Full move</th>
                    <th className="px-2 py-1 text-right font-medium">Bars to match</th>
                    <th className="px-2 py-1 text-right font-medium">Price at match</th>
                    <th className="px-2 py-1 text-right font-medium">Price full leg</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) =>
                    r.kind === "current" ? (
                      <tr key="current" className="bg-primary/10 font-medium">
                        <td className="px-2 py-1">★</td>
                        <td className="px-2 py-1">{fmtDate(data.legStartTime)}</td>
                        <td className="px-2 py-1">now ({fmtDate(data.barTime)})</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtNum(data.indicatorMove)} so far</td>
                        <td className="px-2 py-1 text-right tabular-nums">{data.bars}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtPct(data.pricePct)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">—</td>
                      </tr>
                    ) : (
                      <tr key={`${r.leg.startTime}-${i}`} className="odd:bg-muted/20">
                        <td className="px-2 py-1 tabular-nums">A{r.index + 1}</td>
                        <td className="px-2 py-1">{fmtDate(r.leg.startTime)}</td>
                        <td className="px-2 py-1">{fmtDate(r.leg.endTime)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtNum(r.leg.indicatorMove)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{r.leg.sampleBars}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtPct(r.leg.responsePct)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtPct(r.leg.fullPct)}</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-muted-foreground text-[10px]">
            Rows are sorted weakest response first, which is how the percentile ranks them; ★ is the current leg.
            &quot;Price at match&quot; is price&apos;s move by the bar where that leg had covered the same indicator
            distance the current leg has now. A1, A2… are marked on the chart (use the All range to see older ones).
          </p>
        </>
      )}
    </div>
  );
}
