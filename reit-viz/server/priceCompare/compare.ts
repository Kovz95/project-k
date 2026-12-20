// One name's daily bars on Charts against the alert price database's (docs/indicator-gaps-plan.md §3.3, step 2):
// where the two disagree, by how much, and which days one side has that the other lacks. Pure: the job
// (./index.ts) reads the bars, this compares them.
//
// Charts' bars sit on its own date axis (dates.json): a workbook name's are the workbook's, then the
// price extension's; any other name's are the copy of the store's (the hub's), kept only on the axis's days, as
// Charts' panes keep them. The alert database's are its exchange's own trading days. So a day the alert database has and
// the axis lacks can never be on Charts (`offAxis`), unlike one the axis has and Charts left empty
// (`alertOnly`).

export interface DailyBars {
  dates: string[];
  closes: number[];
  highs?: (number | null)[];
  lows?: (number | null)[];
}

export type PriceFlag =
  /** Charts' closes are ~100× (or ~1/100) the alert database's: pence and pounds, or cents. */
  | { kind: "units"; ratio: number }
  /** A steady ratio far from 1 that isn't ×100: another listing, another currency, or an old split. */
  | { kind: "scale"; ratio: number }
  /** The ratio moves to a new level and stays: a split one side never adjusted, or a change of listing. */
  | { kind: "step"; date: string; before: number; after: number; split?: string }
  /** One side's bars end well before the other's. */
  | { kind: "stops"; side: "charts" | "alert"; last: string };

export interface PriceCompareRow {
  /** Charts' ticker. */
  ticker: string;
  /** The alert database's symbol. */
  symbol: string;
  /** Where Charts' daily bars come from: the workbook, or the copy of the store (a report from before one price
   *  source step 8 part 3b says "yahoo" for the latter). */
  charts: "workbook" | "store";
  chartsFirst: string;
  chartsLast: string;
  alertFirst: string;
  alertLast: string;
  /** The days both could have: the later first day to the earlier last day ("" when they don't meet). */
  from: string;
  to: string;
  /** Days with a bar on both sides. */
  shared: number;
  /** Shared days whose closes differ by more than 0.1%, and by more than 1%. */
  over01: number;
  over1: number;
  /** The shared day whose closes differ most. */
  worst?: { date: string; charts: number; alert: number; pct: number };
  /** The newest shared day. */
  latest?: { date: string; pct: number };
  /** Charts' close ÷ the alert database's, the median over the shared days. */
  ratio: number;
  /** Days in the range the alert database has, Charts' axis has too, and Charts left empty. */
  alertOnly: number;
  /** Days in the range the alert database has that Charts' axis lacks (never on Charts). */
  offAxis: number;
  /** Days in the range Charts has and the alert database lacks. */
  chartsOnly: number;
  /** Of those, the ones that repeat Charts' previous close exactly (carried forward). */
  chartsOnlyRepeat: number;
  /** Shared days where both have highs and lows, and those where either differs by more than 1%. */
  hl: { checked: number; over1: number };
  /** Workbook names: the shared days after the workbook's last day (the price extension's bars). */
  tail?: { after: string; shared: number; over1: number };
  flags: PriceFlag[];
}

export interface PriceCompareDetail {
  /** Shared days whose closes differ by more than 0.1%, oldest first. */
  days: { date: string; charts: number; alert: number; pct: number }[];
  alertOnly: string[];
  offAxis: string[];
  chartsOnly: string[];
}

const SMALL = 0.001;
const BIG = 0.01;
/** Bars apart this many calendar days at the end count as one side stopping. */
const STOP_DAYS = 7;
const STEP_WINDOW = 10;
const SPLIT_RATIOS: [number, string][] = [[2, "2:1"], [3, "3:1"], [4, "4:1"], [5, "5:1"], [10, "10:1"], [20, "20:1"], [1.5, "3:2"]];

const pct = (charts: number, alert: number) => (charts / alert - 1) * 100;
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The largest lasting change of level in a series of log ratios: the median of the 10 shared days
 *  before against the 10 from that day on, each window tight around its own median. */
export function findStep(dates: string[], logRatios: number[]): { date: string; before: number; after: number } | null {
  const w = STEP_WINDOW;
  let best: { i: number; jump: number; before: number; after: number } | null = null;
  for (let i = w; i + w <= logRatios.length; i++) {
    const a = logRatios.slice(i - w, i), b = logRatios.slice(i, i + w);
    const ma = median(a), mb = median(b);
    const jump = mb - ma;
    if (Math.abs(jump) < Math.log(1.15)) continue;
    // Both sides steady: most days within 3% of their window's level (one bad print can't make a step).
    const tight = (xs: number[], m: number) => xs.filter((x) => Math.abs(x - m) < 0.03).length >= w - 2;
    if (!tight(a, ma) || !tight(b, mb)) continue;
    if (!best || Math.abs(jump) > Math.abs(best.jump)) best = { i, jump, before: ma, after: mb };
  }
  if (!best) return null;
  // A window mostly past the step already has the new level as its median: the step is the first day
  // at the new level, two days running (so one spike can't set it).
  const nearer = (x: number) => Math.abs(x - best!.after) < Math.abs(x - best!.before);
  let at = best.i;
  for (let j = Math.max(1, best.i - w); j < Math.min(logRatios.length, best.i + w); j++) {
    if (nearer(logRatios[j]) && (j + 1 >= logRatios.length || nearer(logRatios[j + 1])) && !nearer(logRatios[j - 1])) { at = j; break; }
  }
  return { date: dates[at], before: Math.exp(best.before), after: Math.exp(best.after) };
}

