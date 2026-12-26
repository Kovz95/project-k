// Macro regimes (docs/macro-regimes-plan.md R0–R3): label every day with the macro
// state that was KNOWN that day, then measure a price series' returns in each
// state — while the state lasts (R1) and after it starts (R3) — for one regime or
// two crossed (R2). Pure; shared by the server route, the page, the worker and
// the tests.
//
// Rules that keep it honest:
//  - A value counts only once it was public. Daily series: the next day.
//    CPI / unemployment: their real release dates (server/macro-events.json),
//    other monthly series +45 days, quarterly +100.
//  - "High / low for its history" ranks today's value against PAST values only.
//  - The return from close i−1 to close i is credited to the state at close i−1.
//  - A regime "starts" at the first close in a new state (after a known, different
//    state); forward returns run from that close.
//  - The luck test shifts the whole regime series in time against the returns,
//    which keeps both the regimes' run lengths and the returns' own clustering.

import { BARS_PER_YEAR, barsFor, horizonBars, type BarMode } from "./barMode";
import type { SeasonalCourse } from "./seasonalScan";

export type DriverId =
  | "DGS10" | "DGS2" | "CURVE_10_2" | "REAL_10Y" | "DFF" | "MORTGAGE30US"
  | "CPI" | "CORE_CPI" | "T10YIE" | "HY_OAS" | "UNRATE" | "CUSTOM";
export type Transform = "level" | "yoy" | "ann3m" | "ann6m";
export type RegimeMode = "direction" | "level" | "percentile";
export type Freq = "D" | "W" | "M" | "Q";
/** bp = basis points, pp = percentage points, %chg = percent change (prices, indexes). */
export type ChangeUnit = "bp" | "pp" | "%chg";

export interface DriverDef {
  id: DriverId;
  label: string;
  /** FRED ids it reads; two ids = first minus second. Custom drivers read `custom.id`. */
  fred: string[];
  freq: Freq;
  /** A price index: the transforms (YoY, annualised 3M / 6M) apply. */
  index?: boolean;
  /** Release calendar that dates each monthly value (macro-events.json key). */
  release?: "CPI" | "NFP";
  /** Unit of the level after the transform. */
  unit: string;
  changeUnit: ChangeUnit;
  /** Multiplier from a level difference to the change unit (bp of a % series = 100). */
  changeScale: number;
  /** Rising / falling / flat names for the direction mode. */
  dirNames: [string, string, string];
  /** Defaults when a regime is first built on this driver. */
  def: { lookbackDays: number; band: number; hi: number; lo: number };
  /** Step between level thresholds in the sensitivity grid. */
  levelStep: number;
}

const D3 = (id: DriverId, label: string, fred: string[], freq: Freq, unit: string, changeUnit: ChangeUnit, dirNames: [string, string, string], def: DriverDef["def"], levelStep: number, extra: Partial<DriverDef> = {}): DriverDef =>
  ({ id, label, fred, freq, unit, changeUnit, changeScale: changeUnit === "bp" ? 100 : 1, dirNames, def, levelStep, ...extra });
const UPDN: [string, string, string] = ["Rising", "Falling", "Flat"];

export const DRIVERS: Record<Exclude<DriverId, "CUSTOM">, DriverDef> = {
  DGS10: D3("DGS10", "10Y Treasury yield", ["DGS10"], "D", "%", "bp", UPDN, { lookbackDays: 91, band: 25, hi: 4, lo: 2 }, 0.5),
  DGS2: D3("DGS2", "2Y Treasury yield", ["DGS2"], "D", "%", "bp", UPDN, { lookbackDays: 91, band: 25, hi: 4, lo: 1 }, 0.5),
  CURVE_10_2: D3("CURVE_10_2", "Curve 10Y − 2Y", ["DGS10", "DGS2"], "D", "%", "bp", ["Steepening", "Flattening", "Flat"], { lookbackDays: 91, band: 15, hi: 0, lo: 0 }, 0.25),
  REAL_10Y: D3("REAL_10Y", "10Y real yield (10Y − breakeven)", ["DGS10", "T10YIE"], "D", "%", "bp", UPDN, { lookbackDays: 91, band: 25, hi: 1.5, lo: 0 }, 0.5),
  DFF: D3("DFF", "Fed funds rate (daily)", ["DFF"], "D", "%", "bp", ["Hiking", "Cutting", "On hold"], { lookbackDays: 91, band: 12.5, hi: 3, lo: 1 }, 0.5),
  MORTGAGE30US: D3("MORTGAGE30US", "30Y mortgage rate", ["MORTGAGE30US"], "W", "%", "bp", UPDN, { lookbackDays: 91, band: 25, hi: 6, lo: 4 }, 0.5),
  CPI: D3("CPI", "CPI (headline)", ["CPIAUCSL"], "M", "%", "pp", ["Accelerating", "Decelerating", "Steady"], { lookbackDays: 91, band: 0.25, hi: 3, lo: 2 }, 0.5, { index: true, release: "CPI" }),
  CORE_CPI: D3("CORE_CPI", "Core CPI (ex food & energy)", ["CPILFESL"], "M", "%", "pp", ["Accelerating", "Decelerating", "Steady"], { lookbackDays: 91, band: 0.2, hi: 3, lo: 2 }, 0.5, { index: true, release: "CPI" }),
  T10YIE: D3("T10YIE", "10Y breakeven inflation", ["T10YIE"], "D", "%", "bp", UPDN, { lookbackDays: 91, band: 15, hi: 2.5, lo: 2 }, 0.25),
  HY_OAS: D3("HY_OAS", "High-yield credit spread (OAS)", ["BAMLH0A0HYM2"], "D", "%", "bp", ["Widening", "Tightening", "Flat"], { lookbackDays: 91, band: 50, hi: 5, lo: 3.5 }, 0.5),
  UNRATE: D3("UNRATE", "Unemployment rate", ["UNRATE"], "M", "%", "pp", UPDN, { lookbackDays: 91, band: 0.2, hi: 5, lo: 4 }, 0.5, { release: "NFP" }),
};

/** Any FRED catalog series or any ticker as the regime driver (R2). The server
 *  fills label / freq / unit from its catalog; the page sends what it picked. */
export interface CustomDriver {
  kind: "fred" | "ticker";
  id: string;
  label: string;
  freq: Freq;
  unit: string;
}

/** How changes are measured for a custom series: % series in bp, "bps" series in bp, anything else in % change. */
export function customChange(c: Pick<CustomDriver, "kind" | "unit">): { changeUnit: ChangeUnit; changeScale: number } {
  if (c.kind === "fred" && c.unit === "%") return { changeUnit: "bp", changeScale: 100 };
  if (c.kind === "fred" && /^bps?$/i.test(c.unit)) return { changeUnit: "bp", changeScale: 1 };
  return { changeUnit: "%chg", changeScale: 1 };
}

export interface RegimeSpec {
  driver: DriverId;
  /** Set when driver = "CUSTOM". */
  custom?: CustomDriver;
  /** Index drivers only (CPI); ignored otherwise. */
  transform: Transform;
  mode: RegimeMode;
  /** direction: change over this many calendar days. */
  lookbackDays: number;
  /** direction: |change| at or under this (bp / pp / %) counts as flat. */
  band: number;
  /** level: at or above hi = first state, under lo = second, between = third (lo ≥ hi → two states). */
  hi: number;
  lo: number;
  /** percentile: years of past values to rank against (0 = all past). */
  pctYears: number;
  /** percentile: at or above pctHi = high, at or under pctLo = low, between = middle. */
  pctHi: number;
  pctLo: number;
  /** A new state must hold this many calendar days before it takes over (0 = at once). */
  confirmDays: number;
}

