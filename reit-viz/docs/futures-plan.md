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
  - a **Futures** section on Universe › Global (`components/FuturesSection.tsx`): the 40 by sector with last price and
    change, a name search, and a click to the chart or Add Alert; and a Futures button in the pickers' Global list;
  - they are in no list of companies: the Global Universe's table and scopes leave them out, and a "Stocks" filter does;
  - **search** (2026-12-29, `searchFutures`): "gold", "GC", "/GC", "GC=F", "energy" or "futures" finds them in Charts'
    ticker box, "+ Add stock" and the other symbol pickers, the sidebar's "Any symbol" box, the research pages' ticker
    boxes and the site-wide search. Charts' ticker box takes them as a ratio's legs too (`CLUSD/GCUSD`);
  - live quotes carry the session's state and day; no dollar volume (the contract's multiplier isn't held).

## 3. Rolls

A roll day is **estimated**: FMP gives none. Charts put a small grey dot under the first bar of each new contract (daily,
weekly and hourly bars). An alert that fires within three sessions of one says so, on Discord and on its Inbox card.

**How the rules were found** (2026-12-27, on FMP's daily bars 2021-2026). On the day FMP moves to the next contract the
open jumps from the last close by the two contracts' spread. For each contract every simple rule ("the nth business day
before the delivery month", "n sessions before the third Friday" and so on) was scored by how the overnight gap on its day
compares with that contract's usual one, and the best was taken. "Gap" is the median over the rolls since 2023, 1 being an
ordinary night.

| Contracts | Roll day (business days; "month" = the delivery month) | Gap |
|---|---|---|
| ES, NQ, YM | 3 before the third Friday | 13-15 |
| Russell 2000 | 2 before the third Friday | 11 |
| 2, 5, 10 and 30-year Treasuries | 2nd before the month | 15, 5, 5, 3 |
| Fed funds | the first of each month | 13 |
| Dollar index | 3 before the third Wednesday | 7 |
| Crude | 2 before the 25th of the month before | 2.5 |
| Brent | the last but one, two months before (December: the one before that) | 4 |
| Natural gas | 3rd before the month | 10 |
| Gasoline, heating oil | 2nd before the month | 4, 3 |
| Gold, silver, copper and the micros | 2nd before the month | 7, 3, 5 |
| Platinum; palladium | 3rd before the month; its first | 5; 4 |
| Corn | the last before the month | 12 |
| KC wheat, soybeans, meal, rice | 10th before the month | 16, 12, 8, 11 |
| Oats | 5th before the month | 8 |
| Soybean oil | the last before the 15th (from volume: 31 of 32) | |
| Lean hogs (G J M Q V Z only) | 8th before the month | 34 |
| Live cattle | 30th before the month's end | 7-13 |
| Class III milk | the last before the month | 6 |
| Sugar; cotton; lumber | the last before the month; 11th before it; 3rd before the 16th | 13; 36; 22 |
| **Feeder cattle, coffee, cocoa, orange juice, aluminum** | **none: no day stands out, so none is marked** | |

- **Nothing before 2023** (`futuresRollsFrom`): FMP then moved most series near expiry, and these rules miss.
- **They are estimates.** The biggest gap of the days around was on the rule's day in most rolls, not all (hogs 23 of 24, natural gas 37
  of 47, crude 17 of 47, whose spread is small). Volume was a worse guide: for crude, gasoline and heating oil it moves
  to the new contract a day away from the price.
- **Never read a roll off the newest bars.** Until 2026-12-29 four early energy rolls (natural gas 12-24, Brent 12-23,
  gasoline and heating oil 12-22) were listed by hand. FMP then revised those days back to the old contract (natural
  gas's 12-24 close went from 3.1 to 3.444), so the list is gone and the rules stand.

## 4. Known limits

- Prices are raw, so a roll's jump is in every indicator that spans it.
- Crude's negative close of 2020-04-20 is stored; Charts leaves a price that isn't above 0 out, and the weekly and
  monthly low takes the lowest low above 0.
- Half days aren't known: the hourly job runs to 17:00, and finds no new candle.
- FMP writes a few hourly candles with one price and no volume (corn, three on 2026-12-25). No writer stores them
  (`calendar.EmptyFuturesCandle`), and migration 037 removed the stored ones.
- **FMP can still be filling a day in when the daily job runs** (90 minutes after the close). On 2026-12-28 seven of the
  eleven contracts looked at had one price for the whole day. No writer stores such a bar in its first five days
  (`calendar.UnfinishedFuturesDay`): the worker builds the day from FMP's hourly candles (`price/futures_day.go`), and
  the next runs replace it with FMP's own. Around a roll the hourly candles can be on the next contract a few days
  before the daily bars are, so a day built then can be at the other contract's price until FMP's bar comes.
- A ratio of a future and a US stock has no hourly bars in common (:00 against :30). Daily works.
- `MGCUSD` and `SILUSD` follow the same prices as `GCUSD` and `SIUSD`.
- **FMP's older cattle and cocoa bars mix contracts**: in 2021 and 2022 most Friday bars of live cattle (71 of 101) and
  feeder cattle (83 of 101), and a third of cocoa's, are at another contract's price, 2-5% off the days around them.
  From 2023 they aren't. An indicator that reads those years reads them.

## 5. Tests

`go test ./calendar` (`TestFutures*`, `TestRollNote`), the worker's `TestHourTradedSkip`, `expr`'s alignment tests, and
`npx tsx --tsconfig tsconfig.json --test scripts/futures.test.ts`. After changing the table: `UPDATE_FUTURES=1 go test
./calendar`, then `shared/futures.ts`.

## 6. To check after the deploy

- The 40 histories filled (Price Database, a few minutes after the worker starts), and the first 18:30 run.
- An hourly chart of `ESUSD`, and an hourly alert's audit rows overnight.
