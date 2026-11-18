// Analogs outcome on a metric (docs/metric-expansion-partial-plan.md P10): what the forward
// statistics measure, and how to write them. Price (unit "%") formats exactly as before.
import type { ChangeUnitLabel } from "@shared/metricChange";
import { fmtChange } from "@/lib/metricView";
import type { OutcomeChange } from "@/lib/analogEngine";

/** A metric outcome: its forward change replaces the price return. Absent = price. */
export interface AnalogOutcome {
  metric: string;
  /** "P/FFO FY2 (% change)" — from metricView().label. */
  label: string;
  unit: ChangeUnitLabel;
  change: OutcomeChange;
}

/** Header unit of a forward change: "%" (price, or a metric in % mode), "bp", "pp", or "Δ" for a
 *  level change in the metric's own units. */
export const outUnit = (u: ChangeUnitLabel = "%"): string => (u === "%" ? "%" : u === "" ? "Δ" : u);

/** Header unit of a DIFFERENCE of two changes (vs normal, halves, regime gap): "pp" for %. */
export const diffUnit = (u: ChangeUnitLabel = "%"): string => (u === "%" ? "pp" : outUnit(u));

/** "+1.2%" on price (byte-identical to the old formatter); "+12bp" / "+0.12" on a metric. */
export function fmtOutcome(v: number | null | undefined, u: ChangeUnitLabel = "%", d = 1): string {
  if (u === "%") return v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`;
  return fmtChange(v, u, d + 1);
}
