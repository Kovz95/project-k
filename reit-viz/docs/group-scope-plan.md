# Group scope — run any analysis on one classification group, workbook or not — plan

_Drafted 2026-11-06. Status: **P0–P6 BUILT 2026-11-06. See §8 for what shipped, what changed on purpose, and what's left.** Companions: `lib/classTaxonomy.ts`
(levels per data mode), `lib/globalUniverse.ts` (9,414-name file per mode),
`components/ClassificationFiltersWithSource.tsx` (today's Workbook/Global toggle),
`lib/useOptimizerClassFilter.ts` (the one hook where that toggle already drives a run),
`server/advNightly.ts` (nightly Yahoo pass over the whole universe),
`server/yahooPrices.ts` (Yahoo fetch + disk cache)._

## 0. Ask (user's words)

> "the ability to analyze by any of the 6 classifications for factset or 4 levels for BICS
> depending on the mode. I.e. you are in correlation and just want to run it on the stocks in
> one sub industry or in one sub sector. it would obviously just pull price and volume data for
> tickers not in a workbook uploaded - please go through each tab and see wether or not this
> feature would apply"

Earlier in the same thread: "add all software names or internet department stores etc".

**In one line:** pick a level and a group on any page where it makes sense; the run covers every
name in that group from the active mode's Global Universe; workbook names keep their full data;
everything else gets Yahoo price and volume, and the page says so.

## 1. What the audit found

How to read the evidence tags: **[prod]** = tested against https://45.63.20.126 on 2026-11-06;
**[data]** = computed from the universe files; **[code]** = read directly in the source;
**[audit]** = reported by the per-page read, not independently re-checked. Re-confirm [audit]
items at the start of the phase that touches them.

### 1.1 The data already exists in both modes [data]

| Level | FactSet groups | median / max names | groups ≤ 80 | BICS groups | median / max names | groups ≤ 80 |
|---|---|---|---|---|---|---|
| Economy | 12 | 660 / 1,964 | 0 | hidden (= Sector) | | |
| Sector | 32 | 237 / 751 | 3 | 11 | 930 / 1,574 | 0 |
| Subsector | 91 | 77 / 412 | 47 | hidden (= Ind. Group) | | |
| Industry Group | 323 | 15 / 328 | 292 | 20 | 385 / 937 | 0 |
| Industry | 754 | 6 / 327 | 745 | 59 | 113 / 560 | 21 |
| Sub-industry | 1,443 | 4 / 130 | 1,439 | 208 | 30 / 497 | 182 |

- 9,414 names in each file, 72 countries. Classification is missing for 0 names in the FactSet
  file and 37 in the Bloomberg file.
- **Group size drives the design.** Fine FactSet levels are tiny (284 sub-industries have one
  name), so "run on this group" often needs several groups selected. Broad levels exceed every
  page limit in the app today, and the user has decided those limits go (§2.6), so pages must
  handle large runs properly rather than trimming them.
- All 76 workbook names in the active FactSet mode are in the FactSet file with an identical
  sub-industry. The Bloomberg workbook overlap was not measured. `VMRK` is not in either file, so
  a workbook name can be missing from the global file and must still appear in its groups.
- The universe files age: FactSet built 2026-07-01, Bloomberg 2026-10-07.

### 1.2 Blocker: most global tickers are not price symbols [prod][data]

`GlobalRecord.ticker` is a row id, not a symbol. For **6,366 of 9,414** names it differs from what
Yahoo needs.

| Name | `ticker` | `fdsTicker` | Prod `/api/yahoo-prices` |
|---|---|---|---|
| HSBC | `054052` | `HSBA-GB` | ticker 502, fds 200 |
| Toyota | `7203` | `7203-JP` | ticker 502, fds 200 |
| Royal Bank of Canada | `*RY` | `RY-CA` | ticker 502, fds 200 |
| Brookfield (US-nation, Toronto listing) | `*BAM` | `BAM-CA` | ticker 502, fds 200 |
| Berkshire B | `BRK.B` | `BRK.B-US` | ticker 502, fds 200 |

- Pages that send `.ticker` therefore reach only about a third of the universe, and the failed
  names drop out silently. The existing Global toggles on optimizers, Universal, Setups and
  Similar Setups have this bug today [audit]. Liquidity Capacity and Earnings Calendar handle
  `fdsTicker` already [audit].
- **Wrong-company risk looks low:** no non-US name has a purely alphabetic bare ticker [data], and
  the numeric and `*` forms return errors, not someone else's prices [prod].
- **`fetchSymbolFor` in `server/advNightly.ts` is not good enough to reuse as is.** It sends
  `ticker` for any US-nation name, which is what fails on `BRK.B` and on the 16 US-nation names
  with a non-US listing like `*BAM`. See §2.1 for the rule.
- 14 names have no Yahoo market mapping at all (Romania 5, Iceland 6, Slovenia 1, Croatia 1,
  Bulgaria 1). They must be listed as skipped.

### 1.3 Price coverage is better than feared [prod]

- The nightly job already touches the universe: on 2026-11-06 it attempted 9,400 names and got ADV
  for 8,975, in about 30 seconds.
- Sample of the disk cache through `/api/yahoo-prices/closes`: **113 of 120** random non-US names
  and **105 of 120** US names were warm. Cold non-US names were mostly numeric India codes
  (`542649-IN`).
- So a typical run reads cache rather than hitting Yahoo live, as long as it uses the symbol key the
  nightly job wrote. Some series in the sample end months ago (oldest last bar 2026-08-04), so
  dead listings must be flagged, not treated as live.

### 1.4 Existing Workbook/Global toggles that do nothing [code]

`ClassificationFiltersWithSource` keeps its own local state when no `source` prop is passed, so the
buttons change the dropdown options and nothing else. No `source` prop on: **Pattern Screener,
XY Scatter, Pair Optimizer.** It is wired on Similar Setups, Liquidity Capacity, Earnings Calendar,
the Cointegration screener and Levels (pair-combo mode only).

Pattern Screener also falls back to the whole workbook when a Global-only group matches nothing,
so the user sees a confident wrong result [audit].

### 1.5 Other defects in the path

| # | Defect | Effect on global names | Evidence |
|---|---|---|---|
| D1 | `fetchOhlcSeries` asks for `"Volume (shares)"`; Yahoo records only have `volume` | Volume is 0 on Setups Screener, Similar Setups, Scanner | [code] |
| D2 | `fetchWorkbookData` returns Yahoo records indexed on Yahoo's own dates; callers may read them as global-axis | Silent misalignment on Pair Optimizer and the Ratios fallback | [audit] |
| D3 | `dataService` drops Yahoo dates not on the workbook axis | Foreign-calendar sessions lost; bars past the workbook's last date dropped | [code] |
| D4 | `tickerData` Yahoo path uses raw closes; pair legs use adjusted | Dividends and splits read as returns on some paths and not others | [audit] |
| D5 | `fetchWorkbookSeriesForTicker` falls back to price when a metric is missing | A metric sweep silently mixes metric rows and price rows | [audit] |
| D6 | `loadBasketMembers` skips any member with no workbook file | A Yahoo-only basket prices as empty or partial with no error | [code] |
| D7 | `yahooCache` holds 150 names; ticker caches hold 40 | Groups over 150 thrash and refetch | [code] |
| D8 | No throttle on the server's Yahoo fetch; pacing is client concurrency only | A cold 500-name run is an unpaced burst | [audit] |
| D9 | `visibleLevelsOf` defaults to the workbook taxonomy | A global picker can show the wrong levels unless passed the pool's taxonomy | [code] |

## 2. Design

### 2.1 One symbol rule

New `shared/priceSymbol.ts`, used by client and server, replacing `fetchSymbolFor`:

```
priceSymbolOf(record):
  fds = record.fdsTicker
  no fds                      -> record.ticker
  fds ends "-US", no dot      -> base symbol   (AAPL-US -> AAPL; keeps the nightly cache key)
  otherwise                   -> fds           (HSBA-GB, BAM-CA, BRK.B-US; mapper does the rest)
  market not Yahoo-mappable   -> null          (listed as skipped)
```

Workbook names short-circuit: a name in the active workbook keeps its workbook ticker and loads
workbook data. Display uses `fdsTicker` or the name, never an id like `054052`.

**As built:** the server translates ids at its one Yahoo entry point (`resolvePriceSymbol`), so every
page got the fix with no client change. 6,084 ids are aliased. Plain US names and `ARM`-style names
(non-US nation, US listing) keep today's symbol, so no cached file or ADV key moved.

### 2.2 One scope model

A saved scope is a **rule**, not a list, so it stays live as the universe changes:

```ts
interface GroupScope {
  source: "workbook" | "global";
  filters: ClassFilters;              // same shape as today; OR within a level, AND across levels
  nations?: string[]; exchanges?: string[];
  manual?: string[];                  // typed symbols
  limit?: number | null;              // optional, user-chosen "top N by market cap"; default none
}
```

`useGroupScope(scope)` in a new `lib/groupScope.ts` returns `{ members, taxonomy, skipped,
priceOnlyCount }`. Each member carries `{ symbol, label, name, classFields, inWorkbook }`.

- **Keep it separate from `useUniverse`.** That context is workbook-bound and dozens of pages assume
  it. Widening it would put 9,414 names through every page at once.
- **Workbook wins on overlap:** workbook classification and reclassification overrides apply to
  workbook names, and workbook names missing from the global file still join their groups.
- **Excluded tickers stay excluded** in both sources.
- **Taxonomy comes from the pool** via `computeClassTaxonomy(pool)`: six FactSet levels, four BICS
  levels, with no per-page lists. Pages with their own `CLASS_FIELDS` switch to the shared list.
- **Peers and group-by read `member.classFields`,** so global names stop showing as unclassified.

### 2.3 One control

`<GroupScopeControl>` wraps today's filters and adds what is missing:

- Source toggle, one row of level dropdowns, country and exchange.
- Live count as you choose: `Internet Department Stores · 23 names · 2 workbook, 21 price-only`.
- Size estimate before a large run: `346 names · 59,685 pairs · about 35 MB to load`, with Run anyway
  and an optional "top N by market cap" the user can choose. It warns; it never blocks.
- After a run: `Loaded 78 of 80. 2 had no prices`, with the names listed.
- A **Price-only** badge, and metric pickers that gray out what global names lack.
- A top-level **Add ticker** box, so typed symbols no longer sit three popovers deep.

Rules every surface follows:

- **Never trim, never fall back silently.** No page drops names on its own. No match shows an empty
  state that says why.
- A scope saved in one mode that matches nothing in the other says so. FactSet and BICS group
  names differ, so "Internet Department Stores" has no Bloomberg equivalent.
- New controls need hint entries, and new persisted keys go in `SCOPED_KEYS`.

### 2.4 Loading many names

- New `POST /api/yahoo-prices/bars`: OHLCV for up to 100 symbols a call, cache first, with a
  **server-side queue** for cold names (fixes D8). Returns `{ results, missing, stale, pending }`.
- **Good names never wait on bad ones.** Live fetches time out, recent misses aren't retried, and
  cold names past a 6 s budget come back `pending` for the client to ask again. Without this, dead
  symbols held every queue slot and runs hung or lost whole chunks (found on prod).
- Adjusted closes everywhere for return math (D4). Raw stays for candle display.
- Client loader in batches with progress, sized cache for the run (D7), cancel supported.
- Heavy compute stays on Web Workers, and big results stay out of `usePersistedState`.
- Names with too little history or a dead tail are reported, not dropped quietly.

### 2.5 Baskets are the multiplier

Fix D6 by giving `loadBasketMembers` a Yahoo member path, then add **Save group as basket**. A saved
global basket then works everywhere a basket already works, covering 24 pages through
`BasketScopeSelect`, Charts `BASKET:` series and ratio legs. Some pages intersect baskets with the
workbook list and drop outside names (PCA, others per [audit]); those need the same fix.

Auto baskets stay workbook-only. Generating one per global group would add thousands of entries to
every picker.

### 2.6 No page limits (user decision, 2026-11-06)

The user chose to remove the per-page stock limits rather than trim to a top N. Every limit below
goes. Removing a number alone would freeze the tab or crash the page, so each removal ships with the
work beside it, in the phase that touches that page.

| Limit today | Where | Replaced by |
|---|---|---|
| 80 series, first 80 kept | Correlation Matrix | Worker compute; canvas heatmap with zoom and search; sorted top-pairs table as the main view past ~100 names |
| 40 series | Heatmap Pair Matrix | Same renderer |
| 8,000 pairs, throws an error (~127 names) | Correlation Dislocations | Streamed in chunks on workers, keeping only flagged pairs |
| 150 targets, sliced | MA Slope | Batched load, virtualized table |
| 100 targets, sliced | MTF Setups | Batched parallel load; hourly bars opt-in on large runs |
| 120 legs | Pair Rank | Streamed pair scoring; keep the ranked results, not every series |
| 90 legs, 32 legs / 500 pairs, 500 pairs, 2,000 pairs | Fib pairs, Re-Rate, pair combos, Levels, Cointegration | Same streamed pair engine |
| 40 names | Range Optimizer pool | Worker pool |
| 100 / 200 pairs | Earnings, Performance pairs | Batched load |
| 200 and 250 correlation symbols, 600 live ADV symbols | Liquidity Capacity, `/api/yahoo-prices/closes`, ADV route | Paged server calls |
| 500 / 400 / 1,500 display rows | Universal, Setups, Liquidity, Cointegration | Virtualized tables, so every row is reachable |

Not limits and staying: minimum-history filters and small in-memory caches (the caches get resized
for the run, D7).

**What removal cannot change.** These are physics, and the UI must say so up front:

| Group | Names | Pairs | Rough download |
|---|---|---|---|
| FactSet sub-industry, largest | 130 | 8,385 | 13 MB |
| BICS Software | 346 | 59,685 | 35 MB |
| BICS largest sector | 1,574 | 1,237,951 | 160 MB |
| FactSet largest economy | 1,964 | 1,927,666 | 200 MB |
| Whole universe | 9,414 | 44,306,991 | 950 MB |

Download assumes about 100 KB per name, based on three prod responses, for full history. Sending
only the bars a run needs (for example a 3-year window) cuts this a lot, and §2.4's route should
support it. **Measured 2026-11-06:** the kernel does 1,574 names × 252 bars in 0.6 s, 3,000 in 1.9 s, with
typed arrays under 125 MB. On prod a 1,331-name group took 9 s warm, about 85 s on the first run after
a restart. Whole-universe runs are still unmeasured. If a size cannot complete, the page reports that clearly and offers narrowing; it must not
hang or silently trim. A server-side run is the fallback for those sizes, scoped only if the
benchmark calls for it.

## 3. Tab by tab

Per §2.6, any cap named in a Work cell below is replaced by that section's approach; none is kept
as a page limit.

**Verdicts.** **FULL** = price-based, global names work. **PARTIAL** = some modes or columns work.
**WORKBOOK** = the level filter applies, but only to uploaded names because the analysis needs
fundamentals. **N/A** = no group to scope. "Today": `none`, `wb` (workbook filters), `basket`,
`global` (working Global source), `inert` (toggle does nothing), `global*` (works but non-US names
fail on the symbol bug).

### Charts, Walls, Universe, Data, Alerts

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Charts | wb pickers; any typed symbol | FULL (price) | Global pool in the carousel and picker; list must virtualize | 5 |
| Walls, Wall pages | none | PARTIAL: price tiles only | New `class` wall source; fundamental tiles show why they are blank | 5 |
| Universe › Workbook | wb | N/A: defines the universe, runs nothing | None | n/a |
| Universe › Global | global | FULL | Add "Run on this group" and "Save as basket" | 5 |
| Universe › Baskets | global membership, broken pricing | PARTIAL | Store price symbols; D6 | 1 |
| Data | basket | PARTIAL: one name at a time | Global names and class chips in the picker; OHLCV columns only | 5 |
| Alerts page | n/a | N/A: inbox | None | n/a |
| Scoped alerts | `class` is workbook-only | PARTIAL | Add `source` to `kind:"class"` so nightly runs match the page; check Yahoo fallback in the worker | 5 |

### Cross-Section

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Ranking › Table | wb, basket | WORKBOOK | Optional later: price-only factors for global names | 6 |
| Ranking › Validate | follows Table | WORKBOOK | None | n/a |
| Weekly Ranks | basket | PARTIAL: hand ranking, no price math | "Seed from group" with a small cap; global metadata | 5 |
| XY Scatter | **inert** | WORKBOOK: server scan reads workbook files | Remove the toggle now; client path for price-derived axes only if wanted | 0 |
| Correlation › Pair | wb chips, buried typed box | FULL | Global pool in the leg picker | 2 |
| Correlation › Matrix | wb, basket, custom | **FULL (first target)** | Control in the sidebar, Add ticker on top, ranked trim to the 80 cap | 2 |
| Correlation › Drivers | single target | N/A for group scope; any single target works | Picker pool only | 2 |
| Correlation › Dislocations | wb, basket | FULL | Control plus metadata (idio mode needs sub-industry peers); 8,000-pair limit throws at ~127 names, so trim first | 2 |
| Heatmap › Metrics | wb | WORKBOOK: every column is a stored metric | None | n/a |
| Heatmap › Pair Matrix | wb-bound | FULL once legs come from the scope | Build legs from the scope, not metric rows; cap 40 | 2 |
| PCA | universe, basket | PARTIAL: Factors, Clustering, Residual FULL; Fundamentals WORKBOOK | Local control, name cap, disable Fundamentals; short histories shrink the window, so filter them | 2 |
| Liquidity Capacity | global | FULL, the reference page | Basket scope ignored in Global mode; add economy and subsector group-by | 2 |

### Pairs

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Compare | wb picker | FULL for close; valuation panels WORKBOOK | Global picker pool; hide valuation for price-only legs | 4 |
| Pair Rank › Rank, Matrix, Logic, Calls | wb, basket | PARTIAL: price judges work | Global metadata for within-group pairing; gate non-price judges; cap 120 | 4 |
| Pair Rank › Ratios | same legs | PARTIAL: `/api/batch-series` misses Yahoo legs | Per-leg fallback on the global axis; add a cap | 4 |
| Pair Rank › Validate | same legs | PARTIAL: price presets FULL | Follows Rank | 4 |

### Macro

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Dashboard | FRED | N/A | None | n/a |
| Rates Forward | FRED + VNQ | N/A | None | n/a |
| Regime | universe, basket | FULL: closes only | Add control; parallelize misses | 5 |
| Sensitivity | wb + extra symbols | FULL | Swap the pool; global metadata for cohorts | 2 |
| Sensitivity › Yield Corr | server dataset | PARTIAL: dataset is workbook names | On-demand group endpoint; see decision 6 | 6 |

### Valuation

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Workbench › Attribution | wb, limited | WORKBOOK | Add level filters to the lens | 6 |
| Workbench › Premium/Discount | wb | WORKBOOK | Level filter for the peer set | 6 |
| Re-Rate + Residence, Distributions | hardcoded single-select | WORKBOOK by default; pair price mode needs tracing | Move to the shared level list and multi-select | 6 |
| Valuation Screener › Attribution | wb | WORKBOOK | None beyond the shared levels | 6 |
| Valuation Screener › P/D | wb | WORKBOOK: server reads workbook only | None | n/a |

### Event Lab

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Performance | wb filters on server rows | PARTIAL: math is price, scan is workbook | Let the routes take explicit tickers with Yahoo prices; event views stay workbook | 5 |
| Sigma | wb + custom tickers | FULL Live and Period; PARTIAL Earnings | Route group names into the custom path | 5 |
| Event Study | universe, basket | FULL for price conditions | Add control; gate fundamental conditions | 5 |
| Earnings | wb | PARTIAL: FMP basis only | Send proper symbols; default price-only names to FMP basis | 5 |
| Guidance | single name | N/A: needs uploaded fundamentals | None | n/a |
| Drivers | wb | WORKBOOK | None | n/a |
| Calendar | global | FULL, done | None | n/a |

### Sentiment

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Ratings | wb | WORKBOOK | None | n/a |
| Short Interest | wb | WORKBOOK | None | n/a |
| Pair Gaps | saved pairs | WORKBOOK | None | n/a |

### Research › Screeners

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Universal Screener | global* | PARTIAL: technical and event signals; valuation absent | Symbols, run cap, Price-only label | 3 |
| MA Slope | wb, basket | FULL | Control; 150 cap currently slices silently | 3 |
| Gap Fill | wb, basket, typed | FULL | Control; loads one at a time, needs concurrency | 3 |
| Fib | wb, basket, typed | FULL | As Gap Fill | 3 |
| Setups Screener | global* | PARTIAL until D1 | D1, symbols, cap (a Global run is ~9.4k names) | 3 |
| Pattern Screener | **inert** + silent fallback | FULL once fixed | Wire the source; remove the fallback | 0 |
| Levels & Trendlines | wb; global in pair combo | FULL | Control in universe mode; serial loader; check nightly alert scope | 3 |
| Scanner | single-level wb | FULL for singles | Control; cap pairs mode, it is O(n²) on the main thread | 3 |
| Stock Screener | wb | PARTIAL: price conditions only | Global pool; gate fundamental conditions; RV verdict blank | 4 |
| Stock Screener › Pairs, Combo | wb | FULL for close | Global pool, symbols, leg cap, parallel server fetch | 4 |
| Pair Screener (Cointegration) | global* in combo only | FULL | Symbols; extend to universe scope | 4 |
| Pair Optimizer | **inert** | PARTIAL | Wire the source; D2; pair cap | 0, 4 |

### Research › Optimizers

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| MA Cross, Dual MA, RSI Regime, ROC, Slow Stoch, Combo, Oscillators, TVA | global* in sweep mode | FULL on price input | Symbols; run cap in `useOptimizerClassFilter`, which has none today; D5 | 3 |
| HARSI | global* | FULL | Above, plus a limiter: its loader is an unbounded `Promise.all` | 3 |
| Range | global*, pool of 40 | FULL | Symbols | 3 |
| Momentum | global* | PARTIAL: revision mode WORKBOOK | Disable revision mode for global scope | 3 |
| Z-Score | global* | PARTIAL: defaults to `P/FFO LTM`, so global names vanish | Default to `close` in Global mode, or say why rows are missing | 3 |
| Auto Trendline Backtest | none | FULL | Add the shared hook | 3 |

### Setups, other

| Tab | Today | Verdict | Work | Phase |
|---|---|---|---|---|
| Setups › Similar Setups | global* | PARTIAL until D1 | D1, symbols, cap on composite | 3 |
| Setups › MTF Setups | wb, basket | FULL | Control; serial loader and 100 cap limit group size | 3 |
| Research hub | mounts pages | N/A | A hub-level scope only after pages accept one | n/a |
| Market Hours | no tickers | N/A | None | n/a |

### Count

About 60 surfaces: roughly 30 FULL or mostly FULL once the shared work lands, about 12 PARTIAL,
about 13 WORKBOOK, and the rest N/A. Exact totals depend on how sub-tabs are counted.

## 4. Build order

Each phase ships alone. Pushing to main deploys, so each is prod-verified before the next.

- **P0 Stop the wrong answers.** `shared/priceSymbol.ts` with both caller sides; fix D1, D2, D4, D5;
  wire or remove the inert toggles (Pattern, Pair Optimizer wired, Scatter removed); remove Pattern's
  silent fallback. Every existing `global*` toggle starts reaching non-US names, with no new UI.
- **P1 Engine.** `lib/groupScope.ts`, `GroupScopeControl`, `/api/yahoo-prices/bars` with the queue,
  run report, D6 basket fix, D7, D9, shared streamed pair engine, canvas matrix, virtualized table,
  and the size benchmark from §2.6.
- **P2 Cross-section and the original ask.** Correlation first (Matrix, Dislocations, Pair picker,
  Drivers picker), then Heatmap Pair Matrix, PCA, Sensitivity, Liquidity fixes.
- **P3 Screeners and optimizers.** Size warning in the shared hook first, then each row in §3.
- **P4 Pairs.** Pair Rank family, Compare, Stock Screener, Cointegration, Pair Optimizer.
- **P5 Everything that reuses scopes.** Save as basket, Global tab hand-off, Walls, scoped alerts,
  Charts pool, Data, Regime, Weekly Ranks, Event Lab.
- **P6 Workbook-only pages.** Same level control, Source hidden, so the six or four levels are
  consistent across the app. Yield Corr only if decision 6 says so.

## 5. Verification

- `verify-group-scope.mjs` plus a pure test for `priceSymbolOf` over all 9,414 rows of both files:
  the known cases in §1.2, every workbook ticker unchanged, and 14 null results.
- Parity: a workbook-only group gives identical numbers before and after, per surface. Global scope
  must not change workbook results.
- Known answer on Correlation: compute one small group's matrix from raw Yahoo closes outside the app
  and match the page.
- Both modes. Prod was in FactSet on 2026-11-06. Do not flip prod's mode without asking; use a local
  or scratch run for Bloomberg.
- Prod check after each push, including the `__autosave__` leak check from
  [[reit-viz-research-debug-pass]]-style runs, `/api/stalls`, and Yahoo counters in
  `/api/source-health` during a cold 300-name run.
- Memory and freeze check at each §2.6 size, per the rAF-gap recipe, with `/api/stalls` watched. A
  page passes only if it finishes, or stops with a clear message, and the tab stays responsive.
- For each removed limit: a run above the old number returns every name, with none dropped.

## 6. Decisions for the user

1. **Page limits: DECIDED 2026-11-06.** Removed on every page (§2.6). Large runs warn with a size
   estimate and offer an optional top N, but nothing is dropped automatically.
2. **Which listing.** Each record has one listing, so a dual-listed name keeps whatever the universe
   file holds. Fine to accept?
3. **Currency: DECIDED 2026-11-06.** Local-currency returns, labeled. No USD conversion.
4. **Time zones: DECIDED 2026-11-06.** Warn on mixed-region scopes and suggest Weekly. No automatic
   switch.
5. **Default source: DECIDED 2026-11-06.** Workbook stays the default on every page.
6. **Yield Corr.** Its server dataset would need an on-demand build. Recommended: skip unless you use
   it for non-REIT groups.
7. **Refresh the universe files: DECIDED 2026-11-06.** No. Keep the current FactSet file.
8. **Stock Screener on global names.** With price conditions only, is it useful, or better left as
   a workbook tool?

## 8. As built (2026-11-06)

Everything in §3 marked for work is done except the items below. Limits in §2.6 are gone apart from
the kept ones listed here.

**Changed on purpose, including in Workbook mode:**

- ROC, Combo and Oscillators now honour the class filter on Run. They ran a stale list before.
- Heatmap Pair Matrix over 40 workbook names waits for Run and draws a canvas.
- Liquidity shows more workbook pairs (its 25-name limit is gone).
- Range runs the whole pool; a saved 40 is read as the old default.
- Baskets price any member without a workbook file through Yahoo instead of skipping it, so an old
  basket holding such a name (including a name only the other data mode has) moves.
- Scanner pair orientation follows input order, so A/B can flip against an older run.
- Re-Rate class filters are multi-select, and a coarser pick no longer clears finer ones.

**Limits deliberately kept:**

- Very large runs keep slim rows or only the rows that pass, and the page says which. Cointegration
  keeps every row up to 1.5M pairs. Stock Screener pairs keeps only rows that pass past 3,000 pairs.
- Correlation clusters and HRP weights stop at 2,000 names with a note (69 s there; it grows with the cube).
- Workspaces skip Cointegration and Stock Screener pair lists past 20,000 rows; a re-run brings them back.

**Known gaps:**

- Whole-universe runs finish in a tab on the test machine (16 cores) but need room: see the table
  below. A machine with less memory could lose the tab, and a crash can't be caught. A stopped
  scoring worker ends a Pair Rank run with a plain message; it never falls back to the main thread.
- D3 is fixed for single names on Z-Score, Momentum and RSI Regime: a price-only name keeps its own
  dates (`lib/priceOnlyAxis`). Their pair and combined-basket modes still sit on the global axis.
- A selected basket runs its outside names, price-only, on Heatmap Pair Matrix, Pair Optimizer, MA
  Slope, MTF, Fib, Gap, Pattern, PCA, Screener, Sensitivity, Liquidity, Pair Rank and Cointegration
  (`useBasketOutsiders`). Workbook-only pages say how many were left out.
- Every group run has a Cancel. To end a single worker task, wait through `untilAborted` in
  `lib/sweepPool` and terminate in the `finally`.
- Range reads OHLCV only, so its input picker's workbook metrics have no effect on a run.
- Bloomberg mode was run on prod on the real Bloomberg workbook on 2026-11-07 (12 minutes, then back to
  FactSet): four BICS levels, workbook and Global groups, 78 routes with 0 errors. A flip like this needs
  the user's OK.
- Scanner pair alerts fire on `tradeHit20d`, not `hit20d`. `hit_20d` counts reversals by bucket side, with
  opposite signs for singles and pairs, so it can't say whether a trade worked. The edge label on Scanner and Pairs
  (`lib/tradeEdge`) asks instead whether the trade beat the name's own 20-day rate: 5 points better with 100+
  samples reads "beat normal in the past". The labels describe history only: an as-of replay from 2013 on today's
  names (20-day horizon) found no edge in the labels, the quality ranking or the pair alert rule, so the page says so.
  Scanner now has that replay built in (`lib/scannerReplay`, one worker task per date; rows are kept, so a rule change
  re-reads them). A pass needs 20+ dates, 5% split across rules tried on the group, and both halves positive.
  The 30-name test above was thin: on all 76 names the pair alert rule scores +1.09%, t 1.8, a narrow pass, but
  its defaults were picked on this same history. The results tables' Worked column reads `tradeHit20d` (its key is still `hit20d`, so saved sorts and filters
  find it). The quality score, which picks the best signal, and the detail bucket tables still use `hit_20d`.
