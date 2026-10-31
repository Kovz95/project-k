# Fundamentals integration plan — where the parsed data is used, where it isn't, what to build

Status: PLAN ONLY (2026-10-30). Nothing here is built. Companion docs:
`docs/fundamentals-parser-plan.md` (the parser / store / projection, all phases shipped
2026-10-20) and `docs/fundamentals-workbook-spec.md` (the sheet format).

---

## 0. TL;DR

The premise "fundamentals only show up in Charts" is about half right.

* **Technically** the parsed series reach ~15 surfaces today (§2), because every
  parsed row is projected into the ticker files as an ordinary metric
  (`DLR · NOI margin (Q)`) and most pages pick metrics through the shared picker.
* **Analytically** Charts and Data Explorer are the only places where the data is
  *useful*, because every other surface treats a fundamental as "just another
  daily metric" and nothing in the app understands what the number *is*:
  * series are **per company** (`DLR · Core FFO per share ex promote (Q)` vs
    `ADC · AFFO per share (Q)`), so no page can compare, rank, screen or basket
    the *same concept* across names;
  * nothing joins reported numbers to **price or consensus** (no P / reported FFO,
    no reported yield, no actual-vs-estimate, no actual-vs-guidance);
  * a **print is not an event** anywhere except the guidance-only hooks that
    survived the 2026-10-20 ingest removal;
  * coverage is **3 of 76** workbook names (ADC, DLR, WY — 466 series, 272 rows).

The plan (§4–5) is ordered so each phase is independently useful:

| Phase | What it unlocks | Depends on |
|---|---|---|
| **A — Concept map + company tear sheet** | a "what is this row" layer, and one place that *shows* a company's fundamentals as a KPI dashboard | nothing |
| **B — Reported × market joins** | P / reported FFO, reported yield & payout, EV / reported EBITDA, TTM transform, consensus vs reported | A |
| **C — Prints as events** | Universal Screener "fundamental" signals, Event Lab "Fundamental print" condition, nightly alerts | A |
| **D — Surprise + guidance walk** | actual-vs-consensus and actual-vs-guidance on the Earnings tab, guidance-as-issued view | A, B |
| **E — Cross-section + coverage** | peer / basket / heatmap / ranking templates on reported KPIs; batch-load the REIT universe | A |
| **F — Ops** | restatement history, staleness in Series Health, sparse-series guardrails | — |

---

## 1. How the data flows today (verified against code 2026-10-30)

```
workbook.xlsx ─► scripts/parse_fundamentals.py ─► data/fundamentals/<T>.json   (period table, SHARED by modes)
                                                 data/metric-catalog.json       (v2: ticker/row/category/unit/source)
                                                 data/fundamentals-sources.json (upload log)
                      server/fundamentals/project.ts ─► data/modes/<mode>/tickers/<T>.json
                                                          "<T> · <row> (Q)" / "(FY)"  one point per print, stamped on the report date
                                                          "__fiscal_period_end (Q|FY)" companion (calendar period end)
shared/fundamentalTransforms.ts   "<base> (Q|FY) <QoQ|YoY|2Y> <%|Δpts|Δbps>"  resolved client AND server (encodedMetric)
client/src/lib/metricCatalog.ts   fundamentalInfo(name), units/decimals, Show-transforms switch
client/src/lib/fundamentalPeriods.ts  GET /api/fundamentals/periods → "2Q26" chips (PeriodChip)
client/src/lib/metricCategories.ts    categoryFamily/metricFamily → picker tabs All | Market | Fundamentals
```

Routes: `POST /api/data/fundamentals/{preview,apply,job,job/:id/file}`, `GET /api/data/fundamentals/job/:id`,
`DELETE /api/data/fundamentals`, `GET /api/metric-catalog`, `GET /api/fundamentals/{status,periods,:ticker}`.
Market-data uploads also parse fundamentals sheets found inside the same workbook.

What is on prod right now (`/api/fundamentals/status`, read-only):

| Ticker | Rows (series) | Quarters | Years | Range | Categories |
|---|---|---|---|---|---|
| ADC | 73 | 31 | 7 | 1Q19–3Q26 | Revenue, Profitability, Demand & Retention, Balance Sheet, Cash Flow & Per Share, Cross-Checks |
| DLR | 238 | 20 | 5 | 3Q21–2Q26 | Income Statement, Operating Metrics, Per Share, Cash Flow, Balance Sheet, Guidance |
| WY | 155 | 30 | 7 | 1Q19–2Q26 | Revenue, Profitability, Demand & Retention, Balance Sheet, Cash Flow & Per Share, Cross-Checks |

Units in the catalog: usd_m 202 · pct 97 · usd 76 · count 63 · mult 10 · shares_m 8 · duration 6 · area 2 · bps 2.

Note the three sheets already disagree on structure (DLR uses `Income Statement › Revenue`, ADC/WY use
`Revenue › Segments`), and on names for the same concept (`Core FFO per share ex promote` / `AFFO per share` /
`Diluted EPS before special items`). That is by design (per-company rows, spec rule 3) and is the root cause of
every cross-sectional gap below.

---

## 2. Inventory — every surface that touches the parsed fundamentals today

Method: `grep -rl "metricCatalog|fundamentalPeriods|PeriodChip|fundamentalTransforms|fundamentalInfo|fundamentalTickers"`
over `client/src`, plus the server files, then reading each hit. "Depth" says how much the page understands.

### 2.1 Surfaces that understand fundamentals (format, step render, period, transforms)

| Surface | File(s) | What works | What doesn't |
|---|---|---|---|
| **Charts** | `components/Sidebar.tsx`, `ChartPane.tsx`, `ChartArea.tsx`, `TransformPicker.tsx`, `MetricPicker.tsx` | family tabs, `TICKER › Category › Sub` groups, ƒ transform popover, pane *Transform…*, step rendering, carry-forward hover readout with fiscal period, header chip `28.86% · 2Q26`, Data tab print rows | still one company per series: plotting "FFO/share" for 5 REITs means 5 different picks; no overlay of consensus vs reported; no print markers on price |
| **Chart walls / Wall overview** | `pages/WallPage.tsx`, `WallOverview.tsx` | tiles = ChartPane, so step/hover/period for free; tile header names the period | wall *sort* by a fundamental is not period-aware; wall-scan alerts ignore fundamentals |
| **Data Explorer** | `pages/DataExplorer.tsx`, `components/FundamentalsTable.tsx`, `DataTable.tsx` | per-ticker period table exactly as the sheet had it (categories, units, source, CSV download); fundamentals as columns with period chips; transform variants as columns | the one true "see my data" view, but read-only grid — no QoQ/YoY columns, no sparkline, no consensus next to it |
| **Data Management** | `components/FundamentalsPanel.tsx` | upload (single preview→apply or multi-file background job), workbook list per company, FYE, show-transforms switch, wipe | no concept / row-mapping editor, no coverage view, no restatement history |
| **Quick Analyze** | `components/QuickAnalyzePanel.tsx` | period chip on fundamental values | n/a |

### 2.2 Surfaces where fundamentals are "any metric" (value + period chip, no semantics)

| Surface | File(s) | Reach | Limit |
|---|---|---|---|
| Ranking | `pages/Ranking.tsx` (+ `components/ranking/RankingValidate.tsx`) | Add metric → column; `rank-period-*` chip, as-of aware | one column = one company's row, so a "Reported FFO growth" column across the universe is impossible; Validate treats the sparse series as daily |
| Screener (stock) | `pages/Screener.tsx` | condition left metric; chip in "now" mode | backtest mode has no period awareness; threshold on a $m row across companies is meaningless without concept + unit alignment |
| Scatter | `pages/Scatter.tsx` | X/Y/Size/Color + hover "(2Q26)" | same per-company limit |
| Distributions | `components/valuation/DistributionViews.tsx` | own-history dist + peer hover chip | peers can't share a concept |
| Valuation / Re-rate / Residence | `pages/ValuationRerateResidence.tsx` | fundamentals admitted when ≥ 4 prints | windows are in *bars* not *prints*; no P/reported multiple to re-rate |
| Heatmap | `pages/Heatmap.tsx` | "Add column…" any metric, flip, period chip at scrubber date | cannot add "Reported occupancy" for all names at once |
| Relative strength ("Custom" family) | `RankingValidate.tsx` | extra defs with direction, ffill 378 | n/a |
| Signal Engine Analyzer / Evaluator | `components/SignalEngineAnalyzer.tsx`, `EvaluatorPanel.tsx` | fundamentals as workbook metric / features (400-bar carry) | features are raw levels, not growth/acceleration |
| Basket metric inspector | `components/BasketMetricInspector.tsx` | period chip | a basket can't average a concept across members |

