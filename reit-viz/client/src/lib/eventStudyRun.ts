// Event Lab › Event Study: one study run (conditions → hits → forward stats), moved out of
// pages/eventlab/StudyFamily.tsx so the tests can drive it (docs/metric-expansion-plan.md M4).
//
// Price (no `outcome`, no metric condition) is the old computeStudy line for line: the bundle
// is resampled, conditions are evaluated on it, and runEventStudy measures % returns on the
// same closes. Two optional additions:
//   • Metric conditions (eventSources type "metric"): the trigger metric's own points are
//     carried onto the (resampled) bars as of their dates — never earlier — and the density
//     gate refuses z / σ conditions on sparse series for this name.
//   • A metric OUTCOME: the hits still come from the trigger bundle, but the forward changes
//     are measured on the outcome metric carried onto the same bars, in its change unit
//     (% change, or level change × the CLIENT spec's scale: bp of a yield = ×100, because
//     getMetricSeries hands decimal-percent metrics over ×100).
import { carryForwardOntoDates, type ChangeMode, type ChangeUnitLabel } from "@shared/metricChange";
import {
  runEventStudy, emptyStudyResult, resampleEventBundle, HORIZONS_BY_BAR_MODE, EXTREME_WINDOW_BY_BAR_MODE,
  type EventBundle, type StudyResult, type StudyBarMode,
} from "@/lib/eventStudy";
import {
  combineConditions, metricCondParams, metricConditionGate,
  type StudyCondition, type CalendarDates,
} from "@/lib/eventSources";
import { forwardFillOnDates } from "@/lib/guidanceMetrics";
import { printOrdinalsOnDates, printsKey } from "@/lib/fundamentalSignals";
import { maxStaleBars } from "@shared/derivedMetrics";

/** Sparse fundamental prints per series key (lib/eventSources fundSeriesKey) —
 *  forward-filled onto the (possibly resampled) bar axis inside computeStudy,
 *  so coarse bar modes stay correct. */
export type FundPts = Record<string, { time: string; value: number }[]>;
/** Raw points per trigger metric (metric condition), keyed by metric name. */
export type MetricPts = Record<string, { time: string; value: number }[]>;

/** The outcome a study measures. Absent / price = % returns on the trigger closes. */
export interface StudyOutcome {
  /** A metric name (never "close": price has no outcome object). */
  metric: string;
  mode: ChangeMode;
  /** Client change-spec scale for level mode (bp of a ×100 yield = 100). */
  scale: number;
  unit: ChangeUnitLabel;
}

export interface StudyRunExtras {
  /** Trigger-metric points (metric conditions). */
  metricPts?: MetricPts | null;
  /** Level scale per trigger metric for σ-move conditions (undefined = % change). */
  metricLevel?: Record<string, number | undefined>;
  /** Outcome metric + its points (null points = the name has no series). */
  outcome?: StudyOutcome | null;
  outcomePts?: { time: string; value: number }[] | null;
}

export type StudyRunResult = StudyResult & {
  /** Metric-condition reasons the density gate gave for this name (no events from them). */
  mcBlocked?: string[];
  /** The study measured a metric outcome but the name has no series for it. */
  noOutcome?: boolean;
  /** Refused before running (e.g. a gap trigger with a metric outcome). */
  refused?: string;
};

/** Conditions that need price OPENS — refused when the outcome is a metric. */
export function metricOutcomeRefusal(conditions: StudyCondition[], outcome: StudyOutcome | null | undefined): string | null {
  if (!outcome) return null;
  return conditions.some((c) => c?.type === "gap")
    ? `The opening-gap trigger needs price opens, so it is off while the outcome is ${outcome.metric}. Remove it or set the outcome back to Price.`
    : null;
}

export function computeStudy(
  bundle: EventBundle,
  conditions: StudyCondition[],
  combinator: "AND" | "OR",
  calendar: CalendarDates | null,
  barMode: StudyBarMode = "daily",
  fundPts: FundPts | null = null,
  extras?: StudyRunExtras,
): StudyRunResult {
  const validConds = conditions.filter(Boolean);
  const horizons = HORIZONS_BY_BAR_MODE[barMode];
  if (validConds.length === 0) return emptyStudyResult(horizons);
  const outcome = extras?.outcome ?? null;
  const refused = metricOutcomeRefusal(validConds, outcome);
  if (refused) return { ...emptyStudyResult(horizons), refused };
  if (outcome && !(extras?.outcomePts && extras.outcomePts.length)) return { ...emptyStudyResult(horizons), noOutcome: true };
  // Coarse bar modes resample to period-end bars BEFORE condition evaluation,
  // so conditions AND horizons are bar-denominated (a 2σ weekly move, +3
  // months forward). Calendar dates map onto the containing coarse bar.
  const b = resampleEventBundle(bundle, barMode);
  // Each print series travels with its print-ordinal companion, so two
  // consecutive equal prints still count as two events.
  const fundSeries = fundPts
    ? Object.fromEntries(
        Object.entries(fundPts).flatMap(([k, pts]) => [
          [k, forwardFillOnDates(pts ?? [], b.dates)],
          [printsKey(k), printOrdinalsOnDates(pts ?? [], b.dates)],
        ]),
      )
    : undefined;
  // Metric conditions: the gate runs on the metric's own points; the series is carried
  // onto the bars as of each point's date.
  let metricSeries: Record<string, { values: (number | null)[]; level?: number }> | undefined;
  let metricBlocked: Set<string> | undefined;
  const mcBlocked: string[] = [];
  const mcConds = validConds.filter((c) => c.type === "metric");
  if (mcConds.length) {
    metricSeries = {};
    metricBlocked = new Set();
    for (const c of mcConds) {
      const m = metricCondParams(c).metric;
      const pts = extras?.metricPts?.[m] ?? [];
      const gate = metricConditionGate(c, pts);
      if (gate.verdict === "block") { metricBlocked.add(c.id); mcBlocked.push(`${m}: ${gate.reason}`); continue; }
      if (!metricSeries[m]) {
        const lvl = extras?.metricLevel?.[m];
        metricSeries[m] = { values: carryForwardOntoDates(pts, b.dates, maxStaleBars(m, barMode)), ...(lvl != null ? { level: lvl } : {}) };
      }
    }
  }
  const hits = combineConditions(validConds, b, combinator, calendar, {
    extremeWindow: EXTREME_WINDOW_BY_BAR_MODE[barMode],
    fundSeries,
    ...(metricSeries ? { metricSeries, metricBlocked } : {}),
  });
  let res: StudyRunResult;
  if (outcome) {
    // Same bars, same hits; forward changes on the outcome metric (as of each bar).
    const ob: EventBundle = { dates: b.dates, closes: carryForwardOntoDates(extras!.outcomePts!, b.dates, maxStaleBars(outcome.metric, barMode)) };
    res = runEventStudy(ob, hits, outcome.mode === "level" ? { horizons, level: outcome.scale } : { horizons });
  } else {
    res = runEventStudy(b, hits, { horizons });
  }
  if (mcBlocked.length) res.mcBlocked = mcBlocked;
  return res;
}
