# Breadth: what share of a group is above its moving averages (plan)

**Date:** 2026-12-04 · **Status:** P1–P3 built (§10); P4–P5 not started · **Depends on:** the
Stock Alerts section in viz (merge plan P0–P7)

**Next round:** `docs/breadth-universe-plan.md` (viz universes, every MA type, one
percentile window, forward-return study); it takes over P4.

## 0. Ask (user's words)

> "build a plan to maybe add somewhere (i think maybe in the stock alerts paid tab or
> somewhere else in the app) that shows the percent of stocks within a certain group (call
> it classification, a basket, or whatever) that are above and below whatever moving
> average you choose? for example 60% of the apartment reits are above their 60-day moving
> average or 55% of equity reits are above their 200-day and their 50-day moving average"

**In one line:** pick a grouping, a moving average (or two), and see for every group the
share of its members above and below, today and over time.

## 1. What exists to build on

| Piece | Where | Use here |
|---|---|---|
| Daily prices, 11,069 tickers since 2021-03-01 | alert DB `daily_prices` (PK ticker, date) | The closes. Every daily run prices **every** ticker on its exchange (`Updater.UpdateForExchange`), not only alert tickers, so the whole set is current each session. |
| Six RBICS levels per name | alert DB `stock_metadata.rbics_economy … rbics_subindustry` (10,222 of 11,233 names classified) | The groups. Your examples are RBICS names: **Apartment Equity REITs** is a sub-industry (23 names locally: 10 US, 5 Canada, 4 Japan, 2 Turkey, 1 Ireland, 1 Singapore), **Equity REITs** an industry group (~320). |
| Country, exchange, asset type | same table (1,012 ETFs) | Filters ("US only"), and leaving ETFs out of stock groups |
| Portfolios | alert DB `portfolios`, `portfolio_stocks` | Your own baskets in the alert app |
| Moving averages | Go `indicator` registry (SMA, EMA, WMA, HMA, …) | The same MA maths the alerts use |
| Market-data filters | `components/market-data-filters.tsx` (Scanner, Stock DB, Alerts sidebars) | Country / exchange / RBICS pickers, already shared |
| viz baskets | Universe hub: auto baskets (one per workbook classification value), custom baskets, Global universe (9,414 names, FactSet 6 levels / BICS 4) | A later tie-in (§7, P4) |
| Basket Performance | Universe › Basket Performance | Has a "breadth" column, but it means % of members **up** over a period, not vs an MA |

Nothing in either app counts members above a moving average today.

## 2. What the page shows

**Controls**
- **Group by:** RBICS Economy · Sector · Subsector · Industry Group · Industry ·
  Sub-industry, plus Portfolio, Country and Exchange.
- **Filters:** country, exchange (the shared market-data filters); ETFs left out by
  default. "Apartment Equity REITs, US only" = 10 names.
- **Moving averages:** type (SMA default, EMA, …) and one or two periods: presets 20,
  50, 60, 100, 150, 200 plus any number. With two, a combine rule: **above both**
  ("55% of Equity REITs are above their 50-day and 200-day"), or above either.
- **Timeframe:** daily (weekly later: "above the 40-week").

**Table** (one row per group, sortable)
| Group | Names | % above | % below | vs 1W ago | vs 1M ago | 6-month sparkline | Percentile |
|---|---|---|---|---|---|---|---|
| Apartment Equity REITs | 23 (22 with data) | 60% | 40% | +8 pts | −12 pts | ▁▃▅▆ | 71st |

- **Names** counts members; those without enough history for the MA (a 200-day needs 200
  bars) or with no bar in the last 5 sessions are left out of both percentages and shown
  as "22 with data".
- **% above / % below** are shares of the names with data (above + below = 100%; a close
  exactly on the MA counts as above).
- **Percentile:** today's reading against the group's own history (how stretched it is).

**Drill-down** (click a row)
- History chart: % above over time, 0–100, with 20 / 50 / 80 guide lines. With two MAs,
  one line per MA plus the "both" line.
