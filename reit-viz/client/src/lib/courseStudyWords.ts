// Seasonal Rank › Windows › "Does it stay the course?", its verdict (moved from pages/eventlab/CourseStudyPanel.tsx as it
// stood, which re-exports it): pure, so the panel and the connector's seasonality judge the study one way.
import type { CourseCell } from "@shared/seasonalCourse";

export const pct = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(d)}%`);

export function verdictFor(cell: CourseCell | undefined): { text: string; tone: string } | null {
  if (!cell || cell.against.n < 20 || cell.placeboAgainst.n < 20) return null;
  const d = (cell.against.finished ?? 0) - (cell.placeboAgainst.finished ?? 0);
  if (d >= 10) return { text: `still finished the pattern's way ${pct(cell.against.finished)} of the time vs ${pct(cell.placeboAgainst.finished)} for random windows — a bad start has NOT usually meant the window failed`, tone: "text-emerald-400" };
  if (d <= -5) return { text: `finished the pattern's way only ${pct(cell.against.finished)} vs ${pct(cell.placeboAgainst.finished)} for random windows — a bad start has been worse than chance`, tone: "text-rose-400" };
  return { text: `finished the pattern's way ${pct(cell.against.finished)} vs ${pct(cell.placeboAgainst.finished)} for random windows — no better than chance; don't count on a recovery`, tone: "text-amber-400" };
}
