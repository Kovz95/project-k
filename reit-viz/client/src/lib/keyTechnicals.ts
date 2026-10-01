/**
 * Key technicals — ONE place that decides which auto lines/levels/patterns
 * "matter" and when price broke them. Detectors stay where they are
 * (Trendlines.tsx, srLevels.ts, detectChartPatterns.ts); this module only
 * selects + derives break events, so Charts, the Breakouts screener and the
 * Universal Screener all agree on the same lines and the same dates.
 *
 * Break rule (shared): the close changes side of the line between two
 * consecutive bars (lib/lineCross.ts). No volume requirement — Vol× is
 * reported for information only.
 *
 * Pure + worker-safe (no React / DOM).
 */
import { detectTrendlines, TrendlinesPanel, type TrendlineResult, type TrendlineConfig } from "@/components/Trendlines";
import { detectSRLevels, DEFAULT_SR_CONFIG, type SRLevel } from "@/lib/srLevels";
import { detectChartPatterns, type DetectedPattern } from "@/lib/detectChartPatterns";

export const KEY_DEFAULTS = {
  /** Charts budget (approved): 3 diagonals, 2 support + 2 resistance, 2 patterns. */
  maxDiagonals: 3,
  levelsPerSide: 2,
  maxPatterns: 2,
  /** "Recent" window in bars (1 = last candle only). */
  lookbackBars: 20,
  /** Same scale/default as the Charts Pattern panel. */
  patternSensitivity: 60,
  /** Horizontal levels further than this from the last close are not "key". */
  maxLevelDistPct: 0.15,
  /** Patterns must have formed within this many bars to still count. */
  patternMaxAgeBars: 120,
  /** A break needs a close ≥ this fraction beyond the line; the side only flips
   *  back after an equally clear close the other way (hysteresis), so price
   *  wobbling around a line isn't a stream of "breaks". */
  breakPct: 0.005,
};

export interface KeyBars {
  dates: string[];
  closes: number[];
  highs?: number[];
  lows?: number[];
  opens?: number[];
  volumes?: number[];
}

export type BreakKind = "trendline" | "level" | "pattern";
export type BreakDir = "up" | "down";

export interface BreakEvent {
  kind: BreakKind;
  direction: BreakDir;
  /** Bar index of the first close beyond the line. */
  idx: number;
  date: string;
  /** 0 = the last bar. */
  barsAgo: number;
  /** e.g. "Support trendline", "Resistance 101.20", "Double Bottom". */
  label: string;
  /** Line/level/neckline value at the break bar. */
  lineValue: number;
  close: number;
  /** (close − line) / line at the break bar, signed. */
  beyondPct: number;
  /** Break-bar volume ÷ trailing 20-bar average (null when no volume). */
  volRatio: number | null;
  /** 0..1 strength: line/level composite score or pattern confidence. */
  strength: number;
  /** Measured-move target (patterns only). */
  target?: number | null;
  /** The source object (TrendlineResult | SRLevel | DetectedPattern). */
  ref?: unknown;
}

export interface PatternTrigger {
  status: "forming" | "triggered" | "failed";
  idx: number | null;
  direction: BreakDir | null;
}

// ─── helpers ────────────────────────────────────────────────────────────────

export function volumeRatioAt(volumes: number[] | undefined, idx: number, n = 20): number | null {
  if (!volumes || idx < 1 || !Number.isFinite(volumes[idx])) return null;
  let sum = 0, cnt = 0;
  for (let i = Math.max(0, idx - n); i < idx; i++) {
    const v = volumes[i];
    if (Number.isFinite(v) && v > 0) { sum += v; cnt++; }
  }
  return cnt > 0 && sum > 0 ? volumes[idx] / (sum / cnt) : null;
}

export function trendlineValueAt(tl: Pick<TrendlineResult, "slope" | "i1" | "price1">, idx: number): number {
  return tl.slope * (idx - tl.i1) + tl.price1;
}

