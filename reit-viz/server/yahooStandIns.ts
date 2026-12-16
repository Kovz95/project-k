// Yahoo's stand-in bars (docs/indicator-gaps-plan.md §8, step 2). For a session Yahoo has no data for, its daily
// history can hold a copy of the close before: volume 0, open = high = low = close. Santiago's history has one for
// nearly every session from 2026-07-20 to 2026-10-09, and often for the newest sessions too, which the Price sources
// report saw as Chile's newest day differing on 96% of names. Yahoo never fills them in later. The alert price
// database holds FMP's real bar for those days, and on Santiago's real days the two agree to the cent.
//
// So before a Yahoo file is written (fetchYahooPrices), each stand-in from the alert database's first day on takes
// the alert database's bar for that day, when it has a real one (volume > 0) and the two sources agree on the real
// days around it. The file lists those days in `fromAlerts`. A later download that brings Yahoo's copy back keeps
// the filled bar without asking again, and one that brings a real Yahoo bar takes it.
import type { YahooPriceData } from "./yahooPrices";
import type { PriceBars } from "./priceSources";

/** The alert database's first day: an older stand-in can't be filled. */
export const ALERT_DB_FIRST_DAY = "2021-03-01";
/** Stand-ins up to this many days before the last check are asked about again: the alert database stores a
 *  session's bar 40 minutes or more after its close, so a download just after the close finds nothing yet. */
const RECHECK_DAYS = 30;
/** The real days on each side of a run of stand-ins that the two sources are compared on, the fewest that will do,
 *  and the largest median gap between their closes that still counts as the same prices. */
const AGREE_EACH_SIDE = 10;
const AGREE_MIN = 5;
const AGREE_MAX_GAP = 0.005;
/** How far before the first stand-in the alert database is read from (enough calendar days for AGREE_EACH_SIDE). */
const READ_BEFORE_DAYS = 30;

/** One name's daily bars from the alert database from `from` on, null when it holds none. Throws when it can't be
 *  read: nothing is then marked as checked, so the next write asks again. */
export type StandInSource = (ticker: string, from: string) => Promise<PriceBars | null>;

type Bars = Pick<YahooPriceData, "opens" | "highs" | "lows" | "closes" | "volumes">;

