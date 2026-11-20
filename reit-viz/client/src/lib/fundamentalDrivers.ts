/**
 * Fundamental drivers — "which reported KPI moves this stock, and which way?"
 * (docs/fundamental-drivers-plan.md, Phases 1 & 3).
 *
 * One observation per (ticker, print): the print-day reaction (the Earnings
 * tab's timing-correct reaction bar, `lib/earningsReaction.loadPrintEvents`)
 * against every reported concept's reading at that print — its level, QoQ,
 * YoY, YoY acceleration (the Phase 0 "… ΔQoQ" transform) and, for the headline
 * concepts, the reported-vs-Street surprise. Per (KPI, measure, horizon) the
 * kernel fits y = a + b·x and reports n, the slope per +1σ of x, r, R², t,
 * Spearman ρ, the hit rate, the partial r beyond the headline surprise, and
 * what the latest print's reading alone would have implied.
 *
 * The pooled (group) view z-scores x WITHIN each ticker (its own print
 * history, sample σ — the one own-history convention) before pooling, so a
 * 2-pt occupancy move at a stabilised net-lease REIT and at a data-centre REIT
 * carry the same weight; y stays in %.
 *
 * `computeDrivers` is pure (worker-safe, no DOM / fetch); `loadDriverInputs`
 * beside it is the only async part. Not a worker: ≤ a few thousand scalar
 * ops per run — loading dominates.
 */
import { CONCEPTS, CONCEPT_BY_ID, type ConceptDef } from "@shared/fundamentalConcepts";
import { spearman } from "./pairRank";
import { conceptSignalMetric, type FundMeasure } from "./fundamentalSignals";
import { loadPrintEvents, loadReportedSurprise, metricChangeAt, REPORTED_SURPRISE_METRICS, type PrintEvent, type PrintMeasure } from "./earningsReaction";
import { loadMetricCatalog, conceptRowFor } from "./metricCatalog";
import { loadFundamentalPeriods, periodOfPrint, type AllPeriods } from "./fundamentalPeriods";
import { getMetricSeries, getMetricSeriesForTickers, getTickerEvents, type TimeValue } from "./dataService";
import { fetchDailyAnySymbol } from "./mtfData";
import { isPriceMetric, type ChangeMode, type ChangeUnitLabel } from "@shared/metricChange";
import { clientSeriesChangeSpec } from "./metricChangeClient";

// ── vocabulary ───────────────────────────────────────────────────────────────

export type DriverMeasure = "level" | "qoq" | "yoy" | "accel" | "street";
export const DRIVER_MEASURES: DriverMeasure[] = ["yoy", "level", "qoq", "accel", "street"];
export const DRIVER_MEASURE_LABELS: Record<DriverMeasure, string> = {
  level: "Level", qoq: "QoQ change", yoy: "YoY change", accel: "YoY acceleration", street: "vs Street",
};
/** Which reported-series measure backs each driver measure (street is a lookup, not a series). */
const FUND_MEASURE_OF: Record<Exclude<DriverMeasure, "street">, FundMeasure> = { level: "level", qoq: "qoq", yoy: "yoy", accel: "yoy_accel" };

export type DriverHorizon = "react" | "gap" | "d5" | "d20" | "d60";
export const DRIVER_HORIZONS: DriverHorizon[] = ["react", "gap", "d5", "d20", "d60"];
export const DRIVER_HORIZON_LABELS: Record<DriverHorizon, string> = {
  react: "Reaction day", gap: "Open gap", d5: "+5d", d20: "+20d", d60: "+60d",
};
const HORIZON_BARS: Record<DriverHorizon, number | null> = { react: 0, gap: null, d5: 5, d20: 20, d60: 60 };