/**
 * Every confirmed break of `valueAt` by the closes over bars [from, to]:
 * a close ≥ breakPct above the line puts price "above", ≥ breakPct below puts it
 * "below", anything in between keeps the previous side; each side flip is a
 * break at that bar. The side is established from `from`, so the first clear
 * close only sets it (no event).
 */
export function bandCrosses(
  closes: number[],
  valueAt: (i: number) => number,
  from: number,
  to: number,
  breakPct: number = KEY_DEFAULTS.breakPct,
): { idx: number; direction: BreakDir }[] {
  const out: { idx: number; direction: BreakDir }[] = [];
  let side = 0;
  for (let t = Math.max(0, from); t <= Math.min(to, closes.length - 1); t++) {
    const c = closes[t], v = valueAt(t);
    if (!Number.isFinite(c) || !Number.isFinite(v)) continue;
    const band = Math.abs(v) * breakPct;
    const s = c > v + band ? 1 : c < v - band ? -1 : 0;
    if (s === 0) continue;
    if (side !== 0 && s !== side) out.push({ idx: t, direction: s > 0 ? "up" : "down" });
    side = s;
  }
  return out;
}

/**
 * Most recent confirmed break (see bandCrosses) within the last `lookback` bars,
 * scanning from `fromIdx` (e.g. a trendline's second anchor). Null when none.
 */
