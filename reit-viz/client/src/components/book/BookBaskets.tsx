// Long/Short Book › the two legs as baskets (docs/book-baskets-plan.md B1): the weighting picked for both, a Chart
// button for each leg and for longs ÷ shorts, and each name's weight now. The baskets themselves are lib/bookBaskets
// (listed first among the derived baskets), so Charts draws them as it draws any basket.

import { useEffect, useMemo, useState } from "react";
import { LineChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hinted } from "@/components/Hinted";
import { sendConfigToCharts } from "@/lib/chartIndicatorHandoff";
import { useBook } from "@/lib/bookStore";
import { bookLegs, setBookBasketChoice, useBookBasketChoice, type BookLeg } from "@/lib/bookBaskets";
import { fetchBasketWeights } from "@/lib/basketWeights";
import { WEIGHTING_FORMULA } from "@/lib/basketSchemes";
import {
  BOOK_BASKET_DEFAULT_REBALANCE,
  BOOK_BASKET_REBALANCES,
  BOOK_BASKET_REBALANCE_LABELS,
  BOOK_BASKET_SCHEMES,
  BOOK_BASKET_SCHEME_LABELS,
  bookLegRuleText,
  type BookBasketChoice,
  type BookBasketScheme,
} from "@shared/bookBaskets";

const SOURCE = "Long/Short Book";

/** The scheme's formula, as the basket editor words it. */
const SCHEME_TITLE: Record<BookBasketScheme, string> = {
  sizes: `${WEIGHTING_FORMULA.custom} Your sizes are each position's Size %; a position with no size takes its side's average, and a side with no sizes is equal weight.`,
  equal: WEIGHTING_FORMULA.equal,
  market_cap: WEIGHTING_FORMULA.fmp_cap_daily,
  inverse_vol: WEIGHTING_FORMULA.inverse_vol,
};

/** Open a Book basket, or longs ÷ shorts, on Charts (the research view: your layout is parked, "← Back" returns). The
 *  pair is Charts' own pair ticker with basket legs (lib/pairSymbol), so it is drawn as candles like any pair. */
export function openBookBasket(id: string, shortId: string | null, label: string): void {
  const ticker = shortId ? `BASKET:${id}/BASKET:${shortId}` : `BASKET:${id}`;
  sendConfigToCharts({ ticker, label, source: SOURCE, indicators: [] }, { keepSignals: true });
}

interface LegWeights { weights: Record<string, number>; sources: Record<string, string>; unpriced: string[]; loading: boolean }

/** Each name's weight now, as the index holds it (the server's weight schedule), shown at once from the rule where
 *  the rule alone gives them (your sizes, equal). */
