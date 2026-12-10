// Exchange timetable + session engine for the Market Hours tab (docs/market-hours-plan.md).
//
// Times are stored ONLY as exchange-local wall clock + IANA zone. Everything shown in
// London time is derived per date, so UK, US, EU and Southern-hemisphere clock changes
// all fall out of the Intl tz database. Never store a London time, a UTC time or an offset.
//
// A session belongs to the exchange's LOCAL trading date: an ASX Tuesday can open on
// Monday night in London, and a Nasdaq Monday overnight session starts on Sunday evening.
//
// This table is hand-kept: FMP has no pre/post data, returns snapshot offsets and is stale
// for some markets (it still showed B3 closing 16:55 after B3 moved to 17:55 on 2026-11-03).
// FMP supplies holidays and early closes only (server/marketHolidays.ts).

export type SessionKind = "pre" | "openAuction" | "core" | "lunch" | "closeAuction" | "post" | "overnight";

export interface Session {
  kind: SessionKind;
  /** Exchange-local "HH:mm". */
  start: string;
  /** Exchange-local "HH:mm". At or before `start` means it ends the next day. */
  end: string;
  /** True when orders can actually execute; false for order-entry and auction call phases. */
  tradable: boolean;
  /** The session starts on the evening BEFORE its trading date (US overnight). */
  prevDay?: boolean;
  /** Fixed end on an early-close day, instead of keeping the session's normal length. */
  earlyEnd?: string;
}

export interface Schedule {
  /** First local trading date this applies to; null = always. The latest match wins. */
  from: string | null;
  /** Applies only while US clocks are (true) or are not (false) on daylight time. */
  usDst?: boolean;
  sessions: Session[];
}

export interface ExchangeDef {
  id: string;
  name: string;
  short: string;
  region: "Americas" | "Europe" | "Asia-Pacific";
  tz: string;
  /** FMP `holidays-by-exchange` code. */
  fmpCode: string;
  /** Trading weekdays, 0 = Sunday. */
  weekdays: number[];
  /** Added to FMP's adjCloseTime to reach the end of continuous trading: FMP quotes
   *  Euronext's auction END (14:05) and ASX's auction START (14:10), both 14:00 trading. */
  earlyCloseShiftMin?: number;
  schedules: Schedule[];
  source: string;
  /** primary = the exchange's own page or circular; secondary = press or data vendors. */
  quality: "primary" | "secondary";
  verifiedOn: string;
  note?: string;
}

const WEEK = [1, 2, 3, 4, 5];
const VERIFIED = "2026-11-06";
const s = (kind: SessionKind, start: string, end: string, tradable: boolean, extra?: Partial<Session>): Session =>
  ({ kind, start, end, tradable, ...extra });

const US_DAY: Session[] = [
  s("pre", "04:00", "09:30", true),
  s("core", "09:30", "16:00", true),
  s("post", "16:00", "20:00", true, { earlyEnd: "17:00" }),
];