/** The driver definition for a spec (built-in, or synthesised for a custom series). */
export function driverOf(spec: Pick<RegimeSpec, "driver" | "custom">): DriverDef {
  if (spec.driver !== "CUSTOM") return DRIVERS[spec.driver];
  const c = spec.custom ?? { kind: "fred", id: "DGS10", label: "DGS10", freq: "D", unit: "%" };
  const ch = customChange(c);
  const band = ch.changeUnit === "%chg" ? 5 : ch.changeUnit === "bp" ? 25 : 0.25;
  return {
    id: "CUSTOM", label: c.kind === "ticker" ? `${c.id} (price)` : c.label || c.id, fred: [c.id], freq: c.freq, unit: c.kind === "ticker" ? "" : c.unit,
    changeUnit: ch.changeUnit, changeScale: ch.changeScale, dirNames: UPDN,
    def: { lookbackDays: 91, band, hi: 0, lo: 0 }, levelStep: 1,
  };
}

export interface RegimePreset { key: string; label: string; spec: RegimeSpec }

/** Daily / weekly drivers whipsaw around a line; a new state must last 10 days. Monthly ones move only on release days. */
export const defaultConfirm = (spec: Pick<RegimeSpec, "driver" | "custom"> | DriverId) => {
  const d = typeof spec === "string" ? driverOf({ driver: spec }) : driverOf(spec);
  return d.freq === "M" || d.freq === "Q" ? 0 : 10;
};

const base = (driver: Exclude<DriverId, "CUSTOM">, mode: RegimeMode = "direction", patch: Partial<RegimeSpec> = {}): RegimeSpec => ({
  driver, transform: DRIVERS[driver].index ? "yoy" : "level", mode,
  ...DRIVERS[driver].def, pctYears: 5, pctHi: 67, pctLo: 33, confirmDays: defaultConfirm(driver), ...patch,
});

export const REGIME_PRESETS: RegimePreset[] = [
  { key: "10y-dir", label: "10Y up / down", spec: base("DGS10") },
  { key: "10y-pct", label: "10Y high / low", spec: base("DGS10", "percentile") },
  { key: "2y-dir", label: "2Y up / down", spec: base("DGS2") },
  { key: "curve-dir", label: "Curve steepen / flatten", spec: base("CURVE_10_2") },
  { key: "curve-inv", label: "Curve inverted", spec: base("CURVE_10_2", "level", { hi: 0, lo: 0 }) },
  { key: "fed", label: "Fed hiking / cutting", spec: base("DFF") },
  { key: "cpi-trend", label: "CPI accelerating", spec: base("CPI") },
  { key: "cpi-level", label: "CPI hot / cool", spec: base("CPI", "level") },
  { key: "be-dir", label: "Breakevens", spec: base("T10YIE") },
  { key: "real-dir", label: "Real yield", spec: base("REAL_10Y") },
  { key: "hy-dir", label: "Credit spreads", spec: base("HY_OAS") },
  { key: "unrate-dir", label: "Unemployment", spec: base("UNRATE") },
];

export const DEFAULT_REGIME_SPEC: RegimeSpec = REGIME_PRESETS[0].spec;

/** R5 derived metrics: point-in-time regime edge per name (client/src/lib/regimeEdgeSeries.ts). */
export const REGIME_METRICS: Readonly<Record<string, string>> = {
  "Regime edge 10Y": "10y-dir",
  "Regime edge CPI": "cpi-trend",
  "Regime edge Fed": "fed",
  "Regime edge Curve": "curve-dir",
  "Regime edge Credit": "hy-dir",
};
export const REGIME_METRIC_NAMES: readonly string[] = Object.keys(REGIME_METRICS);
export const isRegimeMetric = (m: string): boolean => Object.prototype.hasOwnProperty.call(REGIME_METRICS, m);
export function regimeMetricSpec(m: string): RegimeSpec | null {
  return isRegimeMetric(m) ? REGIME_PRESETS.find((p) => p.key === REGIME_METRICS[m])?.spec ?? null : null;
}

const FREQS: Freq[] = ["D", "W", "M", "Q"];
const SYMBOL_RE = /^[A-Za-z0-9^=.\-_:/]{1,24}$/;

/** Fills missing / invalid fields so any saved or hand-written spec is safe to run. */
export function normalizeSpec(s: Partial<RegimeSpec> | undefined): RegimeSpec {
  let custom: CustomDriver | undefined;
  let driver: DriverId = DEFAULT_REGIME_SPEC.driver;
  if (s?.driver === "CUSTOM" && s.custom && (s.custom.kind === "fred" || s.custom.kind === "ticker") && typeof s.custom.id === "string" && SYMBOL_RE.test(s.custom.id)) {
    driver = "CUSTOM";
    const id = s.custom.kind === "ticker" ? s.custom.id.toUpperCase() : s.custom.id;
    custom = {
      kind: s.custom.kind, id,
      label: typeof s.custom.label === "string" && s.custom.label ? s.custom.label.slice(0, 80) : id,
      freq: s.custom.kind === "ticker" ? "D" : FREQS.includes(s.custom.freq) ? s.custom.freq : "D",
      unit: s.custom.kind === "ticker" ? "" : typeof s.custom.unit === "string" ? s.custom.unit.slice(0, 12) : "",
    };
  } else if (s?.driver && s.driver !== "CUSTOM" && (DRIVERS as Record<string, DriverDef>)[s.driver]) driver = s.driver;
  const d = driverOf({ driver, custom });
  const num = (v: unknown, f: number) => (typeof v === "number" && Number.isFinite(v) ? v : f);
  const mode: RegimeMode = s?.mode === "level" || s?.mode === "percentile" || s?.mode === "direction" ? s.mode : "direction";
  const transform: Transform = d.index
    ? (s?.transform === "yoy" || s?.transform === "ann3m" || s?.transform === "ann6m" ? s.transform : "yoy")
    : "level";
  const out: RegimeSpec = {
    driver, transform, mode,
    lookbackDays: Math.max(5, Math.min(730, Math.round(num(s?.lookbackDays, d.def.lookbackDays)))),
    band: Math.max(0, num(s?.band, d.def.band)),
    hi: num(s?.hi, d.def.hi),
    lo: num(s?.lo, d.def.lo),
    pctYears: Math.max(0, Math.min(30, Math.round(num(s?.pctYears, 5)))),
    pctHi: Math.max(1, Math.min(99, num(s?.pctHi, 67))),
    pctLo: Math.max(1, Math.min(99, num(s?.pctLo, 33))),
    confirmDays: Math.max(0, Math.min(120, Math.round(num(s?.confirmDays, defaultConfirm({ driver, custom }))))),
  };
  if (custom) out.custom = custom;
  return out;
}

/** A short name for a spec ("10Y Treasury yield · direction 91d ±25bp"). */
export function specLabel(spec: RegimeSpec): string {
  const d = driverOf(spec);
  const u = d.changeUnit === "%chg" ? "%" : d.changeUnit;
  if (spec.mode === "direction") return `${d.label} · ${spec.lookbackDays}d change ±${spec.band}${u}`;
  if (spec.mode === "level") return `${d.label} · level ${spec.lo}/${spec.hi}${d.unit}`;
  return `${d.label} · vs ${spec.pctYears || "all"}y history ${spec.pctLo}/${spec.pctHi}`;
}

// ─── Known-when series ────────────────────────────────────────────────────────

export interface RawPoint { time: string; value: number }
/** A driver value and the date it became public. Sorted by `at`. */
export interface KnownPoint { at: string; time: string; value: number }

const DAY = 86400000;
const toMs = (iso: string) => Date.parse(iso + "T00:00:00Z");
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => toIso(toMs(iso) + n * DAY);
const monthEnd = (iso: string) => { const d = new Date(toMs(iso.slice(0, 7) + "-01")); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
const monthIdx = (iso: string) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);

/** First release date after the month a value describes (within 60 days), else +45 days. */
function releaseDate(obs: string, releases: string[] | undefined): string {
  const end = monthEnd(obs);
  if (releases?.length) {
    let lo = 0, hi = releases.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (releases[m] > end) hi = m; else lo = m + 1; }
    const r = releases[lo];
    if (r && toMs(r) - toMs(end) <= 60 * DAY) return r;
  }
  return addDays(obs, 45);
}

const LAG: Record<Freq, number> = { D: 1, W: 7, M: 45, Q: 100 };

/** The driver's values after the transform, each dated by when it became public.
 *  `raw` is keyed by FRED id (built-ins) or by `custom.id` (custom drivers). */
