// Charts › Macro Overlay helpers (docs/macro-overlay-check-plan.md S3–S5).
//
// FRED stamps a reading with the first day of its period (monthly 2026-11-01,
// quarterly 2026-07-01) or its own day (daily, weekly). On the daily Charts
// axis those dates are often not trading days, and the data starts in 2010:
// drawn as-is, each off-axis date adds a bar to that pane only, so the
// index-based pane sync puts a macro pane weeks or months out of step with the
// others. `snapMacroOntoAxis` moves every reading onto the shared axis and keeps
// its real date in `customValues.obs`, so the hover readout can name the period.

export type MacroFreq = "D" | "W" | "M" | "Q";

export interface MacroPoint {
  time: string;
  value: number;
  customValues?: { obs: string };
}

/** First index in sorted `axis` whose date is ≥ `d`, or -1 when every axis date is earlier. */
function firstOnOrAfter(axis: string[], d: string): number {
  let lo = 0;
  let hi = axis.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (axis[mid] >= d) { ans = mid; hi = mid - 1; }
    else lo = mid + 1;
  }
  return ans;
}

/**
 * Re-stamp macro readings onto the daily axis. Each reading moves to the first
 * axis date on or after its own date (Sunday 2026-11-01 → Monday 2026-11-02).
 * Readings before the axis start land on its first bar, and readings after its
 * last date land on the last bar. When several land on one bar the latest
 * reading wins, so the value in force there is the one drawn. The reading's
 * own date rides along as `customValues.obs`.
 */
export function snapMacroOntoAxis(data: { time: string; value: number }[], axis: string[]): MacroPoint[] {
  if (!Array.isArray(data) || data.length === 0 || !axis?.length) return (data as MacroPoint[]) ?? [];
  const out: MacroPoint[] = [];
  const last = axis.length - 1;
  for (const pt of data) {
    if (!pt || typeof pt.time !== "string" || !Number.isFinite(pt.value)) continue;
    const obs = (pt as MacroPoint).customValues?.obs ?? pt.time;
    const i = firstOnOrAfter(axis, pt.time);
    const time = axis[i >= 0 ? i : last];
    const snapped: MacroPoint = { time, value: pt.value, customValues: { obs } };
    if (out.length && out[out.length - 1].time === time) out[out.length - 1] = snapped;
    else out.push(snapped);
  }
  return out;
}

const DAY_MS = 86_400_000;
const dayNum = (t: string): number => Date.UTC(+t.slice(0, 4), +t.slice(5, 7) - 1, +t.slice(8, 10)) / DAY_MS;

/** A series' publishing frequency from its own dates: the median gap between
 *  readings (≥ 80 days quarterly, ≥ 25 monthly, ≥ 5 weekly, else daily).
 *  Non-date times (hourly epoch seconds) read as daily. */
export function inferMacroFreq(data: { time: unknown }[] | undefined | null): MacroFreq {
  const ts = (data ?? []).map((p) => p?.time).filter((t): t is string => typeof t === "string" && /^\d{4}-\d{2}-\d{2}/.test(t));
  if (ts.length < 3) return "D";
  const from = Math.max(1, ts.length - 60);
  const gaps: number[] = [];
  for (let i = from; i < ts.length; i++) gaps.push(dayNum(ts[i]) - dayNum(ts[i - 1]));
  gaps.sort((a, b) => a - b);
  const med = gaps[gaps.length >> 1];
  return med >= 80 ? "Q" : med >= 25 ? "M" : med >= 5 ? "W" : "D";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The period a reading covers, for the hover readout: "Nov 2026" (monthly),
 *  "Q3 2026" (quarterly), "2026-12-03" (daily / weekly). */
export function macroPeriodLabel(obs: string, freq: MacroFreq): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(obs)) return obs;
  const y = obs.slice(0, 4);
  const m = +obs.slice(5, 7);
  if (freq === "M") return `${MONTHS[m - 1]} ${y}`;
  if (freq === "Q") return `Q${Math.floor((m - 1) / 3) + 1} ${y}`;
  return obs.slice(0, 10);
}

/** Compact latest-reading label for the overlay list: "Nov '26", "Q3 '26",
 *  "Dec 3" (this year) or "Dec 3 '25". `freq` is the catalog's letter. */
export function macroListDate(obs: string | null | undefined, freq: string, today: Date = new Date()): string {
  if (!obs || !/^\d{4}-\d{2}-\d{2}/.test(obs)) return "";
  const y = obs.slice(2, 4);
  const m = +obs.slice(5, 7);
  if (freq === "M") return `${MONTHS[m - 1]} '${y}`;
  if (freq === "Q") return `Q${Math.floor((m - 1) / 3) + 1} '${y}`;
  const day = `${MONTHS[m - 1]} ${+obs.slice(8, 10)}`;
  return +obs.slice(0, 4) === today.getUTCFullYear() ? day : `${day} '${y}`;
}

/** A Charts series that came from the Macro Overlay section. */
export function isMacroSeries(s: { id?: string; ticker?: string | null }): boolean {
  return s.ticker === "MACRO" || (typeof s.id === "string" && s.id.startsWith("macro:"));
}