function useLegWeights(leg: BookLeg, choice: BookBasketChoice): LegWeights {
  const spec = leg.spec;
  const local = useMemo((): Record<string, number> | null => {
    if (choice.weighting === "sizes") return spec.sizes.weights;
    if (choice.weighting === "equal") return Object.fromEntries(spec.tickers.map((t) => [t, 1 / spec.tickers.length]));
    return null;
  }, [spec, choice.weighting]);
  const key = JSON.stringify([spec.tickers, spec.weighting, spec.customWeights, spec.rebalance, spec.volLookback]);
  const [got, setGot] = useState<{ key: string; w: LegWeights } | null>(null);
  useEffect(() => {
    if (!spec.tickers.length) return;
    let alive = true;
    void fetchBasketWeights({ tickers: spec.tickers, weighting: spec.weighting, customWeights: spec.customWeights, volLookback: spec.volLookback, rebalance: spec.rebalance })
      .then((r) => {
        if (!alive || !r) return;
        const cov = (r as unknown as { coverage?: { unpriced?: string[] } }).coverage;
        setGot({ key, w: { weights: r.latest?.weights ?? {}, sources: r.sources ?? {}, unpriced: cov?.unpriced ?? [], loading: false } });
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (got && got.key === key) return got.w;
  return { weights: local ?? {}, sources: {}, unpriced: [], loading: true };
}

const pct = (w: number) => `${(w * 100).toFixed(w >= 0.1 ? 1 : 2)}%`;
const SOURCE_NOTE: Record<string, string> = {
  snapshot: "today's market cap on every day (no cap history)",
  average: "no weight of its own: the average of the others",
  "ev-implied": "market cap from the workbook's EV (FMP has none)",
};

function LegLine({ leg, choice, tone }: { leg: BookLeg; choice: BookBasketChoice; tone: string }) {
  const w = useLegWeights(leg, choice);
  const rows = Object.entries(w.weights).sort((a, b) => b[1] - a[1]);
  const shown = rows.slice(0, 8);
  const notes = rows.map(([t]) => (SOURCE_NOTE[w.sources[t]] ? `${t}: ${SOURCE_NOTE[w.sources[t]]}` : "")).filter(Boolean);
  const all = rows.map(([t, v]) => `${t} ${pct(v)}${SOURCE_NOTE[w.sources[t]] ? ` (${SOURCE_NOTE[w.sources[t]]})` : ""}`).join("\n");
  return (
    <div className="flex items-baseline gap-1.5 flex-wrap text-[10px]" data-testid={`book-baskets-weights-${leg.side}`}>
      <span className={`font-semibold ${tone}`}>{leg.name}</span>
      <span className="text-muted-foreground" data-testid={`book-baskets-rule-${leg.side}`}>{bookLegRuleText(leg.spec, choice)}:</span>
      {!leg.spec.tickers.length ? <span className="text-muted-foreground">add a {leg.side} to chart it</span> : !rows.length ? (
        <span className="text-muted-foreground">{w.loading ? "reading the weights…" : "no weights: no member has prices"}</span>
      ) : (
        <span className="tabular-nums" title={all}>
          {shown.map(([t, v], k) => (
            <span key={t} data-testid={`book-baskets-w-${leg.side}-${t}`} data-weight={v.toFixed(6)}>
              {k > 0 ? " · " : ""}{t} {pct(v)}{SOURCE_NOTE[w.sources[t]] ? "*" : ""}
            </span>
          ))}
          {rows.length > shown.length && <span className="text-muted-foreground"> · +{rows.length - shown.length} more</span>}
        </span>
      )}
      {notes.length > 0 && <span className="text-amber-400" title={notes.join("\n")}>* {notes.length === 1 ? notes[0] : `${notes.length} names: hover for why`}</span>}
      {w.unpriced.length > 0 && <span className="text-amber-400" data-testid={`book-baskets-unpriced-${leg.side}`}>no prices, left out: {w.unpriced.join(", ")}</span>}
    </div>
  );
}

export function BookBaskets({ readOnly }: { readOnly: boolean }) {
  const book = useBook();
  const choice = useBookBasketChoice();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const legs = useMemo(() => bookLegs(choice), [book, choice]);
  const hasL = legs.long.spec.tickers.length > 0, hasS = legs.short.spec.tickers.length > 0;
  const scheme = BOOK_BASKET_SCHEME_LABELS[choice.weighting].toLowerCase();
  return (
    <div className="flex flex-col gap-1 rounded border border-border/50 px-2 py-1.5" data-testid="book-baskets">
      <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
        <span className="font-semibold">Legs as baskets</span>
        <Hinted id="book-baskets-weighting"><select
          value={choice.weighting}
          onChange={(e) => {
            const weighting = e.target.value as BookBasketScheme;
            setBookBasketChoice({ weighting, rebalance: BOOK_BASKET_DEFAULT_REBALANCE[weighting] });
          }}
          className="h-6 rounded border border-border/50 bg-background px-1.5 text-[11px]"
          data-testid="book-baskets-weighting"
          aria-label="How each leg's basket is weighted"
          title={SCHEME_TITLE[choice.weighting]}
        >
          {BOOK_BASKET_SCHEMES.map((s) => <option key={s} value={s} title={SCHEME_TITLE[s]}>{BOOK_BASKET_SCHEME_LABELS[s]}</option>)}
        </select></Hinted>
        <Hinted id="book-baskets-rebalance"><select
          value={choice.weighting === "market_cap" ? "daily" : choice.rebalance}
          disabled={choice.weighting === "market_cap"}
          onChange={(e) => setBookBasketChoice({ rebalance: e.target.value as BookBasketChoice["rebalance"] })}
          className="h-6 rounded border border-border/50 bg-background px-1.5 text-[11px] disabled:opacity-60"
          data-testid="book-baskets-rebalance"
          aria-label="How often each basket goes back to its weights"
          title={choice.weighting === "market_cap" ? "Market cap reads the caps afresh every day." : "How often each basket goes back to its weights."}
        >
          {BOOK_BASKET_REBALANCES.map((r) => <option key={r} value={r}>Rebalance: {BOOK_BASKET_REBALANCE_LABELS[r]}</option>)}
        </select></Hinted>
        <div className="flex items-center gap-1 ml-auto flex-wrap">
          <Hinted id="book-baskets-chart-long"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!hasL}
            onClick={() => openBookBasket(legs.long.id, null, `${legs.long.name} (${scheme})`)} data-testid="book-baskets-chart-long">
            <LineChart className="w-3 h-3" />Chart longs
          </Button></Hinted>
          <Hinted id="book-baskets-chart-short"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!hasS}
            onClick={() => openBookBasket(legs.short.id, null, `${legs.short.name} (${scheme})`)} data-testid="book-baskets-chart-short">
            <LineChart className="w-3 h-3" />Chart shorts
          </Button></Hinted>
          <Hinted id="book-baskets-chart-ratio"><Button size="sm" variant="outline" className="h-6 px-2 text-[11px] gap-1" disabled={!hasL || !hasS}
            onClick={() => openBookBasket(legs.long.id, legs.short.id, `Book: longs ÷ shorts (${scheme})`)} data-testid="book-baskets-chart-ratio">
            <LineChart className="w-3 h-3" />Chart longs ÷ shorts
          </Button></Hinted>
        </div>
      </div>
      <LegLine leg={legs.long} choice={choice} tone="text-emerald-400" />
      <LegLine leg={legs.short} choice={choice} tone="text-rose-400" />
      <div className="text-[10px] text-muted-foreground">
        Each leg is today's Book over the whole history, in prices without dividends, each name in its own currency.
        {readOnly ? " You're viewing an earlier Book: these chart the Book as it is now." : ""}
      </div>
    </div>
  );
}