export const EXCHANGES: ExchangeDef[] = [
  {
    id: "us", name: "NYSE / Nasdaq", short: "NYSE", region: "Americas", tz: "America/New_York", fmpCode: "NYSE", weekdays: WEEK,
    schedules: [
      { from: null, sessions: US_DAY },
      // TARGET date, conditional on SIP readiness and remaining SEC sign-offs. The first night
      // session starts Sun 6 Dec 21:00 ET and belongs to trade date Mon 7 Dec. Move this if it slips.
      { from: "2026-12-07", sessions: [s("overnight", "21:00", "04:00", true, { prevDay: true }), ...US_DAY] },
    ],
    source: "https://www.skadden.com/insights/publications/2026/10/nyse-arca-and-nasdaq-to-launch-extended-trading",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "Pre and post are NYSE Arca / Nasdaq extended hours. The overnight session is a target date, and only exchange-member brokers can access it.",
  },
  {
    id: "tsx", name: "Toronto (TSX)", short: "TSX", region: "Americas", tz: "America/Toronto", fmpCode: "TSX", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("pre", "07:00", "09:30", false),
      s("core", "09:30", "16:00", true),
      s("post", "16:15", "17:00", true),
    ] }],
    source: "https://tsx.com/en/trading/calendars-and-trading-hours/trading-hours",
    quality: "primary", verifiedOn: VERIFIED,
    note: "Pre-open takes orders without executing. The 16:15 to 17:00 session trades only at the last sale price.",
  },
  {
    id: "b3", name: "São Paulo (B3)", short: "B3", region: "Americas", tz: "America/Sao_Paulo", fmpCode: "SAO", weekdays: WEEK,
    schedules: [
      // Brazil has no DST, but B3 moves its close to track US clocks.
      { from: null, usDst: false, sessions: [
        s("pre", "09:45", "10:00", false),
        s("core", "10:00", "17:55", true),
        s("closeAuction", "17:55", "18:00", false),
      ] },
      { from: null, usDst: true, sessions: [
        s("pre", "09:45", "10:00", false),
        s("core", "10:00", "16:55", true),
        s("closeAuction", "16:55", "17:00", false),
      ] },
    ],
    source: "https://www.jornaldocomercio.com/economia/2026/10/1268516-b3-amplia-horario-de-negociacao-ate-17h55-a-partir-de-3-11-com-fim-do-horario-de-verao-nos-eua.html",
    quality: "primary", verifiedOn: VERIFIED,
    note: "B3 sets each switch by circular, usually the first trading day after the US change. There is no equity after-market except on option expiry dates.",
  },
  {
    id: "lse", name: "London (LSE)", short: "LSE", region: "Europe", tz: "Europe/London", fmpCode: "LSE", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("openAuction", "07:50", "08:00", false),
      s("core", "08:00", "16:30", true),
      s("closeAuction", "16:30", "16:35", false),
    ] }],
    source: "https://www.londonstockexchange.com/equities-trading/business-days",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "Closures come from the LSE calendar. Auction times are from secondary sources, as the LSE publishes them in a parameters file.",
  },
  {
    id: "euronext", name: "Euronext (Paris, Amsterdam)", short: "Euronext", region: "Europe", tz: "Europe/Paris", fmpCode: "PAR", weekdays: WEEK,
    earlyCloseShiftMin: -5,
    schedules: [{ from: null, sessions: [
      s("pre", "07:15", "09:00", false),
      s("core", "09:00", "17:30", true),
      s("closeAuction", "17:30", "17:35", false),
      s("post", "17:35", "17:40", true),
    ] }],
    source: "https://www.newtrading.io/?p=15548",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "Pre-open takes orders without executing. 17:35 to 17:40 is Trading at Last, at the closing price only.",
  },
  {
    id: "xetra", name: "Frankfurt (Xetra)", short: "Xetra", region: "Europe", tz: "Europe/Berlin", fmpCode: "XETRA", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("openAuction", "08:50", "09:00", false),
      s("core", "09:00", "17:30", true),
      s("closeAuction", "17:30", "17:35", false),
    ] }],
    source: "https://live.deutsche-boerse.com/en/handeln/trading-calendar",
    quality: "primary", verifiedOn: VERIFIED,
    note: "The opening and closing auction start times are Deutsche Börse's. The 17:35 auction end is from secondary sources.",
  },
  {
    id: "six", name: "Zurich (SIX)", short: "SIX", region: "Europe", tz: "Europe/Zurich", fmpCode: "SIX", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("pre", "06:00", "09:00", false),
      s("core", "09:00", "17:20", true),
      s("closeAuction", "17:20", "17:30", false),
      s("post", "17:30", "17:40", true),
    ] }],
    source: "https://www.six-group.com/en/products-services/the-swiss-stock-exchange/trading/trading-provisions/trading-hours.html",
    quality: "primary", verifiedOn: VERIFIED,
    note: "Blue chip segment. 17:30 to 17:40 is Trading at Last, at the closing price only. Other segments differ.",
  },
  {
    id: "jpx", name: "Tokyo (TSE)", short: "Tokyo", region: "Asia-Pacific", tz: "Asia/Tokyo", fmpCode: "JPX", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("pre", "08:00", "09:00", false),
      s("core", "09:00", "11:30", true),
      s("lunch", "11:30", "12:30", false),
      s("core", "12:30", "15:25", true),
      s("closeAuction", "15:25", "15:30", false),
    ] }],
    source: "https://www.newtrading.io/?p=15612",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "The JPX site blocked automated checks, so this rests on secondary sources.",
  },
  {
    id: "hkex", name: "Hong Kong (HKEX)", short: "HKEX", region: "Asia-Pacific", tz: "Asia/Hong_Kong", fmpCode: "HKSE", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("openAuction", "09:00", "09:30", false),
      s("core", "09:30", "12:00", true),
      s("lunch", "12:00", "13:00", false),
      s("core", "13:00", "16:00", true),
      s("closeAuction", "16:00", "16:10", false),
    ] }],
    source: "https://www.hkex.com.hk/Services/Trading-hours-and-Severe-Weather-Arrangements/Trading-Hours/Securities-Market?sc_lang=en",
    quality: "primary", verifiedOn: VERIFIED,
    note: "The closing auction ends at a random moment between 16:08 and 16:10.",
  },
  {
    id: "china", name: "Shanghai / Shenzhen", short: "Shanghai", region: "Asia-Pacific", tz: "Asia/Shanghai", fmpCode: "SHH", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("openAuction", "09:15", "09:25", false),
      s("core", "09:30", "11:30", true),
      s("lunch", "11:30", "13:00", false),
      s("core", "13:00", "14:57", true),
      s("closeAuction", "14:57", "15:00", false),
    ] }],
    source: "https://www.hkex.com.hk/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2018/20180817_CT_099_18?sc_lang=en",
    quality: "primary", verifiedOn: VERIFIED,
    note: "FMP's holiday data ends with the October 2026 closures, so later dates read Not confirmed.",
  },
  {
    id: "nse", name: "Mumbai (NSE)", short: "NSE", region: "Asia-Pacific", tz: "Asia/Kolkata", fmpCode: "NSE", weekdays: WEEK,
    schedules: [
      { from: null, sessions: [
        s("pre", "09:00", "09:15", false),
        s("core", "09:15", "15:15", true),
        s("closeAuction", "15:15", "15:35", false),
        s("post", "15:50", "16:00", true),
      ] },
      // SEBI circular of 2026-10-15.
      { from: "2026-12-07", sessions: [
        s("pre", "09:00", "09:15", false),
        s("core", "09:15", "15:30", true),
        s("closeAuction", "15:30", "15:40", false),
        s("post", "15:50", "16:00", true),
      ] },
    ],
    source: "https://www.tick2trade.com/blogs/sebi-revises-nse-closing-auction-session-rules",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "The closing auction covers stocks with derivatives; others trade to 15:30. The post-close session trades at the closing price. Special sessions such as Muhurat trading are not shown.",
  },
  {
    id: "krx", name: "Seoul (KRX)", short: "KRX", region: "Asia-Pacific", tz: "Asia/Seoul", fmpCode: "KSC", weekdays: WEEK,
    schedules: [{ from: null, sessions: [
      s("openAuction", "08:30", "09:00", false),
      s("core", "09:00", "15:20", true),
      s("closeAuction", "15:20", "15:30", false),
      s("post", "16:00", "20:00", true),
    ] }],
    source: "https://www.koreaherald.com/article/10871647",
    quality: "secondary", verifiedOn: VERIFIED,
    note: "The after-market to 20:00 launched on 2026-09-14. Nextrade, a separate venue, also trades 08:00 to 20:00 and is not shown.",
  },
  {
    id: "asx", name: "Sydney (ASX)", short: "ASX", region: "Asia-Pacific", tz: "Australia/Sydney", fmpCode: "ASX", weekdays: WEEK,
    earlyCloseShiftMin: -10,
    schedules: [{ from: null, sessions: [
      s("pre", "07:00", "10:00", false),
      s("core", "10:00", "16:00", true),
      s("closeAuction", "16:00", "16:12", false),
    ] }],
    source: "https://www.asx.com.au/markets/market-resources/trading-hours-calendar/cash-market-trading-hours",
    quality: "primary", verifiedOn: VERIFIED,
    note: "Pre-open takes orders without executing. ASX pages differ by a minute on the closing auction end.",
  },
];

