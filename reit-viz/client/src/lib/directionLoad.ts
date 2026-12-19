// Direction Ranks: prices for the three charts, finished bars only. The hourly job
// (lib/directionRun) and the page's detail panel load through here, so a score worked out in the
// browser is the one on the list.
import { isUsListedSymbol, nyClock } from "@shared/usMarketCalendar";
import { loadBars } from "@/lib/yahooBars";
import { hourKey, dayKey, weeklyCloses, type Closes } from "@/lib/directionRank";

const CLOSE_MINS = 16 * 60;

/** When an hourly candle finished, in epoch ms: the last one of a US session is half an hour. */
export function hourlyEnd(startSec: number, us: boolean): number {
  const end = (startSec + 3600) * 1000;
  if (!us) return end;
  const { mins } = nyClock(startSec * 1000);
  return mins < CLOSE_MINS && mins + 60 > CLOSE_MINS ? (startSec + (CLOSE_MINS - mins) * 60) * 1000 : end;
}

export interface HourlyCloses extends Closes {
  /** Each bar's start, epoch seconds. */
  times: number[];
  /** Each bar's session day, where the server sent one (else its UTC date is read). */
  days?: string[];
}

/** Raw bars → finished ones. A bar still forming when the prices were fetched has the wrong close, however old it is now. */
export function finishedHourly(raw: { timestamps: number[]; closes: number[]; fetchedAt?: string; days?: string[]; source?: string }, us: boolean, now: number): HourlyCloses {
  const asOf = Math.min(now, Date.parse(raw.fetchedAt ?? "") || now);
  const out: HourlyCloses = { keys: [], closes: [], times: [], ...(Array.isArray(raw.days) ? { days: [] } : {}) };
  for (let i = 0; i < raw.timestamps.length; i++) {
    const t = raw.timestamps[i], c = raw.closes[i];
    if (!(c > 0)) continue;
    // Only the newest bars can be unfinished: the New York clock is read for those alone. The alert store sends
    // finished candles only, by each exchange's own session (a London close at 16:30 ends its last candle).
    if (raw.source !== "store" && t * 1000 > asOf - 2 * 3_600_000 && hourlyEnd(t, us) > asOf) continue;
    const k = hourKey(t);
    if (out.keys[out.keys.length - 1] === k) {
      out.closes[out.closes.length - 1] = c; out.times[out.times.length - 1] = t;
      if (out.days) out.days[out.days.length - 1] = raw.days![i];
    } else { out.keys.push(k); out.closes.push(c); out.times.push(t); out.days?.push(raw.days![i]); }
  }
  return out;
}

/** A split leaves the hourly store's older bars on the old price: each such day is put on the daily series' scale. */
export function healSplits(h: HourlyCloses, dates: string[], closes: number[]): void {
  const daily = new Map(dates.map((d, i) => [d, closes[i]]));
  const dayAt = (k: number) => h.days?.[k] ?? new Date(h.times[k] * 1000).toISOString().slice(0, 10);
  for (let i = 0; i < h.times.length;) {
    const day = dayAt(i);
    let j = i;
    while (j < h.times.length && dayAt(j) === day) j++;
    const d = daily.get(day), f = d ? d / h.closes[j - 1] : 1;
    if (Math.abs(Math.log(f)) > 0.25) for (let k = i; k < j; k++) h.closes[k] *= f;
    i = j;
  }
}

export interface NamePrices {
  hourly: HourlyCloses | null;
  daily: Closes & { dates: string[]; /** Dividend-adjusted, for what happened next. */ adj: number[] };
  weekly: Closes & { dates: string[] };
}

export interface LoadOptions {
  /** Calendar days of hourly bars. */
  hourlyDays: number;
  /** Ask for hourly prices fetched since this moment (epoch ms). */
  freshFrom?: number;
  /** The last session whose daily close is settled. */
  through: string;
  /** Re-read each name's daily prices from Yahoo first (the evening run). */
  refreshDaily?: boolean;
  now: number;
  lanes?: number;
}

/** The 1W chart reads 253 bars back, about five years. */
const DAILY_SINCE_YEARS = 12;

async function inLanes<T>(items: T[], lanes: number, fn: (x: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

export async function loadDirectionPrices(names: string[], o: LoadOptions): Promise<Map<string, NamePrices>> {
  const lanes = o.lanes ?? 4, out = new Map<string, NamePrices>();
  if (o.refreshDaily) await inLanes(names, lanes, async (t) => { try { await (await fetch(`/api/yahoo-prices/${encodeURIComponent(t)}`)).arrayBuffer(); } catch { /* the cached prices are used */ } });
  const since = `${+o.through.slice(0, 4) - DAILY_SINCE_YEARS}${o.through.slice(4)}`;
  await loadBars(names, { since, fields: ["closes", "adjCloses"], onChunk: (rows) => {
    for (const [k, r] of Object.entries(rows)) {
      const daily: NamePrices["daily"] = { keys: [], closes: [], dates: [], adj: [] };
      r.dates.forEach((d, i) => {
        const c = r.closes?.[i] ?? NaN, a = r.adjCloses?.[i] ?? c;
        if (d > o.through || !(c > 0)) return;
        daily.keys.push(dayKey(d)); daily.dates.push(d.slice(0, 10)); daily.closes.push(c); daily.adj.push(a > 0 ? a : c);
      });
      const w = weeklyCloses(daily.dates, daily.closes, o.through);
      out.set(k.toUpperCase(), { hourly: null, daily, weekly: { ...w.closes, dates: w.dates } });
    }
  } });
  await inLanes(names, lanes, async (t) => {
    const p = out.get(t);
    if (!p) return;
    try {
      const qs = new URLSearchParams({ interval: "60m", days: String(o.hourlyDays), ...(o.freshFrom ? { freshFrom: String(Math.round(o.freshFrom)) } : {}) });
      const res = await fetch(`/api/intraday/${encodeURIComponent(t)}?${qs}`);
      const raw = res.ok ? await res.json() : null;
      if (!Array.isArray(raw?.timestamps)) return;
      const h = finishedHourly(raw, isUsListedSymbol(t), o.now);
      healSplits(h, p.daily.dates, p.daily.closes);
      if (h.keys.length) p.hourly = h;
    } catch { /* no 1H reading for this name */ }
  });
  return out;
}