export function buildKnown(spec: RegimeSpec, raw: Record<string, RawPoint[]>, releases: Record<string, string[]> = {}): KnownPoint[] {
  const d = driverOf(spec);
  let pts: RawPoint[];
  if (d.fred.length === 2) {
    const b = new Map((raw[d.fred[1]] ?? []).map((p) => [p.time, p.value]));
    pts = (raw[d.fred[0]] ?? []).filter((p) => b.has(p.time)).map((p) => ({ time: p.time, value: p.value - b.get(p.time)! }));
  } else pts = [...(raw[d.fred[0]] ?? [])];
  pts = pts.filter((p) => Number.isFinite(p.value)).sort((a, b) => (a.time < b.time ? -1 : 1));
  if (d.index) {
    const back = spec.transform === "ann3m" ? 3 : spec.transform === "ann6m" ? 6 : 12;
    const pow = 12 / back;
    const byMonth = new Map(pts.map((p) => [monthIdx(p.time), p.value]));
    pts = pts.flatMap((p) => {
      const prev = byMonth.get(monthIdx(p.time) - back);
      if (!(prev! > 0) || !(p.value > 0)) return [];
      return [{ time: p.time, value: (Math.pow(p.value / prev!, pow) - 1) * 100 }];
    });
  }
  const sorted = [...releases[d.release ?? ""] ?? []].sort();
  const out = pts.map((p) => ({
    time: p.time,
    value: p.value,
    at: d.freq === "M" && d.release ? releaseDate(p.time, sorted) : d.freq === "M" ? releaseDate(p.time, undefined) : addDays(p.time, LAG[d.freq]),
  }));
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.time < b.time ? -1 : 1));
}

// ─── Timeline ─────────────────────────────────────────────────────────────────

export interface Timeline {
  /** First calendar day. */
  start: string;
  /** State per calendar day from `start`; −1 = no reading. Single regime: 0–2.
   *  Crossed: first × 3 + second (0–8). */
  state: Int8Array;
  /** Known driver value per day (NaN when none) — the first driver when crossed. */
  x: Float64Array;
  /** What the state was judged on: change, level, or percentile (first driver when crossed). */
  metric: Float64Array;
  names: string[];
  /** Highest state index + 1 (3 single, 9 crossed). */
  nStates: number;
  /** States that can occur at all (two-state regimes leave index 2 unused). */
  valid: number[];
  /** Crossed: the two regimes' own names and state counts. */
  cross?: { names1: string[]; names2: string[]; n1: number; n2: number };
}

export function stateNames(spec: RegimeSpec): { names: [string, string, string]; nStates: 2 | 3 } {
  const d = driverOf(spec);
  const f = (v: number) => `${+v.toFixed(2)}${d.unit}`;
  if (spec.mode === "direction") return { names: d.dirNames, nStates: 3 };
  if (spec.mode === "level") {
    if (spec.lo >= spec.hi) return { names: [`≥ ${f(spec.hi)}`, `< ${f(spec.hi)}`, "—"], nStates: 2 };
    return { names: [`≥ ${f(spec.hi)}`, `< ${f(spec.lo)}`, `${f(spec.lo)} – ${f(spec.hi)}`], nStates: 3 };
  }
  if (spec.pctLo >= spec.pctHi) return { names: [`High (≥ ${spec.pctHi}th pct)`, `Low (< ${spec.pctHi}th pct)`, "—"], nStates: 2 };
  return { names: [`High (top ${100 - spec.pctHi}%)`, `Low (bottom ${spec.pctLo}%)`, "Middle"], nStates: 3 };
}

/** Days a reading stays usable before it counts as missing. */
const STALE_DAYS: Record<Freq, number> = { D: 10, W: 21, M: 80, Q: 200 };

export function regimeTimeline(known: KnownPoint[], spec: RegimeSpec, end: string): Timeline {
  const { names, nStates } = stateNames(spec);
  const valid = nStates === 3 ? [0, 1, 2] : [0, 1];
  const empty: Timeline = { start: end, state: new Int8Array(0), x: new Float64Array(0), metric: new Float64Array(0), names, nStates: 3, valid };
  if (!known.length) return empty;
  const d = driverOf(spec);
  const start = known[0].at;
  const n = Math.floor((toMs(end) - toMs(start)) / DAY) + 1;
  if (n <= 0) return empty;
  const x = new Float64Array(n).fill(NaN);
  const stale = STALE_DAYS[d.freq] * DAY;
  let k = -1;
  const s0 = toMs(start);
  for (let i = 0; i < n; i++) {
    const t = s0 + i * DAY;
    while (k + 1 < known.length && toMs(known[k + 1].at) <= t) k++;
    if (k >= 0 && t - toMs(known[k].at) <= stale) x[i] = known[k].value;
  }
  const metric = new Float64Array(n).fill(NaN);
  if (spec.mode === "direction") {
    const L = spec.lookbackDays;
    if (d.changeUnit === "%chg") { for (let i = L; i < n; i++) if (x[i - L] > 0) metric[i] = (x[i] / x[i - L] - 1) * 100; }
    else for (let i = L; i < n; i++) metric[i] = (x[i] - x[i - L]) * d.changeScale;
  } else if (spec.mode === "level") {
    metric.set(x);
  } else {
    // Causal percentile vs weekly samples of the past (≥ 1 year of them).
    const maxBack = spec.pctYears > 0 ? Math.round(spec.pctYears * 52.18) : Infinity;
    for (let i = 0; i < n; i++) {
      const v = x[i];
      if (!Number.isFinite(v)) continue;
      let below = 0, eq = 0, cnt = 0;
      for (let j = i - 7, w = 0; j >= 0 && w < maxBack; j -= 7, w++) {
        const p = x[j];
        if (!Number.isFinite(p)) continue;
        cnt++;
        if (p < v) below++; else if (p === v) eq++;
      }
      if (cnt >= 52) metric[i] = ((below + eq / 2) / cnt) * 100;
    }
  }
  const raw = (m: number): number => {
    if (!Number.isFinite(m)) return -1;
    if (spec.mode === "direction") return m > spec.band ? 0 : m < -spec.band ? 1 : 2;
    const [hi, lo] = spec.mode === "level" ? [spec.hi, spec.lo] : [spec.pctHi, spec.pctLo];
    if (lo >= hi) return m >= hi ? 0 : 1;
    if (spec.mode === "level") return m >= hi ? 0 : m < lo ? 1 : 2;
    return m >= hi ? 0 : m <= lo ? 1 : 2;
  };
  const state = new Int8Array(n);
  let cur = -1, cand = -1, run = 0;
  for (let i = 0; i < n; i++) {
    const r = raw(metric[i]);
    if (r < 0) { cur = -1; cand = -1; run = 0; }
    else if (cur < 0 || spec.confirmDays <= 0) { cur = r; cand = r; run = 0; }
    else if (r !== cur) {
      if (r === cand) run++; else { cand = r; run = 1; }
      if (run >= spec.confirmDays) { cur = r; run = 0; }
    } else { cand = cur; run = 0; }
    state[i] = cur;
  }
  return { start, state, x, metric, names, nStates: 3, valid };
}

/** Two regimes crossed (R2): state = first × 3 + second on the days both have a reading. */
export function crossTimeline(a: Timeline, b: Timeline): Timeline {
  const sa = toMs(a.start), sb = toMs(b.start);
  const start = Math.max(sa, sb);
  const endMs = Math.min(sa + (a.state.length - 1) * DAY, sb + (b.state.length - 1) * DAY);
  const n = a.state.length && b.state.length ? Math.max(0, Math.round((endMs - start) / DAY) + 1) : 0;
  const state = new Int8Array(n).fill(-1), x = new Float64Array(n).fill(NaN), metric = new Float64Array(n).fill(NaN);
  const oa = Math.round((start - sa) / DAY), ob = Math.round((start - sb) / DAY);
  for (let i = 0; i < n; i++) {
    const p = a.state[i + oa], q = b.state[i + ob];
    if (p >= 0 && q >= 0) state[i] = p * 3 + q;
    x[i] = a.x[i + oa];
    metric[i] = a.metric[i + oa];
  }
  const names: string[] = [];
  for (let k = 0; k < 9; k++) names.push(`${a.names[(k / 3) | 0]} · ${b.names[k % 3]}`);
  const valid = a.valid.flatMap((p) => b.valid.map((q) => p * 3 + q));
  return { start: toIso(start), state, x, metric, names, nStates: 9, valid, cross: { names1: a.names, names2: b.names, n1: a.valid.length, n2: b.valid.length } };
}

