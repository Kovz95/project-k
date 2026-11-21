// "Does it stay the course?" readout (docs/live-window-course-plan.md C1): of the past
// occurrences that stood like this one on the same day, how many still finished the
// expected way. Seasonal windows (ctx "seasonal") and the current regime spell
// (ctx "regime", direction = the name's usual move after the state starts).
import type { SeasonalCourse } from "@shared/seasonalScan";
// Column header text + hover for every Course / Rest column (P1.8) — pure .ts so
// lib/seasonalWindows (server-side too) can use it; re-exported here for pages.
export * from "@/lib/courseColumns";

const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(d)}%`);
/** Change unit of a metric run (docs/metric-expansion-plan.md M1); "%" = price (unchanged text). */
type ChangeU = "%" | "bp" | "pp" | "";
const fmtU = (v: number | null | undefined, u: ChangeU, d = 1) => (u === "%" ? pct(v, d) : v == null || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(u === "bp" ? Math.max(0, d - 1) : d)}${u}`);
export type CourseCtx = "seasonal" | "regime";

/** Comparable occurrences and how many finished the expected way. */
export function courseCounts(c: SeasonalCourse): { k: number; n: number; share: number | null } {
  const n = c.against ? c.nAgainst : c.nOnTrack;
  const k = c.against ? c.recovered : c.held;
  return { k, n, share: n ? (k / n) * 100 : null };
}

/** 0–100 share of comparable occurrences that finished the expected way (null = none). */
export const courseShare = (c: SeasonalCourse | null | undefined) => (c ? courseCounts(c).share : null);

export function courseTone(c: SeasonalCourse): string {
  const { n, share } = courseCounts(c);
  if (share == null || n < 3) return "text-muted-foreground";
  return share >= 60 ? "text-emerald-400" : share >= 40 ? "text-amber-400" : "text-rose-400";
}

export function courseTitle(c: SeasonalCourse, bull: boolean, ctx: CourseCtx = "seasonal", u: ChangeU = "%"): string {
  const pct = (v: number | null | undefined, d = 1) => fmtU(v, u, d);
  const way = bull ? "up" : "down";
  const { n } = courseCounts(c);
  const reg = ctx === "regime";
  const unit = reg ? "spells" : "years";
  const lines = reg
    ? [
      `Day ${c.day} of the +${c.days}-close horizon since today's state began: this spell ${pct(c.soFar, 2)} — ${c.against ? `AGAINST this name's usual move in this state (${way})` : `going its usual way (${way})`}.`,
      c.against
        ? `Past spells of this state also against by day ${c.day}: ${c.nAgainst} of ${c.n}; ${c.recovered} of them still finished the horizon ${way}.`
        : `Past spells on track by day ${c.day}: ${c.nOnTrack} of ${c.n}; ${c.held} of them finished the horizon ${way}.`,
    ]
    : [
      `Day ${c.day} of ${c.days}: this year ${pct(c.soFar, 2)} — ${c.against ? `AGAINST the pattern (it should be ${way})` : "on the pattern's side"}.`,
      c.against
        ? `Past years also against by day ${c.day}: ${c.nAgainst} of ${c.n}; ${c.recovered} of them still finished ${way}.`
        : `Past years on track by day ${c.day}: ${c.nOnTrack} of ${c.n}; ${c.held} of them finished ${way}.`,
    ];
  lines.push(
    `Rest of the ${reg ? "horizon" : "window"} for those ${n} ${unit}: avg ${pct(c.restMean, 2)}, median ${pct(c.restMedian, 2)}.`,
    `As far ${c.against ? "against" : "ahead"} as ${reg ? "this spell" : "this year"} or more: ${c.nDeep} ${unit}, ${c.deepFinished} finished ${way}${c.deepRestMean != null ? ` (rest avg ${pct(c.deepRestMean, 2)})` : ""}.`,
    n < 3 ? `Fewer than 3 comparable ${unit} — treat as anecdote.` : "",
    reg
      ? "Caveat: the usual direction comes from these same spells, so the counts flatter it. Regimes › Rank for today › Validate tests whether past behaviour in a state repeats."
      : "Caveat: the window was picked because it worked in most years, so these counts flatter it. Seasonal Rank › Windows › \"Does it stay the course?\" tests this out of sample.",
  );
  return lines.filter(Boolean).join("\n");
}

/** Compact "↺ 2/4 recovered" (against) or "✓ 9/11 held" (on track). */
export function CourseBadge({ course, bull, testId, compact = false, ctx = "seasonal", unit = "%" }: { course?: SeasonalCourse | null; bull: boolean; testId?: string; compact?: boolean; ctx?: CourseCtx; unit?: ChangeU }) {
  if (!course) return null;
  const { k, n } = courseCounts(course);
  return (
    <span className={`font-mono tabular-nums ${courseTone(course)}`} title={courseTitle(course, bull, ctx, unit)} data-testid={testId}>
      {course.against ? "↺" : "✓"} {k}/{n}{compact ? "" : course.against ? " recovered" : " held"}
    </span>
  );
}

/** Rest-of-window average for the comparable occurrences (green when it goes the expected way). */
export function CourseRest({ course, bull, testId, ctx = "seasonal", unit = "%" }: { course?: SeasonalCourse | null; bull: boolean; testId?: string; ctx?: CourseCtx; unit?: ChangeU }) {
  if (!course || course.restMean == null) return <span className="text-muted-foreground dark:text-muted-foreground/50">—</span>;
  const good = bull ? course.restMean > 0 : course.restMean < 0;
  return <span className={`font-mono tabular-nums ${good ? "text-emerald-400" : "text-rose-400"}`} title={courseTitle(course, bull, ctx, unit)} data-testid={testId}>{fmtU(course.restMean, unit, 1)}</span>;
}
