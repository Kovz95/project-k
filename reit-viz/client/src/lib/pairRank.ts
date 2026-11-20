// Pair Rank — pure compute kernel.
//
// Force-ranks a universe of N names from the pair charts alone: every
// unordered pair {A,B} gets a signed verdict s(A,B) ∈ [−1, +1] from a "judge"
// (what the analyst is looking for — trend, reversion, breakout, …), the
// antisymmetric N×N verdict matrix is aggregated into a 1..N order, and the
// non-transitive residual (cyclic triangles, pairs the order overrules) is
// surfaced instead of hidden. See docs/pair-rank-plan.md.
//
// Pure and dependency-free (no imports) so it runs identically in a Web
// Worker, as the page's inline fallback, and standalone under tsx for the
// golden-vector tests (scripts/test-pair-rank.ts).
//
// Invariant: every judge scores the LOG-ratio x = ln(A/B) and must satisfy
// score(−x) = −score(x) exactly ("order does not matter" — A/B and B/A are the
// same chart flipped). The matrix is additionally antisymmetric by
// construction: each unordered pair is scored once, s(j,i) = −s(i,j).

// ─── Types ──────────────────────────────────────────────────────────────────

// Type-only (erased): the builder pipe definition lives in lib/pairRankPipe.
import type { IndicatorPipe } from "./pairRankPipe";

export type JudgeFamily = "trend" | "reversion" | "breakout" | "oscillator" | "value" | "estimates" | "event" | "regime" | "catalog" | "custom";
export const JUDGE_FAMILY_LABELS: Record<JudgeFamily, string> = {
  trend: "Trend", reversion: "Reversion", breakout: "Breakout", oscillator: "Oscillator", value: "Relative value", estimates: "Estimates", event: "Events & flow", regime: "Gates (confidence)", catalog: "Screener catalog", custom: "Custom (builder)",
};
/** Which voters a gate scales: every member, or one family. */
export type GateTarget = "all" | JudgeFamily;
export const GATE_TARGETS: GateTarget[] = ["all", "trend", "reversion", "breakout", "oscillator", "value", "estimates", "event", "catalog", "custom"];

/** Client-derived event series (lib/eventSeries.ts): the latest earnings reaction
 *  (prior close → reaction close, %) decayed by bars since, per name. */
export const EARNINGS_DRIFT_METRIC = "Earnings drift (decayed)";
/** Decayed event series: at each bar, the most recent event's value × exp(−bars since / tau);
 *  NaN before the first event. Pure — the golden test covers it. */
export function decayedEventSeries(n: number, events: Array<{ idx: number; value: number }>, tau: number): Float64Array {
  const out = new Float64Array(n).fill(NaN);
  const ev = events.filter((e) => Number.isFinite(e.value) && e.idx >= 0 && e.idx < n).sort((a, b) => a.idx - b.idx);
  let k = -1;
  for (let t = 0; t < n; t++) {
    while (k + 1 < ev.length && ev[k + 1].idx <= t) k++;
    if (k >= 0) out[t] = ev[k].value * Math.exp(-(t - ev[k].idx) / Math.max(1e-9, tau));
  }
  return out;
}

export interface JudgeResult {
  /** Signed verdict, + = prefer the numerator leg (A over B). */
  s: number;
  /** 0..1 confidence / data sufficiency; 0 = no opinion (neutral). */
  conf: number;
  /** Short human explanation for the pair detail. */
  why: string;
}

export interface JudgeDef {
  id: string;
  label: string;
  family: JudgeFamily;
  /** One-line description shown in the judge picker. */
  describe: string;
  defaults: Record<string, number>;
  /** Series the judge is designed for (attached when it is added to a composite; the user can change or clear it). */
  defaultSeries?: JudgeSeries;
  /** "gate" = a confidence modifier (composite plan C2): score().conf is g ∈ [0,1] and
   *  multiplies the confidence of the voters it targets; it never votes (s ignored). */
  kind?: "judge" | "gate";
  /** Gates: the voters they scale by default. */
  defaultGateTo?: GateTarget;
  /** Which sign the judge's natural reading implies (+1 = prefers numerator when s>0). */
  score: (x: Float64Array, p: Record<string, number>) => JudgeResult;
  /** Optional fast path (builder judges, lib/pairRankPipe): the readings "as of"
   *  bars `ts` of the full series from ONE pass — must equal score(x[0..t]) for
   *  each t. Used by the walk-forward on bar-native frequencies. */
  scoreAt?: (x: Float64Array, ts: number[]) => JudgeResult[];
  /** Param keys that are LENGTHS IN TRADING DAYS (63 = 3M). On weekly / monthly / hourly runs
   *  they become that many bars of the run (63 → 13 weekly / 3 monthly / 441 hourly bars);
   *  keys not listed (RSI / MACD lengths, k, gates) are bar-native and stay as set. */
  lengths?: string[];
}

/** One member of a composite judge. */
/** A judge's own pair series (docs/pair-rank-custom-composite-plan.md C0): the
 *  pair built from THIS metric (ratio or spread) instead of the run's basis. */
export interface JudgeSeries { metric: string; mode: "ratio" | "spread" }
export const judgeSeriesKey = (s: JudgeSeries): string => (s.mode === "spread" ? `${s.metric} [spread]` : s.metric);

export interface JudgeSpec {
  id: string;
  params?: Record<string, number>;
  weight: number;
  /** +1 = use the judge's natural reading, −1 = flip (e.g. fade RSI instead of ride it). */
  sign: 1 | -1;
  /** Absent = score the run's basis series. */
  series?: JudgeSeries;
  /** Gates only: which voters this gate scales (default "all"). */
  gateTo?: GateTarget;
  /** Voters only (plan C3): a veto voter that opposes the composite's sign by ≥ voteTau zeroes the verdict. */
  veto?: boolean;
  /** Custom builder judge (docs/pair-rank-judge-builder-plan.md): id = "pipe:<hash of this pipe>". */
  pipe?: IndicatorPipe;
}


// ── Top-down multi-timeframe ladder (docs/pair-rank-mtf-plan.md) ─────────────
//
// One verdict matrix per rung (highest timeframe first); the final verdict is
// built lexicographically from the top down instead of averaged:
//   ladder      — the highest rung with an opinion decides
//   confluence  — lower rungs add weight only in the top rung's direction
//   stack       — top strength × share of rungs that agree
// All three are odd in every rung's s (each rung is antisymmetric already), so
// the combined matrix stays exactly antisymmetric. `align[i*n+j]` = rungs
// agreeing with the top rung's sign (incl. itself); 0 when the top is undecided.
export type LadderRule = "ladder" | "confluence" | "stack";
export interface LadderCfg {
  /** Rungs, any order — always read highest timeframe first (RUNG_ORDER). ≥ 2 distinct. */
  rungs: Frequency[];
  rule: LadderRule;
  /** Plan L4: per-rung judge preset id (JUDGE_PRESETS) — absent / "run" = the run's own judges.
   *  The classic top-down setup is top rung "trend", lowest rung "reversion" (ride the
   *  weekly trend, enter on the hourly pullback — the pullback vote only counts when it
   *  points WITH the top under the confluence rule). */
  presets?: Partial<Record<Frequency, string>>;
}
/** Short preset tags for banners / row labels. */
export const PRESET_SHORT: Record<string, string> = { trend: "trend", reversion: "fade", breakout: "break", relval: "relval" };
/** Per-rung preset entries that differ from the run's judges (top-down order). */
export function ladderPresets(l: LadderCfg): Array<[Frequency, string]> {
  return sortRungs(l.rungs).flatMap((f) => { const id = l.presets?.[f]; return id && id !== "run" ? [[f, id] as [Frequency, string]] : []; });
}
/** The judges a rung scores with: its own preset when set, else the run's. */
export function rungSpecs(l: LadderCfg | null | undefined, freq: Frequency, runSpecs: JudgeSpec[]): JudgeSpec[] {
  const id = l?.presets?.[freq];
  if (!id || id === "run") return runSpecs;
  return getPreset(id)?.specs ?? runSpecs;
}
/** "W: trend · H: fade" or "". */
export const ladderPresetLabel = (l: LadderCfg): string => ladderPresets(l).map(([f, id]) => `${FREQ_LABEL[f]}: ${PRESET_SHORT[id] ?? id}`).join(" · ");
/** The classic setup for a rung set: top = trend, lowest = reversion (pullback). */
export function classicPresets(rungs: Frequency[]): Partial<Record<Frequency, string>> {
  const r = sortRungs(rungs);
  if (r.length < 2) return {};
  return { [r[0]]: "trend", [r[r.length - 1]]: "reversion" };
}
export const LADDER_RULES: Array<{ value: LadderRule; label: string; hint: string }> = [
  { value: "ladder", label: "Ladder", hint: "The highest timeframe with an opinion (|s| ≥ τ, conf ≥ floor) decides; lower rungs only speak when it is neutral." },
  { value: "confluence", label: "Confluence", hint: "Top rung decides direction; lower rungs add strength only when they agree with it (counter-trend votes count 0)." },
  { value: "stack", label: "Stack", hint: "Top rung's verdict scaled by the share of rungs that agree with it." },
];
export const DEFAULT_LADDER: LadderCfg = { rungs: ["weekly", "daily", "hourly"], rule: "ladder" };
/** Distinct rungs in top-down order. */
export function sortRungs(rungs: Frequency[]): Frequency[] {
  return RUNG_ORDER.filter((f) => rungs.includes(f));
}
export const ladderKey = (l: LadderCfg): string => { const p = ladderPresets(l); return `${sortRungs(l.rungs).join(">")}|${l.rule}${p.length ? `|p:${p.map(([f, id]) => `${f}=${id}`).join(",")}` : ""}`; };
export const ladderLabel = (l: LadderCfg): string => sortRungs(l.rungs).map((f) => FREQ_LABEL[f]).join("▸");

export interface LadderResult {
  m: VerdictMatrix;
  /** n×n, symmetric: rungs agreeing with the top rung (0 = top undecided). */
  align: Int8Array;
  /** n×n, symmetric: 1 when the top rung decided the pair. */
  topDecided: Uint8Array;
}
/** One pair's combined verdict from its rung readings (top first). */
export interface RungPairCombo { s: Float32Array; conf: Float32Array; align: Int8Array; topDecided: Uint8Array; /** 1 when the LOWEST rung decided and agrees with the top. */ lowestAgrees: Uint8Array }
/** Combine per-rung pair arrays (canonical i<j order, top rung first). */
export function combineRungPairs(rungs: Array<{ s: ArrayLike<number>; conf: ArrayLike<number> }>, rule: LadderRule, tau: number, confMin: number): RungPairCombo {
  if (!rungs.length) throw new Error("combineRungPairs: no rungs");
  const P = rungs[0].s.length, R = rungs.length;
  for (const r of rungs) if (r.s.length !== P) throw new Error("combineRungPairs: rung size mismatch");
  const s = new Float32Array(P), conf = new Float32Array(P), align = new Int8Array(P), topDecided = new Uint8Array(P), lowestAgrees = new Uint8Array(P);
  const decided = (r: number, k: number) => Math.abs(rungs[r].s[k]) >= tau && rungs[r].conf[k] >= confMin;
  for (let k = 0; k < P; k++) {
    const top = rungs[0];
    let v = 0, c = 0, a = 0;
    if (decided(0, k)) {
      topDecided[k] = 1;
      const sgn = top.s[k] > 0 ? 1 : -1;
      a = 1;
      for (let r = 1; r < R; r++) if (decided(r, k) && Math.sign(rungs[r].s[k]) === sgn) a++;
      if (R > 1 && decided(R - 1, k) && Math.sign(rungs[R - 1].s[k]) === sgn) lowestAgrees[k] = 1;
      if (rule === "ladder") { v = top.s[k]; c = top.conf[k]; }
      else if (rule === "confluence") {
        // Top at full strength; each agreeing lower rung adds its |s|; counter-trend rungs add 0. Mean over R.
        let sum = Math.abs(top.s[k]), cs = top.conf[k], cn = 1;
        for (let r = 1; r < R; r++) { const x = sgn * rungs[r].s[k]; if (x > 0) { sum += x; cs += rungs[r].conf[k]; cn++; } }
        v = sgn * Math.min(1, sum / R); c = cs / cn;
      } else { v = top.s[k] * (a / R); c = top.conf[k]; }
    } else {
      // Top undecided: ladder falls through to the highest lower rung with an
      // opinion; otherwise (and for confluence / stack) the top's own sub-τ
      // reading is kept — still neutral to the aggregation, and a one-rung
      // ladder is then identical to that rung.
      let hit = false;
      if (rule === "ladder") for (let r = 1; r < R; r++) if (decided(r, k)) { v = rungs[r].s[k]; c = rungs[r].conf[k]; hit = true; break; }
      if (!hit) { v = top.s[k]; c = top.conf[k]; }
    }
    s[k] = v; conf[k] = c; align[k] = a;
  }
  return { s, conf, align, topDecided, lowestAgrees };
}
/** Combine per-rung matrices (top rung first) into one verdict matrix. */
export function combineRungs(rungs: VerdictMatrix[], rule: LadderRule, tau: number, confMin: number): LadderResult {
  if (!rungs.length) throw new Error("combineRungs: no rungs");
  const n = rungs[0].n;
  for (const r of rungs) if (r.n !== n) throw new Error("combineRungs: rung size mismatch");
  const P = pairCount(n);
  const pairs = rungs.map((r) => { const s = new Float32Array(P), conf = new Float32Array(P); let p = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) { s[p] = r.s[i * n + j]; conf[p] = r.conf[i * n + j]; } return { s, conf }; });
  const c = combineRungPairs(pairs, rule, tau, confMin);
  const s = new Float32Array(n * n), conf = new Float32Array(n * n), align = new Int8Array(n * n), topDecided = new Uint8Array(n * n);
  let p = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) {
    const k = i * n + j, kj = j * n + i;
    s[k] = c.s[p]; s[kj] = -c.s[p]; conf[k] = c.conf[p]; conf[kj] = c.conf[p]; align[k] = c.align[p]; align[kj] = c.align[p]; topDecided[k] = c.topDecided[p]; topDecided[kj] = c.topDecided[p];
  }
  return { m: { n, s, conf }, align, topDecided };
}

/** Ladder walk-forward: combine each rung's as-of pair arrays date by date. */
export interface LadderValidate { val: ValidateResult; combos: RungPairCombo[] }
export function combineValidateRungs(rungVals: ValidateResult[], rule: LadderRule, tau: number, confMin: number): LadderValidate {
  const top = rungVals[0];
  const combos = top.endIdxs.map((_, d) => combineRungPairs(rungVals.map((rv) => ({ s: rv.s[d], conf: rv.conf[d] })), rule, tau, confMin));
  return { val: { endIdxs: top.endIdxs.slice(), s: combos.map((c) => c.s), conf: combos.map((c) => c.conf) }, combos };
}

/** Exclusive hourly end index for an as-of daily date: bars whose session date ≤ asOf
 *  are in, the next session's first bar is out (strictly no look-ahead). */
export function hourlyEndIdxFor(datesH: string[], asOf: string): number {
  const day = asOf.slice(0, 10);
  let lo = 0, hi = datesH.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (datesH[mid].slice(0, 10) <= day) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Forward pair returns in the TOP rung's direction, bucketed by how the lower
 *  rungs line up at each rebalance date — the direct test of "trade the trend of
 *  the highest timeframe". Pooled mean / hit over pairs; t across dates on the
 *  per-date means. Pairs the top rung did not decide are skipped. */
export type AlignBucketKey = "aligned" | "pullback" | "mixed" | "counter";
export const ALIGN_BUCKETS: Array<{ key: AlignBucketKey; label: string; hint: string }> = [
  { key: "aligned", label: "All rungs agree", hint: "Every rung decided in the top rung's direction" },
  { key: "pullback", label: "Pullback (lowest dissents)", hint: "All agree except the lowest rung, which is neutral or opposed — the classic entry" },
  { key: "mixed", label: "Middle rung dissents", hint: "One dissenter that is not the lowest rung (3+ rungs only)" },
  { key: "counter", label: "Counter-trend (≥2 dissent)", hint: "Two or more lower rungs are neutral or opposed to the top rung" },
];
export interface AlignBucketStat { pairs: number; periods: number; mean: number | null; hit: number | null; t: number | null }
export interface AlignBucketResult { horizons: number[]; R: number; topDecidedPairs: number; buckets: Array<{ key: AlignBucketKey; label: string; stats: AlignBucketStat[] }> }
export function alignmentBuckets(panel: Panel, lv: LadderValidate, horizons: number[], returnSeries: Float64Array[] = panel.series, R = 2): AlignBucketResult {
  const n = panel.legs.length, T = panel.dates.length;
  const acc = new Map<AlignBucketKey, Array<{ sum: number; hits: number; cnt: number; dateMeans: number[] }>>();
  for (const b of ALIGN_BUCKETS) acc.set(b.key, horizons.map(() => ({ sum: 0, hits: 0, cnt: 0, dateMeans: [] })));
  let topDecidedPairs = 0;
  lv.val.endIdxs.forEach((endIdx, d) => {
    const t = endIdx - 1; const c = lv.combos[d];
    const perDate = new Map<AlignBucketKey, Array<{ sum: number; cnt: number }>>();
    for (const b of ALIGN_BUCKETS) perDate.set(b.key, horizons.map(() => ({ sum: 0, cnt: 0 })));
    let p = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) {
      if (!c.topDecided[p]) continue;
      topDecidedPairs++;
      const a = c.align[p];
      const key: AlignBucketKey = a >= R ? "aligned" : a === R - 1 ? (c.lowestAgrees[p] ? "mixed" : "pullback") : "counter";
      const sgn = c.s[p] > 0 ? 1 : c.s[p] < 0 ? -1 : 0;
      if (!sgn) continue;
      horizons.forEach((h, hi) => {
        if (t + h >= T) return;
        const a0 = returnSeries[i][t], a1 = returnSeries[i][t + h], b0 = returnSeries[j][t], b1 = returnSeries[j][t + h];
        if (!Number.isFinite(a0) || !Number.isFinite(a1) || !Number.isFinite(b0) || !Number.isFinite(b1)) return;
        const f = sgn * ((a1 - a0) - (b1 - b0));
        const g = acc.get(key)![hi]; g.sum += f; g.cnt++; if (f > 0) g.hits++;
        const pd = perDate.get(key)![hi]; pd.sum += f; pd.cnt++;
      });
    }
    for (const b of ALIGN_BUCKETS) horizons.forEach((_, hi) => { const pd = perDate.get(b.key)![hi]; if (pd.cnt) acc.get(b.key)![hi].dateMeans.push(pd.sum / pd.cnt); });
  });
  const tStat = (v: number[]): number | null => { if (v.length < 3) return null; const m = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); return sd > 0 ? m / (sd / Math.sqrt(v.length)) : null; };
  return {
    horizons, R, topDecidedPairs: lv.val.endIdxs.length ? Math.round(topDecidedPairs / lv.val.endIdxs.length) : 0,
    buckets: ALIGN_BUCKETS.filter((b) => R >= 3 || b.key !== "mixed").map((b) => ({
      key: b.key, label: b.label,
      stats: horizons.map((_, hi) => { const g = acc.get(b.key)![hi]; return { pairs: g.cnt, periods: g.dateMeans.length, mean: g.cnt ? g.sum / g.cnt : null, hit: g.cnt ? g.hits / g.cnt : null, t: tStat(g.dateMeans) }; }),
    })),
  };
}

