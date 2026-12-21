/**
 * Bases — long sideways stretches, on any bar size (docs/bases-indicator.md).
 *
 * A base is a run of at least `minBars` bars whose CLOSES stay in a box that is
 * much shorter than the ground the stock would normally cover in that time:
 *
 *   tightness = box height ÷ (1.596 × σ × √bars)
 *
 * 1.596·σ·√L is the average high-to-low range of a driftless random walk over L
 * bars and σ the stock's own typical bar-to-bar move, so the rule means the same
 * thing on a quiet REIT and a volatile semi, and on hourly, daily, weekly and
 * monthly bars. Two more rules: the box can't be taller than `maxHeightPct`, and
 * a steady climb or slide isn't a base (the fitted drift across the window must
 * stay under half the box height).
 *
 * The walk is causal: every confirmation and break uses only bars up to its own
 * bar (scripts/test-bases.ts re-runs it on truncated history to prove it). One
 * base is open at a time and bases never overlap:
 *   searching → open      the tightest qualifying window ending at this bar
 *   open → broke          a close beyond the box by more than a typical bar's move
 *   broke → open again    price closes back inside soon after without having gone
 *                         further than half the box's height (a failed break); the
 *                         box takes in the excursion when it still qualifies. All
 *                         such trips together can't outlast a tenth of the base
 *
 * Pure + worker-safe (no React / DOM). Everything works on bar indices.
 */
import { KEY_DEFAULTS } from "@/lib/keyTechnicals";
import { inferBarFrequency, resampleToTf, tfIsHigher, type BarFrequency } from "@/lib/macdSrLevels";
import { computeBases as engineBases } from "@/lib/engine/charts";

export type BaseTf = "hourly" | "daily" | "weekly" | "monthly";

/** "Long" per bar size: about 4 weeks of hours, 6 months of days, 1 year of weeks, 2 years of months. */
export const LONG_BASE_BARS: Record<BaseTf, number> = { hourly: 140, daily: 126, weekly: 52, monthly: 24 };

export interface BaseConfig {
  /** Shortest run of bars that counts as a long base. */
  minBars: number;
  /** Tallest box allowed, as a share of the stock's normal range over that many bars. */
  maxTightness: number;
  /** Tallest box allowed in % (top ÷ bottom − 1), whatever the stock's volatility. */
  maxHeightPct: number;
}

export const BASE_DEFAULTS: Omit<BaseConfig, "minBars"> = { maxTightness: 0.5, maxHeightPct: 40 };

export interface PriceBase {
  /** First and last bar inside the base. */
  startIdx: number;
  endIdx: number;
  /** Bar the run first qualified (what you could have known, and when). */
  confirmedIdx: number;
  top: number;
  bottom: number;
  bars: number;
  heightPct: number;
  /** Box height ÷ normal range over the same number of bars (lower = tighter). */
  tightness: number;
  /** "open" = price is still in the box at the last bar. */
  status: "open" | "up" | "down";
  /** Bar of the close that left the box for good (null while open). */
  breakIdx: number | null;
  /** Earlier breaks that came back into the box. */
  failedBreaks: number;
}

/** What was known on the bar it happened: breaks that later failed are in here too. */
export interface BaseEvent {
  idx: number;
  kind: "confirmed" | "up" | "down" | "failed";
  startIdx: number;
  top: number;
  bottom: number;
}

export interface BasesOut {
  bases: PriceBase[];
  events: BaseEvent[];
}

/** E[range] of a driftless Brownian path = √(8/π)·σ·√L. */
const RANGE_K = Math.sqrt(8 / Math.PI);
/** Mean absolute move → σ for a normal variable (less jumpy than a plain standard deviation). */
const MAD_TO_SIGMA = Math.sqrt(Math.PI / 2);
/** Bars behind σ, and the longest window searched for a base's start. */
const VOL_BARS = 500;
const MAX_BARS = 1500;
/** Largest fitted drift across the window, as a share of the box height. */
const MAX_DRIFT = 0.5;
/** A break is final once price is this far beyond the box (share of its height)… */
const FAR_OUT = 0.5;
/** …or its time outside, failed breaks included, reaches this share of the base's length (at least 5 bars). */
const PATIENCE = 0.1;

/** A series with more than this share of its closes not above 0 lives around or below zero: heights are in %, so it
 *  has no bases. */
const BAD_SHARE = 0.02;

export function computeBases(closes: number[], config: Partial<BaseConfig> & { minBars: number }): BasesOut {
  if (closes.filter((c) => !(c > 0)).length > closes.length * BAD_SHARE) return { bases: [], events: [] };
  return walkBases(closes, config);
}

