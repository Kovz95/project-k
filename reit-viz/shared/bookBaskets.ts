// The Book's two baskets (docs/book-baskets-plan.md): the longs as one basket and the shorts as another, each charted
// like a stock. This is the rule alone, pure, so the browser's baskets (client/src/lib/bookBaskets.ts), the Book page
// and the connector read the same one.
//
// - A scheme picked on the Book weights both legs (§3a): your sizes (the default), equal, market cap or inverse
//   volatility. Each is a scheme the basket index already computes (server/basketIndex.ts).
// - Your sizes: each name's |Size %| as a share of its leg. A name with no size (blank or 0) takes the average size of
//   the sized names on its side; a side with no sizes is equally weighted (§3, D2).
// - The ids are the ones the Book's tag baskets had (`auto:tag:sys-book:Long` / `:Short`), so a saved chart, a page's
//   basket choice or a workspace that named them opens these. They are derived baskets: read-only, and the server
//   refuses an `auto:` id on a save.

export type BookBasketSide = "long" | "short";
export type BookBasketScheme = "sizes" | "equal" | "market_cap" | "inverse_vol";
export type BookBasketRebalance = "daily" | "monthly" | "quarterly" | "none";

export interface BookBasketChoice {
  weighting: BookBasketScheme;
  rebalance: BookBasketRebalance;
  /** Sessions of daily returns inverse volatility reads. */
  volLookback: number;
}

/** The server pref the choice is kept in, for every device (not per data mode: the Book isn't). */
export const BOOK_BASKETS_PREF = "reit-viz:book-baskets";

export const BOOK_BASKET_SCHEMES: readonly BookBasketScheme[] = ["sizes", "equal", "market_cap", "inverse_vol"];
export const BOOK_BASKET_REBALANCES: readonly BookBasketRebalance[] = ["daily", "monthly", "quarterly", "none"];

export const BOOK_BASKET_SCHEME_LABELS: Record<BookBasketScheme, string> = {
  sizes: "Your sizes",
  equal: "Equal",
  market_cap: "Market cap",
  inverse_vol: "Inverse volatility",
};

export const BOOK_BASKET_REBALANCE_LABELS: Record<BookBasketRebalance, string> = {
  daily: "Daily",
  monthly: "Monthly",
  quarterly: "Quarterly",
  none: "Never (drift)",
};

/** The rebalance a scheme starts with when it is picked. Market cap reads the caps afresh every day and ignores it. */
export const BOOK_BASKET_DEFAULT_REBALANCE: Record<BookBasketScheme, BookBasketRebalance> = {
  sizes: "daily",
  equal: "daily",
  market_cap: "daily",
  inverse_vol: "monthly",
};

export const BOOK_BASKET_DEFAULTS: BookBasketChoice = { weighting: "sizes", rebalance: "daily", volLookback: 60 };

export const BOOK_BASKET_IDS: Record<BookBasketSide, string> = {
  long: "auto:tag:sys-book:Long",
  short: "auto:tag:sys-book:Short",
};

export const BOOK_BASKET_NAMES: Record<BookBasketSide, string> = {
  long: "Book: longs",
  short: "Book: shorts",
};

/** The side a Book basket id stands for, or null. */
export function bookBasketSide(id: string): BookBasketSide | null {
  return id === BOOK_BASKET_IDS.long ? "long" : id === BOOK_BASKET_IDS.short ? "short" : null;
}

/** A stored choice read back: anything missing or unknown is the default. */
export function normBookBasketChoice(v: unknown): BookBasketChoice {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const weighting = (BOOK_BASKET_SCHEMES as readonly unknown[]).includes(o.weighting) ? (o.weighting as BookBasketScheme) : BOOK_BASKET_DEFAULTS.weighting;
  const rebalance = (BOOK_BASKET_REBALANCES as readonly unknown[]).includes(o.rebalance) ? (o.rebalance as BookBasketRebalance) : BOOK_BASKET_DEFAULT_REBALANCE[weighting];
  const lb = Number(o.volLookback);
  const volLookback = Number.isFinite(lb) && lb >= 10 && lb <= 504 ? Math.round(lb) : BOOK_BASKET_DEFAULTS.volLookback;
  return { weighting, rebalance, volLookback };
}

/** A position as the rule reads it: its symbol and its size in % of capital (a short's may be stored negative). */
export interface BookLegPosition {
  t: string;
  w: number | null;
}

/** How your sizes set a leg's weights. */
export type BookSizeRule =
  | "sizes" // every name has a size
  | "some" // some names had no size and took the side's average
  | "none" // no name has a size: equal weight
  | "empty"; // no names on the side

