# Futures (asked 2026-12-26)

"Can you implement futures into the app." Chosen by the user: **charts and alerts** (no Futures page), and **FMP's raw
prices with the contract rolls marked** (not back-adjusted).

## 1. What there is

FMP publishes 40 futures as commodity symbols (`ESUSD`, `CLUSD`, `GCUSD`, `ZCUSX`). Each is one continuous front-month
series: daily bars, hourly bars through the near-24-hour session, live quotes. FMP gives no contract months, no curve
and no roll dates. `USX` symbols are quoted in US cents.

Before this, one could be charted daily if its symbol was typed (kept on ask, `kept_series`), with no hourly bars and no
alerts.

## 2. As built

- **An exchange of their own, `FUTURES`** (`stockalert/calendar/futures.go`), with the 40 as listings on it (migration
  036, `asset_type` `Future`). The jobs, alerts, ratios, the Scanner, hourly bars and viz's copy of the store take them
  as they take any listing.
- **The session** runs from 18:00 New York the evening before to 17:00: Sunday evening is Monday's. Daily, weekly and
  monthly jobs run at 18:30 (close + 90 minutes, provisional: how soon FMP's bar settles isn't measured).
- **Holidays** are the NYSE's by rule. On them FMP has no bar for crude and grains, and a copy of the next session's for
  index futures (2026-05-25, 06-19, 07-03, 11-26): `ClosedDayBar` drops it. Good Friday's bar is a real short session
  (2026-04-03) and is kept.
- **Hourly alerts are checked only on an hour the contract traded** (`handler/futures_hourly.go`, skip reason
  `no_new_bar`). Corn stops from 14:20 to 20:00: without this an alert would fire on Friday's last candle again on
  Sunday evening.
- **A day counts as complete at 22:00 UTC** for conditions that mix hourly with daily bars (`expr/align.go`; 21:00
  before), since a futures session ends at 22:00 UTC in winter. No other exchange has an hourly bar between the two.
- **Histories fill themselves**: the worker queues every listed future without bars three minutes after it starts
  (`price/kept.go` `SeedFutures`).
- **viz** (`shared/futures.ts`, a copy of the Go table, held to `stockalert/calendar/testdata/futures.json`):
  - a **Futures** group in the Universe pickers (all, and by sector: `auto:futures:…`), which also goes to the alert
    app's lists like every auto basket;
  - **Futures** in the asset type filters (Add Alert, the Scanner, the Alerts list, the Stock Database, MCP's
    `listings`);
  - they are in no list of companies: the Global Universe leaves them out, and a "Stocks" filter does;
  - live quotes carry the session's state and day; no dollar volume (the contract's multiplier isn't held).

## 3. Rolls

A roll day is **estimated** from the contract's expiry calendar. Charts put a small grey dot under the first bar of each
new contract (daily, weekly and hourly bars). An alert that fires within three sessions of one says so, on Discord and on
its Inbox card.

| Group | Rule | Held against FMP's series |
|---|---|---|
| Crude (CL) | last trading day | yes: volume 113,794 → 499,595 on 2026-01-20, 113,408 → 351,351 on 02-20 |
| Natural gas | last trading day | yes: 2.697 → 3.071 on 2026-10-28 |
| Equity index | three sessions before expiry | yes, on ES: its gap over the S&P 500 went 3.5 → 72 on 2026-06-15, 7 → 66 on 12-15 |
| Corn | last business day before the delivery month | yes: 445.75 → 462 on 2026-11-30 |
| Brent | the session before the last one two months before delivery (the one before that in December) | yes: 50 of the 62 clear ones since 2021 |
| Gasoline, heating oil | last business day before the delivery month | yes: 47 and 70 of the clear ones |
| Everything else | the contract's usual notice or expiry day | no |

The energy rules were held against every roll since 2021 (2026-12-27): the expiring contract's volume dries up and jumps
on the day FMP switches. Natural gas was on its rule in 70 of 71, crude in 68 of 69, Decembers included. In December
2026 FMP switched natural gas on 12-24 (rule: 12-29) and gasoline and heating oil on 12-23 (rule: 12-31); those three are
listed by hand (`rollsSeen`). One like it can't be known ahead.

`checked` in the table says which. The unchecked ones can be days off, or wrong if FMP rolls on volume.

## 4. Known limits

- Prices are raw, so a roll's jump is in every indicator that spans it.
- Crude's negative close of 2020-04-20 is stored; Charts leaves a price that isn't above 0 out, and the weekly and
  monthly low takes the lowest low above 0.
- Half days aren't known: the hourly job runs to 17:00, and finds no new candle.
- FMP writes a few hourly candles with one price and no volume (corn, three on 2026-12-25). No writer stores them
  (`calendar.EmptyFuturesCandle`), and migration 037 removed the stored ones.
- A ratio of a future and a US stock has no hourly bars in common (:00 against :30). Daily works.
- `MGCUSD` and `SILUSD` follow the same prices as `GCUSD` and `SIUSD`.

## 5. Tests

`go test ./calendar` (`TestFutures*`, `TestRollNote`), the worker's `TestHourTradedSkip`, `expr`'s alignment tests, and
`npx tsx --tsconfig tsconfig.json --test scripts/futures.test.ts`. After changing the table: `UPDATE_FUTURES=1 go test
./calendar`, then `shared/futures.ts`.

## 6. To check after the deploy

- The 40 histories filled (Price Database, a few minutes after the worker starts), and the first 18:30 run.
- An hourly chart of `ESUSD`, and an hourly alert's audit rows overnight.