/** The state on each date (from the timeline's calendar), −1 outside it. */
export function labelDates(dates: string[], tl: Timeline): Int8Array {
  const out = new Int8Array(dates.length).fill(-1);
  const s0 = toMs(tl.start);
  for (let i = 0; i < dates.length; i++) {
    const k = Math.round((toMs(dates[i]) - s0) / DAY);
    if (k >= 0 && k < tl.state.length) out[i] = tl.state[k];
  }
  return out;
}

export interface Spell { state: number; from: string; to: string; days: number }

/** Consecutive runs of one state on the calendar (no-reading days end a run). */
export function spells(tl: Timeline): Spell[] {
  const out: Spell[] = [];
  const s0 = toMs(tl.start);
  let i = 0;
  while (i < tl.state.length) {
    const s = tl.state[i];
    let j = i;
    while (j + 1 < tl.state.length && tl.state[j + 1] === s) j++;
    if (s >= 0) out.push({ state: s, from: toIso(s0 + i * DAY), to: toIso(s0 + j * DAY), days: j - i + 1 });
    i = j + 1;
  }
  return out;
}

/** Today's state, since when, and the share of history in each state. */
export function timelineSummary(tl: Timeline) {
  const sp = spells(tl);
  const last = sp[sp.length - 1];
  const total = sp.reduce((a, s) => a + s.days, 0);
  const idx = Array.from({ length: tl.nStates }, (_, s) => s);
  const share = idx.map((s) => (total ? sp.filter((p) => p.state === s).reduce((a, p) => a + p.days, 0) / total : 0));
  const episodes = idx.map((s) => sp.filter((p) => p.state === s).length);
  const lastIdx = tl.state.length - 1;
  const onLastDay = lastIdx >= 0 && tl.state[lastIdx] >= 0;
  return {
    today: onLastDay ? last.state : -1,
    since: onLastDay ? last.from : null,
    daysIn: onLastDay ? last.days : 0,
    value: lastIdx >= 0 && Number.isFinite(tl.x[lastIdx]) ? tl.x[lastIdx] : null,
    metric: lastIdx >= 0 && Number.isFinite(tl.metric[lastIdx]) ? tl.metric[lastIdx] : null,
    share, episodes,
  };
}

// ─── Returns while in a state (R1) ───────────────────────────────────────────

export interface StateStats {
  /** Return days credited to the state. */
  days: number;
  /** Separate spells of the state inside this series' history. */
  episodes: number;
  /** Absolute: compound annualised %. Relative: mean daily excess × 252, %. */
  ann: number | null;
  /** 21-trading-day blocks inside spells: mean, median, % positive. */
  avgBlock: number | null;
  medBlock: number | null;
  winBlock: number | null;
  blocks: number;
}

export interface RegimeStats {
  abs: StateStats[];
  rel: StateStats[] | null;
  /** First state minus second, annualised (abs: compound; rel: excess). */
  spread: number | null;
  spreadRel: number | null;
  /** Share of time-shifted regime series with a gap at least this wide (two-sided). */
  luck: number | null;
  luckRel: number | null;
}

export const BLOCK = 21;
/** Return days a state needs before its annualised return (and the spread) is shown:
 *  annualising a few weeks turns noise into triple-digit rates. */
export const MIN_DAYS = 126;

// ─── Bar mode (shared/barMode) ───────────────────────────────────────────────
// The engine runs on any bars: daily (default, unchanged) or weekly / monthly closes.
// Constants stay daily-denominated and scale here; horizon keys (AFTER_H 5/21/63/126 =
// 1W/1M/3M/6M) keep their calendar meaning and step barsH(H) bars: 0 when the horizon
// is shorter than one bar (1W on monthly bars), which yields no value.
export interface BarScale { block: number; minDays: number; perYear: number; barsH: (h: number) => number }
export function barScale(bar: BarMode = "daily"): BarScale {
  if (bar === "daily") return { block: BLOCK, minDays: MIN_DAYS, perYear: 252, barsH: (h) => h };
  return { block: barsFor(BLOCK, bar), minDays: barsFor(MIN_DAYS, bar), perYear: BARS_PER_YEAR[bar], barsH: (h) => horizonBars(h, bar) };
}
/** Fewer spells than this = thin evidence (the page greys it out). */
export const MIN_EPISODES = 3;

function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ─── Outcome change (docs/metric-expansion-plan.md §3.4) ─────────────────────
// The outcome series is price by default: % changes, compounded. A metric can run in
// LEVEL mode (a yield in bp, a spread in its own units): changes are (b − a) × scale,
// SUMMED, never compounded. Internally a level-mode "daily return" is the level change
// in unit / 100, so every "× 100" the engine applies to returns (blocks, annualised,
// after-start, rank averages, Validate outcomes) yields the metric's unit (bp / pp / own).
export interface OutcomeChange { mode: "pct" | "level"; scale: number }
export const isLevelOutcome = (oc?: OutcomeChange | null): oc is OutcomeChange => !!oc && oc.mode === "level";
/** A value the outcome series can use: price > 0 (unchanged); a level metric any finite value. */
export const outcomeOk = (v: number, oc?: OutcomeChange | null): boolean => (isLevelOutcome(oc) ? Number.isFinite(v) : v > 0);
/** Change from a to b in the outcome's unit (% for price), NaN when undefined. */
function outChange(a: number, b: number, oc?: OutcomeChange | null): number {
  if (isLevelOutcome(oc)) return Number.isFinite(a) && Number.isFinite(b) ? (b - a) * oc.scale : NaN;
  return a > 0 && b > 0 ? (b / a - 1) * 100 : NaN;
}

/** Per-state stats. `ret[i]` = return close i−1 → i (NaN if missing); `st[i]` =
 *  state at close i−1, i.e. the state that return is credited to. */
function statsFor(ret: Float64Array, st: Int8Array, compound: boolean, nStates: number, bs: BarScale = barScale()): StateStats[] {
  const n = ret.length;
  const out: StateStats[] = [];
  for (let s = 0; s < nStates; s++) {
    let days = 0, sumLog = 0, sum = 0, episodes = 0;
    const blocks: number[] = [];
    let blkAcc = compound ? 1 : 0, blkN = 0, prev = -2;
    for (let i = 0; i < n; i++) {
      const r = ret[i];
      if (!Number.isFinite(r)) continue;
      const cur = st[i];
      if (cur !== s) { if (prev === s) { blkAcc = compound ? 1 : 0; blkN = 0; } prev = cur; continue; }
      if (prev !== s) episodes++;
      prev = cur;
      days++;
      if (compound) { sumLog += Math.log1p(r); blkAcc *= 1 + r; } else { sum += r; blkAcc += r; }
      blkN++;
      if (blkN === bs.block) { blocks.push(compound ? (blkAcc - 1) * 100 : blkAcc * 100); blkAcc = compound ? 1 : 0; blkN = 0; }
    }
    const ann = days >= bs.minDays ? (compound ? (Math.exp((sumLog * bs.perYear) / days) - 1) * 100 : (sum / days) * bs.perYear * 100) : null;
    out.push({
      days, episodes, ann,
      avgBlock: blocks.length ? blocks.reduce((a, b) => a + b, 0) / blocks.length : null,
      medBlock: median(blocks),
      winBlock: blocks.length ? (blocks.filter((b) => b > 0).length / blocks.length) * 100 : null,
      blocks: blocks.length,
    });
  }
  return out;
}

