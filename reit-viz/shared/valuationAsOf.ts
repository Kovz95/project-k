// What day a valuation is from (docs/live-valuation-plan.md §4.4, P3).
//
// A price multiple has two dates: the close it uses (moved daily by the price
// extension) and the estimate it divides by (held from the last uploaded
// workbook). EV multiples have one: the workbook's, because the workbook has no
// share count to move them with. GET /api/valuation-asof sends the dates per
// name (server/valuationAsOf.ts); everything here is pure, shared by the page
// chip, the cell tooltips and scripts/test-valuation-asof.ts.
import { fyLabelOf } from "./fyLabels";
import { classifyPriceSeries, type PriceSeriesKind } from "./valuationRules";

/** "store": a workbook name rebuilt on the alert price store's bars (docs/one-price-source-plan.md step 6). */
export type PriceSource = "workbook" | "alert-db" | "store";

export interface TickerAsOf {
  /** Its last close: the day its price multiples and yields are at. */
  price: string | null;
  source: PriceSource;
  /** Its last workbook day with a price ÷ earnings multiple: the estimates are held from here. */
  estimates: string | null;
  /** Its last workbook day with an EV series. */
  ev: string | null;
  /** Why the daily price update couldn't reach it. */
  skipped?: string;
  /** Price-based series that stop before its last close (metric → last day). */
  older?: Record<string, string>;
  /** Valuation series other names have and this one doesn't. */
  lacks?: string[];
  /** It reported its Q4 after the workbook: from this day FY1 is the next year, on the workbook's
   *  FY2 estimate, and FY2 is that same year until the next upload (shared/fyLabels.ts). */
  rolled?: string;
}

export interface ValuationAsOf {
  mode: string;
  /** Last date of the uploaded workbook, and of the axis with the added days (null = no price update on). */
  workbookLastDate: string | null;
  extendedThrough: string | null;
  /** When the price update last rebuilt the data. */
  appliedAt: string | null;
  tickers: Record<string, TickerAsOf>;
  /** The screen export behind the Global Universe's price, market cap and P/E FY2. */
  globalUniverse: { exportDate: string | null };
}

/** Price-based kinds an as-of date matters for. */
export type ValuationKind = "moves" | "held-ev";
export function valuationKind(metric: string): ValuationKind | null {
  const k: PriceSeriesKind = classifyPriceSeries(metric);
  if (k === "price-earnings" || k === "price-other" || k === "yield") return "moves";
  return k === "held-ev" ? "held-ev" : null;
}

/** EV series: shown as of the workbook, not today's price. */
export const isHeldEv = (metric: string | null | undefined): boolean => !!metric && valuationKind(metric) === "held-ev";
export const EV_HELD_WHY = "EV isn't moved with the price: the workbook has no share count to do it with";

/** "2026-12-08" → "12-08"; with the year when it isn't `ref`'s. */
export function shortDay(d: string | null | undefined, ref?: string | null): string {
  if (!d) return "—";
  return ref && ref.slice(0, 4) !== d.slice(0, 4) ? d : d.slice(5);
}

const ROLLED_WHY = "The workbook has no later estimate, so FY1 and FY2 are the same year until the next upload.";

const SOURCE_LABEL: Record<PriceSource, string> = {
  workbook: "workbook", "alert-db": "alert price database", store: "price database (FMP)",
};

/** Names a symbol stands for: "A/B" is a pair, anything else itself. */
const legsOf = (symbol: string): string[] => symbol.split("/").map((s) => s.trim().toUpperCase()).filter(Boolean);

/** The dates behind one value: the metric's own last day when it stops before the name's close. */
export function asOfFor(data: ValuationAsOf | null | undefined, ticker: string, metric: string): { kind: ValuationKind; price: string | null; estimates: string | null; source: PriceSource; skipped?: string; stopped: boolean } | null {
  const kind = valuationKind(metric);
  const t = data?.tickers[ticker.trim().toUpperCase()];
  if (!kind || !t || t.lacks?.includes(metric)) return null;
  if (kind === "held-ev") return { kind, price: t.ev, estimates: t.ev, source: "workbook", stopped: false };
  const own = t.older?.[metric];
  return { kind, price: own ?? t.price, estimates: t.estimates, source: t.source, skipped: t.skipped, stopped: !!own };
}