// ── Combination rules (composite plan C3) ────────────────────────────────────
export type CombineRule = "mean" | "vote" | "geo" | "rankMean";
export interface CombineCfg {
  /** mean = confidence-weighted mean of votes (default); vote = weighted sign agreement
   *  (|vote| < voteTau abstains); geo = signed geometric mean, 0 unless every voter agrees;
   *  rankMean = each voter's vote rank-transformed across the run's pairs, then averaged
   *  (scale-free — a post-pass on the assembled parts). */
  rule: CombineRule;
  /** 0..1: weighted share of non-abstaining voters that must agree with the composite's sign, else s = 0 (0 = off). */
  minAgree: number;
  /** |vote| below this counts as abstaining for vote / veto / minAgree. */
  voteTau: number;
}
export const DEFAULT_COMBINE: CombineCfg = { rule: "mean", minAgree: 0, voteTau: 0.1 };
export const COMBINE_RULES: Array<{ value: CombineRule; label: string; hint: string }> = [
  { value: "mean", label: "Weighted mean", hint: "Confidence-weighted mean of the votes (the default)." },
  { value: "vote", label: "Vote", hint: "Weighted share of voters agreeing in sign; |vote| below voteTau abstains. s = +1 when every voter leans A." },
  { value: "geo", label: "Unanimous (geometric)", hint: "Signed geometric mean of |votes| — rewards agreement; any dissenting voter zeroes the verdict." },
  { value: "rankMean", label: "Rank average", hint: "Each voter's vote rank-transformed across every pair in the run before averaging — immune to one member's scale." },
];
/** Hash key — empty for the default so existing hashes are unchanged. */
export const combineKey = (c?: CombineCfg | null): string => (!c || (c.rule === "mean" && !(c.minAgree > 0)) ? "" : `${c.rule}|${c.minAgree}|${c.voteTau}`);

export type Frequency = "hourly" | "daily" | "weekly" | "monthly";
export const FREQUENCIES: Frequency[] = ["hourly", "daily", "weekly", "monthly"];
/** Highest timeframe first — the order a top-down ladder reads rungs in. */
export const RUNG_ORDER: Frequency[] = ["monthly", "weekly", "daily", "hourly"];
export const FREQ_LABEL: Record<Frequency, string> = { hourly: "H", daily: "D", weekly: "W", monthly: "M" };
/** Bars per US regular session at each frequency (Yahoo/FMP 60m: 09:30 … 15:30 = 7 slots). */
export const BARS_PER_SESSION: Record<Frequency, number> = { hourly: 7, daily: 1, weekly: 0.2, monthly: 1 / 21 };

/** A judge's trading-day constant (252 = a year of σ, 504 = the DF window) in the run's bars,
 *  via the reserved `bpd` param specsForFreq sets (absent = daily). */
const inBars = (p: Record<string, number>, days: number, min = 2): number => {
  const k = p.bpd > 0 ? p.bpd : 1;
  return k === 1 ? days : Math.max(min, Math.round(days * k));
};
/** A trading-day length as months for labels ("3M"), whatever bars it was converted to. */
const asMonths = (p: Record<string, number>, bars: number): number => Math.round(bars / (21 * (p.bpd > 0 ? p.bpd : 1)));
/** On weekly / monthly runs (fewer, longer bars) minimum-sample floors shrink. */
const coarse = (p: Record<string, number>): boolean => p.bpd > 0 && p.bpd < 1;

/** Specs with every judge length (JudgeDef.lengths, in trading days) converted to the run's
 *  bars, plus `bpd` for the judges' own constants. Daily runs get the specs back untouched.
 *  The page, presets and hashes keep trading days; only scoring sees bars. */
export function specsForFreq(specs: JudgeSpec[], freq: Frequency, extra?: Record<string, JudgeDef>): JudgeSpec[] {
  const k = BARS_PER_SESSION[freq] ?? 1;
  if (k === 1) return specs;
  return specs.map((sp) => {
    const def = getJudge(sp.id, extra);
    if (!def?.lengths) return sp; // builder judges etc.: untouched
    const params: Record<string, number> = { ...def.defaults, ...(sp.params ?? {}) };
    for (const key of def.lengths) { const v = params[key]; if (v > 0) params[key] = Math.max(2, Math.round(v * k)); }
    params.bpd = k;
    return { ...sp, params };
  });
}

/** The min-aligned-bars floor (set in trading days) in the run's bars: 126 days = 26 weekly /
 *  12 monthly (floor) / 882 hourly bars. It used to be 126 bars on every rung (10.5 years of
 *  monthly bars; 18 hourly sessions). */
export function minBarsForFreq(minBars: number, freq: Frequency): number {
  const k = BARS_PER_SESSION[freq] ?? 1;
  return k === 1 ? minBars : Math.max(k < 1 ? 12 : 2, Math.round(minBars * k));
}

/** Validation calendar per frequency: where the walk-forward rebalances, how
 *  far forward it looks (in BARS of that frequency), and how per-period
 *  numbers annualise. Daily/weekly keep the original month-end / 1M–3M design;
 *  hourly rebalances at each week end and looks 1W / 1M ahead (35 / 147 bars). */
export interface FreqCal {
  freq: Frequency;
  /** Rebalance points: last bar of each calendar month, or of each Monday-start week. */
  rebalance: "month" | "week";
  rebalanceLabel: string;
  periodsPerYear: number;
  /** Forward horizons in bars, shortest first. */
  horizons: number[];
  horizonLabels: Record<number, { short: string; long: string }>;
  /** Bars between consecutive rebalances (scales the cumulative-spread path + the NW lag). */
  stepBars: number;
  barsPerYear: number;
}
const DAILY_CAL: FreqCal = {
  freq: "daily", rebalance: "month", rebalanceLabel: "month-ends", periodsPerYear: 12, horizons: [21, 63],
  horizonLabels: { 21: { short: "1M", long: "1 month" }, 63: { short: "3M", long: "3 months" } }, stepBars: 21, barsPerYear: 252,
};
export const FREQ_CAL: Record<Frequency, FreqCal> = {
  daily: DAILY_CAL,
  // Weekly / monthly runs score the period-end series but validate on the same daily date axis.
  weekly: { ...DAILY_CAL, freq: "weekly" },
  monthly: { ...DAILY_CAL, freq: "monthly" },
  hourly: {
    freq: "hourly", rebalance: "week", rebalanceLabel: "week-ends", periodsPerYear: 52, horizons: [35, 147],
    horizonLabels: { 35: { short: "1W", long: "1 week" }, 147: { short: "1M", long: "1 month" } }, stepBars: 35, barsPerYear: 252 * 7,
  },
};
export const freqCal = (freq: Frequency | undefined): FreqCal => FREQ_CAL[freq ?? "daily"] ?? DAILY_CAL;
export function horizonLabel(h: number, freq?: Frequency, long = false): string {
  const l = freqCal(freq).horizonLabels[h];
  return l ? (long ? l.long : l.short) : long ? `${h} bars` : `${h}b`;
}

/** Intraday axes carry `YYYY-MM-DDTHH:MM` (UTC) keys — sortable, and the first
 *  10 chars are the session's UTC date (a 16:00-ET close is 20:00/21:00 UTC,
 *  same calendar day), so weekKey/monthEndIndices work unchanged. */
export const intradayTimeKey = (epochSec: number): string => new Date(epochSec * 1000).toISOString().slice(0, 16);
export const isIntradayAxis = (dates: string[]): boolean => (dates[0]?.length ?? 0) > 10;

/** Log-price panel on a shared date axis. series[i][t] = ln(value) or NaN. */
export interface Panel {
  dates: string[];
  legs: string[];
  series: Float64Array[];
}

export interface ChunkPayload {
  dates: string[];
  series: Float64Array[];
  specs: JudgeSpec[];
  /** Pair index range [start, end) in canonical i<j enumeration order. */
  start: number;
  end: number;
  n: number;
  /** A tile: `series` holds two blocks, split here, and the pairs are every
   *  i < crossAt with every j >= crossAt, row by row. A large run sends these,
   *  so a job carries two blocks of legs rather than the whole panel. */
  crossAt?: number;
  minBars: number;
  freq: Frequency;
  /** Weekly / monthly: include the forming (incomplete) period as a bar. Default false = completed periods only. */
  partial?: boolean;
  /** YYYY-MM-DD used to judge whether the live tail period is complete (default: now, UTC). */
  today?: string;
  /** Score using only bars [0, endIdx) — walk-forward "as of" a past date. */
  endIdx?: number;
  /** Skip the per-judge parts / explanation strings (validation runs). */
  lite?: boolean;
  /** With `lite`: still keep the per-judge parts (per-member walk-forward), only the strings are skipped. */
  keepParts?: boolean;
  /** Combination rule (plan C3); rankMean needs the post-pass on the assembled parts. */
  combine?: CombineCfg;
  /** Extra panels for judges with their own `series`, keyed by judgeSeriesKey,
   *  each ALIGNED to `dates` (same length; NaN where the metric has no point). */
  panels?: Record<string, Float64Array[]>;
}

export interface ChunkResult {
  start: number;
  s: Float32Array;
  conf: Float32Array;
  /** Per-judge component verdicts, row-major (pair, judge) — for the pair detail. */
  parts: Float32Array;
  whys: string[];
  /** Aligned bar count per pair (0 = insufficient). */
  bars: Int32Array;
}

/** Antisymmetric verdict matrix, row-major n×n. */
export interface VerdictMatrix {
  n: number;
  s: Float32Array;
  conf: Float32Array;
}

export type Aggregation = "mean" | "copeland" | "bt";

export interface NameStats {
  idx: number;
  score: number;
  wins: number;
  losses: number;
  neutral: number;
  /** Mean signed margin over decided pairs. */
  avgMargin: number;
  /** Share of decided pairs whose verdict sign matches the final order. */
  agreement: number;
  decided: number;
  bestPair: number | null;
  worstPair: number | null;
}

export interface Triangle {
  /** a▸b, b▸c, c▸a (indices). */
  a: number; b: number; c: number;
  sab: number; sbc: number; sca: number;
  /** min |s| — how confidently contradictory the triangle is. */
  strength: number;
}

export interface TriangleCensus {
  triples: number;
  decided: number;
  cyclic: number;
  /** 1 − cyclic/decided (Kendall's coefficient of consistency); 1 when nothing decided. */
  consistency: number;
  top: Triangle[];
}

export interface Conflict {
  /** Chart says i▸j but the order puts j above i. */
  i: number; j: number; s: number;
}

export interface Override {
  a: string; b: string;
  /** +1 = a ▸ b, −1 = b ▸ a. */
  dir: 1 | -1;
}

// ─── Small math helpers (all odd/even-symmetric as required) ────────────────

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const tanh = Math.tanh;
const sgn = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

function mean(a: ArrayLike<number>, from = 0, to = a.length): number {
  let s = 0; let c = 0;
  for (let i = from; i < to; i++) { s += a[i]; c++; }
  return c ? s / c : NaN;
}

/** Sample std (n−1) of a[from..to). */
function std(a: ArrayLike<number>, from = 0, to = a.length): number {
  const n = to - from;
  if (n < 2) return NaN;
  const m = mean(a, from, to);
  let ss = 0;
  for (let i = from; i < to; i++) { const d = a[i] - m; ss += d * d; }
  return Math.sqrt(ss / (n - 1));
}

/** Std of first differences over the trailing `win` bars. */
function diffStd(x: Float64Array, win: number): number {
  const n = x.length;
  const from = Math.max(1, n - win);
  if (n - from < 10) return NaN;
  const d = new Float64Array(n - from);
  for (let i = from; i < n; i++) d[i - from] = x[i] - x[i - 1];
  const s = std(d);
  return s > 0 ? s : NaN;
}

function smaAt(x: Float64Array, end: number, len: number): number {
  // SMA of x[end-len .. end)
  if (end - len < 0) return NaN;
  let s = 0;
  for (let i = end - len; i < end; i++) s += x[i];
  return s / len;
}

function ema(x: Float64Array, len: number): Float64Array {
  const out = new Float64Array(x.length);
  const k = 2 / (len + 1);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = out[i - 1] + k * (x[i] - out[i - 1]);
  return out;
}

