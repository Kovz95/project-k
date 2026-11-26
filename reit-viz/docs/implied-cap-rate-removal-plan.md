# Implied Cap Rate: remove it altogether (plan)

Status: **built 2026-11-25 with the recommended choices** (remove the five views; delete the stored data automatically; leave the other filler rows). Pushed 2026-11-26.

## Goal

"Implied Cap Rate" stops existing in reit-viz:
- uploads drop the row;
- the stored series is deleted in both data modes;
- no page, picker, preset, column or help text offers it.

Company-reported cap rates from the fundamentals workbooks stay. Examples: "ADC · Acquisition cap rate (Q)" and "ADC · Disposition cap rate (Q)". They are a different source with real data, and the generic "yields and cap rates: high = cheap" rules keep serving them.

## What's there today (checked on prod, FactSet mode)

**Where it comes from.**
- The FactSet workbook (D_D_REITS.xlsm) has an "Implied cap rate" row for every name.
- `scripts/parse-workbook.py` keeps any row label it doesn't recognise, so the row is stored as the metric `Implied cap rate`.
- The separate cap-rate workbook and its parser were removed on 2026-10-20 (c55b31b2).
- The Bloomberg template marks the row "not a data field" (`scripts/build-bloomberg-template.py:166`). I can't read Bloomberg-mode data without switching modes, so whether Bloomberg files still hold it is unknown. Phase 2 reports that.

**The data is almost all filler.**
- All 76 FactSet names carry the row, and 99.7% of the points are 0.
- The real values are 13 snapshots, one per refresh date since 2026-06-30 (for example PLD 3.9%, SPG 6.7%).
- There's one meaningless value on the first row, 2009-12-31 (EQIX 121%, PEB −108%).

**It's actively distorting two pages.** The latest value is 0 for all 76 names, and that's what the Heatmap and Ranking read today:
- **Heatmap:** its Conviction score averages 7 valuation lenses, and one of them is this column of zeros.
- **Ranking:** three presets include it ("REIT FFO Overview", "REIT AFFO Overview", "Yields & Income"), as does the "Rel Value" metric list.

**How the app reacts once it has no data.**
- Pickers, Heatmap columns and Dashboard/Scatter presets hide any metric no name backs. Ranking keeps a preset and drops just that metric.
- So deleting the stored data alone already removes it from every screen. Phase 3 deletes the code that would otherwise sit there unused.

**Saved items.**
- No saved item on the server mentions it. I scanned 32 settings stores, the workspace autosave, custom charts, baskets, alerts, screener and ranking presets, chart-view templates and annotations.
- Presets kept only in a browser can't be scanned. One that names it would load without that metric, as above.

## Phase 1: stop it arriving

1. **One retired list.** Add `shared/retiredMetrics.ts` with `RETIRED_METRICS = ["Implied cap rate"]`, compared case-insensitively.
2. **Parsers.** `scripts/parse-workbook.py` skips retired rows before writing, for every layout it reads (FactSet sheets, `_bbg` sheets and the Bloomberg BQL sheets that `parse_bloomberg.py` adds to the same list), and log one line: "dropped retired row 'Implied cap rate' for N names". A test checks that the Python list matches the TS list.
3. **Upload merge.**
   - "Replace" and "merge" uploads rewrite each name's whole file, so step 2 is enough for them.
   - "Update" uploads (merge by date) keep every metric the old file had (`mergeTickerDataByDate`, `mergeTickerMeta`). After the merge, delete retired metrics from each record and from `tickers.json` `metrics[]`. The same drop runs in the merge-preview path, so a retired row never shows as a conflict.
4. **Bloomberg template.** Remove the row from `scripts/build-bloomberg-template.py`.
5. **Price update.** Remove `Implied cap rate` from `PRICE_DEPENDENT` in `server/priceExtension.ts`, since the metric no longer exists.

## Phase 2: delete what's stored (both modes)

Built as migration `2026-11-25-retire-implied-cap-rate` in the server's existing one-time migrations (`server/dataMigrations.ts`; the work is `server/retireMetrics.ts`).
- It runs about 20 s after boot, under the data-write lock, for the **active** mode only. That follows the data-mode rule that the other mode's folder isn't touched until you switch to it. The other mode is cleaned about 20 s after your next switch. On prod, FactSet is cleaned at deploy and Bloomberg after its next switch.
- It first copies every series it removes to `<mode>/audit/retired-metrics/<date>-<mode>.json`, then deletes them from `tickers/*.json` and `tickers.json`. Whole arrays go and nothing else in a file changes.
- The result is recorded per mode and shown by `GET /api/data/migrations`.
- The client also treats a retired metric as having no data (`isMetricBackedInUniverse` / `isMetricBackedFor`). So it's hidden everywhere even while a mode still stores it, for example Bloomberg before its next switch.

## Phase 3: remove it from the code

