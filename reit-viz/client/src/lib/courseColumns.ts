// Course / Rest column text (docs/plain-english-headers-plan.md P1.8). Re-exported by
// components/CourseBadge.tsx; import from either.
import type { Hint } from "@/lib/hints/types";
import { G, GH } from "@/lib/columns/glossary";
import type { SeasonalCourse } from "@shared/seasonalScan";

// ── Column header text + hover (docs/plain-english-headers-plan.md P1.8) ─────
// ONE source for every Course / Rest column (Seasonal Patterns, Upcoming Windows,
// Seasonal Rank, Rank Matrix, Weekly Ranks, Pair Rank, Heatmap, Regimes). Keys
// ("course" / "rest") are unchanged everywhere; only the display text lives here.
// `which` names the live window the surface reads, e.g. "The name's strongest live
// Seasonal Patterns window on the side the matrix favours (Agreement ≥ 50 → bullish)".
export const COURSE_HEADER = G.seasonalOnTrack;
export const REST_HEADER = `${G.restOfWindow} avg %`;
export const COURSE_FILTER_LABEL = `${G.seasonalOnTrack} (% of past years that finished its way)`;
export const REST_FILTER_LABEL = REST_HEADER;
export const courseHint = (which?: string): Hint => GH.seasonalOnTrack(which);
export const restHint = (): Hint => GH.restOfWindow();
/** Regime spells (ctx "regime"): `h` = horizon label without the "+", e.g. "1M". */
export const regimeCourseHeader = (h: string) => `${G.regimeOnTrack} +${h}`;
export const regimeRestHeader = (h: string) => `${G.restOfHorizon} +${h} avg %`;
export const regimeCourseFilterLabel = (h: string) => `${G.regimeOnTrack} +${h} (% of past spells that finished the usual way)`;
export const regimeCourseHint = (h?: string): Hint => GH.regimeOnTrack(h);
export const regimeRestHint = (h?: string): Hint => GH.restOfHorizon(h);

// Moved from components/CourseBadge.tsx as they stood (it re-exports this file), so a server reader counts a course
// as the badge does.
/** Comparable occurrences and how many finished the expected way. */
export function courseCounts(c: SeasonalCourse): { k: number; n: number; share: number | null } {
  const n = c.against ? c.nAgainst : c.nOnTrack;
  const k = c.against ? c.recovered : c.held;
  return { k, n, share: n ? (k / n) * 100 : null };
}

/** 0–100 share of comparable occurrences that finished the expected way (null = none). */
export const courseShare = (c: SeasonalCourse | null | undefined) => (c ? courseCounts(c).share : null);
