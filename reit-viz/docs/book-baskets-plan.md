# Long/Short Book: each leg as a basket, charted like one stock (plan)

_Drafted 2026-12-30; the choice of weighting scheme (§3a) added the same day. Status: **B1, B1b and B2 built** (§11
and §12, as built; §11 differs from §2 and §7 on the ids); B3–B6 open. Steps in §8, decisions D1–D9 in §9 (D2–D5 and D8 taken
as recommended)._

## 0. Ask (user's words)

> "a way to take my long short book with the holdings and weights for each position and create a long basket and
> short basket from each leg using their weights - then be able to plot them like they are a single stock"

> "can you enable an option for different weighting schemes wether by my inputed portfolio weights, market cap etc."

In short: the Book's longs become one basket and its shorts another. Each is weighted by the positions' Size % or
by another scheme picked on the Book (market cap, equal, inverse volatility). Each
basket opens on Charts like any stock, with candles, every indicator, weekly and monthly bars. The long basket ÷
the short basket opens there too, as a pair.

## 1. What exists today

- **The Book keeps a size per position.** `BookPosition.w` (`lib/bookPositions.ts`) is the size in % of capital, or
  null when not set. A short's size may be stored negative, so the Book reads it as `|w|`. The change log
  (`lib/bookHistory.ts`) records every size change by day.
- **A basket already charts like a stock.** Charts takes `BASKET:<id>` as a ticker. `Dashboard.tsx` draws its
  candles from `POST /api/basket/ohlc` (`server/basketIndex.ts`, a chain-linked index). Where a pair has a basket
  leg, that leg's candles come from the same index, so `BASKET:a/BASKET:b` is a pair with candles. Every indicator
  reads the pane's candles, so it works on a basket. A workbook metric on a basket (P/FFO and the like) is the
  members' average under the basket's own weighting (`lib/basketMetricSeries.ts`).
- **The index can already weight by any numbers.** Weighting `custom` with `customWeights` sets each member's
  target weight. `rebalance` is `none` (buy and hold), `monthly`, `quarterly` or `daily`. A member with no weight
  gets the average of the others'.
- **The Book is already a basket, but only by market cap.** The Book is the built-in tag column `sys-book`, so
  the auto baskets include "Auto Tag: Book › Long" and "› Short" (`auto:tag:sys-book:Long` / `:Short`). Like every
  auto basket they are weighted by market cap and rebalanced monthly (`lib/autoBaskets.ts`), and the sizes are
  ignored.
- **The Book draws one leg chart of its own.** It is the long leg ÷ the short leg on the Long × short tab
  (`legLogIndex` in `lib/bookRatios.ts`): the closes only, a year of daily bars, judged by Pair Rank's judge. Each
  bar is the weighted average of the names' daily returns, so the weights are held fixed every day. Its weights
  (`bookMatrixOf` in `lib/bookMatrix.ts`) are the sizes **only when every position has one**; otherwise every
  name counts the same.
- **The saved Book has no sizes set today**, so whatever is built here draws the legs equally weighted until the
  sizes are filled in (§3).

So most of the pieces exist. What's missing is a basket made from the Book's own sizes that stays in step with the
Book, and a way to open it from the Book.

## 2. What it is

Two baskets the site builds from the Book. They are never saved, and like the auto baskets they are always the
Book as it stands now:

| Id | Name | Members | Weights |
|---|---|---|---|
| `book:long` (built as `auto:tag:sys-book:Long`, §11) | Book: longs | the Book's longs | the scheme picked on the Book (§3a); by default each long's size ÷ the longs' total |
| `book:short` (built as `auto:tag:sys-book:Short`) | Book: shorts | the Book's shorts | the same scheme; by default each short's \|size\| ÷ the shorts' total |

- The ids and names are the ones the Book's lists already use: the alert app's copy (`server/lists/copy.ts`) and
  the connector's groups (`book:long`, `book:short`). One name for one thing.
- **On Charts:** `BASKET:book:long`, `BASKET:book:short`, and the pair `BASKET:book:long/BASKET:book:short`.
- **The short basket is drawn the right way up:** it is the shorts' own prices, so a rising short basket is the
  shorts going up, which is bad for the Book. The pair rising is the longs beating the shorts.
