// Pair Rank — custom Judge Builder kernel (docs/pair-rank-judge-builder-plan.md B1).
//
// A builder judge is   source → up to 3 indicator steps → a rule.
//   source  the run basis or any metric, as an A/B ratio, an A − B spread, or
//           PER LEG (the steps run on each name's own series and the judge
//           scores the difference f(A) − f(B)).
//   steps   any indicator from lib/indicatorCompute (all Charts indicators),
//           each on the previous step's chosen line — indicator on indicator.
//   use     vote (a rule turns the final line into s ∈ [−1, 1]),
//           gate (the final line becomes a confidence multiplier g ∈ [0, 1]),
//           direction (strength g × the sign of a directional line).
//
// Antisymmetry s(B,A) = −s(A,B) is the one hard invariant. The flipped pair
// sees −x, so a vote must be ODD in x and a gate EVEN. Each pipe's parity is
// measured once on random walks (detectPipeParity); when it isn't exact the
// judge enforces it by construction: vote = ½(r(x) − r(−x)), gate =
// ½(g(x) + g(−x)). An EVEN line (ADX, Choppiness, RSI-of-ADX …) cannot pick a
// leg: its enforced vote is 0, which the builder flags and steers to gate /
// direction use.
//
// Kept out of lib/pairRank.ts so that kernel stays import-free; the worker,
// the page's inline fallback and the alert runner build the same extra-judge
// map from here (pipeJudgesFor), like lib/pairRankCatalog.
import type { JudgeDef, JudgeResult, JudgeSpec } from "./pairRank";
import {
  computeLines, lineToBars, computeIndicator, indicatorParams, NON_CAUSAL_INDICATORS,
  type DataPoint, type OhlcBar,
} from "./indicatorCompute";
import { resampleIndicatorBars } from "./indicatorRegistry";
import { engineLinesOf } from "./engineIndicators";

// ── Types ────────────────────────────────────────────────────────────────────
export type PipeFreq = "chart" | "weekly" | "monthly";
export interface PipeStep {
  /** Indicator id (lib/indicatorCompute catalog). */
  ind: string;
  params?: Record<string, number>;
  /** Output line feeding the next step / the rule (absent = the indicator's primary). */
  line?: string;
  /** Per-leg mode only: compute this step on weekly / monthly bars. */
  freq?: PipeFreq;
}
export type PipeRule =
  | { kind: "level"; mid: number; scale: number }
  | { kind: "zone"; lo: number; hi: number }
  | { kind: "cross"; lo: number; hi: number; tau: number }
  | { kind: "pctile"; win: number; lo: number; hi: number }
  | { kind: "z"; win: number; zMax: number }
  | { kind: "slope"; len: number }
  | { kind: "lines"; a: string; b: string; win: number };
export type PipeRuleKind = PipeRule["kind"];
export interface PipeStrength {
  /** Gate is ON when the final line is above / below `at` (soft ramp of ±soft around it). */
  when: "above" | "below";
  at: number;
  soft: number;
}
export type PipeDirection =
  | { kind: "mom"; len: number }
  | { kind: "line"; step: number; a: string; b?: string; mid?: number };
export type PipeSourceMode = "ratio" | "spread" | "legs";
export interface IndicatorPipe {
  /** Optional user name; the label is built from the steps otherwise. */
  name?: string;
  source: {
    /** null = the run's basis. */
    metric: string | null;
    mode: PipeSourceMode;
    /** Per-leg price only: real OHLC bars per name (ADX / ATR / HARSI exact). */
    ohlc?: boolean;
  };
  steps: PipeStep[];
  use: "vote" | "gate" | "direction";
  rule: PipeRule;
  strength?: PipeStrength;
  direction?: PipeDirection;
  /** "auto" (default) enforces antisymmetry when the measured parity isn't exact; "off" trusts the raw reading. */
  parity?: "auto" | "off";
}

export const PIPE_JUDGE_PREFIX = "pipe:";
export const LEG_PIPE_PREFIX = "legs:";
/** A Charts chain is a base indicator + up to 3 overlays (MAX_OVERLAY_DEPTH), so 4 steps map it 1:1. */
export const MAX_PIPE_STEPS = 4;
export const DEFAULT_STRENGTH: PipeStrength = { when: "above", at: 50, soft: 10 };

