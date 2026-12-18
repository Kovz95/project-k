// Thin shim over lib/maEngine — kept so DualMAOptimizer / dualMaSweep / RangeOptimizer
// imports stay stable. Every type routes through the same engine as Charts, so an
// optimizer result plots identically and all 12 MA types are available.
import { MA_TYPES as ENGINE_MA_TYPES, type MaType, type MaOptions } from "@/lib/maEngine";
import { computeMaByType } from "@/lib/engine/charts";

export type MAType = MaType;

export const MA_TYPES: MAType[] = [...ENGINE_MA_TYPES];

/**
 * Computes a moving average of the given type.
 * Returns an array of the same length; leading nulls where insufficient history.
 */
export function computeMA(
  values: number[],
  period: number,
  type: MAType = "SMA",
  opts?: MaOptions
): (number | null)[] {
  if (!values || values.length === 0 || period < 1) return [];
  return computeMaByType(values, period, type, opts);
}
