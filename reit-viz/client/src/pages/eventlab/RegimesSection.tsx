// Event Lab › Performance › Regimes (docs/macro-regimes-plan.md R1): each name's
// returns split by the macro state known at the time — 10Y rising / falling,
// CPI accelerating, Fed hiking, curve, credit… — with every regime parameter
// editable and a sensitivity grid that shows how the result moves with them.
// Workbook names come from the server (with vs-subindustry); baskets, pairs and
// names outside the workbook run the same engine in a worker (absolute only).
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { OpenInChartsButton } from "@/components/OpenInChartsButton";
import { compositeChartSymbol } from "./SeasonalSections";
import { loadLegCloses, mapPool } from "@/lib/pairLegSeries";
import {
  DRIVERS, REGIME_PRESETS, DEFAULT_REGIME_SPEC, normalizeSpec, regimeTimeline, spells, timelineSummary, defaultConfirm, MIN_EPISODES, MIN_DAYS,
  type DriverId, type RegimeSpec, type KnownPoint, type SensAxes, type SensCell, type Transform, type RegimeMode,
} from "@shared/macroRegimes";

export interface RegimeCfg {
  spec: RegimeSpec;
  /** Preset the spec came from (null once edited). */
  preset: string | null;
  basis: "rel" | "abs";
  hideFlat: boolean;
  showSens: boolean;
}
export const REGIME_CFG_DEFAULTS: RegimeCfg = { spec: DEFAULT_REGIME_SPEC, preset: REGIME_PRESETS[0].key, basis: "rel", hideFlat: false, showSens: false };
export function hydrateRegimeCfg(x: any): RegimeCfg {
  if (!x || typeof x !== "object") return REGIME_CFG_DEFAULTS;
  return {
    spec: normalizeSpec(x.spec),
    preset: typeof x.preset === "string" && REGIME_PRESETS.some((p) => p.key === x.preset) ? x.preset : null,
    basis: x.basis === "abs" ? "abs" : "rel",
    hideFlat: !!x.hideFlat,
    showSens: !!x.showSens,
  };
}

export interface RegimeComposite { key: string; isBasket?: boolean; isPair?: boolean; bars: { date: string; close: number }[] }

interface Props {
  /** Scope rows (workbook rows + price-only rows flagged `priceOnly`). */
  rows: any[];
  composites: RegimeComposite[];
  basketIdByName?: ReadonlyMap<string, string>;
  cfg: RegimeCfg;
  setCfg: (p: Partial<RegimeCfg>) => void;
}

const STATE_COLORS = ["#f59e0b", "#38bdf8", "#71717a"];
const STATE_TEXT = ["text-amber-400", "text-sky-400", "text-zinc-400"];
const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
const fmt = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
const tone = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "text-muted-foreground" : v > 0 ? "text-emerald-400" : v < 0 ? "text-rose-400" : "");
const today = () => new Date().toISOString().slice(0, 10);
const STATS = ["Ann", "Avg", "Med", "Win", "Ep"] as const;
type Stat = (typeof STATS)[number];
const STAT_LABEL: Record<Stat, string> = { Ann: "Ann %", Avg: "Avg 1M", Med: "Med 1M", Win: "Win %", Ep: "Ep" };
const STAT_TITLE: Record<Stat, string> = {
  Ann: "Annualised return on days that started in this state (vs Subind: mean daily excess over the subindustry × 252)",
  Avg: "Mean return of 21-trading-day blocks inside this state's spells",
  Med: "Median return of 21-trading-day blocks inside this state's spells — the typical month, not dragged around by one big one",
  Win: "Share of those 21-day blocks that were positive",
  Ep: "Separate spells of this state inside the name's history — the independent evidence; days within one spell are not independent",
};

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/** Number input that keeps what you type until it parses (so "0." or "-" don't snap back). */
function NumField({ value, onChange, step, min, max, w = "w-16", testId, title }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; w?: string; testId?: string; title?: string }) {
  const [draft, setDraft] = useState(String(value));
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; setDraft(String(value)); } }, [value]);
  return (
    <Input type="number" value={draft} step={step} min={min} max={max} title={title}
      onChange={(e) => { setDraft(e.target.value); const v = parseFloat(e.target.value); if (Number.isFinite(v)) { last.current = v; onChange(v); } }}
      className={`h-6 ${w} text-[11px] text-right`} data-testid={testId} />
  );
}

/** Run the worker; inline fallback when a worker can't start. */
function runRegimeWorker<T>(type: "stats" | "sens", payload: unknown, inline: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../../workers/macroRegimes.worker.ts", import.meta.url), { type: "module" }); }
    catch { inline().then(resolve, reject); return; }
    w.onmessage = (e) => { w.terminate(); if (e.data.type === "result") resolve(e.data.result as T); else reject(new Error(e.data.error)); };
    w.onerror = () => { w.terminate(); inline().then(resolve, reject); };
    w.postMessage({ type, payload });
  });
}

