// Ranking › Validate — walks the Table's composite (metrics, weights, signs over
// the current scope) forward through time. Kernel: lib/rankValidate.ts, run in
// workers/rankValidate.worker.ts (inline fallback). Consolidates the retired
// Factor Backtest / Relative Strength / Ridge Ranker pages
// (docs/ranking-validate-consolidation-plan.md).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Play, Square } from "lucide-react";
import { getMetricSeriesForTickers, getMetricSeries, type TimeValue } from "@/lib/dataService";
import { fundamentalInfo } from "@/lib/metricCatalog";
import { resolveDir } from "@/lib/rankingEngine";
import { createSweepPool } from "@/lib/sweepPool";
import { useLocalStorage } from "@/lib/useLocalStorage";
import {
  buildRankPanel, runRankValidate, DEFAULT_RV_CFG,
  type RankValidateCfg, type RankValidateResult, type RankValidatePayload, type RvHorizonSummary,
} from "@/lib/rankValidate";

export interface RankingValidateProps {
  /** Names in the Table's current scope (universe ∩ basket ∩ filters). */
  tickers: string[];
  metrics: string[];
  weights: Record<string, number>;
  dirs: Record<string, number>;
  /** Classification value of a name at a level key (for within-level scope). */
  groupOf: (ticker: string, levelKey: string) => string | undefined;
  levels: ReadonlyArray<{ key: string; label: string; fullLabel: string }>;
  pairsMode: boolean;
  /** The Table's metric data is still loading (its scope is not known yet). */
  loading?: boolean;
  /** Apply a fitted proposal to the Table's Weights. */
  onApply: (weights: Record<string, number>, dirs: Record<string, number>) => void;
}

interface ValCfg { years: number; every: number; alpha: number; tsWindow: number; scope: string; nBuckets: number; hitThreshold: number; lambda: number }
const DEFAULT_VAL_CFG: ValCfg = { years: 5, every: 1, alpha: 1, tsWindow: 504, scope: "universe", nBuckets: 5, hitThreshold: 0, lambda: 0.1 };
/** Batch-series takes ≤ 12 metrics per request. */
const BATCH_METRICS = 12;
const FFILL_MARKET = 21, FFILL_FUNDAMENTAL = 378;

const num2 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(2));
const pct1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const tone = (v: number | null | undefined) => ((v ?? 0) > 0 ? "text-emerald-400" : (v ?? 0) < 0 ? "text-rose-400" : "text-muted-foreground");
const tcls = (t: number | null | undefined) => (Math.abs(t ?? 0) >= 2 ? "font-semibold text-foreground" : "text-muted-foreground");

interface RunMeta { n: number; dropped: number; scopeLabel: string; ms: number; metrics: string[]; weights: number[]; dirs: Array<1 | -1> }

