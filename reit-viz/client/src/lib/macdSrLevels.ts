// ─────────────────────────────────────────────────────────────────────────
// MACD Support & Resistance levels — port of ChartPrime's "MACD Support and
// Resistance MTF" (Pine v6, MPL-2.0; copy in docs/chartprime-macd-sr-mtf.pine,
// plan in docs/macd-sr-mtf-plan.md).
//
// Semantics (kept faithful):
//  • MACD = MA(src, fast) − MA(src, slow), signal = MA(MACD, signal); each MA is
//    EMA or SMA (Pine's `ta.ema` seeds with the SMA of the first `len` values,
//    which is what `ema()` below does).
//  • A cross DOWN adds a RESISTANCE level at highest(high, 6) anchored at the
//    bar of that high; a cross UP adds a SUPPORT level at lowest(low, 6)
//    anchored at the bar of that low.
//  • At most `maxLevels` levels per timeframe — the oldest is evicted.
//  • A level is REMOVED the first later bar whose WICK trades through it
//    (support: low < level; resistance: high > level). `breakRule: "close"` is
//    the app-style alternative (close through the level).
//  • Higher timeframes use CLOSED bars only: a level from a cross on HTF bar j
//    becomes active on the first chart bar AFTER bar j closes, and is then
//    tested against chart-TF highs/lows every chart bar (Pine `processTF`).
//
// Pure + worker-safe (no React / DOM). Everything works on bar INDICES; the
// chart-time mapping is the caller's (the registry render fns use bars[i].time).
// ─────────────────────────────────────────────────────────────────────────

export type MacdMaType = "EMA" | "SMA";
export type MacdSrTf = "chart" | "daily" | "weekly" | "monthly";
export type MacdSrBreakRule = "wick" | "close";

export interface MacdSrConfig {
  fast: number;
  slow: number;
  signal: number;
  oscMa: MacdMaType;
  sigMa: MacdMaType;
  /** Bars of the swing window the level price is taken from (Pine hard-codes 6). */
  swing: number;
  /** Max simultaneous levels per timeframe (oldest evicted). */
  maxLevels: number;
  breakRule: MacdSrBreakRule;
}

export const MACD_SR_DEFAULTS: MacdSrConfig = {
  fast: 12,
  slow: 26,
  signal: 9,
  oscMa: "EMA",
  sigMa: "EMA",
  swing: 6,
  maxLevels: 20,
  breakRule: "wick",
};

export function normalizeMacdSrConfig(cfg?: Partial<MacdSrConfig> | null): MacdSrConfig {
  const c = { ...MACD_SR_DEFAULTS, ...(cfg ?? {}) };
  const int = (v: number, lo: number, hi: number, d: number) =>
    Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
  return {
    fast: int(c.fast, 1, 500, 12),
    slow: int(c.slow, 1, 1000, 26),
    signal: int(c.signal, 1, 200, 9),
    oscMa: c.oscMa === "SMA" ? "SMA" : "EMA",
    sigMa: c.sigMa === "SMA" ? "SMA" : "EMA",
    swing: int(c.swing, 1, 200, 6),
    maxLevels: int(c.maxLevels, 1, 200, 20),
    breakRule: c.breakRule === "close" ? "close" : "wick",
  };
}

export interface MacdSrBars {
  highs: number[];
  lows: number[];
  closes: number[];
}

export interface MacdSrLevel {
  side: "support" | "resistance";
  price: number;
  /** Bar of the swing extreme the level was taken from (Pine hiT / loT). */
  anchorIdx: number;
  /** First bar the level is active (chart TF: the cross bar; HTF: the first
   *  chart bar after the HTF bar that crossed closed). */
  createdIdx: number;
  /** Bar the level stopped existing (null = still live at the last bar). */
  endIdx: number | null;
  endReason: "break" | "evict" | null;
  tf: MacdSrTf;
}

export interface MacdSrBreak {
  idx: number;
  /** support removed → "down", resistance removed → "up". */
  direction: "up" | "down";
  level: MacdSrLevel;
}

export interface MacdSrCross {
  idx: number;
  dir: "up" | "down";
}

export interface MacdSrOut {
  tf: MacdSrTf;
  /** NaN-padded, aligned to the bars the MACD ran on (chart bars for tf
   *  "chart", the resampled HTF bars otherwise — see `htfBars`). */
  macd: number[];
  signal: number[];
  crosses: MacdSrCross[];
  /** Levels alive at the last bar, oldest first. */
  live: MacdSrLevel[];
  /** Every level ever created (chart-bar indices), creation order. */
  history: MacdSrLevel[];
  /** Level removals by price (chart-bar indices), chronological. */
  breaks: MacdSrBreak[];
  /** HTF only: the resampled bars + which chart bars each covers. */
  htfBars?: { first: number; last: number }[];
}

