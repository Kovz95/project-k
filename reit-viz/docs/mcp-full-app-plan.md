# The whole app through the connector: the plan

Written 2026-12-25. The goal, in the owner's words: every button and feature of the app can be run through the
connector. Two examples set the bar:

- "Find the best EMA for this stock, or this group of stocks." A page's computation, run for Claude.
- "Make a chart with Heikin-Ashi and the 50- and 200-day averages for stock X", saved so that it is there to open
  in the app. Something set up in the app, for the person.

`mcp-tools-sweep-plan.md` was the first pass (reads and saves that had a route to wrap, 2026-12-24 and 25). This
plan takes over from it: what is left is mostly what had no route, because the page computes in the browser or
keeps its state there.

## 1. Where it stands

82 tools. What the app can already do through them:

- **Read** nearly every page whose data comes from the server: valuations, prices, pairs, ranks, signals, events,
  fundamentals, macro, the Book and the lists, the alert section, the data's health (`mcp-tools-sweep-plan.md` §2).
- **Save** what has a route: alerts, nightly scans, lists, Daily Ranks lists, tags, classifications, chart notes,
  Book snapshots, Scanner templates, ranking templates, the Setups log (§3 there).
- **Run** a page's own computation where it lives in the browser: three Research pages so far, their Optimize mode
  (`ma_cross`, `rsi_regime`, `oscillators`), and one Nightly Screen now (`run_screen`).

The first example works today: `ma_cross` with `ma_types: EMA`. The second does not: nothing sets up a chart.

## 2. What "done" means

A page is done when each thing a person can do on it is one of:

1. a tool (or an option of a tool) that does it with the page's own code and settings;
2. marked **off**, with the reason (§7);
3. marked **view only**: a way of looking (a sort, a column filter, a zoom) that an answer in words replaces.

Step 0 (§3) turns that into a table kept in this file, and a test that fails when a page or a route appears that
the table doesn't list. Until that table exists, "the full app" has no measure.

## 3. Step 0: the inventory

The 2026-12-24 sweep set pages against routes. This goal needs it per control.

- For each of viz's routed pages (about 85) and the alert section's (21): its modes and tabs, what each runs or
  saves, and the tool that covers it, or "to build" with its phase, or "off", or "view only".