- Premium/Discount "All REITs" peers read `PEERS: 72 · 75 with data`: the page counts the universe
  list, the premium uses every workbook ticker. Numbers left alone on purpose.
- Pair Rank hourly and judge series still load one name at a time; only the daily close feed is bulk.
**Measured 2026-11-06, real prod bars, headless Chrome, 16 cores, one run at a time:**

| Run | Asked | Scored | Time | Renderer memory | Worst main-thread gap |
|---|---|---|---|---|---|
| Pair Rank | 1,500 | 1,409 names, 991,936 pairs | 38 s | 1.6 GB | under 0.1 s after load |
| Pair Rank | 3,000 | 2,807 names, 3.9M pairs | 98 s (load 58 s) | 2.3 GB | 0.1 s |
| Pair Rank | 5,000 | 4,707 names, about 11M pairs | 202 s | 2.4 GB | 0.2 s |
| Pair Rank | 9,414 | 8,939 names, 39.9M pairs | 580 s | 3.8 GB | 0.7 s |
| Correlation Matrix, 1Y | 3,000 | | 28 s | 0.7 GB | 0.05 s |
| Correlation Matrix, 1Y | 5,000 | | 48 s | 0.8 GB | 0.04 s |
| Correlation Matrix, 1Y | 9,414 | 9,083×9,083 | 98 s | 1.2 GB | 0.05 s |
| Cointegration | 1,602 | 1,282,401 pairs, all rows kept | 86 s | heap 833 MB | 0.7 s |
| Ratios | 1,500 | 1,001,820 pairs | 25 s | heap 209 MB | 1.7 s, once |