export default function RankingValidate({ tickers, metrics, weights, dirs, groupOf, levels, pairsMode, loading = false, onApply }: RankingValidateProps) {
  const [cfg, setCfg] = useLocalStorage<ValCfg>("reit-viz:ranking:validate-v1", DEFAULT_VAL_CFG);
  const c: ValCfg = { ...DEFAULT_VAL_CFG, ...(cfg ?? {}) };
  const patch = (p: Partial<ValCfg>) => setCfg({ ...c, ...p });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<RankValidateResult | null>(null);
  const [meta, setMeta] = useState<RunMeta | null>(null);
  const cancelRef = useRef(false);
  const scopeLevel = levels.find((l) => l.key === c.scope);
  const scopeValid = c.scope === "universe" || !!scopeLevel;

  const weightsArr = useMemo(() => metrics.map((m) => (weights[m] !== undefined ? weights[m] : 1)), [metrics, weights]);
  const dirsArr = useMemo(() => metrics.map((m) => resolveDir(m, dirs)), [metrics, dirs]);
  // The result describes the composite it was run on; flag when the Table has moved on.
  const stale = !!meta && (meta.metrics.join("|") !== metrics.join("|") || meta.weights.join(",") !== weightsArr.join(",") || meta.dirs.join(",") !== dirsArr.join(","));

  const run = useCallback(async () => {
    if (pairsMode) { setNote("Pairs are validated on Pair Rank › Validate."); return; }
    if (metrics.length === 0) { setNote("Pick at least one metric."); return; }
    if (tickers.length < DEFAULT_RV_CFG.minNames) { setNote(`Need at least ${DEFAULT_RV_CFG.minNames} names in scope.`); return; }
    setBusy(true); cancelRef.current = false; setNote(null); setResult(null); setMeta(null);
    const t0 = performance.now();
    try {
      setProgress(`loading ${metrics.length} metric${metrics.length === 1 ? "" : "s"} + closes for ${tickers.length} names…`);
      const closesBy: Record<string, TimeValue[]> = {};
      const valuesBy: Record<string, Record<string, TimeValue[]>> = {};
      for (const t of tickers) valuesBy[t] = {};
      const closeBatch = await getMetricSeriesForTickers(tickers, ["close"]);
      for (const t of tickers) closesBy[t] = closeBatch[t]?.close ?? [];
      // Closes are stored per ticker; if the batch did not carry them, fall back one by one.
      if (tickers.every((t) => !closesBy[t].length)) {
        let i = 0;
        await Promise.all(Array.from({ length: 8 }, async () => { for (;;) { const k = i++; if (k >= tickers.length || cancelRef.current) return; closesBy[tickers[k]] = await getMetricSeries(tickers[k], "close").catch(() => [] as TimeValue[]); setProgress(`loading closes ${k + 1}/${tickers.length}…`); } }));
      }
      if (cancelRef.current) return;
      for (let i = 0; i < metrics.length; i += BATCH_METRICS) {
        const chunk = metrics.slice(i, i + BATCH_METRICS);
        const got = await getMetricSeriesForTickers(tickers, chunk);
        for (const t of tickers) for (const m of chunk) valuesBy[t][m] = got[t]?.[m] ?? [];
        setProgress(`loading metrics ${Math.min(i + BATCH_METRICS, metrics.length)}/${metrics.length}…`);
        if (cancelRef.current) return;
      }
      const withCloses = tickers.filter((t) => closesBy[t].length >= 252);
      if (withCloses.length < DEFAULT_RV_CFG.minNames) throw new Error(`Only ${withCloses.length} name(s) have a year of closes.`);
      const ffill = metrics.map((m) => (fundamentalInfo(m) ? FFILL_FUNDAMENTAL : FFILL_MARKET));
      const panel = buildRankPanel(withCloses, metrics, closesBy, valuesBy, ffill);
      const empty = metrics.filter((_, k) => panel.values[k].every((row) => row.every((v) => !Number.isFinite(v))));
      if (empty.length === metrics.length) throw new Error(`No history for ${empty.join(", ")} on these names.`);
      let groups: number[] | undefined;
      let scopeLabel = "universe";
      if (scopeLevel) {
        const ids = new Map<string, number>();
        groups = withCloses.map((t) => { const g = groupOf(t, scopeLevel.key); if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
        scopeLabel = `within ${scopeLevel.fullLabel} (${ids.size} group${ids.size === 1 ? "" : "s"})`;
      }
      const kcfg: RankValidateCfg = {
        ...DEFAULT_RV_CFG, weights: weightsArr, dirs: dirsArr, alpha: c.alpha, tsWindow: c.tsWindow, tsMinBars: DEFAULT_RV_CFG.tsMinBars,
        groups, every: c.every, years: c.years, nBuckets: c.nBuckets, hitThreshold: c.hitThreshold, lambda: c.lambda,
      };
      setProgress("walking forward…");
      const pool = createSweepPool(() => new Worker(new URL("../../workers/rankValidate.worker.ts", import.meta.url), { type: "module" }), 1);
      let res: RankValidateResult | null = null;
      try {
        const payload: RankValidatePayload = { panel, cfg: kcfg };
        res = await pool.run<RankValidateResult>({ type: "validate", payload }, async () => runRankValidate(panel, kcfg), (msg) => { if (typeof msg?.done === "number") setProgress(`walking forward ${msg.done}/${msg.total}…`); });
      } finally { pool.terminate(); }
      if (cancelRef.current || !res) return;
      if (!res.rows.length) throw new Error("No rebalance date had enough scoreable names — widen the scope or shorten the horizon.");
      setResult(res);
      setMeta({ n: withCloses.length, dropped: tickers.length - withCloses.length, scopeLabel, ms: Math.round(performance.now() - t0), metrics: metrics.slice(), weights: weightsArr.slice(), dirs: dirsArr.slice() });
      if (empty.length) setNote(`No history for ${empty.join(", ")} — those members abstained.`);
    } catch (e: any) {
      setNote(e?.message ?? String(e));
    } finally { setBusy(false); setProgress(null); }
  }, [pairsMode, metrics, tickers, weightsArr, dirsArr, c.alpha, c.tsWindow, c.every, c.years, c.nBuckets, c.hitThreshold, c.lambda, scopeLevel, groupOf]);

  // Clear a stale note when the composite changes.
  useEffect(() => { if (note && !busy && !result) setNote(null); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [metrics.join("|")]);

  const apply = () => {
    if (!result?.fit || !meta) return;
    const f = result.fit;
    const w: Record<string, number> = {}; const d: Record<string, number> = {};
    meta.metrics.forEach((m, k) => { const pw = Math.round(f.weights[k] * 100) / 100; w[m] = pw < 0.05 ? 0 : pw; d[m] = f.signs[k] * meta.dirs[k]; });
    onApply(w, d);
  };

  return (
    <div className="flex flex-col h-full" data-testid="rk-validate">
      <div className="px-3 py-1.5 border-b border-border bg-card flex items-center gap-2 flex-wrap text-[11px]">
        <span className="font-semibold text-muted-foreground">Validate</span>
        <span className="text-muted-foreground" title="Score = Σ sign·weight·z over the names in scope at each rebalance (the Weights contract, higher = better), then forward returns. Nothing from the future enters a score.">the Table's composite, walked forward</span>
        <div className="h-4 w-px bg-border" />
        <span className="text-muted-foreground">Years</span>
        <Input type="number" step="1" min={1} max={15} value={c.years} onChange={(e) => patch({ years: Math.max(1, Math.min(15, +e.target.value || 5)) })} className="h-6 w-12 text-[11px] px-1" data-testid="rk-val-years" />
        <span className="text-muted-foreground">Rebalance</span>
        <Select value={String(c.every)} onValueChange={(v) => patch({ every: +v })}>
          <SelectTrigger className="h-6 text-[11px] w-auto min-w-[96px]" data-testid="rk-val-every"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="1" className="text-[11px]">Monthly</SelectItem>
            <SelectItem value="3" className="text-[11px]">Quarterly</SelectItem>
            <SelectItem value="6" className="text-[11px]">Semi-annual</SelectItem>
            <SelectItem value="12" className="text-[11px]">Annual</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">Scope</span>
        <Select value={scopeValid ? c.scope : "universe"} onValueChange={(v) => patch({ scope: v })}>
          <SelectTrigger className="h-6 text-[11px] w-auto min-w-[120px]" data-testid="rk-val-scope" title="Universe: z across every name in scope. Within a level: z inside each group and returns demeaned by the group — sector drift cannot masquerade as metric skill."><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="universe" className="text-[11px]">Universe</SelectItem>
            {levels.map((lv) => <SelectItem key={lv.key} value={lv.key} className="text-[11px]">Within {lv.fullLabel}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground" title="Share of each member that is the cross-sectional z (1 = the Table's composite). The rest is the name's own rolling time-series z of the metric — the Relative Strength blend.">XS share</span>
        <Input type="number" step="0.1" min={0} max={1} value={c.alpha} onChange={(e) => patch({ alpha: Math.max(0, Math.min(1, +e.target.value)) })} className="h-6 w-12 text-[11px] px-1" data-testid="rk-val-alpha" />
        {c.alpha < 1 && (<>
          <span className="text-muted-foreground">TS window</span>
          <Input type="number" step="21" min={0} max={2520} value={c.tsWindow} onChange={(e) => patch({ tsWindow: Math.max(0, +e.target.value || 0) })} className="h-6 w-16 text-[11px] px-1" data-testid="rk-val-tswindow" title="Rolling bars for the time-series z (0 = expanding)" />
        </>)}
        <span className="text-muted-foreground">Buckets</span>
        <Input type="number" step="1" min={2} max={10} value={c.nBuckets} onChange={(e) => patch({ nBuckets: Math.max(2, Math.min(10, +e.target.value || 5)) })} className="h-6 w-12 text-[11px] px-1" data-testid="rk-val-buckets-n" />
        <div className="h-4 w-px bg-border" />
        {busy ? (
          <Button size="sm" variant="destructive" className="h-6 px-2 text-[11px] gap-1" onClick={() => { cancelRef.current = true; }} data-testid="rk-val-cancel"><Square className="w-3 h-3" /> Cancel</Button>
        ) : (
          <Button size="sm" className="h-6 px-3 text-[11px] gap-1" onClick={() => void run()} disabled={pairsMode || metrics.length === 0 || loading} data-testid="rk-val-run" title={loading ? "Waiting for the Table's data (it defines the scope)" : undefined}><Play className="w-3 h-3" /> Run validation</Button>
        )}
        {loading && !busy && <span className="text-muted-foreground flex items-center gap-1" data-testid="rk-val-loading"><Loader2 className="w-3 h-3 animate-spin" /> loading the Table's data…</span>}
        {progress && <span className="text-muted-foreground flex items-center gap-1" data-testid="rk-val-progress"><Loader2 className="w-3 h-3 animate-spin" /> {progress}</span>}
        {note && <span className="text-amber-300" data-testid="rk-val-note">{note}</span>}
        {stale && !busy && <span className="text-amber-300" data-testid="rk-val-stale">Table composite changed since this run — run again.</span>}
      </div>

      <div className="flex-1 overflow-auto p-3 space-y-3 text-[11px]">
        {pairsMode && <div className="text-muted-foreground" data-testid="rk-val-pairs-note">Pairs mode ranks A/B pairs; their validation (judges, walk-forward, per-member) lives on <a className="underline" href="#/pair-rank">Pair Rank › Validate</a>.</div>}
        {!result && !busy && !pairsMode && (
          <div className="text-muted-foreground max-w-[820px] space-y-1" data-testid="rk-val-empty">
            <div>No validation yet. Run it to see whether the Table's composite ({metrics.length ? metrics.join(" + ") : "no metrics"}) has ranked forward returns on these {tickers.length} names: IC and top-minus-bottom bucket spread per horizon, each member alone, and a walk-forward fitted proposal for the weights and signs.</div>
            <div>Sign convention: higher composite = better (the Weights contract and the nightly alert). A composite that puts multiples on <span className="font-mono">+</span> will read a negative IC — that is the information; the fit proposes the flips.</div>
          </div>
        )}
        {busy && !result && <div className="flex items-center gap-2 text-sm text-muted-foreground h-24 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> {progress ?? "Starting…"}</div>}
        {result && meta && <ResultView r={result} meta={meta} apply={apply} />}
      </div>
    </div>
  );
}

function SummaryCard({ s, nBuckets, periodBars }: { s: RvHorizonSummary; nBuckets: number; periodBars: number }) {
  const overlap = s.h > periodBars;
  return (
    <div className="border border-border/60 rounded p-2" data-testid={`rk-val-summary-${s.label}`} title={overlap ? `${s.label} windows overlap across rebalances (Newey–West lag ${Math.ceil(s.h / periodBars) - 1}); with few independent periods the t-stats run optimistic — weigh the ${s.n > 0 ? "hit rates" : "counts"} too.` : undefined}>
      <div className="font-semibold mb-1">{s.label} forward · {s.n} rebalances{overlap ? <span className="text-muted-foreground font-normal"> · overlapping</span> : null}</div>
      <div className="grid grid-cols-3 gap-x-3 gap-y-1">
        <div><div className="text-muted-foreground">mean IC</div><div className={`font-mono text-sm ${tone(s.icMean)}`}>{num2(s.icMean)}</div></div>
        <div><div className="text-muted-foreground">IC t-stat</div><div className={`font-mono text-sm ${tcls(s.icT)}`}>{num2(s.icT)}</div></div>
        <div><div className="text-muted-foreground">IC &gt; 0</div><div className="font-mono text-sm">{pct1(s.icHit)}</div></div>
        <div><div className="text-muted-foreground">Q1−Q{nBuckets} / period</div><div className={`font-mono text-sm ${tone(s.lsMean)}`}>{pct1(s.lsMean)}</div></div>
        <div><div className="text-muted-foreground">spread t-stat</div><div className={`font-mono text-sm ${tcls(s.lsT)}`}>{num2(s.lsT)}</div></div>
        <div><div className="text-muted-foreground">spread &gt; 0</div><div className="font-mono text-sm">{pct1(s.lsHit)}</div></div>
      </div>
    </div>
  );
}

function ResultView({ r, meta, apply }: { r: RankValidateResult; meta: RunMeta; apply: () => void }) {
  const B = r.cfg.nBuckets;
  const f = r.fit;
  const good = !!f && (f.oosT ?? 0) >= 2 && (f.oosIc ?? 0) > 0;
  const first = r.rows[0]?.date, last = r.rows[r.rows.length - 1]?.date;
  // L−S equity sparkline.
  const W = 640, H = 64;
  const eq = r.equity.map((e) => e.ls);
  const lo = Math.min(1, ...eq), hi = Math.max(1, ...eq);
  const sx = (i: number) => (eq.length > 1 ? (i / (eq.length - 1)) * W : 0);
  const sy = (v: number) => (hi > lo ? H - 6 - ((v - lo) / (hi - lo)) * (H - 12) : H / 2);
  const path = eq.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join(" ");
  const bucketLabel = (b: number) => (b === 0 ? "Q1 (best)" : b === B - 1 ? `Q${B} (worst)` : `Q${b + 1}`);
  return (
    <div className="border border-border rounded" data-testid="rk-val-result">
      <div className="px-2 py-1.5 border-b border-border flex items-center gap-3 flex-wrap">
        <b>{meta.metrics.join(" + ")}</b>
        <span className="text-muted-foreground" data-testid="rk-val-head">{meta.n} names{meta.dropped ? ` (${meta.dropped} without a year of closes dropped)` : ""} · {meta.scopeLabel} · {r.rows.length} rebalances ({first} → {last}) · every {r.cfg.every} month-end{r.cfg.every === 1 ? "" : "s"} · XS share {r.cfg.alpha}{r.cfg.alpha < 1 ? ` (TS window ${r.cfg.tsWindow || "expanding"})` : ""} · {B} buckets · {(meta.ms / 1000).toFixed(1)}s</span>
      </div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 p-3">
        {r.summaries.map((s) => <SummaryCard key={s.label} s={s} nBuckets={B} periodBars={Math.max(1, r.cfg.every) * 21} />)}
      </div>

      {f && meta.metrics.length >= 2 && (
        <div className="px-3 pb-2" data-testid="rk-fit">
          <div className="flex items-center gap-2 flex-wrap">
            <b>Fitted weights</b>
            <span className="text-muted-foreground">walk-forward ridge (λ {f.lambda}) of {r.labels[0]} forward returns on the members' as-of scores · {f.rows.toLocaleString()} name-dates over {f.dates} rebalances · fits on earlier dates only:</span>
            <span className={`font-mono ${good ? "text-emerald-400" : "text-muted-foreground"}`} data-testid="rk-fit-oos">OOS IC {num2(f.oosIc)} (t {num2(f.oosT)}, {f.oosPeriods} periods)</span>
            <span className="text-muted-foreground">· in-sample {num2(f.inIc)} · composite as run {num2(r.summaries[0].icMean)}</span>
            <Button size="sm" variant={good ? "default" : "outline"} className="h-6 px-2 text-[11px]" onClick={apply} data-testid="rk-fit-apply" title="Write the proposed weights and signs into the Table's Weights. A suggestion — read the OOS IC first.">Apply to Weights</Button>
          </div>
          <div className="flex flex-wrap gap-1 mt-1">
            {meta.metrics.map((m, k) => {
              const w = Math.round(f.weights[k] * 100) / 100; const flip = f.signs[k] < 0;
              return (
                <span key={m} className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${flip ? "border-rose-500/40" : "border-border"}`} data-testid={`rk-fit-weight-${k}`} title={`current weight ${meta.weights[k]} (${meta.dirs[k] > 0 ? "+" : "−"}) → proposed ${w}${flip ? " and flip the sign" : ""}; raw coefficient ${f.raw[k].toExponential(2)}`}>
                  {m}: {meta.weights[k]} → <b>{w}</b>{flip ? " ⇄ flip" : ""}
                </span>
              );
            })}
          </div>
          {!good && <div className="text-[10px] text-amber-300 mt-1" data-testid="rk-fit-warn">The fitted composite does not beat noise out of sample (|t| &lt; 2) — on this universe the weights would fit noise. Shown for completeness; apply with care.</div>}
        </div>
      )}

      {meta.metrics.length >= 2 && (
        <div className="px-3 pb-3" data-testid="rk-val-members">
          <div className="mb-1"><b>By member</b> <span className="text-muted-foreground">— each metric alone (its own sign), same loop; the composite row is the blend. Bold t = |t| ≥ 2.</span></div>
          <table className="w-full">
            <thead className="text-[10px] text-muted-foreground"><tr>
              <th className="text-left pr-2 py-0.5">Metric</th><th className="text-right pr-2">w</th><th className="text-right pr-2">sign</th>
              <th className="text-right pr-2">IC {r.labels[0]}</th><th className="text-right pr-2">t</th><th className="text-right pr-2">IC &gt; 0</th><th className="text-right pr-2">Q1−Q{B} {r.labels[0]}</th>
              <th className="text-right pr-2">IC {r.labels[1]}</th><th className="text-right pr-2">t</th><th className="text-right pr-2">Q1−Q{B} {r.labels[1]}</th>
              <th className="text-right pr-2">IC {r.labels[3] ?? r.labels[r.labels.length - 1]}</th><th className="text-right pr-2">t</th>
            </tr></thead>
            <tbody>
              {[{ metric: "Composite", weight: null as number | null, dir: null as number | null, summaries: r.summaries, composite: true }, ...r.byMember.map((m) => ({ ...m, composite: false }))].map((m, k) => {
                const [a, b] = m.summaries; const z = m.summaries[3] ?? m.summaries[m.summaries.length - 1];
                return (
                  <tr key={k} className={`border-t border-border/40 font-mono ${m.composite ? "bg-card/60" : ""}`} data-testid={m.composite ? "rk-val-member-composite" : `rk-val-member-${k - 1}`}>
                    <td className={`pr-2 py-0.5 font-sans ${m.composite ? "font-semibold" : ""}`}>{m.metric}</td>
                    <td className="text-right pr-2">{m.weight ?? ""}</td><td className="text-right pr-2">{m.dir == null ? "" : m.dir > 0 ? "+" : "−"}</td>
                    <td className={`text-right pr-2 ${tone(a.icMean)}`}>{num2(a.icMean)}</td><td className={`text-right pr-2 ${tcls(a.icT)}`}>{num2(a.icT)}</td><td className="text-right pr-2">{pct1(a.icHit)}</td><td className={`text-right pr-2 ${tone(a.lsMean)}`}>{pct1(a.lsMean)}</td>
                    <td className={`text-right pr-2 ${tone(b?.icMean)}`}>{num2(b?.icMean)}</td><td className={`text-right pr-2 ${tcls(b?.icT)}`}>{num2(b?.icT)}</td><td className={`text-right pr-2 ${tone(b?.lsMean)}`}>{pct1(b?.lsMean)}</td>
                    <td className={`text-right pr-2 ${tone(z?.icMean)}`}>{num2(z?.icMean)}</td><td className={`text-right pr-2 ${tcls(z?.icT)}`}>{num2(z?.icT)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="px-3 pb-3" data-testid="rk-val-buckets">
        <div className="mb-1"><b>Buckets</b> <span className="text-muted-foreground">— pooled forward returns of each composite bucket per horizon (mean / median / hit ≥ {pct1(r.cfg.hitThreshold)}); group-relative when the scope is a level.</span></div>
        <table className="w-full">
          <thead className="text-[10px] text-muted-foreground"><tr>
            <th className="text-left pr-2 py-0.5">Bucket</th>
            {r.labels.map((l) => <th key={l} colSpan={3} className="text-center pr-2 border-l border-border/40">{l}</th>)}
          </tr><tr>
            <th />
            {r.labels.map((l) => [<th key={l + "m"} className="text-right pr-2 border-l border-border/40">mean</th>, <th key={l + "d"} className="text-right pr-2">median</th>, <th key={l + "h"} className="text-right pr-2">hit</th>])}
          </tr></thead>
          <tbody>
            {Array.from({ length: B }, (_, b) => (
              <tr key={b} className="border-t border-border/40 font-mono" data-testid={`rk-val-bucket-${b}`}>
                <td className="pr-2 py-0.5 font-sans">{bucketLabel(b)}</td>
                {r.horizons.map((h) => { const s = r.buckets.find((x) => x.h === h && x.bucket === b)!; return [
                  <td key={h + "m"} className={`text-right pr-2 border-l border-border/40 ${tone(s.mean)}`}>{pct1(s.mean)}</td>,
                  <td key={h + "d"} className="text-right pr-2">{pct1(s.median)}</td>,
                  <td key={h + "h"} className="text-right pr-2">{pct1(s.hit)}</td>,
                ]; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {r.quadrant && (
        <div className="px-3 pb-3" data-testid="rk-val-quadrant">
          <div className="mb-1"><b>Quadrant</b> <span className="text-muted-foreground">— two members: median split on each (sign applied, so "good" = the better half); forward returns of the four cells, and "both good" minus the rest per rebalance.</span></div>
          <div className="flex flex-wrap gap-3">
            <table>
              <thead className="text-[10px] text-muted-foreground"><tr><th className="text-left pr-3 py-0.5">Cell</th>{r.labels.map((l) => <th key={l} className="text-right pr-3">{l} mean</th>)}<th className="text-right pr-2">n</th></tr></thead>
              <tbody>
                {(["both", "m1", "m2", "neither"] as const).map((key) => { const cells = r.quadrant!.cells.filter((c) => c.key === key); return (
                  <tr key={key} className="border-t border-border/40 font-mono" data-testid={`rk-val-quad-${key}`}>
                    <td className="pr-3 py-0.5 font-sans">{cells[0]?.label}</td>
                    {r.horizons.map((h) => { const c = cells.find((x) => x.h === h)!; return <td key={h} className={`text-right pr-3 ${tone(c.mean)}`}>{pct1(c.mean)}</td>; })}
                    <td className="text-right pr-2 text-muted-foreground">{cells[0]?.n ?? 0}</td>
                  </tr>
                ); })}
              </tbody>
            </table>
            <table>
              <thead className="text-[10px] text-muted-foreground"><tr><th className="text-left pr-3 py-0.5">Both good − rest</th><th className="text-right pr-3">mean</th><th className="text-right pr-3">t</th><th className="text-right pr-3">&gt; 0</th><th className="text-right pr-2">dates</th></tr></thead>
              <tbody>
                {r.quadrant.brMinusRest.map((q) => (
                  <tr key={q.label} className="border-t border-border/40 font-mono" data-testid={`rk-val-quad-br-${q.label}`}>
                    <td className="pr-3 py-0.5 font-sans">{q.label}</td><td className={`text-right pr-3 ${tone(q.mean)}`}>{pct1(q.mean)}</td><td className={`text-right pr-3 ${tcls(q.t)}`}>{num2(q.t)}</td><td className="text-right pr-3">{pct1(q.hit)}</td><td className="text-right pr-2 text-muted-foreground">{q.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {eq.length > 1 && (<>
        <div className="px-3 pb-1 text-[10px] text-muted-foreground">Compounded Q1 − Q{B} over each rebalance period (raw returns, equal-weight, rebalanced every {r.cfg.every} month-end{r.cfg.every === 1 ? "" : "s"}) · ends at <span className={`font-mono ${tone(eq[eq.length - 1] - 1)}`} data-testid="rk-val-equity-end">{eq[eq.length - 1].toFixed(2)}×</span> · long alone {r.equity[r.equity.length - 1].long.toFixed(2)}× · short alone {r.equity[r.equity.length - 1].short.toFixed(2)}×</div>
        <div className="px-3 pb-3"><svg width={W} height={H} className="block max-w-full" viewBox={`0 0 ${W} ${H}`} data-testid="rk-val-spark">
          <line x1={0} x2={W} y1={sy(1)} y2={sy(1)} stroke="rgba(148,163,184,0.35)" strokeDasharray="3 3" />
          <path d={path} fill="none" stroke={eq[eq.length - 1] >= 1 ? "#10b981" : "#f43f5e"} strokeWidth={1.5} />
        </svg></div>
      </>)}

      {r.latest && (
        <div className="px-3 pb-3" data-testid="rk-val-latest">
          <div className="mb-1"><b>As of {r.latest.date}</b> <span className="text-muted-foreground">— today's cross-section under this scorer{r.cfg.alpha < 1 || r.cfg.groups ? " (differs from the Table: TS blend / within-level z)" : ""}:</span></div>
          <div className="flex flex-wrap gap-1 font-mono text-[10px]">
            {r.latest.scores.slice(0, 8).map((s) => <span key={s.ticker} className="px-1.5 py-0.5 rounded border border-emerald-500/40" title={`composite ${s.score.toFixed(2)}`}>{s.ticker} {s.score.toFixed(2)}</span>)}
            <span className="text-muted-foreground px-1">…</span>
            {r.latest.scores.slice(-8).map((s) => <span key={s.ticker} className="px-1.5 py-0.5 rounded border border-rose-500/40" title={`composite ${s.score.toFixed(2)}`}>{s.ticker} {s.score.toFixed(2)}</span>)}
          </div>
        </div>
      )}

      <div className="max-h-[360px] overflow-auto border-t border-border">
        <table className="w-full">
          <thead className="sticky top-0 bg-card text-[10px] text-muted-foreground"><tr>
            <th className="text-left px-2 py-1">Rebalance</th><th className="text-right px-2">n</th>
            {r.labels.map((l) => [<th key={l + "i"} className="text-right px-2 border-l border-border/40">IC {l}</th>, <th key={l + "s"} className="text-right px-2">Q1−Q{B} {l}</th>])}
          </tr></thead>
          <tbody>
            {r.rows.slice().reverse().map((row) => (
              <tr key={row.date} className="border-t border-border/40 font-mono" data-testid={`rk-val-row-${row.date}`}>
                <td className="px-2 py-0.5">{row.date}</td><td className="text-right px-2">{row.n}</td>
                {r.labels.map((l, hi) => [
                  <td key={l + "i"} className={`text-right px-2 border-l border-border/40 ${tone(row.ic[hi])}`}>{num2(row.ic[hi])}</td>,
                  <td key={l + "s"} className={`text-right px-2 ${tone(row.ls[hi])}`}>{pct1(row.ls[hi])}</td>,
                ])}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