/** Wilder RSI of the last bar; exactly 100 − RSI under x → −x. */
function rsiLast(x: Float64Array, len: number): number {
  const n = x.length;
  if (n < len + 2) return NaN;
  let g = 0; let l = 0;
  for (let i = 1; i <= len; i++) { const d = x[i] - x[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= len; l /= len;
  for (let i = len + 1; i < n; i++) {
    const d = x[i] - x[i - 1];
    g = (g * (len - 1) + (d > 0 ? d : 0)) / len;
    l = (l * (len - 1) + (d < 0 ? -d : 0)) / len;
  }
  if (g + l === 0) return 50;
  return 100 * g / (g + l);
}

/** Percentile of the last value within the trailing window (ties count half). */
function pctLast(x: Float64Array, win: number): number {
  const n = x.length;
  const from = win > 0 ? Math.max(0, n - win) : 0;
  const v = x[n - 1];
  let less = 0; let eq = 0; let c = 0;
  for (let i = from; i < n - 1; i++) { c++; if (x[i] < v) less++; else if (x[i] === v) eq++; }
  if (c === 0) return NaN;
  return (less + 0.5 * eq) / c;
}

/** Rolling z of the last value over the trailing window (sample σ). */
function zLast(x: Float64Array, win: number): number {
  const n = x.length;
  const from = win > 0 ? Math.max(0, n - win) : 0;
  if (n - from < 20) return NaN;
  const m = mean(x, from, n);
  const s = std(x, from, n);
  return s > 0 ? (x[n - 1] - m) / s : NaN;
}

/** Dickey–Fuller t-stat of Δx on x_{t−1} (with intercept) over the trailing window. Even under x→−x. */
export function dfTStat(x: Float64Array, win: number): number {
  const n = x.length;
  const from = Math.max(1, n - win);
  const m = n - from;
  if (m < 40) return NaN;
  let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = from; i < n; i++) { const xv = x[i - 1]; const yv = x[i] - x[i - 1]; sx += xv; sy += yv; sxy += xv * yv; sxx += xv * xv; }
  const mx = sx / m, my = sy / m;
  const sxxc = sxx - m * mx * mx;
  const sxyc = sxy - m * mx * my;
  if (sxxc <= 0) return NaN;
  const beta = sxyc / sxxc;
  const alpha = my - beta * mx;
  let sse = 0;
  for (let i = from; i < n; i++) { const e = (x[i] - x[i - 1]) - alpha - beta * x[i - 1]; sse += e * e; }
  const se = Math.sqrt(sse / (m - 2)) / Math.sqrt(sxxc);
  return se > 0 ? beta / se : NaN;
}

// ─── Judges ─────────────────────────────────────────────────────────────────

const momJudge: JudgeDef = {
  id: "mom", label: "Ratio momentum", family: "trend",
  describe: "Return of A/B over 3/6/12M in σ units — prefers the outperformer.",
  defaults: { l1: 63, l2: 126, l3: 252, k: 1.5 },
  lengths: ["l1", "l2", "l3"],
  score(x, p) {
    const n = x.length;
    const sd = diffStd(x, inBars(p, 252, 12));
    if (!(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const Ls = [p.l1, p.l2, p.l3].filter((l) => l > 0);
    const terms: number[] = []; const bits: string[] = [];
    for (const L of Ls) {
      if (n - 1 - L < 0) continue;
      const z = (x[n - 1] - x[n - 1 - L]) / (sd * Math.sqrt(L));
      terms.push(tanh(z / p.k));
      bits.push(`${asMonths(p, L)}M ${z >= 0 ? "+" : ""}${r2(z)}σ`);
    }
    if (!terms.length) return { s: 0, conf: 0, why: "short history" };
    return { s: mean(terms), conf: terms.length / Ls.length, why: bits.join(" · ") };
  },
};

const maTrendJudge: JudgeDef = {
  id: "maTrend", label: "MA trend", family: "trend",
  describe: "A/B vs its 50/200 MAs plus 200-MA slope — prefers the leg on the right side of its trend.",
  defaults: { fast: 50, slow: 200, slopeBars: 20 },
  lengths: ["fast", "slow", "slopeBars"],
  score(x, p) {
    const n = x.length;
    const slow = p.slow | 0, fast = p.fast | 0, sb = p.slopeBars | 0;
    if (n < slow + sb + 1) return { s: 0, conf: 0, why: "short history" };
    const sigma = std(x, n - slow, n);
    const sd = diffStd(x, inBars(p, 252, 12));
    if (!(sigma > 0) || !(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const distFast = (x[n - 1] - smaAt(x, n, fast)) / sigma;
    const distSlow = (x[n - 1] - smaAt(x, n, slow)) / sigma;
    const slope = (smaAt(x, n, slow) - smaAt(x, n - sb, slow)) / (sd * Math.sqrt(sb));
    const s = tanh((distFast + distSlow + slope) / 3);
    return { s, conf: 1, why: `vs${fast} ${r2(distFast)}σ · vs${slow} ${r2(distSlow)}σ · slope ${r2(slope)}` };
  },
};

const hhJudge: JudgeDef = {
  id: "hh", label: "Higher highs / lows", family: "trend",
  describe: "Swing structure: share of successive windows making higher highs and higher lows.",
  defaults: { win: 21, count: 6 },
  lengths: ["win"],
  score(x, p) {
    const n = x.length; const w = p.win | 0; const k = p.count | 0;
    if (n < w * (k + 1)) return { s: 0, conf: 0, why: "short history" };
    let prevHi = -Infinity, prevLo = Infinity; let acc = 0; let c = 0; let hh = 0, hl = 0;
    for (let m = k; m >= 0; m--) {
      const end = n - m * w; const from = end - w;
      let hi = -Infinity, lo = Infinity;
      for (let i = from; i < end; i++) { if (x[i] > hi) hi = x[i]; if (x[i] < lo) lo = x[i]; }
      if (m < k) { const dh = sgn(hi - prevHi), dl = sgn(lo - prevLo); acc += dh + dl; c += 2; if (dh > 0) hh++; if (dl > 0) hl++; }
      prevHi = hi; prevLo = lo;
    }
    return { s: c ? acc / c : 0, conf: 1, why: `${hh}/${k} higher highs · ${hl}/${k} higher lows` };
  },
};

const zRevJudge: JudgeDef = {
  id: "zRev", label: "Ratio z-score (fade)", family: "reversion",
  describe: "Rolling 6M/12M + expanding z of A/B — prefers the cheap leg. Gate = Dickey–Fuller stationarity evidence.",
  defaults: { l1: 126, l2: 252, gate: 1, k: 2 },
  lengths: ["l1", "l2"],
  score(x, p) {
    const zs: number[] = []; const bits: string[] = [];
    for (const [L, lbl] of [[p.l1, `${asMonths(p, p.l1)}M`], [p.l2, `${asMonths(p, p.l2)}M`], [0, "all"]] as [number, string][]) {
      const z = zLast(x, L);
      if (Number.isFinite(z)) { zs.push(z); bits.push(`z${lbl} ${z >= 0 ? "+" : ""}${r2(z)}`); }
    }
    if (!zs.length) return { s: 0, conf: 0, why: "short history" };
    let conf = zs.length / 3;
    if (p.gate) {
      const t = dfTStat(x, inBars(p, 504, 24));
      const g = Number.isFinite(t) ? clamp((-t - 1) / 2, 0, 1) : 0;
      conf *= g;
      bits.push(`DF t ${r2(t)}`);
    }
    return { s: -tanh(mean(zs) / p.k), conf, why: bits.join(" · ") };
  },
};

const pctRevJudge: JudgeDef = {
  id: "pctRev", label: "Ratio percentile (fade)", family: "reversion",
  describe: "Where A/B sits in its trailing range — prefers the cheap leg.",
  defaults: { win: 252, gate: 0 },
  lengths: ["win"],
  score(x, p) {
    const pc = pctLast(x, p.win | 0);
    if (!Number.isFinite(pc)) return { s: 0, conf: 0, why: "short history" };
    let conf = 1;
    const bits = [`${Math.round(pc * 100)}th pct`];
    if (p.gate) {
      const t = dfTStat(x, inBars(p, 504, 24));
      conf = Number.isFinite(t) ? clamp((-t - 1) / 2, 0, 1) : 0;
      bits.push(`DF t ${r2(t)}`);
    }
    return { s: -(2 * pc - 1), conf, why: bits.join(" · ") };
  },
};

const donchJudge: JudgeDef = {
  id: "donch", label: "Range breakout", family: "breakout",
  describe: "Fresh N-bar high (or low) of A/B, decayed by bars since — prefers the leg breaking out.",
  defaults: { win: 126, tau: 10 },
  lengths: ["win", "tau"],
  score(x, p) {
    const n = x.length; const L = p.win | 0;
    if (n < L + 5) return { s: 0, conf: 0, why: "short history" };
    let hi = -Infinity, lo = Infinity, iHi = -1, iLo = -1;
    for (let i = n - L; i < n; i++) { if (x[i] >= hi) { hi = x[i]; iHi = i; } if (x[i] <= lo) { lo = x[i]; iLo = i; } }
    const sinceHi = n - 1 - iHi, sinceLo = n - 1 - iLo;
    const s = Math.exp(-sinceHi / p.tau) - Math.exp(-sinceLo / p.tau);
    return { s, conf: 1, why: `${L}-bar high ${sinceHi}b ago · low ${sinceLo}b ago` };
  },
};

const rsiJudge: JudgeDef = {
  id: "rsi", label: "Ratio RSI", family: "oscillator",
  describe: "RSI of A/B centred at 50. Sign + rides strength, sign − fades it.",
  defaults: { len: 14 },
  score(x, p) {
    const r = rsiLast(x, p.len | 0);
    if (!Number.isFinite(r)) return { s: 0, conf: 0, why: "short history" };
    return { s: (r - 50) / 50, conf: 1, why: `RSI${p.len} ${Math.round(r)}` };
  },
};

const macdJudge: JudgeDef = {
  id: "macdH", label: "Ratio MACD histogram", family: "oscillator",
  describe: "MACD(12,26,9) histogram of A/B, normalised by its own σ.",
  defaults: { fast: 12, slow: 26, sig: 9 },
  lengths: [], // MACD lengths are bar-native; listed so its σ year scales (bpd)
  score(x, p) {
    const n = x.length;
    if (n < p.slow + p.sig + 60) return { s: 0, conf: 0, why: "short history" };
    const ef = ema(x, p.fast), es = ema(x, p.slow);
    const macd = new Float64Array(n);
    for (let i = 0; i < n; i++) macd[i] = ef[i] - es[i];
    const sig = ema(macd, p.sig);
    const hist = new Float64Array(n);
    for (let i = 0; i < n; i++) hist[i] = macd[i] - sig[i];
    const sd = std(hist, Math.max(p.slow, n - inBars(p, 252, 12)), n);
    if (!(sd > 0)) return { s: 0, conf: 0, why: "no σ" };
    const z = hist[n - 1] / sd;
    return { s: tanh(z), conf: 1, why: `hist ${z >= 0 ? "+" : ""}${r2(z)}σ` };
  },
};

// ── Value + estimates judges (composite plan C1). They score the pair series
// of a VALUATION / ESTIMATE / GROWTH metric (per-judge `series`, plan C0), so
// a composite can mix them with price judges. Each is a function of x alone
// (odd), hence exactly antisymmetric like every other judge.
const relZJudge: JudgeDef = {
  id: "relZ", label: "Relative value z (fade)", family: "value",
  describe: "z of A's multiple ÷ B's multiple vs its own history (rolling 6M/12M + expanding), no stationarity gate — prefers the cheap leg. Default series P/FFO FY1 ratio.",
  defaults: { l1: 126, l2: 252, k: 2 },
  lengths: ["l1", "l2"],
  defaultSeries: { metric: "P/FFO (FY1)", mode: "ratio" },
  score(x, p) { return zRevJudge.score(x, { ...p, gate: 0 }); },
};
const relPctJudge: JudgeDef = {
  id: "relPct", label: "Relative value percentile (fade)", family: "value",
  describe: "Where A's multiple ÷ B's multiple sits in its trailing range — prefers the cheap leg. Default series P/FFO FY1 ratio.",
  defaults: { win: 252 },
  lengths: ["win"],
  defaultSeries: { metric: "P/FFO (FY1)", mode: "ratio" },
  score(x, p) { return pctRevJudge.score(x, { ...p, gate: 0 }); },
};
const revDiffJudge: JudgeDef = {
  id: "revDiff", label: "Estimate revisions A − B", family: "estimates",
  describe: "Change of ln(est_A / est_B) over 1/3/6M in σ units — prefers the leg whose estimates are being revised up relative to the other's. Default series FFO FY1 ratio.",
  defaults: { l1: 21, l2: 63, l3: 126, k: 1.5 },
  lengths: ["l1", "l2", "l3"],
  defaultSeries: { metric: "FFO FY1", mode: "ratio" },
  score(x, p) { return momJudge.score(x, p); },
};
const levelDiffJudge: JudgeDef = {
  id: "levelDiff", label: "Spread level (A − B)", family: "estimates",
  describe: "Today's level of the spread x = A − B (e.g. forward growth, yield, margin) in units of its own σ over `win` bars (or `scale` if set) — prefers the higher leg; flip to prefer the lower. Default series FY1 FFO Growth spread.",
  defaults: { win: 504, scale: 0, k: 1.5 },
  lengths: ["win"],
  defaultSeries: { metric: "FY1 FFO Growth", mode: "spread" },
  score(x, p) {
    const n = x.length;
    if (n < (coarse(p) ? 12 : 30)) return { s: 0, conf: 0, why: "short history" };
    const last = x[n - 1];
    if (!Number.isFinite(last)) return { s: 0, conf: 0, why: "no value" };
    const win = Math.max(coarse(p) ? 12 : 30, p.win | 0);
    const scale = p.scale > 0 ? p.scale : std(x, Math.max(0, n - win), n);
    if (!(scale > 0)) return { s: 0, conf: 0, why: "no σ" };
    const z = last / scale;
    return { s: tanh(z / p.k), conf: Math.min(1, n / win), why: `level ${r2(last)} (${z >= 0 ? "+" : ""}${r2(z)}σ)` };
  },
};

// ── Gates (composite plan C2): confidence modifiers on the pair series. Each
// returns g ∈ [0,1] in `conf` (s is always 0) and is an EVEN function of x, so
// gating never breaks antisymmetry. They scale the voters they target.
const statGate: JudgeDef = {
  id: "gateStat", label: "Stationarity gate", family: "regime", kind: "gate", defaultGateTo: "reversion",
  describe: "Dickey–Fuller evidence that the pair series mean-reverts over `win` bars → ×0 at t ≥ −lo … ×1 at t ≤ −hi. Trust reversion / value judges only when the spread is stationary.",
  defaults: { win: 504, lo: 1, hi: 3 },
  lengths: ["win"],
  score(x, p) {
    const t = dfTStat(x, p.win | 0);
    if (!Number.isFinite(t)) return { s: 0, conf: 0, why: "short history" };
    return { s: 0, conf: clamp((-t - p.lo) / Math.max(1e-9, p.hi - p.lo), 0, 1), why: `DF t ${r2(t)}` };
  },
};
const trendGate: JudgeDef = {
  id: "gateTrend", label: "Trend regime gate", family: "regime", kind: "gate", defaultGateTo: "trend",
  describe: "Kaufman efficiency ratio of the pair series over `win` bars (net move ÷ path length): ≤ lo → ×0 (choppy), ≥ hi → ×1 (trending). `invert` 1 trusts CHOPPY regimes instead — point that at reversion judges.",
  defaults: { win: 126, lo: 0.1, hi: 0.4, invert: 0 },
  lengths: ["win"],
  score(x, p) {
    const n = x.length, w = Math.max(coarse(p) ? 4 : 10, p.win | 0);
    if (n < w + 1) return { s: 0, conf: 0, why: "short history" };
    let path = 0; for (let i = n - w; i < n; i++) path += Math.abs(x[i] - x[i - 1]);
    const er = path > 0 ? Math.abs(x[n - 1] - x[n - 1 - w]) / path : 0;
    let g = clamp((er - p.lo) / Math.max(1e-9, p.hi - p.lo), 0, 1);
    if (p.invert) g = 1 - g;
    return { s: 0, conf: g, why: `ER ${r2(er)}${p.invert ? " (chop)" : ""}` };
  },
};
const volGate: JudgeDef = {
  id: "gateVol", label: "Vol regime gate", family: "regime", kind: "gate", defaultGateTo: "all",
  describe: "Recent σ of Δx (`short` bars) ÷ long-run σ (`long` bars): ≤ 1 → ×1, fading to ×0 at 1 + k. Distrust every verdict when the pair's own volatility has blown out (the hedge is unstable).",
  defaults: { short: 21, long: 252, k: 1 },
  lengths: ["short", "long"],
  score(x, p) {
    const n = x.length;
    if (n < Math.max(p.short | 0, p.long | 0) + 1) return { s: 0, conf: 0, why: "short history" };
    const sS = diffStd(x, p.short | 0), sL = diffStd(x, p.long | 0);
    if (!(sL > 0)) return { s: 0, conf: 0, why: "no σ" };
    const ratio = sS / sL;
    return { s: 0, conf: clamp(1 - (ratio - 1) / Math.max(1e-9, p.k), 0, 1), why: `σ${p.short}/σ${p.long} ${r2(ratio)}` };
  },
};

// ── Events & flow judges (composite plan C5). Each scores a per-leg event /
// flow series as a SPREAD (x = A − B), so they are the same odd functions of x
// as every other judge; the series come from the metric layer (earnings drift
// = lib/eventSeries.ts, Buy ratings share = shared/derivedMetrics, SI Δ and
// HV = existing derived metrics).
const earnDriftJudge: JudgeDef = {
  id: "earnDrift", label: "Earnings drift A − B", family: "event",
  describe: "Latest earnings reaction (prior close → reaction close, %) decayed by bars since (τ 21), A minus B, in units of the spread's own σ — prefers the leg with the fresher / stronger positive print (post-earnings drift). Default series: Earnings drift (decayed) spread.",
  defaults: { win: 504, scale: 0, k: 1.5 },
  lengths: ["win"],
  defaultSeries: { metric: EARNINGS_DRIFT_METRIC, mode: "spread" },
  score(x, p) { return levelDiffJudge.score(x, p); },
};
const ratingsDeltaJudge: JudgeDef = {
  id: "ratingsDelta", label: "Ratings momentum A − B", family: "event",
  describe: "Change of (Buy ÷ Total ratings)_A − (…)_B over 1/3M in σ units — prefers the leg the Street is upgrading relative to the other. Default series: Buy ratings share spread.",
  defaults: { l1: 21, l2: 63, l3: 0, k: 1.5 },
  lengths: ["l1", "l2", "l3"],
  defaultSeries: { metric: "Buy ratings share", mode: "spread" },
  score(x, p) { return momJudge.score(x, p); },
};
const siDeltaJudge: JudgeDef = {
  id: "siDelta", label: "Short-interest change A − B (fade)", family: "event",
  describe: "Level of (SI Δ 1M)_A − (SI Δ 1M)_B in σ units, SIGN-FLIPPED: rising short interest is bearish, so it prefers the leg whose short interest is falling relative to the other. Default series: SI Δ 1M spread.",
  defaults: { win: 504, scale: 0, k: 1.5 },
  lengths: ["win"],
  defaultSeries: { metric: "SI Δ 1M", mode: "spread" },
  score(x, p) { const r = levelDiffJudge.score(x, p); return { ...r, s: -r.s }; },
};
const volDiffJudge: JudgeDef = {
  id: "volDiff", label: "Realised vol A − B (prefer calm)", family: "event",
  describe: "Level of (HV 60D)_A − (HV 60D)_B in σ units, SIGN-FLIPPED: prefers the calmer leg. Flip it to prefer the higher-vol leg. Default series: HV 60D spread.",
  defaults: { win: 504, scale: 0, k: 1.5 },
  lengths: ["win"],
  defaultSeries: { metric: "HV 60D", mode: "spread" },
  score(x, p) { const r = levelDiffJudge.score(x, p); return { ...r, s: -r.s }; },
};

export const JUDGES: JudgeDef[] = [momJudge, maTrendJudge, hhJudge, donchJudge, zRevJudge, pctRevJudge, rsiJudge, macdJudge, relZJudge, relPctJudge, revDiffJudge, levelDiffJudge, earnDriftJudge, ratingsDeltaJudge, siDeltaJudge, volDiffJudge, statGate, trendGate, volGate];
export const isGateSpec = (spec: JudgeSpec, extra?: Record<string, JudgeDef>): boolean => getJudge(spec.id, extra)?.kind === "gate";
const JUDGE_BY_ID = new Map(JUDGES.map((j) => [j.id, j]));

export function getJudge(id: string, extra?: Record<string, JudgeDef>): JudgeDef | undefined {
  return JUDGE_BY_ID.get(id) ?? extra?.[id];
}

/**
 * Composite verdict for one aligned log-ratio series. Each judge's vote is
 * weighted by spec.weight × its own confidence, so a gated judge (e.g. the
 * Dickey–Fuller-gated z-score on a non-stationary spread) fades out of the
 * composite instead of voting at full strength; composite conf is the
 * weight-averaged member confidence, which is what the page's conf floor sees.
 */
export function scoreSeries(
  x: Float64Array,
  specs: JudgeSpec[],
  extra?: Record<string, JudgeDef>,
  /** Per-spec series for judges with their own `series` (null = that series is
   *  missing / too short for this pair → the judge abstains with conf 0);
   *  undefined entries fall back to `x`. */
  xBySpec?: Array<Float64Array | null | undefined>,
  /** Combination rule (plan C3); absent = confidence-weighted mean. rankMean is applied
   *  as a post-pass over the assembled parts (rankMeanFromParts) — here it scores as mean. */
  combine?: CombineCfg,
  /** Readings already computed for this bar (walk-forward fast path); undefined = score now. */
  pre?: Array<JudgeResult | undefined>,
): { s: number; conf: number; parts: number[]; why: string } {
  const defs = specs.map((sp) => getJudge(sp.id, extra));
  // Gates (confidence modifiers, plan C2) first: each yields g ∈ [0,1] from its
  // own series and scales the confidence of the voters it targets (every member,
  // or one family). Gates never vote and leave a 0 in `parts`.
  const gates: Array<{ g: number; to: GateTarget }> = []; const gateWhy: string[] = [];
  specs.forEach((spec, k) => {
    const def = defs[k];
    if (!def || def.kind !== "gate") return;
    const to = spec.gateTo ?? def.defaultGateTo ?? "all";
    const tag = spec.series && !spec.pipe ? ` @ ${judgeSeriesKey(spec.series)}` : "";
    const own = xBySpec?.[k];
    if (own === null) { gates.push({ g: 0, to }); gateWhy.push(`${def.label} gate${tag} → ${to} ×0: no / too-short series`); return; }
    const r = pre?.[k] ?? def.score(own ?? x, { ...def.defaults, ...(spec.params ?? {}) });
    const g = Number.isFinite(r.conf) ? clamp(r.conf, 0, 1) : 0;
    gates.push({ g, to });
    gateWhy.push(`${def.label} gate${tag} → ${to} ×${r2(g)}: ${r.why}`);
  });
  const gateFor = (fam: JudgeFamily) => gates.reduce((acc, gt) => (gt.to === "all" || gt.to === fam ? acc * gt.g : acc), 1);
  let num = 0, wsum = 0, csum = 0, wall = 0;
  const parts: number[] = []; const whys: string[] = [];
  const votes: Array<{ w: number; cv: number; sv: number; veto: boolean }> = [];
  specs.forEach((spec, k) => {
    const def = defs[k];
    if (def?.kind === "gate") { parts.push(0); return; }
    const w = spec.weight > 0 ? spec.weight : 0;
    wall += w;
    if (!def || w === 0) { parts.push(0); return; }
    const own = xBySpec?.[k];
    const tag = spec.series && !spec.pipe ? ` @ ${judgeSeriesKey(spec.series)}` : "";
    if (own === null) { parts.push(0); whys.push(`${def.label}${tag} [conf 0%]: no / too-short series for this pair`); return; }
    const r = pre?.[k] ?? def.score(own ?? x, { ...def.defaults, ...(spec.params ?? {}) });
    const sv = spec.sign * (Number.isFinite(r.s) ? clamp(r.s, -1, 1) : 0);
    parts.push(sv);
    const cv = (Number.isFinite(r.conf) ? clamp(r.conf, 0, 1) : 0) * gateFor(def.family);
    csum += w * cv;
    num += w * cv * sv; wsum += w * cv;
    votes.push({ w, cv, sv, veto: !!spec.veto });
    whys.push(`${def.label}${tag}${spec.sign < 0 ? " (flipped)" : ""}${spec.veto ? " [veto]" : ""}${cv < 1 ? ` [conf ${Math.round(cv * 100)}%]` : ""}: ${r.why}`);
  });
  const conf = wall > 0 ? csum / wall : 0;
  let s = wsum > 0 ? num / wsum : 0;
  const rule = combine?.rule ?? "mean", vt = combine?.voteTau ?? DEFAULT_COMBINE.voteTau;
  const live = votes.filter((v) => v.w * v.cv > 0 && Math.abs(v.sv) >= vt);
  const ruleWhy: string[] = [];
  if (rule === "vote") {
    let vn = 0, vd = 0; for (const v of votes) { if (v.w * v.cv <= 0) continue; vd += v.w * v.cv; if (Math.abs(v.sv) >= vt) vn += v.w * v.cv * sgn(v.sv); }
    s = vd > 0 ? vn / vd : 0;
    ruleWhy.push(`vote: ${live.filter((v) => v.sv > 0).length} for A · ${live.filter((v) => v.sv < 0).length} for B · ${votes.length - live.length} abstain → ${r2(s)}`);
  } else if (rule === "geo") {
    const nz = votes.filter((v) => v.w * v.cv > 0 && v.sv !== 0);
    if (!nz.length) s = 0;
    else if (nz.every((v) => sgn(v.sv) === sgn(nz[0].sv))) { let lw = 0, ww = 0; for (const v of nz) { lw += v.w * v.cv * Math.log(Math.abs(v.sv)); ww += v.w * v.cv; } s = sgn(nz[0].sv) * Math.exp(lw / ww); ruleWhy.push(`unanimous → geometric mean ${r2(s)}`); }
    else { s = 0; ruleWhy.push("not unanimous → 0"); }
  }
  // Veto: a veto voter that opposes the verdict's sign by ≥ voteTau zeroes it.
  if (s !== 0) { const v = votes.find((v) => v.veto && v.w * v.cv > 0 && Math.abs(v.sv) >= vt && sgn(v.sv) !== sgn(s)); if (v) { s = 0; ruleWhy.push(`vetoed (opposing vote ${r2(v.sv)})`); } }
  // Minimum agreement: weighted share of non-abstaining voters on the verdict's side.
  const minAgree = combine?.minAgree ?? 0;
  if (minAgree > 0 && s !== 0 && live.length) {
    let agree = 0, tot = 0; for (const v of live) { tot += v.w * v.cv; if (sgn(v.sv) === sgn(s)) agree += v.w * v.cv; }
    const share = tot > 0 ? agree / tot : 0;
    if (share < minAgree) { ruleWhy.push(`agreement ${Math.round(share * 100)}% < ${Math.round(minAgree * 100)}% → 0`); s = 0; }
  }
  return { s, conf, parts, why: [...whys, ...gateWhy, ...ruleWhy].join("\n") };
}

// ── Antisymmetry self-check (composite plan C6) ──────────────────────────────
export interface SelfCheckResult {
  trials: number; bars: number;
  /** max |s(x) + s(−x)| over the trials (0 = exactly antisymmetric). */
  maxS: number;
  /** max |conf(x) − conf(−x)|. */
  maxConf: number;
  byMember: Array<{ id: string; maxS: number }>;
}
/** Score a composite on random walks and their mirror images: a composite that
 *  respects "order does not matter" returns exactly s(−x) = −s(x). Judges with
 *  their own series get an independent random series (mirrored too). Pure and
 *  deterministic (own PRNG), so it runs inline in the page. */
export function selfCheckAntisymmetry(specs: JudgeSpec[], combine?: CombineCfg, extra?: Record<string, JudgeDef>, trials = 16, bars = 520): SelfCheckResult {
  let seed = 0x9e3779b9 >>> 0;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => { const u = Math.max(rnd(), 1e-12), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const walk = (drift: number, vol: number, mr: number) => { const x = new Float64Array(bars); for (let i = 1; i < bars; i++) x[i] = x[i - 1] * (1 - mr) + drift + vol * gauss(); return x; };
  const neg = (a: Float64Array) => a.map((v) => -v);
  const keys = specs.map((sp) => (sp.series ? judgeSeriesKey(sp.series) : ""));
  const distinct = [...new Set(keys.filter(Boolean))];
  let maxS = 0, maxConf = 0;
  const byMember = specs.map((sp) => ({ id: sp.id, maxS: 0 }));
  for (let t = 0; t < trials; t++) {
    const x = walk((rnd() - 0.5) * 0.004, 0.005 + rnd() * 0.02, t % 3 === 0 ? rnd() * 0.1 : 0);
    const extras = new Map(distinct.map((k) => [k, walk((rnd() - 0.5) * 0.004, 0.005 + rnd() * 0.02, t % 2 ? rnd() * 0.05 : 0)]));
    const xb = distinct.length ? specs.map((_, k) => (keys[k] ? extras.get(keys[k]) : undefined)) : undefined;
    const xbN = xb ? xb.map((a) => (a ? neg(a) : undefined)) : undefined;
    const a = scoreSeries(x, specs, extra, xb, combine), b = scoreSeries(neg(x), specs, extra, xbN, combine);
    maxS = Math.max(maxS, Math.abs(a.s + b.s)); maxConf = Math.max(maxConf, Math.abs(a.conf - b.conf));
    specs.forEach((_, k) => { byMember[k].maxS = Math.max(byMember[k].maxS, Math.abs((a.parts[k] ?? 0) + (b.parts[k] ?? 0))); });
  }
  return { trials, bars, maxS, maxConf, byMember };
}

// ── Fitted weights (composite plan C4, second half) ───────────────────────────
//
// Walk-forward ridge of forward returns on the members' as-of scores. Each
// rebalance date contributes one row per name: x = the member scores
// (cross-sectionally standardised that date), y = the forward log return
// (cross-sectionally demeaned — within its group in within mode). The OOS IC
// is the Spearman of the ridge prediction (fitted on EARLIER dates only) with
// the realised return, date by date; the proposal is the fit on every date.
// It is a suggestion the user applies, never something the page applies.
export interface FitRow { d: number; x: number[]; y: number }
export interface FitWeightsResult {
  /** Raw ridge coefficients per voter. */
  raw: number[];
  /** |raw| ÷ max |raw| (0..1) — the proposed weight magnitudes. */
  weights: number[];
  /** sign(raw): −1 means "flip this member". */
  signs: Array<1 | -1>;
  oosIc: number | null; oosT: number | null; oosPeriods: number;
  inIc: number | null;
  rows: number; dates: number; lambda: number;
}

/** Per-date member scores → fit rows. `voters` = spec indices that vote (gates excluded). */
export function buildFitRows(
  panel: Panel, val: ValidateResult, nSpecs: number, voters: number[],
  aggregation: Aggregation, tau: number, confMin: number, returnSeries: Float64Array[], horizon: number, groups?: PairGroup[],
): FitRow[] {
  const n = panel.legs.length, T = panel.dates.length;
  const rows: FitRow[] = [];
  if (!val.parts) return rows;
  const grpOf = new Array<number>(n).fill(0);
  if (groups) groups.forEach((g, gi) => g.idx.forEach((i) => { grpOf[i] = gi + 1; }));
  val.endIdxs.forEach((endIdx, d) => {
    const t = endIdx - 1;
    if (t + horizon >= T) return;
    const fwd = new Array<number>(n).fill(NaN);
    for (let i = 0; i < n; i++) { const a = returnSeries[i][t], b = returnSeries[i][t + horizon]; if (Number.isFinite(a) && Number.isFinite(b)) fwd[i] = b - a; }
    const scores = voters.map((k) => {
      const m = memberMatrix(n, val.parts![d], nSpecs, k, val.conf[d]);
      return groups ? aggregateGrouped(m, groups, panel.legs, aggregation, tau, confMin).scores : aggregate(m, aggregation, tau, confMin);
    });
    const active: number[] = []; for (let i = 0; i < n; i++) if (Number.isFinite(fwd[i]) && (!groups || grpOf[i] > 0)) active.push(i);
    if (active.length < 5) return;
    // Standardise each member cross-sectionally; demean y (per group in within mode).
    const z = scores.map((sc) => { const v = active.map((i) => sc[i]); const mu = mean(v), sd = std(v); return active.map((i) => (sd > 0 ? (sc[i] - mu) / sd : 0)); });
    const yv = active.map((i) => fwd[i]);
    const yd = new Array<number>(active.length).fill(0);
    const by = new Map<number, number[]>(); active.forEach((i, a) => { const g = groups ? grpOf[i] : 0; (by.get(g) ?? by.set(g, []).get(g)!).push(a); });
    for (const members of by.values()) { const mu = mean(members.map((a) => yv[a])); for (const a of members) yd[a] = yv[a] - mu; }
    active.forEach((_, a) => rows.push({ d, x: z.map((col) => col[a]), y: yd[a] }));
  });
  return rows;
}

/** Ridge via the normal equations (K is tiny). */
export function ridgeSolve(rows: FitRow[], K: number, lambda: number): number[] {
  const A = Array.from({ length: K }, () => new Array<number>(K).fill(0)), b = new Array<number>(K).fill(0);
  for (const r of rows) for (let i = 0; i < K; i++) { b[i] += r.x[i] * r.y; for (let j = 0; j < K; j++) A[i][j] += r.x[i] * r.x[j]; }
  const scale = Math.max(1, rows.length);
  for (let i = 0; i < K; i++) A[i][i] += lambda * scale;
  // Gaussian elimination with partial pivoting.
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < K; c++) {
    let p = c; for (let r = c + 1; r < K; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < K; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let j = c; j <= K; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[K] / row[i]));
}

/** Walk-forward ridge: OOS IC per date from fits on earlier dates, proposal from the full fit. */
export function fitMemberWeights(rows: FitRow[], K: number, lambda = 0.1, minTrainDates = 6): FitWeightsResult | null {
  const dates = [...new Set(rows.map((r) => r.d))].sort((a, b) => a - b);
  if (rows.length < 10 || dates.length < minTrainDates + 2) return null;
  const ics: number[] = [];
  for (let di = minTrainDates; di < dates.length; di++) {
    const d = dates[di];
    const w = ridgeSolve(rows.filter((r) => r.d < d), K, lambda);
    const test = rows.filter((r) => r.d === d);
    const pred = test.map((r) => r.x.reduce((acc, v, k) => acc + v * w[k], 0));
    const ic = spearman(pred, test.map((r) => r.y));
    if (ic !== null) ics.push(ic);
  }
  const raw = ridgeSolve(rows, K, lambda);
  const inPred = rows.map((r) => r.x.reduce((acc, v, k) => acc + v * raw[k], 0));
  const inIc = spearman(inPred, rows.map((r) => r.y));
  const mIc = ics.length ? mean(ics) : null;
  const sdIc = ics.length > 2 ? std(ics) : NaN;
  const maxAbs = Math.max(...raw.map((v) => Math.abs(v)), 1e-12);
  return {
    raw, weights: raw.map((v) => Math.abs(v) / maxAbs), signs: raw.map((v) => (v < 0 ? -1 : 1)),
    oosIc: mIc, oosT: mIc !== null && sdIc > 0 ? mIc / (sdIc / Math.sqrt(ics.length)) : null, oosPeriods: ics.length,
    inIc, rows: rows.length, dates: dates.length, lambda,
  };
}

/** Rank-average combination (plan C3), a post-pass over a run's assembled parts
 *  (row-major (pair, judge), canonical i<j order): each voter's vote becomes
 *  sign × percentile of |vote| among that voter's non-zero |votes| across every
 *  pair, then the weighted mean — scale-free, and antisymmetric because flipping
 *  every pair's orientation flips every sign. Gates / zero-weight / abstaining
 *  (0) votes are skipped. Returns the composite s per pair. */
export function rankMeanFromParts(parts: ArrayLike<number>, P: number, specs: JudgeSpec[], extra?: Record<string, JudgeDef>): Float32Array {
  const K = specs.length;
  const voters = specs.map((sp, k) => ({ k, w: sp.weight > 0 ? sp.weight : 0, gate: isGateSpec(sp, extra) })).filter((v) => !v.gate && v.w > 0);
  const sorted = voters.map((v) => { const a: number[] = []; for (let p = 0; p < P; p++) { const s = parts[p * K + v.k]; if (s !== 0 && Number.isFinite(s)) a.push(Math.abs(s)); } a.sort((x, y) => x - y); return a; });
  const pct = (arr: number[], v: number) => { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= v) lo = mid + 1; else hi = mid; } return arr.length ? lo / arr.length : 0; };
  const out = new Float32Array(P);
  for (let p = 0; p < P; p++) {
    let num = 0, wsum = 0;
    voters.forEach((v, i) => { const s = parts[p * K + v.k]; if (s === 0 || !Number.isFinite(s)) return; num += v.w * sgn(s) * pct(sorted[i], Math.abs(s)); wsum += v.w; });
    out[p] = wsum > 0 ? num / wsum : 0;
  }
  return out;
}

/** Overwrite a matrix's verdicts from per-pair values in canonical order (antisymmetric fill). */
export function setMatrixFromPairs(m: VerdictMatrix, s: ArrayLike<number>): void {
  let p = 0; for (let i = 0; i < m.n; i++) for (let j = i + 1; j < m.n; j++, p++) { m.s[i * m.n + j] = s[p]; m.s[j * m.n + i] = -s[p]; }
}

// ─── Panel / alignment ──────────────────────────────────────────────────────

/** Build the shared-axis panel from per-leg {time,value} series: LOG values
 *  (ratio basis — pairs are then x = ln A − ln B = ln(A/B)), or with
 *  `log = false` the raw values (spread basis for additive metrics such as
 *  yields and growth rates, any sign — pairs are then x = A − B). Every judge
 *  only ever differences / z-scores x, so both are exactly antisymmetric. */
export function buildPanel(legs: string[], closes: Map<string, { time: string; value: number }[]>, log = true): Panel {
  const ok = (v: number) => (log ? v > 0 : Number.isFinite(v));
  const dateSet = new Set<string>();
  for (const leg of legs) for (const p of closes.get(leg) ?? []) if (ok(p.value)) dateSet.add(p.time);
  const dates = [...dateSet].sort();
  const idx = new Map(dates.map((d, i) => [d, i]));
  const series = legs.map((leg) => {
    const arr = new Float64Array(dates.length).fill(NaN);
    for (const p of closes.get(leg) ?? []) if (ok(p.value)) { const i = idx.get(p.time); if (i !== undefined) arr[i] = log ? Math.log(p.value) : p.value; }
    return arr;
  });
  return { dates, legs, series };
}

/** Distinct judge series across a composite (first-appearance order). */
export function distinctJudgeSeries(specs: JudgeSpec[]): JudgeSeries[] {
  const seen = new Map<string, JudgeSeries>();
  for (const sp of specs) if (sp.series) { const k = judgeSeriesKey(sp.series); if (!seen.has(k)) seen.set(k, sp.series); }
  return [...seen.values()];
}

/** Extra per-judge panels for `legs`: each built from its own closes map (log for
 *  ratio, raw for spread) and aligned to the run panel's `dates`. */
export function extraPanelsFor(
  legs: string[], dates: string[],
  closesByKey: Map<string, { series: JudgeSeries; closes: Map<string, { time: string; value: number }[]> }>,
): Record<string, Float64Array[]> {
  const out: Record<string, Float64Array[]> = {};
  const intraday = isIntradayAxis(dates);
  for (const [key, { series, closes }] of closesByKey) {
    const pnl = buildPanel(legs, closes, series.mode !== "spread");
    out[key] = intraday && !isIntradayAxis(pnl.dates) ? alignDailyToIntraday(dates, pnl) : alignPanelTo(dates, pnl);
  }
  return out;
}

export type BasisMode = "ratio" | "spread";
/** Hash/label key of a basis + mode ("close" ratio stays "close" so existing hashes are unchanged). */
export function basisKey(basis: string, mode: BasisMode): string {
  return mode === "spread" ? `${basis} [spread]` : basis;
}

/** Monday-start week ordinal of a YYYY-MM-DD date string. */
export function weekKey(date: string): number {
  const y = +date.slice(0, 4), m = +date.slice(5, 7), d = +date.slice(8, 10);
  const days = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  return Math.floor((days + 3) / 7);
}
/** Calendar-month ordinal of a YYYY-MM-DD date string. */
export function monthKey(date: string): number {
  return (+date.slice(0, 4)) * 12 + (+date.slice(5, 7) - 1);
}
/** Period keys for a resampled frequency over dates[0, end) — null for bar-native frequencies. */
export function periodKeys(dates: string[], freq: Frequency, end = dates.length): Int32Array | null {
  if (freq === "weekly") return Int32Array.from(dates.slice(0, end), weekKey);
  if (freq === "monthly") return Int32Array.from(dates.slice(0, end), monthKey);
  return null;
}
const utcDate = (date: string): Date => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)));
/** Is the period (week / month) holding `lastDate` complete as of `today` (both YYYY-MM-DD)?
 *  Weekly: the bar is a Friday, or that week's Friday is already behind `today`
 *  (Friday holiday). Monthly: the last calendar day, or the month has ended. */