Triangle census, bitset, one worker: 1,409 legs 1.6 s in a browser; offline on synthetic verdicts 5,000
legs 10 s and 9,000 legs 44 s. `/api/pairs-screen` runs about 1.4 ms a pair on this machine, full history,
so 1,500 names is about 25 minutes of server time in tiles, longer on prod. It was tested through a
local copy of the route; the tile path has not run on prod.

### Baskets and alerts follow-up (2026-11-06)

**Price basis.** Baskets and `POST /api/performance/group` rows use Yahoo closes as they come:
split-adjusted, no dividends. That is price return, the same as workbook closes, so a mixed basket
and a group table compare like with like. Correlation group runs and the Scanner stay on adjusted
closes. A basket with a Yahoo member moved once when this landed.

**Cap weights.** A Yahoo member of a cap scheme takes `marketCapMM` from the active mode's universe
file on every date. `weightNote` says it's a current snapshot, and the weights panel shows the source
as "cap snapshot". No FMP calls. Real caps and EV outrank it, and workbook members don't use it.

**Alerts on Global groups** (`server/alerts/runBudget.ts`, `scripts/test-alert-adapters.ts`):

- `boundedMap` runs an alert's list a few at a time, in order, until its budget runs out. It keeps the
  hits so far and states how far it got in the alert's status. `screen_alerts.resume_at` holds the
  stop point, and the next run carries on from it.