/** The point of a plotted multiple (its ascending ISO dates) where its estimates stop being the
 *  workbook's own: the first at or past the estimate day, so a weekly bar holds it too. Null when
 *  the metric doesn't move with price or nothing was added after that day. */
export function heldFromTime(data: ValuationAsOf | null | undefined, ticker: string, metric: string, times: readonly string[]): string | null {
  const a = asOfFor(data, ticker, metric);
  if (a?.kind !== "moves" || !a.estimates || (a.stopped && a.price! <= a.estimates) || !times.length || !(times[times.length - 1] > a.estimates)) return null;
  return times.find((t) => t >= a.estimates!) ?? null;
}

/** Tooltip for one valuation number; undefined when the metric isn't one (or the name isn't in the workbook). */
export function valuationTitle(data: ValuationAsOf | null | undefined, ticker: string, metric: string): string | undefined {
  const legs = legsOf(ticker);
  const parts = legs.map((l) => {
    const a = asOfFor(data, l, metric);
    if (!a) return null;
    const who = legs.length > 1 ? `${l}: ` : "";
    const ref = data!.extendedThrough ?? data!.workbookLastDate;
    if (a.kind === "held-ev") return `${who}as of ${shortDay(a.price, ref)} (workbook). ${EV_HELD_WHY}.`;
    if (a.stopped) return `${who}last value ${shortDay(a.price, ref)}: the workbook has none after it.`;
    const rolled = data!.tickers[l].rolled, fy = rolled ? fyLabelOf(metric) : null;
    const roll = fy === 1 ? ` · FY1 is the next year since ${shortDay(rolled, ref)} (Q4 reported): the workbook's FY2 estimate` : fy === 2 ? ` · the same year as FY1 since ${shortDay(rolled, ref)} (Q4 reported), until the next upload` : "";
    // `?? a.source`: a state written before one price source step 8 part 3b may still say "yahoo" until its next run.
    return `${who}price ${shortDay(a.price, ref)} (${SOURCE_LABEL[a.source] ?? a.source}) · estimate held from ${shortDay(a.estimates, ref)} (workbook)${roll}${a.skipped ? ` · price not updated: ${a.skipped}` : ""}`;
  });
  const text = parts.filter(Boolean).join("\n");
  return text || undefined;
}

export interface AsOfSummary {
  /** The day most names' prices are at, and the workbook day their estimates are held from. */
  price: string | null;
  estimates: string | null;
  /** Set when the metrics include an EV series: the day it is from. */
  ev: string | null;
  /** True when some metric moves with price. */
  moves: boolean;
  /** Names whose price multiples are older than `price`. */
  older: { ticker: string; date: string; why: string }[];
  /** Set when the workbook stopped the multiple for every name on show: the latest day any has. */
  lastValue?: string;
  /** Names whose FY1 moved on a year after the workbook, when an FY1 or FY2 multiple is on show. */
  rolled: { ticker: string; date: string }[];
}

/** The earlier of a day and the page's own as-of day. */
const capDay = (d: string | null, asOf?: string | null): string | null => (d && asOf && asOf < d ? asOf : d);

const mostCommon = (xs: (string | null)[]): string | null => {
  const n = new Map<string, number>();
  for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
  // ties → the later day
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0]?.[0] ?? null;
};

const priceDays = new WeakMap<ValuationAsOf, string | null>();
/** The day most names' prices are at. */
export function commonPriceDay(data: ValuationAsOf): string | null {
  if (!priceDays.has(data)) priceDays.set(data, mostCommon(Object.values(data.tickers).map((t) => t.price)));
  return priceDays.get(data) ?? null;
}

/** A name whose price multiples (those of `metrics`, or all) are older than the rest of the
 *  workbook's: the day they are from and why. Null when it is current. A pair gives its older leg. */