/** A day Yahoo had no session data for: no volume, and one price for open, high, low and close. */
export function isStandIn(d: Bars, i: number): boolean {
  const c = d.closes[i];
  return c > 0 && !(d.volumes[i] > 0) && d.opens[i] === c && d.highs[i] === c && d.lows[i] === c;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface StandInResult {
  data: YahooPriceData;
  /** Bars taken from the alert database in this call (not those kept from `prev`). */
  filled: number;
  /** Runs of stand-ins left alone because the two sources disagree on the days around them. */
  refused: number;
  /** Whether the alert database was asked. */
  asked: boolean;
  /** Why it couldn't be asked. */
  error?: string;
}

/**
 * `data` (a Yahoo file about to be written) with its stand-ins filled from the alert database where it can be.
 * `prev` is the file it replaces: its filled days are kept while Yahoo still has only a stand-in for them, and its
 * `standInsCheckedThrough` says which stand-ins were already asked about. `source` null leaves stand-ins as they are.
 */
export async function fillStandIns(data: YahooPriceData, prev: YahooPriceData | null, source: StandInSource | null): Promise<StandInResult> {
  const n = data.dates.length;
  if (!n) return { data, filled: 0, refused: 0, asked: false };
  const out: YahooPriceData = {
    ...data,
    opens: [...data.opens], highs: [...data.highs], lows: [...data.lows], closes: [...data.closes],
    adjCloses: [...(data.adjCloses ?? data.closes)], volumes: [...data.volumes],
  };
  delete out.fromAlerts;
  delete out.standInsCheckedThrough;
  const marked = new Set<string>();
  const setBar = (i: number, b: { o: number; h: number; l: number; c: number; v: number }) => {
    // A stand-in's adjusted close is Yahoo's adjustment of that day applied to its copied close.
    const f = data.closes[i] > 0 ? (data.adjCloses?.[i] ?? data.closes[i]) / data.closes[i] : 1;
    out.opens[i] = b.o; out.highs[i] = b.h; out.lows[i] = b.l; out.closes[i] = b.c; out.adjCloses[i] = b.c * f; out.volumes[i] = b.v;
    marked.add(data.dates[i]);
  };

  // Days `prev` filled: still a stand-in, or still `prev`'s own filled bar (kept from it before a tail), stay filled.
  if (prev?.fromAlerts?.length) {
    const prevIdx = new Map(prev.dates.map((d, j) => [d, j] as const));
    const idx = new Map(data.dates.map((d, i) => [d, i] as const));
    for (const d of prev.fromAlerts) {
      const i = idx.get(d), j = prevIdx.get(d);
      if (i === undefined || j === undefined) continue;
      if (isStandIn(data, i)) setBar(i, { o: prev.opens[j], h: prev.highs[j], l: prev.lows[j], c: prev.closes[j], v: prev.volumes[j] });
      else if (data.closes[i] === prev.closes[j] && data.volumes[i] === prev.volumes[j]) marked.add(d);
    }
  }

  const last = data.dates[n - 1];
  const checkedFrom = prev?.standInsCheckedThrough ? addDays(prev.standInsCheckedThrough, -RECHECK_DAYS) : ALERT_DB_FIRST_DAY;
  const ask: number[] = [];
  for (let i = 1; i < n; i++) {
    const d = data.dates[i];
    if (d >= ALERT_DB_FIRST_DAY && d >= checkedFrom && !marked.has(d) && isStandIn(data, i)) ask.push(i);
  }
  const finish = (r: Omit<StandInResult, "data">, checkedThrough?: string): StandInResult => {
    if (marked.size) out.fromAlerts = [...marked].sort();
    const through = checkedThrough ?? prev?.standInsCheckedThrough;
    if (through) out.standInsCheckedThrough = through;
    return { data: out, ...r };
  };
  if (!ask.length) return finish({ filled: 0, refused: 0, asked: false }, last);
  if (!source) return finish({ filled: 0, refused: 0, asked: false });

  let alert: PriceBars | null;
  try {
    const from = addDays(data.dates[ask[0]], -READ_BEFORE_DAYS);
    alert = await source(data.ticker, from < ALERT_DB_FIRST_DAY ? ALERT_DB_FIRST_DAY : from);
  } catch (e: any) {
    return finish({ filled: 0, refused: 0, asked: true, error: e?.message ?? String(e) });
  }
  if (!alert?.dates.length) return finish({ filled: 0, refused: 0, asked: true }, last);
  const at = new Map(alert.dates.map((d, k) => [d, k] as const));
  const alertBar = (d: string) => {
    const k = at.get(d);
    if (k === undefined || !(alert!.closes[k] > 0)) return null;
    const c = alert!.closes[k];
    return { o: alert!.opens?.[k] ?? c, h: alert!.highs?.[k] ?? c, l: alert!.lows?.[k] ?? c, c, v: alert!.volumes?.[k] ?? 0 };
  };
  // A day both sources have from real trading: the comparison that says they are the same prices.
  const gapOn = (i: number): number | null => {
    if (isStandIn(data, i) || marked.has(data.dates[i]) || !(data.volumes[i] > 0)) return null;
    const b = alertBar(data.dates[i]);
    return b && b.v > 0 ? Math.abs(data.closes[i] / b.c - 1) : null;
  };

  let filled = 0, refused = 0;
  for (let r = 0; r < ask.length;) {
    // A run: stand-ins next to each other in the file.
    let e = r;
    while (e + 1 < ask.length && ask[e + 1] === ask[e] + 1) e++;
    const first = ask[r], lastOfRun = ask[e];
    const gaps: number[] = [];
    for (let i = first - 1, k = 0; i >= 0 && k < AGREE_EACH_SIDE; i--) { const g = gapOn(i); if (g != null) { gaps.push(g); k++; } }
    for (let i = lastOfRun + 1, k = 0; i < n && k < AGREE_EACH_SIDE; i++) { const g = gapOn(i); if (g != null) { gaps.push(g); k++; } }
    if (gaps.length >= AGREE_MIN && median(gaps) <= AGREE_MAX_GAP) {
      for (let x = r; x <= e; x++) {
        const b = alertBar(data.dates[ask[x]]);
        if (b && b.v > 0) { setBar(ask[x], b); filled++; }
      }
    } else refused++;
    r = e + 1;
  }
  return finish({ filled, refused, asked: true }, last);
}

/** The alert database through viz's reader (fetchAlertBars), one try with a short wait: a Yahoo download mustn't
 *  hang on it. After a failure it isn't asked for 10 minutes. `YAHOO_STAND_INS=0` turns the fill off. */
let failedAt = 0;
const PAUSE_AFTER_FAILURE_MS = 10 * 60_000;
export const alertDbStandInSource: StandInSource = async (ticker, from) => {
  if (process.env.YAHOO_STAND_INS === "0") throw new Error("turned off (YAHOO_STAND_INS=0)");
  if (Date.now() - failedAt < PAUSE_AFTER_FAILURE_MS) throw new Error("the alert database failed less than 10 minutes ago");
  const { fetchAlertBars } = await import("./alertPriceBars");
  const r = await fetchAlertBars([ticker], from, { tries: 1, timeoutMs: 8_000 });
  if (r.error) { failedAt = Date.now(); throw new Error(r.error); }
  return r.bars.get(ticker) ?? null;
};