- The budget is 85% of `ALERT_TIMEOUT_MS` (`ALERT_BUDGET_MS` to change it), or an even split of the
  night when many alerts are queued. The hard timeout still backs it up.
- A "new" alert stays in its silent baseline until one whole pass has finished, so names the first
  night didn't reach don't all post as new on the second.
- Cointegration has no pair limit now, including older alerts with a stored `maxPairs`.
- Dislocations and Screener alerts take Global groups. Group dislocations run in the alert thread
  (`lib/dislocAlertScan`) on the same legs and kernel as the page.
- Scanner names outside the workbook read dated bulk Yahoo bars, so foreign sessions stay.
- Levels and Scanner keep a Global group live (`alertUniverseOfScope`), with geography and Top N. Typed
  names, or page-level geo and liquidity filters, still freeze the list.
- Scanner pair alerts never fired before, for any source: they tested for `long`, and pair rows say
  `long_ratio`. They fire now, so a pair Scanner alert on a workbook list gains hits. On a large group
  that is a lot of rows: 22,759 on 22,898 pairs.

**Measured** on a scratch server with warm caches: Cointegration about 380 pairs a second, Scanner
pairs about 190. So the default 8.5-minute budget covers about 190,000 and 97,000 pairs a night, and
BICS's largest sector (1.2M pairs) takes 7 to 13 nights to go round. Largest group actually run: 412
names, 56,616 pairs, 333 MB heap.

