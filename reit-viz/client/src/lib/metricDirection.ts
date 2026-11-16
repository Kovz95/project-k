// Direction words for an analysis run on a metric (docs/metric-expansion-plan.md §1.3).
//
//   price             → Bullish / Bearish (unchanged)
//   valuation metric  → Cheapening / Richening, oriented by getRerateMetric().lowIsCheap:
//                       a multiple FALLING is cheapening; a yield / cap rate RISING is
//                       cheapening (decision §5.3)
//   anything else     → Rising / Falling
//
// `up` names a rise in the metric, `down` a fall; `upGood` says whether a rise is the
// favourable side for a long (price up, a valuation cheapening), so colours follow
// (null = neutral).
// Not used by any page yet (M1+).
import { isPriceMetric } from "@shared/metricChange";
import { categorizeMetric } from "@/lib/metricCategories";
import { getRerateMetric } from "@/lib/valuationRerate";

export type DirectionKind = "price" | "valuation" | "other";

export interface DirectionWords {
  kind: DirectionKind;
  /** Word for a rise in the metric. */
  up: string;
  /** Word for a fall in the metric. */
  down: string;
  /** A rise is the bullish / cheapening side (green); false for multiples; null when
   *  neither side is favourable by itself (Rising / Falling on other metrics). */
  upGood: boolean | null;
}

/** Same set as MetricPicker's VALUATION_CATEGORIES (multiples + yields). */
const VALUATION = new Set<string>(["Valuation", "Valuation (Bloomberg adj. EPS / EV)", "Yields"]);

/** Valuation multiples, yields and cap rates (the Valuation / Yields picker categories). */
export function isValuationMetric(metric: string): boolean {
  if (isPriceMetric(metric)) return false;
  return VALUATION.has(categorizeMetric(metric)) || /cap\s*rate/i.test(metric);
}

export function directionWords(metric: string | null | undefined): DirectionWords {
  if (isPriceMetric(metric)) return { kind: "price", up: "Bullish", down: "Bearish", upGood: true };
  const m = String(metric);
  if (isValuationMetric(m)) {
    // lowIsCheap (a multiple): falling = cheapening. Else (a yield): rising = cheapening.
    const lowIsCheap = getRerateMetric(m).lowIsCheap;
    return lowIsCheap
      ? { kind: "valuation", up: "Richening", down: "Cheapening", upGood: false }
      : { kind: "valuation", up: "Cheapening", down: "Richening", upGood: true };
  }
  return { kind: "other", up: "Rising", down: "Falling", upGood: null };
}
