// Pair Rank › Setups (docs/pair-setups-plan.md): every pair's long / short call from the
// MA-extension / pullback / percentile / HARSI study, a learned walk-forward model per
// horizon (1M / 2M / 3M), the 1..N stock ranking (Pair Rank's aggregate / nameStats) and
// the model's out-of-sample record. Heavy work runs in workers/pairSetups.worker.ts.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Play, Loader2, ExternalLink, AlertTriangle, ArrowUpDown, ChevronUp, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { ScrollTable, STICKY_HEAD, HEAD_CELL } from "@/components/ScrollTable";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { MA_TYPES, type MaType } from "@/lib/maEngine";
import { SETUPS_DEFAULTS, SETUPS_HORIZON_LABEL, type SetupsCfg } from "@/lib/pairSetups";
import type { SetupsRunResult, HorizonResult, PairCall, ValStat } from "@/lib/pairSetupsRun";
import type { Aggregation } from "@/lib/pairRank";

const SETTINGS_KEY = "reit-viz:pair-rank:setups-v1";
interface Settings { maDType: MaType; maDLen: number; maWType: MaType; maWLen: number; zMin: number; aggregation: Aggregation; market: boolean; h: number; view: View }
type View = "rank" | "pairs" | "model" | "validate";
const DEFAULTS: Settings = {
  maDType: SETUPS_DEFAULTS.maDaily.type, maDLen: SETUPS_DEFAULTS.maDaily.len,
  maWType: SETUPS_DEFAULTS.maWeekly.type, maWLen: SETUPS_DEFAULTS.maWeekly.len,
  zMin: 1, aggregation: "mean", market: true, h: 21, view: "rank",
};
const MAX_LEGS = 300;
const PHASE_LABEL: Record<string, string> = { load: "Loading prices", legs: "Preparing legs", pairs: "Pair states", fit: "Fitting the model", validate: "Walk-forward validation" };

function loadSettings(): Settings {
  try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null"); return s ? { ...DEFAULTS, ...s } : DEFAULTS; } catch { return DEFAULTS; }
}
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

