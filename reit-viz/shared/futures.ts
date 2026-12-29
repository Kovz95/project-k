// Futures (docs/futures-plan.md): the 40 continuous front-month series FMP publishes, their session, and the days its
// series is estimated to have moved to the next contract. A copy of stockalert/calendar/futures.go, which says why each
// rule is what it is; stockalert/calendar/testdata/futures.json holds the two together (scripts/futures.test.ts).
// Pure: no DOM, no fs.
import { isNyseTradingDay, nextNyseTradingDay, nyClock } from "./usMarketCalendar";

export type RollKind = "none" | "before-month" | "crude" | "nth-day" | "month-end" | "last-thursday" | "third-friday" | "third-wednesday" | "before-day" | "brent";
export interface RollRule {
  kind: RollKind;
  n?: number;
  back?: number;
  day?: number;
}
export interface Future {
  symbol: string;
  name: string;
  sector: string;
  /** USX = US cents. */
  currency: string;
  /** Delivery months by letter, F January to Z December. */
  months: string;
  roll: RollRule;
}

/** The alert database's exchange for every future. */
export const FUTURES_EXCHANGE = "FUTURES";
/** stock_metadata.asset_type of a future. */
export const FUTURE_ASSET_TYPE = "Future";

export const FUTURES: readonly Future[] = [
  { symbol: "ESUSD", name: "E-Mini S&P 500", sector: "Equity Index", currency: "USD", months: "HMUZ", roll: { kind: "third-friday", n: 3 } },
  { symbol: "NQUSD", name: "E-Mini Nasdaq 100", sector: "Equity Index", currency: "USD", months: "HMUZ", roll: { kind: "third-friday", n: 3 } },
  { symbol: "YMUSD", name: "E-Mini Dow Jones", sector: "Equity Index", currency: "USD", months: "HMUZ", roll: { kind: "third-friday", n: 3 } },
  { symbol: "RTYUSD", name: "E-Mini Russell 2000", sector: "Equity Index", currency: "USD", months: "HMUZ", roll: { kind: "third-friday", n: 2 } },
  { symbol: "ZTUSD", name: "2-Year Treasury Note", sector: "Rates", currency: "USD", months: "HMUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "ZFUSD", name: "5-Year Treasury Note", sector: "Rates", currency: "USD", months: "HMUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "ZNUSD", name: "10-Year Treasury Note", sector: "Rates", currency: "USD", months: "HMUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "ZBUSD", name: "30-Year Treasury Bond", sector: "Rates", currency: "USD", months: "HMUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "ZQUSD", name: "30-Day Fed Funds", sector: "Rates", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "nth-day", n: 1 } },
  { symbol: "DXUSD", name: "US Dollar Index", sector: "Currency", currency: "USD", months: "HMUZ", roll: { kind: "third-wednesday", n: 3 } },
  { symbol: "CLUSD", name: "Crude Oil WTI", sector: "Energy", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "crude", n: 2 } },
  { symbol: "BZUSD", name: "Brent Crude Oil", sector: "Energy", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "brent" } },
  { symbol: "NGUSD", name: "Natural Gas", sector: "Energy", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "before-month", n: 3 } },
  { symbol: "RBUSD", name: "RBOB Gasoline", sector: "Energy", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "HOUSD", name: "Heating Oil", sector: "Energy", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "GCUSD", name: "Gold", sector: "Metals", currency: "USD", months: "GJMQZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "MGCUSD", name: "Micro Gold", sector: "Metals", currency: "USD", months: "GJMQZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "SIUSD", name: "Silver", sector: "Metals", currency: "USD", months: "HKNUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "SILUSD", name: "Micro Silver", sector: "Metals", currency: "USD", months: "HKNUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "HGUSD", name: "Copper", sector: "Metals", currency: "USD", months: "HKNUZ", roll: { kind: "before-month", n: 2 } },
  { symbol: "PLUSD", name: "Platinum", sector: "Metals", currency: "USD", months: "FJNV", roll: { kind: "before-month", n: 3 } },
  { symbol: "PAUSD", name: "Palladium", sector: "Metals", currency: "USD", months: "HMUZ", roll: { kind: "nth-day", n: 1 } },
  { symbol: "ALIUSD", name: "Aluminum", sector: "Metals", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "none" } },
  { symbol: "ZCUSX", name: "Corn", sector: "Grains", currency: "USX", months: "HKNUZ", roll: { kind: "before-month", n: 1 } },
  { symbol: "KEUSX", name: "KC Wheat", sector: "Grains", currency: "USX", months: "HKNUZ", roll: { kind: "before-month", n: 10 } },
  { symbol: "ZSUSX", name: "Soybeans", sector: "Grains", currency: "USX", months: "FHKNQUX", roll: { kind: "before-month", n: 10 } },
  { symbol: "ZMUSD", name: "Soybean Meal", sector: "Grains", currency: "USD", months: "FHKNQUVZ", roll: { kind: "before-month", n: 10 } },
  { symbol: "ZLUSX", name: "Soybean Oil", sector: "Grains", currency: "USX", months: "FHKNQUVZ", roll: { kind: "before-day", n: 1, day: 15 } },
  { symbol: "ZOUSX", name: "Oats", sector: "Grains", currency: "USX", months: "HKNUZ", roll: { kind: "before-month", n: 5 } },
  { symbol: "ZRUSD", name: "Rough Rice", sector: "Grains", currency: "USD", months: "FHKNUX", roll: { kind: "before-month", n: 10 } },
  { symbol: "LEUSX", name: "Live Cattle", sector: "Livestock", currency: "USX", months: "GJMQVZ", roll: { kind: "before-month", n: 30, back: -1 } },
  { symbol: "GFUSX", name: "Feeder Cattle", sector: "Livestock", currency: "USX", months: "FHJKQUVX", roll: { kind: "none" } },
  { symbol: "HEUSX", name: "Lean Hogs", sector: "Livestock", currency: "USX", months: "GJMQVZ", roll: { kind: "before-month", n: 8 } },
  { symbol: "DCUSD", name: "Class III Milk", sector: "Livestock", currency: "USD", months: "FGHJKMNQUVXZ", roll: { kind: "before-month", n: 1 } },
  { symbol: "KCUSX", name: "Coffee", sector: "Softs", currency: "USX", months: "HKNUZ", roll: { kind: "none" } },
  { symbol: "CCUSD", name: "Cocoa", sector: "Softs", currency: "USD", months: "HKNUZ", roll: { kind: "none" } },
  { symbol: "SBUSX", name: "Sugar", sector: "Softs", currency: "USX", months: "HKNV", roll: { kind: "before-month", n: 1 } },
  { symbol: "CTUSX", name: "Cotton", sector: "Softs", currency: "USX", months: "HKNZ", roll: { kind: "before-month", n: 11 } },
  { symbol: "OJUSX", name: "Orange Juice", sector: "Softs", currency: "USX", months: "FHKNUX", roll: { kind: "none" } },
  { symbol: "LBUSD", name: "Lumber", sector: "Softs", currency: "USD", months: "FHKNUX", roll: { kind: "before-day", n: 3, day: 16 } },
];