export const RULE_LABELS: Record<PipeRuleKind, string> = {
  level: "Level vs a midpoint",
  zone: "Zone (above hi / below lo)",
  cross: "Cross through hi / lo (decayed)",
  pctile: "Percentile of its own history",
  z: "Z-score of its own history",
  slope: "Slope (rising / falling)",
  lines: "Line A vs line B",
};
export const RULE_HINTS: Record<PipeRuleKind, string> = {
  level: "s = (value − mid) ÷ scale, clipped to ±1. RSI: mid 50, scale 50.",
  zone: "+1 at or above hi, −1 at or below lo, 0 between. Fade 80/20 = this with the judge flipped.",
  cross: "+1 when the line crosses UP through hi, −1 when it crosses DOWN through lo; decays by e^(−bars since / τ). The latest cross wins.",
  pctile: "Where the line sits in its trailing window: 2·pct − 1, or a zone when lo/hi are set inside 0–100.",
  z: "Z-score of the line over its trailing window ÷ zMax, clipped to ±1.",
  slope: "Change of the line over len bars in units of its own σ, squashed by tanh.",
  lines: "(line a − line b) ÷ σ of that gap over the window, squashed by tanh. MACD vs signal, +DI vs −DI.",
};

// ── Stable keys ──────────────────────────────────────────────────────────────
function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
/** Normalised pipe (effective params filled in) — what hashes and scoring see. */
export function normalizePipe(pipe: IndicatorPipe): IndicatorPipe {
  return {
    ...pipe,
    name: undefined,
    steps: pipe.steps.slice(0, MAX_PIPE_STEPS).map((st) => {
      const ci = computeIndicator(st.ind);
      return { ind: st.ind, params: indicatorParams(st.ind, st.params), line: st.line ?? ci?.primary, ...(pipe.source.mode === "legs" && st.freq && st.freq !== "chart" ? { freq: st.freq } : {}) };
    }),
    strength: pipe.use === "vote" ? undefined : (pipe.strength ?? DEFAULT_STRENGTH),
    direction: pipe.use === "direction" ? (pipe.direction ?? { kind: "mom", len: 63 }) : undefined,
    parity: pipe.parity ?? "auto",
  };
}
/** Judge id for a pipe: everything that changes its scores is in the hash. */
export function pipeJudgeId(pipe: IndicatorPipe): string {
  return PIPE_JUDGE_PREFIX + fnv(stable(normalizePipe(pipe)));
}
/** Per-leg panel key: the source + steps (the rule doesn't change the per-leg line). */
export function legPipeKey(pipe: IndicatorPipe): string {
  const n = normalizePipe(pipe);
  return `${LEG_PIPE_PREFIX}${stepsLabel(n.steps)} · ${n.source.metric ?? "basis"}${n.source.ohlc ? " OHLC" : ""}#${fnv(stable({ source: n.source, steps: n.steps }))}`;
}
export const isLegPipeMetric = (metric: string): boolean => metric.startsWith(LEG_PIPE_PREFIX);

// ── Labels ───────────────────────────────────────────────────────────────────
function stepLabel(st: PipeStep): string {
  const ci = computeIndicator(st.ind);
  const p = indicatorParams(st.ind, st.params);
  const main = ci?.params[0] ? p[ci.params[0].key] : undefined;
  const lineLbl = ci && ci.outputs.length > 1 && st.line && st.line !== ci.primary ? `·${ci.outputs.find((o) => o.key === st.line)?.label ?? st.line}` : "";
  const fq = st.freq === "weekly" ? " W" : st.freq === "monthly" ? " M" : "";
  return `${ci?.label ?? st.ind}${main !== undefined ? ` ${main}` : ""}${lineLbl}${fq}`;
}
export function stepsLabel(steps: PipeStep[]): string {
  return steps.length ? [...steps].reverse().map(stepLabel).join(" of ") : "level";
}
export function sourceLabel(pipe: IndicatorPipe, basisLabel = "run basis"): string {
  const m = pipe.source.metric ?? basisLabel;
  if (pipe.source.mode === "legs") return `${m}${pipe.source.ohlc ? " (OHLC)" : ""} per leg, A − B`;
  return pipe.source.mode === "spread" ? `${m} A − B` : `${m} A/B`;
}
export function pipeLabel(pipe: IndicatorPipe, basisLabel?: string): string {
  if (pipe.name?.trim()) return pipe.name.trim();
  const use = pipe.use === "gate" ? " [gate]" : pipe.use === "direction" ? " [× dir]" : "";
  return `${stepsLabel(pipe.steps)} · ${sourceLabel(pipe, basisLabel)}${use}`;
}

// ── Evaluation on one pair series ───────────────────────────────────────────
// Synthetic weekday dates — the kernel's aligned series carry no dates, and the
// registry render fns key their output points by time.
let synth: string[] = [];
function synthDates(n: number): string[] {
  if (synth.length >= n) return synth;
  const out: string[] = []; const d0 = Date.UTC(1990, 0, 1);
  for (let day = 0; out.length < Math.max(n, 4096); day++) {
    const dt = new Date(d0 + day * 86400000); const w = dt.getUTCDay();
    if (w !== 0 && w !== 6) out.push(dt.toISOString().slice(0, 10));
  }
  synth = out;
  return out;
}

