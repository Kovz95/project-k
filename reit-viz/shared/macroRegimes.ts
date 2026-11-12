// Macro regimes (docs/macro-regimes-plan.md, R0): label every day with the macro
// state that was KNOWN that day, then measure a price series' returns in each
// state. Pure; shared by the server route, the page, the worker and the tests.
//
// Rules that keep it honest:
//  - A value counts only once it was public. Daily FRED series: the next day.
//    CPI / unemployment: their real release dates (server/macro-events.json),
//    else 45 days after the month they describe.
//  - "High / low for its history" ranks today's value against PAST values only.
//  - The return from close i−1 to close i is credited to the state at close i−1.
//  - The luck test shifts the whole regime series in time against the returns,
//    which keeps both the regimes' run lengths and the returns' own clustering.

export type DriverId =
  | "DGS10" | "DGS2" | "CURVE_10_2" | "REAL_10Y" | "DFF" | "MORTGAGE30US"
  | "CPI" | "CORE_CPI" | "T10YIE" | "HY_OAS" | "UNRATE";
export type Transform = "level" | "yoy" | "ann3m" | "ann6m";
export type RegimeMode = "direction" | "level" | "percentile";

export interface DriverDef {
  id: DriverId;
  label: string;
  /** FRED ids it reads; two ids = first minus second. */
  fred: string[];
  freq: "D" | "W" | "M";
  /** A price index: the transforms (YoY, annualised 3M / 6M) apply. */
  index?: boolean;
  /** Release calendar that dates each monthly value (macro-events.json key). */
  release?: "CPI" | "NFP";
  /** Unit of the level after the transform. */
  unit: string;
  /** Changes shown in bp (×100) or percentage points. */
  changeUnit: "bp" | "pp";
  /** Rising / falling / flat names for the direction mode. */
  dirNames: [string, string, string];
  /** Defaults when a regime is first built on this driver. */
  def: { lookbackDays: number; band: number; hi: number; lo: number };
  /** Step between level thresholds in the sensitivity grid. */
  levelStep: number;
}