/** "2:1" when a ratio change is a common split (either way), else undefined. */
export function splitName(change: number): string | undefined {
  const up = change >= 1 ? change : 1 / change;
  return SPLIT_RATIOS.find(([k]) => Math.abs(Math.log(up / k)) < 0.03)?.[1];
}

/**
 * Compare one name's bars. `axis` is Charts' date axis; `workbookLast` the workbook's last day (workbook
 * names only: shared days after it are counted again as `tail`). With `detail`, the days themselves too.
 */
export function compareBars(
  ids: { ticker: string; symbol: string; charts: "workbook" | "store" },
  charts: DailyBars,
  alert: DailyBars,
  axis: ReadonlySet<string>,
  opts: { workbookLast?: string; detail?: boolean } = {},
): PriceCompareRow & { detail?: PriceCompareDetail } {
  const cAt = new Map(charts.dates.map((d, i) => [d, i] as const));
  const aAt = new Map(alert.dates.map((d, i) => [d, i] as const));
  const chartsFirst = charts.dates[0] ?? "", chartsLast = charts.dates[charts.dates.length - 1] ?? "";
  const alertFirst = alert.dates[0] ?? "", alertLast = alert.dates[alert.dates.length - 1] ?? "";
  const from = chartsFirst > alertFirst ? chartsFirst : alertFirst;
  const to = chartsLast < alertLast ? chartsLast : alertLast;
  const row: PriceCompareRow & { detail?: PriceCompareDetail } = {
    ...ids, chartsFirst, chartsLast, alertFirst, alertLast, from: "", to: "",
    shared: 0, over01: 0, over1: 0, ratio: NaN, alertOnly: 0, offAxis: 0, chartsOnly: 0, chartsOnlyRepeat: 0,
    hl: { checked: 0, over1: 0 }, flags: [],
  };
  const detail: PriceCompareDetail | undefined = opts.detail ? { days: [], alertOnly: [], offAxis: [], chartsOnly: [] } : undefined;
  if (detail) row.detail = detail;
  if (chartsFirst && alertFirst && chartsLast && alertLast) {
    const gap = (dayMs(chartsLast) - dayMs(alertLast)) / 86_400_000;
    if (gap < -STOP_DAYS) row.flags.push({ kind: "stops", side: "charts", last: chartsLast });
    if (gap > STOP_DAYS) row.flags.push({ kind: "stops", side: "alert", last: alertLast });
  }
  if (!chartsFirst || !alertFirst || from > to) return row;
  row.from = from;
  row.to = to;
  if (opts.workbookLast && ids.charts === "workbook" && opts.workbookLast < to) row.tail = { after: opts.workbookLast, shared: 0, over1: 0 };

  const days = [...new Set([...charts.dates, ...alert.dates])].filter((d) => d >= from && d <= to).sort();
  const sharedDates: string[] = [];
  const logRatios: number[] = [];
  for (const d of days) {
    const ci = cAt.get(d), ai = aAt.get(d);
    if (ci !== undefined && ai !== undefined) {
      const c = charts.closes[ci], a = alert.closes[ai];
      if (!(c > 0) || !(a > 0)) continue;
      row.shared++;
      const p = pct(c, a);
      const off = Math.abs(p) / 100;
      if (off > SMALL) {
        row.over01++;
        detail?.days.push({ date: d, charts: c, alert: a, pct: p });
      }
      if (off > BIG) row.over1++;
      if (!row.worst || Math.abs(p) > Math.abs(row.worst.pct)) row.worst = { date: d, charts: c, alert: a, pct: p };
      row.latest = { date: d, pct: p };
      if (row.tail && d > row.tail.after) {
        row.tail.shared++;
        if (off > BIG) row.tail.over1++;
      }
      sharedDates.push(d);
      logRatios.push(Math.log(c / a));
      const ch = charts.highs?.[ci], cl = charts.lows?.[ci], ah = alert.highs?.[ai], al = alert.lows?.[ai];
      if (ch != null && cl != null && ah != null && al != null && ch > 0 && cl > 0 && ah > 0 && al > 0) {
        row.hl.checked++;
        if (Math.abs(ch / ah - 1) > BIG || Math.abs(cl / al - 1) > BIG) row.hl.over1++;
      }
    } else if (ai !== undefined) {
      if (axis.has(d)) { row.alertOnly++; detail?.alertOnly.push(d); } else { row.offAxis++; detail?.offAxis.push(d); }
    } else if (ci !== undefined) {
      row.chartsOnly++;
      detail?.chartsOnly.push(d);
      if (ci > 0 && charts.closes[ci] === charts.closes[ci - 1]) row.chartsOnlyRepeat++;
    }
  }
  row.ratio = Math.exp(median(logRatios));
  if (Number.isFinite(row.ratio)) {
    const near = (k: number) => Math.abs(Math.log(row.ratio / k)) < Math.log(1.1);
    if (near(100) || near(0.01)) row.flags.push({ kind: "units", ratio: row.ratio });
    else if (row.ratio > 1.25 || row.ratio < 0.8) row.flags.push({ kind: "scale", ratio: row.ratio });
  }
  const step = findStep(sharedDates, logRatios);
  if (step) row.flags.push({ kind: "step", ...step, split: splitName(step.after / step.before) });
  return row;
}

/** How bad a row looks, for sorting: flags first, then days over 1%, then days missing on Charts. */
export function severity(r: PriceCompareRow): number {
  const flags = r.flags.filter((f) => f.kind !== "stops").length * 1e6 + r.flags.filter((f) => f.kind === "stops").length * 1e5;
  return flags + r.over1 * 10 + r.alertOnly;
}

/** A row worth listing: a flag, a day over 1%, or Charts missing days the alert database has. */
export const hasIssue = (r: PriceCompareRow): boolean => r.flags.length > 0 || r.over1 > 0 || r.alertOnly > 0;
