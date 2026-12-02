// Universal Screener › Live Signal Rank: stocks with a live signal today from a
// strategy that held up walk-forward on that stock, ranked by that record.
// Kernel lib/signalRank (walk-forward + Validate), per-stock compute
// lib/signalRankRun in workers/signalRank.worker.ts.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { HintTh, ValidateTable } from "@/components/ValidateTable";
import { GH } from "@/lib/columns/glossary";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import { createSweepPool } from "@/lib/sweepPool";
import { buildSingleBundle, resampleBundle } from "@/lib/universalSweep";
import { holidayCalendarFor } from "@shared/usMarketCalendar";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { SR_DEFAULTS, SR_RANK_BY, srScore, validateSignalRank, type SRCfg, type SRRankBy, type SRTicker } from "@/lib/signalRank";
import { computeTicker, srSignalIds } from "@/lib/signalRankRun";

const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
/** Horizons in calendar time (trading days; a weekly run counts them in weeks). */
const SR_H_LABEL: Record<number, string> = { 5: "1 week", 10: "2 weeks", 21: "1 month", 42: "2 months", 63: "3 months" };
const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");

export function SignalRankPanel({ tickers, minYears, enabledSignalIds, sweepBarMode = "daily" }: {
  tickers: string[];
  minYears: number;
  /** The sweep's Bars setting: the rank has its own (daily / weekly), and says so when they differ
   *  (so the two views aren't read as the same bars). */
  sweepBarMode?: "daily" | "weekly" | "monthly";
  /** The screener's enabled signals; the rank uses the audited price/volume ones among them. */
  enabledSignalIds: string[];
}) {
  const [cfg, setCfg] = useState<SRCfg>(SR_DEFAULTS);
  const [by, setBy] = useState<SRRankBy>("expected");
  const [minRec, setMinRec] = useState(6);
  const [years, setYears] = useState(5);
  const [res, setRes] = useState<{ key: string; rows: SRTicker[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useExpandedSync("signal-rank", open, setOpen);
  const cancel = useRef(false);
  const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`sr-col-${col}`} />;

  const ids = useMemo(() => { const ok = new Set(srSignalIds(true)); return enabledSignalIds.filter((id) => ok.has(id)); }, [enabledSignalIds]);
  const runKey = `${tickers.join(",")}|${JSON.stringify(cfg)}|${ids.join(",")}|${minYears}`;
  usePublishRankSettings("signal", { cfg, by, minRec, ids }, "Universal Screener");
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setBusy(true); setErr(""); setProgress([0, tickers.length]);
    const t0 = performance.now();
    const pool = createSweepPool(() => new Worker(new URL("../workers/signalRank.worker.ts", import.meta.url), { type: "module" }));
    const out: SRTicker[] = [], missing: string[] = []; const queue = [...tickers]; let done = 0;
    const minBars = Math.max(504, Math.round(minYears * 252));
    try {
      await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 4), queue.length) }, async () => {
        while (queue.length && !cancel.current) {
          const t = queue.shift()!;
          try {
            const b0 = await buildSingleBundle(t, minBars, []);
            // Weekly: completed weeks only (the forming week is dropped), as the sweep's weekly bars.
            const b = b0 && cfg.bars === "weekly" ? resampleBundle(b0, "weekly", holidayCalendarFor(t)) : b0;
            if (b && !cancel.current) { const r = await pool.run<SRTicker>({ type: "run", payload: { bundle: b, cfg, signalIds: ids } }, async () => computeTicker(b, cfg, ids)); if (r) out.push(r); else missing.push(t); }
            else if (!b) missing.push(t);
          } catch { missing.push(t); }
          setProgress([++done, tickers.length]);
        }
      }));
    } catch (e: any) { setErr(e?.message ?? "Run failed"); }
    finally { pool.terminate(); setBusy(false); }
    if (!cancel.current) setRes({ key: runKey, rows: out, missing, ms: performance.now() - t0 });
  };

  const ranked = useMemo(() => {
    if (!current) return [];
    return current.rows.filter((r) => r.now.pick).map((r) => ({ r, s: srScore(r.now.rec, r.now.pick, by, minRec) }))
      .sort((a, b) => (b.s ?? -Infinity) - (a.s ?? -Infinity) || (b.r.now.pick!.t - a.r.now.pick!.t));
  }, [current, by, minRec]);
  const val = useMemo(() => (current ? validateSignalRank(current.rows, { by, minRec, years, h: cfg.h }) : null), [current, by, minRec, years, cfg.h]);
  const scoredN = ranked.filter((x) => x.s != null).length;
  // Chart says: each stock's own-chart up/down (absolute; the list is ranked by the signal record) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => ranked.map((x) => x.r.ticker), [ranked]));

  const verdict = !val ? "" : val.ic.t == null ? "Too few stocks with live picks per month-end to judge."
    : val.ic.t >= 2 ? `The walk-forward record ranks the live signals: IC t ${val.ic.t.toFixed(2)}, top-minus-bottom ${pct(val.tmb.mean)} per pick (t ${f2(val.tmb.t)}).`
    : `The walk-forward record doesn't rank which live signals pay (IC t ${val.ic.t.toFixed(2)}).${(val.all.t ?? 0) >= 2 ? ` Acting on every pick did pay (${pct(val.all.mean)}, t ${f2(val.all.t)}).` : (val.all.t ?? 0) <= -2 ? ` Acting on every pick LOST money (${pct(val.all.mean)}, t ${f2(val.all.t)}).` : ` Acting on every pick was about flat (${pct(val.all.mean)}, t ${f2(val.all.t)}).`}`;
  const csv = () => {
    const head = ["rank", "ticker", "signal", "dir", "last_fired", "train_trades", "train_mean_pct", "train_t", "wf_picks", "wf_mean_pct", "wf_expected_pct", "wf_hit_pct", "wf_t", "score", "chart_says"];
    const lines = ranked.map((x, i) => { const p = x.r.now.pick!, w = x.r.now.rec; return [x.s == null ? "" : i + 1, x.r.ticker, `"${p.label}"`, p.dir > 0 ? "long" : "short", x.r.now.lastSignalDate, p.n, p.mean.toFixed(3), p.t.toFixed(2), w.n, w.mean?.toFixed(3) ?? "", w.mean != null ? ((w.mean * w.n) / (w.n + 3)).toFixed(3) : "", w.hit?.toFixed(1) ?? "", w.t?.toFixed(2) ?? "", x.s?.toFixed(4) ?? "", `"${directionCsv(dirOf(x.r.ticker))}"`].join(","); });
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `live_signal_rank${cfg.bars === "weekly" ? "_weekly" : ""}.csv`; a.click();
  };
  const num = (k: keyof SRCfg, step: number, min: number, max: number) => (
    <Input type="number" step={step} min={min} max={max} defaultValue={cfg[k]} onChange={(e) => { const v = +e.target.value; if (e.target.value !== "" && Number.isFinite(v)) setCfg((c) => ({ ...c, [k]: Math.max(min, Math.min(max, v)) })); }} className="h-6 w-14 text-[11px]" data-testid={`sr-${k}`} />
  );

  return (
    <div className="flex-1 overflow-auto p-3 space-y-2" data-testid="sr-panel">
      {sweepBarMode !== (cfg.bars ?? "daily") && (
        <div className="text-[11px] text-amber-300 dark:text-amber-300/90" data-testid="sr-daily-note">
          Live Signal Rank runs on <b>{cfg.bars ?? "daily"}</b> bars (its own Bars setting{sweepBarMode === "monthly" ? "; monthly isn't offered here" : ""}); the sweep is on {sweepBarMode} bars.
        </div>
      )}
      <div className="text-[11px] text-muted-foreground">
        At every month-end, each stock's <b>live</b> signals (fired within the last {cfg.liveBars} trading days) are scored on the trades that had <b>finished by then</b>; the best one is that month's pick.
        A stock's <b>walk-forward record</b> is how its past picks did over the next {SR_H_LABEL[cfg.h] ?? `${cfg.h} days`}. Today's list: stocks with a live pick, ranked by that record — the optimizer question, asked without hindsight.
        {cfg.bars === "weekly" ? " Weekly: signals and returns on completed weekly bars (day windows converted to weeks)." : ""}
      </div>
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <Hinted id="sr-bars"><span className="inline-flex rounded border border-border overflow-hidden" data-testid="sr-bars">
          {(["daily", "weekly"] as const).map((f) => (
            <button key={f} type="button" onClick={() => setCfg((c) => ({ ...c, bars: f === "daily" ? undefined : f }))} data-testid={`sr-bars-${f}`}
              className={`px-2 h-6 ${(cfg.bars ?? "daily") === f ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`}>{f === "daily" ? "D" : "W"}</button>
          ))}
        </span></Hinted>
        <Hinted id="sr-h"><label className="flex items-center gap-1">horizon
          <select value={cfg.h} onChange={(e) => setCfg((c) => ({ ...c, h: +e.target.value }))} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="sr-h">
            {[5, 10, 21, 42, 63].map((h) => <option key={h} value={h}>{SR_H_LABEL[h]}</option>)}
          </select></label></Hinted>
        <Hinted id="sr-liveBars"><label className="flex items-center gap-1">live within {num("liveBars", 1, 1, 21)} trading days</label></Hinted>
        <Hinted id="sr-minOcc"><label className="flex items-center gap-1">min training trades {num("minOcc", 1, 3, 100)}</label></Hinted>
        <Hinted id="sr-maxPerYear"><label className="flex items-center gap-1">max events/yr {num("maxPerYear", 2, 2, 250)}</label></Hinted>
        <Hinted id="sr-minT"><label className="flex items-center gap-1">min training t {num("minT", 0.25, 0, 5)}</label></Hinted>
        <Hinted id="sr-min-rec"><label className="flex items-center gap-1">min WF picks
          <Input type="number" min={1} max={60} defaultValue={minRec} onChange={(e) => { const v = Math.round(+e.target.value); if (v >= 1) setMinRec(v); }} className="h-6 w-12 text-[11px]" data-testid="sr-min-rec" /></label></Hinted>
        <Hinted id="sr-by"><label className="flex items-center gap-1">rank by
          <select value={by} onChange={(e) => setBy(e.target.value as SRRankBy)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="sr-by">
            {SR_RANK_BY.map((b) => <option key={b.v} value={b.v} title={b.hint}>{b.label}</option>)}
          </select></label></Hinted>
        {busy ? (
          <Hinted id="sr-cancel"><Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => { cancel.current = true; }} data-testid="sr-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="sr-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!tickers.length || !ids.length} onClick={() => void run()} data-testid="sr-run"><Play className="w-3 h-3" /> Rank {tickers.length} stocks</Button></Hinted>
        )}
        {busy && <span className="inline-flex items-center gap-1" data-testid="sr-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]}</span>}
        <span>{ids.length} signals (the screener's enabled technical/event signals)</span>
        {current && <Hinted id="sr-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="sr-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}

      {current && (
        <>
          <div className="text-[10px] text-muted-foreground" data-testid="sr-read">
            {current.rows.length} stocks scanned{current.missing.length ? ` (${current.missing.length} without enough history)` : ""} · <b className="text-foreground">{ranked.length} with a live pick today</b>, {scoredN} with ≥ {minRec} walk-forward picks · {(current.ms / 1000).toFixed(0)}s
          </div>
          <div className="overflow-auto max-h-[480px] border border-border/40 rounded">
            <table className="text-[11px] font-mono w-full" data-testid="sr-table">
              <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                {th("rank", "Rank", { does: "Position by the rank-by stat.", read: "— = not scored (fewer past picks than the minimum)." })}
                {th("ticker", "Ticker", "The stock.", "left")}
                {th("signal", "Live signal (pick)", "The signal setting picked for this stock today: the best-scoring live signal on trades finished so far.", "left")}
                {th("side", "Side", "Long or Short: the direction the picked signal calls.", "left")}
                {th("fired", "Last fired", "Date the picked signal last triggered.")}
                {th("train-n", "Training trades", GH.sampleSize("finished in-sample trades of the picked signal"))}
                {th("train-mean", `Training avg ${cfg.h} bars %`, `Mean in-sample trade return over the ${cfg.h}-bar horizon.`)}
                {th("train-t", "Training t", { does: "In-sample t-stat of the picked signal's trades.", read: "What an optimizer ranks by; inflated by the search over settings." })}
                {th("wf-picks", "Past picks", GH.sampleSize("finished past month-end walk-forward picks for this stock"))}
                {th("wf-mean", `Past picks avg ${cfg.h} bars %`, `Mean ${cfg.h}-bar return of this stock's past walk-forward picks.`)}
                {th("wf-exp", "Expected (shrunk) %", { does: "Past-picks avg × n ÷ (n + 3).", read: "Shrunk toward 0 when there are few past picks." })}
                {th("wf-hit", "Past picks % up", "Share of past picks that made money over the horizon (in the pick's direction).")}
                {th("wf-t", "Past picks t", GH.tStat("past picks' returns"))}
                {th("chart-says", DIRECTION_HEADER, directionHint(), "left")}
                <th />
              </tr></thead>
              <tbody>
                {ranked.length === 0 && <tr><td colSpan={15} className="px-2 py-2 text-muted-foreground">No stock has a qualifying live signal today.</td></tr>}
                {ranked.map((x, i) => {
                  const p = x.r.now.pick!, w = x.r.now.rec, isOpen = open === x.r.ticker;
                  return (
                    <Fragment key={x.r.ticker}>
                      <tr className={`border-t border-border/30 hover:bg-accent/20 cursor-pointer ${x.s == null ? "opacity-50" : ""}`} onClick={() => setOpen(isOpen ? null : x.r.ticker)} data-testid={`sr-row-${x.r.ticker}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{x.s == null ? "—" : i + 1}</td>
                        <td className="px-1.5 font-bold whitespace-nowrap"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{x.r.ticker}</span></td>
                        <td className="px-1.5 max-w-[280px] truncate" title={p.label}>{p.label}</td>
                        <td className={`px-1.5 ${p.dir > 0 ? "text-emerald-400" : "text-rose-400"}`}>{p.dir > 0 ? "Long" : "Short"}</td>
                        <td className="px-1.5 text-right text-muted-foreground">{x.r.now.lastSignalDate}</td>
                        <td className="px-1.5 text-right">{p.n}</td>
                        <td className={`px-1.5 text-right ${tone(p.mean)}`}>{pct(p.mean)}</td>
                        <td className="px-1.5 text-right">{p.t.toFixed(2)}</td>
                        <td className="px-1.5 text-right">{w.n}</td>
                        <td className={`px-1.5 text-right ${tone(w.mean)}`}>{pct(w.mean)}</td>
                        <td className={`px-1.5 text-right font-semibold ${tone(w.mean)}`}>{w.mean == null ? "—" : pct((w.mean * w.n) / (w.n + 3))}</td>
                        <td className="px-1.5 text-right">{w.hit == null ? "—" : `${w.hit.toFixed(0)}%`}</td>
                        <td className={`px-1.5 text-right ${w.t != null && Math.abs(w.t) >= 2 ? "font-bold" : ""}`}>{f2(w.t)}</td>
                        <td className="px-1.5" onClick={(e) => e.stopPropagation()}><DirectionBadge cell={dirOf(x.r.ticker)} testId={`sr-chart-says-${x.r.ticker}`} /></td>
                        <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={x.r.ticker} source="Universal · Live Signal Rank" testId={`sr-chart-${i}`} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-card/40"><td colSpan={15} className="px-6 py-1.5" data-testid={`sr-detail-${x.r.ticker}`}>
                          <div className="text-[10px] text-muted-foreground mb-1">Last {x.r.now.recent.length} month-end picks for {x.r.ticker} and what followed over {cfg.h} bars ({x.r.cands} signal settings with ≥ {cfg.minOcc} events):</div>
                          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[10px]">
                            {x.r.now.recent.map((q) => <span key={q.date}><span className="text-muted-foreground">{q.date}</span> {q.dir > 0 ? "L" : "S"} {q.label} <span className={tone(q.fwd)}>{q.fwd == null ? "open" : pct(q.fwd)}</span></span>)}
                          </div>
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {val && (
            <div className="border border-border/40 rounded p-2 space-y-1" data-testid="sr-validate">
              <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
                <span className="font-semibold text-foreground text-[11px]">Validate</span>
                <span>at each month-end, stocks with a live pick and ≥ {minRec} finished past picks get this score; the outcome is the pick's next {cfg.h}-bar return</span>
                <Hinted id="sr-val-years"><label className="flex items-center gap-1">years
                  <Input type="number" min={2} max={20} defaultValue={years} onChange={(e) => { const v = Math.round(+e.target.value); if (v >= 2) setYears(v); }} className="h-6 w-12 text-[11px]" data-testid="sr-val-years" /></label></Hinted>
              </div>
              <div className="text-[11px]" data-testid="sr-val-verdict"><b>{verdict}</b> <span className="text-muted-foreground">{val.decisions.toLocaleString()} stock-month decisions · {val.months.length} month-ends</span></div>
              <ValidateTable testId="sr-val-table" whatLabel="What it is" rows={[
                { testId: "sr-val-ic", test: "Past-record rank corr.", unit: "corr", mean: val.ic.mean, t: val.ic.t, what: "rank correlation of the score with the pick's realised return, across that month's stocks" },
                { testId: "sr-val-tmb", test: "Top − bottom half", unit: "%", unitNote: "per pick", mean: val.tmb.mean, t: val.tmb.t, what: "return of the better-scored half minus the worse half, per pick" },
                { testId: "sr-val-all", test: "Act on every pick", unit: "%", unitNote: "per pick", mean: val.all.mean, t: val.all.t, what: <>control: does picking the best live signal pay at all? (positive in {f2(val.all.hit, 0)}% of months)</> },
                { testId: "sr-val-is", test: "Training-t rank corr.", unit: "corr", mean: val.icIS.mean, t: val.icIS.t, what: "control: ranking by the picked signal's own training t, as an optimizer would" },
              ]} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