/** Two-sided luck of the state-0 minus state-1 mean daily return, by shifting the states in time. */
export function shiftLuck(ret: Float64Array, st: Int8Array, shifts = 100, bs: BarScale = barScale()): number | null {
  const n = ret.length;
  const py = bs.perYear, minN = bs.block;
  if (n < 3 * py) return null;
  const gap = (sh: number): number | null => {
    let s0 = 0, n0 = 0, s1 = 0, n1 = 0;
    for (let i = 0; i < n; i++) {
      const r = ret[i];
      if (!Number.isFinite(r)) continue;
      const s = st[(i + sh) % n];
      if (s === 0) { s0 += r; n0++; } else if (s === 1) { s1 += r; n1++; }
    }
    return n0 >= minN && n1 >= minN ? s0 / n0 - s1 / n1 : null;
  };
  const real = gap(0);
  if (real === null) return null;
  let wider = 0, used = 0;
  for (let k = 0; k < shifts; k++) {
    const sh = py + Math.floor((k * (n - 2 * py)) / shifts);
    const g = gap(sh);
    if (g === null) continue;
    used++;
    if (Math.abs(g) >= Math.abs(real) - 1e-15) wider++;
  }
  return used >= 20 ? (wider + 1) / (used + 1) : null;
}

/** Daily returns from closes (NaN where either close is missing). Level outcome:
 *  (b − a) × scale / 100 (the level change in unit / 100, see OutcomeChange). */
export function dailyReturns(closes: ArrayLike<number>, oc?: OutcomeChange | null): Float64Array {
  const out = new Float64Array(closes.length).fill(NaN);
  if (isLevelOutcome(oc)) {
    const k = oc.scale / 100;
    for (let i = 1; i < closes.length; i++) {
      const a = closes[i - 1], b = closes[i];
      if (Number.isFinite(a) && Number.isFinite(b)) out[i] = (b - a) * k;
    }
    return out;
  }
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1], b = closes[i];
    if (a > 0 && b > 0) out[i] = b / a - 1;
  }
  return out;
}

/** States applied to each return: the state at the PREVIOUS close. */
export function statesForReturns(labelsAtClose: Int8Array): Int8Array {
  const out = new Int8Array(labelsAtClose.length).fill(-1);
  for (let i = 1; i < labelsAtClose.length; i++) out[i] = labelsAtClose[i - 1];
  return out;
}

/** `change` = the outcome's change rule: level → the absolute stats are SUMS of level
 *  changes (annualised = mean daily change × 252), like the relative basis always is. */
export function regimeStats(ret: Float64Array, st: Int8Array, excess: Float64Array | null, opts: { shifts?: number; luck?: boolean; nStates?: number; change?: OutcomeChange | null; bar?: BarMode } = {}): RegimeStats {
  const nStates = opts.nStates ?? 3;
  const bs = barScale(opts.bar);
  const abs = statsFor(ret, st, !isLevelOutcome(opts.change), nStates, bs);
  const rel = excess ? statsFor(excess, st, false, nStates, bs) : null;
  const diff = (a: StateStats[] | null) => (a && a[0].ann !== null && a[1].ann !== null ? a[0].ann - a[1].ann : null);
  // Luck and spread compare the first two states: meaningful for a single regime only.
  const single = nStates <= 3;
  const doLuck = opts.luck !== false && single;
  return {
    abs, rel,
    spread: single ? diff(abs) : null,
    spreadRel: single ? diff(rel) : null,
    luck: doLuck ? shiftLuck(ret, st, opts.shifts ?? 100, bs) : null,
    luckRel: doLuck && excess ? shiftLuck(excess, st, opts.shifts ?? 100, bs) : null,
  };
}

/** Daily excess return vs the self-excluded peer mean, needing ≥ 2 other peers that day. */
export function peerExcess(rets: Float64Array[], groups: (string | null)[]): (Float64Array | null)[] {
  const n = rets[0]?.length ?? 0;
  const byGroup = new Map<string, number[]>();
  groups.forEach((g, i) => { if (g) { const a = byGroup.get(g) ?? []; a.push(i); byGroup.set(g, a); } });
  const out: (Float64Array | null)[] = rets.map(() => null);
  for (const members of byGroup.values()) {
    if (members.length < 3) continue;
    const sum = new Float64Array(n), cnt = new Int32Array(n);
    for (const m of members) for (let i = 0; i < n; i++) { const r = rets[m][i]; if (Number.isFinite(r)) { sum[i] += r; cnt[i]++; } }
    for (const m of members) {
      const ex = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        const r = rets[m][i];
        if (!Number.isFinite(r) || cnt[i] < 3) continue;
        ex[i] = r - (sum[i] - r) / (cnt[i] - 1);
      }
      out[m] = ex;
    }
  }
  return out;
}

/** Flat row fields: s0Ann, s0Avg, s0Med, s0Win, s0Days, s0Ep, s0Blocks, s0AnnRel, … spread, spreadRel, luck, luckRel. */
export function flattenStats(st: RegimeStats): Record<string, number | null> {
  const o: Record<string, number | null> = { spread: st.spread, spreadRel: st.spreadRel, luck: st.luck, luckRel: st.luckRel };
  for (let s = 0; s < st.abs.length; s++) {
    const a = st.abs[s], r = st.rel?.[s];
    o[`s${s}Ann`] = a.ann; o[`s${s}Avg`] = a.avgBlock; o[`s${s}Med`] = a.medBlock; o[`s${s}Win`] = a.winBlock;
    o[`s${s}Days`] = a.days; o[`s${s}Ep`] = a.episodes; o[`s${s}Blocks`] = a.blocks;
    o[`s${s}AnnRel`] = r?.ann ?? null; o[`s${s}AvgRel`] = r?.avgBlock ?? null; o[`s${s}MedRel`] = r?.medBlock ?? null; o[`s${s}WinRel`] = r?.winBlock ?? null;
  }
  return o;
}

/** One name's stats for a timeline: dates + closes on any calendar. */
export function seriesRegimeStats(dates: string[], closes: ArrayLike<number>, tl: Timeline, excess: Float64Array | null = null, opts: { shifts?: number; luck?: boolean; change?: OutcomeChange | null } = {}): RegimeStats {
  const st = statesForReturns(labelDates(dates, tl));
  return regimeStats(dailyReturns(closes, opts.change), st, excess, { ...opts, nStates: tl.nStates });
}

// ─── Returns after a state starts (R3) ───────────────────────────────────────

/** Forward horizons in trading days: 1W, 1M, 3M, 6M. */
export const AFTER_H = [5, 21, 63, 126] as const;
export const AFTER_LABEL: Record<number, string> = { 5: "1W", 21: "1M", 63: "3M", 126: "6M" };

export interface AfterCell {
  /** Finished starts (the horizon fits inside the data). */
  n: number;
  avg: number | null;
  med: number | null;
  win: number | null;
  /** avg minus the average forward return from ANY day (same horizon, same basis). */
  edge: number | null;
}
export interface AfterStats {
  /** Every start of the state inside the series, finished or not. */
  starts: number[];
  abs: AfterCell[][];
  rel: AfterCell[][] | null;
}

/** Indices where the state starts: the first close in it, after a close in a known, different state. */
export function stateStarts(lab: Int8Array, s: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < lab.length; i++) if (lab[i] === s && lab[i - 1] !== s && lab[i - 1] >= 0) out.push(i);
  return out;
}

const fwdAbs = (c: ArrayLike<number>, i: number, h: number) => (i + h < c.length && c[i] > 0 && c[i + h] > 0 ? (c[i + h] / c[i] - 1) * 100 : NaN);
function fwdRel(ex: Float64Array, i: number, h: number): number {
  if (i + h >= ex.length) return NaN;
  let s = 0, k = 0;
  for (let j = i + 1; j <= i + h; j++) if (Number.isFinite(ex[j])) { s += ex[j]; k++; }
  return k >= 0.8 * h ? s * 100 : NaN;
}

function afterCells(fwd: (i: number, h: number) => number, n: number, starts: number[][], bs: BarScale = barScale()): AfterCell[][] {
  // h = the horizon in bars; 0 (shorter than one bar) gives empty cells.
  const hb = AFTER_H.map((H) => bs.barsH(H));
  const baseAvg = hb.map((h) => { if (h < 1) return null; let s = 0, k = 0; for (let i = 0; i < n; i++) { const v = fwd(i, h); if (Number.isFinite(v)) { s += v; k++; } } return k ? s / k : null; });
  return starts.map((idx) => hb.map((h, hi) => {
    const v = h < 1 ? [] : idx.map((i) => fwd(i, h)).filter(Number.isFinite);
    const avg = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    return { n: v.length, avg, med: median(v), win: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null, edge: avg !== null && baseAvg[hi] !== null ? avg - baseAvg[hi]! : null };
  }));
}

