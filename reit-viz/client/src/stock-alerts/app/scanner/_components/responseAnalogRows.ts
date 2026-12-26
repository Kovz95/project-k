// Indicator Response's past legs (the Scanner's result dialog, ResponseAnalogPanel), its rules moved as they stood out
// of the components so the connector's condition_history (server/mcp/siteTools.ts) reads the legs as the page shows
// them: which condition stands for all, the table's order, the leg's direction and whether there are enough legs to rank
// it. Pure: types only from the action.
import type { AnalogLegData, ResponseAnalogsData } from "@/stock-alerts/actions/scanner-actions";

/** True when a serialized condition uses an ind_response_* / ind_leg_* operand. */
export function isResponseAnalogCondition(condition: string): boolean {
  return /\bind_(response_pctile|response_ratio|leg_price_pct|leg_move|leg_bars|leg_dir|leg_analogs)\s*\(/i.test(
    condition
  );
}

/** The condition the dialog explains: all such operands in one scan share one input, so the first is representative. */
export const analogConditionOf = (conditions: readonly string[]): string | null => conditions.find(isResponseAnalogCondition) ?? null;

export type AnalogRow =
  | { kind: "analog"; index: number; leg: AnalogLegData; response: number }
  | { kind: "current"; response: number };

/** The table's rows: every past leg and the current one, weakest response first (the order the percentile ranks by). */
export function analogRows(data: ResponseAnalogsData | null): AnalogRow[] {
  if (!data) return [];
  const out: AnalogRow[] = data.analogs.map((leg, index) => ({
    kind: "analog",
    index,
    leg,
    response: leg.responsePct,
  }));
  if (data.pricePct != null) out.push({ kind: "current", response: data.pricePct });
  // Weakest response first: that is the order the percentile ranks by.
  out.sort((a, b) => a.response - b.response);
  return out;
}

/** The leg's direction in the panel's word, and whether there are legs enough to rank it (else percentile and ratio are blank). */
export const legDirection = (data: ResponseAnalogsData): "up" | "down" | "no" => (data.direction > 0 ? "up" : data.direction < 0 ? "down" : "no");
export const enoughAnalogs = (data: ResponseAnalogsData): boolean => data.analogs.length >= data.minAnalogs;
