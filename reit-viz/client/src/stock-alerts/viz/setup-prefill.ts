// A Setups row → Add Alert pre-fill: every leg the alert engine answers the
// same way (viz/condition-bridge.ts), one group per timeframe, "Alert once per
// setup" on, and a note naming what couldn't be carried and why.

import { setupLegsToAlert, type CarriedCondition, type LeftOut, type SetupLeg } from "./condition-bridge";
import type { AlertCondition, AlertPrefill } from "./create-alert";

/** A carried condition as an Add Alert entry. */
export const carriedEntry = (c: CarriedCondition): AlertCondition => ({
  category: "expression",
  type: "expression",
  params: { expression: c.expression, expressionLabel: c.label },
});

/** "Not carried over: Stretched above MA(50) (daily), because …". Empty when nothing was left out. */
export const leftOutNote = (list: LeftOut[]): string =>
  list.length ? `Not carried over: ${list.map((l) => `${l.label}, because ${l.reason}`).join("; ")}.` : "";

/** The pre-fill for a set of Setups legs on one symbol ("A/B" for a pair). */
export function setupAlertPrefill(symbol: string, legs: SetupLeg[], from: string): AlertPrefill {
  const carried = setupLegsToAlert(legs, { pair: symbol.includes("/") });
  const note = leftOutNote(carried.leftOut);
  if (!carried.groups.length) return { symbol, from, ...(note ? { note } : {}) };
  const groups = carried.groups.map((g) => ({ timeframe: g.timeframe, conditions: g.conditions.map(carriedEntry) }));
  return {
    symbol,
    timeframe: groups[0].timeframe,
    ...(groups.length === 1 ? { conditions: groups[0].conditions } : { groups }),
    once: true,
    from,
    ...(note ? { note } : {}),
  };
}