/** Forward returns from each start of each state. `lab` = state at each close;
 *  `excess[i]` = daily excess return close i−1 → i. */
export function afterStats(closes: ArrayLike<number>, lab: Int8Array, excess: Float64Array | null, nStates: number, change?: OutcomeChange | null, bar?: BarMode): AfterStats {
  const bs = barScale(bar);
  const starts = Array.from({ length: nStates }, (_, s) => stateStarts(lab, s));
  const lvl = isLevelOutcome(change);
  const fA = lvl ? (i: number, h: number) => (i + h < closes.length ? outChange(closes[i], closes[i + h], change) : NaN) : (i: number, h: number) => fwdAbs(closes, i, h);
  return {
    starts: starts.map((x) => x.length),
    abs: afterCells(fA, closes.length, starts, bs),
    rel: excess ? afterCells((i, h) => fwdRel(excess, i, h), excess.length, starts, bs) : null,
  };
}

export function seriesAfterStats(dates: string[], closes: ArrayLike<number>, tl: Timeline, excess: Float64Array | null = null, change?: OutcomeChange | null): AfterStats {
  return afterStats(closes, labelDates(dates, tl), excess, tl.nStates, change);
}

/** Flat fields: a{s}h{H}Avg / Med / Win / N / Edge (+ Rel), a{s}Starts; asp{H} / asp{H}Rel = state 0 − state 1 average. */
export function flattenAfter(a: AfterStats, single = true): Record<string, number | null> {
  const o: Record<string, number | null> = {};
  a.starts.forEach((n, s) => {
    o[`a${s}Starts`] = n;
    AFTER_H.forEach((h, hi) => {
      const c = a.abs[s][hi], r = a.rel?.[s][hi];
      o[`a${s}h${h}Avg`] = c.avg; o[`a${s}h${h}Med`] = c.med; o[`a${s}h${h}Win`] = c.win; o[`a${s}h${h}N`] = c.n; o[`a${s}h${h}Edge`] = c.edge;
      o[`a${s}h${h}AvgRel`] = r?.avg ?? null; o[`a${s}h${h}MedRel`] = r?.med ?? null; o[`a${s}h${h}WinRel`] = r?.win ?? null; o[`a${s}h${h}EdgeRel`] = r?.edge ?? null;
    });
  });
  AFTER_H.forEach((h, hi) => {
    const d = (x: AfterCell[][] | null) => (single && x && x[0][hi].avg !== null && x[1][hi].avg !== null ? x[0][hi].avg! - x[1][hi].avg! : null);
    o[`asp${h}`] = d(a.abs); o[`asp${h}Rel`] = d(a.rel);
  });
  return o;
}

/** Each start of a state as a path from `pre` closes before to `post` after, rebased
 *  at the start close (%). The mean uses finished starts only. Shape = PathPanel's PathSet. */
export function episodePaths(dates: string[], closes: ArrayLike<number>, lab: Int8Array, s: number, title: string, pre = 21, post = 126, change?: OutcomeChange | null) {
  const idx = stateStarts(lab, s);
  const last = closes.length - 1;
  const lvl = isLevelOutcome(change);
  const instances = idx.map((i) => {
    const pts: number[] = [];
    for (let k = -pre; k <= post; k++) {
      const j = i + k;
      if (lvl) { pts.push(j >= 0 && j <= last ? outChange(closes[i], closes[j], change) : NaN); continue; }
      pts.push(j >= 0 && j <= last && closes[i] > 0 && closes[j] > 0 ? (closes[j] / closes[i] - 1) * 100 : NaN);
    }
    const live = i + post > last;
    let fin = NaN;
    for (let k = pts.length - 1; k >= 0; k--) if (Number.isFinite(pts[k])) { fin = pts[k]; break; }
    return { label: dates[i], points: pts, final: fin, live };
  });
  const done = instances.filter((x) => !x.live);
  const mean: number[] = [];
  for (let k = 0; k <= pre + post; k++) { let sm = 0, n = 0; for (const x of done) { const v = x.points[k]; if (Number.isFinite(v)) { sm += v; n++; } } mean.push(n ? sm / n : NaN); }
  const xLabels = Array.from({ length: pre + post + 1 }, (_, k) => { const d = k - pre; return `${d >= 0 ? "+" : ""}${d}d`; });
  return { title, xLabels, zeroIndex: pre, instances, mean };
}

// ─── Sensitivity grid ─────────────────────────────────────────────────────────

export interface SensAxes {
  rowLabel: string;
  colLabel: string;
  rows: { label: string; patch: Partial<RegimeSpec> }[];
  cols: { label: string; patch: Partial<RegimeSpec> }[];
}

const round = (v: number, d = 3) => +v.toFixed(d);

/** The two parameters the grid varies, around the current spec. */
export function sensitivityAxes(spec: RegimeSpec): SensAxes {
  const d = driverOf(spec);
  if (spec.mode === "direction") {
    const b = spec.band > 0 ? spec.band : d.def.band;
    const u = d.changeUnit === "%chg" ? "%" : d.changeUnit;
    return {
      rowLabel: "Change measured over", colLabel: `Flat band (± ${u})`,
      rows: [30, 61, 91, 182, 365].map((v) => ({ label: v === 30 ? "1M" : v === 61 ? "2M" : v === 91 ? "3M" : v === 182 ? "6M" : "12M", patch: { lookbackDays: v } })),
      cols: [0, 0.5, 1, 1.5, 2].map((m) => ({ label: `±${round(b * m, 2)}`, patch: { band: round(b * m, 4) } })),
    };
  }
  if (spec.mode === "level") {
    const st = spec.driver === "CUSTOM" ? Math.max(0.01, round(Math.abs(spec.hi || spec.lo || 1) * 0.1, 2)) : d.levelStep;
    return {
      rowLabel: `Upper line (${d.unit})`, colLabel: `Lower line (${d.unit})`,
      rows: [-2, -1, 0, 1, 2].map((k) => ({ label: `${round(spec.hi + k * st, 2)}`, patch: { hi: round(spec.hi + k * st, 4) } })),
      cols: [-2, -1, 0, 1, 2].map((k) => ({ label: `${round(spec.lo + k * st, 2)}`, patch: { lo: round(spec.lo + k * st, 4) } })),
    };
  }
  return {
    rowLabel: "History ranked against", colLabel: "High / low cut-offs",
    rows: [3, 5, 10, 0].map((y) => ({ label: y ? `${y} yrs` : "All past", patch: { pctYears: y } })),
    cols: [[80, 20], [75, 25], [67, 33], [60, 40], [50, 50]].map(([h, l]) => ({ label: `${100 - h}% / ${l}%`, patch: { pctHi: h, pctLo: l } })),
  };
}

export interface SensCell {
  i: number; j: number;
  /** The base spec's cell. */
  current: boolean;
  /** Valid combination (e.g. lower line under upper line). */
  ok: boolean;
  episodes: [number, number];
  share: [number, number];
  /** Median across names of the first-minus-second spread; share of names with a positive spread. */
  medSpread: number | null; medSpreadRel: number | null;
  posShare: number | null; posShareRel: number | null;
  names: number;
  /** When a single series was asked for. */
  one?: { spread: number | null; spreadRel: number | null; luck: number | null; luckRel: number | null };
}

/** Grid of spreads over the two parameters. `series` = the names to summarise
 *  (returns + states-at-close labels are rebuilt per cell); `one` = an index into
 *  `series` whose own spread and luck are reported per cell. */