/** Lines of every step, aligned to the input's indices (NaN where an indicator has no value). */
interface PipeLines {
  /** Step k's chosen line (step −1 = the input itself). */
  chosen: Float64Array[];
  /** All lines of each step, aligned. */
  all: Array<Record<string, Float64Array>>;
  base: Float64Array;
  final: Float64Array;
}

function alignTo(points: DataPoint[] | undefined, idx: Map<string, number>, n: number): Float64Array {
  const out = new Float64Array(n).fill(NaN);
  if (points) for (const p of points) { const i = idx.get(p.time as unknown as string); if (i !== undefined) out[i] = p.value; }
  return out;
}

/** Run the steps on a base value series (ratio: e^x, spread / legs diff: x). */
function runSteps(base: Float64Array, steps: PipeStep[]): PipeLines {
  const n = base.length;
  const dates = synthDates(n);
  const idx = new Map<string, number>(); for (let i = 0; i < n; i++) idx.set(dates[i], i);
  let bars: OhlcBar[] = [];
  for (let i = 0; i < n; i++) { const v = base[i]; if (Number.isFinite(v)) bars.push({ time: dates[i], open: v, high: v, low: v, close: v }); }
  const chosen: Float64Array[] = []; const all: Array<Record<string, Float64Array>> = [];
  let cur = base;
  for (const st of steps) {
    const lines = computeLines(st.ind, bars, st.params);
    const key = st.line ?? computeIndicator(st.ind)?.primary ?? Object.keys(lines)[0];
    const rec: Record<string, Float64Array> = { src: cur };
    for (const k of Object.keys(lines)) rec[k] = alignTo(lines[k], idx, n);
    all.push(rec);
    cur = rec[key] ?? new Float64Array(n).fill(NaN);
    chosen.push(cur);
    bars = lineToBars((lines[key] ?? []) as DataPoint[]);
  }
  return { chosen, all, base, final: cur };
}

// ── Rules (each evaluated at bar t, using bars ≤ t only) ─────────────────────
const clamp1 = (v: number) => (v > 1 ? 1 : v < -1 ? -1 : v);
const clamp01 = (v: number) => (v > 1 ? 1 : v < 0 ? 0 : v);

function pctAt(F: Float64Array, t: number, win: number): number {
  const v = F[t]; if (!Number.isFinite(v)) return NaN;
  let below = 0, eq = 0, cnt = 0;
  for (let i = Math.max(0, t - win + 1); i <= t; i++) { const u = F[i]; if (!Number.isFinite(u)) continue; cnt++; if (u < v) below++; else if (u === v) eq++; }
  return cnt >= Math.min(20, win) ? (below + 0.5 * eq) / cnt : NaN;
}
function zAt(F: Float64Array, t: number, win: number): number {
  const v = F[t]; if (!Number.isFinite(v)) return NaN;
  let s = 0, s2 = 0, c = 0;
  for (let i = Math.max(0, t - win + 1); i <= t; i++) { const u = F[i]; if (!Number.isFinite(u)) continue; s += u; s2 += u * u; c++; }
  if (c < Math.min(20, win)) return NaN;
  const m = s / c; const sd = Math.sqrt(Math.max(0, s2 / c - m * m));
  return sd > 1e-12 ? (v - m) / sd : 0;
}
function sdOfDiffs(F: Float64Array, t: number, win: number): number {
  let s = 0, s2 = 0, c = 0;
  for (let i = Math.max(1, t - win + 1); i <= t; i++) { const d = F[i] - F[i - 1]; if (!Number.isFinite(d)) continue; s += d; s2 += d * d; c++; }
  if (c < 10) return NaN;
  const m = s / c; return Math.sqrt(Math.max(0, s2 / c - m * m));
}

