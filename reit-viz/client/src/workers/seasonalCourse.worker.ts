// "Does it stay the course?" study for composites (pairs / baskets) — docs/live-window-course-plan.md C4.
// Same engine as the server route (shared/seasonalCourse), priced like the page's composite rows.
//   in:  { bars: Record<name, {date, close}[]>, opts: SeasonalScanOpts, testYears: number }
//   out: { type: "progress", done, total } · { type: "result", result } · { type: "error", error }
import { courseStudy, summarizeCourseStudy, barsPricing, type CourseStudyRaw } from "@shared/seasonalCourse";
import type { SeasonalScanOpts } from "@shared/seasonalScan";
import { barsReturnFor } from "@shared/seasonalRank";
import { parseBarMode, resampleBars } from "@shared/barMode";

self.onmessage = (e: MessageEvent) => {
  try {
    const { bars, opts, testYears } = e.data as { bars: Record<string, { date: string; close: number }[]>; opts: SeasonalScanOpts; testYears: number };
    // Weekly / monthly bars (shared/barMode): resampled closes, priced from the bar on or before.
    const bar = parseBarMode(e.data.bar);
    const names = Object.keys(bars);
    const parts: CourseStudyRaw[] = [];
    names.forEach((n, i) => {
      const b = bars[n];
      if (b && b.length > 500) {
        const { years, asOf, returnFor } = bar === "daily" ? barsPricing(b) : barsReturnFor(resampleBars(b, bar), null, bar);
        if (years.length >= opts.minYears + 2) parts.push(courseStudy(years, returnFor, opts, { testYears, asOf, seed: 7 + i }));
      }
      if (i % 25 === 24) (self as any).postMessage({ type: "progress", done: i + 1, total: names.length });
    });
    (self as any).postMessage({ type: "result", result: summarizeCourseStudy(parts) });
  } catch (err: any) {
    (self as any).postMessage({ type: "error", error: err?.message ?? String(err) });
  }
};