export function sensitivityGrid(
  known: KnownPoint[], spec: RegimeSpec, end: string,
  series: { dates: string[]; ret: Float64Array; excess: Float64Array | null }[],
  one: number | null,
  /** The outcome's change rule (`ret` already built with it); level → summed absolute stats. */
  change?: OutcomeChange | null,
  /** Bars the series are on (shared/barMode); absent = daily. */
  bar?: BarMode,
): { axes: SensAxes; cells: SensCell[] } {
  const axes = sensitivityAxes(spec);
  const cells: SensCell[] = [];
  const cur = JSON.stringify(spec);
  for (let i = 0; i < axes.rows.length; i++) {
    for (let j = 0; j < axes.cols.length; j++) {
      const sp = normalizeSpec({ ...spec, ...axes.rows[i].patch, ...axes.cols[j].patch });
      const ok = sp.mode === "level" ? sp.lo <= sp.hi : sp.mode === "percentile" ? sp.pctLo <= sp.pctHi : true;
      const cell: SensCell = { i, j, current: JSON.stringify(sp) === cur, ok, episodes: [0, 0], share: [0, 0], medSpread: null, medSpreadRel: null, posShare: null, posShareRel: null, names: 0 };
      if (ok) {
        const tl = regimeTimeline(known, sp, end);
        const sum = timelineSummary(tl);
        cell.episodes = [sum.episodes[0], sum.episodes[1]];
        cell.share = [sum.share[0], sum.share[1]];
        const sa: number[] = [], sr: number[] = [];
        series.forEach((s, k) => {
          const st = statesForReturns(labelDates(s.dates, tl));
          const r = regimeStats(s.ret, st, s.excess, { luck: k === one, change, bar });
          if (r.spread !== null) sa.push(r.spread);
          if (r.spreadRel !== null) sr.push(r.spreadRel);
          if (k === one) cell.one = { spread: r.spread, spreadRel: r.spreadRel, luck: r.luck, luckRel: r.luckRel };
        });
        cell.names = sa.length;
        cell.medSpread = median(sa); cell.medSpreadRel = median(sr);
        cell.posShare = sa.length ? (sa.filter((v) => v > 0).length / sa.length) * 100 : null;
        cell.posShareRel = sr.length ? (sr.filter((v) => v > 0).length / sr.length) * 100 : null;
      }
      cells.push(cell);
    }
  }
  return { axes, cells };
}

// ─── Regime Rank + Validate (R4) ─────────────────────────────────────────────
// Score a name for a state from its own 21-day in-state blocks completed so far
// (vs-subindustry excess when available): t-stat of the block returns, shrunk by
// √(n / (n + k)) so a few blocks count for less. Validate walks this forward —
// at each month-end, the state then, scores from blocks completed by then, the
// forward return after — and repeats it on time-shifted regime series (placebo).

export interface RankCfg { minBlocks: number; shrinkK: number }
export const RANK_DEFAULTS: RankCfg = { minBlocks: 3, shrinkK: 5 };

interface BlockAcc { n: number; sum: number; sumSq: number }
export interface RankScore { score: number | null; avg: number | null; n: number }
const scoreOf = (a: BlockAcc | undefined, cfg: RankCfg): RankScore => {
  if (!a || a.n < cfg.minBlocks) return { score: null, avg: a && a.n ? (a.sum / a.n) * 100 : null, n: a?.n ?? 0 };
  const m = a.sum / a.n;
  const v = (a.sumSq - a.n * m * m) / (a.n - 1);
  const t = v > 0 ? m / Math.sqrt(v / a.n) : 0;
  return { score: t * Math.sqrt(a.n / (a.n + cfg.shrinkK)), avg: m * 100, n: a.n };
};

/** Walks one name's returns; at each index in `at` (ascending) reports the score
 *  for the state `stateAt[k]`, from blocks completed by that close. `ret[i]` is
 *  close i−1 → i, credited to `st[i]` (the state at close i−1). Block = sum of 21
 *  credited returns inside one spell. */
export function blockScoresOverTime(ret: Float64Array, st: Int8Array, at: number[], stateAt: number[], nStates: number, cfg: RankCfg = RANK_DEFAULTS, block = BLOCK): RankScore[] {
  const acc: BlockAcc[] = Array.from({ length: nStates }, () => ({ n: 0, sum: 0, sumSq: 0 }));
  let cur = -1, blk = 0, blkN = 0, k = 0;
  const out: RankScore[] = [];
  for (let i = 0; i < ret.length && k < at.length; i++) {
    const s = st[i], r = ret[i];
    if (s !== cur) { cur = s; blk = 0; blkN = 0; }
    if (s >= 0 && Number.isFinite(r)) {
      blk += r; blkN++;
      if (blkN === block) { const a = acc[s]; a.n++; a.sum += blk; a.sumSq += blk * blk; blk = 0; blkN = 0; }
    }
    while (k < at.length && at[k] === i) { out.push(stateAt[k] >= 0 ? scoreOf(acc[stateAt[k]], cfg) : { score: null, avg: null, n: 0 }); k++; }
  }
  while (out.length < at.length) out.push({ score: null, avg: null, n: 0 });
  return out;
}

export function spearman(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 5 || b.length !== n) return null;
  const rank = (v: number[]) => {
    const idx = v.map((_, i) => i).sort((x, y) => v[x] - v[y]);
    const r = new Array<number>(n);
    for (let i = 0; i < n;) { let j = i; while (j + 1 < n && v[idx[j + 1]] === v[idx[i]]) j++; for (let q = i; q <= j; q++) r[idx[q]] = (i + j) / 2; i = j + 1; }
    return r;
  };
  const ra = rank(a), rb = rank(b);
  const ma = ra.reduce((x, y) => x + y, 0) / n, mb = rb.reduce((x, y) => x + y, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = ra[i] - ma, y = rb[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : null;
}

/** Newey–West t of a mean (Bartlett weights). */
export function neweyWestT(x: number[], lag: number): number | null {
  const n = x.length;
  if (n < 3) return null;
  const m = x.reduce((a, b) => a + b, 0) / n;
  let lrv = 0;
  for (let t = 0; t < n; t++) lrv += (x[t] - m) ** 2;
  for (let l = 1; l <= Math.min(lag, n - 1); l++) { let g = 0; for (let t = l; t < n; t++) g += (x[t] - m) * (x[t - l] - m); lrv += 2 * (1 - l / (lag + 1)) * g; }
  const v = lrv / (n - 1);
  return v > 0 ? m / Math.sqrt(v / n) : null;
}

export interface RankHorizon { h: number; dates: number; icMean: number | null; icT: number | null; icHit: number | null; lsMean: number | null; lsT: number | null }
export interface RankValidateResult {
  real: RankHorizon[];
  /** Same walk on the regime series shifted in time (one entry per shift). */
  placebo: RankHorizon[][];
  /** Median |IC t| of the placebo shifts, per horizon. */
  placeboMedAbsT: (number | null)[];
  names: number;
  rebalances: number;
  from: string | null;
  to: string | null;
}

/** Walk-forward check of the regime rank. `score[j]` = the return series each name is
 *  scored on (excess if available); `fwd[j]` = the series whose forward SUM is the outcome
 *  (excess or plain daily returns). `lab` = state at each close on `dates`. */
export function validateRegimeRank(
  dates: string[], score: Float64Array[], fwd: Float64Array[], lab: Int8Array, nStates: number,
  opts: { years?: number; horizons?: number[]; shifts?: number; cfg?: RankCfg; bar?: BarMode } = {},
): RankValidateResult {
  const bs = barScale(opts.bar);
  // Horizons stay daily-denominated keys (21 = 1M) and step bs.barsH(h) bars.
  const horizons = opts.horizons ?? [21, 63];
  const cfg = opts.cfg ?? RANK_DEFAULTS;
  const n = dates.length;
  const startDate = opts.years ? `${+dates[n - 1].slice(0, 4) - opts.years}${dates[n - 1].slice(4)}` : "";
  const reb: number[] = [];
  const oneMonth = Math.max(1, bs.barsH(21));
  for (let i = 0; i < n - 1; i++) if (dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7) && dates[i] >= startDate && i + oneMonth < n) reb.push(i);
  const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);
  const run = (labs: Int8Array): RankHorizon[] => {
    const st = statesForReturns(labs);
    const stateAt = reb.map((d) => labs[d]);
    const sc = score.map((r) => blockScoresOverTime(r, st, reb, stateAt, nStates, cfg, bs.block));
    return horizons.map((hKey) => {
      const h = bs.barsH(hKey);
      const ics: number[] = [], lss: number[] = [];
      if (h < 1) return { h: hKey, dates: 0, icMean: null, icT: null, icHit: null, lsMean: null, lsT: null };
      reb.forEach((d, k) => {
        if (d + h >= n) return;
        const xs: number[] = [], ys: number[] = [];
        sc.forEach((s, j) => {
          const v = s[k].score;
          if (v === null) return;
          let sum = 0, c = 0;
          for (let q = d + 1; q <= d + h; q++) { const r = fwd[j][q]; if (Number.isFinite(r)) { sum += r; c++; } }
          if (c < 0.8 * h) return;
          xs.push(v); ys.push(sum * 100);
        });
        const ic = spearman(xs, ys);
        if (ic === null) return;
        ics.push(ic);
        const order = xs.map((_, i) => i).sort((a, b) => xs[b] - xs[a]);
        const q = Math.max(1, Math.floor(order.length / 5));
        const avg = (ix: number[]) => ix.reduce((a, i) => a + ys[i], 0) / ix.length;
        lss.push(avg(order.slice(0, q)) - avg(order.slice(-q)));
      });
      const lag = Math.max(1, Math.ceil(h / oneMonth));
      return { h: hKey, dates: ics.length, icMean: mean(ics), icT: neweyWestT(ics, lag), icHit: ics.length ? (ics.filter((x) => x > 0).length / ics.length) * 100 : null, lsMean: mean(lss), lsT: neweyWestT(lss, lag) };
    });
  };
  const real = run(lab);
  const S = opts.shifts ?? 5;
  const placebo: RankHorizon[][] = [];
  for (let k = 1; k <= S; k++) {
    const off = Math.floor((k * n) / (S + 1));
    const sh = new Int8Array(n);
    for (let i = 0; i < n; i++) sh[i] = lab[(i + off) % n];
    placebo.push(run(sh));
  }
  const placeboMedAbsT = horizons.map((_, hi) => {
    const v = placebo.map((p) => p[hi].icT).filter((x): x is number => x !== null).map(Math.abs).sort((a, b) => a - b);
    return v.length ? v[v.length >> 1] : null;
  });
  return { real, placebo, placeboMedAbsT, names: score.length, rebalances: reb.length, from: reb.length ? dates[reb[0]] : null, to: reb.length ? dates[reb[reb.length - 1]] : null };
}