**Left:** Pair Rank, Range and Ranking-style alerts need every name at once, so they can't stop part
way. Pair Rank fails on the hard timeout with that reason if its legs and tournament don't fit. An
older Global pair-combo alert's hits re-post once, because its keys held row ids.

## 7. Risks

- **Yahoo limits under load.** Unmeasured for cold bursts. The queue is the mitigation; the warm
  nightly cache keeps most runs off the network.
- **Browser memory and freezes.** With no page limits, this is the main risk. This app has a history
  of tab freezes, and a 1,500-name run with full history could bring them back. The §2.6 work and
  benchmark are the mitigation, and removing the limits adds meaningful scope to P1–P4.
- **Backups.** `data/yahoo-cache` is excluded from the deploy backup tar; keep it excluded.
- **Silent coverage gaps.** Roughly 5% of names lack ADV or prices nightly. The run report is the
  guard against these being invisible.
- **`[audit]` findings may be wrong in the details.** They came from reading code, not running it.

### Disloc row chart (2026-11-25)
`lib/dislocDetail` loads a row's chart the way the run loaded its legs: a group run's Yahoo names as dividend-adjusted bars from the
run's first date (`report.since`, `report.bars`), workbook names as stored closes; a weekly-base run takes every 5th joined day. Its
last z is then the row's Spread z (it used raw closes and all history: 0 of 73 pairs with a Yahoo leg agreed, some with the wrong
sign). Prices that move between the scan and the click still show. Half-lives on a weekly base are in weeks.