export function olderThanRest(data: ValuationAsOf | null | undefined, symbol: string, metrics?: readonly (string | null | undefined)[]): { date: string; why: string } | null {
  const day = data && commonPriceDay(data);
  if (!day) return null;
  const moving = metrics?.filter((m): m is string => !!m && valuationKind(m) === "moves");
  if (moving && !moving.length) return null;
  let out: { date: string; why: string } | null = null;
  for (const leg of legsOf(symbol)) {
    const a = data!.tickers[leg];
    if (!a) continue;
    const hit = a.price && a.price < day ? { date: a.price, why: a.skipped ?? "no newer price" } : stoppedSeries(a, moving, day);
    if (hit && (!out || hit.date < out.date)) out = hit;
  }
  return out;
}
/** The earliest of these metrics that the workbook stops before `day`. */
function stoppedSeries(a: TickerAsOf, metrics: readonly string[] | undefined, day: string): { date: string; why: string } | null {
  const d = metrics?.map((m) => a.older?.[m]).filter((x): x is string => !!x).sort()[0];
  return d && d < day ? { date: d, why: "the workbook stops this multiple here" } : null;
}

/**
 * What a page showing `metrics` for `tickers` says about its valuations; null when none of the
 * metrics is one. `metrics` undefined = the page shows price multiples. `tickers` undefined =
 * every workbook name but `hidden`. Names outside the workbook carry no estimates and are ignored.
 * `asOf` = the page shows a past day: no date is later than it.
 */
export function summarizeAsOf(
  data: ValuationAsOf | null | undefined,
  metrics?: readonly (string | null | undefined)[],
  tickers?: readonly (string | null | undefined)[],
  hidden?: ReadonlySet<string>,
  asOf?: string | null,
): AsOfSummary | null {
  if (!data) return null;
  const shown = metrics?.filter((m): m is string => !!m);
  const moving = shown?.filter((m) => valuationKind(m) === "moves");
  const moves = !shown || moving!.length > 0;
  const hasEv = !!shown?.some(isHeldEv);
  if (!moves && !hasEv) return null;
  const valued = shown?.filter((m) => valuationKind(m));
  const names = (tickers
    ? [...new Set(tickers.flatMap((t) => (t ? legsOf(t) : [])))].filter((t) => data.tickers[t])
    : Object.keys(data.tickers).filter((t) => !hidden?.has(t)))
    .filter((t) => !valued || valued.some((m) => !data.tickers[t].lacks?.includes(m))); // no value here, no date
  if (!names.length) return null;
  const rows = names.map((t) => ({ ticker: t, a: data.tickers[t] }));
  const price = capDay(mostCommon(rows.map((r) => r.a.price)), asOf);
  const older: AsOfSummary["older"] = [];
  let nStopped = 0;
  if (moves && price) {
    for (const { ticker, a } of rows) {
      const stopped = stoppedSeries(a, moving, price);
      if (stopped) nStopped++;
      if (a.price && a.price < price) older.push({ ticker, date: a.price, why: a.skipped ?? "no newer price" });
      else if (stopped) older.push({ ticker, ...stopped });
    }
  }
  const rolled = !moves || (moving && !moving.some(fyLabelOf)) ? [] : rows.flatMap(({ ticker, a }) => (a.rolled && a.rolled <= (asOf ?? a.rolled) ? [{ ticker, date: a.rolled }] : []));
  const lastValue = moving?.length === 1 && nStopped === rows.length ? older.map((o) => o.date).sort().pop() : undefined;
  return {
    price, moves, older, rolled, ...(lastValue ? { lastValue } : {}),
    estimates: capDay(mostCommon(rows.map((r) => r.a.estimates)) ?? data.workbookLastDate, asOf),
    ev: hasEv ? capDay(mostCommon(rows.map((r) => r.a.ev)) ?? data.workbookLastDate, asOf) : null,
  };
}

