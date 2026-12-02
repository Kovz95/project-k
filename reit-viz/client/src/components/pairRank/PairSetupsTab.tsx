// Pair Rank › Setups (docs/pair-setups-plan.md): every pair's long / short call from the
// MA-extension / pullback / percentile / HARSI study, a learned walk-forward model per
// horizon (1M / 2M / 3M), the 1..N stock ranking (Pair Rank's aggregate / nameStats) and
// the model's out-of-sample record. Heavy work runs in workers/pairSetups.worker.ts.
// Column hints go through the th() helpers (dynamic ids); scripts/test-hints.ts finds live keys
// from JSX markers, so they are named here:
//   <Hinted id="prk-setups-col-rank"> <Hinted id="prk-setups-col-name"> <Hinted id="prk-setups-col-score">
//   <Hinted id="prk-setups-col-long"> <Hinted id="prk-setups-col-short"> <Hinted id="prk-setups-col-neutral">
//   <Hinted id="prk-setups-col-agree"> <Hinted id="prk-setups-col-edge"> <Hinted id="prk-setups-col-chart">
//   <Hinted id="prk-setups-model-col-label"> <Hinted id="prk-setups-model-col-w"> <Hinted id="prk-setups-model-col-t">
//   <Hinted id="prk-setups-model-col-pre"> <Hinted id="prk-setups-model-col-post"> <Hinted id="prk-setups-model-col-status">
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Play, Loader2, ExternalLink, AlertTriangle, ArrowUpDown, ChevronUp, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ScrollTable, STICKY_HEAD, HEAD_CELL } from "@/components/ScrollTable";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { useQuery } from "@tanstack/react-query";
import { loadBars, type BarRow } from "@/lib/yahooBars";
import { PairMaStrip, PAIR_SIDE_CLS } from "@/components/pairs/PairMaStrip";
import { SetupsLogView } from "@/components/pairRank/SetupsLogView";
import { pairSideOf } from "@/lib/pairMaState";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { SETUPS_DEFAULTS, SETUPS_HORIZON_LABEL, type SetupsCfg } from "@/lib/pairSetups";
import { SETUPS_SPLIT_DATE, type SetupsRunResult, type HorizonResult, type PairCall, type ValStat, type PeriodVal } from "@/lib/pairSetupsRun";
import type { Aggregation } from "@/lib/pairRank";
import { DirectionBadge, DIRECTION_HEADER, directionSort } from "@/components/DirectionBadge";
import { useAbsDirection } from "@/lib/useAbsDirection";

const SETTINGS_KEY = "reit-viz:pair-rank:setups-v1";
export type SetupsView = "rank" | "pairs" | "model" | "validate" | "log";
/** The tab's settings. Owned by the Pair Rank page so they save / restore with its workspace tab. */
export interface SetupsSettings { maDType: MaType; maDLen: number; maWType: MaType; maWLen: number; zMin: number; aggregation: Aggregation; market: boolean; h: number; view: SetupsView }
type Settings = SetupsSettings;
type View = SetupsView;
const VIEWS: SetupsView[] = ["rank", "pairs", "model", "validate", "log"];
export const SETUPS_SETTINGS_DEFAULTS: SetupsSettings = {
  maDType: SETUPS_DEFAULTS.maDaily.type, maDLen: SETUPS_DEFAULTS.maDaily.len,
  maWType: SETUPS_DEFAULTS.maWeekly.type, maWLen: SETUPS_DEFAULTS.maWeekly.len,
  zMin: 1, aggregation: "mean", market: true, h: 21, view: "rank",
};
/** Validate stored / workspace settings: unknown or out-of-range fields fall back to the defaults. */
export function normalizeSetupsSettings(s: any): SetupsSettings {
  const d = SETUPS_SETTINGS_DEFAULTS;
  if (!s || typeof s !== "object" || Array.isArray(s)) return d;
  const num = (v: any, lo: number, hi: number, def: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def);
  const ma = (v: any, def: MaType): MaType => ((MA_TYPES as readonly string[]).includes(v) ? (v as MaType) : def);
  return {
    maDType: ma(s.maDType, d.maDType), maDLen: Math.round(num(s.maDLen, 5, 400, d.maDLen)),
    maWType: ma(s.maWType, d.maWType), maWLen: Math.round(num(s.maWLen, 4, 100, d.maWLen)),
    zMin: num(s.zMin, 0, 4, d.zMin),
    aggregation: s.aggregation === "mean" || s.aggregation === "copeland" || s.aggregation === "bt" ? s.aggregation : d.aggregation,
    market: typeof s.market === "boolean" ? s.market : d.market,
    h: s.h === 21 || s.h === 42 || s.h === 63 ? s.h : d.h,
    view: VIEWS.includes(s.view) ? s.view : d.view,
  };
}
export function loadSetupsSettings(): SetupsSettings {
  try { return normalizeSetupsSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null")); } catch { return SETUPS_SETTINGS_DEFAULTS; }
}
const saveSetupsSettings = (s: SetupsSettings) => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* storage off */ } };
const SPLIT_YEAR = SETUPS_SPLIT_DATE.slice(0, 4);
const MAX_LEGS = 300;
const PHASE_LABEL: Record<string, string> = { load: "Loading prices", legs: "Preparing legs", pairs: "Pair states", fit: "Fitting the model", validate: "Walk-forward validation" };