### 2.3 Hooks that look fundamental but use the *market workbook's* guidance, not the parsed data

* Universal Screener family `fundamental` = ONE signal, `fund.guidance_gap` (`lib/universalSignalCatalog.ts:1362`),
  on the workbook's `FFO (guidance FY1)` / `Guidance vs consensus` rows via `lib/guidanceMetrics.ts`. Labelled "Guidance".
* Event Lab Study condition type `fundamental` = "Guidance print" only (`pages/eventlab/StudyFamily.tsx:234`).
* Earnings Reaction surprise = Street FY1 *revision* across the print, or FMP's GAAP EPS beat
  (`lib/earningsReaction.ts:26` says explicitly "no reported quarterly actuals" — that statement is now false
  for any name with a fundamentals sheet).
* Pair Rank's catalog judges exclude `family === "fundamental"` (`lib/pairRankCatalog.ts`).

### 2.4 Surfaces with zero contact

Pairs, Correlation (driver scan), PCA (its "Fundamentals" mode is a valuation/growth/yield *snapshot*),
Pair Rank, Pair Optimizer, all optimizers' metric pickers except Signal Engine, Premium/Discount lens & screener,
Attribution (bases are FY0/FY1/FY2/LTM consensus — the "ACT" period was removed with the old ingest),
Macro Sensitivity, Weekly Ranks, Research hub, Universe hub (no "has fundamentals" marker), Baskets, Liquidity
Capacity, Earnings Calendar, Alerts inbox (38 adapters in `server/alerts/adapters.ts`, none fundamentals-aware —
a saved screen that *contains* a fundamental metric does evaluate server-side because `encodedMetric` resolves
transforms, but no adapter *reasons* about prints).

---

## 3. The six structural gaps

| # | Gap | Why it matters | Fixed by |
|---|---|---|---|
| G1 | **No concept layer.** Rows are `TICKER · <sheet row>`; the app can't tell `AFFO per share` on ADC is the same thing as `Core FFO per share ex promote` on DLR, or that either is a per-share earnings proxy | blocks every cross-sectional, basket, pair and join use | Phase A |
| G2 | **No join to market data.** Reported FFO/share, DPS, NOI, EBITDA, net debt sit next to `close`, `Enterprise Value`, `FFO FY1`, `Dividend` in the same ticker file and nothing combines them | the valuable derived numbers (P/reported, yield on reported, payout, EV/EBITDA on actuals, implied growth to consensus) don't exist | Phase B |
| G3 | **A print is not an event.** Sparse step series are read by date; nothing fires "new print", "YoY turned negative", "margin inflected", "dividend raised" | no screens, no alerts, no event studies on fundamentals | Phase C |
| G4 | **Estimates and actuals never meet.** The Earnings tab's surprise is a revision proxy because the workbook had no actuals; Guidance-as-issued rows (DLR has 21) are plotted but never compared with the eventual FY actual | the most-asked questions on a print (beat? raise? vs initial guide?) stay unanswered | Phase D |
| G5 | **Coverage 3/76**, single-company build workflow | any cross-sectional feature is pointless until a peer set is loaded | Phase E |
| G6 | **Sparse-series math.** Engines with bar windows (z-scores, percentiles, MA, correlation) silently run on carry-forward staircases; Valuation hides metrics under 4 prints, nobody else does | wrong numbers presented confidently | Phase F |

---

## 4. Proposals (what to build), with code anchors

### P1 — Concept map ("what is this row?")  → Phase A

**Idea.** Give every catalog entry an optional `concept` id from a fixed vocabulary, and expose
**virtual cross-company metrics** `Reported · <Concept> (Q|FY)` that resolve per ticker to that ticker's
mapped row — exactly the pattern the `"(Default)"` pseudo-metrics already use (`reit-viz-default-metrics`:
`EPS (Default)` resolves per ticker in `fetchMetricSeries`; Universe-tab rules choose the row).

**Vocabulary (v1, ~30 ids; REIT-first but generic):**
`revenue, rental_revenue, noi, cash_noi, ss_noi_growth, ebitda, ebitda_margin, noi_margin, ga_pct_revenue,
ffo, ffo_ps, affo, affo_ps, eps, dps, payout, shares_diluted, net_debt, net_debt_ebitda, interest_coverage,
wtd_interest_rate, occupancy, walt, leasing_spread_cash, leasing_spread_gaap, retention, capex_recurring,
capex_development, acquisitions, dispositions, guidance_low, guidance_high, guidance_mid (× concept)`.

**Three ways a row gets a concept (in priority order):**
1. **Sheet column** — an optional `Concept` column placed *after* `Source` (col D), detected only when row 1
   col D literally says `Concept`; the parser then starts periods at the first period-label column. Spec,
   parser (`scripts/parse_fundamentals.py`), both skills (`.claude/skills/fundamentals-workbook`,
   `kpi-fundamentals-workbook`) and `check-fundamentals-parser.py` change together (the memory rule).
2. **Name heuristics** — a server regex table (`server/fundamentals/concepts.ts`, same shape as
   `metricCategories.ts` CATEGORY_RULES): `/^(core |nareit )?ffo per share/i → ffo_ps`, `/dividend per share/i → dps`,
   `/net debt.*ebitda/i → net_debt_ebitda`, `/occupancy/i → occupancy`, `guidance, (low|high|midpoint)` → `guidance_*`.
   Prefer "ex promote"/"before special items"/"normalized" variants when two rows match.
3. **Manual override** — `data/fundamentals-concepts.json` `{ "<T> · <row>": "<concept>" | null }`, edited in
   Data Management (FundamentalsPanel: per company, rows grouped by category, a concept dropdown; `null`
   = "not this one"). Rebuilt into the catalog on every apply (`store.ts buildCatalog`).

**Server:** catalog entry `concept?: string`; new `GET /api/fundamentals/concepts` (vocabulary + per-ticker
resolution); `encodedMetric` learns `Reported · <concept> (Q|FY)` → per-ticker base name so `/api/batch-metrics`,
`/api/batch-trailing` and the alert worker resolve it; transforms compose naturally
(`Reported · ffo_ps (Q) YoY %` → resolve, then the existing transform path).

**Client:** `lib/metricCatalog.ts` `conceptFor(name)`, `resolveConceptMetric(ticker, name)`; `dataService`
`fetchMetricSeries` resolution hook next to the Default pseudos; picker group `Reported (cross-company)` in the
Fundamentals family listing only concepts with ≥ 1 mapped ticker (`isMetricBackedInUniverse`-style gate);
`PeriodChip` already works because the resolved base is a real catalog series.

**Verify:** parser check fixture gains a Concept column; `verify-fundamentals.mjs` asserts `Reported · ffo_ps (Q)`
resolves to `DLR · Core FFO per share ex promote (Q)` and `ADC · AFFO per share (Q)`; Ranking column over
{ADC, DLR, WY} shows three values with three period chips.

### P6 — Company fundamentals tear sheet  → Phase A (ships with P1, no dependency on it)

**Idea.** One place that *shows* a company's fundamentals as an analyst would read them. Lives in Data Explorer
above `FundamentalsTable` (and as a Research-hub "Fundamentals" entry + QuickAnalyze tab):

* category tree → per row: latest value + period chip, QoQ, YoY, 2Y (the existing transforms), 8-quarter
  sparkline (step), min/max over history; percent rows in Δpts/Δbps automatically (`unit === "pct"`).
