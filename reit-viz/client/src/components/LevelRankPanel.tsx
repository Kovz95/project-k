// Levels & Trendlines › Level Proximity Rank: every stock's nearest key support
// below and resistance above (S/R, trendlines, Fibonacci, open gaps), in ATRs,
// ranked by closeness — plus a month-end walk-forward test of whether being
// near a level predicted anything. Kernel lib/levelRank, detection lib/levelRankRun.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { HintTh, RankCorrTable } from "@/components/ValidateTable";
import type { Hint } from "@/lib/hints/types";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { DirectionBadge, DIRECTION_HEADER, directionHint, directionCsv } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";
import { createSweepPool } from "@/lib/sweepPool";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { usePublishRankSettings } from "@/lib/rankSettings";
import { LEVEL_KINDS, LR_DEFAULTS, LR_TESTS, lrBars, validateLevels, type LevelKind, type LRCfg, type LRList, type LRTicker, type Side } from "@/lib/levelRank";
import { computeLevelTicker, type LRBars } from "@/lib/levelRankRun";

const pct = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const f2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const KIND_SHORT: Record<LevelKind, string> = { sr: "S/R", trendline: "TL", fib: "Fib", gap: "Gap" };
const th = (col: string, label: string, hint: Hint | string, align: "left" | "right" = "right") => <HintTh col={col} label={label} hint={hint} align={align} hintId={`lr-col-${col}`} />;
/** Validate horizons in calendar time (trading days; weekly runs count them in weeks). */
const HORIZON_LABEL: Record<number, string> = { 5: "1 week", 10: "2 weeks", 21: "1 month", 42: "2 months", 63: "3 months" };
const kindsOf = (s: Side | null) => (s ? [...new Set(s.confluence.map((l) => KIND_SHORT[l.kind]))].join("+") : "");

async function loadBars(t: string): Promise<LRBars | null> {
  const r = await fetchTickerOHLCV(t);
  const n = r.dates.length;
  if (n < 300) return null;
  const ok = (a: number[] | undefined) => !!a && a.length === n && a.some((x) => Number.isFinite(x) && x > 0);
  const closes = ok(r.closes) ? r.closes : r.adjCloses;
  return {
    ticker: t, dates: r.dates, closes,
    opens: ok(r.opens) ? r.opens : closes, highs: ok(r.highs) ? r.highs : closes, lows: ok(r.lows) ? r.lows : closes,
    adj: ok(r.adjCloses) ? r.adjCloses : closes,
  };
}

