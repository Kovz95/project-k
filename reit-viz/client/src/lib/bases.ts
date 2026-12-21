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
 * The walk is the alert engine's (bases, stockalert/indicator/bases.go, through
 * lib/engine/charts.computeBases: one-indicator-library step 8 part 2), which the
 * engine's base_* and Major Levels' base edges read too. It is causal: every
 * confirmation and break uses only bars up to its own bar (scripts/test-bases.ts
 * re-runs it on truncated history to prove it). A series with more than 2% of
 * its closes not above 0 has no bases (heights are in %). One base is open at a
 * time and bases never overlap:
 *   searching → open      the tightest qualifying window ending at this bar
 *   open → broke          a close beyond the box by more than a typical bar's move
 *   broke → open again    price closes back inside soon after without having gone
 *                         further than half the box's height (a failed break); the
 *                         box takes in the excursion when it still qualifies. All
 *                         such trips together can't outlast a tenth of the base
 *
 * This module keeps the settings, the types, and the reading on several bar sizes.
 * Pure + worker-safe (no React / DOM). Everything works on bar indices.
 */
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