const runKey = (legs: string[], s: Settings) => JSON.stringify([legs, s.maDType, s.maDLen, s.maWType, s.maWLen, s.zMin, s.aggregation, s.market]);
const fmtBp = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}`);
const fmtT = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(2));
const tCls = (t: number | null | undefined) => (t == null ? "" : t >= 2 ? "text-emerald-400" : t <= -2 ? "text-red-400" : Math.abs(t) >= 1.5 ? "text-amber-300" : "");

function useSort<K extends string>(initial: K, initialAsc = false) {
  const [key, setKey] = useState<K>(initial);
  const [asc, setAsc] = useState(initialAsc);
  const click = (k: K) => { if (k === key) setAsc((a) => !a); else { setKey(k); setAsc(false); } };
  const icon = (k: K) => (k !== key ? <ArrowUpDown className="w-3 h-3 opacity-30" /> : asc ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />);
  const cmp = (a: number | string | null, b: number | string | null) => {
    if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
    const r = typeof a === "string" ? a.localeCompare(b as string) : (a as number) - (b as number);
    return asc ? r : -r;
  };
  return { key, asc, click, icon, cmp };
}

export function PairSetupsTab({ legs, settings, onSettings }: { legs: string[]; settings: SetupsSettings; onSettings: Dispatch<SetStateAction<SetupsSettings>> }) {
  const patch = (p: Partial<Settings>) => onSettings((s) => { const n = { ...s, ...p }; saveSetupsSettings(n); return n; });
  const [result, setResult] = useState<SetupsRunResult | null>(null);
  const [resultKey, setResultKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ phase: string; frac: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const workerRef = useRef<Worker | null>(null);
  const key = runKey(legs, settings);
  const tooMany = legs.length > MAX_LEGS;

  const run = useCallback(() => {
    if (legs.length < 3 || tooMany) return;
    workerRef.current?.terminate();
    const w = new Worker(new URL("../../workers/pairSetups.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = w;
    setBusy(true); setError(null); setProgress({ phase: "load", frac: 0 });
    const cfg: SetupsCfg = { ...SETUPS_DEFAULTS, maDaily: { type: settings.maDType, len: settings.maDLen }, maWeekly: { type: settings.maWType, len: settings.maWLen } };
    const k = key;
    w.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "progress") setProgress({ phase: m.phase, frac: m.frac });
      else if (m.type === "result") { setResult(m.result); setResultKey(k); setMissing(m.missing ?? []); setBusy(false); setProgress(null); w.terminate(); workerRef.current = null; }
      else if (m.type === "error") { setError(m.error); setBusy(false); setProgress(null); w.terminate(); workerRef.current = null; }
    };
    w.onerror = (ev) => { setError(ev.message || "worker failed"); setBusy(false); setProgress(null); };
    w.postMessage({ type: "run", legs, origin: window.location.origin, market: settings.market ? "VNQ" : null, cfg, zMin: settings.zMin, aggregation: settings.aggregation });
  }, [legs, settings, key, tooMany]);

  // first visit: run once for the current scope
  const autoRan = useRef(false);
  useEffect(() => { if (!autoRan.current && !result && !busy && legs.length >= 3 && !tooMany) { autoRan.current = true; run(); } }, [legs, result, busy, run, tooMany]);
  useEffect(() => () => workerRef.current?.terminate(), []);

  const stale = !!result && resultKey !== key;
  const H: HorizonResult | undefined = result?.horizons.find((x) => x.h === settings.h) ?? result?.horizons[0];

  return (
    <div className="p-3 space-y-3" data-testid="prk-setups">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Hinted id="prk-setups-run"><Button size="sm" className="h-7 px-3 text-xs gap-1" onClick={run} disabled={busy || legs.length < 3 || tooMany} data-testid="prk-setups-run">
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />} {result ? "Run again" : "Run"}
        </Button></Hinted>
        <Hinted id="prk-setups-horizon"><div className="flex items-center bg-muted rounded p-0.5">
          {[21, 42, 63].map((h) => (
            <button key={h} onClick={() => patch({ h })} data-testid={`prk-setups-h-${h}`}
              className={`px-2.5 py-0.5 text-[11px] font-medium rounded ${settings.h === h ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{SETUPS_HORIZON_LABEL[h]}</button>
          ))}
        </div></Hinted>
        <Hinted id="prk-setups-ma-daily"><label className="flex items-center gap-1 text-muted-foreground">Daily MA
          <select className="h-6 bg-background border border-border rounded px-1" value={settings.maDType} onChange={(e) => patch({ maDType: e.target.value as MaType })} data-testid="prk-setups-ma-daily-type">{MA_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <input type="number" min={5} max={400} className="h-6 w-14 bg-background border border-border rounded px-1" value={settings.maDLen} onChange={(e) => patch({ maDLen: Math.max(5, Math.min(400, Number(e.target.value) || 50)) })} data-testid="prk-setups-ma-daily-len" /> d
        </label></Hinted>
        <Hinted id="prk-setups-ma-weekly"><label className="flex items-center gap-1 text-muted-foreground">Weekly MA
          <select className="h-6 bg-background border border-border rounded px-1" value={settings.maWType} onChange={(e) => patch({ maWType: e.target.value as MaType })} data-testid="prk-setups-ma-weekly-type">{MA_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          <input type="number" min={4} max={100} className="h-6 w-12 bg-background border border-border rounded px-1" value={settings.maWLen} onChange={(e) => patch({ maWLen: Math.max(4, Math.min(100, Number(e.target.value) || 20)) })} data-testid="prk-setups-ma-weekly-len" /> w
        </label></Hinted>
        <Hinted id="prk-setups-zmin"><label className="flex items-center gap-1 text-muted-foreground">Call at |z| ≥
          <input type="number" step={0.25} min={0} max={4} className="h-6 w-14 bg-background border border-border rounded px-1" value={settings.zMin} onChange={(e) => patch({ zMin: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })} data-testid="prk-setups-zmin" />
        </label></Hinted>
        <Hinted id="prk-setups-agg"><label className="flex items-center gap-1 text-muted-foreground">Ranking
          <select className="h-6 bg-background border border-border rounded px-1" value={settings.aggregation} onChange={(e) => patch({ aggregation: e.target.value as Aggregation })} data-testid="prk-setups-agg">
            <option value="mean">Mean verdict</option><option value="copeland">Copeland (wins − losses)</option><option value="bt">Bradley–Terry</option>
          </select>
        </label></Hinted>
        <Hinted id="prk-setups-market"><label className="flex items-center gap-1 text-muted-foreground cursor-pointer">
          <input type="checkbox" checked={settings.market} onChange={(e) => patch({ market: e.target.checked })} data-testid="prk-setups-market" /> market HARSI (VNQ)
        </label></Hinted>
        {(settings.maDType === "HMA" && settings.maDLen < 200) || (settings.maWType === "HMA" && settings.maWLen < 40) ? (
          <span className="text-amber-300 flex items-center gap-1" data-testid="prk-setups-hull-warn"><AlertTriangle className="w-3 h-3" /> short Hull lengths broke the extension rule in the study — 200 d / 40 w behave like SMA/EMA</span>
        ) : null}
      </div>

      {busy && progress && (
        <div className="text-xs text-muted-foreground flex items-center gap-2" data-testid="prk-setups-progress">
          <Loader2 className="w-3 h-3 animate-spin" /> {PHASE_LABEL[progress.phase] ?? progress.phase} · {Math.round(progress.frac * 100)}% — {legs.length} names, {((legs.length * (legs.length - 1)) / 2).toLocaleString()} pairs
        </div>
      )}
      {tooMany && <div className="text-xs text-amber-300" data-testid="prk-setups-too-many">Setups scores every pair: {legs.length} names is {((legs.length * (legs.length - 1)) / 2).toLocaleString()} pairs. Narrow the scope to {MAX_LEGS} names or fewer.</div>}
      {error && <div className="text-xs text-red-400" data-testid="prk-setups-error">{error}</div>}
      {stale && !busy && <div className="text-xs text-amber-400 flex items-center gap-1" data-testid="prk-setups-stale"><AlertTriangle className="w-3 h-3" /> scope or settings changed since this run — Run again to refresh</div>}

      {result && H && (
        <>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground" data-testid="prk-setups-status">
            <span>as of <span className="text-foreground">{result.asOf}</span></span>
            <span>{result.legs.length} names · {H.calls.length.toLocaleString()} pairs</span>
            {result.dropped.length + missing.length > 0 && <span className="text-amber-300" title={[...result.dropped, ...missing].join(", ")}>{result.dropped.length + missing.length} left out (short or no Yahoo history)</span>}
            <span>{result.cfg.maDaily.type} {result.cfg.maDaily.len} d · {result.cfg.maWeekly.type} {result.cfg.maWeekly.len} w</span>
            {!result.marketUsed && <span>market HARSI off</span>}
            <span>{(result.ms / 1000).toFixed(1)} s</span>
            <div className="ml-auto flex items-center bg-muted rounded p-0.5">
              {([["rank", "Ranking"], ["pairs", "Pair calls"], ["model", "Model"], ["validate", "Validate"], ["log", "Log"]] as [View, string][]).map(([v, label]) => (
                <Hinted key={v} id={`prk-setups-view-${v}`}><button onClick={() => patch({ view: v })} data-testid={`prk-setups-view-${v}`}
                  className={`px-2.5 py-0.5 text-[11px] font-medium rounded ${settings.view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{label}</button></Hinted>
              ))}
            </div>
          </div>
          {!H.model && <div className="text-xs text-amber-300">Not enough history to fit the {SETUPS_HORIZON_LABEL[H.h]} model (needs 24 month-ends of training).</div>}
          {settings.view !== "log" && <TrackRecord result={result} H={H} />}
          {settings.view === "rank" && <RankView result={result} H={H} />}
          {settings.view === "pairs" && <PairsView result={result} H={H} zMin={result.zMin} />}
          {settings.view === "model" && <ModelView result={result} H={H} />}
          {settings.view === "validate" && <ValidateView result={result} />}
        </>
      )}
      {settings.view === "log" && <SetupsLogView legs={legs} settings={settings} h={settings.h} />}
      {!result && !busy && !error && !tooMany && legs.length < 3 && <div className="text-xs text-muted-foreground">Pick at least 3 names in scope.</div>}
    </div>
  );
}

// ── Ranking ────────────────────────────────────────────────────────────────

type RankKey = "rank" | "ticker" | "score" | "edge" | "long" | "short" | "neutral" | "agree" | "chart";
function RankView({ result, H }: { result: SetupsRunResult; H: HorizonResult }) {
  const sort = useSort<RankKey>("rank", true);
  const best = useMemo(() => {
    // strongest call FOR and AGAINST each name (signed toward it)
    const forN = new Map<number, { o: number; z: number; e: number }>(), against = new Map<number, { o: number; z: number; e: number }>();
    for (const c of H.calls) {
      for (const [me, other, z, e] of [[c.i, c.j, c.z, c.edgeBp], [c.j, c.i, -c.z, -c.edgeBp]] as [number, number, number, number][]) {
        if (z > (forN.get(me)?.z ?? 0)) forN.set(me, { o: other, z, e });
        if (z < (against.get(me)?.z ?? 0)) against.set(me, { o: other, z, e });
      }
    }
    return { forN, against };
  }, [H]);
  // Chart says: each name's own-chart up / down (absolute; this ranking is relative) — lib/useAbsDirection.
  const { get: dirOf } = useAbsDirection(result.legs);
  const rows = useMemo(() => H.order.map((idx, r) => {
    const st = H.stats.find((s) => s.idx === idx);
    const dir = dirOf(result.legs[idx]);
    return { idx, rank: r + 1, ticker: result.legs[idx], score: H.score[idx], edge: H.avgEdgeBp[idx], long: st?.wins ?? 0, short: st?.losses ?? 0, neutral: st?.neutral ?? 0, agree: st ? st.agreement * 100 : null, dir, chart: directionSort(dir) };
  }), [H, result.legs, dirOf]);
  const sorted = useMemo(() => [...rows].sort((a, b) => (sort.key === "rank" ? (sort.asc ? a.rank - b.rank : b.rank - a.rank) : sort.cmp(a[sort.key] as any, b[sort.key] as any))), [rows, sort.key, sort.asc]);
  const th = (k: RankKey, label: string, hint: string, right = true) => (
    <th className={`${HEAD_CELL} px-2 py-1 ${right ? "text-right" : "text-left"}`}><Hinted id={hint} span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click(k)} data-testid={`prk-setups-rank-sort-${k}`}>{label} {sort.icon(k)}</button></Hinted></th>
  );
  return (
    <ScrollTable maxHeight="68vh" testId="prk-setups-rank">
      <table className="w-full text-xs">
        <thead className={STICKY_HEAD}><tr className="border-b border-border">
          {th("rank", "#", "prk-setups-col-rank")}{th("ticker", "Name", "prk-setups-col-name", false)}{th("score", "Score", "prk-setups-col-score")}
          {th("edge", `Avg edge ${SETUPS_HORIZON_LABEL[H.h]} (bp)`, "prk-setups-col-edge")}{th("long", "Long calls", "prk-setups-col-long")}{th("short", "Short calls", "prk-setups-col-short")}
          {th("neutral", "No call", "prk-setups-col-neutral")}{th("agree", "Agree %", "prk-setups-col-agree")}{th("chart", DIRECTION_HEADER, "prk-setups-col-chart", false)}
          <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-best" span><span className="text-muted-foreground">Strongest long vs</span></Hinted></th>
          <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-worst" span><span className="text-muted-foreground">Strongest short vs</span></Hinted></th>
        </tr></thead>
        <tbody>
          {sorted.map((r) => {
            const b = best.forN.get(r.idx), w = best.against.get(r.idx);
            return (
              <tr key={r.idx} className="border-b border-border/30 hover:bg-accent/30" data-testid={`prk-setups-rank-row-${r.ticker}`}>
                <td className="px-2 py-1 text-right font-mono">{r.rank}</td>
                <td className="px-2 py-1 font-mono font-semibold text-primary">{r.ticker}</td>
                <td className={`px-2 py-1 text-right font-mono ${r.score > 0 ? "text-emerald-400" : r.score < 0 ? "text-red-400" : ""}`}>{(r.score * 100).toFixed(1)}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.edge, 1)}</td>
                <td className="px-2 py-1 text-right font-mono">{r.long}</td>
                <td className="px-2 py-1 text-right font-mono">{r.short}</td>
                <td className="px-2 py-1 text-right font-mono text-muted-foreground">{r.neutral}</td>
                <td className="px-2 py-1 text-right font-mono">{r.agree == null ? "—" : r.agree.toFixed(0)}</td>
                <td className="px-2 py-1"><DirectionBadge cell={r.dir} testId={`prk-setups-chart-says-${r.ticker}`} /></td>
                <td className="px-2 py-1 font-mono">{b ? <button className="hover:underline" onClick={() => navigateToPairs(r.ticker, result.legs[b.o])} title="Open in Pairs">{result.legs[b.o]} <span className="text-emerald-400">{fmtBp(b.e)} bp</span></button> : "—"}</td>
                <td className="px-2 py-1 font-mono">{w ? <button className="hover:underline" onClick={() => navigateToPairs(r.ticker, result.legs[w.o])} title="Open in Pairs">{result.legs[w.o]} <span className="text-red-400">{fmtBp(w.e)} bp</span></button> : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollTable>
  );
}

// ── Pair calls ─────────────────────────────────────────────────────────────

type PairKey = "pair" | "edge" | "z" | "side";
/** Sort order of the Side column: both above → split with the long leg above → split with the short leg above → both below. */
const SIDE_RANK = { bothAbove: 3, splitLong: 2, splitShort: 1, bothBelow: 0 } as const;
const ROW_CAP = 400;
function PairsView({ result, H, zMin }: { result: SetupsRunResult; H: HorizonResult; zMin: number }) {
  const [q, setQ] = useState("");
  const [callsOnly, setCallsOnly] = useState(true);
  const [cap, setCap] = useState(ROW_CAP);
  const [sel, setSel] = useState<PairCall | null>(null);
  const sort = useSort<PairKey>("z");
  const rows = useMemo(() => {
    const needle = q.trim().toUpperCase();
    return H.calls
      // orient each call toward its long leg
      .map((c) => (c.z >= 0 ? { c, long: c.i, short: c.j, edge: c.edgeBp, z: c.z } : { c, long: c.j, short: c.i, edge: -c.edgeBp, z: -c.z }))
      .filter((r) => (!callsOnly || r.z >= zMin) && (!needle || result.legs[r.long].includes(needle) || result.legs[r.short].includes(needle)))
      .map((r) => {
        // which side of the daily MA the two legs are on at asOf (same numbers as the detail's strip)
        const dL = result.legDist?.[r.long], dS = result.legDist?.[r.short];
        const sd = pairSideOf(dL, dS);
        const sideKey = sd === "split" ? ((dL as number) > 0 ? "splitLong" : "splitShort") : sd;
        return { ...r, dL, dS, sd, sideKey, side: sideKey ? SIDE_RANK[sideKey] : null };
      });
  }, [H, q, callsOnly, zMin, result.legs, result.legDist]);
  const sorted = useMemo(() => [...rows].sort((a, b) => (sort.key === "pair" ? sort.cmp(`${result.legs[a.long]}/${result.legs[a.short]}`, `${result.legs[b.long]}/${result.legs[b.short]}`) : sort.cmp(a[sort.key], b[sort.key]))), [rows, sort.key, sort.asc, result.legs]);
  const label = (k: number) => result.features[k]?.label ?? `#${k}`;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <Hinted id="prk-setups-pairs-search"><input className="h-6 w-40 bg-background border border-border rounded px-2" placeholder="Filter ticker…" value={q} onChange={(e) => setQ(e.target.value)} data-testid="prk-setups-pairs-search" /></Hinted>
        <Hinted id="prk-setups-pairs-callsonly"><label className="flex items-center gap-1 text-muted-foreground cursor-pointer"><input type="checkbox" checked={callsOnly} onChange={(e) => setCallsOnly(e.target.checked)} data-testid="prk-setups-pairs-callsonly" /> calls only (|z| ≥ {zMin})</label></Hinted>
        <span className="text-muted-foreground">{rows.length.toLocaleString()} pairs</span>
      </div>
      <ScrollTable maxHeight={sel ? "44vh" : "64vh"} testId="prk-setups-pairs">
        <table className="w-full text-xs">
          <thead className={STICKY_HEAD}><tr className="border-b border-border">
            <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-pair" span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click("pair")} data-testid="prk-setups-pairs-sort-pair">Long / Short {sort.icon("pair")}</button></Hinted></th>
            <th className={`${HEAD_CELL} px-2 py-1 text-right`}><Hinted id="prk-setups-col-pedge" span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click("edge")} data-testid="prk-setups-pairs-sort-edge">Expected {SETUPS_HORIZON_LABEL[H.h]} (bp) {sort.icon("edge")}</button></Hinted></th>
            <th className={`${HEAD_CELL} px-2 py-1 text-right`}><Hinted id="prk-setups-col-z" span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click("z")} data-testid="prk-setups-pairs-sort-z">z {sort.icon("z")}</button></Hinted></th>
            <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-side" span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click("side")} data-testid="prk-setups-pairs-sort-side">Side vs {result.cfg.maDaily.type} {result.cfg.maDaily.len} {sort.icon("side")}</button></Hinted></th>
            <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-why" span><span className="text-muted-foreground">Main reasons (bp toward the long leg)</span></Hinted></th>
          </tr></thead>
          <tbody>
            {sorted.slice(0, cap).map((r) => (
              <tr key={`${r.c.i}-${r.c.j}`} className={`border-b border-border/30 cursor-pointer hover:bg-accent/30 ${sel === r.c ? "bg-accent/40" : ""}`} onClick={() => setSel(r.c)} data-testid={`prk-setups-pair-${result.legs[r.long]}-${result.legs[r.short]}`}>
                <td className="px-2 py-1 font-mono"><span className="text-emerald-400 font-semibold">{result.legs[r.long]}</span> / <span className="text-red-400">{result.legs[r.short]}</span>{r.z < zMin && <span className="text-muted-foreground"> (no call)</span>}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.edge, 1)}</td>
                <td className="px-2 py-1 text-right font-mono">{r.z.toFixed(2)}</td>
                <td className="px-2 py-1 whitespace-nowrap" data-testid={`prk-setups-side-${result.legs[r.long]}-${result.legs[r.short]}`} data-side={r.sd ?? ""}
                  title={r.sd ? `${result.legs[r.long]} ${fmtDist(r.dL)}${fmtPctile(result.legPct?.[r.long])} · ${result.legs[r.short]} ${fmtDist(r.dS)}${fmtPctile(result.legPct?.[r.short])} vs their ${result.cfg.maDaily.type} ${result.cfg.maDaily.len}-day MA, ${result.asOf}` : "No MA reading for a leg"}>
                  {r.sd ? <span className={`px-1.5 py-px rounded border text-[10px] font-medium ${PAIR_SIDE_CLS[r.sd]}`}>{r.sideKey === "bothAbove" ? "Both above" : r.sideKey === "bothBelow" ? "Both below" : `Split: ${result.legs[r.sideKey === "splitLong" ? r.long : r.short]} above`}</span> : <span className="text-muted-foreground">—</span>}
                </td>
                <td className="px-2 py-1 text-muted-foreground truncate max-w-[520px]">{r.c.top.map(([k, bp]) => `${label(k)} ${fmtBp(r.c.z >= 0 ? bp : -bp, 1)}`).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
      {sorted.length > cap && <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => setCap((c) => c + ROW_CAP)} data-testid="prk-setups-pairs-more">Show {Math.min(ROW_CAP, sorted.length - cap)} more</Button>}
      {sel && <PairDetail result={result} H={H} c={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

/** A leg's dividend-adjusted closes up to the run's as-of date — the series the Setups model read
 *  (lib/pairSetupsRun toLegBars: adjusted close where both raw and adjusted are positive). */
function adjSeries(row: BarRow | undefined, asOf: string): { time: string; value: number }[] {
  if (!row?.dates) return [];
  const cl = row.closes ?? [], adj = row.adjCloses ?? cl, out: { time: string; value: number }[] = [];
  for (let k = 0; k < row.dates.length; k++) {
    const d = row.dates[k];
    if (d > asOf) break;
    if (cl[k] > 0 && adj[k] > 0) out.push({ time: d, value: adj[k] });
  }
  return out;
}

const fmtDist = (d: number | undefined) => (d == null || !Number.isFinite(d) ? "n/a" : `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}%`);
const ordinal = (n: number) => { const v = n % 100; return `${n}${v >= 11 && v <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`; };
const fmtPctile = (p: number | undefined) => (p == null || !Number.isFinite(p) ? "" : ` (${ordinal(Math.min(100, Math.max(0, Math.round(p * 100))))} pct)`);

function PairDetail({ result, H, c, onClose }: { result: SetupsRunResult; H: HorizonResult; c: PairCall; onClose: () => void }) {
  const flip = c.z < 0;
  const long = result.legs[flip ? c.j : c.i], short = result.legs[flip ? c.i : c.j];
  // Both legs' bars, from the same loader as the model's worker, read at the run's as-of date.
  const legsQ = useQuery({
    queryKey: ["pair-setups-detail-legs", long, short, result.asOf],
    queryFn: async () => {
      const rows: Record<string, BarRow> = {};
      await loadBars([long, short], { fields: ["closes", "adjCloses"], onChunk: (chunk) => { Object.assign(rows, chunk); } });
      return { a: adjSeries(rows[long], result.asOf), b: adjSeries(rows[short], result.asOf) };
    },
    staleTime: 10 * 60_000,
  });
  const ma = result.cfg.maDaily;
  return (
    <div className="border border-border rounded p-3 text-xs space-y-2" data-testid="prk-setups-detail">
      <div className="flex items-center gap-3">
        <span className="font-semibold">Long <span className="text-emerald-400 font-mono">{long}</span> / short <span className="text-red-400 font-mono">{short}</span></span>
        <span className="text-muted-foreground">expected {fmtBp(flip ? -c.edgeBp : c.edgeBp, 1)} bp over {SETUPS_HORIZON_LABEL[H.h]} · z {Math.abs(c.z).toFixed(2)}{Math.abs(c.z) < result.zMin ? " (below the call threshold)" : ""}</span>
        <Hinted id="prk-setups-detail-open"><Button size="sm" variant="outline" className="h-6 px-2 text-xs gap-1 ml-auto" onClick={() => navigateToPairs(long, short)} data-testid="prk-setups-detail-open"><ExternalLink className="w-3 h-3" /> Open in Pairs</Button></Hinted>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onClose} data-testid="prk-setups-detail-close">Close</Button>
      </div>
      {legsQ.data && legsQ.data.a.length > 0 && legsQ.data.b.length > 0 ? (
        <PairMaStrip labelA={long} labelB={short} a={legsQ.data.a} b={legsQ.data.b} cfg={{ type: ma.type, len: ma.len }}
          locked={`Fixed to this run's daily MA (${ma.type} ${ma.len}) on dividend-adjusted closes as of ${result.asOf}, so it shows what the model saw. Change the MA in the Setups toolbar and run again.`}
          testid="prk-setups-detail-ma-strip" className="py-1 border-y border-border/50" />
      ) : (
        <div className="text-muted-foreground flex items-center gap-1" data-testid="prk-setups-detail-ma-loading">
          {legsQ.isError || (legsQ.data && (!legsQ.data.a.length || !legsQ.data.b.length)) ? "Leg prices unavailable — no MA strip." : <><Loader2 className="w-3 h-3 animate-spin" /> Loading both legs vs their MA…</>}
        </div>
      )}
      <div className="text-muted-foreground">The largest contributions (bp toward {long}); the rest of the model's {result.features.length} criteria add the remainder of the edge.</div>
      <ul className="space-y-0.5">
        {c.top.map(([k, bp]) => <li key={k} className="font-mono"><span className={(flip ? -bp : bp) >= 0 ? "text-emerald-400" : "text-red-400"}>{fmtBp(flip ? -bp : bp, 1)} bp</span> <span className="font-sans text-foreground">{result.features[k]?.label}</span></li>)}
      </ul>
    </div>
  );
}

// ── Model ──────────────────────────────────────────────────────────────────

/** How a criterion has behaved since SETUPS_SPLIT_DATE compared with before. */
type CritStatus = "flipped" | "held" | "faded" | "new" | "";
const EST_T = 1.5;
function criterionStatus(m: NonNullable<HorizonResult["model"]>, k: number): CritStatus {
  if (m.pre.nDates < 12 || m.post.nDates < 12) return "";
  const a = m.pre.mean[k], ta = m.pre.t[k], b = m.post.mean[k], tb = m.post.t[k];
  if (Math.abs(ta) >= EST_T) return Math.sign(a) !== Math.sign(b) ? "flipped" : Math.abs(tb) >= 1 ? "held" : "faded";
  return Math.abs(tb) >= EST_T ? "new" : "";
}
const STATUS_LABEL: Record<CritStatus, string> = { flipped: "flipped sign", held: "held", faded: "faded", new: `new since ${SPLIT_YEAR}`, "": "—" };
const STATUS_CLS: Record<CritStatus, string> = { flipped: "text-red-400", held: "text-emerald-400", faded: "text-amber-300", new: "text-sky-400", "": "text-muted-foreground" };

function TrackRecord({ result, H }: { result: SetupsRunResult; H: HorizonResult }) {
  const post = H.validation.late.topMinusBottom;
  if (post.dates < 12) return null;
  const t = post.t ?? 0;
  const tone = t >= 2 ? "good" : t >= 1 ? "weak" : "none";
  const lab = SETUPS_HORIZON_LABEL[H.h];
  const flipped = H.model ? result.features.map((ft, k) => ({ ft, st: criterionStatus(H.model!, k) })).filter((x) => x.st === "flipped").map((x) => x.ft.label) : [];
  const per = (get: (v: HorizonResult["validation"]) => ValStat) => result.horizons.map((x) => `${SETUPS_HORIZON_LABEL[x.h]} ${fmtBp(get(x.validation).mean)} bp (t ${fmtT(get(x.validation).t)})`).join(" · ");
  const cls = tone === "good" ? "border-emerald-500/40 bg-emerald-500/5" : tone === "weak" ? "border-border bg-muted/30" : "border-amber-500/50 bg-amber-500/10";
  return (
    <div className={`border rounded px-3 py-2 text-xs space-y-1 ${cls}`} data-testid="prk-setups-track" data-tone={tone}>
      <div className="flex items-center gap-1.5 font-medium">
        {tone !== "good" && <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
        {tone === "good" ? `The ${lab} ranking has held up out of sample since ${SPLIT_YEAR}.`
          : tone === "weak" ? `Weak ${lab} track record since ${SPLIT_YEAR} — treat these calls as a tilt, not a signal.`
          : `No ${lab} edge since ${SPLIT_YEAR} — treat these calls as context, not signals.`}
      </div>
      <div className="text-muted-foreground">
        Out-of-sample ranking, top fifth − bottom fifth · since {SPLIT_YEAR}: <span className="text-foreground font-mono">{per((v) => v.late.topMinusBottom)}</span> · before {SPLIT_YEAR}: <span className="font-mono">{per((v) => v.early.topMinusBottom)}</span>
      </div>
      {flipped.length > 0 && (
        <div className="text-muted-foreground" data-testid="prk-setups-track-flipped">
          {flipped.length} criteri{flipped.length === 1 ? "on" : "a"} that mattered before {SPLIT_YEAR} (|t| ≥ {EST_T}) {flipped.length === 1 ? "has" : "have"} flipped sign since at {lab}: <span className="text-foreground">{flipped.join("; ")}</span>. The model averages all history, so it still leans the old way on {flipped.length === 1 ? "it" : "them"} — see Model.
        </div>
      )}
    </div>
  );
}

type ModelKey = "label" | "w" | "t" | "pre" | "post" | "status";
const STATUS_ORDER: Record<CritStatus, number> = { flipped: 4, new: 3, faded: 2, held: 1, "": 0 };
function ModelView({ result, H }: { result: SetupsRunResult; H: HorizonResult }) {
  const sort = useSort<ModelKey>("status");
  const m = H.model;
  const rows = useMemo(() => (m ? result.features.map((ft, k) => {
    const st = criterionStatus(m, k);
    return { k, id: ft.id, label: ft.label, w: m.w[k] * 1e4, t: m.t[k], pre: m.pre.mean[k] * 1e4, preT: m.pre.t[k], post: m.post.mean[k] * 1e4, postT: m.post.t[k], st, status: STATUS_ORDER[st] };
  }) : []), [m, result.features]);
  const sorted = useMemo(() => [...rows].sort((a, b) => sort.cmp(a[sort.key] as number | string, b[sort.key] as number | string) || a.k - b.k), [rows, sort.key, sort.asc]);
  if (!m) return null;
  const th = (k: ModelKey, label: string, hint: string, right = true) => (
    <th className={`${HEAD_CELL} px-2 py-1 ${right ? "text-right" : "text-left"}`}><Hinted id={hint} span><button className="inline-flex items-center gap-0.5 text-muted-foreground hover:text-foreground" onClick={() => sort.click(k)} data-testid={`prk-setups-model-sort-${k}`}>{label} {sort.icon(k)}</button></Hinted></th>
  );
  return (
    <div className="space-y-2" data-testid="prk-setups-model">
      <div className="text-xs text-muted-foreground">
        The <span className="text-foreground">{SETUPS_HORIZON_LABEL[H.h]}</span> model (switch with 1M / 2M / 3M above): what each criterion has been worth, from a cross-sectional regression on pair spreads at every month-end, averaged over {m.nDates} month-ends ({m.pre.nDates} before {SPLIT_YEAR}, {m.post.nDates} since); t = Newey-West. The weight used today is the all-history average shrunk toward 0 by t² / (t² + 1). bp = expected log spread over the horizon per unit of the criterion. The before / since columns split the same coefficients at {SPLIT_YEAR}: the study's effects held 2012–2020, and several reversed after the 2021–22 rate shock.
      </div>
      <ScrollTable maxHeight="64vh">
        <table className="w-full text-xs">
          <thead className={STICKY_HEAD}><tr className="border-b border-border">
            {th("label", "Criterion", "prk-setups-model-col-label", false)}{th("w", "Weight today (bp)", "prk-setups-model-col-w")}{th("t", "t (all history)", "prk-setups-model-col-t")}
            {th("pre", `Before ${SPLIT_YEAR}: bp (t)`, "prk-setups-model-col-pre")}{th("post", `${SPLIT_YEAR} on: bp (t)`, "prk-setups-model-col-post")}{th("status", `Since ${SPLIT_YEAR}`, "prk-setups-model-col-status")}
          </tr></thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id} className="border-b border-border/30" data-testid={`prk-setups-model-row-${r.id}`} data-status={r.st}>
                <td className="px-2 py-1">{r.label}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.w, 1)}</td>
                <td className={`px-2 py-1 text-right font-mono ${tCls(r.t)}`}>{fmtT(r.t)}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.pre, 1)} <span className={tCls(r.preT)}>({fmtT(r.preT)})</span></td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.post, 1)} <span className={tCls(r.postT)}>({fmtT(r.postT)})</span></td>
                <td className={`px-2 py-1 text-right ${STATUS_CLS[r.st]}`}>{STATUS_LABEL[r.st]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}

// ── Validate ───────────────────────────────────────────────────────────────

function ValidateView({ result }: { result: SetupsRunResult }) {
  /** `hit`: the stat is the hit rate minus 50 % (pp) — shown as the hit rate, t vs a coin flip. */
  const row = (label: string, hint: string, get: (x: HorizonResult) => ValStat, unit: string, d = 1, hit = false) => (
    <tr className="border-b border-border/30">
      <td className={`px-2 py-1 ${label.startsWith("  ") ? "pl-5" : ""}`}><Hinted id={hint} span><span>{label.trim()}</span></Hinted></td>
      {result.horizons.map((x) => { const v = get(x); return (
        <td key={x.h} className="px-2 py-1 text-right font-mono">{v.mean == null ? "—" : hit ? `${(50 + v.mean).toFixed(1)}%` : `${fmtBp(v.mean, d)}${unit}`} <span className={tCls(v.t)}>(t {fmtT(v.t)}{hit ? " vs 50%" : ""})</span>{v.pctPos != null && <span className="text-muted-foreground"> · {v.pctPos.toFixed(0)}% {hit ? "> 50%" : "+"}</span>}</td>
      ); })}
    </tr>
  );
  const period = (title: string, hint: string, which: "early" | "late") => {
    const g = (get: (p: PeriodVal) => ValStat) => (x: HorizonResult) => get(x.validation[which]);
    return (
      <>
        <tr className="border-b border-border bg-muted/30" data-testid={`prk-setups-val-${which}`}>
          <td className="px-2 py-1 font-medium" colSpan={result.horizons.length + 1}><Hinted id={hint} span><span>{title}</span></Hinted>
            <span className="text-muted-foreground font-normal"> · {result.horizons.map((x) => `${SETUPS_HORIZON_LABEL[x.h]} ${x.validation[which].topMinusBottom.dates}`).join(" / ")} month-ends</span></td>
        </tr>
        {row("  Ranking: top fifth − bottom fifth (bp)", "prk-setups-val-tmb", g((p) => p.topMinusBottom), "")}
        {row("  Ranking: rank IC", "prk-setups-val-ric", g((p) => p.rankIC), "", 3)}
        {row("  Pair calls: spread in the call's direction (bp)", "prk-setups-val-cs", g((p) => p.callSpread), "")}
        {row("  Pair calls: hit rate", "prk-setups-val-hit", g((p) => p.callHit), "", 1, true)}
      </>
    );
  };
  return (
    <div className="space-y-2" data-testid="prk-setups-validate">
      <div className="text-xs text-muted-foreground">Out of sample: at every month-end the model is re-fit using only months whose forward window had already closed, then scores every pair and ranks every name. Entries at the next close. Nothing here was seen by the model when it made the call. The record is also split at {SPLIT_YEAR}: the study behind these criteria used the whole sample, and its effects held 2012–2020 but not since (docs/pair-setups-v2-results.md).</div>
      <ScrollTable maxHeight="64vh">
        <table className="w-full text-xs">
          <thead className={STICKY_HEAD}><tr className="border-b border-border">
            <th className={`${HEAD_CELL} px-2 py-1 text-left text-muted-foreground`}>Measure</th>
            {result.horizons.map((x) => <th key={x.h} className={`${HEAD_CELL} px-2 py-1 text-right text-muted-foreground`}>{SETUPS_HORIZON_LABEL[x.h]} · {x.validation.topMinusBottom.dates} month-ends</th>)}
          </tr></thead>
          <tbody>
            {row("Ranking: top fifth − bottom fifth (bp)", "prk-setups-val-tmb", (x) => x.validation.topMinusBottom, "")}
            {row("Ranking: rank IC", "prk-setups-val-ric", (x) => x.validation.rankIC, "", 3)}
            {row("Pair calls: spread in the call's direction (bp)", "prk-setups-val-cs", (x) => x.validation.callSpread, "")}
            {row("Pair calls: hit rate", "prk-setups-val-hit", (x) => x.validation.callHit, "", 1, true)}
            {row("Pairs: IC of expected vs realized spread", "prk-setups-val-pic", (x) => x.validation.pairIC, "", 3)}
            {period(`Before ${SPLIT_YEAR}`, "prk-setups-val-early", "early")}
            {period(`${SPLIT_YEAR} on — the recent record`, "prk-setups-val-late", "late")}
            <tr className="border-b border-border/30"><td className="px-2 py-1">Calls per month-end</td>{result.horizons.map((x) => <td key={x.h} className="px-2 py-1 text-right font-mono">{x.validation.callsPerDate}</td>)}</tr>
            <tr><td className="px-2 py-1">Window</td>{result.horizons.map((x) => <td key={x.h} className="px-2 py-1 text-right font-mono text-muted-foreground">{x.validation.firstDate} → {x.validation.lastDate}</td>)}</tr>
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}