/** Rule reading r ∈ [−1, 1] at bar t (NaN = no reading yet). */
export function ruleAt(rule: PipeRule, L: PipeLines, t: number): number {
  const F = L.final;
  switch (rule.kind) {
    case "level": { const v = F[t]; return Number.isFinite(v) ? clamp1((v - rule.mid) / (rule.scale || 1)) : NaN; }
    case "zone": { const v = F[t]; if (!Number.isFinite(v)) return NaN; return v >= rule.hi ? 1 : v <= rule.lo ? -1 : 0; }
    case "cross": {
      if (!Number.isFinite(F[t])) return NaN;
      for (let i = t; i >= 1; i--) {
        const a = F[i - 1], b = F[i];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        const up = a < rule.hi && b >= rule.hi, dn = a > rule.lo && b <= rule.lo;
        if (up || dn) return (up ? 1 : -1) * Math.exp(-(t - i) / Math.max(0.5, rule.tau));
      }
      return 0;
    }
    case "pctile": {
      const p = pctAt(F, t, Math.max(5, rule.win | 0)); if (!Number.isFinite(p)) return NaN;
      const zone = rule.lo > 0 || rule.hi < 100;
      return zone ? (p * 100 >= rule.hi ? 1 : p * 100 <= rule.lo ? -1 : 0) : 2 * p - 1;
    }
    case "z": { const z = zAt(F, t, Math.max(5, rule.win | 0)); return Number.isFinite(z) ? clamp1(z / (rule.zMax || 2)) : NaN; }
    case "slope": {
      const len = Math.max(1, rule.len | 0); if (t - len < 0) return NaN;
      const a = F[t - len], b = F[t]; if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
      const sd = sdOfDiffs(F, t, 126); if (!Number.isFinite(sd)) return NaN;
      return sd > 1e-12 ? Math.tanh((b - a) / (sd * Math.sqrt(len))) : 0;
    }
    case "lines": {
      const last = L.all[L.all.length - 1];
      const A = rule.a === "src" || !last ? (last?.src ?? L.base) : last[rule.a], B = rule.b === "src" || !last ? (last?.src ?? L.base) : last[rule.b];
      if (!A || !B) return NaN;
      const v = A[t] - B[t]; if (!Number.isFinite(v)) return NaN;
      let s = 0, s2 = 0, c = 0; const win = Math.max(10, rule.win | 0);
      for (let i = Math.max(0, t - win + 1); i <= t; i++) { const d = A[i] - B[i]; if (!Number.isFinite(d)) continue; s += d; s2 += d * d; c++; }
      if (c < 10) return NaN;
      const sd = Math.sqrt(Math.max(0, s2 / c)); // RMS around 0 — keeps the sign of the gap
      return sd > 1e-12 ? Math.tanh(v / sd) : 0;
    }
  }
}

function strengthAt(st: PipeStrength, L: PipeLines, t: number): number {
  const v = L.final[t]; if (!Number.isFinite(v)) return NaN;
  const d = st.when === "above" ? v - st.at : st.at - v;
  return st.soft > 0 ? clamp01(0.5 + d / (2 * st.soft)) : d >= 0 ? 1 : 0;
}

function directionAt(dir: PipeDirection, L: PipeLines, x: Float64Array, t: number): number {
  if (dir.kind === "mom") {
    const len = Math.max(1, dir.len | 0); if (t - len < 0) return NaN;
    const v = x[t] - x[t - len]; return Number.isFinite(v) ? Math.sign(v) : NaN;
  }
  const rec = L.all[Math.min(L.all.length - 1, Math.max(0, dir.step | 0))];
  if (!rec) return NaN;
  const A = rec[dir.a]; if (!A) return NaN;
  const B = dir.b ? rec[dir.b] : undefined;
  const v = A[t] - (B ? B[t] : dir.mid ?? 0);
  return Number.isFinite(v) ? Math.sign(v) : NaN;
}

// ── Parity ───────────────────────────────────────────────────────────────────
export type Parity = "odd" | "even" | "mixed";
/** What a reading mostly is, by magnitude: directional (odd part dominates),
 *  strength-only (even part dominates — can't pick a leg) or a mix. On an A/B
 *  ratio ADX is only ~even (its DM/TR smoothing runs in price units), so the
 *  builder advises from `lean` while enforcement keys off the exact parity. */
export type Lean = "directional" | "strength" | "mixed";
export interface PipeParity {
  /** Vote reading r (vote use) — must be odd. */
  vote: Parity;
  /** Strength g (gate / direction use) — must be even. */
  strength: Parity;
  /** Direction sign (direction use) — must be odd. */
  direction: Parity;
  /** The final reading's character (from the vote rule), for the builder's badge. */
  lean: Lean;
}
function baseOf(x: Float64Array, mode: PipeSourceMode): Float64Array {
  if (mode !== "ratio") return x;
  const b = new Float64Array(x.length); for (let i = 0; i < x.length; i++) b[i] = Math.exp(x[i]); return b;
}
function neg(x: Float64Array): Float64Array { const o = new Float64Array(x.length); for (let i = 0; i < x.length; i++) o[i] = -x[i]; return o; }
/** Steps that run inside the kernel: none for per-leg pipes (they ran per name). */
const kernelSteps = (p: IndicatorPipe): PipeStep[] => (p.source.mode === "legs" ? [] : p.steps);