async function inlineStats(known: KnownPoint[], spec: RegimeSpec, end: string, items: { key: string; dates: string[]; closes: number[] }[]) {
  const m = await import("@shared/macroRegimes");
  const tl = m.regimeTimeline(known, spec, end);
  const out: Record<string, Record<string, number | null>> = {};
  for (const it of items) out[it.key] = m.flattenStats(m.seriesRegimeStats(it.dates, it.closes, tl));
  return out;
}

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error("The server doesn't have the regimes route yet");
  const j = JSON.parse(text);
  if (!res.ok) throw new Error(j?.error ?? `HTTP ${res.status}`);
  return j;
}

export function RegimesSection({ rows, composites, basketIdByName, cfg, setCfg }: Props) {
  const spec = useMemo(() => normalizeSpec(cfg.spec), [cfg.spec]);
  const drv = DRIVERS[spec.driver];
  const setSpec = (p: Partial<RegimeSpec>) => setCfg({ spec: normalizeSpec({ ...spec, ...p }), preset: null });
  const specKey = JSON.stringify(spec);
  const dSpecKey = useDebounced(specKey, 350);
  const dSpec = useMemo(() => JSON.parse(dSpecKey) as RegimeSpec, [dSpecKey]);
  const end = useMemo(today, []);
  const rel = cfg.basis === "rel";

  // ── Data ──
  const serverQ = useQuery({
    queryKey: ["/perf-regimes", dSpecKey],
    staleTime: 10 * 60 * 1000,
    placeholderData: (prev: any) => prev,
    queryFn: () => getJson(`/api/performance/regimes?spec=${encodeURIComponent(dSpecKey)}`),
  });
  const knownQ = useQuery({
    queryKey: ["/perf-regimes-known", dSpec.driver, dSpec.transform],
    staleTime: 30 * 60 * 1000,
    queryFn: async () => (await getJson(`/api/performance/regimes/known?driver=${dSpec.driver}&transform=${dSpec.transform}`)).known as KnownPoint[],
  });
  const tl = useMemo(() => (knownQ.data ? regimeTimeline(knownQ.data, dSpec, end) : null), [knownQ.data, dSpec, end]);
  const summary = useMemo(() => (tl ? timelineSummary(tl) : null), [tl]);
  const names = tl?.names ?? (serverQ.data?.names as string[] | undefined) ?? drv.dirNames;
  const nStates = tl?.nStates ?? serverQ.data?.nStates ?? 3;

  // Price-only scope names (outside the workbook): closes from the leg loader.
  const priceOnly = useMemo(() => rows.filter((r) => r.priceOnly).map((r) => String(r.ticker)), [rows]);
  const poQ = useQuery({
    queryKey: ["/perf-regimes-po", priceOnly.join(",")],
    enabled: priceOnly.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const out: { key: string; dates: string[]; closes: number[] }[] = [];
      await mapPool(priceOnly, 6, async (sym) => {
        const pts = await loadLegCloses(sym).catch(() => []);
        if (pts.length > 250) out.push({ key: sym, dates: pts.map((p) => p.time), closes: pts.map((p) => p.value) });
      });
      return out;
    },
  });
  const items = useMemo(() => [
    ...(poQ.data ?? []),
    ...composites.filter((c) => c.bars.length > 250).map((c) => ({ key: c.key, dates: c.bars.map((b) => b.date), closes: c.bars.map((b) => b.close) })),
  ], [poQ.data, composites]);
  const itemsKey = useMemo(() => items.map((i) => `${i.key}:${i.dates.length}`).join("|"), [items]);
  const workerQ = useQuery({
    queryKey: ["/perf-regimes-w", dSpecKey, itemsKey],
    enabled: !!knownQ.data && items.length > 0,
    staleTime: 10 * 60 * 1000,
    placeholderData: (prev: any) => prev,
    queryFn: () => runRegimeWorker<Record<string, Record<string, number | null>>>("stats", { known: knownQ.data, spec: dSpec, end, items }, () => inlineStats(knownQ.data!, dSpec, end, items)),
  });

  // ── Rows ──
  const allRows = useMemo(() => {
    const scope = new Set(rows.filter((r) => !r.priceOnly).map((r) => String(r.ticker)));
    const wb = ((serverQ.data?.rows ?? []) as any[]).filter((r) => scope.has(r.ticker));
    const w = workerQ.data ?? {};
    const po = rows.filter((r) => r.priceOnly && w[r.ticker]).map((r) => ({ ticker: r.ticker, name: r.name || r.ticker, priceOnly: true, ...w[r.ticker] }));
    const comp = composites.filter((c) => w[c.key]).map((c) => ({ ticker: c.key, name: c.isPair ? "Pair · ratio" : "Basket", isBasket: c.isBasket, isPair: c.isPair, ...w[c.key] }));
    return [...wb, ...po, ...comp];
  }, [rows, serverQ.data, workerQ.data, composites]);

  const showFlat = nStates === 3 && !cfg.hideFlat && (summary ? summary.share[2] > 0 : true);
  const stateIdx = showFlat ? [0, 1, 2] : [0, 1];
  const field = (k: number, s: Stat) => `s${k}${s}${rel && s !== "Ep" ? "Rel" : ""}`;
  const spreadField = rel ? "spreadRel" : "spread";
  const luckField = rel ? "luckRel" : "luck";
  const basisLbl = rel ? " vs Subind" : "";

  const filterCols = useMemo<FilterColumn<any>[]>(() => {
    const cols: FilterColumn<any>[] = [
      { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
      { key: "name", type: "text", label: "Name", get: (r) => r.name },
    ];
    for (let k = 0; k < 3; k++) for (const s of STATS) {
      const f = `s${k}${s}${rel && s !== "Ep" ? "Rel" : ""}`;
      cols.push({ key: `s${k}${s}`, type: "num", label: `${names[k]} · ${STAT_LABEL[s]}${s === "Ep" ? "" : basisLbl}`, get: (r) => r[f] ?? null });
    }
    cols.push({ key: "spread", type: "num", label: `${names[0]} − ${names[1]}${basisLbl} (%/yr)`, get: (r) => r[spreadField] ?? null });
    cols.push({ key: "luck", type: "num", label: "Luck (share of time-shifted regimes with a gap this wide)", get: (r) => r[luckField] ?? null });
    return cols;
  }, [names, rel, basisLbl, spreadField, luckField]);
  const cf = useColumnFilters(filterCols, { persistKey: "perf-regimes" });
  const [sortKey, setSortKey] = useState("spread");
  const [sortAsc, setSortAsc] = useState(false);
  const sortVal = (r: any, k: string): number | string | null => {
    if (k === "ticker" || k === "name") return String(r[k] ?? "");
    if (k === "spread") return r[spreadField] ?? null;
    if (k === "luck") return r[luckField] ?? null;
    const m = /^s(\d)(Ann|Avg|Med|Win|Ep)$/.exec(k);
    return m ? r[field(+m[1], m[2] as Stat)] ?? null : null;
  };
  const shown = useMemo(() => {
    const f = cf.apply(allRows);
    return [...f].sort((a, b) => {
      const x = sortVal(a, sortKey), y = sortVal(b, sortKey);
      if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1;
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return sortAsc ? c : -c;
    });
  }, [allRows, cf, sortKey, sortAsc, rel]); // eslint-disable-line react-hooks/exhaustive-deps

  const th = (k: string, text: string, cls = "text-right", title?: string) => (
    <th className={`px-1.5 py-1 font-medium whitespace-nowrap ${cls}`} title={title}>
      <span className="inline-flex items-center gap-0.5">
        <button className="hover:text-foreground" onClick={() => { if (sortKey === k) setSortAsc(!sortAsc); else { setSortKey(k); setSortAsc(k === "ticker" || k === "name" || k === "luck"); } }} data-testid={`rg-sort-${k}`}>
          {text}{sortKey === k ? (sortAsc ? " ▲" : " ▼") : ""}
        </button>
        <ColumnFilterButton cf={cf} columnKey={k} rows={allRows} />
      </span>
    </th>
  );

  // ── Sensitivity ──
  const [sensTarget, setSensTarget] = useState<string>("");
  const target = sensTarget ? allRows.find((r) => r.ticker === sensTarget) : null;
  const targetItem = target && (target.isBasket || target.isPair || target.priceOnly) ? items.find((i) => i.key === target.ticker) : null;
  const scopeTickers = useMemo(() => rows.filter((r) => !r.priceOnly).map((r) => String(r.ticker)), [rows]);
  const sensQ = useQuery({
    queryKey: ["/perf-regimes-sens", dSpecKey, scopeTickers.join(","), targetItem ? "" : sensTarget],
    enabled: cfg.showSens,
    staleTime: 10 * 60 * 1000,
    placeholderData: (prev: any) => prev,
    queryFn: () => getJson("/api/performance/regimes/sensitivity", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ spec: dSpec, tickers: scopeTickers, ticker: targetItem ? undefined : sensTarget || undefined }) }) as Promise<{ axes: SensAxes; cells: SensCell[]; names: number; ticker: string | null }>,
  });
  const sensOneQ = useQuery({
    queryKey: ["/perf-regimes-sens-one", dSpecKey, targetItem?.key ?? ""],
    enabled: cfg.showSens && !!targetItem && !!knownQ.data,
    staleTime: 10 * 60 * 1000,
    queryFn: () => runRegimeWorker<{ axes: SensAxes; cells: SensCell[] }>("sens", { known: knownQ.data, spec: dSpec, end, item: targetItem }, async () => {
      const m = await import("@shared/macroRegimes");
      return m.sensitivityGrid(knownQ.data!, dSpec, end, [{ dates: targetItem!.dates, ret: m.dailyReturns(targetItem!.closes), excess: null }], 0);
    }),
  });

  const csv = () => {
    const cols = ["ticker", "name", ...[0, 1, 2].flatMap((k) => ["Ann", "Avg", "Med", "Win", "Days", "Ep", "AnnRel", "AvgRel", "MedRel", "WinRel"].map((s) => `s${k}${s}`)), "spread", "spreadRel", "luck", "luckRel"];
    const head = cols.map((c) => { const m = /^s(\d)(.*)$/.exec(c); return m ? `${names[+m[1]]} ${m[2]}` : c; });
    const lines = shown.map((r) => cols.map((c) => { const v = r[c]; return v == null ? "" : typeof v === "number" ? v.toFixed(4) : JSON.stringify(String(v)); }).join(","));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" }));
    a.download = `regimes_${spec.driver}_${spec.mode}_${end}.csv`;
    a.click();
  };

  const loading = serverQ.isLoading || knownQ.isLoading;
  const err = (serverQ.error ?? knownQ.error) as Error | null;
  const busy = serverQ.isFetching || workerQ.isFetching || poQ.isFetching;
  const unit = drv.changeUnit;
  const presetActive = (k: string) => cfg.preset === k;
  const noRelRows = rel && allRows.some((r) => r.isBasket || r.isPair || r.priceOnly);

  return (
    <div data-testid="regimes-view" className="text-xs">
      {/* Presets */}
      <div className="flex items-center gap-1 flex-wrap px-3 py-1.5 border-b border-border bg-card">
        <span className="font-semibold mr-1">Regimes</span>
        {REGIME_PRESETS.map((p) => (
          <button key={p.key} onClick={() => setCfg({ spec: p.spec, preset: p.key })}
            className={`px-2 py-0.5 rounded border text-[11px] ${presetActive(p.key) ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}
            data-testid={`rg-preset-${p.key}`}>{p.label}</button>
        ))}
      </div>

      {/* Parameters */}
      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap px-3 py-1.5 border-b border-border bg-card/40" data-testid="rg-params">
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground">Series
          <select value={spec.driver} onChange={(e) => { const d = e.target.value as DriverId; setSpec({ driver: d, transform: DRIVERS[d].index ? "yoy" : "level", ...DRIVERS[d].def, confirmDays: defaultConfirm(d) }); }}
            className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid="rg-driver">
            {Object.values(DRIVERS).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        {drv.index && (
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">as
            <select value={spec.transform} onChange={(e) => setSpec({ transform: e.target.value as Transform })} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid="rg-transform">
              <option value="yoy">YoY %</option>
              <option value="ann3m">3M annualised %</option>
              <option value="ann6m">6M annualised %</option>
            </select>
          </label>
        )}
        <div className="flex items-center bg-muted rounded p-0.5" data-testid="rg-mode">
          {([["direction", "Direction", "Rising / falling: the change over a window, with a flat band"], ["level", "Level", "Above / below fixed lines"], ["percentile", "vs own history", "High / low against the series' own PAST values"]] as [RegimeMode, string, string][]).map(([k, l, t]) => (
            <button key={k} title={t} onClick={() => setSpec({ mode: k })} className={`px-2 py-0.5 rounded text-[11px] ${spec.mode === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`rg-mode-${k}`}>{l}</button>
          ))}
        </div>
        {spec.mode === "direction" && (
          <>
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">change over
              {[[30, "1M"], [61, "2M"], [91, "3M"], [182, "6M"], [365, "12M"]].map(([d, l]) => (
                <button key={d} onClick={() => setSpec({ lookbackDays: d as number })} className={`px-1.5 py-0.5 rounded border text-[10px] ${spec.lookbackDays === d ? "border-primary bg-primary/15 text-foreground" : "border-border"}`} data-testid={`rg-lb-${l}`}>{l}</button>
              ))}
              <NumField value={spec.lookbackDays} onChange={(v) => setSpec({ lookbackDays: v })} min={5} max={730} w="w-14" testId="rg-lookback" title="Calendar days" />d
            </span>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title={`A change within ± this many ${unit} counts as ${drv.dirNames[2]}`}>flat band ±
              <NumField value={spec.band} onChange={(v) => setSpec({ band: Math.max(0, v) })} step={unit === "bp" ? 5 : 0.05} min={0} testId="rg-band" />{unit}
            </label>
          </>
        )}
        {spec.mode === "level" && (
          <>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">upper ≥<NumField value={spec.hi} onChange={(v) => setSpec({ hi: v })} step={0.25} testId="rg-hi" />{drv.unit}</label>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="Set equal to the upper line for two states">lower &lt;<NumField value={spec.lo} onChange={(v) => setSpec({ lo: v })} step={0.25} testId="rg-lo" />{drv.unit}</label>
          </>
        )}
        {spec.mode === "percentile" && (
          <>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">vs past
              <select value={spec.pctYears} onChange={(e) => setSpec({ pctYears: +e.target.value })} className="h-6 bg-background border border-border rounded px-1 text-[11px] text-foreground" data-testid="rg-pct-years">
                {[3, 5, 10, 0].map((y) => <option key={y} value={y}>{y ? `${y} yrs` : "all history"}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">high ≥<NumField value={spec.pctHi} onChange={(v) => setSpec({ pctHi: v })} min={1} max={99} w="w-12" testId="rg-pct-hi" />th pct</label>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">low ≤<NumField value={spec.pctLo} onChange={(v) => setSpec({ pctLo: v })} min={1} max={99} w="w-12" testId="rg-pct-lo" />th</label>
          </>
        )}
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground" title="A new state must hold this many calendar days before it takes over — stops daily noise around a line from flipping the regime back and forth">confirm
          <NumField value={spec.confirmDays} onChange={(v) => setSpec({ confirmDays: Math.max(0, Math.round(v)) })} min={0} max={120} w="w-14" testId="rg-confirm" />days
        </label>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex items-center bg-muted rounded p-0.5" data-testid="rg-basis">
            {([["rel", "vs Subind", "Return minus the self-excluded subindustry peer mean, same days — who does better than its peers in the regime (REITs as a group all react to rates)"], ["abs", "Absolute", "The name's own return"]] as const).map(([k, l, t]) => (
              <button key={k} title={t} onClick={() => setCfg({ basis: k })} className={`px-2 py-0.5 rounded text-[11px] ${cfg.basis === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`} data-testid={`rg-basis-${k}`}>{l}</button>
            ))}
          </div>
          {nStates === 3 && <label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={cfg.hideFlat} onChange={(e) => setCfg({ hideFlat: e.target.checked })} data-testid="rg-hide-flat" /> hide {names[2]}</label>}
          <Button size="sm" variant={cfg.showSens ? "default" : "outline"} className="h-6 px-2 text-[11px]" onClick={() => setCfg({ showSens: !cfg.showSens })} data-testid="rg-sens-toggle" title="How the spread changes as you move the regime's two main parameters">
            <SlidersHorizontal className="w-3 h-3 mr-1" />Sensitivity
          </Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={!shown.length} onClick={csv} data-testid="rg-csv"><Download className="w-3 h-3 mr-1" />CSV</Button>
        </div>
      </div>

      {/* Regime strip + summary */}
      {tl && summary && <RegimeStrip tl={tl} end={end} names={names} nStates={nStates} summary={summary} drvLabel={drv.label} unit={drv.unit} spec={spec} />}
      <div className="px-3 py-1 text-[10px] text-amber-400/90 border-b border-border" data-testid="rg-caveat">
        Regimes are long and few: count spells (Ep), not days. One cycle (e.g. 2022's hikes) can carry a whole column. Luck = share of time-shifted copies of this regime series that produce a gap at least this wide; under 0.05 is unusual, but with ~100 names on screen some will be by chance.
        {noRelRows && <span className="text-muted-foreground"> Baskets, pairs and names outside the workbook have no subindustry peers — switch to Absolute for their numbers.</span>}
      </div>

      {cfg.showSens && (
        <SensitivityPanel
          q={targetItem ? sensOneQ : sensQ} rel={rel && !targetItem} names={names} target={sensTarget} setTarget={setSensTarget}
          options={allRows.map((r) => r.ticker)} isComposite={!!targetItem} unit={unit}
          onPick={(patch) => setCfg({ spec: normalizeSpec({ ...spec, ...patch }), preset: null })}
        />
      )}

      {err && <div className="px-3 py-3 text-[11px] text-rose-400" data-testid="rg-error">{err.message}</div>}
      {loading && !err && <div className="flex items-center gap-2 px-3 py-6 text-muted-foreground justify-center"><Loader2 className="w-3.5 h-3.5 animate-spin" />Labelling regimes and pricing every name…</div>}

      {!loading && !err && (
        <>
          <ColumnFilterBar cf={cf} shown={shown.length} total={allRows.length} className="px-3 py-1 border-b border-border bg-card/30" />
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="rg-table">
              <thead className="sticky top-0 bg-card border-b border-border z-10 text-muted-foreground">
                <tr>
                  <th colSpan={2} className="px-1.5 py-0.5 text-left text-[10px] font-normal">{busy && <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />updating…</span>}</th>
                  {stateIdx.map((k) => (
                    <th key={k} colSpan={STATS.length} className={`px-1.5 py-0.5 text-center text-[11px] font-semibold border-l border-border ${STATE_TEXT[k]}`} data-testid={`rg-state-head-${k}`}>
                      {names[k]}{summary?.today === k ? " · now" : ""}
                    </th>
                  ))}
                  <th colSpan={2} className="px-1.5 py-0.5 text-center text-[11px] font-semibold border-l border-border">{names[0]} − {names[1]}</th>
                </tr>
                <tr>
                  {th("ticker", "Ticker", "text-left")}
                  {th("name", "Name", "text-left")}
                  {stateIdx.map((k) => (
                    <Fragment key={k}>
                      {STATS.map((s, si) => <Fragment key={s}>{th(`s${k}${s}`, STAT_LABEL[s], `text-right ${si === 0 ? "border-l border-border" : ""}`, STAT_TITLE[s])}</Fragment>)}
                    </Fragment>
                  ))}
                  {th("spread", "Spread", "text-right border-l border-border", `Annualised ${names[0]} minus ${names[1]}${basisLbl}`)}
                  {th("luck", "Luck", "text-right", "Share of time-shifted copies of the regime series with a gap at least this wide (two-sided). Shifting keeps the regimes' run lengths and the returns' own clustering.")}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const comp = compositeChartSymbol(r, basketIdByName);
                  const sym = comp ? comp.sym : r.isBasket ? null : r.ticker;
                  const luck = r[luckField];
                  return (
                    <tr key={r.ticker} className={`border-b border-border/40 hover:bg-muted/40 cursor-pointer ${sensTarget === r.ticker ? "bg-primary/10" : ""}`} onClick={() => { setSensTarget(r.ticker); }} data-testid={`rg-row-${r.ticker}`}>
                      <td className={`px-1.5 py-1 font-mono font-semibold whitespace-nowrap ${r.isBasket ? "text-amber-300" : ""}`}>
                        {r.ticker}
                        <span onClick={(e) => e.stopPropagation()}><OpenInChartsButton ticker={sym} label={comp?.label} source="Event Lab · Regimes" testId={`rg-chart-${r.ticker}`} className="ml-1.5" /></span>
                      </td>
                      <td className="px-1.5 text-muted-foreground max-w-[180px] truncate" title={r.name}>{r.name}</td>
                      {stateIdx.map((k) => STATS.map((s, si) => {
                        const v = r[field(k, s)];
                        const days = r[`s${k}Days`];
                        const thin = (r[`s${k}Ep`] ?? 0) < MIN_EPISODES;
                        return (
                          <td key={`${k}${s}`} className={`px-1.5 text-right font-mono tabular-nums ${si === 0 ? "border-l border-border" : ""} ${s === "Ep" || s === "Win" ? "text-muted-foreground" : tone(v)} ${thin ? "opacity-40" : ""}`}
                            title={`${fmt(days)} return days in ${names[k]} across ${fmt(r[`s${k}Ep`])} spells, ${fmt(r[`s${k}Blocks`])} full 21-day blocks${thin ? ` — thin: fewer than ${MIN_EPISODES} spells` : ""}${(days ?? 0) < MIN_DAYS ? ` — under ${MIN_DAYS} days, no annualised figure` : ""}`}
                            data-testid={`rg-cell-${r.ticker}-s${k}${s}`}>
                            {s === "Ep" ? fmt(v) : s === "Win" ? fmt(v) : pct(v, s === "Ann" ? 1 : 2)}
                          </td>
                        );
                      }))}
                      <td className={`px-1.5 text-right font-mono tabular-nums font-semibold border-l border-border ${tone(r[spreadField])} ${(r.s0Ep ?? 0) < MIN_EPISODES || (r.s1Ep ?? 0) < MIN_EPISODES ? "opacity-40" : ""}`} data-testid={`rg-cell-${r.ticker}-spread`}>{pct(r[spreadField])}</td>
                      <td className={`px-1.5 text-right font-mono tabular-nums ${luck != null && luck < 0.05 ? "text-emerald-400 font-semibold" : "text-muted-foreground"}`} data-testid={`rg-cell-${r.ticker}-luck`}>{luck == null ? "—" : luck.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!shown.length && <div className="text-center py-6 text-muted-foreground" data-testid="rg-empty">{allRows.length ? "No rows match the column filters." : "No names in scope."}</div>}
        </>
      )}
    </div>
  );
}

// ─── Regime strip ────────────────────────────────────────────────────────────

function RegimeStrip({ tl, end, names, nStates, summary, drvLabel, unit, spec }: {
  tl: NonNullable<ReturnType<typeof regimeTimeline>>; end: string; names: string[]; nStates: number;
  summary: ReturnType<typeof timelineSummary>; drvLabel: string; unit: string; spec: RegimeSpec;
}) {
  const sp = useMemo(() => spells(tl), [tl]);
  const t0 = Date.parse(tl.start), t1 = Date.parse(end);
  const W = 1000, H = 44;
  const xOf = (iso: string) => ((Date.parse(iso) - t0) / Math.max(1, t1 - t0)) * W;
  const line = useMemo(() => {
    const pts: [number, number][] = [];
    for (let i = 0; i < tl.x.length; i += 7) if (Number.isFinite(tl.x[i])) pts.push([i, tl.x[i]]);
    if (!pts.length) return "";
    const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
    const n = tl.x.length;
    return pts.map(([i, v]) => `${((i / Math.max(1, n - 1)) * W).toFixed(1)},${(H - 4 - ((v - lo) / Math.max(1e-9, hi - lo)) * (H - 8)).toFixed(1)}`).join(" ");
  }, [tl]);
  const years: number[] = [];
  for (let y = +tl.start.slice(0, 4) + 1; y <= +end.slice(0, 4); y++) years.push(y);
  const DRV = DRIVERS[spec.driver];
  const metricTxt = summary.metric == null ? "" : spec.mode === "direction" ? ` · ${spec.lookbackDays}d change ${summary.metric >= 0 ? "+" : ""}${summary.metric.toFixed(DRV.changeUnit === "bp" ? 0 : 2)}${DRV.changeUnit}` : spec.mode === "percentile" ? ` · ${summary.metric.toFixed(0)}th percentile` : "";
  return (
    <div className="px-3 py-1.5 border-b border-border" data-testid="rg-strip">
      <div className="flex items-center gap-3 flex-wrap text-[11px] mb-1">
        <span data-testid="rg-today">Today: <b className={summary.today >= 0 ? STATE_TEXT[summary.today] : ""}>{summary.today >= 0 ? names[summary.today] : "no reading"}</b>
          {summary.since && <span className="text-muted-foreground"> since {summary.since} ({summary.daysIn}d)</span>}</span>
        <span className="text-muted-foreground">{drvLabel}{spec.mode !== "percentile" && DRV.index ? ` (${spec.transform === "yoy" ? "YoY" : spec.transform === "ann3m" ? "3M ann." : "6M ann."})` : ""} {summary.value != null ? `${summary.value.toFixed(2)}${unit}` : ""}{metricTxt}</span>
        <span className="text-muted-foreground" data-testid="rg-shares">History: {[0, 1, 2].slice(0, nStates).map((k) => <span key={k} className="mr-2"><span className={STATE_TEXT[k]}>{names[k]}</span> {(summary.share[k] * 100).toFixed(0)}% · {summary.episodes[k]} spells</span>)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 12}`} preserveAspectRatio="none" className="w-full h-[56px]">
        {sp.map((s, i) => (
          <rect key={i} x={xOf(s.from)} y={0} width={Math.max(0.5, xOf(s.to) - xOf(s.from) + W / Math.max(1, (t1 - t0) / 86400000))} height={H} fill={STATE_COLORS[s.state]} fillOpacity={0.35}>
            <title>{`${names[s.state]}: ${s.from} → ${s.to} (${s.days}d)`}</title>
          </rect>
        ))}
        {line && <polyline points={line} fill="none" stroke="#e4e4e7" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />}
        {years.map((y) => { const x = xOf(`${y}-01-01`); return <g key={y}><line x1={x} x2={x} y1={H} y2={H + 3} stroke="#71717a" vectorEffect="non-scaling-stroke" />{y % 2 === 0 && <text x={x + 2} y={H + 11} fontSize={9} fill="#a1a1aa">{y}</text>}</g>; })}
      </svg>
    </div>
  );
}

// ─── Sensitivity panel ───────────────────────────────────────────────────────

function SensitivityPanel({ q, rel, names, target, setTarget, options, isComposite, unit, onPick }: {
  q: { data?: { axes: SensAxes; cells: SensCell[]; names?: number }; isFetching: boolean; error: unknown };
  rel: boolean; names: string[]; target: string; setTarget: (t: string) => void; options: string[]; isComposite: boolean; unit: string;
  onPick: (patch: Partial<RegimeSpec>) => void;
}) {
  const g = q.data;
  // From the data, not the picker: while a name's grid loads, the previous (scope) grid stays on screen.
  const one = g ? g.cells.some((c) => c.one) : !!target;
  const val = (c: SensCell) => (one ? (rel ? c.one?.spreadRel : c.one?.spread) : rel ? c.medSpreadRel : c.medSpread) ?? null;
  const vals = g ? g.cells.map(val).filter((v): v is number => v !== null) : [];
  const maxAbs = Math.max(1, ...vals.map(Math.abs));
  const bg = (v: number | null) => (v === null ? "transparent" : v >= 0 ? `rgba(52,211,153,${0.12 + 0.5 * Math.min(1, v / maxAbs)})` : `rgba(248,113,113,${0.12 + 0.5 * Math.min(1, -v / maxAbs)})`);
  return (
    <div className="px-3 py-2 border-b border-border bg-card/30" data-testid="rg-sens">
      <div className="flex items-center gap-2 flex-wrap mb-1.5 text-[11px]">
        <b>Sensitivity</b>
        <span className="text-muted-foreground">{names[0]} − {names[1]} spread{rel ? " vs Subind" : ""} (%/yr) as the two main parameters move. Click a cell to use its settings.</span>
        <label className="flex items-center gap-1 ml-auto">for
          <select value={target} onChange={(e) => setTarget(e.target.value)} className="h-6 bg-background border border-border rounded px-1 text-[11px]" data-testid="rg-sens-target">
            <option value="">median of the names in scope</option>
            {options.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        {q.isFetching && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />}
      </div>
      {isComposite && <div className="text-[10px] text-muted-foreground mb-1">Composite / outside-workbook row: absolute returns (no subindustry peers).</div>}
      {q.error ? <div className="text-[11px] text-rose-400">{(q.error as Error).message}</div> : g ? (
        <table className="text-[11px]" data-testid="rg-sens-grid">
          <thead>
            <tr className="text-muted-foreground">
              <th className="text-left pr-3 font-normal">{g.axes.rowLabel} ↓ · {g.axes.colLabel.replace("(± bp)", `(± ${unit})`)} →</th>
              {g.axes.cols.map((c) => <th key={c.label} className="px-2 text-right font-medium">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {g.axes.rows.map((r, i) => (
              <tr key={r.label}>
                <td className="pr-3 text-muted-foreground">{r.label}</td>
                {g.axes.cols.map((c, j) => {
                  const cell = g.cells.find((x) => x.i === i && x.j === j)!;
                  const v = cell.ok ? val(cell) : null;
                  const thin = cell.ok && (cell.episodes[0] < MIN_EPISODES || cell.episodes[1] < MIN_EPISODES);
                  const luck = one ? (rel ? cell.one?.luckRel : cell.one?.luck) : null;
                  const title = !cell.ok ? "Not a valid combination" : [
                    ...(thin ? [`Thin: fewer than ${MIN_EPISODES} spells in a state`] : []),
                    `${names[0]}: ${cell.episodes[0]} spells, ${(cell.share[0] * 100).toFixed(0)}% of days · ${names[1]}: ${cell.episodes[1]} spells, ${(cell.share[1] * 100).toFixed(0)}%`,
                    one ? `luck ${luck == null ? "—" : luck.toFixed(2)}` : `${fmt(rel ? cell.posShareRel : cell.posShare)}% of ${cell.names} names have a positive spread`,
                  ].join("\n");
                  return (
                    <td key={c.label} className={`px-2 py-0.5 text-right font-mono tabular-nums ${cell.ok ? "cursor-pointer hover:outline hover:outline-1 hover:outline-foreground/40" : "text-muted-foreground/40"} ${cell.current ? "outline outline-2 outline-primary" : ""} ${thin ? "opacity-40" : ""}`}
                      style={{ background: bg(v) }} title={title} onClick={() => cell.ok && onPick({ ...r.patch, ...c.patch })} data-testid={`rg-sens-${i}-${j}`}>
                      {cell.ok ? pct(v) : "·"}{one && luck != null && luck < 0.05 ? "*" : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="text-[11px] text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Running every combination…</div>}
      <div className="text-[10px] text-muted-foreground mt-1">Outlined = current settings. A result that only holds in one cell is fragile; one that keeps its sign across the grid is sturdier. {one ? "* = luck under 0.05." : "Hover a cell for spell counts and how many names agree."} Faded = fewer than {MIN_EPISODES} spells in a state.</div>
    </div>
  );
}