export function PairSetupsTab({ legs }: { legs: string[] }) {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const patch = (p: Partial<Settings>) => setSettings((s) => { const n = { ...s, ...p }; try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(n)); } catch { /* storage off */ } return n; });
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
              {([["rank", "Ranking"], ["pairs", "Pair calls"], ["model", "Model"], ["validate", "Validate"]] as [View, string][]).map(([v, label]) => (
                <Hinted key={v} id={`prk-setups-view-${v}`}><button onClick={() => patch({ view: v })} data-testid={`prk-setups-view-${v}`}
                  className={`px-2.5 py-0.5 text-[11px] font-medium rounded ${settings.view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{label}</button></Hinted>
              ))}
            </div>
          </div>
          {!H.model && <div className="text-xs text-amber-300">Not enough history to fit the {SETUPS_HORIZON_LABEL[H.h]} model (needs 24 month-ends of training).</div>}
          {settings.view === "rank" && <RankView result={result} H={H} />}
          {settings.view === "pairs" && <PairsView result={result} H={H} zMin={result.zMin} />}
          {settings.view === "model" && <ModelView result={result} />}
          {settings.view === "validate" && <ValidateView result={result} />}
        </>
      )}
      {!result && !busy && !error && !tooMany && legs.length < 3 && <div className="text-xs text-muted-foreground">Pick at least 3 names in scope.</div>}
    </div>
  );
}

// ── Ranking ────────────────────────────────────────────────────────────────

type RankKey = "rank" | "ticker" | "score" | "edge" | "long" | "short" | "neutral" | "agree";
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
  const rows = useMemo(() => H.order.map((idx, r) => {
    const st = H.stats.find((s) => s.idx === idx);
    return { idx, rank: r + 1, ticker: result.legs[idx], score: H.score[idx], edge: H.avgEdgeBp[idx], long: st?.wins ?? 0, short: st?.losses ?? 0, neutral: st?.neutral ?? 0, agree: st ? st.agreement * 100 : null };
  }), [H, result.legs]);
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
          {th("neutral", "No call", "prk-setups-col-neutral")}{th("agree", "Agree %", "prk-setups-col-agree")}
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

type PairKey = "pair" | "edge" | "z";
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
      .filter((r) => (!callsOnly || r.z >= zMin) && (!needle || result.legs[r.long].includes(needle) || result.legs[r.short].includes(needle)));
  }, [H, q, callsOnly, zMin, result.legs]);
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
            <th className={`${HEAD_CELL} px-2 py-1 text-left`}><Hinted id="prk-setups-col-why" span><span className="text-muted-foreground">Main reasons (bp toward the long leg)</span></Hinted></th>
          </tr></thead>
          <tbody>
            {sorted.slice(0, cap).map((r) => (
              <tr key={`${r.c.i}-${r.c.j}`} className={`border-b border-border/30 cursor-pointer hover:bg-accent/30 ${sel === r.c ? "bg-accent/40" : ""}`} onClick={() => setSel(r.c)} data-testid={`prk-setups-pair-${result.legs[r.long]}-${result.legs[r.short]}`}>
                <td className="px-2 py-1 font-mono"><span className="text-emerald-400 font-semibold">{result.legs[r.long]}</span> / <span className="text-red-400">{result.legs[r.short]}</span>{r.z < zMin && <span className="text-muted-foreground"> (no call)</span>}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtBp(r.edge, 1)}</td>
                <td className="px-2 py-1 text-right font-mono">{r.z.toFixed(2)}</td>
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

function PairDetail({ result, H, c, onClose }: { result: SetupsRunResult; H: HorizonResult; c: PairCall; onClose: () => void }) {
  const flip = c.z < 0;
  const long = result.legs[flip ? c.j : c.i], short = result.legs[flip ? c.i : c.j];
  return (
    <div className="border border-border rounded p-3 text-xs space-y-2" data-testid="prk-setups-detail">
      <div className="flex items-center gap-3">
        <span className="font-semibold">Long <span className="text-emerald-400 font-mono">{long}</span> / short <span className="text-red-400 font-mono">{short}</span></span>
        <span className="text-muted-foreground">expected {fmtBp(flip ? -c.edgeBp : c.edgeBp, 1)} bp over {SETUPS_HORIZON_LABEL[H.h]} · z {Math.abs(c.z).toFixed(2)}{Math.abs(c.z) < result.zMin ? " (below the call threshold)" : ""}</span>
        <Hinted id="prk-setups-detail-open"><Button size="sm" variant="outline" className="h-6 px-2 text-xs gap-1 ml-auto" onClick={() => navigateToPairs(long, short)} data-testid="prk-setups-detail-open"><ExternalLink className="w-3 h-3" /> Open in Pairs</Button></Hinted>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onClose} data-testid="prk-setups-detail-close">Close</Button>
      </div>
      <div className="text-muted-foreground">The largest contributions (bp toward {long}); the rest of the model's {result.features.length} criteria add the remainder of the edge.</div>
      <ul className="space-y-0.5">
        {c.top.map(([k, bp]) => <li key={k} className="font-mono"><span className={(flip ? -bp : bp) >= 0 ? "text-emerald-400" : "text-red-400"}>{fmtBp(flip ? -bp : bp, 1)} bp</span> <span className="font-sans text-foreground">{result.features[k]?.label}</span></li>)}
      </ul>
    </div>
  );
}

// ── Model ──────────────────────────────────────────────────────────────────

function ModelView({ result }: { result: SetupsRunResult }) {
  return (
    <div className="space-y-2" data-testid="prk-setups-model">
      <div className="text-xs text-muted-foreground">How much each criterion is worth, per horizon, from every month-end since the start of the data (cross-sectional regression on pair spreads, averaged over time; t = Newey-West). The weight used for today's calls is the average shrunk toward 0 by t² / (t² + 1), so weak criteria count for little. bp = expected log spread over the horizon per unit of the criterion.</div>
      <ScrollTable maxHeight="64vh">
        <table className="w-full text-xs">
          <thead className={STICKY_HEAD}><tr className="border-b border-border">
            <th className={`${HEAD_CELL} px-2 py-1 text-left text-muted-foreground`}>Criterion</th>
            {result.horizons.map((x) => <th key={x.h} className={`${HEAD_CELL} px-2 py-1 text-right text-muted-foreground`} colSpan={2}>{SETUPS_HORIZON_LABEL[x.h]} ({x.model?.nDates ?? 0} month-ends)</th>)}
          </tr></thead>
          <tbody>
            {result.features.map((ft, k) => (
              <tr key={ft.id} className="border-b border-border/30" data-testid={`prk-setups-model-row-${ft.id}`}>
                <td className="px-2 py-1">{ft.label}</td>
                {result.horizons.map((x) => (
                  <Fragment key={x.h}>
                    <td className="px-2 py-1 text-right font-mono">{x.model ? fmtBp(x.model.w[k] * 1e4, 1) : "—"}</td>
                    <td className={`px-2 py-1 text-right font-mono ${tCls(x.model?.t[k])}`}>t {fmtT(x.model?.t[k])}</td>
                  </Fragment>
                ))}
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
      <td className="px-2 py-1"><Hinted id={hint} span><span>{label}</span></Hinted></td>
      {result.horizons.map((x) => { const v = get(x); return (
        <td key={x.h} className="px-2 py-1 text-right font-mono">{v.mean == null ? "—" : hit ? `${(50 + v.mean).toFixed(1)}%` : `${fmtBp(v.mean, d)}${unit}`} <span className={tCls(v.t)}>(t {fmtT(v.t)}{hit ? " vs 50%" : ""})</span>{v.pctPos != null && <span className="text-muted-foreground"> · {v.pctPos.toFixed(0)}% {hit ? "> 50%" : "+"}</span>}</td>
      ); })}
    </tr>
  );
  return (
    <div className="space-y-2" data-testid="prk-setups-validate">
      <div className="text-xs text-muted-foreground">Out of sample: at every month-end the model is re-fit using only months whose forward window had already closed, then scores every pair and ranks every name. Entries at the next close. Nothing here was seen by the model when it made the call.</div>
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
            {row("Ranking top − bottom, 2012–18 (bp)", "prk-setups-val-early", (x) => x.validation.early.topMinusBottom, "")}
            {row("Ranking top − bottom, 2019 on (bp)", "prk-setups-val-late", (x) => x.validation.late.topMinusBottom, "")}
            <tr className="border-b border-border/30"><td className="px-2 py-1">Calls per month-end</td>{result.horizons.map((x) => <td key={x.h} className="px-2 py-1 text-right font-mono">{x.validation.callsPerDate}</td>)}</tr>
            <tr><td className="px-2 py-1">Window</td>{result.horizons.map((x) => <td key={x.h} className="px-2 py-1 text-right font-mono text-muted-foreground">{x.validation.firstDate} → {x.validation.lastDate}</td>)}</tr>
          </tbody>
        </table>
      </ScrollTable>
    </div>
  );
}