function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function walk(n: number, seed: number, scale: number): Float64Array {
  const r = prng(seed); const x = new Float64Array(n);
  for (let i = 1; i < n; i++) { const u = Math.max(r(), 1e-12), v = r(); x[i] = x[i - 1] + scale * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  return x;
}

const parityMemo = new Map<string, PipeParity>();
/** Measure a pipe's parity on random walks and their mirror images. */
export function detectPipeParity(pipe: IndicatorPipe): PipeParity {
  const np = normalizePipe(pipe);
  const key = stable({ ...np, parity: undefined });
  const hit = parityMemo.get(key); if (hit) return hit;
  const steps = kernelSteps(np);
  // Per-leg pipes score a difference of indicator values — the scale of the steps' output.
  const scale = np.source.mode === "ratio" ? 0.012 : np.source.mode === "spread" ? 0.3 : 8;
  // [max|f+f'|, max|f−f'|, max|f|, Σ|f−f'|, Σ|f+f'|]
  const acc = { vote: [0, 0, 0, 0, 0], strength: [0, 0, 0, 0, 0], direction: [0, 0, 0, 0, 0] };
  const tally = (slot: number[], a: number, b: number) => {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    slot[0] = Math.max(slot[0], Math.abs(a + b)); slot[1] = Math.max(slot[1], Math.abs(a - b)); slot[2] = Math.max(slot[2], Math.abs(a), Math.abs(b));
    slot[3] += Math.abs(a - b); slot[4] += Math.abs(a + b);
  };
  for (let trial = 0; trial < 6; trial++) {
    const x = walk(560, 9000 + trial * 7919, scale), xn = neg(x);
    const L = runSteps(baseOf(x, np.source.mode), steps), Ln = runSteps(baseOf(xn, np.source.mode), steps);
    for (let t = 300; t < 560; t += 5) {
      tally(acc.vote, ruleAt(np.rule, L, t), ruleAt(np.rule, Ln, t));
      if (np.strength) tally(acc.strength, strengthAt(np.strength, L, t), strengthAt(np.strength, Ln, t));
      if (np.direction) tally(acc.direction, directionAt(np.direction, L, x, t), directionAt(np.direction, Ln, xn, t));
    }
  }
  const cls = ([sum, diff, mag]: number[]): Parity => {
    const tol = 1e-7 * Math.max(1, mag);
    if (sum <= tol) return "odd"; // includes "never non-zero"
    if (diff <= tol) return "even";
    return "mixed";
  };
  // Odd part ∝ |f − f'|, even part ∝ |f + f'|.
  const [, , , oddSum, evenSum] = acc.vote;
  const lean: Lean = oddSum + evenSum === 0 ? "directional" : oddSum >= 4 * evenSum ? "directional" : evenSum >= 4 * oddSum ? "strength" : "mixed";
  const out: PipeParity = { vote: cls(acc.vote), strength: cls(acc.strength), direction: cls(acc.direction), lean };
  parityMemo.set(key, out);
  return out;
}

/** True when every step can be read "as of" a past bar from one full-history pass. */
export function pipeIsCausal(pipe: IndicatorPipe): boolean {
  return !kernelSteps(pipe).some((s) => NON_CAUSAL_INDICATORS.has(s.ind));
}

// ── The judge ────────────────────────────────────────────────────────────────
const r2 = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : NaN);

interface Evaluated { L: PipeLines; Ln: PipeLines | null; x: Float64Array; xn: Float64Array | null }

function evaluate(np: IndicatorPipe, par: PipeParity, x: Float64Array): Evaluated {
  const steps = kernelSteps(np);
  const enforce = np.parity !== "off";
  const needMirror = enforce && (np.use === "vote" ? par.vote !== "odd" : np.use === "gate" ? par.strength !== "even" : par.strength !== "even" || par.direction !== "odd");
  const L = runSteps(baseOf(x, np.source.mode), steps);
  const xn = needMirror ? neg(x) : null;
  return { L, Ln: xn ? runSteps(baseOf(xn, np.source.mode), steps) : null, x, xn };
}