export interface BookLegWeights {
  /** Each name's share of its leg (they add to 1), in the side's order. */
  weights: Record<string, number>;
  rule: BookSizeRule;
  /** Names with no size, which took the side's average. */
  filled: string[];
}

const sizeOf = (w: number | null): number | null => (w === null || !Number.isFinite(w) || w === 0 ? null : Math.abs(w));

/** Your sizes as shares of one leg (§3). */
export function bookLegWeights(positions: BookLegPosition[]): BookLegWeights {
  const seen = new Set<string>();
  const ps = positions.filter((p) => p.t && !seen.has(p.t) && (seen.add(p.t), true));
  if (!ps.length) return { weights: {}, rule: "empty", filled: [] };
  const sized = ps.map((p) => sizeOf(p.w));
  const known = sized.filter((s): s is number => s !== null);
  if (!known.length) {
    const weights: Record<string, number> = {};
    for (const p of ps) weights[p.t] = 1 / ps.length;
    return { weights, rule: "none", filled: [] };
  }
  const avg = known.reduce((a, b) => a + b, 0) / known.length;
  const raw = sized.map((s) => s ?? avg);
  const total = raw.reduce((a, b) => a + b, 0);
  const weights: Record<string, number> = {};
  ps.forEach((p, k) => { weights[p.t] = raw[k] / total; });
  const filled = ps.filter((_, k) => sized[k] === null).map((p) => p.t);
  return { weights, rule: filled.length ? "some" : "sizes", filled };
}

/** The basket spec the index reads (server/routes.ts basketSpecOf) for one leg under a choice. */
export interface BookLegSpec {
  tickers: string[];
  weighting: "custom" | "equal" | "fmp_cap_daily" | "inverse_vol";
  rebalance: BookBasketRebalance;
  customWeights: Record<string, number>;
  volLookback: number;
}

export function bookLegSpec(positions: BookLegPosition[], choice: BookBasketChoice): BookLegSpec & { sizes: BookLegWeights } {
  const sizes = bookLegWeights(positions);
  const tickers = Object.keys(sizes.weights);
  const base = { tickers, rebalance: choice.rebalance, customWeights: {}, volLookback: choice.volLookback, sizes };
  switch (choice.weighting) {
    case "equal": return { ...base, weighting: "equal" };
    // FMP's market cap as of each day, reset every session (the index ignores the rebalance for it).
    case "market_cap": return { ...base, weighting: "fmp_cap_daily", rebalance: "daily" };
    case "inverse_vol": return { ...base, weighting: "inverse_vol" };
    default: return { ...base, weighting: "custom", customWeights: { ...sizes.weights } };
  }
}

/** Each name's weight today where the rule alone gives it: your sizes (§3) and equal. Market cap and inverse
 *  volatility come from the index's weight schedule (POST /api/basket/weights), so they are null here. */
export function bookLegLocalWeights(spec: { tickers: string[]; sizes: BookLegWeights }, scheme: BookBasketScheme): Record<string, number> | null {
  if (scheme === "sizes") return { ...spec.sizes.weights };
  if (scheme === "equal") return Object.fromEntries(spec.tickers.map((t) => [t, 1 / spec.tickers.length]));
  return null;
}

/** One line on how a leg is weighted, for the Book and the chart's notes. */
export function bookLegRuleText(spec: { sizes: BookLegWeights }, choice: BookBasketChoice): string {
  if (spec.sizes.rule === "empty") return "no names";
  const reb = choice.weighting === "market_cap" ? "reset to the caps every day" : rebalanceText(choice.rebalance);
  switch (choice.weighting) {
    case "equal": return `equal weight, ${reb}`;
    case "market_cap": return `by market cap, ${reb}`;
    case "inverse_vol": return `by inverse volatility (${choice.volLookback} sessions), ${reb}`;
    default: {
      const n = Object.keys(spec.sizes.weights).length;
      if (spec.sizes.rule === "none") return `equal weight: no sizes set, ${reb}`;
      if (spec.sizes.rule === "some") return `by your sizes (${spec.sizes.filled.length} of ${n} with no size take the side's average), ${reb}`;
      return `by your sizes, ${reb}`;
    }
  }
}

function rebalanceText(r: BookBasketRebalance): string {
  switch (r) {
    case "daily": return "held at those weights every day";
    case "monthly": return "reset monthly";
    case "quarterly": return "reset quarterly";
    default: return "never reset (each name drifts with its price)";
  }
}