const BY_SYMBOL = new Map(FUTURES.map((f) => [f.symbol, f]));
const key = (s: string | null | undefined) => String(s ?? "").trim().toUpperCase();

/** The future a symbol names (FMP's spelling), or undefined. */
export const futureOf = (symbol: string | null | undefined): Future | undefined => BY_SYMBOL.get(key(symbol));
export const isFuture = (symbol: string | null | undefined): boolean => BY_SYMBOL.has(key(symbol));

/** Words people type for a future that its name and sector lack. */
const SEARCH_WORDS: Record<string, string> = {
  ESUSD: "s&p sp500 spx", NQUSD: "ndx", YMUSD: "djia", RTYUSD: "small caps", ZTUSD: "bonds", ZFUSD: "bonds", ZNUSD: "bonds",
  ZBUSD: "bonds", ZQUSD: "federal", DXUSD: "dxy", CLUSD: "oil", BZUSD: "oil", NGUSD: "natgas henry hub",
  ALIUSD: "aluminium", ZCUSX: "maize", KEUSX: "kansas", ZSUSX: "beans", LEUSX: "beef", HEUSX: "pork", OJUSX: "oj fcoj",
};
const words = (s: string) => s.toLowerCase().split(/[\s/.,()-]+/).filter(Boolean);
const FUTURE_WORDS = FUTURES.map((f) => ({
  f, root: f.symbol.slice(0, -3).toLowerCase(), name: f.name.toLowerCase(),
  all: words(`${f.name} ${f.sector} ${SEARCH_WORDS[f.symbol] ?? ""}`),
}));