export function isPeriodComplete(lastDate: string, freq: Frequency, today: string): boolean {
  const d = lastDate.slice(0, 10);
  if (freq === "weekly") {
    const dow = utcDate(d).getUTCDay(); // 0 Sun … 6 Sat
    if (dow === 5 || dow === 6 || dow === 0) return true;
    const friday = new Date(utcDate(d).getTime() + (5 - dow) * 86400000).toISOString().slice(0, 10);
    return today.slice(0, 10) > friday;
  }
  if (freq === "monthly") {
    const y = +d.slice(0, 4), m = +d.slice(5, 7);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return +d.slice(8, 10) === lastDay || monthKey(today.slice(0, 10)) > monthKey(d);
  }
  return true;
}
/** The period key to DROP so only completed weeks / months are scored, or null when
 *  the tail period is complete. Inside a longer axis (as-of scoring, `end` <
 *  dates.length) the next bar tells: a new key means the period closed. At the live
 *  tail the calendar rule decides against `today` (default: now, UTC). */
export function partialTailKey(dates: string[], freq: Frequency, end = dates.length, today?: string): number | null {
  if (freq !== "weekly" && freq !== "monthly") return null;
  if (end <= 0) return null;
  const key = freq === "weekly" ? weekKey : monthKey;
  const last = dates[end - 1];
  if (end < dates.length) return key(dates[end]) !== key(last) ? null : key(last);
  return isPeriodComplete(last, freq, today ?? new Date().toISOString().slice(0, 10)) ? null : key(last);
}

