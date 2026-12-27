// Pair Rank's judge builder (components/pairRank/JudgeBuilder.tsx) and its library of "My judges" (pages/PairRank.tsx,
// in the pref reit-viz:pair-rank:judges as { judges }): the builder's new judge, what its controls do to a judge, the
// library's save and delete, and a builder judge added to a run. Moved out of the builder and the page as they stood,
// so that the connector's save_pair_judge (server/mcp/siteTools.ts) makes a judge as the builder does.
// `builtJudge` presses the builder's controls in the builder's order for the connector, and `pipeProblems` says where a
// judge goes past what the builder's controls offer (the builder can't make one that does).
import { computeCatalog, computeIndicator, indicatorParams, type ComputeIndicator } from "./indicatorCompute";
import {
  defaultRuleFor, pipeSpec, DEFAULT_STRENGTH, MAX_PIPE_STEPS, STARTER_JUDGES,
  type IndicatorPipe, type PipeDirection, type PipeRule, type PipeRuleKind, type PipeSourceMode, type PipeStep, type PipeStrength,
} from "./pairRankPipe";
import type { JudgeSpec } from "./pairRank";

export interface SavedJudge { id: string; name: string; pipe: IndicatorPipe; sign: 1 | -1; savedAt: string }

/** The judge the builder opens on: RSI of the run's basis as an A/B ratio, voting at 50 ± 50. */
export const NEW_PIPE: IndicatorPipe = { source: { metric: null, mode: "ratio" }, steps: [{ ind: "rsi" }], use: "vote", rule: { kind: "level", mid: 50, scale: 50 } };

/** The rule picker: a kind's starting numbers for the last step's indicator. */
export function ruleDefaults(kind: PipeRuleKind, ind: string | undefined, mode: PipeSourceMode): PipeRule {
  const d = defaultRuleFor(ind, mode);
  if (d.kind === kind) return d;
  switch (kind) {
    case "level": return { kind, mid: mode === "legs" ? 0 : 50, scale: mode === "legs" ? 20 : 50 };
    case "zone": return mode === "legs" ? { kind, lo: -20, hi: 20 } : { kind, lo: 20, hi: 80 };
    case "cross": return mode === "legs" ? { kind, lo: -20, hi: 20, tau: 5 } : { kind, lo: 30, hi: 70, tau: 5 };
    case "pctile": return { kind, win: 252, lo: 0, hi: 100 };
    case "z": return { kind, win: 252, zMax: 2 };
    case "slope": return { kind, len: 10 };
    case "lines": { const ci = ind ? computeIndicator(ind) : undefined; return { kind, a: ci?.outputs[0]?.key ?? "src", b: ci?.outputs[1]?.key ?? "src", win: 126 }; }
  }
}
/** Threshold lines drawn on the last step's chart. */
export function refsOf(p: IndicatorPipe): number[] {
  if (p.use !== "vote") return p.strength ? [p.strength.at] : [];
  const r = p.rule;
  return r.kind === "level" ? [r.mid] : r.kind === "zone" || r.kind === "cross" ? [r.lo, r.hi] : [];
}

// ── The builder's controls ───────────────────────────────────────────────────
/** A step's indicator picked: its settings back to the defaults, its main line; the last step's pick resets a vote's rule. */
export function withStepInd(cur: IndicatorPipe, k: number, ind: string): IndicatorPipe {
  const steps = cur.steps.map((s, i) => (i === k ? { ind, params: undefined, line: computeIndicator(ind)?.primary } : s));
  const isLast = k === steps.length - 1;
  return { ...cur, steps, ...(isLast && cur.use === "vote" ? { rule: defaultRuleFor(ind, cur.source.mode) } : {}) };
}
/** + indicator: an RSI on the line above, up to MAX_PIPE_STEPS. */
export const withAddedStep = (cur: IndicatorPipe): IndicatorPipe =>
  (cur.steps.length >= MAX_PIPE_STEPS ? cur : { ...cur, steps: [...cur.steps, { ind: "rsi" }], ...(cur.use === "vote" ? { rule: defaultRuleFor("rsi", cur.source.mode) } : {}) });
/** The source's mode: per leg keeps real OHLC and each step's bar size, the others drop them; the rule starts again. */
export const withMode = (cur: IndicatorPipe, m: PipeSourceMode): IndicatorPipe =>
  ({ ...cur, source: { ...cur.source, mode: m, ohlc: m === "legs" ? cur.source.ohlc : undefined }, steps: cur.steps.map((s) => (m === "legs" ? s : { ...s, freq: undefined })), rule: defaultRuleFor(cur.steps[cur.steps.length - 1]?.ind, m) });