- Members: each name, its close, the MA value, distance from it (%), above / below,
  sortable, each with "Open in Charts" (the alert app's P7 link, the MA drawn).

## 3. Where it lives (D1)

| Option | Data | Good | Not so good |
|---|---|---|---|
| **A. Stock Alerts › Data › Breadth** (recommended) | alert DB, computed in Go | Complete global set, priced every session; RBICS groups match your examples by name; server-side, so a 2,000-name economy is as quick as a 23-name sub-industry; opens the door to breadth **alerts** (§6) to Discord / the Inbox | History starts 2021-03 (a 200-day line from about 2022-01: no 2020, no 2008). Groups are RBICS + portfolios, not viz's workbook classifications or custom baskets. |
| **B. Universe › Basket Breadth** (next to Basket Performance) | viz: workbook closes, else Yahoo (`ensureSeries`) | Your workbook classifications and custom baskets; long Yahoo history | Loads every member's prices in the browser: fine for the ~70 REIT auto baskets, slow for Global groups of 1,000+. No alerts. |
| **C. Both, one engine** | Go engine; viz sends basket members as a ticker list | Every grouping, one set of numbers | viz names are Yahoo symbols and the alert DB uses FMP's; needs the reverse of the chart link's symbol mapping |

Recommendation: **A first**, then B's groups through C's ticker-list input (§7, P4)
if you want your custom baskets in it too.

**Written in viz only.** P8 deletes the Next UI, so the page is a viz-owned module
in the Stock Alerts section (like the pop-out's `viz/inbox-window.tsx`), not a Next
original plus port. The old site won't get it.

## 4. Engine (option A)

- **Library** `stockalert/breadth/` (business logic in a shared lib, per the repo's
  conventions):
  - `Compute(members, closes, spec, asOf)` → per group: names, with data, above, below.
  - `History(members, closes, spec, from, to)` → per group, per session: % above.
  - A member counts on a day only with `period` bars up to it and a bar within 5
    sessions. Members on other calendars use their own latest bar on or before the day.
- **RPC** `PriceService.GetBreadth` (price_service already serves `RunScan` and
  `GetIndicatorSeries`):
  - request: group-by level, filters (countries, exchanges, asset types), MA type,
    periods (1–2), combine rule, as-of date (default latest), history on/off, optional
    explicit groups or a ticker list (for C).
  - response: rows {group, names, with_data, above, below, pct_above, pct_above_1w,
    pct_above_1m, percentile, sparkline}, and the history for one group when asked.
- **Load:** one query for the members' closes since `asOf − (period + history)` bars.
  A snapshot of every group at a level reads ~11k names × ~260 bars (~3M closes), a
  second or so in Go; the whole-history line for one group is smaller still.
- **Cache:** results keyed by (spec, latest session) in price_service memory; a new
  daily bar (max `updated_at`) invalidates it. A nightly table only if this proves slow.
- **Tests:** hand-built groups with known crossings; the 200-bar minimum; stale names;
  two-MA "both" vs "either"; a Japanese and a US member on one day.

## 5. UI (option A)

- **Page** `#/stock-alerts/breadth` in the Data group, viz-owned
  (`stock-alerts/viz/breadth/…`): controls row, the table, a drill-down panel.
- **Action** `stock-alerts/viz/breadth-actions.ts` calling `GetBreadth` the way the
  ported actions call Envoy; proto change → `buf generate` (gen/ts).
- **Settings** saved per browser (group-by, filters, MAs), like the Scanner's.
- **Checker:** a viz-only block in `verify-stock-alerts.mjs` (no old-site page to
  compare): rows render, % above + % below = 100, the drill-down opens, read-only.

## 6. Breadth alerts (later, D4)

"Tell me when fewer than 40% of US Apartment Equity REITs are above their 200-day." A new
alert kind evaluated once a day from the same engine:
- **When:** after the last member exchange's daily run (for a US-only group, the NYSE
  run at 16:40 ET); a mixed-country group after its latest exchange.
- **Condition:** crosses above / below a level, or above / below it, on % above.
- **Delivery:** the existing Discord routing and Inbox (custom-condition channels match
  on a `breadth` keyword).
- Needs a proto + DB change (the group and spec on the alert), its own evaluator, and
  scheduling outside the per-exchange jobs, so it's a phase of its own.

## 7. Phases

| Phase | What | Ships |
|---|---|---|
| **P1 Engine** | `breadth/` lib + `GetBreadth` RPC + tests | stockalert deploy |
| **P2 Page** | Breadth page: controls, table (snapshot), filters | viz + stockalert |
| **P3 History** | drill-down chart, members list, 1W / 1M change, percentile, sparkline | viz + stockalert |
| **P4 viz baskets** (optional) | Basket Performance gets "% above MA"; viz baskets sent as ticker lists (Yahoo → FMP mapping) | viz |
| **P5 Breadth alerts** (optional) | §6 | stockalert + viz |

## 8. Risks

- **Short history:** the alert DB starts 2021-03, so percentiles describe 2022 onward
  only. Say so on the page.
- **Survivorship:** the DB has no delisted names, so past readings lean a little high.
- **Dual listings:** a company listed on two exchanges counts twice in a global group
  (Japan / US ADRs). The country filter avoids it; a "primary listing only" rule could
  follow.
- **Small groups:** a 4-name sub-industry swings 25 points a name. Show the count
  next to every percentage; grey out groups under 5 names.
- **Unclassified names** (1,011 without RBICS) only appear under Country / Exchange /
  Portfolio groupings.

## 9. Decisions (made 2026-12-04: "use your recommendations")

D1 = **A** (Stock Alerts › Data › Breadth, Go engine over the alert DB); D2 = RBICS
levels + Portfolio + Country + Exchange (viz baskets later, P4); D3 = **all countries**
by default, filters saved per browser; D4 = breadth alerts **left for later** (P5).
The questions as they were put:


1. **Where (D1):** A, Stock Alerts › Data › Breadth from the alert DB (recommended); B,
   viz's Universe › Basket Breadth from workbook / Yahoo prices; or both (C).
2. **Groups (D2):** RBICS levels + Portfolio + Country + Exchange to start; add viz's
   workbook classifications and custom baskets later (P4)?
3. **Default filter (D3):** all countries, or US only by default? (Apartment Equity
   REITs: 23 global, 10 US.)
4. **Breadth alerts (D4):** in scope as P5, or leave it out?

## 10. As built (P1–P3)

**Engine** `stockalert/indicator/breadth` (next to the indicators it calls, rather than a
top-level `breadth/`): `MAs` (the alerts' own `indicator.SMA`, `EMA`, `WMAIndicator`,
`HMA`), `States`, `History`, `Summarize`. Differences from §4:
- A member's bar stands for the calendar days after it until its next bar, for at most
  **7 calendar days** (not "5 sessions"), so a Japanese and a US member count on the same
  day and a halted name drops out after a week. A group gets a point on every day any
  member has a bar.
- 1W / 1M change = 5 / 21 of the group's own points earlier.

**RPC** `PriceService.GetBreadth` (`apps/grpc/price_service/breadth.go`):
- request: `group_by` (the 6 RBICS levels, country, exchange, portfolio), `filter`
  (countries, exchanges, the 6 RBICS lists, `asset_type` Stocks (default) / ETFs / All
  by the Scanner's own test, the 4 ETF lists), `ma_type`, `periods` (1–2, 2–250 days),
  `combine` (all / any), `detail_group`. No as-of date or ticker list yet (§3 C, P4).
- response: `as_of`, `history_from`, `data_loaded_at`, a row per group (names, with
  data, above, below, per-average counts and %, 1W / 1M change, percentile, 126-session
  sparkline; NaN where unknown) and, for `detail_group`, its whole history and members
  (close, each average, distance %, above / below / mixed / no data with the reason).
- **Cache:** not results per session (§4) but a panel of the last 760 days of every
  ticker's closes, held in memory, loaded at startup and reloaded in the background every
  30 minutes (a request never waits for a reload, only for the first load), plus the
  per-ticker states for the last 4 average specs. Loaded by a hand-written streaming query
  (sqlc's `:many` would hold ~4M structs).
- A drill-down reads its members' full history from Postgres; a group of more than 1,500
  names (a whole country) uses the 2-year panel instead.
- FactSet's "@NA" classification counts as no group, like a blank.

**Local timings** (dev machine, 11,048 tickers, 4.3M bars): panel load 1.8–2.8 s, ~170 MB
for the price_service container; every sector 0.17 s; all 323 sub-industries 0.36 s;
Equity REITs' drill-down (330 names, full history from 2021) 0.84 s.

**Page** `#/stock-alerts/breadth` (`client/src/stock-alerts/viz/breadth/`, server module
`server/stockAlerts/vizActions/breadth-actions.ts`):
- Controls: Filters toggle (the shared market-data filters, in a panel that can be hidden
  to widen the table), Group by, moving-average type, periods (20 / 50 / 60 / 100 / 150 /
  200 or any 2–250; a third click replaces the first), "Counts as above" both / either.
  Saved in localStorage (`stock-alerts:breadth:v1`). Defaults: by sector, 200-day SMA,
  stocks only, every country.
- Table: group, names (and "with data"), % above with a bar, % below, % above each average
  (two averages), Δ 1W, Δ 1M, 6-month sparkline (fixed 0–100 scale), percentile; sortable,
  "Find a group"; groups under 5 names with data greyed.
- Drill-down (side panel): today's % above and its percentile since the first reading,
  the history (1Y / 3Y / All; one line, or "both" plus each average; dashed 20% / 80%
  lines; hover tooltip; CSV), and the members, each with Open in Charts (the averages
  drawn).
- Line colours: slots 1–3 of the dataviz reference palette, validated (all pairs, light
  and dark) against the app's surfaces; viz's own chart-1 / chart-2 are too close in light
  mode (ΔE 13.5).

**Checks:** `go test ./indicator/breadth/ ./apps/grpc/price_service/`; the checker's
Breadth block (above + below = names with data for one average, the table equals
GetBreadth, two averages, the drill-down's members and chart links).

**Not built:** weekly bars (§2 "Timeframe"), P4 (viz baskets), P5 (breadth alerts).