/** Aligned log-ratio for one pair at the requested frequency: every aligned
 *  bar (daily, and hourly — hourly panels are already 60m bars), or the last
 *  obs per week when `wk` is given. */
export function alignedLogRatio(a: Float64Array, b: Float64Array, wk: Int32Array | null, dropKey: number | null = null): Float64Array {
  const n = a.length;
  const out = new Float64Array(n);
  let len = 0;
  let lastWk = -1;
  for (let t = 0; t < n; t++) {
    const av = a[t], bv = b[t];
    if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
    const v = av - bv;
    if (wk) {
      const k = wk[t];
      if (dropKey !== null && k === dropKey) continue; // forming period: not a closed bar
      if (k === lastWk) { out[len - 1] = v; continue; }
      lastWk = k;
    }
    out[len++] = v;
  }
  return out.subarray(0, len);
}

export function pairCount(n: number): number { return n >= 2 ? (n * (n - 1)) / 2 : 0; }

/** Canonical i<j enumeration: pair index p → [i, j]. */
export function pairAt(n: number, p: number): [number, number] {
  // Row i holds (n-1-i) pairs; walk rows.
  let i = 0; let remaining = p;
  while (remaining >= n - 1 - i) { remaining -= n - 1 - i; i++; }
  return [i, i + 1 + remaining];
}

/** Score pairs [start, end) — the worker body and the inline fallback. */
export function scorePairChunk(payload: ChunkPayload, extra?: Record<string, JudgeDef>): ChunkResult {
  const { dates, start, end, n, freq, lite } = payload;
  // Judge lengths + the min-bars floor are trading days: count them in this run's bars.
  const specs = specsForFreq(payload.specs, freq, extra);
  const minBars = minBarsForFreq(payload.minBars, freq);
  const endIdx = payload.endIdx !== undefined ? Math.max(0, Math.min(payload.endIdx, dates.length)) : dates.length;
  const cut = (arrs: Float64Array[]) => (endIdx === dates.length ? arrs : arrs.map((a) => a.subarray(0, endIdx)));
  const series = cut(payload.series);
  // Judges with their own series read extra panels ALIGNED to `dates` (same
  // length, NaN where the metric has no point), keyed by judgeSeriesKey.
  const extraKeys = [...new Set(specs.map((sp) => (sp.series ? judgeSeriesKey(sp.series) : "")).filter(Boolean))];
  const extras = new Map<string, Float64Array[]>();
  for (const k of extraKeys) { const pnl = payload.panels?.[k]; if (pnl) extras.set(k, cut(pnl)); }
  const specKey = specs.map((sp) => (sp.series ? judgeSeriesKey(sp.series) : ""));
  const cnt = Math.max(0, end - start);
  const s = new Float32Array(cnt), conf = new Float32Array(cnt), bars = new Int32Array(cnt);
  const wantParts = !lite || !!payload.keepParts;
  const parts = new Float32Array(wantParts ? cnt * specs.length : 0);
  const whys: string[] = lite ? [] : new Array(cnt).fill("");
  const wk = periodKeys(dates, freq, endIdx);
  const dropKey = wk && !payload.partial ? partialTailKey(dates, freq, endIdx, payload.today) : null;
  const crossAt = payload.crossAt;
  let [i, j] = crossAt === undefined ? pairAt(n, start) : [0, crossAt];
  for (let p = 0; p < cnt; p++) {
    const x = alignedLogRatio(series[i], series[j], wk, dropKey);
    bars[p] = x.length;
    if (x.length >= minBars) {
      let xBySpec: Array<Float64Array | null | undefined> | undefined;
      if (extraKeys.length) {
        const xByKey = new Map<string, Float64Array | null>();
        for (const k of extraKeys) { const pnl = extras.get(k); const xk = pnl ? alignedLogRatio(pnl[i], pnl[j], wk, dropKey) : null; xByKey.set(k, xk && xk.length >= minBars ? xk : null); }
        xBySpec = specKey.map((k) => (k ? xByKey.get(k) ?? null : undefined));
      }
      const r = scoreSeries(x, specs, extra, xBySpec, payload.combine);
      s[p] = r.s; conf[p] = r.conf;
      if (wantParts) for (let k = 0; k < specs.length; k++) parts[p * specs.length + k] = r.parts[k];
      if (!lite) whys[p] = r.why;
    } else if (!lite) {
      whys[p] = `only ${x.length} aligned bars (min ${minBars})`;
    }
    j++;
    if (j >= n) { i++; j = crossAt === undefined ? i + 1 : crossAt; }
  }
  return { start, s, conf, parts, whys, bars };
}

/** One member's own verdict matrix from a run's per-judge parts (row-major
 *  (pair, judge), canonical i<j order, each part already signed for i<j):
 *  antisymmetric by construction. Confidence = the composite's pair conf (the
 *  member abstained, part 0, where its own series was missing), so the same
 *  aggregation yields that judge's own 1..N ranking with no extra scoring. */
export function memberMatrix(n: number, parts: ArrayLike<number>, nSpecs: number, k: number, conf: ArrayLike<number>): VerdictMatrix {
  const s = new Float32Array(n * n), c = new Float32Array(n * n);
  let p = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, p++) {
    const v = parts[p * nSpecs + k] ?? 0;
    s[i * n + j] = v; s[j * n + i] = -v;
    c[i * n + j] = conf[i * n + j]; c[j * n + i] = conf[i * n + j];
  }
  return { n, s, conf: c };
}

/** Assemble chunk results into the antisymmetric matrix. */
export function assembleMatrix(n: number, chunks: ChunkResult[]): VerdictMatrix {
  const s = new Float32Array(n * n), conf = new Float32Array(n * n);
  for (const ch of chunks) {
    let [i, j] = pairAt(n, ch.start);
    for (let p = 0; p < ch.s.length; p++) {
      s[i * n + j] = ch.s[p]; s[j * n + i] = -ch.s[p];
      conf[i * n + j] = ch.conf[p]; conf[j * n + i] = ch.conf[p];
      j++;
      if (j >= n) { i++; j = i + 1; }
    }
  }
  return { n, s, conf };
}

/** Apply analyst overrides (a ▸ b) — returns a new matrix. */
export function applyOverrides(m: VerdictMatrix, legs: string[], overrides: Override[]): VerdictMatrix {
  if (!overrides.length) return m;
  const idx = new Map(legs.map((t, i) => [t, i]));
  const s = m.s.slice(), conf = m.conf.slice();
  for (const o of overrides) {
    const i = idx.get(o.a), j = idx.get(o.b);
    if (i === undefined || j === undefined || i === j) continue;
    const mag = Math.max(Math.abs(s[i * m.n + j]), 0.6);
    s[i * m.n + j] = o.dir * mag; s[j * m.n + i] = -o.dir * mag;
    conf[i * m.n + j] = 1; conf[j * m.n + i] = 1;
  }
  return { n: m.n, s, conf };
}

// ─── Aggregation ────────────────────────────────────────────────────────────

export function isDecided(m: VerdictMatrix, i: number, j: number, tau: number, confMin: number): boolean {
  const k = i * m.n + j;
  return m.conf[k] >= confMin && Math.abs(m.s[k]) >= tau;
}

export function aggregate(m: VerdictMatrix, method: Aggregation, tau: number, confMin: number): number[] {
  const { n, s, conf } = m;
  const score = new Array<number>(n).fill(0);
  if (method === "mean") {
    for (let i = 0; i < n; i++) {
      let num = 0, den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (conf[k] >= confMin) { num += conf[k] * s[k]; den += conf[k]; } }
      score[i] = den > 0 ? num / den : 0;
    }
    return score;
  }
  if (method === "copeland") {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; if (isDecided(m, i, j, tau, confMin)) acc += sgn(s[i * n + j]); }
      score[i] = n > 1 ? acc / (n - 1) : 0;
    }
    return score;
  }
  // Bradley–Terry via MM iterations on soft win probabilities p_ij = (1+s)/2, weighted by conf.
  const pi = new Float64Array(n).fill(1);
  const w = new Float64Array(n * n), pw = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const k = i * n + j;
    if (conf[k] < confMin) continue;
    w[k] = conf[k];
    pw[i] += conf[k] * (1 + s[k]) / 2;
  }
  for (let it = 0; it < 200; it++) {
    let maxDelta = 0;
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let den = 0;
      for (let j = 0; j < n; j++) { if (i === j) continue; const k = i * n + j; if (w[k] > 0) den += w[k] / (pi[i] + pi[j]); }
      next[i] = den > 0 ? Math.max(pw[i] / den, 1e-6) : pi[i];
    }
    // Normalise to geometric mean 1.
    let lg = 0; for (let i = 0; i < n; i++) lg += Math.log(next[i]);
    const g = Math.exp(lg / n);
    for (let i = 0; i < n; i++) { next[i] /= g; maxDelta = Math.max(maxDelta, Math.abs(next[i] - pi[i])); pi[i] = next[i]; }
    if (maxDelta < 1e-7) break;
  }
  for (let i = 0; i < n; i++) score[i] = Math.log(pi[i]);
  return score;
}

/** Rank order (indices) by score desc; ties broken by label for determinism. */
export function orderByScore(score: number[], labels: string[]): number[] {
  return score.map((_, i) => i).sort((a, b) => (score[b] - score[a]) || labels[a].localeCompare(labels[b]));
}

export function nameStats(m: VerdictMatrix, order: number[], tau: number, confMin: number, score: number[]): NameStats[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out: NameStats[] = [];
  for (let i = 0; i < n; i++) {
    let wins = 0, losses = 0, neutral = 0, agree = 0, decided = 0, margin = 0;
    let best: number | null = null, worst: number | null = null, bestS = -Infinity, worstS = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const v = s[i * n + j];
      if (!isDecided(m, i, j, tau, confMin)) { neutral++; continue; }
      decided++; margin += v;
      if (v > 0) wins++; else losses++;
      if (sgn(v) === (rank[i] < rank[j] ? 1 : -1)) agree++;
      if (v > bestS) { bestS = v; best = j; }
      if (v < worstS) { worstS = v; worst = j; }
    }
    out.push({ idx: i, score: score[i], wins, losses, neutral, avgMargin: decided ? margin / decided : 0, agreement: decided ? agree / decided : 1, decided, bestPair: best, worstPair: worst });
  }
  return out;
}

/** Cyclic-triangle census over all decided triples. */
export function triangleCensus(m: VerdictMatrix, tau: number, confMin: number, topN = 300): TriangleCensus {
  const { n, s } = m;
  let triples = 0, decided = 0, cyclic = 0;
  const top: Triangle[] = [];
  let minKept = -Infinity;
  const dec = (i: number, j: number) => isDecided(m, i, j, tau, confMin);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const dij = dec(i, j);
    for (let k = j + 1; k < n; k++) {
      triples++;
      if (!dij || !dec(j, k) || !dec(i, k)) continue;
      decided++;
      const sij = s[i * n + j], sjk = s[j * n + k], ski = s[k * n + i];
      const a = sgn(sij), b = sgn(sjk), c = sgn(ski);
      if (a === b && b === c) {
        cyclic++;
        // Orient as a▸b▸c▸a.
        const tri: Triangle = a > 0
          ? { a: i, b: j, c: k, sab: sij, sbc: sjk, sca: ski, strength: Math.min(Math.abs(sij), Math.abs(sjk), Math.abs(ski)) }
          : { a: i, b: k, c: j, sab: -ski, sbc: -sjk, sca: -sij, strength: Math.min(Math.abs(sij), Math.abs(sjk), Math.abs(ski)) };
        if (top.length < topN) { top.push(tri); if (top.length === topN) { top.sort((p, q) => q.strength - p.strength); minKept = top[top.length - 1].strength; } }
        else if (tri.strength > minKept) { top[top.length - 1] = tri; top.sort((p, q) => q.strength - p.strength); minKept = top[top.length - 1].strength; }
      }
    }
  }
  if (top.length < topN) top.sort((p, q) => q.strength - p.strength);
  return { triples, decided, cyclic, consistency: decided ? 1 - cyclic / decided : 1, top };
}