- They are read-only like the auto baskets: no rename, no member edits, no delete. `POST /api/baskets` refuses a
  `book:` id, as it already refuses `auto:`.
- They change when the Book does. Add a name, remove one or change a size on the Book, and an open chart of either
  basket draws again.

## 3. The weights: your sizes (the default scheme)

- **Within a leg the sizes are shares of that leg.** Longs sized 5%, 3% and 2% hold 50%, 30% and 20% of the long
  basket. How big each leg is against capital (gross long against gross short) changes neither basket. It matters
  only to a net P&L line (D6).
- **A name with no size** (blank, or 0) gets the average size of the sized names on its side. If no name on a side
  has a size, that side is equally weighted (D2). The Book says which it is, for example "equal weight: no sizes
  set" or "2 of 5 at the side's average".
- **Held at those weights every day** (daily rebalance, D3). The chart is "this mix, kept at these weights", back
  over the whole history. That is also how the Book's own leg chart reads a leg, so the two agree (B2).
- **Today's Book over the whole history** (D4): the chart starts where the earliest member's prices start (a member
  that lists later is bought in at its weight, as the index already does). It is not a record of the Book as it was
  held. "As held" is B5.
- **The rule is written once**, in a pure module `shared/bookBaskets.ts` (`bookLegSpec(book, side, choice)` → the
  basket spec: tickers, `weighting`, `customWeights` for your sizes, `rebalance`, `volLookback`, plus which rule set
  each weight). The browser's baskets, the Book page and the connector all call it.

## 3a. Choosing the weighting scheme

A **Weighting** picker on the Book (beside the Chart buttons) sets how both baskets are weighted. Every scheme in it
is one the basket index already computes (`server/basketIndex.ts`). Its labels and formulas are the basket
editor's (`WEIGHTING_OPTIONS` / `WEIGHTING_FORMULA` in `components/BasketManager.tsx`), moved to a shared module so
the two read the same words.

| Scheme | Each name's weight in its leg | Rebalance (default) |
|---|---|---|
| **Your sizes** (default) | its Size % ÷ the leg's total; a blank size takes the side's average (§3) | daily |
| **Equal** | 1 ÷ the number of names | daily |
| **Market cap** | its market cap ÷ the leg's total, as of each day (FMP's history; the workbook's EV, scaled, where FMP has none) | daily (the index's `fmp_cap_daily`) |
| **Inverse volatility** | 1 ÷ its volatility (σ of daily log returns over the last 60 sessions), as of each rebalance | monthly |

- **Rebalance** is a second picker: daily, monthly, quarterly, or never (drift). It is off for Market cap, which
  reads the caps afresh each day. The basket editor offers no daily rebalance today; the Book's picker does, and
  the index already takes it.
- **One choice for both legs** (D8): the ratio then compares like with like.
- **Saved for every device** in its own server pref, `reit-viz:book-baskets` (`{ weighting, rebalance, volLookback
  }`), as the Book's list switches are kept (`reit-viz:book-lists`). It stays out of the Book's blob, so the change
  log, snapshots and the connector's `restore_book` / `book_snapshot` don't change.
- **The weights line** on the Book gives each name's weight today under the chosen scheme. For any scheme other
  than your sizes it reads them from `POST /api/basket/weights` (the latest point), the same numbers the basket
  inspector's Weights tab shows on Charts.
