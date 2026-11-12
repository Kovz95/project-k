// Live window "stays the course?" checks (docs/live-window-course-plan.md). Pure TS:
//   npx tsx --tsconfig tsconfig.json verify-live-course.mts
import { courseStats, scanSeasonalWindows, seasonalWindowPaths, type SeasonalPaths, type SeasonalPathYear } from "./shared/seasonalScan.ts";
import { courseStudy, summarizeCourseStudy } from "./shared/seasonalCourse.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) fails++; };
const yr = (year: number, at10: number, fin: number, days = 30): SeasonalPathYear => {
  const pts = Array.from({ length: days + 1 }, (_, d) => (d <= 10 ? (at10 * d) / 10 : at10 + ((fin - at10) * (d - 10)) / (days - 10)));
  pts[days] = fin;
  return { year, start: `${year}-03-01`, end: `${year}-03-31`, points: pts, final: fin };
};
// 1. Hand-made bullish window, today day 10 at −2%.
{
  const years = [yr(2015, -1, 3), yr(2016, -3, 2), yr(2017, -0.5, -1), yr(2018, -4, -2), yr(2019, 2, 5), yr(2020, 1, -1), yr(2021, 3, 4)];
  const cur = { year: 2026, start: "2026-03-01", end: "2026-03-31", points: Array.from({ length: 11 }, (_, d) => (-2 * d) / 10), final: -2 };
  const paths: SeasonalPaths = { startMMDD: "03-01", days: 30, years, current: cur };
  const c = courseStats(paths, "bull")!;
  ok(c.day === 10 && c.against && c.n === 7, `day ${c.day}, against ${c.against}, n ${c.n}`);
  ok(c.nAgainst === 4 && c.recovered === 2, `against by day 10: ${c.nAgainst}, recovered ${c.recovered} (2015, 2016)`);
  ok(c.nOnTrack === 3 && c.held === 2, `on track: ${c.nOnTrack}, held ${c.held}`);
  const rest = [[-1, 3], [-3, 2], [-0.5, -1], [-4, -2]].map(([s, f]) => ((1 + f / 100) / (1 + s / 100) - 1) * 100);
  ok(Math.abs((c.restMean ?? 0) - rest.reduce((a, b) => a + b, 0) / 4) < 1e-9, `rest of window mean ${c.restMean?.toFixed(3)}%`);
  ok(c.nDeep === 2 && c.deepFinished === 1, `as deep or deeper (≤ −2% at day 10): ${c.nDeep}, finished ${c.deepFinished}`);
  // Bearish mirror: negate everything → same counts.
  const neg = (y: SeasonalPathYear): SeasonalPathYear => ({ ...y, points: y.points.map((v) => -v), final: -y.final });
  const m = courseStats({ ...paths, years: years.map(neg), current: neg(cur) }, "bear")!;
  ok(m.nAgainst === 4 && m.recovered === 2 && m.held === 2 && m.nDeep === 2, "bearish mirror gives the same counts");
  ok(courseStats({ ...paths, current: { ...cur, points: [0], final: 0 } }, "bull") === null, "day 0 → no reading");
  const on = courseStats(paths, "bull", 10, 2.5)!;
  ok(!on.against && on.nDeep === 1 && on.deepFinished === 1, "on track at +2.5%: comparable = years at least as far ahead");
}
// 2. Scan attaches `course` to live windows only.
{
  const closes = new Map<string, number>();
  let c = 100, seed = 3;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
  for (let t = Date.parse("2010-01-01"); t <= Date.parse("2026-11-10"); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const m = +d.slice(5, 7);
    c *= 1 + rnd() * 0.02 + (m === 11 ? 0.002 : 0);
    closes.set(d, c);
  }
  const asOf = "2026-11-10";
  const returnFor = (s: string, e: string) => (e > asOf || !closes.has(s) || !closes.has(e) ? null : (closes.get(e)! / closes.get(s)! - 1) * 100);
  const years = Array.from({ length: 17 }, (_, i) => 2010 + i);
  const out = scanSeasonalWindows(years, returnFor, { minYears: 5, minDays: 20, maxDays: 60, steps: 3, grid: "semimonth", top: 10, distinct: false }, asOf);
  const all = [...out.bullish, ...out.bearish];
  const live = all.filter((w) => w.current && w.current.ret !== null);
  ok(live.length > 0 && live.every((w) => !!w.course), `${live.length} live windows all carry course`);
  ok(all.filter((w) => !w.current).every((w) => !w.course), "windows not live carry no course");
  const w = live[0];
  const p = seasonalWindowPaths(years, returnFor, w.startMMDD, w.calendarDays, asOf);
  ok(w.course!.n === p.years.length && w.course!.day === p.current!.points.length - 1, `course matches the window's paths (n ${w.course!.n}, day ${w.course!.day})`);
}
// 3. C4 study: placebo ≈ chance on random walks; planted momentum vs reversion recovered.
{
  const mkCloses = (kind: "rw" | "drift", seed0: number) => {
    const closes = new Map<string, number>();
    let c = 100, seed = seed0;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 - 0.5; };
    for (let t = Date.parse("2008-01-01"); t <= Date.parse("2026-11-10"); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      const m = +d.slice(5, 7);
      // "drift": a real but noisy May drift — some years start badly by chance.
      c *= 1 + rnd() * 0.02 + (kind === "drift" && m === 5 ? 0.0015 : 0);
      closes.set(d, c);
    }
    return closes;
  };
  const asOf = "2026-11-10";
  const years = Array.from({ length: 19 }, (_, i) => 2008 + i);
  const pricing = (closes: Map<string, number>) => (s: string, e: string) => (e > asOf || !closes.has(s) || !closes.has(e) ? null : (closes.get(e)! / closes.get(s)! - 1) * 100);
  const opts = { minYears: 5, minDays: 20, maxDays: 60, steps: 3, grid: "semimonth" as const, top: 5, distinct: true };
  const seeds = [11, 21, 31, 41, 51, 61];
  const rw = summarizeCourseStudy(seeds.map((sd) => courseStudy(years, pricing(mkCloses("rw", sd)), opts, { testYears: 10, asOf })));
  const b50 = rw.cells.find((x) => x.side === "bull" && x.at === 0.5)!;
  ok(rw.names === 6 && b50.against.n > 20 && b50.placeboAgainst.n > 20, `random walks (6 names): bull, against at 50%: n ${b50.against.n} (placebo ${b50.placeboAgainst.n})`);
  ok(Math.abs((b50.against.finished ?? 50) - (b50.placeboAgainst.finished ?? 50)) < 20, `random walks: picked ${b50.against.finished?.toFixed(0)}% vs placebo ${b50.placeboAgainst.finished?.toFixed(0)}% — no real edge`);
  // Real May drift: the year's best bullish pick is May; against at 25% → still finishes up more than placebo.
  const dr = summarizeCourseStudy(seeds.map((sd) => courseStudy(years, pricing(mkCloses("drift", sd)), { ...opts, top: 1 }, { testYears: 10, asOf })));
  const d25 = dr.cells.find((x) => x.side === "bull" && x.at === 0.25)!;
  ok(d25.against.n >= 5 && (d25.against.finished ?? 0) > (d25.placeboAgainst.finished ?? 100) + 15, `real drift: against at 25% still finished up ${d25.against.finished?.toFixed(0)}% (n ${d25.against.n}) vs placebo ${d25.placeboAgainst.finished?.toFixed(0)}% (n ${d25.placeboAgainst.n})`);
  ok((d25.against.rest ?? 0) > (d25.placeboAgainst.rest ?? 0), `rest of window after a bad start: ${d25.against.rest?.toFixed(2)}% vs placebo ${d25.placeboAgainst.rest?.toFixed(2)}%`);
}
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exit(fails ? 1 : 0);