function readAt(np: IndicatorPipe, par: PipeParity, ev: Evaluated, t: number, withWhy: boolean): JudgeResult {
  const { L, Ln, x, xn } = ev;
  const fv = L.final[t];
  const shown = Number.isFinite(fv) ? `${stepsLabel(np.steps)} ${r2(fv)}` : `${stepsLabel(np.steps)} —`;
  if (np.use === "vote") {
    let r = ruleAt(np.rule, L, t);
    if (Ln) r = 0.5 * (r - ruleAt(np.rule, Ln, t));
    if (!Number.isFinite(r)) return { s: 0, conf: 0, why: withWhy ? `${shown} · warming up` : "" };
    return { s: r, conf: 1, why: withWhy ? `${shown} → ${r2(r)}${Ln ? (par.lean === "strength" ? " (strength-only line: can't pick a leg)" : " (antisymmetrised)") : ""}` : "" };
  }
  const st = np.strength!;
  let g = strengthAt(st, L, t);
  if (Ln && par.strength !== "even") g = 0.5 * (g + strengthAt(st, Ln, t));
  if (np.use === "gate") {
    if (!Number.isFinite(g)) return { s: 0, conf: 0, why: withWhy ? `${shown} · warming up` : "" };
    return { s: 0, conf: g, why: withWhy ? `${shown} (${st.when} ${st.at}) → ×${r2(g)}` : "" };
  }
  const dir = np.direction!;
  let d = directionAt(dir, L, x, t);
  if (Ln && xn && par.direction !== "odd") d = 0.5 * (d - directionAt(dir, Ln, xn, t));
  if (!Number.isFinite(g) || !Number.isFinite(d)) return { s: 0, conf: 0, why: withWhy ? `${shown} · warming up` : "" };
  return { s: g * d, conf: 1, why: withWhy ? `${shown} strength ${r2(g)} × direction ${d > 0 ? "A" : d < 0 ? "B" : "none"} → ${r2(g * d)}` : "" };
}

/** A builder judge as a kernel JudgeDef. `scoreAt` reads many "as of" bars from
 *  one full-history pass (the validation fast path, causal pipes only). */
export interface PipeJudgeDef extends JudgeDef {
  pipe: IndicatorPipe;
  parity: PipeParity;
  causal: boolean;
  scoreAt?: (x: Float64Array, ts: number[]) => JudgeResult[];
}

export function makePipeJudge(pipe: IndicatorPipe, basisLabel?: string): PipeJudgeDef {
  const np = normalizePipe(pipe);
  const par = detectPipeParity(np);
  const causal = pipeIsCausal(np);
  const def: PipeJudgeDef = {
    id: pipeJudgeId(pipe),
    label: pipeLabel(pipe, basisLabel),
    family: "custom",
    describe: `Custom judge: ${pipeLabel(pipe, basisLabel)}`,
    defaults: {},
    kind: np.use === "gate" ? "gate" : "judge",
    defaultGateTo: "all",
    pipe: np, parity: par, causal,
    score(x) {
      if (x.length < 2) return { s: 0, conf: 0, why: "short history" };
      const ev = evaluate(np, par, x);
      return readAt(np, par, ev, x.length - 1, true);
    },
  };
  if (causal) def.scoreAt = (x, ts) => { const ev = evaluate(np, par, x); return ts.map((t) => readAt(np, par, ev, t, false)); };
  return def;
}

const judgeMemo = new Map<string, PipeJudgeDef>();
/** id → JudgeDef for every builder judge in `specs` (memoised per pipe). */
export function pipeJudgesFor(specs: JudgeSpec[]): Record<string, PipeJudgeDef> {
  const out: Record<string, PipeJudgeDef> = {};
  for (const sp of specs) {
    if (!sp.pipe || !sp.id.startsWith(PIPE_JUDGE_PREFIX)) continue;
    let j = judgeMemo.get(sp.id);
    if (!j) { j = makePipeJudge(sp.pipe); judgeMemo.set(sp.id, j); }
    out[sp.id] = j;
  }
  return out;
}
export const specsNeedPipes = (specs: JudgeSpec[]): boolean => specs.some((s) => s.id.startsWith(PIPE_JUDGE_PREFIX));
/** Whether a judge's pipe reads one of the engine's own indicators (lib/engineIndicators), which only a thread with the
 *  engine started computes: the browser's main thread has it, a worker starts it for these. */
export const pipesReadEngine = (specs: JudgeSpec[]): boolean =>
  specs.some((s) => !!s.pipe && normalizePipe(s.pipe).steps.some((st) => !!engineLinesOf(st.ind)));

/** A composite member for a pipe: id from the hash; per-judge `series` from the source. */
export function pipeSpec(pipe: IndicatorPipe, base?: Partial<JudgeSpec>): JudgeSpec {
  const series = pipe.source.mode === "legs"
    ? { metric: legPipeKey(pipe), mode: "spread" as const }
    : pipe.source.metric ? { metric: pipe.source.metric, mode: pipe.source.mode as "ratio" | "spread" } : undefined;
  return {
    weight: base?.weight ?? 1, sign: base?.sign ?? 1,
    ...(base?.veto ? { veto: true } : {}),
    ...(pipe.use === "gate" ? { gateTo: base?.gateTo ?? "all" } : {}),
    id: pipeJudgeId(pipe), pipe, ...(series ? { series } : {}),
  };
}