- Built from the code (the route list in `App.tsx`, `researchRegistry.ts`, `shell/pages.ts`, each page's handlers),
  not from a browser.
- Kept as §8 of this file. A test (`mcp-coverage`) reads the pages and routes from the code and fails on one the
  table doesn't have, as `indicator-catalog` does for indicators.

One pull request, documentation and a test. It also fixes the order of everything below by what is used most.

## 4. Three kinds of work

### A. Set things up in the app (new)

What a person would otherwise click together, left saved for them to open.

**A1. A chart, saved to open.** The first thing to build.

- Where it is saved: a **workspace**. A workspace holds Charts' whole layout: the name, the panes, the frequency,
  every indicator (`indicatorsMap`), the layout grid (`serializeCharts` in `pages/Dashboard.tsx`). It is opened by
  name from the Workspace manager. Charts' other saved thing, a view template (`/api/chart-view-templates`), holds
  a label and a list of metric panes only, with no indicators, so it can't carry Heikin-Ashi or an average.
- The tool, `save_chart` (a write): a name, a ticker (or a pair), a frequency, and what to draw, in the words the
  app's own research hand-off already uses (`lib/chartIndicatorHandoff.ts`, `HandoffIndicator`): a moving average
  of any type and length, the built-ins (RSI, MACD, ATR, ROC, Stochastic, OBV, Bollinger), any registry indicator
  by id and settings (which includes every alert-engine expression), the switches (Heikin-Ashi with its smoothing,
  VWAP, Fibonacci, Trendlines v2), and metric panes (P/FFO, yield…) for a workbook name.
- It makes a **new** workspace, in a folder of its own ("From Claude"). It never changes the workspace that is
  open, the autosaved session, or another saved workspace; replacing one of its own takes the name and a yes.
- The state it writes is built by the client's own code, moved to pure modules where it sits in a component (how a
  hand-off becomes a pane's indicators; what an empty Charts layout is), so the app reads it as its own.
- `list_charts` reads back what is saved (name, ticker, what is drawn) and `delete_chart` removes one of its own.
- Also here, small: `save_chart_view`, a view template (label and metric panes) through its existing route.
- To read first: what a workspace's state holds for the pages other than Charts, and what the app does with a
  workspace that has only Charts' part.

**A2. Saves that were left on their pages** (`mcp-tools-sweep-plan.md` §5): a Stock Screener preset, a Scanner
preset (its list and filters), a multi-timeframe setup. Each needs the page's builder as a pure module first, the
same move as A1.

**A3. A nightly screen from any Research page.** `save_nightly_scan` saves the Scanner's kind only. Each Research
page's "Alert me" builds a spec inside its component; as phase B moves those builders out, the same tool saves
that page's kind.

### B. Run what the pages compute (in progress)

The Research hub has 27 pages and three verbs: 16 have Optimize, 20 Evaluate, 22 Screen. Done: Optimize on MA
Cross, RSI Regime and Oscillators.

**B1. Optimize, the other 13 pages.** Each has its sweep in a module already (a worker runs it), so each is the MA
Cross kind of job, not the Oscillators kind: a defaults module the page reads, the run in
`server/alerts/research.ts`, a tool, tests on the real engine.

| Page | Its sweep lives in |
|---|---|
| ROC | `rocEngine`, `rocSweep` |
| Slow Stochastic | `slowStochEngine`, `slowStochSweep` |
| HARSI | `harsiEngine`, the HARSI worker |
| TVA | `tvaEngine`, `tvaSweep` |
| Dual MA | `dualMaEngine`, `dualMaSweep` |
| MA Slope | `maSlopeSweep` |
| Z-Score | `zscoreEngine`, `zscoreSweep` |
| Momentum | `momentumEngine`, `momentumSweep` |
| Combo | `comboEngine`, `comboSweep` |
| Range | `rangeEngine`, the range worker |
| Pair Optimizer | `pairSweep` |
| Fractal Trendline backtest, PCA | `autoTrendlineEngine`; the PCA worker (partial Optimize on both) |

What each page's run still keeps in its component (the per-name load, the payload) is read before it is built;
where it is inline it moves as the Oscillators sweep did: line for line, and run against the old block before the
old block is deleted.

**B2. One set of tools, not one a page.** At 82 tools, a tool a page and verb would pass 130, and a model picks
worse from a longer list. From the next page on:

- `research_pages`: the pages, their verbs, and each one's settings with the page's defaults (read from the
  defaults modules).
- `research_optimize`, `research_evaluate`, `research_screen`: a page, the names, and that page's settings.
- `ma_cross`, `rsi_regime` and `oscillators` stay until `research_optimize` covers their pages, then go in the same
  pull request. Nothing a person says changes.

**B3. Evaluate** (20 pages): one configuration's full record, signal by signal. Most pages run it inside the
component (`buildBacktestResult`), so each moves first. For a condition the alert engine can write,
`condition_history` already answers this today; the plan is the page-only ones (HARSI, TVA, the combos).

**B4. Screen** (22 pages): which names meet one configuration now. The nightly adapters already run every page's
screen (`server/alerts/adapters.ts`, 43 kinds); what is missing is the page's spec builder as a pure module
(the same one A3 needs), then `run_screen` takes the kind.

**B5. Widen each run**: pairs and ratios, a combined basket, a metric as the input series, the projected
frequencies (W/D, M/D) and hourly bars, MA Cross's other signals (slope, combo, triple, indicator). Settings of
runs that exist, added page by page after B1.

**B6. The pages outside Research that compute in the browser**: Weekly Ranks, Pair Rank, Rank Matrix,
Correlation, PCA, Similar Setups, Analogs, Sigma move, Price Action, the walls. Each needs its own run in a worker
on the server, as Daily and Direction Ranks have. Step 0 says which of these already answer from a route.

### C. Read what is still unread

Whatever step 0 finds with a route and no tool. The first sweep left few; expect a short list.

## 5. Rules that stay

They are the connector's (`mcp-connector.md`) and they are why the numbers can be trusted:

- A tool runs the page's own code with the page's own settings. Nothing is computed a second way.
- Code moved out of a page is moved as it stands, and the old block is run against the new module before it goes.
- A tool that changes something sits behind the write permission and says what it will change. It never deletes
  unless asked, and never overwrites what a person saved.
- Every run is tested on the real engine. A page's fault found on the way is reported and fixed apart, with a yes.
- One pull request a step. A merge to `main` deploys, so each waits for a yes.

## 6. Order

1. **Step 0**, the inventory and its test.
2. **A1**, `save_chart` and its two companions.
3. **B2 with the next page**: the generic research tools, starting with ROC.
4. **B1**, the other optimizers, in the order step 0 gives (by use).
5. **B4 and A3** together, page by page: Screen, and saving it as a nightly screen.
6. **B3**, Evaluate on the pages `condition_history` can't answer.
7. **B5**, widening.
8. **A2**, the three presets.
9. **B6**, the pages outside Research.
10. **C**, and whatever step 0's table still shows open.

Roughly 40 to 50 pull requests. Steps 1 to 3 are five or six of them and change what can be asked the most.

## 7. Stays off

Unchanged from `mcp-tools-sweep-plan.md` §5, and not part of "the full app" unless the owner says otherwise:
Discord channels, webhooks and test sends, and a list's Discord switch; the scheduler's start, stop and run;
uploads and wipes; deleting or renaming a ticker; the data-mode switch; the price-source and workbook-price
decisions; clearing audit data; push devices; the connector's own grants. Each is a secret, a way to break the
data, or a way to message people.

## 8. The table

To come with step 0.
