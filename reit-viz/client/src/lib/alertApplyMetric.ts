// Which metric a page should run on when it is opened from an alert
// (docs/metric-expansion-plan.md M1 known gap: opening Performance from a metric
// seasonal alert landed on price). Pure, so scripts/test-open-gaps-2026-11.ts can
// test it without React.
//
// Sources, first hit wins:
//   1. the alert's reopen config: { metric, changeMode } (saved by alerts made
//      after 2026-11-17)
//   2. the alert's nightly spec: { metric, change } (every metric alert since M1
//      carries this, so older alerts reopen on their metric too)
// Absent metric = price ("close", changeMode undefined), so price alerts reopen
// exactly as before.
import { normalizeMetricParam, parseChangeParam, type ChangeMode } from "@shared/metricChange";

export interface AlertMetric {
  /** "close" = price. */
  metric: string;
  /** undefined = the metric's default change rule. */
  changeMode: ChangeMode | undefined;
}

/** The small part of an alert spec the reopen needs (specs can hold thousands of rows,
 *  so the whole spec never goes into sessionStorage). Undefined when the spec has no metric. */
export function alertSpecMetricHint(spec: unknown): { metric: string; change?: ChangeMode } | undefined {
  if (!spec || typeof spec !== "object") return undefined;
  const s = spec as Record<string, unknown>;
  const metric = normalizeMetricParam(s.metric);
  if (metric === "close") return undefined;
  const change = parseChangeParam(s.change ?? s.changeMode);
  return change ? { metric, change } : { metric };
}

export function alertMetricOf(config: unknown, specHint?: unknown): AlertMetric {
  const c = config && typeof config === "object" ? (config as Record<string, unknown>) : {};
  const cm = normalizeMetricParam(c.metric);
  if (cm !== "close") return { metric: cm, changeMode: parseChangeParam(c.changeMode) };
  const h = alertSpecMetricHint(specHint);
  if (h) return { metric: h.metric, changeMode: h.change };
  return { metric: "close", changeMode: undefined };
}