// ── Holidays ────────────────────────────────────────────────────────────────

export interface HolidayRow {
  date: string;
  name: string;
  closed: boolean;
  /** Exchange-local "HH:mm", as FMP states it (see earlyCloseShiftMin). */
  adjClose?: string | null;
}
export interface ExchangeHolidays {
  rows: HolidayRow[];
  /** Last date the calendar is known to reach. Later dates are "not confirmed", never "open". */
  coveredThrough: string | null;
}
export type HolidayMap = Record<string, ExchangeHolidays>;

/** Fills FMP gaps from the exchange's own calendar. Wins over FMP on the same date. Top up yearly. */
export const MANUAL_HOLIDAYS: Record<string, ExchangeHolidays> = {
  lse: {
    coveredThrough: "2027-12-31",
    rows: [
      { date: "2027-01-01", name: "New Year's Day", closed: true },
      { date: "2027-03-26", name: "Good Friday", closed: true },
      { date: "2027-03-29", name: "Easter Monday", closed: true },
      { date: "2027-05-03", name: "Early May Bank Holiday", closed: true },
      { date: "2027-05-31", name: "Spring Bank Holiday", closed: true },
      { date: "2027-08-30", name: "Summer Bank Holiday", closed: true },
      { date: "2027-12-24", name: "Christmas half day", closed: false, adjClose: "12:30" },
      { date: "2027-12-27", name: "Christmas Day (substitute)", closed: true },
      { date: "2027-12-28", name: "Boxing Day (substitute)", closed: true },
      { date: "2027-12-31", name: "New Year's half day", closed: false, adjClose: "12:30" },
    ],
  },
};

