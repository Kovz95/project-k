// Trend Template › Technical Strength Rank: one 0–100 score per stock from the
// Trend Template (D + W), relative strength, MA slope state (D + W) and how many
// timeframes are up — plus a month-end walk-forward test of the composite and of
// each component alone. Kernel lib/strengthRank.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { HintTh, RankCorrTable } from "@/components/ValidateTable";
import type { Hint } from "@/lib/hints/types";
import { createSweepPool } from "@/lib/sweepPool";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { COMPONENTS, computeStrength, scoreGroup, validateStrength, type CompKey, type StrBars, type StrTicker } from "@/lib/strengthRank";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";

const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" | "center" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`str-col-${col}`} />;

async function loadBars(t: string): Promise<StrBars | null> {
  const r = await fetchTickerOHLCV(t);
  const n = r.dates.length;
  if (n < 300) return null;
  const ok = (a: number[] | undefined) => !!a && a.length === n && a.some((x) => Number.isFinite(x) && x > 0);
  const raw = ok(r.closes) ? r.closes : r.adjCloses, adj = ok(r.adjCloses) ? r.adjCloses : raw;
  // Highs / lows scaled onto the adjusted close so the 52-week range matches the MAs.
  const k = (i: number) => (raw[i] > 0 ? adj[i] / raw[i] : 1);
  return {
    ticker: t, dates: r.dates, closes: adj,
    highs: ok(r.highs) ? r.highs.map((v, i) => v * k(i)) : adj, lows: ok(r.lows) ? r.lows.map((v, i) => v * k(i)) : adj,
  };
}