/** Today's rank fields for one name: score / avg block / blocks for state `s` from all blocks to the end. */
export function rankToday(ret: Float64Array, lab: Int8Array, s: number, nStates: number, cfg: RankCfg = RANK_DEFAULTS, bar?: BarMode): RankScore {
  if (s < 0 || !ret.length) return { score: null, avg: null, n: 0 };
  return blockScoresOverTime(ret, statesForReturns(lab), [ret.length - 1], [s], nStates, cfg, barScale(bar).block)[0];
}

// ─── Regime edge series (R5 metric) ──────────────────────────────────────────

/** Point-in-time "regime edge" for one name: on each close, the annualised mean daily
 *  return in the state known at that close minus the annualised mean over ALL days so
 *  far — both from returns strictly before it. NaN until the state has MIN_DAYS. */
export function regimeEdgeSeries(closes: ArrayLike<number>, lab: Int8Array, nStates: number): Float64Array {
  const ret = dailyReturns(closes);
  const st = statesForReturns(lab);
  const out = new Float64Array(closes.length).fill(NaN);
  const sum = new Float64Array(nStates), cnt = new Int32Array(nStates);
  let allSum = 0, allN = 0;
  for (let i = 0; i < closes.length; i++) {
    // Value at close i uses returns up to i (all known at close i) — the state is the one at close i.
    const r = ret[i], s = st[i];
    if (Number.isFinite(r)) { allSum += r; allN++; if (s >= 0) { sum[s] += r; cnt[s]++; } }
    const now = lab[i];
    if (now >= 0 && cnt[now] >= MIN_DAYS && allN > 0) out[i] = (sum[now] / cnt[now] - allSum / allN) * 252 * 100;
  }
  return out;
}

// ─── Course of the current spell (live window idea applied to regimes) ───────
// Today's state began on some close; on day d of it, this name is either moving
// its usual way for this state or against it. Of the past spells of the same
// state that stood on the same side by day d, how many finished the horizon the
// usual way, and what did the rest of the horizon return? "Usual way" = the sign
// of the name's average forward move after this state started (in sample).

/** Same shape as seasonal courseStats (so the page's CourseBadge renders it), plus the direction. */
export interface RegimeCourse extends SeasonalCourse { dir: 1 | -1 }

/** Per horizon (AFTER_H), absolute and vs-subindustry; null where the current spell is
 *  past the horizon, too young (day 0), or this name has no finished past spells. */
export function regimeCourseAll(closes: ArrayLike<number>, excess: Float64Array | null, lab: Int8Array, state: number, change?: OutcomeChange | null, bar?: BarMode): Record<number, { abs: RegimeCourse | null; rel: RegimeCourse | null }> {
  const bs = barScale(bar);
  const out: Record<number, { abs: RegimeCourse | null; rel: RegimeCourse | null }> = {};
  const last = lab.length - 1;
  if (state < 0 || last < 1 || lab[last] !== state) return out;
  let i0 = last;
  while (i0 > 0 && lab[i0 - 1] === state) i0--;
  if (i0 === 0 || lab[i0 - 1] < 0) return out; // the spell's start isn't known
  const d = last - i0;
  const starts = stateStarts(lab, state).filter((j) => j !== i0);
  const lvl = isLevelOutcome(change);
  const fAbs = lvl
    ? (j: number, k: number) => (j + k <= last ? outChange(closes[j], closes[j + k], change) : NaN)
    : (j: number, k: number) => (j + k <= last && closes[j] > 0 && closes[j + k] > 0 ? (closes[j + k] / closes[j] - 1) * 100 : NaN);
  const fRel = (j: number, k: number) => {
    if (!excess || j + k > last) return NaN;
    let s = 0, c = 0;
    for (let q = j + 1; q <= j + k; q++) if (Number.isFinite(excess[q])) { s += excess[q]; c++; }
    return c >= 0.8 * k ? s * 100 : NaN;
  };
  const build = (f: (j: number, k: number) => number, H: number, compound: boolean): RegimeCourse | null => {
    if (d < 1 || d >= H) return null;
    const vals = starts.filter((j) => j + H <= last).map((j) => ({ so: f(j, d), fin: f(j, H) })).filter((v) => Number.isFinite(v.so) && Number.isFinite(v.fin));
    const soFar = f(i0, d);
    if (!vals.length || !Number.isFinite(soFar)) return null;
    const meanFin = vals.reduce((a, v) => a + v.fin, 0) / vals.length;
    const dir: 1 | -1 = meanFin < 0 ? -1 : 1;
    const against = dir * soFar < 0;
    const restOf = (v: { so: number; fin: number }) => (compound ? ((1 + v.fin / 100) / (1 + v.so / 100) - 1) * 100 : v.fin - v.so);
    const ag = vals.filter((v) => dir * v.so < 0), on = vals.filter((v) => dir * v.so >= 0);
    const comp = against ? ag : on;
    const deep = vals.filter((v) => (against ? dir * v.so <= dir * soFar : dir * v.so >= dir * soFar));
    const fin = (v: { fin: number }) => dir * v.fin > 0;
    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const rest = comp.map(restOf);
    return {
      day: d, days: H, soFar, against, n: vals.length, dir,
      nAgainst: ag.length, recovered: ag.filter(fin).length,
      nOnTrack: on.length, held: on.filter(fin).length,
      restMean: mean(rest), restMedian: median(rest),
      nDeep: deep.length, deepFinished: deep.filter(fin).length, deepRestMean: mean(deep.map(restOf)),
    };
  };
  // Keys stay AFTER_H (1W/1M/3M/6M); the horizon steps in bars (none when < 1 bar).
  for (const H of AFTER_H) { const hb = bs.barsH(H); out[H] = hb < 1 ? { abs: null, rel: null } : { abs: build(fAbs, hb, !lvl), rel: excess ? build(fRel, hb, false) : null }; }
  return out;
}
