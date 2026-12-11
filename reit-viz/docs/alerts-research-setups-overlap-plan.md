# Stock Alerts, Research and Setups: what overlaps, and what to join up — plan

**Date:** 2026-12-11 · **Status:** approved the same day ("go with your suggestions"): every recommendation in §7
stands. All six steps are built and live since the same day (§9).

## 1. The ask

> Look at the Stock Alerts page and the rest of viz, particularly Setups and Research. Are there
> overlapping or double features we could integrate without losing functionality? There's a scanner
> in both, and a screener. They do similar things, with a different set of indicators.

## 2. Short answer

Yes. There are three real doubles, and one pair that only looks like one.

| | Verdict |
|---|---|
| **Stock Alerts › Scanner** and **Research › Stock Screener** | The real double. Both are "build conditions, list the names that pass". Each has what the other lacks. Join them (Steps 3 and 4). |
| **Stock Alerts › Inbox** and **Screen Alerts** (the bell) | Two alert systems, two inboxes, two unread counts. Join the inboxes (Step 2). |
| **Setups › MTF Setups** and the alert app's **Pullback in trend / mixed timeframes** | Same idea from two ends: one finds and tests combinations, the other watches for them. Nothing connects them. Link them both ways (Steps 1 and 5). |
| **Stock Alerts › Scanner** and **Research › Scanner** | Same name, different tools. Keep both, rename one (Step 6). |

The calculation engines should stay separate (§6). What's worth joining is the hand-offs, the inbox
and the choice of names.

## 3. What each one does

### 3.1 The scanners and screeners

| | Stock Alerts › Scanner | Research › Stock Screener | Research › Scanner | Research › Universal Hit-Rate |
|---|---|---|---|---|
| Question | Who meets these conditions? | Who meets these conditions? | What followed readings like today's? | Which signals have worked, and which fire today? |
| Conditions | 421, across 70 indicator types | 24 indicators, on any metric | 4 fixed readings (z-score, distance from 200-day, RSI, percentile) | 64 preset signals |
| Valuation, fundamentals | **No**, price and volume only | **Yes**, any workbook metric | Yes, any metric | Yes |
| Bars | **1H**, D, W, M, and mixed | D, W, M | D, W | D, W, M |
| Names | Every listing in the alert database; portfolios | Workbook, baskets, or global (price only outside the workbook) | Same | Same |
| Viz baskets, the Book, tags | **No** | Yes | Yes | Yes |
| Past matches | Last 250 bars | Any date range | Replay | Yes |
| Shows what happened next | **No** | **No** | Yes | Yes |
| Makes an alert | One per match, with its conditions | Nightly alert on the whole screen; per name, the **ticker only** | Nightly alert on the whole screen | Nightly; per name, conditions for 5 of the 64 signals |

The two condition builders are halves of one tool. Today you can't ask "cheap against its own
history **and** a weekly TD Sequential buy", because no page has both halves.

### 3.2 The two alert systems

| | Stock Alerts | Screen Alerts (bell, `/alerts`) |
|---|---|---|
| Watches | One name or pair per alert | A whole screen: 42 kinds, from Research, Setups and others |
| Runs | At each exchange's close, and hourly | Once a night, 22:45 UTC |
| Arrives in | Inbox with channels, stars, live updates, pop-out, sound, phone, Discord | Its own list, with a once-a-day toast |
| Phone or Discord | Yes | **No** |

On 2026-12-04 the nightly run had no saved screen alerts to check, so this half was unused on prod
then. It may be unused because the results land somewhere you don't look.

### 3.3 Setups and the alert app

| Setups tab | Nearest thing in Stock Alerts | Gap |
|---|---|---|
| MTF Setups (126 conditions, tested on history) | Pullback in trend, custom rules, mixed timeframes | A combination found here must be rebuilt by hand in Add Alert |
| Setups Screener, Similar Setups | None | "Create alert" carries the ticker only |
| Analogs | Indicator Response's past-legs panel | Different questions, keep both. No link between them |
| None | Signal Performance (how fired alerts did) | Only looks back at alerts that already fired, so it can't help **before** you save one |

Nothing in Stock Alerts links into Setups or Research today.

### 3.4 Smaller doubles

- **Exchange Hours** and **Market Hours**: both list sessions, holidays and early closes in your time zone.
- **Portfolios** and **Baskets / the Book**: separate lists of names, kept by hand in both places.
  Breadth already reads viz's baskets and the Book, so the pattern exists.

## 4. The different indicators: do they agree?

I ran both apps' own code on the same 900-bar made-up price series and compared the last 300 bars.