/** Vote, Gate (confidence) or Strength × direction: a gate's or a direction's strength starts at the threshold drawn. */
export const withUse = (cur: IndicatorPipe, u: IndicatorPipe["use"]): IndicatorPipe =>
  ({ ...cur, use: u, ...(u !== "vote" && !cur.strength ? { strength: { ...DEFAULT_STRENGTH, at: refsOf(cur)[0] ?? DEFAULT_STRENGTH.at } } : {}), ...(u === "direction" && !cur.direction ? { direction: { kind: "mom", len: 63 } as PipeDirection } : {}) });
/** The direction picker: the ratio's momentum over 63 bars, or the first step's first line against its second. */
export const directionDefault = (kind: PipeDirection["kind"], pipe: IndicatorPipe): PipeDirection =>
  (kind === "mom" ? { kind: "mom", len: 63 } : { kind: "line", step: 0, a: computeIndicator(pipe.steps[0]?.ind ?? "")?.outputs[0]?.key ?? "src", b: computeIndicator(pipe.steps[0]?.ind ?? "")?.outputs[1]?.key });

// ── My judges (the page's library) ───────────────────────────────────────────
/** Save to library: under the name given, which the judge carries too. */
export const libraryEntry = (name: string, pipe: IndicatorPipe, sign: 1 | -1, now: number): SavedJudge =>
  ({ id: `jdg-${now.toString(36)}`, name, pipe: { ...pipe, name }, sign, savedAt: new Date(now).toISOString() });
/** A judge saved under a name already there replaces it, keeping its id; a new name is added at the end. */
export function withLibJudge(prev: SavedJudge[], j: SavedJudge): SavedJudge[] {
  const i = prev.findIndex((x) => x.name === j.name); return i >= 0 ? prev.map((x, k) => (k === i ? { ...j, id: x.id } : x)) : [...prev, j];
}
/** Delete: every judge of that name. */
export const withoutLibJudge = (prev: SavedJudge[], name: string): SavedJudge[] => prev.filter((x) => x.name !== name);

/** A builder judge as a run's judge (the page's addPipeSpec): a new row at weight 1; an edited row keeps its weight,
 *  what it gates and its veto. "+ starter / my judges…" adds one with its own name and sign. */
export const pipeJudgeSpec = (pipe: IndicatorPipe, sign: 1 | -1, prev?: JudgeSpec | null): JudgeSpec =>
  pipeSpec(pipe, { sign, weight: prev?.weight ?? 1, gateTo: prev?.gateTo, veto: prev?.veto });

// ── The connector's way through the builder ──────────────────────────────────
export interface JudgeAsk {
  /** "start from…": a starter's id or label, or a saved judge's name or id. */
  start?: string;
  source?: { metric?: string | null; mode?: PipeSourceMode; ohlc?: boolean };
  steps?: Array<{ ind: string; params?: Record<string, number>; line?: string; freq?: PipeStep["freq"] }>;
  use?: IndicatorPipe["use"];
  rule?: { kind: PipeRuleKind } & Record<string, number | string>;
  strength?: Partial<PipeStrength>;
  direction?: { kind: PipeDirection["kind"]; len?: number; step?: number; a?: string; b?: string; mid?: number };
  parity?: "auto" | "off";
  sign?: 1 | -1;
}
const lc = (s: string) => s.trim().toLowerCase();

/** The builder's controls pressed in its own order: start from…, the source, the indicators (each picked as the
 *  picker picks it), the use, the rule (its kind's starting numbers, then the ones given), strength, direction,
 *  parity, the sign. Only what is asked is pressed; the rest stays as the judge started. */