Lists and aliases, deleted outright:
- `shared/derivedMetrics.ts` (the `METRIC_ALIASES` entry)
- `lib/metricUniverse.ts`, `lib/metricHelpers.ts`, `lib/getDividendYieldMultiplier.ts`, `lib/forwardReturns.ts`
- `lib/zscoreEngine.ts`, `lib/pdScreenEngine.ts` (the option)
- `pages/ZScoreOptimizer.tsx`, `pages/PCA.tsx`, `pages/PairOptimizer.tsx`
- `components/SignalEngineAnalyzer.tsx`, `components/pairRank/PairRatiosTab.tsx`
- `lib/metricCategories.ts`: the `implied cap` entries in two category regexes, and the comment.

Heatmap:
- Drop the `imp_cap_rate` column and its `CONVICTION_KEYS` entry, so Conviction averages 6 lenses.
- Update the Conviction help text in `pages/Heatmap.tsx`.

Ranking:
- Remove it from "Rel Value", "REIT FFO Overview", "REIT AFFO Overview" and "Yields & Income". The presets keep their other metrics.

Dashboard (4 views) and Scatter (1 preset): remove "Implied Cap Rate vs Div Yield", "Price vs Implied Cap Rate", "NAV Proxy (Cap Rate + Yield)", "Private vs Public (Cap Rate vs Multiple)" and Scatter's "Implied Cap Rate vs Growth". **Decision 1** below.

Fundamentals: remove "Reported occupancy vs implied cap rate" from `lib/reportedTemplates.ts`.

Help text that names it:
- `lib/hints/zscoreOptimizer.ts` (sign note)
- `lib/pdScreenEngine.ts` (direction note)
- Generic wording ("a yield or cap rate") stays, because company-reported cap rates remain.

Tests:
- `scripts/test-logic-fixes-2026-11.ts` and `scripts/test-metric-expansion-core.ts` use "Implied Cap Rate" as the example of a cap rate. Switch them to a company-reported cap rate so the generic rule stays covered.
- New: no retired name appears in any picker list, preset or column, and the parser drops the row from a sample workbook.

Docs and notes: `docs/series-availability-plan.md` and the 2026-10-09 note that called these lists "intentional placeholders, do NOT delete" are updated to say the metric is retired. Older plans that mention it are left as history.

## Phase 4: verify

**Here:**
- Typecheck and the unit tests.
- Parse a sample workbook with the row and confirm it's gone.
- Run the migration on a copy of prod's FactSet data: 76 series removed, every other array byte-identical, and the price update plus strip still exact.
- In the browser: Heatmap has no Cap Rate column and Conviction uses 6 lenses; the Ranking presets show their remaining metrics; the four Dashboard views and the Scatter preset are gone; the PD screen, Z-Score optimizer and PCA no longer list it; searching "cap" in a metric picker shows only company-reported rows.

**On prod after the deploy (read-only, writes blocked, saved settings compared before and after):**
- The migration's log line for each mode.
- `/api/tickers` lists the row for no name.
- `batch-metrics` returns nothing for it.
- Heatmap Conviction for a few names, before and after. It changes by design, because the zero column leaves.
- The browser checks above.

## Phase 5: your workbook (optional)

You can delete the "Implied cap rate" rows from D_D_REITS.xlsm so uploads are a little smaller. Nothing requires it: the parser drops the row either way.

## Decisions

1. **Dashboard / Scatter views built on it.**
   - Remove all five (recommended).
   - Or turn "Private vs Public" and "NAV Proxy" into P / NAV views, which works for names that carry P / NAV.
2. **How the stored data is deleted.**
   - One-time migration at deploy (recommended).
   - Or a manual SSH workflow you run.
3. **The other filler rows.** "3M / 6M Avg Daily Dollar Volume" and "Net Debt / EBITDA" are also zero almost everywhere. Retire them too through the same list, or leave them.
   - Recommended: leave them for now.
   - Dollar volume already comes from the nightly Yahoo ADV on the pages that matter. Net Debt / EBITDA has no other source yet.

## Risk and reversal

- **Numbers that change:** Heatmap Conviction and the scores of the three Ranking presets. Each loses a column that is zero for every name, so they become more meaningful, not less.
- **Reversal:** the removed series are saved per mode (Phase 2), the deploy backs up the database and data, and the code change is one revert.
- **Effort:** one session, one push.

## Built and checked here (2026-11-25)

- **Parser:** the FactSet parser drops the row in any capitalisation. Shown failing without the fix and passing with it on a sample workbook.
- **Upload merge:** an "update" (date-merge) upload drops it from both sides.
- **Server start on a copy of prod's FactSet data:**
  - The migration removed 76 series from 76 names and 76 metric lists.
  - It saved a copy of all 76.
  - Every other array was byte-identical.
  - A read during the migration waited for it, as it should.
- **Browser, on the cleaned copy and on prod's data (still storing the row for 76 names):** Heatmap, Ranking, Scatter, Dashboard, PCA, Premium/Discount, Pair Optimizer and Pair Ratios never mention it. The Heatmap has no Cap Rate column, and its "Cheapness score (z)" is still there. A metric-picker search for "implied" or "cap rate" offers only other metrics, including the company-reported ADC cap rates.
- **Tests:** `scripts/test-retired-metrics.ts` (14 checks), plus the metric, hint, price and Disloc suites, all pass.