export const DRIVERS: Record<DriverId, DriverDef> = {
  DGS10: { id: "DGS10", label: "10Y Treasury yield", fred: ["DGS10"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 25, hi: 4, lo: 2 }, levelStep: 0.5 },
  DGS2: { id: "DGS2", label: "2Y Treasury yield", fred: ["DGS2"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 25, hi: 4, lo: 1 }, levelStep: 0.5 },
  CURVE_10_2: { id: "CURVE_10_2", label: "Curve 10Y − 2Y", fred: ["DGS10", "DGS2"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Steepening", "Flattening", "Flat"], def: { lookbackDays: 91, band: 15, hi: 0, lo: 0 }, levelStep: 0.25 },
  REAL_10Y: { id: "REAL_10Y", label: "10Y real yield (10Y − breakeven)", fred: ["DGS10", "T10YIE"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 25, hi: 1.5, lo: 0 }, levelStep: 0.5 },
  DFF: { id: "DFF", label: "Fed funds rate (daily)", fred: ["DFF"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Hiking", "Cutting", "On hold"], def: { lookbackDays: 91, band: 12.5, hi: 3, lo: 1 }, levelStep: 0.5 },
  MORTGAGE30US: { id: "MORTGAGE30US", label: "30Y mortgage rate", fred: ["MORTGAGE30US"], freq: "W", unit: "%", changeUnit: "bp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 25, hi: 6, lo: 4 }, levelStep: 0.5 },
  CPI: { id: "CPI", label: "CPI (headline)", fred: ["CPIAUCSL"], freq: "M", index: true, release: "CPI", unit: "%", changeUnit: "pp", dirNames: ["Accelerating", "Decelerating", "Steady"], def: { lookbackDays: 91, band: 0.25, hi: 3, lo: 2 }, levelStep: 0.5 },
  CORE_CPI: { id: "CORE_CPI", label: "Core CPI (ex food & energy)", fred: ["CPILFESL"], freq: "M", index: true, release: "CPI", unit: "%", changeUnit: "pp", dirNames: ["Accelerating", "Decelerating", "Steady"], def: { lookbackDays: 91, band: 0.2, hi: 3, lo: 2 }, levelStep: 0.5 },
  T10YIE: { id: "T10YIE", label: "10Y breakeven inflation", fred: ["T10YIE"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 15, hi: 2.5, lo: 2 }, levelStep: 0.25 },
  HY_OAS: { id: "HY_OAS", label: "High-yield credit spread (OAS)", fred: ["BAMLH0A0HYM2"], freq: "D", unit: "%", changeUnit: "bp", dirNames: ["Widening", "Tightening", "Flat"], def: { lookbackDays: 91, band: 50, hi: 5, lo: 3.5 }, levelStep: 0.5 },
  UNRATE: { id: "UNRATE", label: "Unemployment rate", fred: ["UNRATE"], freq: "M", release: "NFP", unit: "%", changeUnit: "pp", dirNames: ["Rising", "Falling", "Flat"], def: { lookbackDays: 91, band: 0.2, hi: 5, lo: 4 }, levelStep: 0.5 },
};

export interface RegimeSpec {
  driver: DriverId;
  /** Index drivers only (CPI); ignored otherwise. */
  transform: Transform;
  mode: RegimeMode;
  /** direction: change over this many calendar days. */
  lookbackDays: number;
  /** direction: |change| at or under this (bp or pp) counts as flat. */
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

export interface RegimePreset { key: string; label: string; spec: RegimeSpec }

/** Daily / weekly drivers whipsaw around a line; a new state must last 10 days. Monthly ones move only on release days. */
export const defaultConfirm = (driver: DriverId) => (DRIVERS[driver].freq === "M" ? 0 : 10);

const base = (driver: DriverId, mode: RegimeMode = "direction", patch: Partial<RegimeSpec> = {}): RegimeSpec => ({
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

/** Fills missing / invalid fields so any saved or hand-written spec is safe to run. */
export function normalizeSpec(s: Partial<RegimeSpec> | undefined): RegimeSpec {
  const driver = s?.driver && DRIVERS[s.driver] ? s.driver : DEFAULT_REGIME_SPEC.driver;
  const d = base(driver);
  const num = (v: unknown, f: number) => (typeof v === "number" && Number.isFinite(v) ? v : f);
  const mode: RegimeMode = s?.mode === "level" || s?.mode === "percentile" || s?.mode === "direction" ? s.mode : "direction";
  const transform: Transform = DRIVERS[driver].index
    ? (s?.transform === "yoy" || s?.transform === "ann3m" || s?.transform === "ann6m" ? s.transform : "yoy")
    : "level";
  return {
    driver, transform, mode,
    lookbackDays: Math.max(5, Math.min(730, Math.round(num(s?.lookbackDays, d.lookbackDays)))),
    band: Math.max(0, num(s?.band, d.band)),
    hi: num(s?.hi, d.hi),
    lo: num(s?.lo, d.lo),
    pctYears: Math.max(0, Math.min(30, Math.round(num(s?.pctYears, 5)))),
    pctHi: Math.max(1, Math.min(99, num(s?.pctHi, 67))),
    pctLo: Math.max(1, Math.min(99, num(s?.pctLo, 33))),
    confirmDays: Math.max(0, Math.min(120, Math.round(num(s?.confirmDays, d.confirmDays)))),
  };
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

/** The driver's values after the transform, each dated by when it became public. */
export function buildKnown(spec: RegimeSpec, raw: Record<string, RawPoint[]>, releases: Record<string, string[]> = {}): KnownPoint[] {
  const d = DRIVERS[spec.driver];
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
    at: d.freq === "M" ? releaseDate(p.time, d.release ? sorted : undefined) : addDays(p.time, d.freq === "W" ? 7 : 1),
  }));
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.time < b.time ? -1 : 1));
}

// ─── Timeline ─────────────────────────────────────────────────────────────────

export interface Timeline {
  /** First calendar day. */
  start: string;
  /** State per calendar day from `start`: 0, 1, 2, or −1 (no reading). */
  state: Int8Array;
  /** Known driver value per day (NaN when none). */
  x: Float64Array;
  /** What the state was judged on: change (bp / pp), level, or percentile. */
  metric: Float64Array;
  names: [string, string, string];
  /** States that can occur (2 when the third is switched off). */
  nStates: 2 | 3;
}

export function stateNames(spec: RegimeSpec): { names: [string, string, string]; nStates: 2 | 3 } {
  const d = DRIVERS[spec.driver];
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
const STALE_DAYS = { D: 10, W: 21, M: 80 } as const;

export function regimeTimeline(known: KnownPoint[], spec: RegimeSpec, end: string): Timeline {
  const { names, nStates } = stateNames(spec);
  const empty: Timeline = { start: end, state: new Int8Array(0), x: new Float64Array(0), metric: new Float64Array(0), names, nStates };
  if (!known.length) return empty;
  const d = DRIVERS[spec.driver];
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
  const scale = d.changeUnit === "bp" ? 100 : 1;
  if (spec.mode === "direction") {
    const L = spec.lookbackDays;
    for (let i = L; i < n; i++) metric[i] = (x[i] - x[i - L]) * scale;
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
  return { start, state, x, metric, names, nStates };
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
  const share = [0, 1, 2].map((s) => (total ? sp.filter((p) => p.state === s).reduce((a, p) => a + p.days, 0) / total : 0));
  const episodes = [0, 1, 2].map((s) => sp.filter((p) => p.state === s).length);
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

// ─── Returns by state ─────────────────────────────────────────────────────────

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
/** Fewer spells than this = thin evidence (the page greys it out). */
export const MIN_EPISODES = 3;

function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Per-state stats. `ret[i]` = return close i−1 → i (NaN if missing); `st[i]` =
 *  state at close i−1, i.e. the state that return is credited to. */
function statsFor(ret: Float64Array, st: Int8Array, compound: boolean): StateStats[] {
  const n = ret.length;
  const out: StateStats[] = [];
  for (let s = 0; s < 3; s++) {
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
      if (blkN === BLOCK) { blocks.push(compound ? (blkAcc - 1) * 100 : blkAcc * 100); blkAcc = compound ? 1 : 0; blkN = 0; }
    }
    const ann = days >= MIN_DAYS ? (compound ? (Math.exp((sumLog * 252) / days) - 1) * 100 : (sum / days) * 252 * 100) : null;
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
export function shiftLuck(ret: Float64Array, st: Int8Array, shifts = 100): number | null {
  const n = ret.length;
  if (n < 3 * 252) return null;
  const gap = (sh: number): number | null => {
    let s0 = 0, n0 = 0, s1 = 0, n1 = 0;
    for (let i = 0; i < n; i++) {
      const r = ret[i];
      if (!Number.isFinite(r)) continue;
      const s = st[(i + sh) % n];
      if (s === 0) { s0 += r; n0++; } else if (s === 1) { s1 += r; n1++; }
    }
    return n0 >= MIN_DAYS && n1 >= MIN_DAYS ? s0 / n0 - s1 / n1 : null;
  };
  const real = gap(0);
  if (real === null) return null;
  let wider = 0, used = 0;
  for (let k = 0; k < shifts; k++) {
    const sh = 252 + Math.floor((k * (n - 504)) / shifts);
    const g = gap(sh);
    if (g === null) continue;
    used++;
    if (Math.abs(g) >= Math.abs(real) - 1e-15) wider++;
  }
  return used >= 20 ? (wider + 1) / (used + 1) : null;
}

/** Daily returns from closes (NaN where either close is missing). */
export function dailyReturns(closes: ArrayLike<number>): Float64Array {
  const out = new Float64Array(closes.length).fill(NaN);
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

export function regimeStats(ret: Float64Array, st: Int8Array, excess: Float64Array | null, opts: { shifts?: number; luck?: boolean } = {}): RegimeStats {
  const abs = statsFor(ret, st, true);
  const rel = excess ? statsFor(excess, st, false) : null;
  const diff = (a: StateStats[] | null) => (a && a[0].ann !== null && a[1].ann !== null ? a[0].ann - a[1].ann : null);
  const doLuck = opts.luck !== false;
  return {
    abs, rel,
    spread: diff(abs),
    spreadRel: diff(rel),
    luck: doLuck ? shiftLuck(ret, st, opts.shifts ?? 100) : null,
    luckRel: doLuck && excess ? shiftLuck(excess, st, opts.shifts ?? 100) : null,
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
  for (let s = 0; s < 3; s++) {
    const a = st.abs[s], r = st.rel?.[s];
    o[`s${s}Ann`] = a.ann; o[`s${s}Avg`] = a.avgBlock; o[`s${s}Med`] = a.medBlock; o[`s${s}Win`] = a.winBlock;
    o[`s${s}Days`] = a.days; o[`s${s}Ep`] = a.episodes; o[`s${s}Blocks`] = a.blocks;
    o[`s${s}AnnRel`] = r?.ann ?? null; o[`s${s}AvgRel`] = r?.avgBlock ?? null; o[`s${s}MedRel`] = r?.medBlock ?? null; o[`s${s}WinRel`] = r?.winBlock ?? null;
  }
  return o;
}

/** One name's stats for a spec: dates + closes on any calendar. */
export function seriesRegimeStats(dates: string[], closes: ArrayLike<number>, tl: Timeline, excess: Float64Array | null = null, opts: { shifts?: number; luck?: boolean } = {}): RegimeStats {
  const st = statesForReturns(labelDates(dates, tl));
  return regimeStats(dailyReturns(closes), st, excess, opts);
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
  const d = DRIVERS[spec.driver];
  if (spec.mode === "direction") {
    const b = spec.band > 0 ? spec.band : d.def.band;
    const u = d.changeUnit;
    return {
      rowLabel: "Change measured over", colLabel: `Flat band (± ${u})`,
      rows: [30, 61, 91, 182, 365].map((v) => ({ label: v === 30 ? "1M" : v === 61 ? "2M" : v === 91 ? "3M" : v === 182 ? "6M" : "12M", patch: { lookbackDays: v } })),
      cols: [0, 0.5, 1, 1.5, 2].map((m) => ({ label: `±${round(b * m, 2)}`, patch: { band: round(b * m, 4) } })),
    };
  }
  if (spec.mode === "level") {
    const st = d.levelStep;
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
          const r = regimeStats(s.ret, st, s.excess, { luck: k === one });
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