export function builtJudge(ask: JudgeAsk, library: SavedJudge[]): { pipe: IndicatorPipe; sign: 1 | -1; from: string } {
  let pipe = NEW_PIPE, sign: 1 | -1 = 1, from = "a new judge";
  if (ask.start?.trim()) {
    const w = ask.start.trim();
    const st = STARTER_JUDGES.find((s) => s.id === w) ?? STARTER_JUDGES.find((s) => lc(s.label) === lc(w));
    const lbs = library.filter((j) => j.id === w).length ? library.filter((j) => j.id === w) : library.filter((j) => lc(j.name) === lc(w));
    if (st) { pipe = st.pipe; sign = st.sign; from = `the starter "${st.label}"`; }
    else if (lbs.length === 1) { pipe = lbs[0].pipe; sign = lbs[0].sign; from = `your judge "${lbs[0].name}"`; }
    else if (lbs.length > 1) throw new Error(`${lbs.length} of your judges are named "${w}": give its id (${lbs.map((j) => j.id).join(", ")})`);
    else throw new Error(`nothing to start from called "${w}": the starters are ${STARTER_JUDGES.map((s) => `${s.id} (${s.label})`).join(", ")}${library.length ? `; your judges are ${library.map((j) => j.name).join(", ")}` : ""}`);
  }
  const src = ask.source ?? {};
  if (src.metric !== undefined) pipe = { ...pipe, source: { ...pipe.source, metric: src.metric?.trim() || null } };
  if (src.mode && src.mode !== pipe.source.mode) pipe = withMode(pipe, src.mode);
  if (src.ohlc !== undefined) pipe = { ...pipe, source: { ...pipe.source, ohlc: src.ohlc || undefined } };
  if (ask.steps) {
    if (ask.steps.length > MAX_PIPE_STEPS) throw new Error(`at most ${MAX_PIPE_STEPS} indicators, each on the line above it`);
    pipe = { ...pipe, steps: [] };
    ask.steps.forEach((s, k) => {
      pipe = withStepInd(withAddedStep(pipe), k, s.ind);
      const st: PipeStep = { ...pipe.steps[k], ...(s.params ? { params: { ...s.params } } : {}), ...(s.line ? { line: s.line } : {}), ...(s.freq ? { freq: s.freq } : {}) };
      pipe = { ...pipe, steps: pipe.steps.map((x, i) => (i === k ? st : x)) };
    });
  }
  if (ask.use && ask.use !== pipe.use) pipe = withUse(pipe, ask.use);
  const lastInd = pipe.steps[pipe.steps.length - 1]?.ind;
  if (ask.rule) {
    const { kind, ...nums } = ask.rule;
    // The rule picker starts a new kind at its numbers; the same kind keeps the judge's own.
    const base = kind === pipe.rule.kind ? pipe.rule : ruleDefaults(kind, lastInd, pipe.source.mode);
    const allowed = Object.keys(ruleDefaults(kind, lastInd, pipe.source.mode)).filter((x) => x !== "kind");
    const bad = Object.keys(nums).filter((x) => !allowed.includes(x));
    if (bad.length) throw new Error(`a ${kind} rule has no ${bad.join(", ")}: its settings are ${allowed.join(", ")}`);
    pipe = { ...pipe, rule: { ...base, ...nums } as PipeRule };
  }
  if (ask.strength) {
    if (pipe.use === "vote") throw new Error("strength is a gate's or a strength × direction judge's: give use gate or direction");
    pipe = { ...pipe, strength: { ...(pipe.strength ?? DEFAULT_STRENGTH), ...ask.strength } };
  }
  if (ask.direction) {
    if (pipe.use !== "direction") throw new Error("direction is a strength × direction judge's: give use direction");
    const { kind, ...rest } = ask.direction;
    const base = pipe.direction?.kind === kind ? pipe.direction : directionDefault(kind, pipe);
    const allowed = kind === "mom" ? ["len"] : ["step", "a", "b", "mid"];
    const bad = Object.keys(rest).filter((x) => !allowed.includes(x));
    if (bad.length) throw new Error(`a ${kind} direction has no ${bad.join(", ")}: its settings are ${allowed.join(", ")}`);
    pipe = { ...pipe, direction: { ...base, ...rest } as PipeDirection };
  }
  if (ask.parity) pipe = { ...pipe, parity: ask.parity };
  if (ask.sign) sign = ask.sign;
  return { pipe, sign, from };
}

const keysOf = (outs: Array<{ key: string }>) => ["src", ...outs.map((o) => o.key)];
const isInt = (v: number) => Number.isInteger(v);

/** Where a judge goes past what the builder's controls offer: an indicator the builder hasn't, a setting it hasn't or
 *  out of the range its box gives, a line the indicator doesn't draw, a bar size or real OHLC outside per-leg mode, an
 *  indicator that reads prices on anything but the price, and the numbers each control holds (a window of at least 5
 *  bars, a scale that isn't 0, …). `priceBasis`: whether the run's basis is the price, for a source that reads it.
 *  Empty: none. */
