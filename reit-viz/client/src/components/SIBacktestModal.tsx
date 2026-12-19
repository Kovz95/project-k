// Short-interest verdict backtest modal — per-state forward-return stats for
// one ticker's SI percentile × trend state, plus a LONG/SHORT/no-edge verdict
// for today. Fetches its own SI + close series (see lib/siBacktest.ts).
import { Fragment, useEffect, useMemo, useState } from "react";
import { X, FlaskConical, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColHead } from "@/components/ColHead";
import { barHorizon, fsHead } from "@/lib/forwardStatsColumns";
import { getMetricSeries } from "@/lib/dataService";
import {
  runSIVerdictBacktest, DEFAULT_SI_BT, SI_STATES, SI_STATE_LABELS,
  type SIBtParams,
} from "@/lib/siBacktest";

const fmtSigned = (v: number, dp = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(dp)}`;

import { downsampleSeries, finishedPeriods } from "@/lib/chartFrequency";

/** Monthly-bar preset: windows/horizons in MONTHS (36mo pctile window, 1-bar
 *  step, 1/3/6-month horizons) — the kernel is bar-agnostic. */
const MONTHLY_SI_BT: SIBtParams = {
  pctileWindow: 36, hiPctile: 70, loPctile: 30, trendLookback: 1, deadband: 0.1,
  horizons: [1, 3, 6], stepDays: 1, minN: 8, primaryHorizon: 3,
  // ~3y of SI history ≈ 36 monthly bars — the daily floors (120/60 bars)
  // would null every monthly backtest.
  minBars: 24, warmupBars: 12,
};

interface TV { time: string; value: number }

/** `metric` = the SI level series to test (default the workbook's "Short Interest%"; the
 *  Short Interest tab passes "Short Interest% (FINRA)" under its FINRA source). */
export default function SIBacktestModal({ ticker, name, onClose, metric = "Short Interest%" }: { ticker: string; name: string; onClose: () => void; metric?: string }) {
  const [params, setParams] = useState<SIBtParams>(DEFAULT_SI_BT);
  // Bar mode: monthly resamples SI/price to calendar-month bars and swaps in
  // the monthly parameter preset (bar-count params mean MONTHS then).
  const [barMode, setBarMode] = useState<"daily" | "monthly">("daily");
  const changeBarMode = (m: "daily" | "monthly") => {
    if (m === barMode) return;
    setBarMode(m);
    setParams(m === "monthly" ? MONTHLY_SI_BT : DEFAULT_SI_BT);
  };
  const [data, setData] = useState<{ si: TV[]; close: TV[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      getMetricSeries(ticker, metric, { slim: true }),
      getMetricSeries(ticker, "close", { slim: true }),
    ]).then(([si, close]) => { if (!cancelled) setData({ si, close }); })
      .catch((e) => { if (!cancelled) setError(String(e?.message ?? e)); });
    return () => { cancelled = true; };
  }, [ticker, metric]);

  const result = useMemo(() => {
    if (!data) return null;
    try {
      // Finished months only (F1): the month still forming is no month's reading yet (its "today" state is last month's).
      const days = (data.close as TV[]).slice(-60).map((p) => String(p.time));
      const sig = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.si as any, "monthly"), "monthly", days) as TV[]) : data.si;
      const px = barMode === "monthly" ? (finishedPeriods(downsampleSeries(data.close as any, "monthly"), "monthly", days) as TV[]) : data.close;
      return runSIVerdictBacktest(sig, px, params);
    } catch { return null; }
  }, [data, params, barMode]);

  const setNum = (key: keyof SIBtParams, v: number) => setParams(p => ({ ...p, [key]: v }));

  const exportCsv = () => {
    if (!result) return;
    const hs = params.horizons;
    const lines = [`date,state,si,pctile,trend,${hs.map(h => `fwd${h}${barMode === "monthly" ? "mo" : "d"}`).join(",")}`];
    for (const s of result.samples) {
      lines.push([
        s.date, s.state, s.si.toFixed(3), s.pctile.toFixed(1), s.trend.toFixed(3),
        ...hs.map(h => s.fwd[h] == null ? "" : (s.fwd[h] as number).toFixed(3)),
      ].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const el = document.createElement("a");
    el.href = url;
    el.download = `si-bt-${ticker}.csv`;
    el.click();
    URL.revokeObjectURL(url);
  };

  const num = (label: string, key: keyof SIBtParams, opts?: { step?: number; min?: number }) => (
    <div className="flex items-center gap-1">
      <span className="text-[10px] text-muted-foreground">{label}</span>
      <Input
        type="number"
        className="h-6 w-16 text-[10px] px-1.5"
        value={params[key] as number}
        step={opts?.step ?? 1}
        min={opts?.min ?? 0}
        onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= (opts?.min ?? 0)) setNum(key, v); }}
        data-testid={`si-bt-${key}`}
      />
    </div>
  );

  const verdictColor = result?.verdict.side === "LONG"
    ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 border-emerald-500/40"
    : result?.verdict.side === "SHORT"
      ? "bg-rose-500/15 text-rose-800 dark:text-rose-400 border-rose-500/40"
      : "bg-muted/40 text-muted-foreground border-border";

  // Horizon / window labels: bar-count params count MONTHS in monthly bar mode.
  const hl = (n: number) => barHorizon(n, barMode);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose} data-testid="si-bt-modal">
      <div className="w-[min(900px,94vw)] max-h-[86vh] overflow-auto bg-card border border-border rounded-md shadow-2xl p-3 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 flex-wrap">
          <FlaskConical className="w-4 h-4 text-primary" />
          <span className="text-sm font-bold">Short Interest Verdict Backtest — {ticker}{metric !== "Short Interest%" ? " · FINRA" : ""}</span>
          <span className="text-[10px] text-muted-foreground truncate max-w-[300px]">{name}</span>
          <Button variant="ghost" size="sm" className="h-6 w-6 p-0 ml-auto" onClick={onClose} data-testid="si-bt-close"><X className="w-3.5 h-3.5" /></Button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">bars</span>
            {(["daily", "monthly"] as const).map((m) => (
              <button
                key={m}
                className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${barMode === m ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                onClick={() => changeBarMode(m)}
                title={m === "monthly" ? "Calendar-month bars — windows/horizons count months" : "Daily bars"}
                data-testid={`si-bt-bars-${m}`}
              >
                {m === "daily" ? "D" : "M"}
              </button>
            ))}
          </div>
          {num("hi %ile", "hiPctile", { min: 50 })}
          {num("lo %ile", "loPctile", { min: 1 })}
          {num(barMode === "monthly" ? "trend (mo)" : "trend (d)", "trendLookback", { min: 1 })}
          {num("deadband pp", "deadband", { step: 0.05 })}
          {num(barMode === "monthly" ? "step (mo)" : "step (d)", "stepDays", { min: 1 })}
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">verdict horizon</span>
            <select
              className="h-6 text-[10px] px-1 rounded-md border border-input bg-background"
              value={params.primaryHorizon}
              onChange={(e) => setNum("primaryHorizon", Number(e.target.value))}
              data-testid="si-bt-horizon"
            >
              {params.horizons.map(h => <option key={h} value={h}>{hl(h)}</option>)}
            </select>
          </div>
          {result && (
            <Button variant="outline" size="sm" className="h-6 px-2 text-[10px] gap-1 ml-auto" onClick={exportCsv} data-testid="si-bt-csv">
              <Download className="w-3 h-3" /> CSV
            </Button>
          )}
        </div>

        {error && <div className="text-xs text-red-400">{error}</div>}
        {!data && !error && <div className="text-xs text-muted-foreground py-6 text-center">Loading history…</div>}
        {data && !result && <div className="text-xs text-muted-foreground py-6 text-center">Not enough shared SI/price history for these parameters.</div>}

        {result && (
          <>
            <div className={`rounded border px-3 py-2 flex items-center gap-3 flex-wrap ${verdictColor}`} data-testid="si-bt-verdict">
              <span className="text-sm font-bold">{result.verdict.side === "NONE" ? "NO EDGE" : result.verdict.side}</span>
              {result.today && (
                <span className="text-[11px]">
                  Today: <span className="font-semibold">{SI_STATE_LABELS[result.today.state].label}</span>
                  <span className="opacity-70"> — SI {result.today.si.toFixed(2)}% · {result.today.pctile.toFixed(0)}th %ile ({hl(params.pctileWindow)}) · Δ{hl(params.trendLookback)} {fmtSigned(result.today.trend)}pp</span>
                </span>
              )}
              {result.verdict.stats ? (
                <span className="text-[10px] font-mono opacity-90">
                  fwd {hl(params.primaryHorizon)}: median {fmtSigned(result.verdict.stats.median)}% · % up {result.verdict.stats.hitRate.toFixed(0)}% · n={result.verdict.stats.n}
                </span>
              ) : (
                <span className="text-[10px] opacity-70">too few historical samples of this state to judge</span>
              )}
              <span className="text-[9px] opacity-60 ml-auto">{SI_STATE_LABELS[result.today?.state ?? "mid"].thesis}</span>
            </div>

            <table className="w-full text-[10px]" data-testid="si-bt-table">
              <thead className="text-[9px] uppercase tracking-wider text-muted-foreground border-b border-border">
                <tr>
                  <th rowSpan={2} className="px-2 py-1 text-left align-bottom">State</th>
                  <th rowSpan={2} className="px-1 py-1 text-right align-bottom normal-case tracking-normal"><ColHead {...fsHead("datesInState")} align="right" /></th>
                  {params.horizons.map(h => (
                    <th key={h} colSpan={3} className="px-2 pt-1 text-center border-l border-border/40" data-testid={`si-bt-head-h${h}`}>Fwd {hl(h)}</th>
                  ))}
                </tr>
                <tr>
                  {params.horizons.map(h => (
                    <FwdSubHeads key={h} h={hl(h)} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {SI_STATES.map(st => (
                  <tr key={st} className={`border-b border-border/30 ${st === result.today?.state ? "bg-primary/10" : ""}`}>
                    <td className="px-2 py-1">
                      <span className="font-semibold">{SI_STATE_LABELS[st].label}</span>
                      <span className="text-muted-foreground dark:text-muted-foreground/85 ml-1 hidden sm:inline">{SI_STATE_LABELS[st].thesis}</span>
                    </td>
                    <td className="px-1 py-1 text-right font-mono text-muted-foreground">{result.counts[st]}</td>
                    {params.horizons.map(h => {
                      const s = result.states[st][h];
                      const b = result.baseline[h];
                      return (
                        s ? (
                          <Fragment key={h}>
                            <td className="pl-2 pr-1 py-1 text-right font-mono border-l border-border/40">
                              <span className={s.median >= 0 ? "text-emerald-400" : "text-rose-400"}>{fmtSigned(s.median)}%</span>
                              {b && <span className="text-muted-foreground dark:text-muted-foreground/85" title="Median minus the all-dates median, pp"> ({fmtSigned(s.median - b.median, 1)})</span>}
                            </td>
                            <td className="px-1 py-1 text-right font-mono text-muted-foreground">{s.hitRate.toFixed(0)}%</td>
                            <td className="pl-1 pr-2 py-1 text-right font-mono text-muted-foreground">{s.tStat != null ? s.tStat.toFixed(1) : "—"}</td>
                          </Fragment>
                        ) : <td key={h} colSpan={3} className="px-2 py-1 text-center font-mono text-muted-foreground dark:text-muted-foreground/85 border-l border-border/40">—</td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <td className="px-2 py-1 font-semibold text-muted-foreground">Baseline (all samples)</td>
                  <td className="px-1 py-1 text-right font-mono text-muted-foreground">{result.sampled}</td>
                  {params.horizons.map(h => {
                    const b = result.baseline[h];
                    return (
                      b ? (
                        <Fragment key={h}>
                          <td className="pl-2 pr-1 py-1 text-right font-mono text-muted-foreground border-l border-border/40">{fmtSigned(b.median)}%</td>
                          <td className="px-1 py-1 text-right font-mono text-muted-foreground">{b.hitRate.toFixed(0)}%</td>
                          <td className="pl-1 pr-2 py-1" />
                        </Fragment>
                      ) : <td key={h} colSpan={3} className="px-2 py-1 text-center font-mono text-muted-foreground border-l border-border/40">—</td>
                    );
                  })}
                </tr>
              </tbody>
            </table>

            <div className="rounded border border-border/60 bg-background/60 px-2.5 py-2 space-y-1" data-testid="si-bt-corr">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-cyan-300">ΔSI-follow correlation</div>
              <div className="flex items-center gap-4 flex-wrap text-[10px] font-mono">
                {params.horizons.map(h => {
                  const c = result.deltaFollowCorr[h];
                  return (
                    <span key={h}>
                      <span className="text-muted-foreground uppercase">{hl(h)} </span>
                      {c ? (
                        <span className={c.r >= 0 ? "text-emerald-400" : "text-rose-400"}>r = {fmtSigned(c.r)} <span className="text-muted-foreground">n={c.n}</span></span>
                      ) : <span className="text-muted-foreground">—</span>}
                    </span>
                  );
                })}
              </div>
              <div className="text-[9px] text-muted-foreground">
                Pearson corr of the trailing {hl(params.trendLookback)} SI change vs the forward return. Persistently negative ⇒
                rising short interest actually precedes weakness in this name; near zero ⇒ SI changes carry no forward signal here.
              </div>
            </div>

            <p className="text-[9px] text-muted-foreground">
              Walk-forward: each sample's state uses only trailing data — SI percentile vs the prior {params.pctileWindow} obs
              (as-of, no lookahead) and the trailing {hl(params.trendLookback)} change — with fixed rules, sampled every{" "}
              {hl(params.stepDays)}; samples without a full forward window are dropped. Returns are log-% of close. SI is
              step-held between exchange reports. Adjacent samples' forward windows overlap, so the t-stats are adjusted for
              that overlap (Newey–West) rather than treating every sample as independent.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** Median · % up · t-stat sub-headers under one "Fwd {h}" group (lib/forwardStatsColumns). */
function FwdSubHeads({ h }: { h: string }) {
  return (
    <>
      <th className="pl-2 pr-1 pb-1 text-right font-normal normal-case tracking-normal border-l border-border/40"><ColHead {...fsHead("median_vsAll", { h })} col={`median_vsAll-${h}`} align="right" /></th>
      <th className="px-1 pb-1 text-right font-normal normal-case tracking-normal"><ColHead {...fsHead("pUp", { h })} col={`pUp-${h}`} align="right" /></th>
      <th className="pl-1 pr-2 pb-1 text-right font-normal normal-case tracking-normal"><ColHead {...fsHead("tStat", { h })} col={`tStat-${h}`} align="right" /></th>
    </>
  );
}