/** The `cap` largest by s, in the order a stable sort would give, without
 *  holding every pair: a large run has millions. */
class TopConflicts {
  private heap: Array<Conflict & { seq: number }> = [];
  private seq = 0;
  constructor(private cap: number) {}
  /** True when a sits below b: lower s, or the same s and later. */
  private below(a: { s: number; seq: number }, b: { s: number; seq: number }) { return a.s < b.s || (a.s === b.s && a.seq > b.seq); }
  push(c: Conflict) {
    const e = { ...c, seq: this.seq++ };
    const h = this.heap;
    if (h.length < this.cap) {
      h.push(e);
      for (let k = h.length - 1; k > 0;) {
        const up = (k - 1) >> 1;
        if (!this.below(h[k], h[up])) break;
        [h[k], h[up]] = [h[up], h[k]]; k = up;
      }
    } else if (this.cap > 0 && this.below(h[0], e)) {
      h[0] = e;
      for (let k = 0; ;) {
        let low = k; const l = 2 * k + 1, r = l + 1;
        if (l < h.length && this.below(h[l], h[low])) low = l;
        if (r < h.length && this.below(h[r], h[low])) low = r;
        if (low === k) break;
        [h[k], h[low]] = [h[low], h[k]]; k = low;
      }
    }
  }
  result(): Conflict[] {
    return this.heap.sort((a, b) => b.s - a.s || a.seq - b.seq).map(({ i, j, s }) => ({ i, j, s }));
  }
}

/** Decided pairs whose verdict the final order overrules, strongest first. */
export function orderConflicts(m: VerdictMatrix, order: number[], tau: number, confMin: number, cap = 500): Conflict[] {
  const { n, s } = m;
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r; });
  const out = new TopConflicts(cap);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    const chartSaysIAbove = v > 0;
    const orderHasIAbove = rank[i] < rank[j];
    if (chartSaysIAbove !== orderHasIAbove) out.push(chartSaysIAbove ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  return out.result();
}

/** Strongest calls (i ▸ j) for hand-off, strongest first. */
export function strongestCalls(m: VerdictMatrix, tau: number, confMin: number, cap = 200): Conflict[] {
  const { n, s } = m;
  const out = new TopConflicts(cap);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    const v = s[i * n + j];
    out.push(v > 0 ? { i, j, s: v } : { i: j, j: i, s: -v });
  }
  return out.result();
}

// ─── Census and results for a large run ─────────────────────────────────────

/** Past this the page runs the census and the results below on a worker. */
export const LARGE_RUN_LEGS = 300;

function popcount32(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/** Beats-bitsets for a set of edges, row i has bit j when i beats j. `inb` is its transpose. */
function edgeBits(n: number, W: number) {
  return { out: new Uint32Array(n * W), inb: new Uint32Array(n * W) };
}
const setBit = (b: Uint32Array, W: number, r: number, c: number) => { b[r * W + (c >>> 5)] |= 1 << (c & 31); };

/** Cycles a▸b▸c▸a. Each is counted once, from its smallest index. */
function countCycles(n: number, W: number, out: Uint32Array, inb: Uint32Array, onRow?: (i: number) => void): number {
  let cyclic = 0;
  for (let i = 0; i < n; i++) {
    const iw = i >>> 5, keep = i & 31; // only names after i
    for (let w = iw; w < W; w++) {
      let bits = out[i * W + w];
      if (w === iw) bits &= keep === 31 ? 0 : (-1 << (keep + 1));
      while (bits !== 0) {
        const j = w * 32 + (31 - Math.clz32(bits & -bits));
        bits &= bits - 1;
        for (let v = iw; v < W; v++) {
          let x = out[j * W + v] & inb[i * W + v];
          if (v === iw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
          if (x !== 0) cyclic += popcount32(x);
        }
      }
    }
    onRow?.(i);
  }
  return cyclic;
}

/** Same counts as triangleCensus, with bitsets, so a large run takes seconds rather
 *  than hours: Decided pairs become rows of bits and a row AND answers 32 names at
 *  once. `top` holds the strongest cycles, found by growing the set of strongest
 *  edges until it holds at least topN of them; equal strengths may swap places. */
export function triangleCensusBits(m: VerdictMatrix, tau: number, confMin: number, topN = 300, onProgress?: (fraction: number) => void): TriangleCensus {
  const { n, s } = m;
  const W = (n + 31) >>> 5;
  const und = new Uint32Array(n * W);
  const { out, inb } = edgeBits(n, W);
  const strengths = new Float32Array(pairCount(n));
  let E = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!isDecided(m, i, j, tau, confMin)) continue;
    setBit(und, W, i, j); setBit(und, W, j, i);
    const v = s[i * n + j];
    if (v > 0) { setBit(out, W, i, j); setBit(inb, W, j, i); }
    else if (v < 0) { setBit(out, W, j, i); setBit(inb, W, i, j); }
    if (v !== 0) strengths[E++] = Math.abs(v);
  }
  // All three pairs decided: for each decided i<j, the k>j decided with both.
  let decided = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!((und[i * W + (j >>> 5)] >>> (j & 31)) & 1)) continue;
      const jw = j >>> 5, keep = j & 31;
      for (let v = jw; v < W; v++) {
        let x = und[i * W + v] & und[j * W + v];
        if (v === jw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
        if (x !== 0) decided += popcount32(x);
      }
    }
    if ((i & 15) === 0) onProgress?.((i / n) * 0.4);
  }
  const cyclic = countCycles(n, W, out, inb, (i) => { if ((i & 15) === 0) onProgress?.(0.4 + (i / n) * 0.4); });
  const triples = (n * (n - 1) * (n - 2)) / 6;

  // Strongest cycles: any cycle at strength >= t uses only edges >= t, so a graph of
  // the strongest edges holding >= topN cycles holds the true top topN.
  const top: Triangle[] = [];
  if (cyclic > 0 && topN > 0) {
    const sorted = strengths.subarray(0, E).sort(); // ascending
    let take = Math.min(E, Math.max(4096, topN * 8));
    let floor = 0, a: ReturnType<typeof edgeBits>;
    for (;;) {
      floor = take >= E ? 0 : sorted[E - take];
      a = edgeBits(n, W);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        if (!isDecided(m, i, j, tau, confMin)) continue;
        const v = s[i * n + j];
        if (v === 0 || Math.abs(v) < floor) continue;
        if (v > 0) { setBit(a.out, W, i, j); setBit(a.inb, W, j, i); }
        else { setBit(a.out, W, j, i); setBit(a.inb, W, i, j); }
      }
      if (take >= E || countCycles(n, W, a.out, a.inb) >= topN) break;
      take = Math.min(E, take * 2);
    }
    for (let i = 0; i < n; i++) {
      const iw = i >>> 5, keep = i & 31;
      for (let w = iw; w < W; w++) {
        let bits = a.out[i * W + w];
        if (w === iw) bits &= keep === 31 ? 0 : (-1 << (keep + 1));
        while (bits !== 0) {
          const j = w * 32 + (31 - Math.clz32(bits & -bits));
          bits &= bits - 1;
          for (let v = iw; v < W; v++) {
            let x = a.out[j * W + v] & a.inb[i * W + v];
            if (v === iw) x &= keep === 31 ? 0 : (-1 << (keep + 1));
            while (x !== 0) {
              const k = v * 32 + (31 - Math.clz32(x & -x));
              x &= x - 1;
              const sab = s[i * n + j], sbc = s[j * n + k], sca = s[k * n + i];
              top.push({ a: i, b: j, c: k, sab, sbc, sca, strength: Math.min(Math.abs(sab), Math.abs(sbc), Math.abs(sca)) });
            }
          }
        }
      }
      // A dense top set can run long: trim as it grows.
      if (top.length > topN * 64) { top.sort((p, q) => q.strength - p.strength); top.length = topN; }
    }
    top.sort((p, q) => q.strength - p.strength);
    top.length = Math.min(top.length, topN);
  }
  onProgress?.(1);
  return { triples, decided, cyclic, consistency: decided ? 1 - cyclic / decided : 1, top };
}

export interface GroupStat { label: string; size: number; pairs: number; consistency: number; cyclic: number; decided: number }

/** Everything the page reads off a result except the census (it comes after). */
export interface DerivedCore {
  scores: number[];
  order: number[];
  stats: NameStats[];
  conflicts: Conflict[];
  calls: Conflict[];
  rank: number[];
  groupRank: number[];
  groupOfIdx: string[];
  groupInfo: GroupStat[] | null;
  neutralPairs: number;
  decidedPairs: number;
  pct: number[] | null;
  pooledOrder: number[];
  pooledRank: number[];
}

/** `census` runs per group, so a small result and a worker each pass their own. */
export function deriveResult(
  matrix: VerdictMatrix, groups: PairGroup[] | undefined, legs: string[], aggregation: Aggregation, tau: number, confMin: number,
  census: (m: VerdictMatrix) => TriangleCensus,
): DerivedCore {
  const n = matrix.n;
  // Within-group run: aggregate per group (Copeland's n−1 and the Bradley–Terry
  // fit are per tournament); the display order is groups in label order with
  // names ranked inside each. Cross-group cells carry conf 0 so the census,
  // conflicts and calls below only ever see intra-group pairs.
  const grouped = groups ? aggregateGrouped(matrix, groups, legs, aggregation, tau, confMin) : null;
  const scores = grouped ? grouped.scores : aggregate(matrix, aggregation, tau, confMin);
  const order = grouped ? grouped.order : orderByScore(scores, legs);
  const stats = nameStats(matrix, order, tau, confMin, scores);
  const conflicts = orderConflicts(matrix, order, tau, confMin, 500);
  const calls = strongestCalls(matrix, tau, confMin, 400);
  const rank = new Array<number>(n); order.forEach((idx, r) => { rank[idx] = r + 1; });
  /** Rank shown in the table: within the name's group in within mode, else the global rank. */
  const groupRank = grouped ? grouped.groupRank : rank;
  const groupOfIdx = new Array<string>(n).fill("");
  const groupInfo = groups?.map((g) => {
    g.idx.forEach((i) => { groupOfIdx[i] = g.label; });
    const c = census(subMatrix(matrix, g.idx));
    return { label: g.label, size: g.idx.length, pairs: pairCount(g.idx.length), consistency: c.consistency, cyclic: c.cyclic, decided: c.decided };
  }) ?? null;
  let neutralPairs = 0, decidedPairs = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (groupOfIdx[i] !== groupOfIdx[j]) continue; // not a scored pair
    if (matrix.conf[i * n + j] >= confMin && Math.abs(matrix.s[i * n + j]) >= tau) decidedPairs++; else neutralPairs++;
  }
  return {
    scores, order, stats, conflicts, calls, rank, groupRank, groupOfIdx, groupInfo, neutralPairs, decidedPairs,
    pct: grouped ? grouped.pct : null, pooledOrder: grouped ? grouped.pooledOrder : order, pooledRank: grouped ? grouped.pooledRank : rank,
  };
}

/** Stitch one tile (or a canonical chunk) into a large run's matrix as it lands. */
export function stitchTile(
  n: number, m: VerdictMatrix, bars: Uint16Array, r: ChunkResult,
  rows: number[], crossAt: number, partsOut?: Float32Array | null, nSpecs = 0,
): void {
  // rows: run indices of the job's series. crossAt 0 = a block against itself.
  const ng = rows.length;
  let a: number, b: number;
  if (crossAt > 0) { a = 0; b = crossAt; } else { [a, b] = pairAt(ng, r.start); }
  for (let q = 0; q < r.s.length; q++) {
    const i = rows[a], j = rows[b];
    m.s[i * n + j] = r.s[q]; m.s[j * n + i] = -r.s[q];
    m.conf[i * n + j] = r.conf[q]; m.conf[j * n + i] = r.conf[q];
    const p = pairIndexOf(n, i, j);
    bars[p] = Math.min(r.bars[q], 65535);
    if (partsOut && r.parts.length) for (let k = 0; k < nSpecs; k++) partsOut[p * nSpecs + k] = r.parts[q * nSpecs + k];
    b++;
    if (b >= ng) { a++; b = crossAt > 0 ? crossAt : a + 1; }
  }
}

// ─── Within-group tournaments (pair only names sharing a classification) ────
//
// "Pairing within <level>": the legs are partitioned by a classification value
// and only intra-group pairs are scored. Scoring itself is the unchanged
// scorePairChunk on a per-group sub-panel; the group results are stitched into
// ONE N×N matrix whose cross-group cells are "no pair" (s = 0, conf = 0) so
// every consumer keeps its shape. Aggregation then runs per group: Copeland
// must normalise by n_g − 1 and Bradley–Terry is only identified per connected
// component, so a fit on the stitched matrix would compare apples to oranges.
// See docs/pair-rank-by-classification-plan.md.

export type Pairing = { mode: "all" } | { mode: "within"; level: string; minGroup: number };
export const DEFAULT_PAIRING: Pairing = { mode: "all" };
/** Cross-group cells carry conf = 0; the confidence floor must stay above it so
 *  they can never count as decided ties. */
export const WITHIN_CONF_MIN = 0.01;

export interface PairGroup { label: string; /** Ascending indices into the leg list. */ idx: number[] }
export interface Partition {
  groups: PairGroup[];
  /** Names left out: in a group below minGroup, or with no value at the level. */
  skipped: { small: string[]; unclassified: string[] };
}

/** Stable key of a pairing for hashes ("" in all-pairs mode so existing hashes are unchanged). */
export function pairingKey(p: Pairing | undefined): string {
  return !p || p.mode === "all" ? "" : `within:${p.level}:${p.minGroup}`;
}