export function pipeProblems(pipe: IndicatorPipe, priceBasis: boolean, catalog: ComputeIndicator[] = computeCatalog()): string[] {
  const out: string[] = [];
  const mode = pipe.source.mode;
  const priceSource = pipe.source.metric === null ? priceBasis : pipe.source.metric === "close";
  const of = (id: string) => catalog.find((c) => c.id === id);
  if (pipe.steps.length > MAX_PIPE_STEPS) out.push(`at most ${MAX_PIPE_STEPS} indicators`);
  if (pipe.source.ohlc && (mode !== "legs" || !priceSource)) out.push("real OHLC bars are per leg on the price only");
  pipe.steps.forEach((st, k) => {
    const at = `indicator ${k + 1} (${st.ind})`;
    const ci = of(st.ind);
    if (!ci) { out.push(`${at}: the builder has no indicator "${st.ind}"; its indicators are ${catalog.map((c) => c.id).join(", ")}`); return; }
    if (ci.priceOnly && !(k === 0 && mode === "legs" && priceSource)) out.push(`${at}: ${ci.label} reads prices: only as the first indicator, per leg, on the price`);
    const given = st.params ?? {};
    for (const [key, v] of Object.entries(given)) {
      const p = ci.params.find((x) => x.key === key);
      if (!p) { out.push(`${at}: ${ci.label} has no setting ${key}; its settings are ${ci.params.map((x) => `${x.key} (${x.default})`).join(", ") || "none"}`); continue; }
      if (p.options) { if (!p.options.some((o) => o.value === v)) out.push(`${at}: ${key} is one of ${p.options.map((o) => `${o.value} (${o.label})`).join(", ")}`); }
      else if ((p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max) || !Number.isFinite(v)) out.push(`${at}: ${key} runs from ${p.min ?? "−∞"} to ${p.max ?? "∞"}`);
    }
    if (st.line && !ci.outputs.some((o) => o.key === st.line)) out.push(`${at}: ${ci.label} draws ${ci.outputs.map((o) => o.key).join(", ")}, not "${st.line}"`);
    if (st.freq && st.freq !== "chart" && mode !== "legs") out.push(`${at}: a weekly or monthly indicator is per leg only`);
  });
  const last = pipe.steps.length ? of(pipe.steps[pipe.steps.length - 1].ind) : undefined;
  const r = pipe.rule;
  const fin = (...v: number[]) => v.every((x) => typeof x === "number" && Number.isFinite(x));
  switch (r.kind) {
    case "level": if (!fin(r.mid, r.scale) || r.scale === 0) out.push("a level rule needs a mid and a scale that isn't 0"); break;
    case "zone": if (!fin(r.lo, r.hi)) out.push("a zone rule needs lo and hi"); break;
    case "cross": if (!fin(r.lo, r.hi, r.tau) || r.tau < 0.5) out.push("a cross rule needs lo, hi and a τ of 0.5 or more"); break;
    case "pctile": if (!fin(r.win, r.lo, r.hi) || !isInt(r.win) || r.win < 5) out.push("a percentile rule needs a window of 5 bars or more, lo and hi"); break;
    case "z": if (!fin(r.win, r.zMax) || !isInt(r.win) || r.win < 5 || r.zMax === 0) out.push("a z rule needs a window of 5 bars or more and a z max that isn't 0"); break;
    case "slope": if (!fin(r.len) || !isInt(r.len) || r.len < 1) out.push("a slope rule reads over 1 bar or more"); break;
    case "lines": {
      const ok = keysOf(last?.outputs ?? []);
      if (!ok.includes(r.a) || !ok.includes(r.b)) out.push(`a lines rule compares two of ${ok.join(", ")}`);
      if (!fin(r.win) || !isInt(r.win) || r.win < 10) out.push("a lines rule's σ window is 10 bars or more");
      break;
    }
    default: out.push(`no rule "${(r as { kind: string }).kind}"`);
  }
  if (pipe.use !== "vote") {
    const s = pipe.strength ?? DEFAULT_STRENGTH;
    if (!["above", "below"].includes(s.when) || !fin(s.at, s.soft) || s.soft < 0) out.push("strength is above or below a level, with a soft ramp of 0 or more");
  }
  if (pipe.use === "direction" && pipe.direction) {
    const d = pipe.direction;
    if (d.kind === "mom") { if (!fin(d.len) || !isInt(d.len) || d.len < 1) out.push("the ratio's momentum is over 1 bar or more"); }
    else if (mode === "legs" || !pipe.steps.length) out.push("a direction from a step's lines needs an indicator, and not per leg");
    else if (!isInt(d.step) || d.step < 0 || d.step >= pipe.steps.length) out.push(`a direction reads one of the ${pipe.steps.length} indicators (step 0 to ${pipe.steps.length - 1})`);
    else {
      const ok = keysOf(of(pipe.steps[d.step].ind)?.outputs ?? []);
      if (!ok.includes(d.a) || (d.b !== undefined && !ok.includes(d.b))) out.push(`a direction compares ${ok.join(", ")}`);
      if (d.b === undefined && d.mid !== undefined && !fin(d.mid)) out.push("a direction's level is a number");
    }
  }
  return out;
}

/** The page's indicator values in a judge as the builder shows them: each step's settings over its defaults. */
export const stepSettings = (st: PipeStep): Record<string, number> => indicatorParams(st.ind, st.params);
