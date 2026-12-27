// Seasonal Patterns' path panel, its rules and words (moved from pages/eventlab/SeasonalPathPanel.tsx as they stood):
// pure, so the panel and the connector's seasonality describe a window's path one way.
import { isoAddDays, type SeasonalCourse, type SeasonalPathSummary, type SeasonalPathYear } from "@shared/seasonalScan";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A window's day as a date ("Mar 4"), counted from its start. */
export const dayLabel = (startMMDD: string, d: number) => {
  const iso = isoAddDays(`2021-${startMMDD}`, d);
  return `${MONTHS[parseInt(iso.slice(5, 7)) - 1]} ${parseInt(iso.slice(8, 10))}`;
};

/** The shape's name on the panel's badge (which the badge's CSS then capitalises). */
export const pathShapeName = (shape: SeasonalPathSummary["shape"]): string => (shape === "front" ? "Front-loaded" : shape === "back" ? "Back-loaded" : shape === "spread" ? "Spread out" : shape === "weak" ? "No reliable move" : shape);
/** The shape's sentence, without its lead-in. */
export const pathShapeSentence = (summary: Pick<SeasonalPathSummary, "shapeText">): string => summary.shapeText.replace(/^[^:]+:\s*/, "");
/** The days a fifth of the window covers. */
export const fifthDays = (days: number, i: number): [number, number] => [Math.round((days * i) / 5), Math.round((days * (i + 1)) / 5)];
/** Today's card: past years that stood like this one by today, and how many finished the pattern's way. */
export function pathCourseCounts(course: SeasonalCourse): { n: number; k: number; share: number | null } {
  const n = course.against ? course.nAgainst : course.nOnTrack;
  const k = course.against ? course.recovered : course.held;
  const share = n ? (k / n) * 100 : null;
  return { n, k, share };
}
/** "Typical worst point": the median worst, signed as a price return. */
export const pathTypicalWorst = (summary: Pick<SeasonalPathSummary, "medianWorst">, bull: boolean): number => summary.medianWorst * (bull ? 1 : -1);
/** A year went the pattern's way (✓). */
export const yearWorked = (y: Pick<SeasonalPathYear, "final">, bull: boolean): boolean => (bull ? y.final > 0 : y.final < 0);