- **The chart says which scheme drew it**, in the pane's header next to the basket's name ("Book: longs · market
  cap").
- **Left out:**
  - Price-weighted, which weights a name by its share price, says nothing about a position.
  - "Market cap (today's snapshot)", which applies today's caps to every past date, uses the future to weight the
    past.
  - Either can be added with one line in the list if you want it.

**One fix that Market cap needs (B1b).** Today the index loads FMP's cap history only for workbook names
(`getMarketCaps` over the members with a workbook file, in `routes.ts`). Any other member takes the Global
Universe's current cap on every date, which is the same use of the future again. The Book can hold names off the
workbook, so B1b asks `getMarketCaps` for every member, through `fmpCapSymbol`. A name FMP has no cap history for
keeps today's cap, and the weights line says so per name. This changes every saved basket that is cap-weighted and
holds a name off the workbook, and the PR counts how many.

## 4. On Charts

Everything a basket already gets, with nothing new to draw:

- daily candles over the workbook's whole date axis, and weekly and monthly bars by the one period rule;
- every indicator: the engine reads the pane's candles;
- the pair `book:long ÷ book:short` with the pair's indicators, from both legs' candles;
- workbook metrics as panes: the long leg's P/FFO and the short leg's, size-weighted, where at least half the
  members carry the metric;
- the basket inspector's Weights tab (`BasketWeightsPanel`): each member's weight as set and as it stands now.

What a basket draws differently from a stock, which the chart's header notes say once:

- **Price only**, without dividends, like every basket chart and the Book's own P&L. For a book of REITs a year's
  dividends are a few percent on each leg. Total return is D5.
- **Each name in its own currency.** A non-US name's currency moves aren't in the index.
- **High and low** are each member's own move to its high and low, weighted. That is a little wider than the
  basket's true range, because members don't all peak at the same minute. ATR, Stochastic and the like read that
  range.
- **Volume** is the members' volumes in the index's proportions. Volume indicators run on it, but it means little.
- **No hourly bars**, as for any basket.

## 5. On the Book

- Three buttons by the summary tiles: **Chart longs**, **Chart shorts**, **Chart longs ÷ shorts**. Each opens Charts
  on that basket or pair through the existing ticker hand-off.
- One line under them gives the weights: each name and its share of its leg, and which rule set them (§3).
- The Long × short tab's leg chart gets "Open in Charts" too.
- While the Book shows a snapshot or a past date, the buttons chart the Book as it is now and say so (D4).

## 6. What else gets it for free

These read the basket list, so they should pick the two baskets up without new code. B1 checks each one:

- every basket picker: research pages that take a basket, ratio legs on Pairs › Compare and Pair Ratios, Basket
  Performance and the Universe picker's basket groups;
- the connector's `basket_index`, once it accepts `book: "long" | "short"` (B3).

What it does **not** reach: alerts. The alert engine reads a list as its separate names, never as one index, and an
alert on the Book's ratio would need the engine to hold the index's bars. That is out of scope here (§10).

## 7. Replacing the market-cap Book baskets

"Auto Tag: Book › Long / › Short" become the Book's two baskets. Market cap stays available as a choice on the
Book's picker (§3a), so nothing is lost, and two baskets with the same members would be confusing.

- The browser's auto baskets leave out the built-in `sys-` tag columns, and the Book's two baskets take their
  place.
- **Old ids still open.** `auto:tag:sys-book:Long` and `:Short` resolve to `book:long` and `book:short` (in
  `findBasketSync` and wherever a basket id is looked up), so a saved chart, a research page's basket choice or a
  workspace that named the old basket opens the new one.
- The server's auto lists never had the Book's tag column (the Book goes as its own three lists), so the alert
  app's copy doesn't change.

## 8. Steps

**B1: the two baskets, on Charts, from the Book.**
- `shared/bookBaskets.ts`, the rule of §3, pure.
- The baskets join the derived list (`lib/autoBaskets.ts` / `useBaskets`), built from `lib/bookStore.ts`. They must
  exist before Charts resolves a saved `BASKET:book:*` ticker: today the auto baskets are built only once a basket
  picker mounts. They are rebuilt when the Book changes (`useBookServerRev`).
- Read-only (§2), and the old ids aliased (§7).
- The basket candles' cache is keyed by the spec (members, weights, rebalance), not only by the id, so a size
  change draws again. B1 checks how the cache is keyed now.
- The Book's buttons and weights line (§5), and the Weighting and Rebalance pickers with their pref (§3a).
- Tests: `scripts/book-baskets.test.ts`:
  - the rule: all sized, none sized, some sized, a 0, a negative short size, an empty side, a name stored on both
    sides (long, as `bookSides` reads it);
  - each scheme's spec: the pref read back, a missing or unknown pref giving your sizes, Market cap ignoring the
    rebalance;
  - the index on made-up bars: `custom` + `daily` equals compounding the weighted daily returns by hand, and equal
    + daily the plain average;
  - the alias, and the refusal of a `book:` id by `POST /api/baskets`.

**B1b: market caps for names off the workbook** (§3a). `getMarketCaps` covers every member of a cap-weighted basket.
- Test: a basket holding a workbook name and a name off it, with FMP stubbed, weights the second by its cap as of
  each day, not today's.
- The PR lists, by count only, the saved baskets whose numbers move.
- Prod check: `/api/market-caps/status` on the Book's names off the workbook.

**B2: one long leg on the Book.** The Book's leg chart and its verdict read the same two baskets, so they follow
the chosen scheme. The matrix's Equal / By size switch gives way to the same choice, and its weighted averages read
each name's weight today under that scheme. Then "the long leg" is one thing on the Book and on Charts (D7).
- The two now differ in two ways:
  - **Holidays.** On a day one name's market is shut, `legLogIndex` leaves that name out of the day. The index
    carries the name's last close and counts it as 0%.
  - **Sizes.** The matrix uses sizes only when every position has one; §3 fills a blank size.
- A test holds the leg chart to the index on a fixture. The PR says which F1/F1b verdicts move on prod: none while
  no sizes are set and every name is US-listed.

**B3: the connector.** `basket_index` takes `book: "long" | "short"` (the spec from `shared/bookBaskets.ts`, the
Book read as `siteTools.ts` already reads it). It also takes an optional `weighting` and `rebalance`; without them
it uses the Book's own choice. `save_chart` takes the two basket tickers and the pair.
`mcp.test.ts` holds the spec to the Book page's. No new route, so `mcpCoverage.json` only changes its notes.

**B4 (optional): today so far.** While the members' markets trade, Charts draws the basket's forming day from the
members' live quotes (`/api/quotes/live`): the weighted move since each name's last close. It is drawn apart, as
a stock's "Day forming" is (`lib/liveBar.ts`), and never read by an indicator.

**B5 (optional, by your call): as held, and with dividends.**
- **As held:** a third pair of baskets built from the Book's change log. Each name enters on the day it was added,
  at the size it had then, and leaves when removed, so it is the Book's real track record (before borrow costs).
  The index then needs a weight schedule by date (new in `basketIndex.ts`).
- **With dividends:** total-return closes for the members, from the copy of the store's dividends
  (`shared/adjustedCloses.ts`).

**B6 (optional): schemes side by side.** This answers "does my sizing beat equal weight, or market cap?" Each
scheme gets an id of its own, `book:long~equal`, `book:long~cap` and so on.
- `findBasketSync` resolves these ids when asked for them. Pickers still list only the two baskets that follow the
  Book's choice.
- A chart can then hold the long leg under two schemes, and a saved chart keeps the scheme it was saved with.
- The Book gets a small table: each scheme's leg and long ÷ short over 1, 3 and 5 years.

## 9. Decisions (recommendation first)

- **D1. Where.** Baskets in the site's basket list, so Charts and every basket surface take them (§2). _Rejected:_
  a chart on the Book page only, which wouldn't be "like a stock" (no indicators, no weekly bars).
- **D2. A position with no size.** It gets its side's average size, and a side with no sizes is equally weighted.
  _Or:_ the Book's current rule (sizes only when every position has one, otherwise every name counts the same),
  where filling in 4 of 5 sizes still gives equal weights.
- **D3. Rebalance.** Daily: held at the weights, as the Book's leg chart already reads it. _Or:_ monthly, or buy
  and hold from the chart's start (over 16 years the winners would end up most of the basket, far from the sizes
  you set).