/** Unit of a measure's values for a concept (axis labels). */
export function driverMeasureUnit(concept: string, measure: DriverMeasure): string {
  const def = CONCEPT_BY_ID[concept];
  if (measure === "street") return "% vs Street";
  if (measure === "accel") return "pts";
  if (measure === "level") return def?.units[0] === "pct" ? "%" : def?.units[0] === "usd_m" ? "$m" : def?.units[0] === "mult" ? "×" : def?.units[0] ?? "";
  return def?.units.includes("pct") ? "pts" : "%";
}

// ── inputs ───────────────────────────────────────────────────────────────────

/** One print of one company: its reactions and every KPI reading matched to it. */
export interface DriverPrint {
  reportDate: string;
  reactionDate: string;
  /** "3Q26" when the periods file knows the print, else "" */
  period: string;
  /** reaction % per horizon (null when the series ends first / no open) */
  y: Record<DriverHorizon, number | null>;
  /** the same, net of the benchmark's move over the same bars (null without a benchmark) */
  yExcess: Record<DriverHorizon, number | null>;
  /** KPI readings at this print: x[concept][measure] */
  x: Record<string, Partial<Record<DriverMeasure, number>>>;
}

export interface DriverTickerInputs {
  ticker: string;
  /** concept id → definition, for every concept this company maps */
  concepts: Record<string, Pick<ConceptDef, "id" | "label" | "group">>;
  /** the company's headline concept (FFO/share when mapped, else EPS) — the control variable is x[headline].street */
  headline: string | null;
  prints: DriverPrint[];
}

export interface DriverInputs {
  tickers: DriverTickerInputs[];
  benchmark: string | null;
  skipped: Array<{ ticker: string; reason: string }>;
  /** Y measured on a metric (docs/metric-expansion-partial-plan.md P2): y = the metric's change
   *  across the print, in `unit`. Absent = the price reaction. */
  measure?: { metric: string; mode: ChangeMode; unit: ChangeUnitLabel } | null;
}

export interface DriverCfg {
  measure: DriverMeasure | "best";
  horizon: DriverHorizon;
  /** reaction net of the benchmark (needs inputs.benchmark) */
  excess: boolean;
  /** partial r beyond the headline surprise */
  control: boolean;
  /** rows need at least this many observations (default 6) */
  minN: number;
  /** pool the tickers (within-ticker z of x) instead of one row set per ticker */
  pooled: boolean;
}
export const DEFAULT_DRIVER_CFG: DriverCfg = { measure: "yoy", horizon: "react", excess: false, control: true, minN: 6, pooled: false };
/** Rows with fewer observations than this are tagged `thin`. */
export const THIN_N = 10;

// ── results ──────────────────────────────────────────────────────────────────

export interface DriverObs { ticker: string; reportDate: string; period: string; /** the raw KPI reading, in the measure's units (pooled rows too) */ x: number; y: number; /** pooled rows: the within-ticker z (the regressor); ticker rows: z vs the row's own readings */ z: number }

export interface DriverRow {
  /** per-ticker rows carry the ticker; pooled rows carry null and `names` */
  ticker: string | null;
  concept: string; label: string; group: string;
  measure: DriverMeasure;
  horizon: DriverHorizon;
  n: number;
  names: number;
  thin: boolean;
  /** y % per +1σ of x (pooled: x already in σ units) */
  slope: number | null;
  intercept: number | null;
  r: number | null; r2: number | null; t: number | null; rho: number | null;
  /** share of prints where x above its median ↔ y > 0 (and below ↔ y < 0) */
  hit: number | null;
  /** r of the residuals after the headline surprise is taken out of both (null when < 8 prints carry a surprise, or control off) */
  partialR: number | null;
  /** the latest print's reading: raw x (measure units, pooled rows too), its z (ticker rows: vs the
   *  row's history; pooled rows: the within-name z the fit uses), and the fitted reaction */
  latest: { ticker: string; reportDate: string; period: string; x: number; z: number; implied: number | null } | null;
  obs: DriverObs[];
}

export interface DriverResult {
  rows: DriverRow[];
  /** rows × 0.05 — how many |t| ≥ 2 rows a null world would produce */
  expectedFalse: number;
  prints: number;
  firstPrint: string | null;
  lastPrint: string | null;
}