export function StrengthRankPanel({ tickers }: { tickers: string[] }) {
  const [open, setOpen] = useState(false);
  useExpandedSync("strength-rank", open, setOpen);
  const [h, setH] = useState(21);
  const [years, setYears] = useState(5);
  const [enabled, setEnabled] = useState<CompKey[]>(COMPONENTS.map((c) => c.k));
  const [res, setRes] = useState<{ key: string; rows: StrTicker[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const cancel = useRef(false);
  usePublishRankSettings("strength", { enabled }, "Trend Template");
  const runKey = `${tickers.join(",")}|${h}|${years}`;
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setBusy(true); setErr(""); setProgress([0, tickers.length]);
    const t0 = performance.now();
    const pool = createSweepPool(() => new Worker(new URL("../workers/strengthRank.worker.ts", import.meta.url), { type: "module" }));
    const out: StrTicker[] = [], missing: string[] = []; const queue = [...tickers]; let done = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 4), queue.length) }, async () => {
        while (queue.length && !cancel.current) {
          const t = queue.shift()!;
          try {
            const b = await loadBars(t);
            const r = b && !cancel.current ? await pool.run<StrTicker | null>({ type: "run", payload: { bars: b, h, years } }, async () => computeStrength(b, h, years)) : null;
            if (r) out.push(r); else missing.push(t);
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
    const sc = scoreGroup(current.rows.map((r) => r.now), enabled);
    return sc.map((s, i) => ({ ...s, ticker: current.rows[i].ticker })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  }, [current, enabled]);
  // Chart says: each ranked name's own-chart up / down (absolute; the score is relative) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => ranked.map((r) => r.ticker), [ranked]));
  const val = useMemo(() => (current ? validateStrength(current.rows, enabled, h) : null), [current, enabled, h]);
  const comp = val?.tests.find((x) => x.k === "score");
  const rsT = val?.tests.find((x) => x.k === "rs");
  const verdict = !comp || comp.t == null ? "Not enough month-ends to judge."
    : comp.t >= 2 ? `Higher-scored stocks did better: composite IC t ${comp.t.toFixed(2)}, top-minus-bottom third ${pct(comp.tmb)} per ${h} bars (t ${f2(comp.tmbT)}).${rsT?.t != null && rsT.t >= comp.t ? " Relative strength alone did at least as well." : ""}`
    : comp.t <= -2 ? `Higher-scored stocks did WORSE (composite IC t ${comp.t.toFixed(2)}): strength mean-reverted over ${h} bars on this scope.`
    : `The strength score didn't predict the next ${h} bars (composite IC t ${comp.t.toFixed(2)}).`;
  const csv = () => {
    const head = ["rank", "ticker", "score", "chart_says", "tt_daily", "tt_weekly", "rs_pct", "slope_d", "slope_w", "timeframes_up"];
    const lines = ranked.map((r, i) => [r.score == null ? "" : i + 1, r.ticker, r.score?.toFixed(1) ?? "", `"${directionCsv(dirOf(r.ticker))}"`, r.p.ttD ?? "", r.p.ttW ?? "", r.rsPct?.toFixed(0) ?? "", r.p.slopeD, r.p.slopeW, r.p.mtf ?? ""].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = "technical_strength_rank.csv"; a.click();
  };
  const slope = (v: 1 | -1 | 0) => (v > 0 ? <span className="text-emerald-400">▲</span> : v < 0 ? <span className="text-rose-400">▼</span> : <span className="text-muted-foreground">—</span>);
  const tone = (s: number | null) => (s == null ? "text-muted-foreground" : s >= 70 ? "text-emerald-400" : s <= 30 ? "text-rose-400" : "");

  return (
    <div className="mx-3 my-2 border border-border rounded" data-testid="str-section">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-1 px-2 py-1 text-[11px] font-bold text-left hover:bg-muted/40" data-testid="str-toggle" title="Rank every name in scope by one technical-strength score">
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />} Technical Strength Rank
        <span className="font-normal text-[10px] text-muted-foreground">— Trend Template, relative strength, MA slope and timeframe agreement in one 0–100 score</span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-2" data-testid="str-panel">
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            <span>components</span>
            {COMPONENTS.map((c) => (
              <label key={c.k} className="flex items-center gap-0.5 cursor-pointer" title={`${c.hint} Weight ${c.weight}.`}>
                <input type="checkbox" checked={enabled.includes(c.k)} onChange={(e) => setEnabled((x) => (e.target.checked ? [...x, c.k] : x.filter((k) => k !== c.k)))} data-testid={`str-comp-${c.k}`} />{c.label} <span className="opacity-60">{c.weight}</span>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
            <label className="flex items-center gap-1" title="Forward horizon Validate tests against">validate horizon
              <select value={h} onChange={(e) => setH(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="str-h">
                {[5, 10, 21, 42, 63, 126].map((x) => <option key={x} value={x}>{x} bars</option>)}
              </select></label>
            <label className="flex items-center gap-1" title="Years of month-ends Validate covers">years
              <select value={years} onChange={(e) => setYears(+e.target.value)} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="str-years">
                {[3, 5, 8, 10].map((x) => <option key={x} value={x}>{x}</option>)}
              </select></label>
            {busy ? (
              <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => { cancel.current = true; }} data-testid="str-cancel"><Square className="w-3 h-3" /> Cancel</Button>
            ) : (
              <Button size="sm" className="h-6 text-[10px] gap-1" disabled={!tickers.length || !enabled.length} onClick={() => void run()} data-testid="str-run"><Play className="w-3 h-3" /> Rank {tickers.length} names</Button>
            )}
            {busy && <span className="inline-flex items-center gap-1" data-testid="str-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]}</span>}
            {current && <span data-testid="str-read">{current.rows.length} scored{current.missing.length ? ` · ${current.missing.length} without enough history` : ""} · {(current.ms / 1000).toFixed(0)}s</span>}
            {current && <Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="str-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>}
          </div>
          {err && <div className="text-[11px] text-rose-400">{err}</div>}
          {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}
          {current && (
            <>
              <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
                <table className="text-[11px] font-mono w-full" data-testid="str-table">
                  <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                    {th("rank", "Rank", "Position by strength score.")}{th("ticker", "Ticker", "The stock.", "left")}
                    {th("score", "Strength score (0–100)", "Weighted composite of the enabled components, 0–100. Higher = technically stronger.")}
                    {th("chart", DIRECTION_HEADER, directionHint(), "left")}
                    {th("tt-d", "Trend Template daily (of 7)", "Minervini Trend Template criteria C1–C7 met on daily bars.")}
                    {th("tt-w", "Trend Template weekly (of 7)", "Minervini Trend Template criteria C1–C7 met on weekly bars.")}
                    {th("rs", "RS %ile", "Relative-strength percentile within this scope (weighted 3/6/9/12-month return). 100 = strongest.")}
                    {th("slope-d", "EMA50 slope (D)", "Daily EMA50 slope state: ▲ rising, ▼ falling (Schmitt-trigger, so small wiggles don't flip it).", "center")}
                    {th("slope-w", "EMA10 slope (W)", "Weekly EMA10 slope state: ▲ rising, ▼ falling (Schmitt-trigger).", "center")}
                    {th("tf-up", "Timeframes up (of 3)", "Of daily / weekly / monthly, how many close above a rising MA.")}<th />
                  </tr></thead>
                  <tbody>
                    {ranked.map((r, i) => (
                      <tr key={r.ticker} className="border-t border-border/30 hover:bg-accent/20" data-testid={`str-row-${r.ticker}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{r.score == null ? "—" : i + 1}</td>
                        <td className="px-1.5 font-bold">{r.ticker}</td>
                        <td className={`px-1.5 text-right font-semibold ${tone(r.score)}`}>{r.score == null ? "—" : r.score.toFixed(0)}</td>
                        <td className="px-1.5 text-left font-sans"><DirectionBadge cell={dirOf(r.ticker)} testId={`str-chart-says-${r.ticker}`} /></td>
                        <td className="px-1.5 text-right">{r.p.ttD ?? "—"}/7</td>
                        <td className="px-1.5 text-right">{r.p.ttW ?? "—"}/7</td>
                        <td className="px-1.5 text-right">{r.rsPct == null ? "—" : r.rsPct.toFixed(0)}</td>
                        <td className="px-1.5 text-center">{slope(r.p.slopeD)}</td>
                        <td className="px-1.5 text-center">{slope(r.p.slopeW)}</td>
                        <td className="px-1.5 text-right">{r.p.mtf ?? "—"}/3</td>
                        <td className="px-1"><OpenInChartsButton ticker={r.ticker} source="Trend Template · Strength Rank" testId={`str-chart-${i}`} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {val && (
                <div className="border border-border/40 rounded p-2 space-y-1" data-testid="str-validate">
                  <div className="text-[10px] text-muted-foreground"><span className="font-semibold text-foreground text-[11px]">Validate</span> — at each month-end over {years}y, every component was read from bars up to that date (completed weekly/monthly bars only) and RS ranked across the scope that day; the outcome is the next {h}-bar return. {val.decisions.toLocaleString()} stock-months · {val.months} month-ends.</div>
                  <div className="text-[11px]" data-testid="str-val-verdict"><b>{verdict}</b></div>
                  <RankCorrTable testId="str-val-table" rowHeader={{ label: "Score", hint: "The composite, then each component alone, scored the same way." }}
                    horizons={[`${h} bars`]} horizonInHeader stats={["ic", "icT", "spread", "spreadT"]} bucket="third"
                    rows={val.tests.map((x) => ({
                      testId: `str-val-${x.k}`, bold: x.k === "score",
                      label: x.k === "score" ? "Composite" : COMPONENTS.find((c) => c.k === x.k)!.label + " alone",
                      cells: [{ ic: x.ic, icT: x.t, spread: x.tmb, spreadT: x.tmbT }],
                    }))} />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