// ── MA helpers (NaN-padded, aligned to the input) ─────────────────────────

function sma(src: number[], len: number): number[] {
  const out = new Array<number>(src.length).fill(NaN);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (Number.isFinite(v)) { sum += v; cnt++; }
    const drop = i - len;
    if (drop >= 0 && Number.isFinite(src[drop])) { sum -= src[drop]; cnt--; }
    if (i >= len - 1 && cnt === len) out[i] = sum / len;
  }
  return out;
}

function ema(src: number[], len: number): number[] {
  const out = new Array<number>(src.length).fill(NaN);
  const k = 2 / (len + 1);
  let prev = NaN;
  let seedSum = 0;
  let seedCnt = 0;
  let start = -1;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!Number.isFinite(v)) { continue; }
    if (start < 0) start = i;
    if (!Number.isFinite(prev)) {
      seedSum += v;
      seedCnt++;
      if (seedCnt === len) { prev = seedSum / len; out[i] = prev; }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

const ma = (src: number[], len: number, type: MacdMaType) => (type === "SMA" ? sma(src, len) : ema(src, len));

/** MACD + signal + Pine-style crossover / crossunder events on any close series. */
export function macdCrosses(closes: number[], cfg: MacdSrConfig): { macd: number[]; signal: number[]; crosses: MacdSrCross[] } {
  const fastMa = ma(closes, cfg.fast, cfg.oscMa);
  const slowMa = ma(closes, cfg.slow, cfg.oscMa);
  const macd = closes.map((_, i) => (Number.isFinite(fastMa[i]) && Number.isFinite(slowMa[i]) ? fastMa[i] - slowMa[i] : NaN));
  const signal = ma(macd, cfg.signal, cfg.sigMa);
  const crosses: MacdSrCross[] = [];
  for (let i = 1; i < closes.length; i++) {
    const m = macd[i], s = signal[i], pm = macd[i - 1], ps = signal[i - 1];
    if (!Number.isFinite(m) || !Number.isFinite(s) || !Number.isFinite(pm) || !Number.isFinite(ps)) continue;
    // ta.crossover: m > s now and m <= s on the previous bar (mirror for under).
    if (m > s && pm <= ps) crosses.push({ idx: i, dir: "up" });
    else if (m < s && pm >= ps) crosses.push({ idx: i, dir: "down" });
  }
  return { macd, signal, crosses };
}

/** Index of the highest high / lowest low in bars (i − swing + 1 .. i); the
 *  most recent bar wins ties. null when fewer than `swing` bars exist. */
function swingExtreme(vals: number[], i: number, swing: number, want: "max" | "min"): number | null {
  if (i < swing - 1) return null;
  let best = -1;
  for (let k = i; k > i - swing; k--) {
    const v = vals[k];
    if (!Number.isFinite(v)) continue;
    if (best < 0 || (want === "max" ? v > vals[best] : v < vals[best])) best = k;
  }
  return best < 0 ? null : best;
}

interface LevelSeed {
  createdIdx: number;
  side: "support" | "resistance";
  price: number;
  anchorIdx: number;
  tf: MacdSrTf;
}

/** Pine `processTF` over chart bars: add seeds on their creation bar, cap at
 *  maxLevels, remove levels price trades through. */
function buildLevels(bars: MacdSrBars, seeds: LevelSeed[], cfg: MacdSrConfig): Pick<MacdSrOut, "live" | "history" | "breaks"> {
  const n = bars.closes.length;
  const history: MacdSrLevel[] = [];
  const breaks: MacdSrBreak[] = [];
  const live: MacdSrLevel[] = [];
  const sorted = [...seeds].sort((a, b) => a.createdIdx - b.createdIdx);
  let si = 0;
  for (let i = 0; i < n; i++) {
    // Add every level created on this bar (Pine adds dn first, then up).
    while (si < sorted.length && sorted[si].createdIdx === i) {
      const s = sorted[si++];
      const lv: MacdSrLevel = { side: s.side, price: s.price, anchorIdx: s.anchorIdx, createdIdx: i, endIdx: null, endReason: null, tf: s.tf };
      history.push(lv);
      live.push(lv);
    }
    while (live.length > cfg.maxLevels) {
      const old = live.shift()!;
      old.endIdx = i;
      old.endReason = "evict";
    }
    if (!live.length) continue;
    const hi = bars.highs[i], lo = bars.lows[i], c = bars.closes[i];
    for (let k = live.length - 1; k >= 0; k--) {
      const lv = live[k];
      if (i <= lv.anchorIdx) continue;
      const broken =
        cfg.breakRule === "close"
          ? (lv.side === "support" ? c < lv.price : c > lv.price)
          : (lv.side === "support" ? lo < lv.price : hi > lv.price);
      if (!broken) continue;
      live.splice(k, 1);
      lv.endIdx = i;
      lv.endReason = "break";
      breaks.push({ idx: i, direction: lv.side === "support" ? "down" : "up", level: lv });
    }
  }
  breaks.sort((a, b) => a.idx - b.idx);
  return { live, history, breaks };
}

/** Single-timeframe engine (the Pine `tf1` set) on the chart's own bars. */
export function computeMacdSr(bars: MacdSrBars, cfg?: Partial<MacdSrConfig> | null, tf: MacdSrTf = "chart"): MacdSrOut {
  const c = normalizeMacdSrConfig(cfg);
  const n = bars.closes.length;
  const { macd, signal, crosses } = macdCrosses(bars.closes, c);
  const seeds: LevelSeed[] = [];
  for (const x of crosses) {
    if (x.dir === "down") {
      const a = swingExtreme(bars.highs, x.idx, c.swing, "max");
      if (a != null) seeds.push({ createdIdx: x.idx, side: "resistance", price: bars.highs[a], anchorIdx: a, tf });
    } else {
      const a = swingExtreme(bars.lows, x.idx, c.swing, "min");
      if (a != null) seeds.push({ createdIdx: x.idx, side: "support", price: bars.lows[a], anchorIdx: a, tf });
    }
  }
  const built = n ? buildLevels(bars, seeds, c) : { live: [], history: [], breaks: [] };
  return { tf, macd, signal, crosses, ...built };
}

// ── Multi-timeframe ────────────────────────────────────────────────────────

export type BarFrequency = "hourly" | "daily" | "weekly" | "monthly";
const TF_RANK: Record<BarFrequency | MacdSrTf, number> = { hourly: 0, chart: 0, daily: 1, weekly: 2, monthly: 3 };

/** Calendar date ("YYYY-MM-DD") of a bar time: date strings pass through,
 *  epoch seconds (hourly charts, number or numeric string) are converted. */
export function barDate(time: string | number): string {
  if (typeof time === "number" || /^\d{9,}$/.test(time)) {
    const ts = typeof time === "number" ? time : Number(time);
    return new Date(ts * 1000).toISOString().slice(0, 10);
  }
  return time.slice(0, 10);
}

/** Infer the bar frequency from the time axis (median spacing). */
export function inferBarFrequency(times: (string | number)[]): BarFrequency {
  if (!times.length) return "daily";
  const t0 = times[0];
  if (typeof t0 === "number" || /^\d{9,}$/.test(String(t0))) return "hourly";
  const gaps: number[] = [];
  for (let i = 1; i < Math.min(times.length, 60); i++) {
    const a = Date.parse(String(times[i - 1]).slice(0, 10) + "T00:00:00Z");
    const b = Date.parse(String(times[i]).slice(0, 10) + "T00:00:00Z");
    if (Number.isFinite(a) && Number.isFinite(b)) gaps.push((b - a) / 86400000);
  }
  if (!gaps.length) return "daily";
  gaps.sort((a, b) => a - b);
  const med = gaps[Math.floor(gaps.length / 2)];
  return med <= 1.6 ? "daily" : med <= 10 ? "weekly" : "monthly";
}

function periodKeyOf(date: string, tf: Exclude<MacdSrTf, "chart">): string {
  if (tf === "daily") return date;
  if (tf === "monthly") return date.slice(0, 7);
  const d = new Date(date + "T00:00:00Z");
  const day = (d.getUTCDay() + 6) % 7; // Mon = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export interface HtfBucket extends MacdSrBars {
  /** Chart-bar index range each HTF bar covers. */
  ranges: { first: number; last: number }[];
}

/** Resample chart bars into HTF bars (open-to-close buckets by calendar period). */
export function resampleToTf(times: (string | number)[], bars: MacdSrBars, tf: Exclude<MacdSrTf, "chart">): HtfBucket {
  const highs: number[] = [], lows: number[] = [], closes: number[] = [];
  const ranges: { first: number; last: number }[] = [];
  let key = "";
  for (let i = 0; i < times.length; i++) {
    const k = periodKeyOf(barDate(times[i]), tf);
    if (k !== key) {
      key = k;
      highs.push(bars.highs[i]); lows.push(bars.lows[i]); closes.push(bars.closes[i]);
      ranges.push({ first: i, last: i });
    } else {
      const j = highs.length - 1;
      highs[j] = Math.max(highs[j], bars.highs[i]);
      lows[j] = Math.min(lows[j], bars.lows[i]);
      closes[j] = bars.closes[i];
      ranges[j].last = i;
    }
  }
  return { highs, lows, closes, ranges };
}

/** True when `tf` is coarser than the chart's bar frequency (the Pine script
 *  refuses finer/equal timeframes with a runtime error; we just skip them). */
export function tfIsHigher(tf: MacdSrTf, chartFreq: BarFrequency): boolean {
  return tf !== "chart" && TF_RANK[tf] > TF_RANK[chartFreq];
}

/**
 * Higher-timeframe set: MACD + crosses on the resampled bars; a cross on HTF
 * bar j seeds a level that activates on chart bar `ranges[j].last + 1` (the
 * first bar after the HTF bar closes — Pine's `[1]` + `lookahead_on`), priced
 * at the HTF swing extreme and anchored at the FIRST chart bar of the extreme's
 * HTF bar (Pine draws from that bar's open time). Removal is then tested on
 * chart-TF highs/lows every chart bar. A cross on the still-open last HTF bar
 * is not active yet and is not emitted.
 */
export function computeMacdSrHtf(times: (string | number)[], bars: MacdSrBars, tf: Exclude<MacdSrTf, "chart">, cfg?: Partial<MacdSrConfig> | null): MacdSrOut {
  const c = normalizeMacdSrConfig(cfg);
  const n = bars.closes.length;
  const h = resampleToTf(times, bars, tf);
  const { macd, signal, crosses } = macdCrosses(h.closes, c);
  const seeds: LevelSeed[] = [];
  for (const x of crosses) {
    const createdIdx = h.ranges[x.idx].last + 1;
    if (createdIdx > n - 1) continue; // HTF bar still open → not confirmed
    if (x.dir === "down") {
      const a = swingExtreme(h.highs, x.idx, c.swing, "max");
      if (a != null) seeds.push({ createdIdx, side: "resistance", price: h.highs[a], anchorIdx: h.ranges[a].first, tf });
    } else {
      const a = swingExtreme(h.lows, x.idx, c.swing, "min");
      if (a != null) seeds.push({ createdIdx, side: "support", price: h.lows[a], anchorIdx: h.ranges[a].first, tf });
    }
  }
  const built = n ? buildLevels(bars, seeds, c) : { live: [], history: [], breaks: [] };
  return { tf, macd, signal, crosses: crosses.map((x) => ({ idx: h.ranges[x.idx].last, dir: x.dir })), ...built, htfBars: h.ranges };
}

/** All requested sets at once; timeframes not coarser than the chart are skipped. */
export function computeMacdSrMtf(
  times: (string | number)[],
  bars: MacdSrBars,
  cfg: Partial<MacdSrConfig> | null | undefined,
  tfs: Exclude<MacdSrTf, "chart">[],
  chartFreq: BarFrequency = inferBarFrequency(times),
): MacdSrOut[] {
  const out: MacdSrOut[] = [];
  const seen = new Set<string>();
  for (const tf of tfs) {
    if (seen.has(tf) || !tfIsHigher(tf, chartFreq)) continue;
    seen.add(tf);
    out.push(computeMacdSrHtf(times, bars, tf, cfg));
  }
  return out;
}

// ── Replay helpers ─────────────────────────────────────────────────────────

/** Levels alive as of bar `idx` (created on or before it, not yet removed). */
export function macdSrLevelsAt(out: Pick<MacdSrOut, "history">, idx: number): MacdSrLevel[] {
  return out.history.filter((l) => l.createdIdx <= idx && (l.endIdx == null || l.endIdx > idx));
}

/** Break events in (idx − lookback, lastIdx], most recent first. */
export function macdSrRecentBreaks(out: Pick<MacdSrOut, "breaks">, lastIdx: number, lookbackBars: number): MacdSrBreak[] {
  const from = lastIdx - Math.max(1, Math.floor(lookbackBars));
  return out.breaks.filter((b) => b.idx > from && b.idx <= lastIdx).sort((a, b) => b.idx - a.idx);
}

/** 0..1 ranking strength: longer-held levels score higher (saturates at 60 bars). */
export function macdSrLevelStrength(level: MacdSrLevel, atIdx: number): number {
  const age = Math.max(0, atIdx - level.createdIdx);
  return Math.min(1, 0.5 + 0.5 * Math.min(1, age / 60));
}

export const MACD_SR_TF_LABEL: Record<MacdSrTf, string> = { chart: "", daily: "D", weekly: "W", monthly: "M" };