// ── statistics ───────────────────────────────────────────────────────────────

export interface Ols { n: number; a: number; b: number; r: number; r2: number; t: number | null; sx: number; sy: number }

/** Simple OLS y = a + b·x; t = b / se(b) with n − 2 df. Null when n < 3 or x is constant. */
export function ols(xs: number[], ys: number[]): Ols | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  if (!(sxx > 0)) return null;
  const b = sxy / sxx, a = my - b * mx;
  const r = syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  const r2 = r * r;
  let t: number | null = null;
  if (n > 2) {
    const sse = Math.max(0, syy - b * sxy);
    const se = Math.sqrt(sse / (n - 2) / sxx);
    t = se > 0 ? b / se : sse === 0 ? (b === 0 ? 0 : Infinity) : null;
  }
  return { n, a, b, r, r2, t, sx: Math.sqrt(sxx / (n - 1)), sy: Math.sqrt(syy / (n - 1)) };
}

const median = (v: number[]): number => { const s = [...v].sort((p, q) => p - q); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
const sampleSd = (v: number[], m = mean(v)): number => (v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / (v.length - 1)) : 0);

/** Share of prints where x above its median goes with y > 0 and below with y < 0 (ties on either side skipped). */
export function hitRate(xs: number[], ys: number[]): number | null {
  const med = median(xs);
  let ok = 0, tot = 0;
  for (let i = 0; i < xs.length; i++) {
    const sx = Math.sign(xs[i] - med), sy = Math.sign(ys[i]);
    if (sx === 0 || sy === 0) continue;
    tot++; if (sx === sy) ok++;
  }
  return tot ? ok / tot : null;
}

/** Residuals of v after regressing on c (both over the same observations). */
function residualise(v: number[], c: number[]): number[] {
  const f = ols(c, v);
  if (!f) return v.map((x) => x - mean(v));
  return v.map((x, i) => x - (f.a + f.b * c[i]));
}

/** r between x and y after the control is taken out of both; null below `minN` observations. */
export function partialCorrelation(xs: number[], ys: number[], cs: number[], minN = 8): number | null {
  if (xs.length < minN) return null;
  const f = ols(residualise(xs, cs), residualise(ys, cs));
  return f ? f.r : null;
}

// ── kernel ───────────────────────────────────────────────────────────────────

const yOf = (p: DriverPrint, h: DriverHorizon, excess: boolean): number | null => (excess ? p.yExcess[h] : p.y[h]);

/** `x` is the regressor. Pooled rows put the within-ticker z there (`zWithin`) and keep the raw reading in `xRaw`. */
interface Pair { ticker: string; reportDate: string; period: string; x: number; y: number; h: number | null; xRaw?: number }

/** The (x, y, headline) triples of one ticker for a concept / measure / horizon, in print order. */
function pairsOf(T: DriverTickerInputs, concept: string, measure: DriverMeasure, cfg: DriverCfg): Pair[] {
  const out: Pair[] = [];
  for (const p of T.prints) {
    const x = p.x[concept]?.[measure];
    const y = yOf(p, cfg.horizon, cfg.excess);
    if (x == null || !Number.isFinite(x) || y == null || !Number.isFinite(y)) continue;
    const h = T.headline ? p.x[T.headline]?.street ?? null : null;
    out.push({ ticker: T.ticker, reportDate: p.reportDate, period: p.period, x, y, h: h != null && Number.isFinite(h) ? h : null });
  }
  return out.sort((a, b) => (a.reportDate < b.reportDate ? -1 : 1));
}