/** Partition legs by group label (groups sorted by label, member indices ascending). */
export function partitionLegs(legs: string[], groupOf: (leg: string) => string, minGroup: number): Partition {
  const by = new Map<string, number[]>();
  const unclassified: string[] = [];
  legs.forEach((leg, i) => {
    const g = (groupOf(leg) ?? "").trim();
    if (!g) { unclassified.push(leg); return; }
    const arr = by.get(g) ?? []; arr.push(i); by.set(g, arr);
  });
  const groups: PairGroup[] = []; const small: string[] = [];
  for (const [label, idx] of [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (idx.length < Math.max(2, minGroup)) { for (const i of idx) small.push(legs[i]); continue; }
    groups.push({ label, idx });
  }
  return { groups, skipped: { small, unclassified } };
}

/** Σ C(n_g, 2). */
export function groupPairCount(groups: PairGroup[]): number {
  return groups.reduce((acc, g) => acc + pairCount(g.idx.length), 0);
}

/** The sub-matrix on a set of indices (row/col order = idx order). */
export function subMatrix(m: VerdictMatrix, idx: number[]): VerdictMatrix {
  const k = idx.length; const s = new Float32Array(k * k), conf = new Float32Array(k * k);
  for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { s[a * k + b] = m.s[idx[a] * m.n + idx[b]]; conf[a * k + b] = m.conf[idx[a] * m.n + idx[b]]; }
  return { n: k, s, conf };
}

/** Global canonical pair index of i<j (inverse of pairAt). */
export function pairIndexOf(n: number, i: number, j: number): number {
  return i < j ? i * n - (i * (i + 1)) / 2 + (j - i - 1) : j * n - (j * (j + 1)) / 2 + (i - j - 1);
}

/** Stitch per-group chunk results (scored on each group's own sub-panel, local
 *  canonical pair order) into the global N×N matrix plus the global-pair-order
 *  side arrays the page keeps (parts / whys / bars; unscored pairs = 0 / "" / 0). */
export function stitchGroupChunks(
  n: number, nSpecs: number, parts: Array<{ idx: number[]; chunks: ChunkResult[] }>,
): { m: VerdictMatrix; parts: Float32Array; whys: string[]; bars: Int32Array } {
  const P = pairCount(n);
  const s = new Float32Array(n * n), conf = new Float32Array(n * n);
  const outParts = new Float32Array(P * nSpecs), whys: string[] = new Array(P).fill(""), bars = new Int32Array(P);
  for (const { idx, chunks } of parts) {
    const ng = idx.length;
    for (const ch of chunks) {
      let [a, b] = pairAt(ng, ch.start);
      for (let q = 0; q < ch.s.length; q++) {
        // idx ascending and a<b ⇒ i<j: the local verdict's orientation IS the global one.
        const i = idx[a], j = idx[b];
        s[i * n + j] = ch.s[q]; s[j * n + i] = -ch.s[q];
        conf[i * n + j] = ch.conf[q]; conf[j * n + i] = ch.conf[q];
        const p = pairIndexOf(n, i, j);
        if (ch.parts.length >= (q + 1) * nSpecs) for (let k = 0; k < nSpecs; k++) outParts[p * nSpecs + k] = ch.parts[q * nSpecs + k];
        if (ch.whys.length > q) whys[p] = ch.whys[q];
        if (ch.bars.length > q) bars[p] = ch.bars[q];
        b++;
        if (b >= ng) { a++; b = a + 1; }
      }
    }
  }
  return { m: { n, s, conf }, parts: outParts, whys, bars };
}

export interface GroupedAggregate {
  /** Per-name score from its own group's tournament (0 for names in no group). */
  scores: number[];
  /** Display order: groups in label order, names ranked within each. */
  order: number[];
  groupOrders: number[][];
  /** 1-based rank within the name's group (0 = in no group). */
  groupRank: number[];
  /** Within-group percentile, 0 = top of its group … 1 = bottom ((rank−1)/(n_g−1)); 1 for names in no group. */
  pct: number[];
  /** Pooled individual ranking across groups: by pct, then score (desc), then label. */
  pooledOrder: number[];
  /** 1-based pooled rank (0 = in no group). */
  pooledRank: number[];
}

/** aggregate() per group on the stitched matrix, plus the POOLED individual
 *  ranking: every name placed by its percentile inside its own group (a name
 *  that wins its group outranks one that loses its own, whatever the groups'
 *  drift), ties broken by score then label. The pooled order preserves each
 *  group's own order, so intra-group pins never contradict it. */
export function aggregateGrouped(m: VerdictMatrix, groups: PairGroup[], labels: string[], method: Aggregation, tau: number, confMin: number): GroupedAggregate {
  const scores = new Array<number>(m.n).fill(0), groupRank = new Array<number>(m.n).fill(0), pct = new Array<number>(m.n).fill(1), pooledRank = new Array<number>(m.n).fill(0);
  const order: number[] = []; const groupOrders: number[][] = [];
  for (const g of groups) {
    const sm = subMatrix(m, g.idx);
    const sc = aggregate(sm, method, tau, Math.max(confMin, WITHIN_CONF_MIN));
    const local = orderByScore(sc, g.idx.map((i) => labels[i]));
    const glob = local.map((k) => g.idx[k]);
    const den = Math.max(1, g.idx.length - 1);
    local.forEach((k, r) => { scores[g.idx[k]] = sc[k]; groupRank[g.idx[k]] = r + 1; pct[g.idx[k]] = r / den; });
    groupOrders.push(glob); order.push(...glob);
  }
  const pooledOrder = order.slice().sort((a, b) => (pct[a] - pct[b]) || (scores[b] - scores[a]) || labels[a].localeCompare(labels[b]));
  pooledOrder.forEach((i, r) => { pooledRank[i] = r + 1; });
  return { scores, order, groupOrders, groupRank, pct, pooledOrder, pooledRank };
}

// ─── Presets ("what are you actually looking for?") ─────────────────────────

export interface JudgePreset {
  id: string;
  label: string;
  question: string;
  specs: JudgeSpec[];
  /** Suggested basis: "close" (price) or a valuation multiple. */
  basis: "close" | "multiple";
  /** Suggested neutral band / conf floor. */
  tau: number;
  confMin: number;
}

export const JUDGE_PRESETS: JudgePreset[] = [
  {
    id: "trend", label: "Ride relative strength", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B is trending up — above rising MAs, positive 3/6/12M ratio momentum, higher highs. Prefer the outperformer.",
    specs: [
      { id: "mom", weight: 1, sign: 1 },
      { id: "maTrend", weight: 1, sign: 1 },
      { id: "hh", weight: 0.5, sign: 1 },
      { id: "donch", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "reversion", label: "Fade the extreme", basis: "close", tau: 0.1, confMin: 0.3,
    question: "A/B is stretched vs its own history — ratio z / percentile at an extreme, with a mean-reverting spread. Prefer the cheap leg.",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "pctRev", weight: 1, sign: 1, params: { gate: 1 } },
      { id: "rsi", weight: 0.5, sign: -1 },
    ],
  },
  {
    id: "breakout", label: "Catch the break", basis: "close", tau: 0.1, confMin: 0.5,
    question: "A/B just cleared a 6M range high (or low) — recent, not extended. Prefer the leg breaking out.",
    specs: [
      { id: "donch", weight: 1, sign: 1, params: { win: 126, tau: 5 } },
      { id: "mom", weight: 0.5, sign: 1, params: { l1: 21, l2: 63, l3: 0 } },
      { id: "macdH", weight: 0.5, sign: 1 },
    ],
  },
  {
    id: "relval", label: "Relative value", basis: "multiple", tau: 0.1, confMin: 0.5,
    question: "A's multiple ÷ B's multiple sits low vs its own history. Prefer the cheap leg. Needs workbook valuation series (pick the multiple in Basis).",
    specs: [
      { id: "zRev", weight: 1, sign: 1, params: { gate: 0 } },
      { id: "pctRev", weight: 1, sign: 1 },
    ],
  },
];

export function getPreset(id: string): JudgePreset | undefined {
  return JUDGE_PRESETS.find((p) => p.id === id);
}

/** Stable digest of a judge configuration (FNV-1a over stable JSON). */
export function judgeHash(specs: JudgeSpec[], freq: Frequency, basis: string, minBars: number, combine?: CombineCfg | null, ladder?: LadderCfg | null, partial?: boolean): string {
  // `series` / `gateTo` / `veto` / a non-default combine / a ladder / the forming-bar
  // option only enter the digest when set, so older specs keep their hash.
  const norm = specs.map((s) => ({ id: s.id, sign: s.sign, weight: s.weight, params: Object.entries(s.params ?? {}).sort(), ...(s.series ? { series: judgeSeriesKey(s.series) } : {}), ...(s.gateTo ? { gateTo: s.gateTo } : {}), ...(s.veto ? { veto: true } : {}) }));
  const ck = combineKey(combine);
  const lk = ladder ? ladderKey(ladder) : "";
  const str = JSON.stringify({ norm, freq, basis, minBars, ...(ck ? { combine: ck } : {}), ...(lk ? { ladder: lk } : {}), ...(partial ? { partial: true } : {}) });
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Digest of the leg set; `pairing` (pairingKey) keeps "all pairs" and
 *  "within <level>" runs on the same legs apart (empty = unchanged hash). */
export function scopeHash(legs: string[], pairing = ""): string {
  const str = legs.slice().sort().join(",") + (pairing ? `|${pairing}` : "");
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// ─── Walk-forward validation ────────────────────────────────────────────────
//
// Re-score every pair "as of" each rebalance date using only bars before it,
// aggregate to a ranking, and measure that ranking against realised forward
// returns. Answers "does this judge rank anything, or is it noise?".

export interface ValidatePayload {
  dates: string[];
  series: Float64Array[];
  specs: JudgeSpec[];
  n: number;
  minBars: number;
  freq: Frequency;
  /** Weekly / monthly rungs: include the forming period (default false). */
  partial?: boolean;
  /** Exclusive end indices (one per rebalance date). */
  endIdxs: number[];
  /** Extra per-judge panels aligned to `dates` (see ChunkPayload.panels). */
  panels?: Record<string, Float64Array[]>;
  /** Also return the per-judge parts per date (per-member walk-forward). */
  keepParts?: boolean;
  combine?: CombineCfg;
  /** Tests: force the per-date re-score even when a judge offers scoreAt. */
  noFastPath?: boolean;
}

export interface ValidateResult {
  endIdxs: number[];
  s: Float32Array[];
  conf: Float32Array[];
  /** Per date: per-judge parts, row-major (pair, judge) — present when requested with keepParts. */
  parts?: Float32Array[];
}

/** One member's own validation result from the composite's per-judge parts:
 *  its signed vote per pair per date, with the composite's pair confidence. */
export function memberValidate(val: ValidateResult, nSpecs: number, k: number): ValidateResult {
  const s = val.endIdxs.map((_, d) => {
    const pt = val.parts?.[d]; const P = val.s[d].length; const out = new Float32Array(P);
    if (pt) for (let p = 0; p < P; p++) out[p] = pt[p * nSpecs + k];
    return out;
  });
  return { endIdxs: val.endIdxs, s, conf: val.conf };
}

/** Worker body for validation: all pairs, one matrix (upper triangle) per date. */
export function scorePairsAtDates(
  payload: ValidatePayload,
  extra?: Record<string, JudgeDef>,
  onProgress?: (done: number) => void,
): ValidateResult {
  if (!payload.noFastPath && periodKeys(payload.dates, payload.freq) === null && payload.specs.some((sp) => getJudge(sp.id, extra)?.scoreAt)) {
    return scorePairsAtDatesFast(payload, extra, onProgress);
  }
  const P = pairCount(payload.n);
  const s: Float32Array[] = [], conf: Float32Array[] = [], parts: Float32Array[] = [];
  payload.endIdxs.forEach((endIdx, k) => {
    const r = scorePairChunk({ dates: payload.dates, series: payload.series, panels: payload.panels, specs: payload.specs, start: 0, end: P, n: payload.n, minBars: payload.minBars, freq: payload.freq, partial: payload.partial, endIdx, lite: true, keepParts: payload.keepParts, combine: payload.combine }, extra);
    s.push(r.s); conf.push(r.conf); if (payload.keepParts) parts.push(r.parts);
    onProgress?.(k + 1);
  });
  return { endIdxs: payload.endIdxs, s, conf, ...(payload.keepParts ? { parts } : {}) };
}

/** Aligned log-ratio over the whole axis plus prefix counts: cnt[e] = aligned
 *  bars in [0, e), so the series "as of" endIdx e is x[0 .. cnt[e]) exactly
 *  (bar-native frequencies only — no period collapsing). */
function alignedWithCounts(a: Float64Array, b: Float64Array): { x: Float64Array; cnt: Int32Array } {
  const n = a.length; const x = new Float64Array(n); const cnt = new Int32Array(n + 1); let len = 0;
  for (let t = 0; t < n; t++) {
    const av = a[t], bv = b[t];
    if (Number.isFinite(av) && Number.isFinite(bv)) x[len++] = av - bv;
    cnt[t + 1] = len;
  }
  return { x: x.subarray(0, len), cnt };
}

/** Walk-forward with judges that offer scoreAt: pairs outer, each such judge
 *  reads every rebalance date from one full-history pass; the rest re-score the
 *  prefix as usual. Equals the per-date path exactly (golden test). */
function scorePairsAtDatesFast(payload: ValidatePayload, extra: Record<string, JudgeDef> | undefined, onProgress?: (done: number) => void): ValidateResult {
  const { n, endIdxs } = payload;
  const specs = specsForFreq(payload.specs, payload.freq, extra);
  const minBars = minBarsForFreq(payload.minBars, payload.freq);
  const P = pairCount(n), K = specs.length, D = endIdxs.length;
  const defs = specs.map((sp) => getJudge(sp.id, extra));
  const s = endIdxs.map(() => new Float32Array(P)), conf = endIdxs.map(() => new Float32Array(P));
  const parts = payload.keepParts ? endIdxs.map(() => new Float32Array(P * K)) : [];
  const specKey = specs.map((sp) => (sp.series ? judgeSeriesKey(sp.series) : ""));
  const extraKeys = [...new Set(specKey.filter(Boolean))];
  let i = 0, j = 1, reported = 0;
  for (let p = 0; p < P; p++) {
    const base = alignedWithCounts(payload.series[i], payload.series[j]);
    const own = new Map<string, { x: Float64Array; cnt: Int32Array } | null>();
    for (const k of extraKeys) { const pnl = payload.panels?.[k]; own.set(k, pnl ? alignedWithCounts(pnl[i], pnl[j]) : null); }
    // Fast judges: one pass over the full series, read at each date's last bar.
    const pre: Array<Array<JudgeResult | undefined> | null> = specs.map(() => null);
    for (let k = 0; k < K; k++) {
      const def = defs[k]; if (!def?.scoreAt) continue;
      const src = specKey[k] ? own.get(specKey[k]) : base;
      if (!src) continue;
      const want: number[] = [], at: number[] = [];
      endIdxs.forEach((e, d) => { const l = src.cnt[e]; if (l >= minBars) { want.push(l - 1); at.push(d); } });
      if (!want.length) continue;
      const got = def.scoreAt(src.x, want);
      const arr: Array<JudgeResult | undefined> = new Array(D).fill(undefined);
      at.forEach((d, q) => { arr[d] = got[q]; });
      pre[k] = arr;
    }
    for (let d = 0; d < D; d++) {
      const e = endIdxs[d]; const len = base.cnt[e];
      if (len < minBars) continue;
      let xBySpec: Array<Float64Array | null | undefined> | undefined;
      if (extraKeys.length) {
        const xByKey = new Map<string, Float64Array | null>();
        for (const k of extraKeys) { const o = own.get(k); const l = o ? o.cnt[e] : 0; xByKey.set(k, o && l >= minBars ? o.x.subarray(0, l) : null); }
        xBySpec = specKey.map((k) => (k ? xByKey.get(k) ?? null : undefined));
      }
      const preD = pre.map((a) => (a ? a[d] : undefined));
      const r = scoreSeries(base.x.subarray(0, len), specs, extra, xBySpec, payload.combine, preD);
      s[d][p] = r.s; conf[d][p] = r.conf;
      if (payload.keepParts) for (let k = 0; k < K; k++) parts[d][p * K + k] = r.parts[k];
    }
    const done = Math.floor((D * (p + 1)) / P);
    if (onProgress && done > reported) { reported = done; onProgress(done); }
    j++; if (j >= n) { i++; j = i + 1; }
  }
  return { endIdxs: endIdxs.slice(), s, conf, ...(payload.keepParts ? { parts } : {}) };
}

/** Within-group validation: per-group results (each scored on a sub-panel that
 *  shares the FULL panel's date axis, so every part has the same endIdxs)
 *  stitched into global canonical pair order per date; unscored pairs 0/0. */
export function stitchValidateResults(n: number, parts: Array<{ idx: number[]; val: ValidateResult }>): ValidateResult {
  const P = pairCount(n);
  const endIdxs = parts[0]?.val.endIdxs ?? [];
  const hasParts = parts.length > 0 && parts.every(({ val }) => !!val.parts);
  const K = hasParts && parts[0].idx.length > 1 ? Math.round(parts[0].val.parts![0].length / pairCount(parts[0].idx.length)) : 0;
  const s: Float32Array[] = [], conf: Float32Array[] = [], outParts: Float32Array[] = [];
  endIdxs.forEach((_, k) => {
    const sk = new Float32Array(P), ck = new Float32Array(P), pk = new Float32Array(K ? P * K : 0);
    for (const { idx, val } of parts) {
      const ng = idx.length; let q = 0;
      for (let a = 0; a < ng; a++) for (let b = a + 1; b < ng; b++, q++) {
        const p = pairIndexOf(n, idx[a], idx[b]); sk[p] = val.s[k][q]; ck[p] = val.conf[k][q];
        if (K) for (let j = 0; j < K; j++) pk[p * K + j] = val.parts![k][q * K + j];
      }
    }
    s.push(sk); conf.push(ck); if (K) outParts.push(pk);
  });
  return { endIdxs, s, conf, ...(K ? { parts: outParts } : {}) };
}

/** Month-end bar indices of a date axis (last bar of each YYYY-MM). */
export function monthEndIndices(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || dates[i].slice(0, 7) !== dates[i + 1].slice(0, 7)) out.push(i);
  return out;
}

/** Week-end bar indices of a date axis (last bar of each Monday-start week). */
export function weekEndIndices(dates: string[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < dates.length; i++) if (i === dates.length - 1 || weekKey(dates[i]) !== weekKey(dates[i + 1])) out.push(i);
  return out;
}

function rankArray(v: number[]): number[] {
  const idx = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const r = new Array<number>(v.length);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && v[idx[j + 1]] === v[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

/** Spearman rank correlation; null with < 3 points or zero variance. */
export function spearman(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3 || b.length !== n) return null;
  const ra = rankArray(a), rb = rankArray(b);
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const x = ra[i] - ma, y = rb[i] - mb; num += x * y; da += x * x; db += y * y; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : null;
}

/** Mean forward return of the top q-share minus the bottom q-share by score. */
export function quantileSpread(score: number[], fwd: number[], q = 0.2): { spread: number; top: number; bottom: number } | null {
  const n = score.length;
  const k = Math.max(1, Math.floor(n * q));
  if (n < 2 * k) return null;
  const idx = score.map((_, i) => i).sort((a, b) => score[b] - score[a]);
  let top = 0, bottom = 0;
  for (let i = 0; i < k; i++) { top += fwd[idx[i]]; bottom += fwd[idx[n - 1 - i]]; }
  top /= k; bottom /= k;
  return { spread: top - bottom, top, bottom };
}

export interface WalkForwardRow {
  date: string;
  endIdx: number;
  /** Names with a verdict-backed score and a full forward window, per horizon. */
  n: number[];
  ic: (number | null)[];
  /** Top-quintile minus bottom-quintile forward log return (fraction), per horizon. */
  spread: (number | null)[];
  top: (number | null)[];
  bottom: (number | null)[];
}

export interface WalkForwardSummary {
  horizon: number;
  periods: number;
  meanIc: number | null;
  icT: number | null;
  hitRate: number | null;
  /** Mean per-period spread, and annualised (× periods per year for that horizon). */
  meanSpread: number | null;
  annSpread: number | null;
  spreadHit: number | null;
  /** Cumulative spread path (each row's h-bar spread scaled to one month) for the sparkline. */
  cumSpread: number[];
}

export interface WalkForwardResult {
  rows: WalkForwardRow[];
  summaries: WalkForwardSummary[];
  horizons: number[];
}

/**
 * Evaluate one judge's as-of matrices against forward returns from the full
 * panel. `horizons` are bars of the panel's frequency (daily: 21 ≈ 1M, 63 ≈ 3M;
 * hourly: 35 ≈ 1W, 147 ≈ 1M — see FREQ_CAL). Names with no decided
 * pair at a date are dropped for that date.
 */
export function walkForwardEval(
  panel: Panel,
  val: ValidateResult,
  horizons: number[],
  aggregation: Aggregation,
  tau: number,
  confMin: number,
  /** Log-PRICE series aligned to panel.dates; defaults to the panel itself
   *  (correct for the price basis — on a multiple basis pass the price panel
   *  so forward returns are returns, not changes in the multiple). */
  returnSeries: Float64Array[] = panel.series,
  /** Within-group run: scores come from each group's own tournament, and IC /
   *  Q1−Q5 are measured on POOLED within-group percentile ranks (returns
   *  demeaned by group for the spread) — a cross-group comparison would only
   *  measure sector drift, which the pairing never judged. Groups with fewer
   *  than two eligible names at a date are skipped for that date. */
  groups?: PairGroup[],
  /** Bars per year / per rebalance step at the panel's frequency (daily: 252 / 21). */
  cal: Pick<FreqCal, "barsPerYear" | "stepBars"> = DAILY_CAL,
): WalkForwardResult {
  const n = panel.legs.length;
  const T = panel.dates.length;
  const rows: WalkForwardRow[] = [];
  const pct = (v: number[]) => { const r = rankArray(v); let lo = Infinity, hi = -Infinity; for (const x of r) { if (x < lo) lo = x; if (x > hi) hi = x; } return r.map((x) => (hi > lo ? (x - lo) / (hi - lo) : 0.5)); };
  val.endIdxs.forEach((endIdx, k) => {
    const t = endIdx - 1;
    const m = assembleMatrix(n, [{ start: 0, s: val.s[k], conf: val.conf[k], parts: new Float32Array(0), whys: [], bars: new Int32Array(0) }]);
    const scores = groups ? aggregateGrouped(m, groups, panel.legs, aggregation, tau, confMin).scores : aggregate(m, aggregation, tau, confMin);
    const active = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && isDecided(m, i, j, tau, confMin)) { active[i] = true; break; }
    const row: WalkForwardRow = { date: panel.dates[t], endIdx, n: [], ic: [], spread: [], top: [], bottom: [] };
    for (const h of horizons) {
      // sc = score (or pooled within-group score percentile), fwR = forward
      // return (or its within-group percentile) for the IC, fwD = forward
      // return (group-demeaned in within mode) for the quantile spread.
      const sc: number[] = [], fwR: number[] = [], fwD: number[] = [];
      if (t + h < T) {
        const eligible = (i: number): number | null => {
          if (!active[i]) return null;
          const a = returnSeries[i][t], b = returnSeries[i][t + h];
          return Number.isFinite(a) && Number.isFinite(b) ? b - a : null;
        };
        if (groups) {
          for (const g of groups) {
            const gs: number[] = [], gf: number[] = [];
            for (const i of g.idx) { const f = eligible(i); if (f === null) continue; gs.push(scores[i]); gf.push(f); }
            if (gs.length < 2) continue;
            const ps = pct(gs), pf = pct(gf), mf = mean(gf);
            for (let q = 0; q < gs.length; q++) { sc.push(ps[q]); fwR.push(pf[q]); fwD.push(gf[q] - mf); }
          }
        } else {
          for (let i = 0; i < n; i++) { const f = eligible(i); if (f === null) continue; sc.push(scores[i]); fwR.push(f); fwD.push(f); }
        }
      }
      row.n.push(sc.length);
      row.ic.push(spearman(sc, fwR));
      const q = quantileSpread(sc, fwD);
      row.spread.push(q ? q.spread : null); row.top.push(q ? q.top : null); row.bottom.push(q ? q.bottom : null);
    }
    rows.push(row);
  });
  const summaries: WalkForwardSummary[] = horizons.map((h, hi) => {
    const ics = rows.map((r) => r.ic[hi]).filter((v): v is number => v !== null);
    const sps = rows.map((r) => r.spread[hi]).filter((v): v is number => v !== null);
    const mIc = ics.length ? mean(ics) : null;
    const sdIc = ics.length > 2 ? std(ics) : NaN;
    const perYear = cal.barsPerYear / h;
    const cum: number[] = []; let acc = 0;
    for (const r of rows) { const v = r.spread[hi]; if (v !== null) acc += v * (cal.stepBars / h); cum.push(acc); }
    return {
      horizon: h, periods: ics.length, meanIc: mIc,
      icT: mIc !== null && sdIc > 0 ? mIc / (sdIc / Math.sqrt(ics.length)) : null,
      hitRate: ics.length ? ics.filter((v) => v > 0).length / ics.length : null,
      meanSpread: sps.length ? mean(sps) : null,
      annSpread: sps.length ? mean(sps) * perYear : null,
      spreadHit: sps.length ? sps.filter((v) => v > 0).length / sps.length : null,
      cumSpread: cum,
    };
  });
  return { rows, summaries, horizons };
}

/** Re-index a panel's series onto another date axis (NaN where missing). */
export function alignPanelTo(dates: string[], src: Panel): Float64Array[] {
  const idx = new Map(src.dates.map((d, i) => [d, i]));
  return src.series.map((arr) => {
    const out = new Float64Array(dates.length).fill(NaN);
    dates.forEach((d, t) => { const i = idx.get(d); if (i !== undefined) out[t] = arr[i]; });
    return out;
  });
}

/** Carry a DAILY panel forward onto an intraday axis: each bar takes the last
 *  daily value dated strictly BEFORE the bar's session date (a day's print /
 *  estimate is known at that day's close, never during it — no look-ahead).
 *  NaN until the first daily point. */
export function alignDailyToIntraday(dates: string[], src: Panel): Float64Array[] {
  return src.series.map((arr) => {
    const out = new Float64Array(dates.length).fill(NaN);
    let j = 0; let last = NaN;
    for (let t = 0; t < dates.length; t++) {
      const day = dates[t].slice(0, 10);
      while (j < src.dates.length && src.dates[j] < day) { if (Number.isFinite(arr[j])) last = arr[j]; j++; }
      out[t] = last;
    }
    return out;
  });
}

/** Rebalance bar indices for a frequency's validation calendar. */
export function rebalanceIndices(dates: string[], freq?: Frequency): number[] {
  return freqCal(freq).rebalance === "week" ? weekEndIndices(dates) : monthEndIndices(dates);
}

// ─── Pair-level decomposition + validation (Pair Book, Phase 0) ─────────────
//
// Every verdict splits into implied_ij = tanh(u_i − u_j) — the part a single
// score per name can express — and excess_ij = s_ij − implied_ij. u is the
// conf-weighted least-squares fit (HodgeRank gradient component) solved in
// atanh space so tanh saturation doesn't read as excess. Linear judges on the
// log-ratio leave excess ≈ 0; non-linear judges don't.

export interface VerdictDecomposition {
  /** Per-name potential (atanh space), mean 0 over names with any qualifying pair. */
  u: Float64Array;
  /** Row-major n×n, antisymmetric; 0 where conf < confMin. */
  implied: Float32Array;
  excess: Float32Array;
  /** Share of conf-weighted verdict variance (atanh space) NOT explained by u; null if nothing qualifies. */
  excessShare: number | null;
}

const ATANH_CLIP = 0.995;
const atanhClip = (v: number) => Math.atanh(clamp(v, -ATANH_CLIP, ATANH_CLIP));

export function decomposeVerdicts(m: VerdictMatrix, confMin: number, maxIter = 500, tol = 1e-9): VerdictDecomposition {
  const { n, s, conf } = m;
  const deg = new Float64Array(n), b = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const k = i * n + j, w = conf[k];
    if (w < confMin || w <= 0) continue;
    deg[i] += w; b[i] += w * atanhClip(s[k]);
  }
  // Gauss–Seidel on the weighted graph Laplacian: L u = b.
  const u = new Float64Array(n);
  for (let it = 0; it < maxIter; it++) {
    let delta = 0;
    for (let i = 0; i < n; i++) {
      if (deg[i] <= 0) continue;
      let acc = b[i];
      for (let j = 0; j < n; j++) { if (i === j) continue; const w = conf[i * n + j]; if (w >= confMin && w > 0) acc += w * u[j]; }
      const next = acc / deg[i];
      delta = Math.max(delta, Math.abs(next - u[i]));
      u[i] = next;
    }
    if (delta < tol) break;
  }
  let mu = 0, cnt = 0; for (let i = 0; i < n; i++) if (deg[i] > 0) { mu += u[i]; cnt++; }
  if (cnt) { mu /= cnt; for (let i = 0; i < n; i++) if (deg[i] > 0) u[i] -= mu; }
  const implied = new Float32Array(n * n), excess = new Float32Array(n * n);
  let resid = 0, total = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const k = i * n + j, w = conf[k];
    if (w < confMin || w <= 0) continue;
    const d = u[i] - u[j], y = atanhClip(s[k]);
    const imp = tanh(d);
    implied[k] = imp; implied[j * n + i] = -imp;
    excess[k] = s[k] - imp; excess[j * n + i] = -(s[k] - imp);
    resid += w * (y - d) ** 2; total += w * y * y;
  }
  return { u, implied, excess, excessShare: total > 0 ? resid / total : null };
}