- **D4. History.** Today's Book over the whole history, with "as held" later (B5). A snapshot or past-date view
  charts the current Book and says so.
- **D5. Price or total return.** Price, like every chart on the site, with total return as a later switch (B5).
- **D6. A net line.** Not now. The pair is "do the longs beat the shorts". The Book's P&L in % of capital (longs'
  sized returns less shorts') is a different line, with no candles, and could come later on the Book.
- **D7. One leg everywhere (B2).** Yes: the Book's leg chart moves onto the baskets after B1 ships.
- **D8. One scheme or one per leg.** One for both legs, so the ratio compares like with like. _Or:_ a scheme per
  leg, for example your sizes on the longs and market cap on the shorts, which makes the short leg read like
  shorting the sector index.
- **D9. What a saved chart keeps.** In B1, `book:long` follows the Book's choice, so a saved chart redraws under
  whatever scheme is picked now. B6's ids, if built, keep a chart on the scheme it was saved with.

## 10. Not in this plan

- Alerts on a basket or on the Book's ratio (the engine would need the index's bars).
- Hourly bars for a basket.
- Borrow costs on the shorts.
- Schemes the index doesn't compute yet, such as dollar volume (liquidity), beta-adjusted, or your sizes scaled by
  volatility. Each would be a new case in `basketIndex.ts`'s `rawWeight` and a line in the picker.