| Result | Indicators |
|---|---|
| **Identical** (34 of 45 checks) | SMA, EMA, WMA, HMA, DEMA, TEMA, ALMA, LSMA, SLSMA, RSI, ROC, MACD, Bollinger, ATR, ADX, +DI, CCI, Williams %R, Slow Stochastic, Aroon, Supertrend, Keltner, Donchian, Ichimoku, robust z-score, Choppiness, Vortex, historical volatility, TTM momentum, TD DeMarker. T3 too, with viz's other price input |
| **Close** (under 1% apart) | KAMA, T3 at viz's default, Parabolic SAR, percent rank |
| **Different formulas** | **HARSI** (alerts: RSI of the close; viz: RSI of the Heikin-Ashi close; up to 13 points apart at the same length), **TD REI** (alerts add DeMark's range filter), **FRAMA**, **skew and kurtosis** (alerts: of price; viz: of returns), z-score (a constant 0.8%) |

So the sets differ mainly in **size**, not in maths. Most conditions can cross between the apps and
mean the same thing. The different ones must not cross silently.

This was one synthetic series. Step 1 turns it into a permanent test that also covers real tickers
and the indicators not checked yet (TD Sequential, MACD S/R, trendlines, squeeze on/off).

## 5. The steps

Each step ships alone and is useful alone. No page is removed by any of them.

### Step 1. Carry a setup across with its conditions · small to medium · do first

- **One translation table** (`shared/conditionBridge.ts`): viz condition ↔ alert condition, only for
  indicators the parity test proves equal. Anything else opens Add Alert with the ticker and says
  which condition it left out. It replaces the five hand-written cases in `viz/universal-prefill.ts`.
- **Into alerts:** "Create alert" carries the conditions from MTF Setups rows (which have no button
  today), Stock Screener rows (price conditions), Trend Template, and more Universal signals.
- **Out of alerts:** "Test this setup" on Add Alert and Scanner results opens MTF Setups' custom
  combination with the same conditions, where they translate. Inbox cards get "Similar setups" and
  "Analogs" for that ticker.
- "Open in Charts" uses the same table. It knows RSI, MACD, Bollinger and moving averages now, and
  its note that Charts has no HARSI pane is out of date.

### Step 2. One inbox · medium

- Nightly screen results are also posted to the **Stock Alerts Inbox**, in a "Screens" channel. They
  then get the pop-out, stars, sound and phone notifications with no extra work.
- **One card per screen per night** ("MA Slope: 4 new: PLD, EQR, …"), so a wide screen can't flood
  the phone. Clicking opens the screen with its settings, as now.
- The Screen Alerts page (on/off, cooldown, run now, history) moves into the section's Alerts group as
  **Nightly Screens**. `/alerts` redirects there. The bell goes, leaving one unread count.
- How: a `screen` source beside `scheduler` and `system` in `stockalert/inbox`, one new call on the
  inbox service, and a channel rule kind, the way worker status events were added. If the alert stack
  is down, results stay in viz's database and are posted on the next run.
- Discord stays off for these unless you want it.

### Step 3. The Scanner understands your own groups · small

- Add viz's Universe picker (the Book, longs, shorts, saved baskets, your tags) to the Scanner and to
  Add Alert's ticker section. It's the same picker Breadth uses, with the same symbol translation, and
  it lists the names it can't match.
- Portfolios stay: they also drive Discord routing and hold pairs.

### Step 4. The Stock Screener can use any alert condition · medium to large · the biggest gain

- A fourth kind of condition in the Stock Screener, **"Alert condition"**, built with the same
  condition builder as Add Alert and the Scanner.
- viz works out its own conditions first, then asks the alert engine about the names still left.
  A name must pass both. Example: P/FFO in its bottom 20% **and** weekly TD Sequential buy 9 **and**
  hourly RSI under 30.
- All 421 conditions and hourly bars arrive in Research without being rewritten, so they can't drift.
- The two databases can be on different days, so results show each side's date. If the alert engine
  can't be reached, the screen says so and lists nobody. It never treats an unchecked name as a pass.
- Works in the nightly alert on that screen too, which gives **valuation + technical alerts**, something
  neither app can do now.

### Step 5. "How did this do before?" on any alert · medium

- A panel on Add Alert and on a Scanner result: past dates the conditions turned true for that name or
  pair, the return over the next 5, 10, 20 and 60 days, and an **ordinary day** beside it.
- The scan engine already steps back bar by bar. It needs a call that returns every past date for one
  name. viz already has the return maths.
- **Limits it must show:** the alert database starts in March 2021 and holds almost no delisted
  companies, which flatters longs. Counts under 20 are greyed. Earlier studies here found no lasting
  edge in most technical signals, so the panel reports a record and doesn't recommend.

### Step 6. Tidy up · small

- Rename Research's **Scanner** to **Reversion Scanner**, which is what it does. Old links keep working.
- List the Stock Alerts Scanner in Research's tool list, as a link, so every screener is findable there.
- Make Exchange Hours and Market Hours two tabs of one page, with both old links kept.

## 6. What to leave alone, and why

- **The two calculation engines.** One runs live alerts on the server in Go; the other runs research in
  your browser. Merging means rewriting one, for identical numbers on most indicators.
- **The alert app's own formulas** (HARSI, TD REI, FRAMA). Changing them would change when your
  existing alerts fire. If you want them equal, add viz's version as a new, separately named condition.
- **One page for both scanners.** The Scanner was built to match Add Alert's inputs, as you asked, and it
  has hourly bars, mixed timeframes and pair groups. After Step 4, see whether you still open both.
- **Research's optimizers.** They answer "which settings", and nothing in Stock Alerts does.
- **Alerts per name and alerts per screen.** Different jobs. Only where they arrive should be shared.

## 7. Decisions

| # | Question | Decided (2026-12-11) |
|---|---|---|
| 1 | Which steps, in what order? | 1, 2, 3, 4, 5, 6. If you want only one thing, Step 4 |
| 2 | Screen results on your phone? | Yes, one notification per screen per night, with a mute on the channel |
| 3 | Screen results in Discord? | No, for now |
| 4 | Remove the bell once the Inbox has them? | Yes |
| 5 | HARSI differs between the apps. Leave it, or add viz's version as a new alert condition? | Add it in Step 1, with both names spelled out |
| 6 | New name for Research's Scanner | Reversion Scanner |

## 8. How each step is checked

- **Step 1:** the parity test runs in CI on both apps' code. A condition sent across and back gives the
  same condition. For real tickers, the last 250 bars fire on the same dates in both apps, or the
  difference is explained by price source.
- **Step 2:** a throwaway nightly screen posts one card; reading it clears one count; nothing is posted
  twice; existing alert cards and phone notifications are unchanged.
- **Steps 3 and 4:** the same condition run in the Scanner and in the Stock Screener over the same names
  gives the same list. With the alert stack stopped, the screen reports it.
- **Step 5:** the dates match the Scanner's own 250-bar look-back for the same condition.
- **All:** `verify-stock-alerts.mjs` and the Research checks pass, then a check on prod after deploying.
  Nothing is tested by triggering alerts locally, because the local worker posts to real Discord.

## 9. What is built

All six steps were built on 2026-12-11 and deployed the same day (pull request 5).

| Step | Where it lives | Differences from the plan |
|---|---|---|
| 1 | `viz/condition-bridge.ts` (the one table), `setup-`, `screener-`, `trend-` and `universal-prefill.ts`, `test-setup.tsx`, `setup-handoff.ts`, `research-menu.tsx` | The table sits in the client, not `shared/`. 376 of the 500 Setups condition × timeframe pairs carry; the others are named, with the reason, on Add Alert. viz's HARSI is three new alert indicators, `harsi_charts_rsi`, `_color` and `_flip`, shown as "HARSI (Charts version)". |
| 2 | Go: `inbox/screen.go`, `discord_service/inbox_screen.go`, migration 022. viz: `server/alerts/inboxPost.ts`, `viz/nightly-screens/`, `viz/screen-card.tsx` | As planned. A second run the same day adds only what that day's card lacks. |
| 3 | `viz/universe/alert-universe.tsx`, `server/stockAlerts/vizActions/alert-symbols.ts` | As planned. |
| 4 | `lib/screenerAlertScan.ts`, `viz/alert-scan/`, `vizActions/alert-scan.ts`; `scan.go` now reports `checked`, `unchecked` and `latest_bar` | With an as-of date the Screener refuses alert conditions: the engine reads the latest bars only. |
| 5 | Go: `price_service/condition_history.go`. viz: `viz/history/` | As planned. Also on the phone. |
| 6 | `components/HoursPage.tsx`, `RESEARCH_LINKS` in `lib/researchRegistry.ts` | Market Hours shows 13 main markets day by day, Exchange Hours every exchange the alerts cover, so both tables stay. |

**Two price sources.** viz's MTF Setups reads dividend-adjusted closes, and the alert database doesn't. So a
condition can turn true on different dates in the two apps near a dividend, even where the formulas agree.
The parity test compares formulas on the same bars, so it can't show this.

**Checked before deploying.** The type-check, every test CI runs, every Go module's tests, and the pages in a
browser against a stand-in alert engine with made-up answers. The pull request's checks ran migration 022 and the
inbox's database tests on a throwaway Postgres: on `main`'s schema, on a new database, and the migration twice.

**Checked on prod after deploying.** The services came up healthy with migration 022 applied. The same condition
listed the same names in the Stock Screener and the Scanner. For Realty Income crossing above its 20-day average,
the history's dates over a year (11) and the returns after them (25) matched ones recalculated from the stored
closes. `verify-stock-alerts.mjs` repeats the first comparison, and checks the dates against the Scanner's
look-back.

**Not seen yet:** a real nightly screen's card in the Inbox and on the phone. It needs a saved screen.

**Known limits.** A hand-written `price_above_ma: 50 (KAMA)` is read as KAMA(21) by the alert engine, as it was
before. FRAMA and T3 drawn by Open in Charts are calculated slightly differently from the alert's. The Scanner page
doesn't yet say which names it couldn't check; the Stock Screener does.