export function LevelRankPanel({ tickers }: { tickers: string[] }) {
  const [cfg, setCfg] = useState<LRCfg>(LR_DEFAULTS);
  const [list, setList] = useState<LRList>("support");
  const [maxAtr, setMaxAtr] = useState<number | null>(null);
  const [res, setRes] = useState<{ key: string; rows: LRTicker[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useExpandedSync("level-rank", open, setOpen);
  const cancel = useRef(false);
  usePublishRankSettings("level", { cfg }, "Levels");
  const runKey = `${tickers.join(",")}|${JSON.stringify(cfg)}`;
  const current = res && res.key === runKey ? res : null;

  const run = async () => {
    cancel.current = false; setBusy(true); setErr(""); setProgress([0, tickers.length]);
    const t0 = performance.now();
    const pool = createSweepPool(() => new Worker(new URL("../workers/levelRank.worker.ts", import.meta.url), { type: "module" }));
    const out: LRTicker[] = [], missing: string[] = []; const queue = [...tickers]; let done = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 4), queue.length) }, async () => {
        while (queue.length && !cancel.current) {
          const t = queue.shift()!;
          try {
            const b = await loadBars(t);
            const r = b && !cancel.current ? await pool.run<LRTicker | null>({ type: "run", payload: { bars: b, cfg } }, async () => computeLevelTicker(b, cfg)) : null;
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
    const side = (r: LRTicker) => (list === "support" ? r.now.sup : r.now.res);
    return current.rows.filter((r) => side(r) && (maxAtr == null || side(r)!.distAtr <= maxAtr))
      .sort((a, b) => side(a)!.distAtr - side(b)!.distAtr);
  }, [current, list, maxAtr]);
  const weekly = cfg.bars === "weekly";
  const hLabel = HORIZON_LABEL[cfg.h] ?? `${cfg.h}d`;
  const val = useMemo(() => (current ? validateLevels(current.rows, lrBars(cfg.h, cfg), cfg.confluenceAtr) : null), [current, cfg.h, cfg.bars, cfg.confluenceAtr]);
  // Chart says: each stock's own-chart up/down (absolute; the list is relative) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => current?.rows.map((r) => r.ticker) ?? [], [current]));

  const csv = () => {
    const head = ["rank", "ticker", "close", "atr", "support", "support_dist_pct", "support_dist_atr", "support_kinds", "resistance", "resistance_dist_pct", "resistance_dist_atr", "resistance_kinds", "range_pos", "from_1y_low_atr", "chart_says"];
    const s = (x: Side | null) => (x ? [x.price.toFixed(2), x.distPct.toFixed(2), x.distAtr.toFixed(2), kindsOf(x)] : ["", "", "", ""]);
    const lines = ranked.map((r, i) => [i + 1, r.ticker, r.now.close.toFixed(2), r.now.atr.toFixed(3), ...s(r.now.sup), ...s(r.now.res), r.now.pos?.toFixed(3) ?? "", r.now.lowAtr?.toFixed(2) ?? "", `"${directionCsv(dirOf(r.ticker))}"`].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `level_proximity_${list}${weekly ? "_weekly" : ""}.csv`; a.click();
  };
  const sideCells = (x: Side | null, tone: string) => x ? (
    <>
      <td className="px-1.5 text-right">{x.price.toFixed(2)}</td>
      <td className="px-1.5 text-right">{x.distPct.toFixed(1)}%</td>
      <td className={`px-1.5 text-right font-semibold ${tone}`}>{x.distAtr.toFixed(2)}</td>
      <td className="px-1.5 text-[10px] text-muted-foreground" title={x.confluence.map((l) => `${l.label} ${l.price.toFixed(2)}`).join("\n")}>{kindsOf(x)}{x.confluence.length > 1 ? ` ×${x.confluence.length}` : ""}</td>
    </>
  ) : <><td className="px-1.5 text-right text-muted-foreground">—</td><td /><td /><td /></>;
  const zoneVerdict = !val ? "" : val.zone.t == null ? "Not enough month-ends to judge."
    : `Stocks within ${cfg.confluenceAtr} ${weekly ? "weekly " : ""}ATR of support then returned ${pct(val.zone.near)} vs ${pct(val.zone.rest)} for the rest over ${hLabel} (difference ${pct(val.zone.diff)}, t ${f2(val.zone.t)}) — ${Math.abs(val.zone.t) >= 2 ? (val.zone.t > 0 ? "support held more often than chance." : "being near support was a WARNING, not a buy.") : "no reliable bounce."}`;

  return (
    <div className="space-y-2" data-testid="lr-panel">
      <div className="text-[10px] text-muted-foreground">
        Each stock's nearest key level below (support) and above (resistance) from the levels this page draws — key S/R, unbroken key trendlines, Fibonacci retracements of the last year's swing and unfilled gaps — within {Math.round(cfg.maxDistPct * 100)}% of price. Distance in {weekly ? "weekly " : ""}ATR(14) so quiet and volatile stocks compare.{weekly ? " Weekly: every level, ATR and gap comes from weekly bars (2-year S/R window, 1-year Fibonacci swing)." : ""}
      </div>
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1.5">levels
          {LEVEL_KINDS.map((k) => (
            <Hinted key={k.v} id="lr-kind"><label className="flex items-center gap-0.5 cursor-pointer"><input type="checkbox" checked={cfg.kinds.includes(k.v)} onChange={(e) => setCfg((c) => ({ ...c, kinds: e.target.checked ? [...c.kinds, k.v] : c.kinds.filter((x) => x !== k.v) }))} data-testid={`lr-kind-${k.v}`} />{k.label}</label></Hinted>
          ))}</span>
        <Hinted id="lr-bars"><span className="inline-flex rounded border border-border overflow-hidden" data-testid="lr-bars">
          {(["daily", "weekly"] as const).map((f) => (
            <button key={f} type="button" onClick={() => setCfg((c) => ({ ...c, bars: f === "daily" ? undefined : f }))} data-testid={`lr-bars-${f}`}
              className={`px-2 h-6 ${(cfg.bars ?? "daily") === f ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`}>{f === "daily" ? "D" : "W"}</button>
          ))}
        </span></Hinted>
        <Hinted id="lr-h"><label className="flex items-center gap-1">validate horizon
          <select value={cfg.h} onChange={(e) => setCfg((c) => ({ ...c, h: +e.target.value }))} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="lr-h">
            {[5, 10, 21, 42, 63].map((h) => <option key={h} value={h}>{HORIZON_LABEL[h]}</option>)}
          </select></label></Hinted>
        <Hinted id="lr-years"><label className="flex items-center gap-1">years
          <Input type="number" min={1} max={15} defaultValue={cfg.years} onChange={(e) => { const v = Math.round(+e.target.value); if (v >= 1 && v <= 15) setCfg((c) => ({ ...c, years: v })); }} className="h-6 w-12 text-[11px]" data-testid="lr-years" /></label></Hinted>
        {busy ? (
          <Hinted id="lr-cancel"><Button size="sm" variant="outline" className="h-6 text-[10px] gap-1" onClick={() => { cancel.current = true; }} data-testid="lr-cancel"><Square className="w-3 h-3" /> Cancel</Button></Hinted>
        ) : (
          <Hinted id="lr-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!tickers.length || !cfg.kinds.length} onClick={() => void run()} data-testid="lr-run"><Play className="w-3 h-3" /> Rank {tickers.length} stocks</Button></Hinted>
        )}
        {busy && <span className="inline-flex items-center gap-1" data-testid="lr-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]}</span>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}

      {current && (
        <>
          <div className="flex items-center gap-2 flex-wrap text-[10px]">
            <span className="inline-flex rounded border border-border overflow-hidden" data-testid="lr-list">
              <Hinted id="lr-list-support"><button className={`px-2 h-6 ${list === "support" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => setList("support")} data-testid="lr-list-support">Nearest support</button></Hinted>
              <Hinted id="lr-list-resistance"><button className={`px-2 h-6 border-l border-border ${list === "resistance" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => setList("resistance")} data-testid="lr-list-resistance">Nearest resistance</button></Hinted>
            </span>
            <Hinted id="lr-max-atr"><label className="flex items-center gap-1 text-muted-foreground">within
              <Input type="number" step={0.25} min={0} placeholder="any" defaultValue="" onChange={(e) => setMaxAtr(e.target.value === "" ? null : Math.max(0, +e.target.value))} className="h-6 w-14 text-[11px]" data-testid="lr-max-atr" /> ATR</label></Hinted>
            <span className="text-muted-foreground" data-testid="lr-read">{ranked.length} of {current.rows.length} stocks{current.missing.length ? ` (${current.missing.length} without enough history)` : ""} · {(current.ms / 1000).toFixed(0)}s</span>
            <Hinted id="lr-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="lr-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
          </div>
          <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
            <table className="text-[11px] font-mono w-full" data-testid="lr-table">
              <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                {th("rank", "Rank", "Position in the list, in the order chosen above.")}{th("ticker", "Ticker", "The stock.", "left")}{th("close", "Close", "Latest close.")}
                {th("support", "Support", "Nearest key level below price (S/R, trendline, Fibonacci or open gap).")}
                {th("sup-pct", "% to support", "Distance from price down to the nearest support, as % of price.")}
                {th("sup-atr", "ATRs to support", "Distance down to the nearest support in ATR(14) units.")}
                {th("sup-kinds", "Support source", "Level types in the support's confluence band (S/R, TL = trendline, Fib, Gap); ×n = levels stacked there.", "left")}
                {th("resistance", "Resistance", "Nearest key level above price.")}
                {th("res-pct", "% to resistance", "Distance from price up to the nearest resistance, as % of price.")}
                {th("res-atr", "ATRs to resistance", "Distance up to the nearest resistance in ATR(14) units.")}
                {th("res-kinds", "Resistance source", "Level types in the resistance's confluence band (S/R, TL = trendline, Fib, Gap); ×n = levels stacked there.", "left")}
                {th("pos", "Position in range (0–1)", "Where price sits between support and resistance: 0 = on support, 1 = on resistance.")}
                {th("chart-says", DIRECTION_HEADER, directionHint(), "left")}<th />
              </tr></thead>
              <tbody>
                {ranked.length === 0 && <tr><td colSpan={14} className="px-2 py-2 text-muted-foreground">No stocks match.</td></tr>}
                {ranked.map((r, i) => {
                  const isOpen = open === r.ticker;
                  return (
                    <Fragment key={r.ticker}>
                      <tr className="border-t border-border/30 hover:bg-accent/20 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.ticker)} data-testid={`lr-row-${r.ticker}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                        <td className="px-1.5 font-bold"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{r.ticker}</span></td>
                        <td className="px-1.5 text-right">{r.now.close.toFixed(2)}</td>
                        {sideCells(r.now.sup, "text-emerald-400")}
                        {sideCells(r.now.res, "text-rose-400")}
                        <td className="px-1.5 text-right">{f2(r.now.pos)}</td>
                        <td className="px-1.5" onClick={(e) => e.stopPropagation()}><DirectionBadge cell={dirOf(r.ticker)} testId={`lr-chart-says-${r.ticker}`} /></td>
                        <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={r.ticker} source="Levels · Level Proximity Rank" testId={`lr-chart-${i}`} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-card/40"><td colSpan={14} className="px-6 py-1.5 text-[10px]" data-testid={`lr-detail-${r.ticker}`}>
                          <div className="text-muted-foreground mb-0.5">Every level within {Math.round(cfg.maxDistPct * 100)}% of {r.now.close.toFixed(2)} as of {r.now.date} (ATR {r.now.atr.toFixed(2)}):</div>
                          <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                            {[...r.now.levels].sort((a, b) => b.price - a.price).map((l, k) => (
                              <span key={k} className={l.price > r.now.close ? "text-rose-300" : "text-emerald-300"}>{l.label} <b>{l.price.toFixed(2)}</b> <span className="text-muted-foreground">({(((l.price - r.now.close) / r.now.close) * 100).toFixed(1)}%, {((l.price - r.now.close) / (r.now.atr || 1)).toFixed(1)} ATR)</span></span>
                            ))}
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
            <div className="border border-border/40 rounded p-2 space-y-1" data-testid="lr-validate">
              <div className="text-[10px] text-muted-foreground"><span className="font-semibold text-foreground text-[11px]">Validate</span> — at each month-end over {cfg.years}y the levels were re-detected from bars up to that date only; the outcome is the next {cfg.h}-bar return. {val.decisions.toLocaleString()} stock-months · {val.months} month-ends.</div>
              <div className="text-[11px]" data-testid="lr-val-verdict"><b>{zoneVerdict}</b></div>
              <RankCorrTable testId="lr-val-table" rowHeader={{ label: "Score", hint: "Each closeness score, tested alone; the last two are controls with no level engine." }}
                horizons={[hLabel]} horizonInHeader stats={["ic", "icT", "spread", "spreadT"]} bucket="third" noteLabel="Reading"
                rows={LR_TESTS.map((x) => { const r = val.tests.find((t) => t.k === x.k)!; return {
                  testId: `lr-val-${x.k}`, label: x.label, note: x.read,
                  cells: [{ ic: r.ic, icT: r.t, spread: r.tmb, spreadT: r.tmbT }],
                }; })} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