## 11. As built (B1, B1b)

Built 2026-12-30 with D2–D5 and D8 as recommended: your sizes by default (a blank or 0 size takes its side's
average, a side with no sizes is equal weight), daily, today's Book over the whole history, price only, one scheme
for both legs.

**The ids are the old tag baskets' own,** `auto:tag:sys-book:Long` and `auto:tag:sys-book:Short`, named
"Book: longs" and "Book: shorts", not `book:long` / `book:short` (§2):
- whatever named the old market-cap baskets (a saved chart, a wall, a research page's basket, a workspace) opens
  the new ones with no alias to keep (§7's alias isn't needed);
- the `auto:` prefix already makes them read-only everywhere (`isAutoBasketId`), and `POST /api/baskets` already
  refuses it;
- `book:long` is already the key of the Book's names as a list (the Universe picker, Weekly Ranks, the alert app's
  copy): a basket under the same key would be a second thing with one name.

The browser no longer builds tag baskets from the built-in `sys-` tag columns (`lib/autoBaskets.ts` `build`).

**Where it lives:**
- `shared/bookBaskets.ts`: the rule (§3), each scheme's spec for the index, the choice read back, the words for each
  rule.
- `client/src/lib/bookBaskets.ts`: the choice (server pref `reit-viz:book-baskets`, every device; a pick made before
  the saved one has loaded wins and is saved) and the two baskets from the Book as it stands.
- `lib/autoBaskets.ts` lists them first among the derived baskets (group "Your Book"). They are built when the
  module loads, so Charts finds them on a fresh device (the Book store loads the Book at once), and rebuilt when the
  Book or the choice changes, which fires `reit-viz:baskets:changed`: an open chart draws again.
- `components/book/BookBaskets.tsx`: the strip under the Book's summary. Weighting and Rebalance (off for market
  cap), Chart longs / Chart shorts / Chart longs ÷ shorts, and each leg's rule in words and its weights now (the
  server's `latest` weights; a name weighted by today's snapshot or by the others' average is marked, a name with no
  prices is named). Its hints are in `lib/hints/book.ts`.
- `lib/basketSchemes.ts`: the schemes' names and formulas, moved out of `BasketManager.tsx`, which both read.

**On Charts:** Chart longs and Chart shorts open the basket in Charts' research view (your layout parked, Restore
brings it back). Chart longs ÷ shorts opens Charts' pair ticker `BASKET:…Long/BASKET:…Short`, which Charts draws as
the ratio of the two baskets' closes (a line: Charts' pair path has no candles). Charts now names a basket leg of
any pair by the basket's name, in the pane and the research view's banner, not by its id.