function buildRow(ticker: string | null, concept: string, def: Pick<ConceptDef, "label" | "group">, measure: DriverMeasure, cfg: DriverCfg, pairs: Pair[], names: number, zMode: boolean, isControl = false): DriverRow | null {
  if (pairs.length < Math.max(3, cfg.minN)) return null;
  // the regressor: raw x (ticker view) or, pooled, the within-ticker z `zWithin` wrote into x (raw kept in xRaw)
  const xs = pairs.map((p) => p.x);
  const ys = pairs.map((p) => p.y);
  const fit = ols(xs, ys);
  if (!fit) return null;
  const rho = spearman(xs, ys);
  const mx = mean(xs), sd = sampleSd(xs, mx);
  const slope = zMode ? fit.b : fit.b * fit.sx;
  // partial r beyond the headline surprise — ticker view only, over the prints that carry a
  // surprise; meaningless for the control itself (its residual is zero by construction)
  let partialR: number | null = null;
  if (cfg.control && ticker != null && !isControl) {
    const withH = pairs.filter((p) => p.h != null);
    partialR = partialCorrelation(withH.map((p) => p.x), withH.map((p) => p.y), withH.map((p) => p.h!), 8);
  }
  // ticker rows are in print order; pooled rows are concatenated name by name, so take the latest report date
  let last = pairs[pairs.length - 1];
  if (zMode) for (const p of pairs) if (p.reportDate > last.reportDate) last = p;
  const zLatest = sd > 0 ? (last.x - mx) / sd : 0;
  const latest = { ticker: last.ticker, reportDate: last.reportDate, period: last.period, x: last.xRaw ?? last.x, z: zMode ? last.x : zLatest, implied: fit.a + fit.b * last.x };
  return {
    ticker, concept, label: def.label, group: def.group, measure, horizon: cfg.horizon,
    n: fit.n, names, thin: fit.n < THIN_N,
    slope, intercept: fit.a, r: fit.r, r2: fit.r2, t: fit.t, rho, hit: hitRate(xs, ys), partialR, latest,
    obs: pairs.map((p) => ({ ticker: p.ticker, reportDate: p.reportDate, period: p.period, x: p.xRaw ?? p.x, y: p.y, z: zMode ? p.x : sd > 0 ? (p.x - mx) / sd : 0 })),
  };
}

/** Within-ticker z of x over the ticker's own prints of this concept / measure (sample σ; ≥ 3 prints, σ > 0). */
function zWithin(pairs: Pair[]): Pair[] | null {
  if (pairs.length < 3) return null;
  const xs = pairs.map((p) => p.x);
  const m = mean(xs), sd = sampleSd(xs, m);
  if (!(sd > 0)) return null;
  return pairs.map((p) => ({ ...p, x: (p.x - m) / sd, xRaw: p.x }));
}

const measuresFor = (cfg: DriverCfg): DriverMeasure[] => (cfg.measure === "best" ? DRIVER_MEASURES : [cfg.measure]);

/** One row per (concept, measure) per ticker — or, pooled, per (concept, measure) over every ticker that maps it. */
export function computeDrivers(inputs: DriverInputs, cfgIn: Partial<DriverCfg> = {}): DriverResult {
  const cfg: DriverCfg = { ...DEFAULT_DRIVER_CFG, ...cfgIn };
  const rows: DriverRow[] = [];
  const concepts = CONCEPTS.filter((c) => c.kind !== "guidance");
  let prints = 0; let first: string | null = null; let last: string | null = null;
  for (const T of inputs.tickers) {
    for (const p of T.prints) {
      prints++;
      if (!first || p.reportDate < first) first = p.reportDate;
      if (!last || p.reportDate > last) last = p.reportDate;
    }
  }
  if (!cfg.pooled) {
    for (const T of inputs.tickers) {
      for (const c of concepts) {
        if (!T.concepts[c.id]) continue;
        const cand: DriverRow[] = [];
        for (const m of measuresFor(cfg)) {
          const row = buildRow(T.ticker, c.id, c, m, cfg, pairsOf(T, c.id, m, cfg), 1, false, m === "street" && c.id === T.headline);
          if (row) cand.push(row);
        }
        if (cfg.measure === "best") { const best = bestOf(cand); if (best) rows.push(best); } else rows.push(...cand);
      }
    }
  } else {
    for (const c of concepts) {
      const cand: DriverRow[] = [];
      for (const m of measuresFor(cfg)) {
        const pooled: Pair[] = [];
        let names = 0;
        for (const T of inputs.tickers) {
          if (!T.concepts[c.id]) continue;
          const z = zWithin(pairsOf(T, c.id, m, cfg));
          if (!z) continue;
          names++; pooled.push(...z);
        }
        if (names === 0) continue;
        const row = buildRow(null, c.id, c, m, cfg, pooled, names, true);
        if (row) cand.push(row);
      }
      if (cfg.measure === "best") { const best = bestOf(cand); if (best) rows.push(best); } else rows.push(...cand);
    }
  }
  rows.sort(byStrength);
  return { rows, expectedFalse: rows.length * 0.05, prints, firstPrint: first, lastPrint: last };
}

