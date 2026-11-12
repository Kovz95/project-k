// "Period in Charts" (docs/live-window-course-plan.md C2): open a stock, basket or pair
// ratio on Charts as a temporary research view with a period shaded in every year —
// a seasonal window, a calendar quarter / month, or a macro regime's spells.
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import type { RegimeBand } from "@/lib/regimeShading";
import type { SeasonalPaths } from "@shared/seasonalScan";

const pct = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
const PAL = {
  bull: { fill: "rgba(52, 211, 153, 0.16)", edge: "rgba(52, 211, 153, 0.6)", text: "rgba(110, 231, 183, 0.95)" },
  bear: { fill: "rgba(248, 113, 113, 0.16)", edge: "rgba(248, 113, 113, 0.6)", text: "rgba(252, 165, 165, 0.95)" },
  miss: { fill: "rgba(161, 161, 170, 0.14)", edge: "rgba(161, 161, 170, 0.5)", text: "rgba(212, 212, 216, 0.9)" },
  live: { fill: "rgba(251, 191, 36, 0.2)", edge: "rgba(251, 191, 36, 0.8)", text: "rgba(253, 224, 71, 0.95)" },
};

/** One band per year of a seasonal window: pattern colour when that year went the pattern's
 *  way, grey when it didn't, amber for this year's live occurrence. Labels = year + return. */
export function seasonalBands(paths: SeasonalPaths, bullish: boolean): RegimeBand[] {
  const way = bullish ? PAL.bull : PAL.bear;
  const out: RegimeBand[] = paths.years.map((y) => {
    const worked = bullish ? y.final > 0 : y.final < 0;
    return { from: y.start, to: y.end, state: 0, label: `${y.year} ${pct(y.final)}`, ...(worked ? way : PAL.miss) };
  });
  const c = paths.current;
  if (c) out.push({ from: c.start, to: paths.asOf && paths.asOf < c.end ? paths.asOf : c.end, state: 0, label: `${c.year} live ${pct(c.final)}`, ...PAL.live });
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Calendar quarter (Q1–Q4) or month (1–12) in every year of a path panel's instances
 *  (label = year, final = that year's return; live = the year still running). */
export function calendarBands(instances: { label: string; final: number; live?: boolean }[], unit: "quarter" | "month", which: number, avgPositive: boolean): RegimeBand[] {
  const m0 = unit === "quarter" ? (which - 1) * 3 + 1 : which;
  const m1 = unit === "quarter" ? m0 + 2 : m0;
  const way = avgPositive ? PAL.bull : PAL.bear;
  return instances.flatMap((ins) => {
    const y = parseInt(ins.label.slice(0, 4));
    if (!Number.isFinite(y)) return [];
    const worked = avgPositive ? ins.final > 0 : ins.final < 0;
    const colours = ins.live ? PAL.live : worked ? way : PAL.miss;
    return [{ from: `${y}-${pad(m0)}-01`, to: `${y}-${pad(m1)}-${pad(lastDay(y, m1))}`, state: 0, label: `${y}${ins.live ? " live" : ""} ${Number.isFinite(ins.final) ? pct(ins.final) : ""}`.trim(), ...colours }];
  });
}

export const rangeForYears = (n: number) => (n <= 5 ? "5Y" : n <= 10 ? "10Y" : "Max");

/** Open `symbol` (ticker, "A/B" pair ratio or BASKET:<id>) on Charts with the bands. */
export function openPeriodInCharts(symbol: string, label: string, source: string, periods: RegimeBand[], range: string) {
  sendConfigToCharts({ ticker: symbol, label, source, indicators: [], periods, range });
}