/** FMP `holidays-by-exchange` rows → HolidayRow. Half days carry isClosed: null, not false. */
export function normaliseFmpHolidays(raw: unknown): HolidayRow[] {
  if (!Array.isArray(raw)) return [];
  const out: HolidayRow[] = [];
  for (const r of raw) {
    const date = typeof r?.date === "string" ? r.date.slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const adj = typeof r?.adjCloseTime === "string" && /^\d{2}:\d{2}/.test(r.adjCloseTime) ? r.adjCloseTime.slice(0, 5) : null;
    if (r?.isClosed !== true && !adj) continue;
    out.push({ date, name: String(r?.name ?? "Holiday"), closed: r?.isClosed === true, adjClose: r?.isClosed === true ? null : adj });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Merge FMP rows with the manual list for every exchange. */
export function buildHolidayMap(fmpByCode: Record<string, HolidayRow[]>): HolidayMap {
  const out: HolidayMap = {};
  for (const ex of EXCHANGES) {
    const manual = MANUAL_HOLIDAYS[ex.id];
    const byDate = new Map<string, HolidayRow>();
    for (const r of fmpByCode[ex.fmpCode] ?? []) byDate.set(r.date, r);
    for (const r of manual?.rows ?? []) byDate.set(r.date, r);
    const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const fmpLast = (fmpByCode[ex.fmpCode] ?? []).reduce<string | null>((m, r) => (m === null || r.date > m ? r.date : m), null);
    const manualLast = manual?.coveredThrough ?? null;
    out[ex.id] = { rows, coveredThrough: [fmpLast, manualLast].filter((d): d is string => !!d).sort().pop() ?? null };
  }
  return out;
}

// ── Time primitives ─────────────────────────────────────────────────────────

export const LONDON = "Europe/London";
const DAY_MS = 86_400_000;

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFormat(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}
function zoneParts(utcMs: number, tz: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of partsFormat(tz).formatToParts(new Date(utcMs))) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** Minutes the zone is ahead of UTC at this instant. */
export function tzOffsetMin(tz: string, utcMs: number): number {
  const p = zoneParts(utcMs, tz);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((wall - Math.floor(utcMs / 1000) * 1000) / 60_000);
}

const toMin = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const fromMin = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}
export const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Local wall time in `tz` → UTC ms. The second pass settles dates near a clock change. */
export function zonedToUtc(date: string, hhmm: string, tz: string): number {
  const wall = Date.parse(`${date}T${hhmm}:00Z`);
  const first = wall - tzOffsetMin(tz, wall) * 60_000;
  return wall - tzOffsetMin(tz, first) * 60_000;
}

/** "YYYY-MM-DD" of this instant in `tz`. */
export function dateInZone(utcMs: number, tz: string): string {
  const p = zoneParts(utcMs, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
/** "HH:mm" of this instant in `tz`. */
export function timeInZone(utcMs: number, tz: string): string {
  const p = zoneParts(utcMs, tz);
  return fromMin(p.hour * 60 + p.minute);
}
/** Whole days between a trading date and the date this instant falls on in `tz`. */
export function dayDelta(utcMs: number, tradingDate: string, tz: string): number {
  return Math.round((Date.parse(`${dateInZone(utcMs, tz)}T12:00:00Z`) - Date.parse(`${tradingDate}T12:00:00Z`)) / DAY_MS);
}
/** "14:30" → "2:30pm" for display. The engine stays on 24-hour strings. */
export function to12h(hhmm: string, seconds?: string): string {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3, 5)}${seconds ? `:${seconds}` : ""}${h < 12 ? "am" : "pm"}`;
}
/** Every 24-hour time inside a sentence or range, in 12-hour form. */
export const to12hText = (text: string): string => text.replace(/\b\d\d:\d\d\b/g, (m) => to12h(m));
/** Hours ahead of or behind, e.g. "+9h", "−5h", "+5h 30m". */
export function offsetLabel(min: number): string {
  if (min === 0) return "0h";
  const a = Math.abs(min);
  return `${min < 0 ? "−" : "+"}${Math.floor(a / 60)}h${a % 60 ? ` ${a % 60}m` : ""}`;
}

/** US clocks on daylight time on this date (checked at noon UTC; changes land at 07:00 UTC or earlier). */
export function isUsDst(date: string): boolean {
  const NY = "America/New_York";
  return tzOffsetMin(NY, Date.parse(`${date}T12:00:00Z`)) > tzOffsetMin(NY, Date.parse(`${date.slice(0, 4)}-01-15T12:00:00Z`));
}

// ── Sessions ────────────────────────────────────────────────────────────────

export function scheduleFor(ex: ExchangeDef, date: string): Schedule {
  const us = isUsDst(date);
  const match = ex.schedules.filter((sc) => (sc.from === null || sc.from <= date) && (sc.usDst === undefined || sc.usDst === us));
  return match[match.length - 1] ?? ex.schedules[0];
}

/** Cut a day's sessions down to an early close. Later auctions and post sessions move up with it. */
export function applyEarlyClose(ex: ExchangeDef, sessions: Session[], adjClose: string): Session[] {
  const cores = sessions.filter((x) => x.kind === "core");
  const normalEnd = toMin(cores[cores.length - 1].end);
  const close = toMin(adjClose) + (ex.earlyCloseShiftMin ?? 0);
  const shift = close - normalEnd;
  const out: Session[] = [];
  for (const x of sessions) {
    if (x.kind === "core" || x.kind === "lunch") {
      if (toMin(x.start) >= close) continue;
      out.push(toMin(x.end) > close ? { ...x, end: fromMin(close) } : x);
    } else if (x.kind === "closeAuction" || x.kind === "post") {
      out.push({ ...x, start: fromMin(toMin(x.start) + shift), end: x.earlyEnd ?? fromMin(toMin(x.end) + shift) });
    } else out.push(x);
  }
  return out;
}

export interface ResolvedSession extends Session { startUtc: number; endUtc: number }
export type DayState = "trading" | "early" | "holiday" | "weekend";
export interface DayPlan {
  exchange: ExchangeDef;
  /** The exchange's local trading date. */
  date: string;
  state: DayState;
  holidayName?: string;
  /** The date is past the holiday calendar's reach, so a closure can't be ruled out. */
  unconfirmed: boolean;
  sessions: ResolvedSession[];
}

function resolve(ex: ExchangeDef, date: string, x: Session): ResolvedSession {
  const startDate = x.prevDay ? addDays(date, -1) : date;
  const endDate = x.prevDay ? date : toMin(x.end) <= toMin(x.start) ? addDays(date, 1) : date;
  return { ...x, startUtc: zonedToUtc(startDate, x.start, ex.tz), endUtc: zonedToUtc(endDate, x.end, ex.tz) };
}

/** Everything about one exchange's local trading date. */
export function dayPlan(ex: ExchangeDef, date: string, holidays?: HolidayMap): DayPlan {
  const h = holidays?.[ex.id];
  const unconfirmed = !h?.coveredThrough || date > h.coveredThrough;
  if (!ex.weekdays.includes(weekdayOf(date))) return { exchange: ex, date, state: "weekend", unconfirmed: false, sessions: [] };
  const row = h?.rows.find((r) => r.date === date);
  if (row?.closed) return { exchange: ex, date, state: "holiday", holidayName: row.name, unconfirmed: false, sessions: [] };
  const base = scheduleFor(ex, date).sessions;
  const list = row?.adjClose ? applyEarlyClose(ex, base, row.adjClose) : base;
  return {
    exchange: ex, date, state: row?.adjClose ? "early" : "trading", holidayName: row?.name, unconfirmed,
    sessions: list.map((x) => resolve(ex, date, x)).sort((a, b) => a.startUtc - b.startUtc),
  };
}

/** The trading date live view shows: the market's own date, rolled past its weekend so a
 *  closed market shows its next session. A holiday stays put, so it is visible. */
export function liveTradingDate(ex: ExchangeDef, nowUtc: number): string {
  let date = dateInZone(nowUtc, ex.tz);
  for (let i = 0; i < 7 && !ex.weekdays.includes(weekdayOf(date)); i++) date = addDays(date, 1);
  return date;
}

export interface Span { startUtc: number; endUtc: number; tradable: boolean }
export interface DaySummary {
  pre: Span | null;
  open: number | null;
  lunch: Span | null;
  close: number | null;
  post: Span | null;
  overnight: Span | null;
}
function span(list: ResolvedSession[]): Span | null {
  if (!list.length) return null;
  return { startUtc: Math.min(...list.map((x) => x.startUtc)), endUtc: Math.max(...list.map((x) => x.endUtc)), tradable: list.some((x) => x.tradable) };
}
/** The table's columns. Close = the end of continuous trading; any closing auction is in Post. */
export function summarise(plan: DayPlan): DaySummary {
  const of = (...k: SessionKind[]) => plan.sessions.filter((x) => k.includes(x.kind));
  const core = of("core");
  return {
    pre: span(of("pre", "openAuction")),
    open: core.length ? core[0].startUtc : null,
    lunch: span(of("lunch")),
    close: core.length ? core[core.length - 1].endUtc : null,
    post: span(of("closeAuction", "post")),
    overnight: span(of("overnight")),
  };
}

// ── Live status ─────────────────────────────────────────────────────────────

export type LiveState = "open" | "pre" | "auction" | "lunch" | "post" | "overnight" | "closed";
export interface LiveStatus {
  state: LiveState;
  next: { label: string; atUtc: number } | null;
}
const LIVE: Record<SessionKind, LiveState> = {
  core: "open", pre: "pre", openAuction: "auction", closeAuction: "auction", lunch: "lunch", post: "post", overnight: "overnight",
};
const START_LABEL: Record<SessionKind, string> = {
  core: "Opens", pre: "Pre-market", openAuction: "Opening auction", closeAuction: "Closing auction", lunch: "Lunch", post: "Post-market", overnight: "Overnight",
};
const END_LABEL: Record<SessionKind, string> = {
  core: "Closes", pre: "Pre ends", openAuction: "Auction ends", closeAuction: "Auction ends", lunch: "Lunch ends", post: "Post ends", overnight: "Overnight ends",
};

export function statusAt(ex: ExchangeDef, nowUtc: number, holidays?: HolidayMap): LiveStatus {
  const today = dateInZone(nowUtc, ex.tz);
  const plans: DayPlan[] = [];
  for (let i = -1; i <= 12; i++) plans.push(dayPlan(ex, addDays(today, i), holidays));
  const sessions = plans.flatMap((p) => p.sessions);
  const current = sessions.find((x) => x.startUtc <= nowUtc && nowUtc < x.endUtc);
  // Starts outrank ends, and core outranks the rest, when two events share an instant.
  const events = sessions.flatMap((x) => [
    { at: x.startUtc, label: START_LABEL[x.kind], rank: x.kind === "core" ? 0 : x.kind === "lunch" ? 1 : 3 },
    { at: x.endUtc, label: END_LABEL[x.kind], rank: x.kind === "core" ? 2 : 4 },
  ]).filter((e) => e.at > nowUtc).sort((a, b) => a.at - b.at || a.rank - b.rank);
  return {
    state: current ? LIVE[current.kind] : "closed",
    next: events.length ? { label: events[0].label, atUtc: events[0].at } : null,
  };
}

// ── Clock changes ───────────────────────────────────────────────────────────

export interface ClockChange { date: string; tz: string; fromMin: number; toMin: number }

/** Offset changes in `tz`, scanned daily so no transition date is hardcoded. */
export function clockChanges(tz: string, fromUtc: number, toUtc: number): ClockChange[] {
  const out: ClockChange[] = [];
  let t = Math.floor(fromUtc / DAY_MS) * DAY_MS + DAY_MS / 2;
  let prev = tzOffsetMin(tz, t);
  for (t += DAY_MS; t <= toUtc; t += DAY_MS) {
    const cur = tzOffsetMin(tz, t);
    if (cur !== prev) out.push({ date: new Date(t).toISOString().slice(0, 10), tz, fromMin: prev, toMin: cur });
    prev = cur;
  }
  return out;
}

export interface ChangeEffect { exchange: ExchangeDef; before: string; after: string }
export interface ClockChangeDay { date: string; zones: ClockChange[]; effects: ChangeEffect[] }

function coreRange(ex: ExchangeDef, date: string, home: string): string {
  const cores = scheduleFor(ex, date).sessions.filter((x) => x.kind === "core");
  const open = zonedToUtc(date, cores[0].start, ex.tz);
  const close = zonedToUtc(date, cores[cores.length - 1].end, ex.tz);
  return `${timeInZone(open, home)}–${timeInZone(close, home)}`;
}

/** Every upcoming clock change in `home` (the reader's zone) or an exchange zone, with what moves in home time. */
export function upcomingChanges(fromUtc: number, toUtc: number, home: string = LONDON): ClockChangeDay[] {
  const zones = Array.from(new Set([home, ...EXCHANGES.map((e) => e.tz)]));
  const byDate = new Map<string, ClockChange[]>();
  for (const tz of zones) for (const c of clockChanges(tz, fromUtc, toUtc)) byDate.set(c.date, [...(byDate.get(c.date) ?? []), c]);
  return Array.from(byDate.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([date, list]) => ({
    date,
    zones: list,
    effects: EXCHANGES.map((exchange) => ({ exchange, before: coreRange(exchange, addDays(date, -1), home), after: coreRange(exchange, addDays(date, 1), home) }))
      .filter((e) => e.before !== e.after),
  }));
}

export interface GapWindow {
  from: string;
  to: string;
  /** When US markets open in the reader's zone meanwhile, "HH:mm". */
  usOpen: string;
  /** Minutes later than before and after it, or null when those two differ (Sydney). */
  shiftMin: number | null;
}

/** Longer than any stretch between two places' clock changes; a season isn't a gap. */
const GAP_MAX_DAYS = 50;

/** Short stretches when US clocks and those in `home` are out of step, so US markets open at an unusual hour there. */
export function usClockGaps(fromUtc: number, toUtc: number, home: string = LONDON): GapWindow[] {
  const us = EXCHANGES[0];
  const runs: Array<{ from: string; to: string; days: number; ahead: number }> = [];
  for (let t = Math.floor(fromUtc / DAY_MS) * DAY_MS + DAY_MS / 2; t <= toUtc; t += DAY_MS) {
    const date = new Date(t).toISOString().slice(0, 10);
    const ahead = tzOffsetMin(home, t) - tzOffsetMin(us.tz, t);
    const run = runs[runs.length - 1];
    if (run?.ahead === ahead) { run.to = date; run.days++; } else runs.push({ from: date, to: date, days: 1, ahead });
  }
  // The usual gap is the one most days have: a window that starts inside a short stretch still finds it.
  const days = new Map<number, number>();
  for (const r of runs) days.set(r.ahead, (days.get(r.ahead) ?? 0) + r.days);
  const usual = Array.from(days.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
  return runs
    .map((r, i) => ({ r, before: runs[i - 1]?.ahead ?? runs[i + 1]?.ahead, after: runs[i + 1]?.ahead ?? runs[i - 1]?.ahead }))
    .filter(({ r }) => r.ahead !== usual && r.days <= GAP_MAX_DAYS)
    .map(({ r, before, after }) => ({
      from: r.from, to: r.to, usOpen: timeInZone(zonedToUtc(r.to, "09:30", us.tz), home),
      shiftMin: before !== undefined && before === after ? r.ahead - before : null,
    }));
}