/** Per-ticker rows behind one pooled row (the group view's expand). */
export function tickerRowsFor(inputs: DriverInputs, concept: string, measure: DriverMeasure, cfgIn: Partial<DriverCfg> = {}): DriverRow[] {
  const cfg: DriverCfg = { ...DEFAULT_DRIVER_CFG, ...cfgIn, pooled: false };
  const def = CONCEPT_BY_ID[concept];
  if (!def) return [];
  const out: DriverRow[] = [];
  for (const T of inputs.tickers) {
    if (!T.concepts[concept]) continue;
    const row = buildRow(T.ticker, concept, def, measure, { ...cfg, minN: 3 }, pairsOf(T, concept, measure, cfg), 1, false);
    if (row) out.push(row);
  }
  return out.sort(byStrength);
}

const strength = (r: DriverRow): number => (r.t == null || !Number.isFinite(r.t) ? (r.t === Infinity ? 99 : -1) : Math.abs(r.t));
export const byStrength = (a: DriverRow, b: DriverRow): number => strength(b) - strength(a) || Math.abs(b.rho ?? 0) - Math.abs(a.rho ?? 0) || b.n - a.n;
const bestOf = (rows: DriverRow[]): DriverRow | null => (rows.length ? [...rows].sort(byStrength)[0] : null);

// ── loader ───────────────────────────────────────────────────────────────────

const shiftDays = (iso: string, days: number): string => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** The point stamped within [reportDate, reportDate + 6 d] — the print's own value (the Earnings tab's rule). */
function atPrint(pts: TimeValue[], reportDate: string): TimeValue | null {
  const hi = shiftDays(reportDate, 6);
  for (const p of pts) { const d = p.time.slice(0, 10); if (d >= reportDate && d <= hi) return Number.isFinite(p.value) ? p : null; if (d > hi) break; }
  return null;
}

/** close-to-close % of the benchmark over the reaction bar (+ h bars), or null. */
function benchReturn(bench: { dates: string[]; closes: number[] } | null, reactionDate: string, h: number | null): number | null {
  if (!bench || h == null) return null;
  // the benchmark bar on/just before the reaction date
  let r = -1;
  for (let i = bench.dates.length - 1; i >= 0; i--) if (bench.dates[i] <= reactionDate) { r = i; break; }
  if (r < 1 || r + h >= bench.closes.length) return null;
  const a = bench.closes[r - 1], b = bench.closes[r + h];
  return a > 0 && b > 0 ? (b / a - 1) * 100 : null;
}

export function reactionsOf(ev: PrintEvent, bench: { dates: string[]; closes: number[] } | null): { y: DriverPrint["y"]; yExcess: DriverPrint["yExcess"] } {
  const chain = (h: number): number | null => { const f = ev.fwd[h]; return f == null || !Number.isFinite(f) ? null : ((1 + ev.reactionRet / 100) * (1 + f / 100) - 1) * 100; };
  const y: DriverPrint["y"] = { react: ev.reactionRet, gap: ev.gapRet, d5: chain(5), d20: chain(20), d60: chain(60) };
  const yExcess = {} as DriverPrint["yExcess"];
  for (const h of DRIVER_HORIZONS) {
    const v = y[h], b = h === "gap" ? null : benchReturn(bench, ev.reactionDate, HORIZON_BARS[h]);
    yExcess[h] = v == null || b == null ? null : v - b;
  }
  return { y, yExcess };
}

