// Levels & Trendlines › Level Proximity Rank: every stock's nearest support below and
// resistance above, in % and ATRs, ranked by closeness. Opens on MAJOR levels (prices the
// stock made a big turn at more than once, lib/majorLevels); "All levels" = the nearest line
// of any kind (S/R, trendlines, Fibonacci, open gaps). Plus a month-end walk-forward test of whether being
// near a level predicted anything. Kernel lib/levelRank, detection lib/levelRankRun.
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { Fragment, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { RankCorrTable } from "@/components/ValidateTable";
import { ColHead } from "@/components/ColHead";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { useTableSort } from "@/lib/useTableSort";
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
/** Validate horizons in calendar time (trading days; weekly runs count them in weeks). */
const HORIZON_LABEL: Record<number, string> = { 5: "1 week", 10: "2 weeks", 21: "1 month", 42: "2 months", 63: "3 months" };
const kindsOf = (s: Side | null) => (s ? [...new Set(s.confluence.map((l) => (l.kind === "major" ? "Major" : KIND_SHORT[l.kind])))].join("+") : "");

/** One table column: header, hover definition, and the value it filters and sorts on. */
interface Col { key: string; label: string; hint: Hint | string; type: "num" | "text"; get: (r: LRTicker) => number | string | null | undefined; /** Sorts on this instead of `get`. */ sortBy?: (r: LRTicker) => number | null | undefined }
const round = (v: number | null | undefined, d: number) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
const sideCols = (major: boolean, id: "sup" | "res", of: (r: LRTicker) => Side | null): Col[] => {
  const name = id === "sup" ? "support" : "resistance", Name = id === "sup" ? "Support" : "Resistance", way = id === "sup" ? "down" : "up";
  return [
    { key: name, label: Name, type: "num", get: (r) => round(of(r)?.price, 2),
      hint: major ? `Nearest major level ${id === "sup" ? "below" : "above"} price: the middle of a band where the stock made a big turn more than once, or a 1-year or record ${id === "sup" ? "low or high" : "high or low"}, or the edge of a base it is in.` : `Nearest key level ${id === "sup" ? "below" : "above"} price (S/R, trendline, Fibonacci or open gap).` },
    { key: `${id}-pct`, label: `% to ${name}`, type: "num", get: (r) => round(of(r)?.distPct, 1), hint: `Distance from price ${way} to the nearest ${name}, as % of price.` },
    { key: `${id}-atr`, label: `ATRs to ${name}`, type: "num", get: (r) => round(of(r)?.distAtr, 2), hint: `Distance ${way} to the nearest ${name} in ATR(14) units: 1 = one typical bar's range.` },
    ...(major ? [
      { key: `${id}-why`, label: `Why it's ${name}`, type: "text", get: (r) => of(r)?.why, sortBy: (r) => of(r)?.turns, hint: { does: "Why this price is a major level: how many separate big turns price made there in the last 5 years, and whether it is the 1-year high or low, the highest or lowest since the history starts, or the top or bottom of a base price is in.", read: "Sorts by the number of turns." } },
      { key: `${id}-last`, label: "Last turned there", type: "text", get: (r) => of(r)?.lastTurn, hint: `When price last made a big turn at this ${name}.` },
    ] as Col[] : [
      { key: `${id}-kinds`, label: `${Name} source`, type: "text", get: (r) => kindsOf(of(r)), hint: `Level types in the ${name}'s confluence band (S/R, TL = trendline, Fib, Gap); ×n = levels stacked there.` },
    ] as Col[]),
  ];
};
const UP_DOWN: Col = { key: "up-down", label: "Upside ÷ downside", type: "num", get: (r) => round(r.now.upDown, 1), hint: { does: "% up to resistance divided by % down to support.", read: "3 = three times as far to the resistance as to the support. It measures room, not odds." } };
const POSITION: Col = { key: "pos", label: "Position in range (0–1)", type: "num", get: (r) => round(r.now.pos, 2), hint: "Where price sits between support and resistance: 0 = on support, 1 = on resistance." };
const columnsFor = (major: boolean): Col[] => [
  { key: "ticker", label: "Ticker", type: "text", get: (r) => r.ticker, hint: "The stock." },
  { key: "close", label: "Close", type: "num", get: (r) => round(r.now.close, 2), hint: "Latest close." },
  ...(major ? [UP_DOWN] : []),
  ...sideCols(major, "sup", (r) => r.now.sup), ...sideCols(major, "res", (r) => r.now.res),
  ...(major ? [] : [POSITION]),
];
const plainHead = (col: string, label: string, hint: Hint | string, align: "left" | "right") => <th className={`px-1.5 align-bottom font-normal text-${align}`}><ColHead col={col} label={label} hint={hint} align={align} hintId={`lr-col-${col}`} /></th>;
const COLUMNS = { major: columnsFor(true), all: columnsFor(false) };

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
  const [cfg, setCfg] = useState<LRCfg>({ ...LR_DEFAULTS, mode: "major", minTurns: 2 });
  const [list, setList] = useState<LRList>("support");
  const [maxAtr, setMaxAtr] = useState<number | null>(null);
  const [res, setRes] = useState<{ key: string; rows: LRTicker[]; missing: string[]; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useExpandedSync("level-rank", open, setOpen);
  const cancel = useRef(false);
  const major = cfg.mode === "major";
  // The Rank Matrix scores every kind of level, so it isn't told about Major mode.
  usePublishRankSettings("level", { cfg: { ...cfg, mode: undefined, minTurns: undefined } }, "Levels");
  const columns = COLUMNS[major ? "major" : "all"];
  const sort = useTableSort<LRTicker>("", "asc", "asc", "level-rank");
  const cf = useColumnFilters<LRTicker>(columns as FilterColumn<LRTicker>[], { persistKey: "level-rank" });
  const pickList = (l: LRList) => { setList(l); sort.setSort("", "asc"); };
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
    const far = (r: LRTicker) => side(r)?.distAtr ?? Infinity;
    // Major: a stock at its high or low has no level that side; list it last, not never.
    return current.rows.filter((r) => (side(r) || major) && (maxAtr == null || far(r) <= maxAtr))
      .sort((a, b) => (far(a) === far(b) ? 0 : far(a) - far(b)));
  }, [current, list, maxAtr, major]);
  const shown = useMemo(() => sort.apply(cf.apply(ranked), (r, key) => { const c = columns.find((x) => x.key === key); return (c?.sortBy ?? c?.get)?.(r); }), [ranked, cf.apply, sort.apply, columns]);
  const weekly = cfg.bars === "weekly";
  const hLabel = HORIZON_LABEL[cfg.h] ?? `${cfg.h}d`;
  const val = useMemo(() => (current ? validateLevels(current.rows, lrBars(cfg.h, cfg), cfg.confluenceAtr) : null), [current, cfg.h, cfg.bars, cfg.confluenceAtr]);
  // Chart says: each stock's own-chart up/down (absolute; the list is relative) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(useMemo(() => current?.rows.map((r) => r.ticker) ?? [], [current]));

  const csv = () => {
    const why = major ? ["turns", "last_turn", "also"] : ["kinds"];
    const head = ["rank", "ticker", "close", "atr", ...["support", "resistance"].flatMap((x) => [x, `${x}_dist_pct`, `${x}_dist_atr`, ...why.map((w) => `${x}_${w}`)]), ...(major ? ["upside_downside"] : []), "range_pos", "from_1y_low_atr", "chart_says"];
    const s = (x: Side | null) => (x ? [x.price.toFixed(2), x.distPct.toFixed(2), x.distAtr.toFixed(2), ...(major ? [x.turns ?? "", x.lastTurn ?? "", x.also ?? ""] : [kindsOf(x)])] : ["", "", "", ...why.map(() => "")]);
    const lines = shown.map((r, i) => [i + 1, r.ticker, r.now.close.toFixed(2), r.now.atr.toFixed(3), ...s(r.now.sup), ...s(r.now.res), ...(major ? [r.now.upDown?.toFixed(2) ?? ""] : []), r.now.pos?.toFixed(3) ?? "", r.now.lowAtr?.toFixed(2) ?? "", `"${directionCsv(dirOf(r.ticker))}"`].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" })); a.download = `level_proximity${major ? "_major" : ""}_${list}${weekly ? "_weekly" : ""}.csv`; a.click();
  };
  const sideCells = (r: LRTicker, x: Side | null, tone: string, below: boolean) => x ? (
    <>
      <td className="px-1.5 text-right">{x.price.toFixed(2)}</td>
      <td className="px-1.5 text-right">{x.distPct.toFixed(1)}%</td>
      <td className={`px-1.5 text-right font-semibold ${tone}`}>{x.distAtr.toFixed(2)}</td>
      {major ? (
        <>
          <td className="px-1.5 whitespace-nowrap text-[10px] text-muted-foreground">{x.why}</td>
          <td className="px-1.5 whitespace-nowrap text-[10px] text-muted-foreground">{x.lastTurn ?? "—"}</td>
        </>
      ) : <td className="px-1.5 text-[10px] text-muted-foreground" title={x.confluence.map((l) => `${l.label} ${l.price.toFixed(2)}`).join("\n")}>{kindsOf(x)}{x.confluence.length > 1 ? ` ×${x.confluence.length}` : ""}</td>}
    </>
  ) : major ? <td colSpan={5} className="px-1.5 text-[10px] text-muted-foreground">none {below ? "below" : "above"}: near its {below ? "lowest" : "highest"} since {r.since}</td>
    : <><td className="px-1.5 text-right text-muted-foreground">—</td><td /><td /><td /></>;
  const zoneVerdict = !val ? "" : val.zone.t == null ? "Not enough month-ends to judge."
    : `Stocks within ${cfg.confluenceAtr} ${weekly ? "weekly " : ""}ATR of support then returned ${pct(val.zone.near)} vs ${pct(val.zone.rest)} for the rest over ${hLabel} (difference ${pct(val.zone.diff)}, t ${f2(val.zone.t)}) — ${Math.abs(val.zone.t) >= 2 ? (val.zone.t > 0 ? "support held more often than chance." : "being near support was a WARNING, not a buy.") : "no reliable bounce."}`;

  return (
    <div className="space-y-2" data-testid="lr-panel">
      <div className="text-[10px] text-muted-foreground">
        {major
          ? <>How far each stock is from the nearest <b>major level</b> below (support) and above (resistance): a price where it made a big turn at least {cfg.minTurns ?? 2} times in the last 5 years, its 1-year or record high and low, or the edge of a base it is in. This shows where price turned before, not where it will turn next: tested on past prices, these levels held no better than random lines the same distance away.</>
          : <>Each stock's nearest key level below (support) and above (resistance) from the levels this page draws — key S/R, unbroken key trendlines, Fibonacci retracements of the last year's swing and unfilled gaps — within {Math.round(cfg.maxDistPct * 100)}% of price. Distance in {weekly ? "weekly " : ""}ATR(14) so quiet and volatile stocks compare.{weekly ? " Weekly: every level, ATR and gap comes from weekly bars (2-year S/R window, 1-year Fibonacci swing)." : ""}</>}
      </div>
      <div className="flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
        <Hinted id="lr-mode"><span className="inline-flex rounded border border-border overflow-hidden" data-testid="lr-mode">
          {(["major", "all"] as const).map((v) => (
            <button key={v} type="button" onClick={() => setCfg((c) => ({ ...c, mode: v === "major" ? "major" : undefined }))} data-testid={`lr-mode-${v}`}
              className={`px-2 h-6 ${major === (v === "major") ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`}>{v === "major" ? "Major levels" : "All levels"}</button>
          ))}
        </span></Hinted>
        {major ? (
          <Hinted id="lr-min-turns"><label className="flex items-center gap-1">turned price at least
            <select value={cfg.minTurns ?? 2} onChange={(e) => setCfg((c) => ({ ...c, minTurns: +e.target.value }))} className="h-6 bg-background border border-border rounded text-[11px]" data-testid="lr-min-turns">
              {[2, 3, 4].map((k) => <option key={k} value={k}>{k} times</option>)}
            </select></label></Hinted>
        ) : <span className="flex items-center gap-1.5">levels
          {LEVEL_KINDS.map((k) => (
            <Hinted key={k.v} id="lr-kind"><label className="flex items-center gap-0.5 cursor-pointer"><input type="checkbox" checked={cfg.kinds.includes(k.v)} onChange={(e) => setCfg((c) => ({ ...c, kinds: e.target.checked ? [...c.kinds, k.v] : c.kinds.filter((x) => x !== k.v) }))} data-testid={`lr-kind-${k.v}`} />{k.label}</label></Hinted>
          ))}</span>}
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
          <Hinted id="lr-run"><Button size="sm" className="h-6 text-[10px] gap-1" disabled={!tickers.length || (!major && !cfg.kinds.length)} onClick={() => void run()} data-testid="lr-run"><Play className="w-3 h-3" /> Rank {tickers.length} stocks</Button></Hinted>
        )}
        {busy && <span className="inline-flex items-center gap-1" data-testid="lr-busy"><Loader2 className="w-3 h-3 animate-spin" /> {progress[0]}/{progress[1]}</span>}
      </div>
      {err && <div className="text-[11px] text-rose-400">{err}</div>}
      {res && !current && !busy && <div className="text-[11px] text-muted-foreground">Scope or settings changed — rank again.</div>}

      {current && (
        <>
          <div className="flex items-center gap-2 flex-wrap text-[10px]">
            <span className="inline-flex rounded border border-border overflow-hidden" data-testid="lr-list">
              <Hinted id="lr-list-support"><button className={`px-2 h-6 ${list === "support" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => pickList("support")} data-testid="lr-list-support">Nearest support</button></Hinted>
              <Hinted id="lr-list-resistance"><button className={`px-2 h-6 border-l border-border ${list === "resistance" ? "bg-primary text-primary-foreground font-semibold" : "hover:bg-muted"}`} onClick={() => pickList("resistance")} data-testid="lr-list-resistance">Nearest resistance</button></Hinted>
            </span>
            <Hinted id="lr-max-atr"><label className="flex items-center gap-1 text-muted-foreground">within
              <Input type="number" step={0.25} min={0} placeholder="any" defaultValue="" onChange={(e) => setMaxAtr(e.target.value === "" ? null : Math.max(0, +e.target.value))} className="h-6 w-16 text-[11px]" data-testid="lr-max-atr" /> ATR</label></Hinted>
            <span className="text-muted-foreground" data-testid="lr-read">{shown.length} of {current.rows.length} stocks{current.missing.length ? ` (${current.missing.length} without enough history)` : ""} · {(current.ms / 1000).toFixed(0)}s</span>
            <Hinted id="lr-csv"><Button size="sm" variant="outline" className="h-6 px-2 text-[10px] ml-auto" onClick={csv} data-testid="lr-csv"><Download className="w-3 h-3 mr-1" />CSV</Button></Hinted>
          </div>
          <ColumnFilterBar cf={cf} shown={shown.length} total={ranked.length} className="mb-1" />
          <div className="overflow-auto max-h-[440px] border border-border/40 rounded">
            <table className="text-[11px] font-mono w-full" data-testid="lr-table">
              <thead className="sticky top-0 z-20 bg-card text-muted-foreground text-[10px] [&_th]:bg-card"><tr>
                {plainHead("rank", "Rank", "Position in the list, in the order shown.", "right")}
                {columns.map((c) => {
                  const left = c.type === "text";
                  return <th key={c.key} className={`px-1.5 align-bottom font-normal ${left ? "text-left" : "text-right"}`}><ColHead col={c.key} label={c.label} hint={c.hint} align={left ? "left" : "right"} hintId={`lr-col-${c.key}`} sort={sort} filter={<ColumnFilterButton cf={cf} columnKey={c.key} rows={ranked} />} /></th>;
                })}
                {plainHead("chart-says", DIRECTION_HEADER, directionHint(), "left")}<th />
              </tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={columns.length + 3} className="px-2 py-2 text-muted-foreground">No stocks match.</td></tr>}
                {shown.map((r, i) => {
                  const isOpen = open === r.ticker;
                  return (
                    <Fragment key={r.ticker}>
                      <tr className="border-t border-border/30 hover:bg-accent/20 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.ticker)} data-testid={`lr-row-${r.ticker}`}>
                        <td className="px-1.5 text-right text-muted-foreground">{i + 1}</td>
                        <td className="px-1.5 font-bold"><span className="inline-flex items-center gap-1">{isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}{r.ticker}</span></td>
                        <td className="px-1.5 text-right">{r.now.close.toFixed(2)}</td>
                        {major && <td className="px-1.5 text-right font-semibold">{f2(r.now.upDown, 1)}</td>}
                        {sideCells(r, r.now.sup, "text-emerald-400", true)}
                        {sideCells(r, r.now.res, "text-rose-400", false)}
                        {!major && <td className="px-1.5 text-right">{f2(r.now.pos)}</td>}
                        <td className="px-1.5" onClick={(e) => e.stopPropagation()}><DirectionBadge cell={dirOf(r.ticker)} testId={`lr-chart-says-${r.ticker}`} /></td>
                        <td className="px-1" onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={r.ticker} source="Levels · Level Proximity Rank" testId={`lr-chart-${i}`} /></td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-card/40"><td colSpan={columns.length + 3} className="px-6 py-1.5 text-[10px]" data-testid={`lr-detail-${r.ticker}`}>
                          <div className="text-muted-foreground mb-0.5">{major ? "Every major level, highest first; price" : `Every level within ${Math.round(cfg.maxDistPct * 100)}% of`} {r.now.close.toFixed(2)} as of {r.now.date} (ATR {r.now.atr.toFixed(2)}):</div>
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
