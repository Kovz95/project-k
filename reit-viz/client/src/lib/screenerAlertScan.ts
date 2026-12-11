// The Stock Screener's alert conditions: the names that passed viz's own
// conditions, put to the alert engine. Shared by the page and the nightly alert
// (server/alerts/adapters.ts), so both list the same names.
//
// The engine reads the alert price database, not viz's data: the two can be on
// different days, and some names are in only one of them. A name it couldn't
// check is left out and reported, and an engine that can't be reached fails the
// screen: neither is ever read as a pass.

import { isAlertCondition, type AlertTests, type ScreenerCondition } from "@/lib/stockScreenerEngine";
import { scanTickers as askEngine } from "@/stock-alerts/viz/alert-scan/alert-scan-actions";

/** Small enough that progress moves and one call stays well under its time limit. */
const BATCH = 300;

export interface AlertScanReport {
  /** Names put to the engine (those that had passed everything before). */
  asked: number;
  /** Its newest bar per timeframe asked about. */
  bars: { timeframe: AlertTests["timeframe"]; latest: string }[];
  unchecked: { ticker: string; reason: string }[];
  /** Never asked: the screen was stopped, or ran out of time. */
  notAsked: number;
}

export interface AlertScanPass {
  /** The date each alert condition was true on, by condition id. */
  dates: Record<string, string>;
  /** What its indicators read that day, by condition id. */
  values: Record<string, string>;
}

/** The conditions viz works out itself, and the ones the alert engine does. */
export function splitConditions(conditions: ScreenerCondition[]): { own: ScreenerCondition[]; alert: ScreenerCondition[] } {
  return { own: conditions.filter((c) => !isAlertCondition(c)), alert: conditions.filter(isAlertCondition) };
}

/** The tickers that pass every alert condition too. Throws when the engine can't
 *  be reached or can't read a condition at all. */
export async function screenAlertConditions(
  tickers: string[],
  conditions: ScreenerCondition[],
  opts: { isCancelled?: () => boolean; onProgress?: (done: number, total: number) => void; ask?: typeof askEngine } = {},
): Promise<{ passed: Map<string, AlertScanPass>; report: AlertScanReport }> {
  const ask = opts.ask ?? askEngine;
  const report: AlertScanReport = { asked: tickers.length, bars: [], unchecked: [], notAsked: 0 };
  // The bridge answers in capitals.
  const name = new Map(tickers.map((t) => [t.trim().toUpperCase(), t]));
  let left = new Map<string, AlertScanPass>(tickers.map((t) => [t, { dates: {}, values: {} }]));

  for (const c of conditions) {
    const a = c.alert;
    if (!a?.tests.length) throw new Error("An alert condition has no test in it.");
    const list = [...left.keys()];
    const next = new Map<string, AlertScanPass>();
    let checked = 0, unreadable = 0;
    const missed: AlertScanReport["unchecked"] = [];
    for (let i = 0; i < list.length; i += BATCH) {
      if (opts.isCancelled?.()) {
        report.notAsked += list.length - i;
        break;
      }
      opts.onProgress?.(i, list.length);
      const r = await ask({ tickers: list.slice(i, i + BATCH), timeframe: a.timeframe, conditions: a.tests.map((t) => t.expression), logic: a.logic, lookbackBars: a.lookbackBars })
        .catch((e: any) => { throw new Error(`The alert engine didn't answer, so nobody is listed: ${e?.message ?? e}`); });
      checked += r.checked;
      unreadable += r.unreadable;
      for (const u of r.unchecked) missed.push({ ticker: name.get(u.ticker) ?? u.ticker, reason: u.reason });
      for (const m of r.matches) {
        const ticker = name.get(m.ticker) ?? m.ticker, had = left.get(ticker);
        if (had) next.set(ticker, { dates: { ...had.dates, [c.id]: m.date }, values: { ...had.values, [c.id]: m.values } });
      }
      const bar = report.bars.find((b) => b.timeframe === a.timeframe);
      if (!bar) { if (r.latestBar) report.bars.push({ timeframe: a.timeframe, latest: r.latestBar }); }
      else if (r.latestBar > bar.latest) bar.latest = r.latestBar;
    }
    // Several names asked about and not one readable: the condition is at fault, or the database is.
    if (!checked && unreadable > 1) {
      const m = missed[missed.length - 1];
      throw new Error(`The alert engine couldn't check any of the ${missed.length} names left, so nobody is listed. ${m.ticker}: ${m.reason}`);
    }
    report.unchecked.push(...missed);
    left = next;
  }
  return { passed: left, report };
}

/** The report in plain words, for a nightly run's status line; null when there's nothing to add. */
export function alertScanNote(r: AlertScanReport, label: Record<AlertTests["timeframe"], string>): string | null {
  const parts: string[] = [];
  if (r.bars.length) parts.push(`alert prices to ${r.bars.map((b) => `${b.latest.slice(0, 10)} (${label[b.timeframe]})`).join(", ")}`);
  if (r.unchecked.length) parts.push(`${r.unchecked.length} not checked by the alert engine (${r.unchecked.length === 1 ? `${r.unchecked[0].ticker}: ${r.unchecked[0].reason}` : `${r.unchecked.slice(0, 5).map((u) => u.ticker).join(", ")}${r.unchecked.length > 5 ? "…" : ""}`})`);
  if (r.notAsked) parts.push(`ran out of time before asking about ${r.notAsked}`);
  return parts.length ? parts.join(" · ") : null;
}