/** No excess reaction: a metric's change minus a benchmark's PRICE move is meaningless. */
const NO_Y: DriverPrint["y"] = { react: null, gap: null, d5: null, d20: null, d60: null };

/** Y on a metric (P2): the metric's value on the bar BEFORE the reaction bar `r` (its last value
 *  before the market saw the print) vs its value on the reaction bar (react) or h bars after it,
 *  per the change rule. The open gap needs price opens, so it is null. Values are as of each
 *  bar's own date (PrintMeasure), so nothing after a bar is read. */
export function metricReactionsOf(ms: PrintMeasure, r: number): DriverPrint["y"] {
  return { react: metricChangeAt(ms, r - 1, r), gap: null, d5: metricChangeAt(ms, r - 1, r + 5), d20: metricChangeAt(ms, r - 1, r + 20), d60: metricChangeAt(ms, r - 1, r + 60) };
}

export interface LoadDriverOpts {
  asOf?: string;
  /** benchmark symbol for the excess reaction (null = none; ignored on a metric measure) */
  benchmark?: string | null;
  /** Y on a metric's change across the print instead of the price reaction (absent / "close" = price). */
  measure?: { metric: string; mode?: ChangeMode } | null;
  onProgress?: (done: number, total: number) => void;
  cancel?: { current: boolean };
}

async function loadTicker(ticker: string, periods: AllPeriods | null, bench: { dates: string[]; closes: number[] } | null, asOf?: string, measure?: { metric: string; mode?: ChangeMode; pts: ReadonlyArray<{ time: string; value: number }> } | null): Promise<DriverTickerInputs | { reason: string }> {
  const t = ticker.toUpperCase();
  const mapped = CONCEPTS.filter((c) => c.kind !== "guidance" && conceptRowFor(t, c.id));
  if (!mapped.length) return { reason: "no reported fundamentals on file" };
  const L = await loadPrintEvents(t, { asOf, surprise: { basis: "reported", metric: "auto", bars: 3 }, ...(measure ? { measure } : {}) }).catch(() => null);
  if (!L) return { reason: "no price history" };
  if (!L.events.length) return { reason: "no earnings prints (workbook dates + FMP)" };
  if (measure && !L.measure?.available) return { reason: `no ${measure.metric} series` };
  const headline = conceptRowFor(t, "ffo_ps") ? "ffo_ps" : conceptRowFor(t, "eps") ? "eps" : null;
  // every measure of every mapped concept (the virtual names resolve per company through the concept map)
  const series = new Map<string, TimeValue[]>();
  const wanted: Array<[string, DriverMeasure, string]> = [];
  for (const c of mapped) for (const m of ["level", "qoq", "yoy", "accel"] as const) wanted.push([c.id, m, conceptSignalMetric(c.id, FUND_MEASURE_OF[m])]);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < wanted.length) {
      const [, , name] = wanted[next++];
      // Slim (the concept + its companion only, not the ~5 MB record): identical output, checked for
      // 60 series (ADC / O / PLD × concept × level / QoQ / YoY / accel) against the full record.
      const pts = await getMetricSeries(t, name, { slim: true }).catch(() => [] as TimeValue[]);
      series.set(name, [...pts].sort((a, b) => (a.time < b.time ? -1 : 1)));
    }
  }));
  // reported-vs-Street surprise for the headline concepts the company maps
  const ev = await getTickerEvents(t).catch(() => ({} as Record<string, unknown>));
  const rolls: string[] = Array.isArray((ev as any)?.fy_roll) ? (ev as any).fy_roll.filter((d: unknown) => typeof d === "string") : [];
  const street = new Map<string, (reportDate: string, r: number) => { pct: number } | null>();
  await Promise.all(REPORTED_SURPRISE_METRICS.filter((d) => d.key !== "auto" && d.concept && conceptRowFor(t, d.concept)).map(async (d) => {
    const s = await loadReportedSurprise(t, d, L.dates, rolls).catch(() => null);
    if (s?.available && s.concept) street.set(s.concept, s.lookup);
  }));
  const prints: DriverPrint[] = [];
  for (const e of L.events) {
    const x: DriverPrint["x"] = {};
    let any = false;
    for (const [concept, m, name] of wanted) {
      const p = atPrint(series.get(name) ?? [], e.reportDate);
      if (!p) continue;
      (x[concept] ??= {})[m] = p.value; any = true;
    }
    for (const [concept, lookup] of street) {
      const s = lookup(e.reportDate, e.reactionIdx);
      if (s && Number.isFinite(s.pct)) { (x[concept] ??= {}).street = s.pct; any = true; }
    }
    if (!any) continue; // a print before the sheet starts
    const period = periodOfPrint(periods, t, "Q", e.reportDate)?.label ?? "";
    prints.push({ reportDate: e.reportDate, reactionDate: e.reactionDate, period, ...(L.measure ? { y: metricReactionsOf(L.measure, e.reactionIdx), yExcess: { ...NO_Y } } : reactionsOf(e, bench)), x });
  }
  if (!prints.length) return { reason: "no print carries a reported value" };
  return { ticker: t, concepts: Object.fromEntries(mapped.map((c) => [c.id, { id: c.id, label: c.label, group: c.group }])), headline, prints };
}

