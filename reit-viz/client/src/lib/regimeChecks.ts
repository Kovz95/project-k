// Performance › Regimes: the Validate and Sensitivity panels' rules (moved from pages/eventlab/RegimesSection.tsx as
// they stood): pure, so the panels and the connector's macro_regimes read the two checks one way.
import { MIN_EPISODES, type RankValidateResult, type SensCell } from "@shared/macroRegimes";

/** The Validate panel's verdict, read on the first horizon (null: nothing to judge). */
export function validateVerdict(v: RankValidateResult | undefined): string | null {
  const r1 = v?.real[0];
  const verdict = !v || !r1 || r1.icT === null ? null
    : r1.icT >= 2 && r1.icT > 1.5 * (v.placeboMedAbsT[0] ?? 0) ? "Has ranked names in the right order before, beyond what shifted regimes give"
    : r1.icT > 0 ? "No reliable edge: within what time-shifted regimes produce by chance"
    : "No edge: the names that did well in this state before did not keep doing better";
  return verdict;
}

/** A Sensitivity grid is one name's when its cells carry one (from the data, not the picker: while a name's grid
 *  loads, the previous grid stays on screen). */
export const sensIsOne = (g: { cells: SensCell[] } | undefined, target: string): boolean => (g ? g.cells.some((c) => c.one) : !!target);
/** A cell's number: the name's first-minus-second spread, or the median of the names'. */
export const sensValue = (c: SensCell, one: boolean, rel: boolean): number | null => (one ? (rel ? c.one?.spreadRel : c.one?.spread) : rel ? c.medSpreadRel : c.medSpread) ?? null;
/** Faded: fewer than MIN_EPISODES spells in either state. */
export const sensThin = (cell: SensCell): boolean => cell.ok && (cell.episodes[0] < MIN_EPISODES || cell.episodes[1] < MIN_EPISODES);
/** One name's luck in a cell (a star under 0.05). */
export const sensLuck = (cell: SensCell, one: boolean, rel: boolean) => (one ? (rel ? cell.one?.luckRel : cell.one?.luck) : null);