**B1b:** in `loadBasketMembersReport` (`server/routes.ts`), a cap scheme's names off the workbook take FMP's market
cap history when the basket holds at most 60 of them (`OUTSIDE_CAP_MAX`; a bigger one, a whole Global group, keeps
the universe file's snapshot and spends no FMP calls name by name). Not for "today's snapshot" (`yahoo_cap`), which
stays the snapshot by definition.
- FMP's spelling is the copy of the store's symbol (`storeDailySymbol`); `getMarketCaps` takes it (`symbolOf`), and a
  cached file kept under another spelling is fetched again whole.
- A listing quoted in dollars takes FMP's caps as they are, as a workbook name does. FMP's caps are in the
  listing's own currency, so any other keeps today's snapshot level and takes FMP's history for its shape
  (`outsideCapSeries`, `server/basketYahoo.ts`); one with no snapshot keeps the snapshot path as before.
- Check: `POST /api/basket/weights` gives each name's `sources`: `fmp` where it was `snapshot`.

**Tests:** `scripts/book-baskets.test.ts` (in the deploy's tests): the rule's cases, each scheme's spec, the choice
read back, the words, the ids and their refusal, the index on made-up bars (your sizes and equal, held daily, against
hand compounding), B1b's caps (a dollar listing, another currency, none) and a name off the workbook weighted by its
cap as of each day, and the browser's two baskets from a Book.

**Checked locally** (scratch server on synthetic prices, headless Chrome, 22 checks): the weights for each scheme,
the choice saved as a server pref, a size change moving the weights, the derived list, Chart longs and Chart longs ÷
shorts asking each basket's candles and drawing, and a fresh browser opening Charts straight on the long basket.

## 12. As built (B2)

Built 2026-12-30. The Book reads one long leg and one short leg, Charts' "Book: longs" and "Book: shorts", under the
one weighting choice (the strip's, saved as `reit-viz:book-baskets`).

**The leg chart** (the Matrix's Charts view, both shapes): the long basket's index ÷ the short basket's, from the
candles Charts draws (`POST /api/basket/ohlc`), judged as Pair Rank judges any one pair. Its title names the
weighting ("Long leg ÷ short leg (your sizes)"), and its **Open in Charts** opens `Book: longs ÷ Book: shorts` on
Charts. `legLogIndex` and its per-name weights are gone (`lib/bookRatios.ts` `legPanel`, `lib/bookRatiosRun.ts`
`runLegRatio`); the grid and the whole book no longer compute a leg. On a snapshot or a past date the chart is that
Book's names under today's choice, cut at the date, and Open in Charts says it opens the Book as it is now (D4).

**The Matrix's weights:** the Equal / By size switch is a picker of the same four schemes ("Weights: …"); picking there
changes the strip, the leg chart and Charts' baskets too, and picking on the strip changes the Matrix. Each name
counts by its weight today in its leg's basket (`lib/bookMatrix.ts` takes `{ long, short }` weights): the rule's own
for your sizes and equal (`bookLegLocalWeights`), the index's weights today for market cap and inverse volatility
(`POST /api/basket/weights`' `latest`). Until those load the averages are equal and say so; if they can't be read,
equal with the reason. A pair counts by the two weights multiplied, as by size did.

**Also on the baskets** (not in §8's wording, the same rule): each position's "vs shorts" / "vs longs" is the
position's price return since it was added against the other leg's basket over the same days, in place of the other
names' plain average (each counted once, held from entry). The two differ by the basket's daily reweighting and its
weights.

**The connector:** `run_page book_matrix` weighs as the page does: the Book's choice read each run, or `weighting`
(sizes, equal, market_cap, inverse_vol; the old `size` is refused). It answers the scheme in words, each leg's rule
(`weighting_rule`) and today's weights (`weights_now`), and refuses rather than guesses when the index can't give a
scheme's weights.

**What moved, and why:**
- **Holidays.** On a day one name's market is shut its basket holds that name's last close (0% for it); the old leg
  left the name out of the day. Only a Book with names listed outside the US sees it.
- **Sizes.** A blank size now takes its side's average (§3), where the Matrix's by size needed every position sized and
  otherwise fell back to equal.
- Where every name is US-listed and no position or every position has a size, the leg and the averages are as before.

**Where it lives:** `client/src/lib/bookLegs.ts` (both legs' specs for the positions on screen, the index per spec,
cached until the data changes, and the weights per scheme; shared by the strip, the Matrix and the leg chart),
`components/book/BookRatioGrid.tsx` and `ratioParts.tsx` (`LegCard`, `LegCardNote`), `components/book/BookMatrix.tsx`,
`pages/Book.tsx` (the legs and vs-leg), `server/alerts/pageRuns.ts` (`bookMatrix`), `server/mcp/pageTools.ts`.

**Tests:** `scripts/book-ratios.test.ts` holds the leg chart to the index on made-up bars (the chart is the long
index ÷ the short index rebased, its call is that pair's cell call, daily + weekly, the as-of cut, HARSI drawn but not
judged) and the index's holiday and blank-size rules. `scripts/page-runs.test.ts` (`research-book-matrix`) holds the
connector's run to `bookMatrixOf` under each scheme, your sizes on a fully sized Book to the old by size, a blank size
to its side's average, market cap from the index's weights, and the refusal when they can't be read; `mcp.test.ts`
the tool's settings.

**Checked locally** (scratch server on synthetic prices, headless Chrome, 18 checks): the leg card from both baskets
under your sizes, its year equal to the index ratio's, one choice between the Matrix and the strip (saved), equal and
inverse volatility moving the overall and the leg, the vs-leg column equal to the baskets' returns since entry for a
long and a short, and Open in Charts opening the pair of baskets.
