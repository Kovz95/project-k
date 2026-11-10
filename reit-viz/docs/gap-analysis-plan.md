# Gap Analysis — every gap, how many filled, and what predicted it — plan

_Drafted 2026-11-10. Status: **D1–D5 approved as recommended; P0–P6 BUILT 2026-11-10.** Companions: `lib/gapFillEngine.ts`
(today's open-gap scan, shared with the nightly alert), `pages/GapFillScreener.tsx` (/gap-fill),
`pages/MaSlope.tsx` (the model for hourly/daily/weekly + Pairs + Pair combos + group scope),
`lib/usePairComboPicker.tsx`, `lib/groupScope.ts` + `components/GroupScopeControl.tsx`,
`lib/fetchIntradayBars.ts`, `lib/maSlopeConditioners.ts` (conditioner/lift pattern)._

## 0. Ask (user's words)

> "a gap analysis page that analyzes when gaps have occurred and how many of those gaps were
> subsequently filled … lists all the gaps over time and the percentage that are filled …
> threshold analysis in terms of the gaps that were filled, like how big the gaps were …
> daily, weekly, and hourly … where some technical indicator levels were when the gap
> occurred … single stocks and pairs … all the same global source modes … for baskets
> include creating pairs and automatic pairs from a list of stocks … same universe options
> that other pages run on."

## Implementation notes

- Engine `lib/gapAnalysis.ts` (pure): `detectGaps`, `fillWithin` (censoring), `summarize`,
  `survivalCurve` (Kaplan–Meier), `makeBuckets` / `bucketTable`, `thresholdCurve`, `timeline`,
  `GAP_CONDITIONS` + `analyzeConditions`, `byName`, `fillOdds`, `benchGapDirs`.
  Tests: `npx tsx --tsconfig tsconfig.json scripts/test-gap-analysis.ts` (incl. row-for-row
  parity of `scanGapsItem` with the pre-engine loop on a synthetic 1,500-bar series).
- `lib/gapFillEngine.ts` now wraps the engine (full gaps). `withOdds` (page only, not the
  alert) attaches `fillOdds` from the name's history before each gap: Open gaps tab column
  "Hist fill ≤20d".
- Bars `lib/gapBars.ts`; worker `workers/gapAnalysis.worker.ts` via `createSweepPool`.
- Page `pages/GapAnalysis.tsx`, views `components/gapAnalysis/GapViews.tsx`, hints
  `lib/hints/gapAnalysis.ts` (prefix `gapan`). Routes: `/gap-analysis`; `/gap-fill` →
  Open gaps tab (embedded `GapFillScreener embedded`, testids unchanged). Research registry
  key stays `gapfill` (hub selections / suites) with label "Gap Analysis".
- Deviations: the S/R-level condition uses "opened beyond the 20-bar high/low" and "jumped
  across SMA50/200" instead of `lib/keyTechnicals` levels (too heavy per gap); no inline
  mini chart in the Gap log (→ Charts sends the gap zone + marker instead); the nightly alert
  stays daily (the Open gaps screen is daily-only, so a frequency field would be inert).
- Caps: 150k events per run (stops collecting past it); reload copy only up to 20k events.
- Verify: scratchpad `verify-gap.mjs <base> <out>` (27 checks; engine vs brute force on O).
  Data note: high gap counts are real (SLG opens ≥0.5% from the prior close on ~62% of days,
  identical in Yahoo) — use Min ×ATR to compare names.

## 1. What exists today

- **Gap Fill Screener** (`/gap-fill`, Research › Geometry): daily only, full (wick-to-wick)
  gaps on adjusted OHLC, lists **open** gaps and the % move to fill; "include filled" toggle;
  As-of date; group scope (P3), basket scope, presets, column filters, Charts gap-zone
  handoff, "Backtest in Universal", nightly alert (`server/alerts/adapters.ts` → `scanGapsItem`).
- It shows *which gaps are open now*. It doesn't answer *how often gaps fill, how fast,
  at what size, or under what conditions*. No hourly/weekly, no pairs, no statistics.

So this is a new analysis layer. The plan folds the screener into it so there's one gap page.

## 2. Definitions (the engine contract)

**Gap types** (picker, both computed by one engine):

| Type | Gap UP at bar t | Fill level | Filled when |
|---|---|---|---|
| **Open gap** (classic "gap fill") | open[t] > close[t−1] by ≥ min size | close[t−1] | a later (or the same) bar's low ≤ close[t−1] |
| **Full gap** (today's screener) | low[t] > high[t−1] | high[t−1] | a later bar's low ≤ high[t−1] |

Gap DOWN mirrors it. An open gap can fill **on the gap bar itself** (intrabar fill), which
gets its own stat ("same-bar fill %"). Full gaps can't fill on the gap bar by definition.

**Per gap the engine records:** date/time, direction, size in **%** and in **ATR(14) units**
(so sizes compare across volatile and quiet names), gap-bar open/close, fill level, far edge,
fill date, **bars to fill**, **max fill %** (deepest retracement into the gap, 0–100%,
so partial fills show: 25/50/75/100% thresholds), **max adverse move before fill** (how far
it ran away first), **forward returns** from the gap-bar close at 1/5/20/60 bars ("gap and
go" vs "fade"), and whether the gap bar closed in the gap direction.

**Censoring (important for honest stats):** "% filled within N bars" only counts gaps that
have ≥ N bars after them. A gap from last week can't count as "unfilled in 20 days". Gaps
with not enough history show as *open (censored)* and drop out of that horizon's denominator.
Time-to-fill uses a survival curve (Kaplan–Meier) so open gaps are counted correctly.

**Frequencies:**
- **Daily**: adjusted OHLC (`fetchTickerOHLCV`, same as today).
- **Weekly** (and monthly, almost free): built from daily with the existing closed-period rule
  (a week still forming is dropped; no lookahead).
- **Hourly**: `/api/intraday/:ticker` 60m bars (Yahoo ~730 days, longer where the server
  cache has grown it). Two modes (D3): **session opens** (first bar of the day vs the prior
  session's last bar: the overnight gap, timed hourly, e.g. "62% fill in the first hour") and
  **every bar** (bar-to-bar gaps within the session too).
- **Dividend gaps:** REITs gap down on ex-dates. Daily/weekly use adjusted prices so these
  disappear. Hourly bars are **raw**, so ex-dividend gaps would show up as fake gap-downs.
  Gaps on known ex-dates get flagged and are excluded by default ("Include ex-div gaps" toggle).
- **Earnings gaps:** tagged from FMP dates (the Event Lab source), as a filter and a condition.

**Pairs (A/B ratio):** the ratio has a true open and close (oA/oB, cA/cB) but **no true
high/low**. So for pairs: open-gap definition only; a fill is checked **on ratio closes**
(conservative). An optional "intrabar bound" uses hiA/loB and loA/hiB as the best possible
range (optimistic). Results say which rule they used (D4). Hourly pairs align both legs on
timestamps. Unordered combos: A/B and B/A have the same gaps with the direction flipped, so
each combination runs once.

## 3. Universe and source modes (same as every other page)

The scope bar copies MA Slope's, which already covers everything asked for:

| Scope | What runs |
|---|---|
| **Single ticker** | One name: the full deep-dive (all views in §4) |
| **Universe** | Workbook names after the global universe + classification filters |
| **Basket** | `BasketScopeSelect` (user baskets + virtual auto baskets) |
| **Global (group scope)** | `GroupScopeControl`: any FactSet/BICS group plus typed names, any name Yahoo has |
| **Pairs** | Free-typed `A/B` list |
| **Pair combos** | Leg set → every unordered pair (`usePairComboPicker`, 32 legs / 496 pairs cap) |
| **Basket → pairs** *(new)* | Pick a basket (or a group) → its members become the leg set → all pairs automatically. A "Make pairs from this list" button on the Basket and Global scopes fills the combo picker, so you can edit the leg set before running |

**Data-source modes:** Workbook / Bloomberg / FactSet modes come through `fetchTickerOHLCV` and
the data-mode scoping, so the page follows the active mode automatically. Off-workbook names
fall back to Yahoo in both loaders.

**Blank or pre-filled?** (your question): the page follows the house rule.
- **Workbook / Universe mode** opens on your current universe and filters, like every screener.
- **Global** starts **blank** (the "Start from Blank | All names" toggle shipped 2026-11-09).
  You build up from groups and typed names, so nothing kicks off a 9,400-name run by accident.
- Settings (scope, filters, frequency, thresholds, indicators) are saved per page and in
  workspaces and presets, so the page reopens how you left it. **Nothing auto-runs**: you
  press Run. Results go to the session store, never `usePersistedState`.

## 4. The page (`/gap-analysis`, Research › Geometry)

Top bar: scope · frequency (1H / D / W / M) · gap type · direction · min gap (% or ATR) ·
date range + As-of · ex-div / earnings toggles · Run / Cancel · presets · Alert me.

**Tabs:**

1. **Summary**: tiles for total gaps, % filled ever, % filled same bar / ≤1 / ≤5 / ≤20 / ≤60
   bars, median bars to fill, still open now, split by up/down. A **gaps-over-time chart**
   (gaps per month/year as bars, fill-rate line on top) shows when gaps happened and whether
   fill behavior changed over time.

2. **Thresholds**: the size analysis.
   - Bucket table: gap size buckets (e.g. 0–0.5, 0.5–1, 1–2, 2–3, 3–5, 5%+; or ATR units:
     <0.5, 0.5–1, 1–2, 2+; buckets editable) × direction → n, fill % at each horizon, median
     bars to fill, avg max-fill %, avg adverse move before fill, avg forward returns.
   - **"Gaps ≥ X" curve**: fill rate vs minimum gap size, to find where large gaps stop filling.
   - **Partial-fill ladder**: % of gaps reaching 25 / 50 / 75 / 100% of the gap, per bucket.

3. **Time to fill**: survival curves (cumulative % filled vs bars elapsed), up vs down, per
   size bucket. For hourly session-open gaps, also "filled by hour of session".

4. **Conditions** (technical indicators at the gap): every indicator is measured on the
   **bar before the gap** (no lookahead), except gap-bar-only facts, which are labeled as such.
   - RSI(14) zone · price vs 20/50/200 MA (above/below, % distance) · MA slope state (rising/
     falling, from `lib/maSlope`) · ATR% regime · Bollinger %B · prior 5/20-bar return ·
     distance from 52-week high/low · Trend Template pass · gap into/through a key S/R level
     (`lib/keyTechnicals`) · gap-bar relative volume *(gap bar)* · gap bar closed with/against
     the gap *(gap bar)* · earnings gap · day of week / hour of day · benchmark gapped the same
     way that bar (SPY or the chosen benchmark).
   - Shown as a conditioner table: condition bucket → n, fill % at the chosen horizon,
     **lift vs baseline**, median bars to fill, with small-n flags (same pattern as MA Slope's
     conditioners). Any bucket filters the other tabs with one click.

5. **Gap log**: every gap as a row: ticker/pair, date(time), dir, size % / ATR, fill level,
   filled?, fill date, bars to fill, max fill %, adverse move, forward returns, plus the
   indicator snapshot columns. Sortable, column filters, CSV export, windowed rows. Clicking a
   row opens a mini chart with the gap zone and fill marked. "Open in Charts" sends the gap
   zones (existing handoff; pairs open as a ratio pane).

6. **By name** (multi-name runs): one row per ticker/pair: gaps, fill % at the horizons,
   median bars to fill, open gaps now, nearest open gap % away. This ranks which names fill
   most reliably. Click a row to drill into that name.

7. **Open gaps** (what `/gap-fill` does today): current unfilled gaps, **plus a historical
   fill probability** for each one: "this 2.3% up gap: this name's fill rate for 2–3% up gaps
   is 78% (n=41), median 6 bars". `/gap-fill` becomes an alias route to this tab. The nightly
   alert keeps working and gains a frequency field.

## 5. Build phases

| Phase | Work |
|---|---|
| **P0 Engine** | `lib/gapAnalysis.ts` (pure): `detectGaps(bars, opts)`: both gap types, fill / partial fill / bars-to-fill / adverse move / forward returns, censoring, survival curve, bucket aggregation. `gapFillEngine.scanGapsItem` becomes a thin wrapper over it, with a parity test so the screener and alert give the same rows as today. Unit tests on hand-built bar sets (same-bar fill, censored gap, pair close-only fill). |
| **P1 Bars** | `lib/gapBars.ts`: one loader → OHLC for single or pair × 1H/D/W/M, As-of cut, ex-div/earnings tags, Yahoo fallback, data-mode aware. |
| **P2 Conditions** | Indicator snapshot at the gap bar (reuse `indicators.ts`, `rsi.ts`, `maEngine`, `maSlope`, `keyTechnicals`, `trendTemplate`) + conditioner/lift table. Runs in a **Web Worker** (house rule: heavy client compute off the main thread). |
| **P3 Single-name page** | Route, Research hub entry, Summary / Thresholds / Time to fill / Conditions / Gap log. Page root scroll contract, fit-to-window, hints catalog. |
| **P4 Multi-name + pairs** | Universe / Basket / Global group (blank start) / Pairs / Pair combos / **Basket → pairs**. By-name tab, worker pool + `forEachBounded` fetching, Cancel, skipped-names list, caps (hourly Global uses `LARGE_RUN_NAMES` confirm, pair cap 496), session-only results. |
| **P5 Fold in Gap Fill** | Open gaps tab with fill probabilities, `/gap-fill` alias, alert spec + frequency, presets, workspace serialize/hydrate, Universal backtest button carried over. |
| **P6 Verify** | `verify-gap-analysis.mjs` locally (5001 build) and on prod after deploy: every scope × 1H/D/W, pairs + combos + basket→pairs, Global blank start, Bloomberg/FactSet mode, spot-check fill stats by hand on one name (e.g. O daily), Gap Fill alias + alert parity, no main-thread stalls (`/api/stalls`). |

Each phase ships on its own and is verified on prod before the next one starts.

## 6. Decisions for the user

- **D1 One page or two?** *Recommend:* one **Gap Analysis** page with the screener as its
  "Open gaps" tab and `/gap-fill` kept as an alias. Alternative: leave Gap Fill alone and
  add a separate stats page.
- **D2 Default gap type?** *Recommend:* **Open gap** (open vs prior close), the standard
  "gap fill" stat. Full gap stays one click away and is the Open-gaps tab default, so the
  screener behaves as it does today.
- **D3 Hourly gaps?** *Recommend:* **session opens** by default (overnight gaps timed by the
  hour); "every bar" as an option.
- **D4 Pair fill rule?** *Recommend:* fill **on ratio closes** (conservative) by default, with
  the intrabar-bound option.
- **D5 Default size buckets** in % (0.5 / 1 / 2 / 3 / 5) with an ATR-units toggle. OK?