/** The chip's words. */
export function asOfText(s: AsOfSummary, compact = false): string {
  const ref = s.price ?? s.ev;
  const parts: string[] = [];
  if (s.lastValue) parts.push(`${compact ? "" : "Valuations · "}last value ${shortDay(s.lastValue, ref)}`);
  else if (s.moves) {
    parts.push(compact ? `price ${shortDay(s.price, ref)}` : `Valuations · price ${shortDay(s.price, ref)}`, compact ? `est. ${shortDay(s.estimates, ref)}` : `estimates ${shortDay(s.estimates, ref)} (workbook)`);
    if (s.older.length) parts.push(`${s.older.length} name${s.older.length === 1 ? "" : "s"} older`);
    if (s.rolled.length && !compact) parts.push(`FY1 = FY2 for ${s.rolled.length} name${s.rolled.length === 1 ? "" : "s"}`);
  }
  if (s.ev) parts.push(s.moves ? `EV as of ${shortDay(s.ev, ref)}` : `${compact ? "" : "Valuations · "}EV as of ${shortDay(s.ev, ref)} (workbook)`);
  return parts.join(" · ");
}

/** The chip's tooltip: what moves, what doesn't, and the exceptions. */
export function asOfDetail(s: AsOfSummary, maxNames = 12): string {
  const lines: string[] = [];
  if (s.lastValue) lines.push(`The workbook has no value of this multiple after ${s.lastValue}.`);
  else if (s.moves) {
    lines.push(`Price ÷ earnings multiples and yields use the ${s.price} close.`);
    lines.push(`Their estimates are the workbook's, held from ${s.estimates} until the next upload.`);
  }
  if (s.rolled.length) {
    const names = s.rolled.slice(0, maxNames).map((r) => `${r.ticker} ${shortDay(r.date, s.price)}`).join(", ");
    lines.push(`${s.rolled.length === 1 ? "One name has" : `${s.rolled.length} names have`} reported Q4 since the workbook, so FY1 is the next year there, on the workbook's FY2 estimate. ${ROLLED_WHY}`, `${names}${s.rolled.length > maxNames ? ` and ${s.rolled.length - maxNames} more` : ""}`);
  }
  if (s.ev) lines.push(`EV multiples are as of ${s.ev}. ${EV_HELD_WHY}.`);
  if (s.older.length) {
    lines.push("", "Older:", ...s.older.slice(0, maxNames).map((o) => `${o.ticker} ${o.date}: ${o.why}`));
    if (s.older.length > maxNames) lines.push(`…and ${s.older.length - maxNames} more`);
  }
  return lines.join("\n");
}

/**
 * The two columns a CSV of valuations gains, and each row's values: none when no
 * metric in it is a valuation (omit `metrics` for a table that always shows one).
 */
export function asOfCsvCols(data: ValuationAsOf | null | undefined, metrics?: readonly (string | null | undefined)[], asOf?: string | null): { headers: string[]; row: (symbol: string, day?: string | null) => string[] } {
  if (metrics && !metrics.some((m) => !!m && valuationKind(m))) return { headers: [], row: () => [] };
  const moving = metrics?.filter((m): m is string => !!m && valuationKind(m) === "moves");
  return { headers: ["price_as_of", "estimate_as_of"], row: (symbol, day) => asOfCsv(data, symbol, day ?? asOf, moving?.length === 1 ? moving[0] : undefined) };
}
/** One row's two dates: the older leg of a pair, blank for a name outside the workbook. With the
 *  table's one multiple, a name the workbook stopped it for gives the multiple's own last day. */
export function asOfCsv(data: ValuationAsOf | null | undefined, symbol: string, asOf?: string | null, metric?: string): [string, string] {
  const legs = legsOf(symbol).map((l) => data?.tickers[l]);
  if (!legs.length || legs.some((a) => !a)) return ["", ""];
  const oldest = (xs: (string | null)[]) => (xs.some((x) => !x) ? null : (xs as string[]).sort()[0]);
  const own = (a: TickerAsOf) => (metric ? a.older?.[metric] : undefined);
  return [capDay(oldest(legs.map((a) => own(a!) ?? a!.price)), asOf) ?? "", capDay(oldest(legs.map((a) => own(a!) ?? a!.estimates)), asOf) ?? ""];
}