export function lastCross(
  closes: number[],
  valueAt: (i: number) => number,
  fromIdx: number,
  lookback: number,
  breakPct: number = KEY_DEFAULTS.breakPct,
): { idx: number; direction: BreakDir } | null {
  const last = closes.length - 1;
  const ev = bandCrosses(closes, valueAt, fromIdx, last, breakPct);
  const e = ev[ev.length - 1];
  return e && e.idx >= last - Math.max(1, Math.floor(lookback)) + 1 ? e : null;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

// ─── selection ──────────────────────────────────────────────────────────────

/** Top diagonals by score: unbroken lines, or lines that broke within the window. */
export function selectKeyDiagonals(
  lines: TrendlineResult[],
  lastIdx: number,
  opts: { max?: number; lookbackBars?: number } = {},
): TrendlineResult[] {
  const max = opts.max ?? KEY_DEFAULTS.maxDiagonals;
  const lb = opts.lookbackBars ?? KEY_DEFAULTS.lookbackBars;
  return lines
    .filter((l) => !l.broken || (l.brokenAtIndex != null && l.brokenAtIndex >= lastIdx - lb + 1))
    .sort((a, b) => b.compositeScore - a.compositeScore)
    .slice(0, max);
}

/** Strongest horizontal levels near price, split by side of the last close. */
export function selectKeyLevels(
  levels: SRLevel[],
  lastClose: number,
  opts: { perSide?: number; maxDistPct?: number } = {},
): { support: SRLevel[]; resistance: SRLevel[] } {
  const perSide = opts.perSide ?? KEY_DEFAULTS.levelsPerSide;
  const maxDist = opts.maxDistPct ?? KEY_DEFAULTS.maxLevelDistPct;
  const near = levels.filter(
    (l) => l.type === "horizontal" && Number.isFinite(l.price) && Math.abs(l.price - lastClose) / lastClose <= maxDist,
  );
  const byScore = (a: SRLevel, b: SRLevel) => b.compositeScore - a.compositeScore;
  return {
    support: near.filter((l) => l.price <= lastClose).sort(byScore).slice(0, perSide),
    resistance: near.filter((l) => l.price > lastClose).sort(byScore).slice(0, perSide),
  };
}

/**
 * Has price closed through the pattern's trigger (neckline / boundary) since the
 * pattern formed? Directional patterns breaking the wrong way are "failed";
 * neutral patterns (direction 0) trigger either way.
 */
export function patternTrigger(p: DetectedPattern, closes: number[], breakPct: number = KEY_DEFAULTS.breakPct): PatternTrigger {
  const neck = p.neckline;
  if (neck == null || !Number.isFinite(neck)) return { status: "forming", idx: null, direction: null };
  const want: BreakDir | null = p.direction > 0 ? "up" : p.direction < 0 ? "down" : null;
  // Side is established inside the pattern; the first confirmed flip at/after its
  // end resolves it.
  const first = bandCrosses(closes, () => neck, p.startIdx, closes.length - 1, breakPct).find((e) => e.idx >= p.endIdx);
  if (!first) return { status: "forming", idx: null, direction: null };
  if (want == null || first.direction === want) return { status: "triggered", idx: first.idx, direction: first.direction };
  return { status: "failed", idx: first.idx, direction: first.direction };
}

/** Key patterns: recent (formed within patternMaxAgeBars), best confidence first. */
export function selectKeyPatterns(
  patterns: DetectedPattern[],
  closes: number[],
  opts: { max?: number; maxAgeBars?: number; lookbackBars?: number } = {},
): { pattern: DetectedPattern; trigger: PatternTrigger }[] {
  const max = opts.max ?? KEY_DEFAULTS.maxPatterns;
  const maxAge = opts.maxAgeBars ?? KEY_DEFAULTS.patternMaxAgeBars;
  const lb = opts.lookbackBars ?? KEY_DEFAULTS.lookbackBars;
  const last = closes.length - 1;
  return patterns
    .filter((p) => last - p.endIdx <= maxAge)
    .map((pattern) => ({ pattern, trigger: patternTrigger(pattern, closes) }))
    // A pattern that triggered/failed long ago is history, not a key pattern.
    .filter(({ trigger }) => trigger.idx == null || trigger.idx >= last - lb + 1)
    .sort((a, b) => (b.pattern.relevance ?? b.pattern.confidence) - (a.pattern.relevance ?? a.pattern.confidence))
    .slice(0, max);
}

/**
 * Every pattern whose trigger was crossed (in its direction) within the last
 * `lookbackBars` bars — the screening view (not limited to the Charts budget).
 * Duplicate detections of the same pattern type breaking on the same bar are merged.
 */
export function patternBreakouts(
  patterns: DetectedPattern[],
  closes: number[],
  lookbackBars: number = KEY_DEFAULTS.lookbackBars,
  breakPct: number = KEY_DEFAULTS.breakPct,
): { pattern: DetectedPattern; trigger: PatternTrigger }[] {
  const last = closes.length - 1;
  const seen = new Map<string, { pattern: DetectedPattern; trigger: PatternTrigger }>();
  for (const pattern of patterns) {
    const trigger = patternTrigger(pattern, closes, breakPct);
    if (trigger.status !== "triggered" || trigger.idx == null || trigger.idx < last - lookbackBars + 1) continue;
    const k = `${pattern.key}|${trigger.idx}`;
    const prev = seen.get(k);
    if (!prev || pattern.confidence > prev.pattern.confidence) seen.set(k, { pattern, trigger });
  }
  return [...seen.values()].sort((a, b) => (b.trigger.idx ?? 0) - (a.trigger.idx ?? 0));
}

// ─── walk-forward history (backtestable, no lookahead) ──────────────────────

/**
 * Historical break events without lookahead: every `step` bars, lines / levels /
 * patterns are re-detected on the trailing `window` bars ending at t0 (data the
 * trader had), then the next `step` bars are checked for a close through them.
 * Same selection rules as Charts/the screener. Returns one event per bar.
 */
export function walkForwardBreaks(
  bars: KeyBars,
  kind: BreakKind,
  opts: { step?: number; window?: number; startIdx?: number; patternSensitivity?: number } = {},
): { idx: number; direction: BreakDir }[] {
  const { dates, closes } = bars;
  const n = closes.length;
  const step = Math.max(1, opts.step ?? 20);
  const window = Math.max(120, opts.window ?? 504);
  const highs = bars.highs && bars.highs.length === n ? bars.highs : closes;
  const lows = bars.lows && bars.lows.length === n ? bars.lows : closes;
  const opens = bars.opens && bars.opens.length === n ? bars.opens : closes;
  const out = new Map<number, BreakDir>();
  const record = (t: number, d: BreakDir) => { if (!out.has(t)) out.set(t, d); };
  for (let t0 = Math.max(opts.startIdx ?? 250, 60); t0 < n - 1; t0 += step) {
    const lo = Math.max(0, t0 - window + 1);
    const sl = { dates: dates.slice(lo, t0 + 1), closes: closes.slice(lo, t0 + 1), highs: highs.slice(lo, t0 + 1), lows: lows.slice(lo, t0 + 1) };
    const lastLocal = t0 - lo;
    const tEnd = Math.min(n - 1, t0 + step);
    try {
      if (kind === "trendline") {
        const all = detectTrendlines(sl, TrendlinesPanel);
        for (const tl of selectKeyDiagonals(all.filter((l) => !l.broken), lastLocal)) {
          const e = bandCrosses(closes, (i) => trendlineValueAt(tl, i - lo), lo + tl.i2, tEnd).find((x) => x.idx > t0);
          if (e) record(e.idx, e.direction);
        }
      } else if (kind === "level") {
        const all = detectSRLevels(sl, { ...DEFAULT_SR_CONFIG, enableMA: false, enableFib: false });
        const k = selectKeyLevels(all, closes[t0]);
        for (const lv of [...k.support, ...k.resistance]) {
          const e = bandCrosses(closes, () => lv.price, lo, tEnd).find((x) => x.idx > t0);
          if (e) record(e.idx, e.direction);
        }
      } else {
        const ohlc = sl.closes.map((c, i) => ({ time: sl.dates[i], open: opens[lo + i], high: sl.highs[i], low: sl.lows[i], close: c }));
        const detected = detectChartPatterns(ohlc as any, { sensitivity: opts.patternSensitivity ?? KEY_DEFAULTS.patternSensitivity, lookbackBars: 0, maxPatterns: 0 });
        for (const p of detected) {
          if (lastLocal - p.endIdx > KEY_DEFAULTS.patternMaxAgeBars) continue;
          if (patternTrigger(p, sl.closes).status !== "forming") continue; // already resolved by t0
          const neck = p.neckline;
          if (neck == null || !Number.isFinite(neck)) continue;
          const want: BreakDir | null = p.direction > 0 ? "up" : p.direction < 0 ? "down" : null;
          // First confirmed flip after t0 resolves the pattern either way.
          const e = bandCrosses(closes, () => neck, lo + p.startIdx, tEnd).find((x) => x.idx > t0);
          if (e && (want == null || e.direction === want)) record(e.idx, e.direction);
        }
      }
    } catch { /* skip window */ }
  }
  return [...out.entries()].map(([idx, direction]) => ({ idx, direction })).sort((a, b) => a.idx - b.idx);
}

// ─── one-call API ───────────────────────────────────────────────────────────

export interface KeyTechnicalsOptions {
  lookbackBars?: number;
  maxDiagonals?: number;
  levelsPerSide?: number;
  maxPatterns?: number;
  patternSensitivity?: number;
  /** Which events to compute (default all). */
  kinds?: BreakKind[];
  trendlineConfig?: Partial<TrendlineConfig>;
}

export interface KeyTechnicals {
  diagonals: TrendlineResult[];
  levels: { support: SRLevel[]; resistance: SRLevel[] };
  patterns: { pattern: DetectedPattern; trigger: PatternTrigger }[];
  /** Breaks within the lookback window, most recent first. */
  events: BreakEvent[];
}

export function computeKeyTechnicals(bars: KeyBars, opts: KeyTechnicalsOptions = {}): KeyTechnicals {
  const { dates, closes } = bars;
  const n = closes.length;
  const empty: KeyTechnicals = { diagonals: [], levels: { support: [], resistance: [] }, patterns: [], events: [] };
  if (n < 40) return empty;
  const highs = bars.highs && bars.highs.length === n ? bars.highs : closes;
  const lows = bars.lows && bars.lows.length === n ? bars.lows : closes;
  const opens = bars.opens && bars.opens.length === n ? bars.opens : closes;
  const last = n - 1;
  const lastClose = closes[last];
  const lb = Math.max(1, Math.floor(opts.lookbackBars ?? KEY_DEFAULTS.lookbackBars));
  const kinds = new Set<BreakKind>(opts.kinds ?? ["trendline", "level", "pattern"]);
  const events: BreakEvent[] = [];
  const push = (e: Omit<BreakEvent, "date" | "barsAgo" | "close" | "beyondPct" | "volRatio">) => {
    const c = closes[e.idx];
    events.push({
      ...e,
      date: dates[e.idx],
      barsAgo: last - e.idx,
      close: c,
      beyondPct: e.lineValue ? (c - e.lineValue) / Math.abs(e.lineValue) : 0,
      volRatio: volumeRatioAt(bars.volumes, e.idx),
    });
  };

  // Diagonals
  let diagonals: TrendlineResult[] = [];
  if (kinds.has("trendline")) {
    const all = detectTrendlines({ dates, closes, highs, lows }, { ...TrendlinesPanel, ...(opts.trendlineConfig ?? {}) });
    diagonals = selectKeyDiagonals(all, last, { max: opts.maxDiagonals, lookbackBars: lb });
    for (const tl of diagonals) {
      const x = lastCross(closes, (i) => trendlineValueAt(tl, i), tl.i2, lb);
      if (x) push({ kind: "trendline", direction: x.direction, idx: x.idx, label: `${tl.kind === "support" ? "Support" : "Resistance"} trendline`, lineValue: trendlineValueAt(tl, x.idx), strength: clamp01(tl.compositeScore), ref: tl });
    }
  }

  // Horizontal levels. For events, test the strongest levels near price on
  // BOTH sides (a level just broken has flipped sides by now).
  let levels = { support: [] as SRLevel[], resistance: [] as SRLevel[] };
  if (kinds.has("level")) {
    const all = detectSRLevels({ dates, closes, highs, lows }, { ...DEFAULT_SR_CONFIG, enableMA: false, enableFib: false });
    levels = selectKeyLevels(all, lastClose, { perSide: opts.levelsPerSide });
    for (const lv of [...levels.support, ...levels.resistance]) {
      const x = lastCross(closes, () => lv.price, 0, lb);
      if (x) push({ kind: "level", direction: x.direction, idx: x.idx, label: `${x.direction === "up" ? "Resistance" : "Support"} ${lv.price.toFixed(2)}`, lineValue: lv.price, strength: clamp01(lv.compositeScore), ref: lv });
    }
  }

  // Patterns
  let patterns: KeyTechnicals["patterns"] = [];
  if (kinds.has("pattern")) {
    const ohlc = closes.map((c, i) => ({ time: dates[i], open: opens[i], high: highs[i], low: lows[i], close: c }));
    const detected = detectChartPatterns(ohlc as any, {
      sensitivity: opts.patternSensitivity ?? KEY_DEFAULTS.patternSensitivity,
      lookbackBars: 0,
      maxPatterns: 0,
    });
    patterns = selectKeyPatterns(detected, closes, { max: opts.maxPatterns, lookbackBars: lb });
    for (const { pattern, trigger } of patternBreakouts(detected, closes, lb)) {
      if (trigger.idx == null || trigger.direction == null) continue;
      push({ kind: "pattern", direction: trigger.direction, idx: trigger.idx, label: pattern.label, lineValue: pattern.neckline as number, strength: clamp01(pattern.confidence), target: pattern.target ?? null, ref: pattern });
    }
  }

  events.sort((a, b) => a.barsAgo - b.barsAgo || b.strength - a.strength);
  return { diagonals, levels, patterns, events };
}