/** What each bar knew about the base, as the alert engine's base_* functions read it (indicator-gaps-plan.md step 5,
 *  `stockalert/indicator/bases.go`): from the walk's events up to the bar, never a box a later failed break widened.
 *  null where computeBases on the bars up to it has nothing for the series around zero. */
export interface BaseReading {
  /** In a base: confirmed, or back inside after a break that failed. */
  open: boolean;
  /** Bars since the base's first bar, this one included (0 outside a base). */
  bars: number;
  /** From the close up to the top and down to the bottom, in % of the close (NaN outside a base or without a close
   *  above 0). Slightly negative when the close is beyond an edge by less than a break. */
  topPct: number;
  bottomPct: number;
  /** 1 on the bar of a break up, -1 down (a break that later fails included), else 0. */
  brk: number;
}

export function baseReadings(closes: number[], config: Partial<BaseConfig> & { minBars: number }): (BaseReading | null)[] {
  const { events } = walkBases(closes, config);
  const out: (BaseReading | null)[] = [];
  let bad = 0, e = 0, open = false, startIdx = 0, top = NaN, bottom = NaN;
  for (let t = 0; t < closes.length; t++) {
    let brk = 0;
    for (; e < events.length && events[e].idx === t; e++) {
      const ev = events[e];
      open = ev.kind === "confirmed" || ev.kind === "failed";
      if (ev.kind === "up") brk = 1;
      else if (ev.kind === "down") brk = -1;
      startIdx = ev.startIdx; top = ev.top; bottom = ev.bottom;
    }
    const c = closes[t];
    if (!(c > 0)) bad++;
    if (bad > (t + 1) * BAD_SHARE) { out.push(null); continue; }
    out.push(open
      ? { open, bars: t - startIdx + 1, topPct: c > 0 ? ((top - c) / c) * 100 : NaN, bottomPct: c > 0 ? ((c - bottom) / c) * 100 : NaN, brk }
      : { open, bars: 0, topPct: NaN, bottomPct: NaN, brk });
  }
  return out;
}

