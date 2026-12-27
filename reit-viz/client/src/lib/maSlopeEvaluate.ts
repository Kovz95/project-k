// MA Slope's Evaluate: the selected configuration's panel on /ma-slope (the Deep Dive's detail), as the pure pieces
// the panel reads. The page's panel and the connector's run (server/alerts/research.ts, research-ma-slope-evaluate)
// both call them. Moved out of pages/MaSlope.tsx as they stood: which study a side shows, the horizon table's rows,
// the event log's order, and the conditioners (the slope's two sides only; a failure is no table).
import type { EventEntry, HorizonStats, StudyResult } from "@/lib/eventStudy";
import { tStatOf, type ConfigEval } from "@/lib/maSlopeSweep";
import { analyzeConditioners, type ConditionerStudy } from "@/lib/maSlopeConditioners";
import type { SlopeSeriesData } from "@/lib/maSlopeData";

/** The panel's four sides: the slope's turns up and down, and the curvature's when it is detected. */
export type SlopeSide = "up" | "down" | "curvUp" | "curvDown";
export const SLOPE_SIDES: SlopeSide[] = ["up", "down", "curvUp", "curvDown"];

/** The study a side shows (the curvature's are null when curvature isn't detected). */
export function slopeStudyOf(e: ConfigEval, side: SlopeSide): StudyResult | null {
  switch (side) {
    case "up": return e.upStudy;
    case "down": return e.downStudy;
    case "curvUp": return e.curvUpStudy;
    case "curvDown": return e.curvDownStudy;
  }
}

/** A row of the panel's horizon table: the turns' own statistics, every bar's at that horizon, the difference (the
 *  turns' mean less every bar's, whichever side is shown) and the mean's t. */
export interface SlopeHorizonRow { stats: HorizonStats; base: HorizonStats | undefined; edge: number; t: number }
export function slopeHorizonRows(study: StudyResult): SlopeHorizonRow[] {
  return study.stats.map((s) => {
    const base = study.baseline.find((b) => b.horizon === s.horizon);
    const edge = s.count > 0 && base && Number.isFinite(base.mean) ? s.mean - base.mean : NaN;
    return { stats: s, base, edge, t: tStatOf(s) };
  });
}

/** The event log: the study's turns, newest first. */
export const slopeEventLog = (study: StudyResult): EventEntry[] => [...study.events].reverse();

/** Event-conditioning study for the selected config (slope sides only). */
export function slopeConditioners(data: SlopeSeriesData | null, e: ConfigEval | null, side: SlopeSide, primaryH: number, holdoutPct: number): ConditionerStudy | null {
  if (!e || !data) return null;
  if (side !== "up" && side !== "down") return null;
  try {
    return analyzeConditioners(data, e.params, side, primaryH, holdoutPct / 100);
  } catch {
    return null;
  }
}