* a **consensus strip** when the concept maps to a workbook estimate (`ffo_ps` → `FFO FY1`/`FFO FY2`/`FFO FY0`,
  `eps` → `EPS FY1`, `revenue` → `Sales FY1`, `ebitda` → `EBITDA FY1`, `dps` → `Dividend per share (consensus FY1)`,
  NAV, BV): FY actual (from the `(FY)` series) vs FY0, FY1 implied growth.
* print timeline: report dates (from the period table `reported`) drawn as markers; click → Charts with the price
  pane + that row (reuse the research → Charts handoff, `lib/universalChartHandoff.ts`).

**Files:** new `components/FundamentalsTearSheet.tsx` (data: `GET /api/fundamentals/:ticker` + batch-trailing
for consensus); `pages/DataExplorer.tsx` mounts it; `pages/Research.tsx` link; `QuickAnalyzePanel` tab.
Test ids `fund-sheet-*`. Verify through `verify-fundamentals-ui.mjs` on the DLR fixture.

### P2 — Reported × market derived metrics  → Phase B

Add to `shared/derivedMetrics.ts` (RATIO_METRICS / derivedPairs pattern, so client *and* server agree):

| New metric (per ticker, resolved via concepts) | Formula | Needs |
|---|---|---|
| `P / Reported FFO (TTM)` | close ÷ TTM(ffo_ps) | TTM transform |
| `P / Reported AFFO (TTM)`, `P / Reported EPS (TTM)` | same | TTM |
| `Reported Dividend Yield` | TTM(dps) ÷ close (or latest Q × 4 when `dps` is quarterly and flagged "regular") | TTM |
| `Reported Payout (AFFO)` | TTM(dps) ÷ TTM(affo_ps) | TTM |
| `EV / Reported EBITDA (TTM)` | `Enterprise Value` ÷ TTM(ebitda) | TTM; EV exists in the workbook |
| `Implied growth to FY1` | `FFO FY1` ÷ latest FY actual(ffo_ps) − 1 | FY series |
| `Reported vs FY0 consensus` | FY actual ÷ `FFO FY0` − 1 (the Street's end-of-year number) | FY series |
| `Net debt / Reported EBITDA (annualised)` | net_debt ÷ (latest Q ebitda × 4) | — |

**TTM transform.** Extend the grammar with a fourth operator family: `"<base> (Q) TTM"` (sum of the four prints
whose period ends span exactly 12 months via the companion; missing quarter → null), and `"<base> (Q) TTM YoY %"`
composition. Lives in `shared/fundamentalTransforms.ts` (+ server `encodedMetric`, client lazy getters,
`transformVariants`). Flow metrics only (usd_m, usd per share, count-of-flow) — the catalog unit decides;
margins/occupancy/multiples get no TTM.

**Where it shows up for free once registered:** every metric picker (`Valuation` family placement through
`metricCategories` rules), Ranking/Screener/Scatter/Heatmap, Valuation Re-rate (now has a reported multiple to
re-rate), Distributions, Charts. `isMetricBackedInUniverse` hides them when no ticker maps the concept.

### P8 — Valuation on reported numbers  → Phase B

* **Attribution** (`lib/attribution.ts`): re-introduce a basis period `ACT` = TTM reported (`ffo_ps`/`affo_ps`/
  `eps` via concepts; multiple derived close ÷ TTM so the identity stays exact). `BasisPeriod` union gains `"ACT"`;
  `/attribution`, Ranking attribution columns and the Attribution Screener inherit it.
* **Re-rate / Residence**: offer `P / Reported FFO (TTM)` in the metric list; windows for sparse series measured in
  *prints*, see P11.
* **Premium/Discount**: peer-relative on `Reported · noi_margin (Q)`, `Reported · ss_noi_growth (Q)` etc. once
  concepts exist (today it's ratio/peer-relative over daily metrics only).

### P4 — Prints as events: Universal Screener + Event Lab + alerts  → Phase C

**Universal Screener** `fundamental` family (rename label from "Guidance" back to "Fundamentals") gains
concept-driven, print-indexed signals using the `printIndices` pattern of `fund.guidance_gap`:

| Signal id | Fires on the print bar when… | Params |
|---|---|---|
| `fund.yoy_sign_flip` | `Reported · <c> (Q) YoY %` changes sign | concept |
| `fund.yoy_accel` | YoY this print − YoY last print ≥ ±k pts (2nd derivative) | concept, k |
| `fund.margin_inflection` | `noi_margin` / `ebitda_margin` YoY Δbps crosses 0 after N same-sign prints | concept, N |
| `fund.kpi_extreme` | print is a new N-print high / low (occupancy, leasing spread, retention, backlog) | concept, N |
| `fund.dividend_change` | `dps` QoQ ≠ 0 (raise / cut), optionally ≥ k % | k |
| `fund.leverage_cross` | `net_debt_ebitda` crosses a threshold | x |
| `fund.vs_guidance_mid` | FY actual vs `guidance_mid` as first issued ≥ ±k % | concept, k |
| `fund.print_today` | any print stamped on this bar (for "what printed in the last N days") | N |

`requires.valuation` lists the resolved concept metric so `requiredValuationMetrics` loads it; mode `single`;
`costly: false`. Pair Rank's judge candidates can then admit these (they are close-free, print-indexed).

**Event Lab**: Study condition type `fundamental` becomes "Fundamental print" with a sub-kind (Guidance print |
Concept print) + comparator (`QoQ`/`YoY` sign or threshold). Event = report date; the existing horizon/CAR machinery
(`pages/eventlab/StudyFamily.tsx`) does the rest. The **Earnings** family gets a "fundamentals at this print" row
(P3).

**Alerts**: nothing new to register — `universal-screener`, `stock-screener`, `ranking`, `val-rerate` adapters
evaluate whatever the saved screen references; the work is (a) confirm the worker (`server/alerts/worker.ts`, no
`.tsx`) resolves `Reported · …` + TTM through `shared/` only, (b) adapter text says "DLR printed 2Q26: NOI margin
YoY −120 bps" (period from the companion), (c) a `fundamentals-print` adapter for `fund.print_today` so a
plain "something printed" inbox entry exists.

### P3 — True earnings surprise  → Phase D

`lib/earningsReaction.ts` gains `SurpriseBasis = "revision" | "fmp" | "reported"`:

* `reported` = parsed quarterly actual for the chosen concept vs the **next-quarter consensus the bar before the
  print**. The workbook carries NQ consensus for EPS, EBITDA, Sales and Operating Income (`EPS (consensus NQ)`…)
  but **not FFO/AFFO NQ** — so for REIT bases the `reported` basis falls back to **actual FY vs FY1 consensus the
  bar before the Q4 print** (year-end "beat") and, intra-year, to **actual Q vs same Q last year** (already a
  transform). State this limitation in the UI; ask whether an NQ FFO consensus row can be added to the market
  workbook (FactSet carries it) — that is the clean fix.
* Reaction-bar rule, horizons, verdict backtest and the alert adapter are unchanged; the surprise key gains
  `rep|<concept>`.

### P5 — Guidance walk  → Phase D

DLR's sheet carries 21 "Full-Year Guidance As Issued" rows + 3 "Actual vs initial" rows; the skills emit the same
pattern for any company. With `guidance_low/high/mid` concepts:

* **Charts preset / Event Lab "Guidance" family**: low–high band per issuance (step), midpoint line, the
  consensus FY1 path (`FFO FY1`) and the eventual FY actual as a marker — one view answers "did they raise, did
  the Street follow, did they beat the initial guide".
* Derived rows (`shared/derivedMetrics`): `Guidance mid vs initial %`, `Actual vs initial guide %`,
  `Guidance raises YTD (count)` — screenable and rankable.
* Screener column / Universal signal `fund.vs_guidance_mid` (P4).

### P7 — Cross-section templates  → Phase E (needs P1 + coverage)

* **Heatmap** template "Reported KPIs": `Reported · ss_noi_growth`, `occupancy`, `leasing_spread_cash`,
  `ffo_ps YoY %`, `net_debt_ebitda` — one click, every covered name, period chips per cell.
* **Ranking** template "Reported growth & quality" with weights; Validate runs on print dates only (P11).
* **Scatter** preset: `Reported · ffo_ps (Q) TTM YoY %` vs `P/FFO (FY1)` — growth vs multiple.
* **Baskets**: `weightedMemberAverage` over a concept metric (members without a mapping drop out with a count
  badge) → basket tiles / Compare legs of reported KPIs.
* **Pairs**: A/B ratio of a reported concept (`Reported · noi_margin` spread, `Reported · occupancy` gap) next to
  the price ratio — the ratio legs infra (`lib/basketMetricSeries`) already takes any metric.
* **Universe hub / picker chips**: "has fundamentals" marker per ticker; filter screens to covered names.

### P9 — Coverage: load the REIT universe  → Phase E

* The `kpi-fundamentals-workbook` skill builds one company per run (cheat sheet → manifest → Daloopa → workbook).
  Batch it: a scratch script that runs the skill's `assemble_spec.py` + `build_workbook.py` per ticker from one
  manifest per sub-industry (Data Center, Net Lease, Timber, …), then the multi-file background job uploads all at
  once (job already handles N files).
* Add a **coverage panel** to Data Management: covered / total per classification level, last print age, link to
  the tear sheet. `GET /api/fundamentals/status` already has `companies`; add classification joins client-side.
* Decide the canonical row set per sub-industry (the cheat-sheet skill's "KPI identities") so concept heuristics
  hit > 90 % without manual mapping.

### P10 — Ops: restatements, staleness, backup  → Phase F

* **Restatement history**: `store.ts` merge currently overwrites a period's value. Keep `data/fundamentals-history/
  <T>.jsonl` (`{row, period, old, new, uploadedAt, workbook}`) and show a "Revisions" toggle in `FundamentalsTable`
  (revised cells underlined, hover old → new). Also lets a `fund.restated` signal exist later.
* **Series Health** (Data Management): a fundamentals section — last print age vs FMP's next earnings date
  (`/api/earnings-history`), rows missing in the latest period, companies whose last period is > 1 quarter stale.
* **Backup**: `deploy-full.yml` tars `data` (minus yahoo-cache), so `data/fundamentals`, `metric-catalog.json`,
  `fundamentals-sources.json` are covered — confirm `sharedDataDir()` resolves under `data/` on prod and add a
  line to the backup log listing the fundamentals file count.
* **Export**: a workbook-shaped export (`GET /api/fundamentals/:ticker.xlsx`) so a sheet can be fixed and
  re-uploaded; today only the Data Explorer CSV exists.

### P11 — Sparse-series guardrails  → Phase F

* One predicate `isPrintSeries(metric)` (`metricCatalog.fundamentalInfo` + concept resolution) and one helper
  `printSample(series, companion, nPrints)` in `lib/valuationContext.ts` so own-history stats (Valuation, Re-rate,
  Distributions, Ranking Hist %, Attribution strip) sample **prints**, not bars, when the metric is a fundamental.
  Default window = 8 / 12 / 20 prints; the ≥ 4 prints gate becomes the shared rule.
* Engines that fundamentally need a dense daily series (MA optimizers, correlation on levels, PCA factors) hide
  print series in their pickers (`MetricPicker` `exclude` by `isPrintSeries`) — but accept the *TTM YoY* and
  *print-indexed* forms where a sparse input makes sense (Correlation driver scan on `Reported · … YoY %` at print
  dates only).

---

## 5. Phasing, effort, verification

| Phase | Items | Rough effort | Verify |
|---|---|---|---|
| **A** | P1 concept map (heuristics + manual override + virtual `Reported ·` metrics; sheet column optional), P6 tear sheet | 3–4 days | parser check 42→~48, `verify-fundamentals.mjs` (resolution), `verify-fundamentals-ui.mjs` (tear sheet, mapping editor), prod read-only probe on ADC/DLR/WY |
| **B** | TTM transform, P2 derived metrics, P8 Attribution `ACT` + Re-rate on reported | 3 days | golden tests in `scripts/test-*.ts` for TTM and each ratio (sample σ convention), picker rows hidden when unmapped, prod probe `P / Reported FFO (TTM)` on DLR vs hand calc |
| **C** | P4 Universal signals + Event Lab condition + alert text/adapter | 3 days | universal research suites (bump test counts per registry rule), Event Lab study on DLR prints, alert worker dry-run `workerDev.mjs` with a saved screen |
| **D** | P3 `reported` surprise basis, P5 guidance walk | 2–3 days | Earnings tab DLR 2Q26 vs sheet's own "vs initial guidance" rows (they exist as cross-checks), verdict backtest unchanged for `revision`/`fmp` |
| **E** | P7 templates, P9 batch coverage + coverage panel | 2 days code + data runs | heatmap/ranking templates render N companies with chips; coverage panel counts match `/api/fundamentals/status` |
| **F** | P10 restatements/health/export, P11 print-window stats | 2–3 days | re-upload fixture with one changed value → history row; Valuation numbers on daily metrics unchanged to the bit |

Rules that carry over from the parser work: `projectFundamentals` inside every market write path; keep spec +
both skills + parser + `check-fundamentals-parser.py` in sync for any sheet-format change (Concept column);
never persist big results in `usePersistedState`; research suites must not use `?kiosk=1`; prod probes read-only
(abort non-GET), diff the `__autosave__` workspace row afterwards; run `tsc` from `reit-viz/`.

---

## 6. Decisions needed (defaults in bold)

1. Concept source of truth: **heuristics + manual override in Data Management**, sheet `Concept` column optional
   (the skills would emit it). Alternative: require the column (breaks the three sheets already on prod).
2. TTM for quarterly per-share rows: **sum of 4 prints spanning 12 months** (null on a gap). Alternative: latest Q × 4
   (keeps more rows alive, noisier).
3. REIT surprise basis without NQ FFO consensus: **FY-actual vs FY1 at the Q4 print + YoY intra-year**, and ask
   FactSet/Bloomberg for an NQ FFO consensus row in the market workbook.
4. Coverage target for Phase E: **the 76-name workbook universe by sub-industry**, starting with the sub-industries
   of the three names already loaded (Data Center, Net Lease, Timber) so cross-section views have peers on day one.
5. Phase order: **A → B → C → D → E → F**; E can start in parallel with B (data runs, no code dependency beyond A).

---

## 7. Phase A status (2026-10-30, built — see the commit for the verify results)

Built with the §6 defaults (heuristics + manual override; sheet column optional; A → B → … order).

**Concept layer**
* `shared/fundamentalConcepts.ts` — the vocabulary (46 ids in 8 groups, each with the stored unit it accepts),
  the virtual name grammar `Reported · <label> (Q|FY)[ <transform>]`, `guessConcept(row, unit)` (ordered rules:
  guidance → growth → per-share → totals → margins → balance sheet → operating → capital; `prefer` +2 / `avoid` −1 /
  "clean earnings" qualifier +1 / shorter name tie-break; unit mismatch rejects) and `resolveConceptMap(rows, overrides)`
  (override > sheet column > heuristic, one row per concept per company). Probed against the three prod catalogs:
  ADC 15, DLR 35, WY 12 concepts mapped, every pick the headline row (e.g. DLR `ffo_ps` → "Core FFO per share ex
  promote", WY `eps` → "Diluted EPS before special items", `revenue` → "Net sales" over the 20 segment rows).
* Server: `server/fundamentals/concepts.ts` (overrides file `data/fundamentals-concepts.json`), `store.ts buildCatalog`
  now stamps `concept` / `conceptSource` on entries and ships `catalog.concepts` (per company concept → row); a catalog
  from before the map is rebuilt once at boot (no re-projection). Routes `GET /api/fundamentals/concepts`,
  `PUT /api/fundamentals/concepts { ticker, row, concept: id | null | "auto" }`. `routes.ts encodedMetric(raw, metric,
  ticker)` resolves `Reported · …` per company before anything else, so every batch endpoint, the per-ticker metric
  route, scatter, peer-relative and the alert worker (HTTP) get it; `fundamentalDisplayMult` scales pct concepts ×100.
* Parser: optional `Concept` column (D1 = "Concept", periods from E) → `metricMeta.concept`; fixture AAA sheet carries
  it (incl. a nonsense tag that must be ignored), BBB doesn't (heuristics path). Spec + both skills + builder +
  validator updated together (rule 7a).
* Client: `lib/metricCatalog.ts` (`resolveReportedMetric`, `reportedMetricNames`, `conceptRowFor`, synthetic
  `fundamentalInfo` entry so formatting / grouping / step rendering / stale windows treat a virtual metric like any
  fundamental); `lib/defaultEarningsMetric.ts` `isDefaultMetricName` / `resolveDefaultMetricFor` / `referencedMetricsFor`
  cover concept metrics, so EVERY existing "(Default)" choke point (getMetricSeries, trailing, all-tickers fan-out, pairs
  legs, scatter, correlation, slim records, raw aliasing) resolves them; `metricUniverse` lists them; picker group
  "Reported (cross-company)" in the Fundamentals family; `periodLabelFor(…, ticker)` so chips work on Ranking,
  Screener, Scatter, Heatmap, Distributions, Valuation, Data Explorer, walls and the basket inspector.
* Data Management › Fundamentals › box 3 "Cross-company concepts" (`components/FundamentalsConceptEditor.tsx`,
  testids `fund-concepts*`, `fund-concept-select-<id>`, `fund-concept-source-<id>`): per company, every concept with
  its row and source (sheet / auto / manual), dropdown of the company's rows, "no row" exclusion, back-to-automatic.

**Tear sheet** — `components/FundamentalsTearSheet.tsx` mounted in Data Explorer above the period table (testids
`fund-sheet*`): Quarterly | Annual, per row latest + period, QoQ / YoY / 2Y (Δpts for percent rows, computed from the
period table by calendar-month arithmetic like the transforms), 8-print step sparkline, low / high, concept chip,
one-click plot in Charts (the Heatmap / Re-Rate hand-off); consensus strip for ffo_ps / affo_ps / eps / revenue /
ebitda / dps when the concept is mapped (FY actual vs FY0 / FY1 / FY2 consensus, implied growth).

**Not done in A (deliberate):** a Research-hub entry and a QuickAnalyze tab for the tear sheet (the hub is a
screener/optimizer registry; QuickAnalyze is conditional stats — neither fits); a TTM operator (Phase B).

**Verify:** `python scripts/test-fixtures/check-fundamentals-parser.py` 45/45; `node verify-fundamentals.mjs`
(+22 concept checks: sheet-column vs heuristic sources, per-company resolution of `Reported · Revenue (Q)`, transform
parity, 404 on an unmapped concept, batch-trailing scaling, override / clear / exclude round-trip, bad input);
`node verify-fundamentals-ui.mjs` (+ A1b concept editor, C1b tear sheet).

## 8. Phase B status (2026-10-30, built — see the commit for the verify results)

Built with the §6 defaults (TTM = sum of the 4 prints whose period ends span exactly 12 months, null on a gap).

**TTM operator** — `shared/fundamentalTransforms.ts` grammar gained `"<base> (Q) TTM"` and
`"<base> (Q) TTM <QoQ|YoY|2Y> <%|Δpts|Δbps>"` (`ParsedTransform.ttm`, `comparator`/`output` nullable for the plain sum;
`computeTTM` through the period-end companion; `ttmVariants`). `derivedPairs` computes the sum first, then any comparator
on it. Pickers list the TTM variants only for FLOW rows (`metricCatalog.ttmEligible`: a mapped flow concept —
`FLOW_CONCEPTS` in `shared/fundamentalConcepts` — or an unmapped $m row that isn't a balance-sheet level by name /
category); the names resolve for any quarterly base. Charts ƒ popover (`TransformPicker`): Print | TTM basis, "Sum" or
a comparator (`transform-basis-*`, `transform-comp-none`). Display: the plain TTM keeps the base's unit; a TTM % is a
percent.

**Reported × market ratios** — `shared/derivedMetrics.ts REPORTED_RATIOS` (virtual, company-free names; legs are a
stored market series or a concept row, optionally TTM):

| Metric | Formula |
|---|---|
| `P / Reported FFO (TTM)`, `P / Reported AFFO (TTM)`, `P / Reported EPS (TTM)` | close ÷ TTM(per-share concept) — daily, the TTM carried forward |
| `EV / Reported EBITDA (TTM)` | `Enterprise Value` ÷ TTM(ebitda) |
| `Reported Dividend Yield` | TTM(dps) ÷ close (decimal) |
| `Reported Payout (AFFO)`, `Reported Payout (FFO)` | TTM(dps) ÷ TTM(affo_ps / ffo_ps), at prints (decimal) |
| `Net debt / Reported EBITDA (annualised)` | net_debt ÷ (latest-quarter ebitda × 4), at prints |
| `Implied FY1 growth vs reported FFO / AFFO / EPS` | `FFO FY1` ÷ latest reported FY per-share − 1 (decimal, daily) |

Resolution: the virtual name → per company the SCOPED form `"<name> @ <TICKER>"` (only when every concept leg is
mapped), which `derivedPairs` computes from the ticker's own rows through `opts.conceptRow`; `get` is recursive on
both sides (server `encodedMetric(raw, metric, ticker, depth)`, client lazyRaw `getAny` + the `metricSeriesFromRaw`
fallback), so a TTM leg or a concept row resolves inside a ratio. Client: `isReportedMetric` / `resolveReportedMetric` /
`reportedMetricNames` / `reportedMetricSources` cover the ratios, so every "(Default)" choke point handles them;
`isBackedIn` recurses three levels; `derivedSeriesSources(metric, conceptRow)`; `maxStaleLag` 378 for the ratio
names; `DERIVED_METRICS` lists them (hidden until a company backs the legs); categories by the name rules (P/ and EV/ →
Valuation, Yield → Yields, Payout → Dividends, growth → Growth, Net debt → REIT / NAV & Leverage).

**Attribution ACT basis** — `lib/attribution.ts` `BasisPeriod` gains `"ACT"`: estimate = `Reported · FFO per share (Q) TTM`
(AFFO / EPS likewise; EPRA and Default have none), no stored multiple (derived close ÷ estimate keeps the identity exact),
the sparse TTM prints are carried forward onto the price dates (`forwardFillOnto`, ≤ 378 bars) via dataService's
`getMetricSeries` (the slim ticker route serves stored keys only), and the fiscal-year roll adjustment is skipped
(a reported series has no roll). Every `BASIS_PERIODS` dropdown (Attribution lens, picker panel, Correlation, Ranking
attribution columns) shows ACT automatically. Re-rate / Residence and Valuation pick up `P / Reported FFO (TTM)` through
the shared picker.

**Fixture** — the fundamentals fixture gained three flow rows per sheet under Income Statement › Margins (`Core FFO per
share` $, `Dividends declared per share` $, `Adjusted EBITDA` $m; FY = sum of quarters): 17 rows / 68 series per
company pair; every hard-coded 14 / 56 in the suites moved with it.

**Verify:** parser check 45/45; `verify-fundamentals.mjs` (+13: TTM sums = FY totals, TTM YoY, virtual TTM on the June
FYE name, concept map picks the new rows, P / Reported FFO daily from the first TTM print and = close ÷ 6.44, payout at
prints, annualised leverage, 404s for a missing concept or market leg, batch-trailing ×100 and batch-metrics);
`verify-fundamentals-ui.mjs` (+5: ƒ popover TTM basis / names, column picker lists TTM only for flow rows).

**Bug found and fixed while verifying B (latent since A):** `resolveDefaultMetricFor` returned a virtual name
ITSELF when the company had no row for the concept, and `getMetricSeries` / `getMetricTrailing` recurse on the
resolved name → an infinite async loop that pinned the Charts page's main thread for any ticker without fundamentals
(this is what the Phase A prod probe saw as "the Charts page is busy for minutes"). Unresolvable virtual metrics now
resolve to the `"(unmapped) …"` sentinel (not a pseudo-metric, not stored, not derived, not a `__` companion) and both
loaders refuse to recurse on an unchanged or still-virtual name. Found with a CDP `Debugger.pause` on the hung page.

**Not done in B (deliberate):** `Reported vs FY0 consensus` (the FY0 roll day vs the Q4 print day is ambiguous — needs
the roll events); Re-rate windows in prints rather than bars (Phase F).

## 9. Phase C status (2026-10-30, built — see the commit for the verify results)

Built with the §6 defaults. One pure kernel, `client/src/lib/fundamentalSignals.ts` (worker-safe: no DOM, fetch or
React), feeds all three surfaces, so a signal written once works for any uploaded workbook that maps the concept.

**Kernel** — a fundamental series reaches a detector as the forward-filled step on the bar axis plus a companion of
print ORDINALS (`printsKey(metric)` = `"<metric> #prints"`, forward-filled 1, 2, 3 …). Two consecutive prints can
carry the same value (occupancy 95.0 → 95.0), so the ordinal — not a value change — says where the prints are;
`printsOf(values, ordinals)` falls back to value changes when the companion is missing (the guidance slot).
`conceptSignalMetric(concept, measure, cadence)` names what a signal reads: `Reported · <label> (Q)`, `… YoY %`
(`… YoY Δpts` for percent-unit concepts), `… QoQ %`, `… YoY Δbps`. Detectors: `detectYoySignFlip` (strict sign
change), `detectAcceleration` (±k pts), `detectInflection` (crosses 0 after N same-sign prints), `detectPrintExtreme`
(new N-print high / low), `detectChange` (QoQ ≥ k% / ≤ −k%), `detectLevelCross`, `detectVsInitialGuidance`
(FY actual vs the FIRST guidance print strictly between the previous FY print and this one — REITs issue next year's
guidance with the Q4 print, so the print ON the prior FY bar is ambiguous; the first in-year print is the unambiguous
"initial"), `detectPrints`. `fundSignalMetrics(id, params)` lists the virtual metrics a signal reads; `detectFundSignal`
dispatches by id.

**Universal Screener** — `fundamental` family relabelled "Fundamentals"; 8 signals beside `fund.guidance_gap`
(`fundSignal()` helper: `requires.valuation` = the union of the presets' virtual metrics, so `requiredValuationMetrics`
loads them per company and an unmapped concept simply yields no series; concept presets are keyed by the concept id):

| id | presets | fires on the print bar when… |
|---|---|---|
| `fund.yoy_sign_flip` | revenue, noi, ffo_ps, affo_ps, eps | `Reported · <c> (Q) YoY %` changes sign (long → positive) |
| `fund.yoy_accel` | revenue / noi / ffo_ps / affo_ps ±2 pts, eps ±5 pts | YoY − previous YoY ≥ ±k |
| `fund.margin_inflection` | noi_margin, ebitda_margin (N = 2) | YoY Δbps crosses 0 after N same-sign prints |
| `fund.kpi_extreme` | occupancy, leasing_spread_cash, retention, ss_noi_growth, backlog (N = 8) | new N-print high (long) / low (short) |
| `fund.dividend_change` | any, ≥ ±2% | `Reported · Dividend per share (Q) QoQ %` > 0 (raise) / < 0 (cut) |
| `fund.leverage_cross` | 5.5×, 6×, 7× | `Reported · Net debt / EBITDA (Q)` falls below (long) / rises above (short) |
| `fund.vs_guidance_mid` | FFO/share ±1%, ±3%; EPS ±1% | FY actual vs initial guidance midpoint ≥ ±k% (fires on the FY print bar) |
| `fund.print_today` | any | every print of the first headline concept the company maps (revenue → ffo_ps → affo_ps → eps → noi → ebitda) |

`universalSweep.buildSingleBundle` stores the ordinal companion next to every `Reported ·` series
(`isReportedMetric`), so `truncateBundle` / `resampleBundle` carry it along. The existing `FUND_FREQ_FLOOR` (0.3 / yr)
applies to the whole family. The alert adapter (`server/alerts/adapters.ts universalScreener`) loads the metric
catalog first (the worker had none — `Reported ·` names resolve through it) and, for a reported-print firing, prefixes
the detail with `fundamentalFiringText`: `printed 4Q24 · Revenue 484.0 · …` (period from `lib/fundamentalPeriods`,
value from the series the detector read).

**Event Lab** — condition type `fundamental` is now "Fundamental print" (`eventSources.ts`): `fundKind` "Concept"
(default: FFO per share · YoY change · ≥ 0) | "Guidance" (the old slot, unchanged); `fundConcept`, `fundMeasure`
(level / qoq / yoy), `fundOp` gte | lte | **any** (every print). The series is stored under
`fundSeriesKey(cond)` (the virtual metric name, or "Guidance") with its ordinal companion under `printsKey(key)`;
`computeStudyMask` fires on `printsOf(...)`, trigger value = the printed value. `StudyFamily.fetchFundPts` fetches each
condition's series once (`getMetricSeries(symbol, metric, { slim: true })` — the concept resolves per company, a symbol
without the row yields no events). Editor testids: `select-fund-kind`, `select-fund-concept`
(`fund-concept-opt-<id>`), `select-fund-measure` (`fund-measure-opt-<m>`), `select-fund-op` (`fund-op-opt-any`),
`input-fund-threshold` (hidden for "any"; label carries the unit). Saved studies load unchanged (`fundKind` defaults
to "Guidance" when absent).

**Alerts** — new adapter `fundamentals-print` (inbox label "Fundamental prints"), created from the Data Explorer tear
sheet's "Alert me" (`fund-print-alert`): spec `{ scope: "all" | "list", targets?, windowDays = 7 }`; `scope: "all"`
follows EVERY covered company live (new uploads included). A hit per company whose latest Q / FY print falls within
the window of today's data date — label `printed 4Q24 · FY24 · reported 2025-02-07` (Q4 and FY folded when they share
the date), direction 0, date = the print's axis date, detail = up to 5 headline reported numbers with YoY
(`Revenue 484.0 (11.01% YoY) · FFO per share 1.64 (5.13% YoY) · …`; values come from `getMetricSeries` already in display units, so the adapters format with `formatMetricDisplay`, not `formatMetricValue`). Key = company + period, so the "only new" mode
posts once per print.

**Verify** — `npx tsx scripts/test-fundamental-signals.ts` (48 checks: ordinals / prints, metric names, every detector,
the catalog wiring incl. `detect()` through a bundle, the Event Lab mask); `verify-fundamentals.mjs` 152 (unchanged
paths); `verify-fundamentals-ui.mjs` section C3 (139 total, 31 new): Universal page family label + popover + a sweep on the
fixture (print rows for AAA/BBB firing, dividend-raise rows, 5.5× leverage cross short, no sign flips), the universal
alert created from the page and the `fundamentals-print` alert created by API → run → inbox hits (`printed 4Q24 · FY24`,
headline detail, `printed 4Q24 · Revenue 484` ahead of the universal stats), Event Lab Study on AAA (FFO/share YoY ≥ 0
→ 4 events, level · any → 8, Occupancy ≤ 95.5 → 3).

**Not done in C (deliberate):** Pair Rank judge candidates do not admit the print signals yet (they are close-free
and print-indexed, so nothing blocks it — a follow-up when a use case appears); the Earnings family's "fundamentals
at this print" row is P3 (Phase D — see §10 for what D shipped).

## 10. Phase D status (2026-10-31, built — see the commit for the verify results)

Built with the §6 defaults (REIT surprise without an NQ FFO consensus = FY actual vs FY consensus on the Q4 print,
YoY intra-year).

**Guidance convention (data-verified, now in the spec):** a guidance row holds the outlook AS ISSUED with that
quarter's results, so the value in a Q4 column is the NEXT fiscal year's guidance. DLR's own "Core FFO per share vs
initial guidance (FY)" row (−2.21 / −1.69 / +0.60 / +4.83%) reproduces to the basis point when a year's initial guide
is its prior-Q4 print; ADC's "(current year)" rows follow the same convention. `shared/guidanceWalk.ts` encodes it:
`targetFiscalYearEnd(periodEnd, fyeMonth)` = the fiscal year containing period end + 3 months, `buildGuidanceWalk`
(per fiscal year: initial / latest print, raises / cuts, mid vs initial, actual vs initial / latest),
`midVsInitialPairs` / `actualVsInitialPairs` / `raisesYtdPairs`, `guidancePrintsFrom` (midpoint row, else the low/high
average). A year whose prior-Q4 print is not on file (the sheet starts mid-year) has no TRUE initial (`FyWalk.initialIsTrue`):
the table shows it flagged (†, "first in-data print") but the actual-vs-initial series skips it, exactly as DLR's own
row does (the prod probe reproduces that row on its four fiscal years to 1e-5). The Universal `fund.vs_guidance_mid` now reads the shared series (one definition app-wide) instead of its
own "first in-year print" rule.

**Vocabulary** — `guidance_affo_ps_low/high/mid`, `guidance_revenue_low/high`, `guidance_ebitda_low/high` (+ rules);
ADC's AFFO/share guidance rows map at once. Spec rule 7a lists the ids and the Q4 convention.
`CONCEPT_VOCABULARY_STAMP` (ids + a heuristics fingerprint) is written into the catalog; the server rebuilds the concept
map at boot when the stamp differs, so a vocabulary / rule change maps the existing uploads without a re-apply (the first
prod probe caught exactly this: ADC's AFFO guidance stayed unmapped until the deploy that added the stamp).

**Derived metrics (P5)** — `shared/derivedMetrics.ts REPORTED_GUIDANCE` (13 virtual names resolved per company to
"<name> @ <TICKER>" like the ratios): `Reported <F> guidance vs initial %`, `Reported <F> actual vs initial guidance %`
for F ∈ FFO/share, AFFO/share, EPS, Revenue, EBITDA, and `Reported <F> guidance raises YTD` for the three per-share
families. Decimals; the `/ vs initial( guidance)? %/` name rule scales them ×100 (also in the scoped form). Unified API
for every consumer: `REPORTED_DERIVED_NAMES`, `isReportedDerivedName`, `reportedDerivedMapped(name, has)` (ratio: every
leg; guidance: midpoint OR both bounds, + the FY actual's concept for actual-vs-initial), `parseScopedReportedName`
(`def` for a ratio, `guidance` for a walk name), `guidanceSourceNames`. Server `encodedMetric`, client
`resolveReportedMetric` / `reportedRatioTickers` / `reportedMetricNames` / `metricCategories` all switched to it, so the
names appear under Guidance in every picker, Ranking, Screener, Scatter, Heatmap and the alert worker.

**Event Lab "Guidance" family (P5 view)** — `pages/eventlab/GuidanceFamily.tsx` (`/guidance-walk` alias; tab
`eventlab-family-guidance`): company (any covered company with guidance rows) × guided metric (the families it maps);
recharts: low–high band + midpoint (step) at every issuance, the Street's FY1 at those prints, FY actuals as diamonds;
per-fiscal-year table: initial guide @ period, latest guide @ period, mid vs initial, raises / cuts, Street at issuance
(FY1 30 calendar days after the initial print — after the roll that follows a Q4 print), actual, actual vs initial /
latest / Street. Testids `guidance-company`, `guidance-family`, `guidance-source`, `guidance-table`,
`guidance-fy-<FY>` (+ `-midvsinitial`, `-actual`, `-vsinitial`), `guidance-chart`.

**True earnings surprise (P3)** — `lib/earningsReaction.ts SurpriseBasis` gains `"reported"`: the quarter's reported
value (the metric's concept, resolved per company; `auto` = FFO/share when mapped, else EPS) vs the Street the bar
before the print, in this order — the workbook's next-quarter consensus when it has one (EPS / Sales / EBITDA:
`SurpriseMetricDef.nq`), else on a print that also carries the FY actual the reported fiscal year vs the FY consensus
(FY1 before that year's `fy_roll`, FY0 after it), else the same quarter a year earlier (`ReportedSurpriseKind`
nq | fy | yoy on the event, shown in the cell tooltip and beside the current print). `loadReportedSurprise(ticker, def,
dates, knownRolls)` builds the lookup; `PrintInputs.reported`; `surpriseKey` = `rep|<metric>`; label "Reported <metric>
vs Street". Earnings family: basis option "Reported actual vs Street (uploaded fundamentals)", the metric list narrows
to the concept-backed metrics, the +Nd bars select hides; the alert adapter passes `surpriseCfg` through unchanged, so
"Beat / Miss" screens and alerts on the reported basis need no new code.

**Verify** — `npx tsx scripts/test-guidance-walk.ts` (fiscal-year mapping, the DLR walk vs the sheet's own row, prints
from bounds, derived pairs through `derivedPairs` incl. a June FYE, vocabulary, Universal wiring); the fixture gained
"Core FFO per share guidance, low / high" rows (72 catalog series — counts bumped in both suites and the parser check);
`verify-fundamentals.mjs` 160 (+9: concept mapping, the stale-vocabulary boot rebuild, actual vs initial on the FY prints, guidance vs initial, raises YTD, an
unmapped family 404s, batch-trailing ×100); `verify-fundamentals-ui.mjs` 154 (section C4, +15: Guidance family on AAA and BBB
incl. the June-FYE initial, the reported-surprise engine run in the real client through Vite's module graph —
4Q24 1.64 vs 1.56 → +5.13% yoy — and the Earnings basis select).

**Not done in D (deliberate):** the Earnings family's "fundamentals at this print" row (the headline reported numbers
beside the reaction) — the tear sheet and the fundamentals-print alert already show them; a `Guidance` Charts preset
(the Event Lab family covers the view); an NQ FFO/AFFO consensus row in the market workbook (ask FactSet / Bloomberg —
until then REIT per-share surprises fall to the FY and YoY stand-ins, which the UI labels).

## 12. Phase E status (2026-10-31, built — see the commit for the verify results)

Built with the §6 defaults (coverage target = the 76-name workbook universe by sub-industry, starting with the
sub-industries of the three names already loaded). Everything is spelled with the cross-company `Reported ·` names /
the unified derived API, so any future upload joins the templates without configuration.

**P7 cross-section templates (`client/src/lib/reportedTemplates.ts` — one list each):**
* **Heatmap "Reported KPIs"** — a built-in template (new `PagePresets` `builtins` prop, listed above the saved
  presets): same-store NOI growth, occupancy, cash leasing spread, FFO/share YoY, AFFO/share TTM YoY, net debt / EBITDA
  as columns, sorted by the first so covered names float up; every cell carries its period chip. Columns no loaded
  name backs are dropped on apply (a sheet without leasing spreads simply has no such column).
* **Ranking "Reported growth & quality"** — FFO/share and AFFO/share TTM YoY (weight 2), SS NOI growth (1.5),
  occupancy, cash leasing spread (1), net debt / reported EBITDA (1.5, lower is better), reported AFFO payout (0.5,
  lower is better). `RankingTemplate` gained `metricWeights`; the template dropdown applies them.
* **Scatter presets** — reported FFO / AFFO growth vs P/FFO / P/AFFO, SS NOI growth vs P/FFO, reported leverage vs
  P/FFO, occupancy vs implied cap rate (hidden until the axes are backed, like every preset). Items now carry
  `scatter-preset-view-<slug>` testids; the Templates button `scatter-templates-btn`.
* **Pairs** — four reported A/B templates (occupancy, NOI margin, SS NOI growth, P / Reported FFO (TTM)).
  `getPairsData` now CARRIES a print leg forward over its freshness window before the date join (two companies never
  print on the same day, so the raw join produced an empty ratio), and a leg the slim record does not store (a
  transform, a reported × market ratio) comes through `getMetricSeries`. The shared predicate is
  `isPrintSeriesMetric(metric)` = `maxStaleLag ≥ 378` (shared/derivedMetrics).
* **Baskets** — `basketWeightedMetricSeries` carries print legs onto the union of the members' print dates
  (`carryLegsForward`, ≤ 548 calendar days) before the weighted average, and records which members backed the
  metric (`basketMetricCoverage(basketId, metric)`); the Pairs page shows "A 3/5 members" next to a basket leg on a
  reported metric. Members without the row drop out of the average (the ≥ half-the-members rule still applies).
* **Universe hub / pickers** — a "Reported" column on the Universe page (last print per company, sortable, column
  filter "on file / none"), a "Reported only (n)" toggle in the universe filter bar that feeds EVERY tab
  (`UniverseContext.fundamentalsOnly` / `coveredTickers`, saved with the workspace), and a `Reported 2Q26` badge on
  every `UnifiedTickerPicker` row for covered names.

**P9 coverage:**
* **Coverage panel** (Data Management › Fundamentals box 4, `components/FundamentalsCoveragePanel.tsx`): covered /
  total per classification level (sub-industry by default), a bar, each covered name as a chip with its last print
  and age (⚠ when > 120 days; click → the Data Explorer tear sheet via `lib/dataExplorerHandoff` — sessionStorage +
  window event, and the dialog closes), the missing names with a copy button, and the names uploaded off-universe.
  Counts come from the same `/api/fundamentals/status` companies the status line shows; the classification join is
  client-side.
* **Batch pipeline** `scripts/fundamentals-batch/`: one canonical manifest per sub-industry (`data-center.json`,
  `timber.json`, `net-lease.json` — headline rows tagged with concept ids, sector KPIs, guidance rows), one Daloopa
  values file per company (the skill's shape), `build-batch.py` (narrows the manifest's periods to the company's
  report dates → assemble → build → validate → `--check`: parse + `concept-check.ts`, the concept map the app would
  build). The kpi skill's SKILL.md points at it ("Batch mode").
* **Data runs (2026-10-31):** EQIX (Data Center) and RYN (Land / Timber) pulled from Daloopa (~900 datapoints),
  built, parsed (26 / 21 rows) and concept-checked (EQIX 21 concepts incl. the three guidance families; RYN 8):
  `scripts/fundamentals-batch/out/{data-center/EQIX,timber/RYN}.xlsx` (rebuild with `build-batch.py`). Uploading
  them (Data Management › Upload fundamentals workbooks, merge mode) completes the Data Center and Timber
  sub-industries; the upload is a prod data write and is done by hand, not by the probe. Daloopa gaps recorded
  in the values files: no worldwide cabinets-billing total, no net debt / leverage and no EPS series for EQIX; no
  CAD per share, no net debt and no usable annual guidance for RYN (its "Guidance | Adjusted EBITDA" series is not
  the outlook). The 13 remaining NNN names (≈ 6,000 datapoints) are left for a run when the Daloopa allowance
  permits (13.7k of 60k remained at the time).

**Verify:** `npx tsx scripts/test-reported-templates.ts` (template names, print-series predicate, carry-forward),
`node verify-fundamentals.mjs --port=5392` (160), `node verify-fundamentals-ui.mjs --port=5395 --vite=5212` (section
C5: coverage panel + tear-sheet hand-off, Universe column / toggle, picker badge, Heatmap / Ranking / Scatter / Pairs
templates, pair ratio + basket average on carried prints in the real client), prod read-only probe.

**Left for later:** Validate on print dates only (P11, Phase F); a "has fundamentals" chip in the classification
chip row (the picker badge and the universe toggle cover the need).

## 13. Phase F status (2026-10-31, built — see the commit for the verify results)

**P10 ops**
* **Restatement history** — `applyParsedFundamentals` diffs the existing table against the merged one
  (`store.diffTables`: a cell counts only when BOTH old and new are non-null and differ; a filled-in blank or a new
  period is not a revision) and appends `{row, cadence, period, end, old, new, uploadedAt, workbook}` lines to
  `data/fundamentals-history/<T>.jsonl` (`appendRevisions` / `readRevisions`; wiped with the store). `ApplyResult.revised`
  reports the count. `GET /api/fundamentals/:ticker/revisions`. `FundamentalsTable` has a "Revisions" toggle
  (`dx-fundamentals-revisions`, persisted): revised cells are underlined amber, hover = old → new on date (workbook);
  cells carry `dx-fund-cell-<row>-<period>` / `data-revised`.
* **Series Health › Uploaded fundamentals** — `GET /api/fundamentals/health` (`server/fundamentals/health.ts`,
  memoized per store write + day): per company the last period / print / age, FMP's last and next earnings dates
  (same cached history the projection uses), **behind** (an earnings date later than the last print + 3 days: a
  quarter was reported that the sheet lacks), **stale** (last period end > 190 days ago), rows blank in the latest
  quarter after a value in the four before. The panel counts behind + stale into its issue total.
* **Backup** — `sharedDataDir()` is `data/`, which the deploy's backup tars (minus yahoo-cache); the log line now
  states how many company tables and revision logs the backup carries.
* **Export** — `GET /api/fundamentals/:ticker.xlsx` (registered before `/:ticker`) runs `scripts/export_fundamentals.py`
  on the stored table: the parser's own layout (category / sub-category by indent, report-date row, FYE cell, Concept
  column when any row is tagged, percent rows as fractions with a % format, units as the canonical label of the STORED
  unit so a "$bn" sheet comes back in $m), verified `parse(export(table)) == table` in the API suite. The Data Explorer
  table has the ".xlsx" link next to CSV.

**P11 sparse-series guardrails** (`lib/valuationContext`): `isPrintSeries(metric)` (= the shared `isPrintSeriesMetric`,
`maxStaleLag ≥ 378`), `printSample(values, nPrints?)` (a forward-filled step collapses to its value changes),
`MIN_PRINTS = 4`, `PRINT_WINDOWS = {short 8, mid 12, long 20}`, `ownHistorySample(metric, values, minBars, nPrints?)`
= the prints with the ≥ 4 gate for a print series, the bars with the caller's gate otherwise. Applied in Ranking
Hist % / Hist Z (was > 5 bars), Re-rate rows (`buildRerateRow`, was ≥ 6), the Attribution multiple strip on the ACT
basis (was ≥ 20 bars of the carried TTM), Distributions level view. Daily metrics are untouched to the bit. Engines
that need a dense series hide print series in their pickers: `MetricPicker dense` (Pair / Z-score optimizers, PCA) and
`dense="transforms"` (Correlation — keeps YoY / QoQ / 2Y forms, which make sense at print dates).

**Verify:** `npx tsx scripts/test-print-sample.ts` (printSample / ownHistorySample / diffTables / companyHealth),
`node verify-fundamentals.mjs --port=5392` (revision log after the v2 merge, export round trip through the real
parser, health, wipe), `node verify-fundamentals-ui.mjs --port=5395 --vite=5212` (section C6: revisions toggle,
.xlsx link, Series Health block, dense pickers, Hist % on prints), prod read-only probe.

**Projection vs the price extension (found uploading EQIX / RYN to prod, 2026-10-31):** every data write strips the
Yahoo price extension first (`onBeforeDataWrite`), so an upload's own `projectFundamentals` only ever sees the bare
workbook axis and a print dated after the workbook's last date is "skippedFuture" — then the extension comes back 45 s
later without re-projecting, so ADC's and EQIX's 3Q26 prints (Oct 20 / Oct 28, workbook axis ending Oct 19) were
missing from every series. `PriceExtensionOpts.afterExtend(dir, appliedAt)` now re-runs the projection under the
extension's own write label (no strip) after each extend, and on an "already intact" run whenever the projection
manifest is older than the extension's `appliedAt`. The periods endpoint re-memoizes per projection run.

**Left for later:** a `fund.restated` Universal signal on the revision log; print-count window selectors in the
Ranking / Re-rate UIs (the engines take `nPrints`, the pages still pass their day windows, which for a print series
already means "last N prints" since the trailing fetch returns stored points).

## 11. Non-goals

* No return to the removed `Fund: ` / `xl:` ingest; everything goes through the shared period tables.
* No estimate columns in fundamentals sheets (spec rule 11) — estimates stay the market workbook's job.
* No model/forecast building in the app (that is what the Daloopa / FE skills are for); the app analyses what was
  reported.