/** The walk itself: what was known on each bar. The rule about series around zero is the callers'. */
function walkBases(closes: number[], config: Partial<BaseConfig> & { minBars: number }): BasesOut {
  const cfg = { ...BASE_DEFAULTS, ...config };
  const minBars = Math.max(10, Math.round(cfg.minBars));
  const maxHeight = Math.log(1 + cfg.maxHeightPct / 100);
  const n = closes.length;
  const bases: PriceBase[] = [];
  const events: BaseEvent[] = [];
  if (n < minBars) return { bases, events };

  // Log closes (a bad print carries the previous close), |move| and regression prefix sums.
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = closes[i] > 0 ? Math.log(closes[i]) : i ? y[i - 1] : 0;
  const cumAbs = new Float64Array(n + 1), cumY = new Float64Array(n + 1), cumXY = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cumAbs[i + 1] = cumAbs[i] + (i ? Math.abs(y[i] - y[i - 1]) : 0);
    cumY[i + 1] = cumY[i] + y[i];
    cumXY[i + 1] = cumXY[i] + i * y[i];
  }
  const sigmaAt = (i: number) => {
    const w = Math.min(VOL_BARS, i);
    return w > 0 ? ((cumAbs[i + 1] - cumAbs[i + 1 - w]) / w) * MAD_TO_SIGMA : 0;
  };
  /** Fitted change from the first to the last bar of [s, e]. */
  const driftOf = (s: number, e: number) => {
    const L = e - s + 1, mx = (s + e) / 2;
    const sxy = cumXY[e + 1] - cumXY[s] - mx * (cumY[e + 1] - cumY[s]);
    return (sxy / ((L * (L * L - 1)) / 12)) * (L - 1);
  };
  /** Tightness of [s, e] with box [lo, hi], or null when it isn't a base. */
  const grade = (s: number, e: number, lo: number, hi: number, sigma: number): number | null => {
    const h = hi - lo;
    if (!(h > 0) || !(sigma > 0) || h > maxHeight) return null;
    const t = h / (RANGE_K * sigma * Math.sqrt(e - s + 1));
    return t <= cfg.maxTightness && Math.abs(driftOf(s, e)) <= MAX_DRIFT * h ? t : null;
  };

  /** `out` = bars spent outside the box in failed breaks so far. */
  interface Open { s: number; lo: number; hi: number; confirmedIdx: number; failed: number; out: number }
  let open: Open | null = null;
  let broke: { base: Open; idx: number; dir: "up" | "down" } | null = null;
  let floor = 0; // a new base can't start before this bar

  const push = (b: Open, endIdx: number, status: PriceBase["status"], breakIdx: number | null) => {
    const bars = endIdx - b.s + 1;
    bases.push({
      startIdx: b.s, endIdx, confirmedIdx: b.confirmedIdx, top: Math.exp(b.hi), bottom: Math.exp(b.lo), bars,
      heightPct: (Math.exp(b.hi - b.lo) - 1) * 100,
      tightness: (b.hi - b.lo) / (RANGE_K * sigmaAt(endIdx) * Math.sqrt(bars)),
      status, breakIdx, failedBreaks: b.failed,
    });
  };
  const note = (idx: number, kind: BaseEvent["kind"], b: Open) =>
    events.push({ idx, kind, startIdx: b.s, top: Math.exp(b.hi), bottom: Math.exp(b.lo) });

  for (let t = minBars - 1; t < n; t++) {
    const sigma = sigmaAt(t);
    if (broke) {
      const b: Open = broke.base;
      if (y[t] <= b.hi && y[t] >= b.lo) {
        let lo = b.lo, hi = b.hi;
        for (let i = broke.idx; i <= t; i++) { if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
        const wider = grade(b.s, t, lo, hi, sigma) != null;
        open = { ...b, ...(wider ? { lo, hi } : {}), failed: b.failed + 1, out: b.out + (t - broke.idx) };
        broke = null;
        note(t, "failed", open);
        continue;
      }
      const away = Math.max(y[t] - b.hi, b.lo - y[t]);
      if (away <= FAR_OUT * (b.hi - b.lo) && b.out + t - broke.idx < Math.max(5, Math.round((broke.idx - b.s) * PATIENCE))) continue;
      push(b, broke.idx - 1, broke.dir, broke.idx);
      floor = broke.idx;
      broke = null;
    }
    if (open) {
      const buf = Math.max(KEY_DEFAULTS.breakPct, sigma);
      const dir = y[t] > open.hi + buf ? "up" : y[t] < open.lo - buf ? "down" : null;
      if (dir) {
        note(t, dir, open);
        broke = { base: open, idx: t, dir };
        open = null;
      }
      continue;
    }
    // Searching: the tightest qualifying window that ends at this bar.
    let lo = Infinity, hi = -Infinity, best: Open | null = null, bestT = Infinity;
    for (let s = t; s >= Math.max(floor, t - MAX_BARS + 1); s--) {
      if (y[s] < lo) lo = y[s];
      if (y[s] > hi) hi = y[s];
      if (hi - lo > maxHeight) break;
      if (t - s + 1 < minBars) continue;
      const g = grade(s, t, lo, hi, sigma);
      if (g != null && g < bestT) { bestT = g; best = { s, lo, hi, confirmedIdx: t, failed: 0, out: 0 }; }
    }
    if (best) { open = best; note(t, "confirmed", best); }
  }
  if (open) push(open, n - 1, "open", null);
  else if (broke) push(broke.base, broke.idx - 1, broke.dir, broke.idx);
  return { bases, events };
}

// ── Any time frame ──────────────────────────────────────────────────────────

/** A base with its time frame and its bars mapped back to the chart's. */
export interface TfBase extends PriceBase {
  tf: BaseTf;
  /** Coarser time frames that see the same base (see mergeSameBase). */
  also?: BaseTf[];
}

/**
 * The same sideways stretch often qualifies on two or three bar sizes. Keep the
 * finest one (its edges and dates are the most exact) and note the others on it.
 * Same = the overlap covers at least 75% of the time the two span together.
 */
export function mergeSameBase(bases: TfBase[]): TfBase[] {
  const rank: Record<BaseTf, number> = { hourly: 0, daily: 1, weekly: 2, monthly: 3 };
  const kept: TfBase[] = [];
  for (const b of [...bases].sort((x, z) => rank[x.tf] - rank[z.tf])) {
    const twin = kept.find((k) => {
      if (k.tf === b.tf) return false;
      const shared = Math.min(k.endIdx, b.endIdx) - Math.max(k.startIdx, b.startIdx) + 1;
      const span = Math.max(k.endIdx, b.endIdx) - Math.min(k.startIdx, b.startIdx) + 1;
      return shared / span >= 0.75;
    });
    if (twin) twin.also = [...(twin.also ?? []), b.tf];
    else kept.push({ ...b });
  }
  return kept;
}

/**
 * Bases on the chart's own bars plus any coarser bar sizes asked for. Coarser bars
 * are closed calendar weeks / months only, so a week in progress can neither make
 * nor break a weekly base. Indices in the result are CHART bars; `bars` stays in
 * the time frame's own bars.
 */
