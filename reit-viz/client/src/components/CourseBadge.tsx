// "Does it stay the course?" readout for a live seasonal window
// (docs/live-window-course-plan.md C1): of the past years that stood like this one
// on the same day of the window, how many still finished the pattern's way.
import type { SeasonalCourse } from "@shared/seasonalScan";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);

/** Comparable years and how many finished the pattern's way. */
export function courseCounts(c: SeasonalCourse): { k: number; n: number; share: number | null } {
  const n = c.against ? c.nAgainst : c.nOnTrack;
  const k = c.against ? c.recovered : c.held;
  return { k, n, share: n ? (k / n) * 100 : null };
}

/** 0–100 share of comparable years that finished the pattern's way (null = none). */
export const courseShare = (c: SeasonalCourse | undefined) => (c ? courseCounts(c).share : null);

export function courseTone(c: SeasonalCourse): string {
  const { n, share } = courseCounts(c);
  if (share == null || n < 3) return "text-muted-foreground";
  return share >= 60 ? "text-emerald-400" : share >= 40 ? "text-amber-400" : "text-rose-400";
}

export function courseTitle(c: SeasonalCourse, bull: boolean): string {
  const way = bull ? "up" : "down";
  const { k, n } = courseCounts(c);
  const lines = [
    `Day ${c.day} of ${c.days}: this year ${pct(c.soFar, 2)} — ${c.against ? `AGAINST the pattern (it should be ${way})` : "on the pattern's side"}.`,
    c.against
      ? `Past years also against by day ${c.day}: ${c.nAgainst} of ${c.n}; ${c.recovered} of them still finished ${way}.`
      : `Past years on track by day ${c.day}: ${c.nOnTrack} of ${c.n}; ${c.held} of them finished ${way}.`,
    `Rest of the window for those ${n} years: avg ${pct(c.restMean, 2)}, median ${pct(c.restMedian, 2)}.`,
    `As far ${c.against ? "against" : "ahead"} as this year or more: ${c.nDeep} years, ${c.deepFinished} finished ${way}${c.deepRestMean != null ? ` (rest avg ${pct(c.deepRestMean, 2)})` : ""}.`,
    n < 3 ? "Fewer than 3 comparable years — treat as anecdote." : "",
    "Caveat: the window was picked because it worked in most years, so these counts flatter it. Seasonal Rank › Windows › \"Does it stay the course?\" tests this out of sample.",
  ];
  void k;
  return lines.filter(Boolean).join("\n");
}

/** Compact "↺ 2/4 recovered" (against) or "✓ 9/11 held" (on track). */
export function CourseBadge({ course, bull, testId, compact = false }: { course?: SeasonalCourse; bull: boolean; testId?: string; compact?: boolean }) {
  if (!course) return null;
  const { k, n } = courseCounts(course);
  return (
    <span className={`font-mono tabular-nums ${courseTone(course)}`} title={courseTitle(course, bull)} data-testid={testId}>
      {course.against ? "↺" : "✓"} {k}/{n}{compact ? "" : course.against ? " recovered" : " held"}
    </span>
  );
}

/** Rest-of-window average for the comparable years (pattern's sign colours green when it goes the pattern's way). */
export function CourseRest({ course, bull, testId }: { course?: SeasonalCourse; bull: boolean; testId?: string }) {
  if (!course || course.restMean == null) return <span className="text-muted-foreground/50">—</span>;
  const good = bull ? course.restMean > 0 : course.restMean < 0;
  return <span className={`font-mono tabular-nums ${good ? "text-emerald-400" : "text-rose-400"}`} title={courseTitle(course, bull)} data-testid={testId}>{pct(course.restMean, 1)}</span>;
}