export interface FutureHit {
  future: Future;
  /** 0: its symbol or root ("CLUSD", "CL", "/CL", "CL=F"); 1: its whole name ("gold"); 2: every word typed starts one
   *  of its words; 3: only "futures" was typed, which finds them all. */
  rank: 0 | 1 | 2 | 3;
}
/** The futures a search box's text finds, best first (then in the table's order). "futures" beside other words says
 *  only what to look for ("gold futures"). Under three letters only a symbol or a root counts: "GO" isn't gold. */
export function searchFutures(query: string): FutureHit[] {
  const q = query.trim().toLowerCase().replace(/^\//, "").replace(/=f$/, "");
  const typed = words(q), rest = typed.filter((w) => !(w.length >= 3 && "futures".startsWith(w)));
  if (!typed.length) return [];
  if (!rest.length) return FUTURES.map((future) => ({ future, rank: 3 as const }));
  const text = rest.join(" ");
  const out: FutureHit[] = [];
  for (const { f, root, name, all } of FUTURE_WORDS) {
    if (text === root || text === f.symbol.toLowerCase()) out.push({ future: f, rank: 0 });
    else if (text === words(name).join(" ")) out.push({ future: f, rank: 1 });
    else if (text.length >= 3 && rest.every((w) => all.some((x) => x.startsWith(w)) || (w.length > root.length && f.symbol.toLowerCase().startsWith(w)))) out.push({ future: f, rank: 2 });
  }
  return out.sort((a, b) => a.rank - b.rank); // stable: the table's order within a rank
}

const DAY_MS = 86_400_000;
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const msOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** The nth business day strictly before `iso`. */
function before(iso: string, n: number): string {
  let t = msOf(iso);
  while (n > 0) {
    t -= DAY_MS;
    if (isNyseTradingDay(isoOf(t))) n--;
  }
  return isoOf(t);
}
const onOrBefore = (iso: string) => (isNyseTradingDay(iso) ? iso : before(iso, 1));

/** The roll day of the contract delivered in month `m` (0 = January) of `y`; `m` may run past the year's ends. */
function rollDay(r: RollRule, y: number, m: number): string {
  const at = (mm: number, d: number) => isoOf(Date.UTC(y, mm, d));
  const third = (weekday: number) => at(m, 15 + ((weekday - new Date(Date.UTC(y, m, 1)).getUTCDay() + 7) % 7));
  const n = r.n ?? 0;
  switch (r.kind) {
    case "none": return "";
    case "crude": return before(onOrBefore(at(m - 1, 25)), n);
    case "nth-day": {
      let t = Date.UTC(y, m, 1) - DAY_MS;
      for (let k = 0; k < n; ) { t += DAY_MS; if (isNyseTradingDay(isoOf(t))) k++; }
      return isoOf(t);
    }
    case "month-end": return before(at(m + 1, 1), 1);
    case "last-thursday": {
      const last = Date.UTC(y, m + 1, 0);
      return onOrBefore(isoOf(last - ((new Date(last).getUTCDay() - 4 + 7) % 7) * DAY_MS));
    }
    case "third-friday": return before(onOrBefore(third(5)), n);
    case "third-wednesday": return before(third(3), n);
    case "brent": return before(at(m - 1, 1), new Date(Date.UTC(y, m - 1, 1)).getUTCMonth() === 0 ? 3 : 2);
    case "before-day": return before(at(m, r.day ?? 1), n);
    case "before-month": return before(at(m - (r.back ?? 0), 1), n);
  }
}

/** The first day a roll is estimated for: before 2023 FMP moved most series on other days. */
export const FUTURES_ROLLS_FROM = "2023-01-01";
const LETTERS = "FGHJKMNQUVXZ";

/** The days from `from` to `to` (YYYY-MM-DD, both included) on which FMP's series is estimated to have moved to its
 *  next contract, oldest first: that day's bar is the new one's first. Empty for a symbol that isn't a future or whose roll
 *  day isn't known, and before FUTURES_ROLLS_FROM. */
export function futuresRollDays(symbol: string, from: string, to: string): string[] {
  const f = futureOf(symbol);
  if (from < FUTURES_ROLLS_FROM) from = FUTURES_ROLLS_FROM;
  if (!f || f.roll.kind === "none" || !(from <= to)) return [];
  const y0 = +from.slice(0, 4), m0 = +from.slice(5, 7) - 1;
  const count = (+to.slice(0, 4) - y0) * 12 + (+to.slice(5, 7) - 1 - m0) + 3; // a roll is in its month or the two before
  const out: string[] = [];
  for (let k = 0; k <= count; k++) {
    if (!f.months.includes(LETTERS[(m0 + k) % 12])) continue;
    const d = rollDay(f.roll, y0, m0 + k);
    if (d >= from && d <= to) out.push(d);
  }
  return out.sort();
}

/** The session a moment belongs to: from 18:00 New York it is the next trading day's; a holiday's morning too. */
export function futuresSessionDay(utcMs: number): string {
  const { date, mins } = nyClock(utcMs);
  const d = mins >= 18 * 60 ? isoOf(msOf(date) + DAY_MS) : date;
  return isNyseTradingDay(d) ? d : nextNyseTradingDay(d);
}

/** Whether futures trade at a moment: 18:00 New York the evening before a trading day to 17:00 on it. */
export function futuresOpen(utcMs: number): boolean {
  const { date, mins } = nyClock(utcMs);
  if (mins >= 17 * 60 && mins < 18 * 60) return false;
  return isNyseTradingDay(mins >= 18 * 60 ? isoOf(msOf(date) + DAY_MS) : date);
}

/** The estimated roll day of a symbol when it is one of the newest three sessions as of a moment, else null. */
export function recentRoll(symbol: string, utcMs: number): string | null {
  if (!isFuture(symbol)) return null;
  const session = futuresSessionDay(utcMs);
  const days = futuresRollDays(symbol, before(session, 2), session);
  return days[days.length - 1] ?? null;
}

/** futuresSessionDay by hour, kept: a chart asks for the same bars' on every draw. */
const sessionByHour = new Map<number, string>();
function hourSessionDay(sec: number): string {
  const h = Math.floor(sec / 3600);
  let d = sessionByHour.get(h);
  if (d === undefined) {
    if (sessionByHour.size > 50_000) sessionByHour.clear();
    sessionByHour.set(h, (d = futuresSessionDay(sec * 1000)));
  }
  return d;
}

export interface RollMark { time: string | number; index: number; day: string }

/** Where a chart marks the rolls: the first drawn bar of each roll's session. `times` are the drawn bars' (dates, or
 *  seconds on hourly bars), oldest first; a weekly bar carries its last day, so it takes the rolls of its week. A
 *  ticker may be a pair ("CLUSD/BZUSD"): either leg's roll. A roll with no bar within ten days is left out. */
export function rollMarks(ticker: string | null | undefined, times: readonly (string | number)[]): RollMark[] {
  const legs = key(ticker).split("/").filter(isFuture);
  if (!legs.length || !times.length) return [];
  const dayOf = (t: string | number) => (typeof t === "number" ? hourSessionDay(t) : t.slice(0, 10));
  const last = dayOf(times[times.length - 1]);
  const first = dayOf(times[0]);
  if (!/^\d{4}-\d\d-\d\d$/.test(first) || !/^\d{4}-\d\d-\d\d$/.test(last)) return [];
  const days = [...new Set(legs.flatMap((s) => futuresRollDays(s, first, last)))].sort();
  const out: RollMark[] = [];
  for (const day of days) {
    let lo = 0, hi = times.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (dayOf(times[mid]) < day) lo = mid + 1; else hi = mid; }
    if (lo >= times.length || msOf(dayOf(times[lo])) - msOf(day) > 10 * DAY_MS) continue;
    if (out[out.length - 1]?.index !== lo) out.push({ time: times[lo], index: lo, day });
  }
  return out;
}