/** t-stat of the mean with a Newey–West (Bartlett) long-run variance; lag 0 = the plain t. */
export function neweyWestT(x: number[], lag: number): number | null {
  const n = x.length;
  if (n < 3) return null;
  const m = mean(x);
  let lrv = 0;
  for (let t = 0; t < n; t++) lrv += (x[t] - m) ** 2;
  for (let l = 1; l <= Math.min(lag, n - 1); l++) {
    let g = 0; for (let t = l; t < n; t++) g += (x[t] - m) * (x[t - l] - m);
    lrv += 2 * (1 - l / (lag + 1)) * g;
  }
  // lrv is n·(long-run variance); divide by n−1 so lag 0 equals the sample-σ t.
  const v = lrv / (n - 1);
  return v > 0 ? m / Math.sqrt(v / n) : null;
}

export type PairSignal = "direct" | "implied" | "excess";
export const PAIR_SIGNALS: PairSignal[] = ["direct", "implied", "excess"];

export interface PairWFRow {
  date: string;
  endIdx: number;
  decided: number;
  excessShare: number | null;
  /** [horizon][signal] Spearman IC over decided pairs (both orientations). */
  ic: (number | null)[][];
  /** [horizon][signal][k] mean forward pair return (log, fraction) of the top-K book. */
  top: (number | null)[][][];
}

export interface PairStat { mean: number | null; t: number | null; tNW: number | null; hit: number | null; periods: number }

export interface PairWFSummary {
  horizon: number;
  nwLag: number;
  ic: Record<PairSignal, PairStat>;
  /** Per signal, per K: per-period return stats + annualised + cumulative path (scaled to 1M steps). */
  top: Record<PairSignal, Array<PairStat & { k: number; ann: number | null; cum: number[] }>>;
}

export interface PairWFResult {
  rows: PairWFRow[];
  summaries: PairWFSummary[];
  horizons: number[];
  topKs: number[];
  nameCap: number;
  meanExcessShare: number | null;
  meanDecided: number;
}

/** Greedy top-K from a list pre-sorted best-first; k = i·n + j; each name used ≤ nameCap times. */
export function pickTopPairs<R extends { k: number }>(ranked: R[], n: number, K: number, nameCap: number): R[] {
  const used = new Int32Array(n); const out: R[] = [];
  for (const r of ranked) {
    if (out.length >= K) break;
    const i = Math.floor(r.k / n), j = r.k % n;
    if (used[i] >= nameCap || used[j] >= nameCap) continue;
    used[i]++; used[j]++; out.push(r);
  }
  return out;
}

function pairStat(v: number[], lag: number): PairStat {
  if (!v.length) return { mean: null, t: null, tNW: null, hit: null, periods: 0 };
  return { mean: mean(v), t: neweyWestT(v, 0), tNW: neweyWestT(v, lag), hit: v.filter((x) => x > 0).length / v.length, periods: v.length };
}

/**
 * Pair-level walk-forward over the as-of matrices from scorePairsAtDates.
 * Forward pair return of (i,j) over h bars = Δ log(A/B) = r_i − r_j.
 * IC uses both orientations of every pair so it doesn't depend on the
 * arbitrary i<j orientation. Top-K books trade each pair in the signal's
 * direction, ranked by |signal|·conf, greedy with ≤ nameCap appearances per
 * name. t-stats are across rebalance dates (never across overlapping pairs);
 * tNW uses lag round(h/21)−1 for overlapping horizons on monthly rebalances.
 */
export function pairWalkForwardEval(
  panel: Panel,
  val: ValidateResult,
  horizons: number[],
  tau: number,
  confMin: number,
  returnSeries: Float64Array[] = panel.series,
  topKs: number[] = [10, 25],
  nameCap = 3,
  cal: Pick<FreqCal, "barsPerYear" | "stepBars"> = DAILY_CAL,
): PairWFResult {
  const n = panel.legs.length;
  const T = panel.dates.length;
  const rows: PairWFRow[] = [];
  let shareSum = 0, shareCnt = 0, decSum = 0;
  val.endIdxs.forEach((endIdx, vk) => {
    const t = endIdx - 1;
    const m = assembleMatrix(n, [{ start: 0, s: val.s[vk], conf: val.conf[vk], parts: new Float32Array(0), whys: [], bars: new Int32Array(0) }]);
    const dec = decomposeVerdicts(m, confMin);
    const pairs: number[] = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (isDecided(m, i, j, tau, confMin)) pairs.push(i * n + j);
    if (dec.excessShare !== null) { shareSum += dec.excessShare; shareCnt++; }
    decSum += pairs.length;
    const sig = (sgl: PairSignal, k: number) => (sgl === "direct" ? m.s[k] : sgl === "implied" ? dec.implied[k] : dec.excess[k]);
    const row: PairWFRow = { date: panel.dates[t], endIdx, decided: pairs.length, excessShare: dec.excessShare, ic: [], top: [] };
    for (const h of horizons) {
      const icH: (number | null)[] = [], topH: (number | null)[][] = [];
      const fwd = new Map<number, number>();
      if (t + h < T) {
        for (const k of pairs) {
          const i = Math.floor(k / n), j = k % n;
          const a0 = returnSeries[i][t], a1 = returnSeries[i][t + h], b0 = returnSeries[j][t], b1 = returnSeries[j][t + h];
          if (Number.isFinite(a0) && Number.isFinite(a1) && Number.isFinite(b0) && Number.isFinite(b1)) fwd.set(k, (a1 - a0) - (b1 - b0));
        }
      }
      const ks = pairs.filter((k) => fwd.has(k));
      for (const sgl of PAIR_SIGNALS) {
        const xs: number[] = [], ys: number[] = [];
        for (const k of ks) { const v = sig(sgl, k), f = fwd.get(k)!; xs.push(v, -v); ys.push(f, -f); }
        icH.push(ks.length >= 3 ? spearman(xs, ys) : null);
        const ranked = ks.map((k) => { const v = sig(sgl, k); return { k, v, w: Math.abs(v) * m.conf[k] }; }).filter((r) => r.v !== 0).sort((p, q) => q.w - p.w);
        const perK: (number | null)[] = [];
        for (const K of topKs) {
          const book = pickTopPairs(ranked, n, K, nameCap);
          let sum = 0; for (const r of book) sum += sgn(r.v) * fwd.get(r.k)!;
          perK.push(book.length >= Math.min(K, 3) ? sum / book.length : null);
        }
        topH.push(perK);
      }
      row.ic.push(icH); row.top.push(topH);
    }
    rows.push(row);
  });
  const summaries: PairWFSummary[] = horizons.map((h, hi) => {
    const lag = Math.max(0, Math.round(h / cal.stepBars) - 1);
    const ic = {} as Record<PairSignal, PairStat>;
    const top = {} as PairWFSummary["top"];
    PAIR_SIGNALS.forEach((sgl, si) => {
      ic[sgl] = pairStat(rows.map((r) => r.ic[hi][si]).filter((v): v is number => v !== null), lag);
      top[sgl] = topKs.map((K, ki) => {
        const v = rows.map((r) => r.top[hi][si][ki]).filter((x): x is number => x !== null);
        const cum: number[] = []; let acc = 0;
        for (const r of rows) { const x = r.top[hi][si][ki]; if (x !== null) acc += x * (cal.stepBars / h); cum.push(acc); }
        const st = pairStat(v, lag);
        return { ...st, k: K, ann: st.mean !== null ? st.mean * (cal.barsPerYear / h) : null, cum };
      });
    });
    return { horizon: h, nwLag: lag, ic, top };
  });
  return { rows, summaries, horizons, topKs, nameCap, meanExcessShare: shareCnt ? shareSum / shareCnt : null, meanDecided: rows.length ? decSum / rows.length : 0 };
}