/** Assemble the inputs for a set of names (bounded concurrency; names without fundamentals / prints are listed in `skipped`). */
export async function loadDriverInputs(tickers: string[], opts: LoadDriverOpts = {}): Promise<DriverInputs> {
  await loadMetricCatalog().catch(() => null);
  const mCfg = opts.measure && !isPriceMetric(opts.measure.metric) ? opts.measure : null;
  const [periods, benchDaily, mBatch] = await Promise.all([
    loadFundamentalPeriods().catch(() => null),
    opts.benchmark && !mCfg ? fetchDailyAnySymbol(opts.benchmark).catch(() => null) : Promise.resolve(null),
    // The metric is BATCH-loaded for every name in one request, never fetched name by name.
    mCfg && tickers.length ? getMetricSeriesForTickers(tickers, [mCfg.metric]).catch(() => ({} as Record<string, Record<string, TimeValue[]>>)) : Promise.resolve(null),
  ]);
  const bench = benchDaily && benchDaily.dates.length ? { dates: benchDaily.dates, closes: benchDaily.adjCloses.length === benchDaily.dates.length ? benchDaily.adjCloses : benchDaily.closes } : null;
  const out: DriverInputs = { tickers: [], benchmark: bench ? opts.benchmark!.toUpperCase() : null, skipped: [] };
  if (mCfg) { const spec = clientSeriesChangeSpec(mCfg.metric, mCfg.mode); out.measure = { metric: mCfg.metric, mode: spec.mode, unit: spec.unit }; }
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < tickers.length && !opts.cancel?.current) {
      const t = tickers[next++];
      const mt = mCfg ? { metric: mCfg.metric, mode: mCfg.mode, pts: Object.values(mBatch?.[t] ?? {})[0] ?? [] } : null;
      const r = await loadTicker(t, periods, bench, opts.asOf, mt).catch((e) => ({ reason: String(e?.message ?? e) }));
      if ("reason" in r) out.skipped.push({ ticker: t.toUpperCase(), reason: r.reason });
      else out.tickers.push(r);
      done++; opts.onProgress?.(done, tickers.length);
    }
  }));
  out.tickers.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  return out;
}