// ── Per-leg lines (page + alert runner) ─────────────────────────────────────
/** Forward-fill sparse (weekly / monthly) points onto the input's dates. */
function ffillOnto(points: DataPoint[], dates: string[]): DataPoint[] {
  const out: DataPoint[] = []; let j = 0; let last = NaN;
  const sorted = [...points].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  for (const d of dates) {
    while (j < sorted.length && sorted[j].time <= d) { last = sorted[j].value; j++; }
    if (Number.isFinite(last)) out.push({ time: d, value: last });
  }
  return out;
}

/** One name's final line for a per-leg pipe: the steps on its own bars (real
 *  OHLC or a single line), each step at its own frequency. */
export function legPipeLine(bars: OhlcBar[], pipe: IndicatorPipe): DataPoint[] {
  const np = normalizePipe(pipe);
  const dates = bars.map((b) => b.time);
  let cur: DataPoint[] = bars.map((b) => ({ time: b.time, value: b.close }));
  let input: OhlcBar[] = bars;
  if (!np.steps.length) return cur;
  for (const st of np.steps) {
    const fb = st.freq && st.freq !== "chart" ? resampleIndicatorBars(input, st.freq) : input;
    const lines = computeLines(st.ind, fb, st.params);
    const key = st.line ?? computeIndicator(st.ind)?.primary ?? Object.keys(lines)[0];
    const pts = (lines[key] ?? []) as DataPoint[];
    cur = fb === input ? pts : ffillOnto(pts, dates);
    input = lineToBars(cur);
  }
  return cur;
}

// ── Starter judges (B4) ─────────────────────────────────────────────────────
export interface StarterJudge { id: string; label: string; note: string; pipe: IndicatorPipe; sign: 1 | -1 }
export const STARTER_JUDGES: StarterJudge[] = [
  {
    id: "pct8020", label: "Percentile 80/20 fade", sign: -1,
    note: "Ratio percentile over 252 bars: above 80 votes for B, below 20 for A (zone rule, flipped).",
    pipe: { source: { metric: null, mode: "ratio" }, steps: [{ ind: "pctrank", params: { window: 252 } }], use: "vote", rule: { kind: "zone", lo: 20, hi: 80 } },
  },
  {
    id: "rsiAdxGate", label: "RSI-of-ADX trend gate", sign: 1,
    note: "RSI(14) of ADX(14) on the ratio. ADX has no direction, so this scales the other voters: on when RSI-of-ADX is above 50 (trend strengthening).",
    pipe: { source: { metric: null, mode: "ratio" }, steps: [{ ind: "adx", params: { period: 14 }, line: "adx" }, { ind: "rsi", params: { period: 14 } }], use: "gate", rule: { kind: "level", mid: 50, scale: 50 }, strength: { when: "above", at: 50, soft: 10 } },
  },
  {
    id: "harsiAdxGate", label: "HARSI-of-ADX trend gate", sign: 1,
    note: "HARSI RSI of ADX(14) on the ratio (scale ±80 around 0). On when it is above 0.",
    pipe: { source: { metric: null, mode: "ratio" }, steps: [{ ind: "adx", params: { period: 14 }, line: "adx" }, { ind: "harsi", line: "rsi" }], use: "gate", rule: { kind: "level", mid: 0, scale: 50 }, strength: { when: "above", at: 0, soft: 10 } },
  },
  {
    id: "rsiAdxDir", label: "RSI-of-ADX × +DI/−DI", sign: 1,
    note: "Trend strength (RSI-of-ADX above 50) times the side +DI vs −DI favours — votes for the leg the strengthening trend favours.",
    pipe: { source: { metric: null, mode: "ratio" }, steps: [{ ind: "adx", params: { period: 14 }, line: "adx" }, { ind: "rsi", params: { period: 14 } }], use: "direction", rule: { kind: "level", mid: 50, scale: 50 }, strength: { when: "above", at: 50, soft: 10 }, direction: { kind: "line", step: 0, a: "plus", b: "minus" } },
  },
  {
    id: "adxLegs", label: "ADX(A) − ADX(B), real OHLC", sign: 1,
    note: "Per leg on each name's own OHLC bars: prefers the more strongly trending name (level rule on the ADX gap, ±20 = full vote).",
    pipe: { source: { metric: null, mode: "legs", ohlc: true }, steps: [{ ind: "adx", params: { period: 14 }, line: "adx" }], use: "vote", rule: { kind: "level", mid: 0, scale: 20 } },
  },
  {
    id: "seasonalLegs", label: "Seasonal edge A − B (1M, vs peers)", sign: 1,
    note: "Per leg: each name's point-in-time seasonal edge (Event Lab › Seasonal Rank — prior years only, vs subindustry peers); prefers the leg with the better seasonal setup (a 3-point gap = full vote).",
    pipe: { source: { metric: "Seasonal edge 1M vs peers", mode: "legs" }, steps: [], use: "vote", rule: { kind: "level", mid: 0, scale: 3 } },
  },
];

