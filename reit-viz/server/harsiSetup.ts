// POST /api/harsi-setup (docs/long-short-candidates-plan.md §14.2): your HARSI pullback read on each chart asked for,
// a name's own (["A"]) or a pair's (["A", "B"], A ÷ B), on the bars Charts draws: the store's whole history (× the
// factor for a workbook name rebuilt on it), else the workbook's own OHLC (a name held on the workbook's prices).
// The rule is client/src/lib/harsiSetup.ts; the engine computes it on this thread (server/engine.ts engineOnNode).
// A big ask yields to the event loop between charts, so the server keeps answering other requests.
import type { OhlcBar } from "../client/src/lib/indicators";
import { pairInput, readingAt, setupSeries, singleInput, lastIndexOn, type SetupReading } from "../client/src/lib/harsiSetup";
import { finishRuleFor, periodFinished, utcToday } from "../shared/formingPeriod";
import { engineOnNode } from "./engine";

/** Charts per request: the client splits a bigger ask. */
export const HARSI_MAX_CHARTS = 3000;
/** Daily bars kept per name: ten years. The HARSI's Wilder RSI, its Heikin-Ashi open and a 20-week EMA forget their
 *  start long before that (scripts/harsi-setup.test.ts holds a trimmed reading to the whole history's). */
export const HARSI_KEEP_BARS = 2520;

export interface HarsiAnswer {
  reading: SetupReading | null;
  /** The chart's daily bars, as read. */
  bars: number;
  error?: string;
}

/** A price answer's columns as bars: a bar without a close is left out; a missing open, high or low is the close
 *  (lib/chartBars chartBarsOf's rule). */
export function barsFromColumns(d: { dates?: unknown; opens?: unknown; highs?: unknown; lows?: unknown; closes?: unknown }): OhlcBar[] {
  const dates = Array.isArray(d.dates) ? (d.dates as string[]) : [];
  const col = (a: unknown) => (Array.isArray(a) && a.length === dates.length ? (a as number[]) : null);
  const o = col(d.opens), h = col(d.highs), l = col(d.lows), c = col(d.closes);
  if (!c) return [];
  const out: OhlcBar[] = [];
  for (let i = 0; i < dates.length; i++) {
    const close = c[i];
    if (typeof dates[i] !== "string" || !Number.isFinite(close)) continue;
    const at = (a: number[] | null) => (a && Number.isFinite(a[i]) ? a[i] : close);
    out.push({ time: dates[i], open: at(o), high: at(h), low: at(l), close });
  }
  return out;
}

/** A workbook record's run-length-encoded series ("~n" = n blanks) as values by date index. */
function decode(encoded: unknown): (number | null)[] {
  const out: (number | null)[] = [];
  if (!Array.isArray(encoded)) return out;
  for (const item of encoded) {
    if (typeof item === "string" && item.startsWith("~")) {
      const k = parseInt(item.slice(1), 10) || 0;
      for (let j = 0; j < k; j++) out.push(null);
    } else out.push(typeof item === "number" ? item : null);
  }
  return out;
}

/** The workbook's own bars for a name (dataService getOhlcData's rule: its close days, a missing open, high or low
 *  the close). */
export function workbookBars(raw: Record<string, unknown>, dates: readonly string[]): OhlcBar[] {
  const c = decode(raw.close), o = decode(raw.open), h = decode(raw.high), l = decode(raw.low);
  const out: OhlcBar[] = [];
  for (let i = 0; i < c.length && i < dates.length; i++) {
    const close = c[i];
    if (close === null || !Number.isFinite(close)) continue;
    const at = (a: (number | null)[]) => { const v = a[i]; return v !== null && v !== undefined && Number.isFinite(v) ? v : close; };
    out.push({ time: dates[i], open: at(o), high: at(h), low: at(l), close });
  }
  return out;
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/** Each chart's reading on its last bar on or before `asOf` (default: its last bar), with the newest week counted
 *  when the market has no session left in it as of that day. */
export async function harsiReadings(
  charts: string[][],
  asOf: string | undefined,
  barsOf: (ticker: string) => Promise<OhlcBar[]>,
  today: string = utcToday(),
): Promise<HarsiAnswer[]> {
  if (!(await engineOnNode())) throw new Error("the indicator engine is not running");
  const names = [...new Set(charts.flat())];
  const bars = new Map<string, OhlcBar[] | Error>();
  for (const t of names) {
    try {
      let b = await barsOf(t);
      if (asOf) b = b.slice(0, lastIndexOn(b.map((x) => String(x.time).slice(0, 10)), asOf) + 1);
      bars.set(t, b.length > HARSI_KEEP_BARS ? b.slice(-HARSI_KEEP_BARS) : b);
    } catch (e: any) {
      bars.set(t, new Error(e?.message ?? String(e)));
    }
  }
  const rule = (sym: string) => finishRuleFor(sym, asOf ?? today);
  const out: HarsiAnswer[] = [];
  for (let q = 0; q < charts.length; q++) {
    if (q > 0 && q % 20 === 0) await yieldNow();
    const legs = charts[q].map((t) => bars.get(t));
    const bad = legs.find((x) => x instanceof Error) as Error | undefined;
    if (bad || legs.some((x) => !x)) {
      out.push({ reading: null, bars: 0, error: bad?.message ?? "no prices" });
      continue;
    }
    const [a, b] = legs as OhlcBar[][];
    const input = b ? pairInput(a, b) : singleInput(a);
    const n = input.daily.length;
    if (n < 2) { out.push({ reading: null, bars: n, error: "too few bars" }); continue; }
    const s = setupSeries(input);
    const last = s.days[n - 1];
    const reading = readingAt(s, n - 1, periodFinished(last, "weekly", rule(charts[q].join("/"))));
    out.push({ reading, bars: n, ...(reading ? {} : { error: "too little history for the weekly HARSI" }) });
  }
  return out;
}