export function computeBasesMtf(
  times: (string | number)[],
  closes: number[],
  tfs: BaseTf[],
  config: Partial<Omit<BaseConfig, "minBars">> & { minBars?: Partial<Record<BaseTf, number>> } = {},
  chartFreq: BarFrequency = inferBarFrequency(times),
): TfBase[] {
  const { minBars, ...rest } = config;
  const out: TfBase[] = [];
  for (const tf of new Set<BaseTf>(tfs)) {
    const cfg = { ...rest, minBars: minBars?.[tf] ?? LONG_BASE_BARS[tf] };
    if (tf === chartFreq) {
      for (const b of engineBases(closes, cfg).bases) out.push({ ...b, tf });
      continue;
    }
    if (tf === "hourly" || !tfIsHigher(tf, chartFreq)) continue;
    const h = resampleToTf(times, { highs: closes, lows: closes, closes }, tf);
    const done = h.ranges.length - 1; // the last bucket may still be trading
    for (const b of engineBases(h.closes.slice(0, done), cfg).bases) {
      out.push({
        ...b, tf,
        startIdx: h.ranges[b.startIdx].first,
        // An open base runs on into the period still trading.
        endIdx: b.status === "open" ? closes.length - 1 : h.ranges[b.endIdx].last,
        confirmedIdx: h.ranges[b.confirmedIdx].last,
        breakIdx: b.breakIdx == null ? null : h.ranges[b.breakIdx].last,
      });
    }
  }
  return out;
}

/** What was known about each time frame's base, in chart bars (`fromIdx` = first bar you could know it). */
export interface BaseTimeline {
  tf: BaseTf;
  states: { fromIdx: number; startIdx: number; top: number; bottom: number; open: boolean }[];
  /** The chart bar each of the time frame's closes is known from (a week or month once the next one's first bar
   *  exists), and how many of its closes up to each are not above 0: computeBases' rule for a series around zero,
   *  read as of each bar. */
  knownAt: number[];
  bad: number[];
}

/** One pass over the history, then `openBasesAt` reads any past bar without recomputing. Each bar reads what the
 *  bars up to it give: the walk is causal, and the rule for a series around zero is applied as of the bar (it read
 *  the whole series until 2026-12-20, so a later run of bad closes erased earlier bases). */
export function baseTimeline(times: (string | number)[], closes: number[], tfs: BaseTf[], chartFreq: BarFrequency = inferBarFrequency(times)): BaseTimeline[] {
  const out: BaseTimeline[] = [];
  for (const tf of new Set<BaseTf>(tfs)) {
    if (tf !== chartFreq && (tf === "hourly" || !tfIsHigher(tf, chartFreq))) continue;
    const h = tf === chartFreq || tf === "hourly" ? null : resampleToTf(times, { highs: closes, lows: closes, closes }, tf);
    const own = h ? h.closes.slice(0, h.ranges.length - 1) : closes;
    const { events } = walkBases(own, { minBars: LONG_BASE_BARS[tf] });
    let bad = 0;
    out.push({
      tf,
      states: events.map((e) => ({
        // A week or month is known once the next one's first bar exists.
        fromIdx: h ? h.ranges[e.idx].last + 1 : e.idx,
        startIdx: h ? h.ranges[e.startIdx].first : e.startIdx,
        top: e.top, bottom: e.bottom, open: e.kind === "confirmed" || e.kind === "failed",
      })),
      knownAt: own.map((_, k) => (h ? h.ranges[k].last + 1 : k)),
      bad: own.map((c) => (bad += c > 0 ? 0 : 1)),
    });
  }
  return out;
}

/** Bases price was inside as of chart bar `m`, the same stretch on two time frames counted once. A time frame whose
 *  closes known at `m` are more than 2% not above 0 has none (computeBases' rule on those closes). */
export function openBasesAt(line: BaseTimeline[], m: number): { tf: BaseTf; startIdx: number; top: number; bottom: number }[] {
  const open = line.flatMap(({ tf, states, knownAt, bad }) => {
    // k = how many closes are known at m (knownAt rises).
    let k = 0, hi = knownAt.length;
    while (k < hi) { const mid = (k + hi) >> 1; if (knownAt[mid] <= m) k = mid + 1; else hi = mid; }
    if (k > 0 && bad[k - 1] > k * BAD_SHARE) return [];
    let at = -1;
    for (let i = 0; i < states.length && states[i].fromIdx <= m; i++) at = i;
    const x = states[at];
    return x?.open ? [{ tf, startIdx: x.startIdx, endIdx: m, top: x.top, bottom: x.bottom }] : [];
  });
  return mergeSameBase(open as unknown as TfBase[]);
}