/** A sensible default rule for an indicator's final line. */
export function defaultRuleFor(ind: string | undefined, mode: PipeSourceMode): PipeRule {
  if (mode === "legs") {
    if (!ind) return { kind: "z", win: 252, zMax: 2 };
    return { kind: "level", mid: 0, scale: ["rsi", "stoch", "slowstoch", "williamsr", "pctrank", "aroon", "demarker", "adx"].includes(ind) ? 20 : 1 };
  }
  switch (ind) {
    case "rsi": case "slowstoch": case "stoch": return { kind: "level", mid: 50, scale: 50 };
    case "pctrank": case "prpctl": return { kind: "zone", lo: 20, hi: 80 };
    case "williamsr": return { kind: "level", mid: -50, scale: 50 };
    case "harsi": case "harsialert": return { kind: "level", mid: 0, scale: 50 };
    case "cci": return { kind: "level", mid: 0, scale: 200 };
    case "macd": return { kind: "lines", a: "macd", b: "signal", win: 126 };
    case "zscore": case "robustz": case "winsorz": return { kind: "level", mid: 0, scale: 2 };
    case "demarker": return { kind: "level", mid: 0.5, scale: 0.5 };
    case undefined: return { kind: "pctile", win: 252, lo: 0, hi: 100 };
    default: return { kind: "z", win: 252, zMax: 2 };
  }
}

// ── Builder preview ─────────────────────────────────────────────────────────
export interface PipePreview {
  /** What the steps ran on (ratio: A/B, spread / legs: x). */
  base: Float64Array;
  steps: Array<{ label: string; line: Float64Array }>;
  /** The judge's reading per bar: vote s, gate g, or direction s (NaN in warm-up). */
  reading: Float64Array;
  parity: PipeParity;
  last: JudgeResult;
}
/** Every step's line and the judge's reading at every bar, for the builder's chart. */
export function previewPipe(x: Float64Array, pipe: IndicatorPipe): PipePreview {
  const np = normalizePipe(pipe);
  const par = detectPipeParity(np);
  const ev = evaluate(np, par, x);
  const n = x.length;
  const reading = new Float64Array(n).fill(NaN);
  for (let t = 0; t < n; t++) {
    const r = readAt(np, par, ev, t, np.use === "gate");
    if (np.use === "gate") { if (!/warming up/.test(r.why)) reading[t] = r.conf; }
    else if (r.conf > 0) reading[t] = r.s;
  }
  const steps = kernelSteps(np).map((st, k) => ({ label: stepLabel(st), line: ev.L.chosen[k] }));
  return { base: ev.L.base, steps, reading, parity: par, last: n ? readAt(np, par, ev, n - 1, true) : { s: 0, conf: 0, why: "no data" } };
}

/** The per-judge series a pipe spec needs under the current run: per-leg pipes
 *  score their leg panel; a named metric its own pair series; the run basis
 *  rides the run's series when the ratio / spread choice matches, else gets
 *  the basis as its own series in the pipe's mode. */
export function pipeSeriesFor(pipe: IndicatorPipe, basis: string, runMode: "ratio" | "spread"): JudgeSpec["series"] {
  if (pipe.source.mode === "legs") return { metric: legPipeKey(pipe), mode: "spread" };
  if (pipe.source.metric) return { metric: pipe.source.metric, mode: pipe.source.mode };
  return pipe.source.mode === runMode ? undefined : { metric: basis, mode: pipe.source.mode };
}
/** Re-derive every pipe spec's series for this run (idempotent; ids unchanged). */
export function resolvePipeSpecs(specs: JudgeSpec[], basis: string, runMode: "ratio" | "spread"): JudgeSpec[] {
  let changed = false;
  const out = specs.map((sp) => {
    if (!sp.pipe) return sp;
    const want = pipeSeriesFor(sp.pipe, basis, runMode);
    const same = (!want && !sp.series) || (!!want && !!sp.series && want.metric === sp.series.metric && want.mode === sp.series.mode);
    if (same) return sp;
    changed = true;
    const { series: _drop, ...rest } = sp;
    return want ? { ...rest, series: want } : rest;
  });
  return changed ? out : specs;
}
