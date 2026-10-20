# Fundamentals workbook parser + derived fundamental series

Status: written 2026-10-20. **Phases 1–3 BUILT 2026-10-20** — parser +
fixture + check (Phase 1), server store / projection / routes / transforms
grammar (Phase 2, `verify-fundamentals.mjs` 82/82, `verify-data-modes.mjs`
55/55), client catalog / units / categories / Data Manager card / Data
Explorer table / Charts step rendering (Phase 3), Charts transform popover +
pane menu + readout period (Phase 4), "Show transforms" in every picker
(Phase 5; `verify-fundamentals-ui.mjs` 52/52) — see the status sections at
the end. Phase 6 (deploy + prod) in progress.

## Goal

A new, vendor-neutral **fundamentals parser** that reads a reported-actuals
workbook (one block of metrics per company, periods across the columns) and
makes every row a first-class series in the app:

- The parser **discovers the metrics and the time periods itself**: it finds
  the period header row, classifies each column as a quarter or a fiscal year,
  and reads metric name / units / source from columns A / B / C.
- It **recognises categories and sub-categories** in the sheet, so a metric
  shows up under its own category in every picker (not under the name-rule
  categories of `lib/metricCategories.ts`).
- It stores every metric in the **right unit convention** for the app, carried
  in an explicit per-metric catalog (no more guessing units from the name).
- The app gets a built-in way to **derive new series from any fundamental
  series**: QoQ, YoY and 2-year cumulative change, each shown as % change,
  Δ pts or Δ bps (3 × 3 = 9 variants). "Apply YoY % to Revenue" yields a
  series `Revenue (Q) YoY %` that works everywhere a metric name works
  (Charts, screeners, scatter, heatmap, formulas, presets).
- **One parser, one store for both data modes.** A fundamentals workbook is
  vendor-neutral, so the upload mode does not matter: the tables are stored
  once (shared) and projected onto each mode's own date axis and earnings
  dates, for every name that mode has market data for. (Changed 2026-10-20
  from the per-mode store the first build had; see Data model.)

## Input format (what the user told us + assumptions)

```
         A                    B        C          D      E      F   …   K      L      M     N
row h    (blank / "Metric")   Units    Source     1Q23   2Q23   3Q23 …  4Q24   FY23   FY24
         INCOME STATEMENT                                                            ← category
           Revenue            $m       Company    412.1  418.7  …                    ← sub-category rows
             Rental revenue   $m       Company    …
             Other income     $m       Company    …
           Margins                                                                   ← sub-category
             NOI margin       %        Company    68.2   68.9   …
         BALANCE SHEET                                                               ← category
           Net debt           $m       FactSet    …
```

Facts given by the user:

- Column A = metric names (and the category / sub-category header rows),
  column B = units, column C = source, data starts at **column D**.
- Period layout is **`QQQQ QQQQ YY`**: all quarterly columns first, then the
  annual columns at the end. Never `QQQQY QQQQY` (annual after each year).
- The same workbook format is used for Bloomberg-mode and FactSet-mode data.

Decisions confirmed by the user on 2026-10-20:

- **One sheet per company**, sheet name = ticker (`WELL`, `WELL-US`,
  `WELL US Equity` all tolerated). Fallback: a `Ticker` label/value pair in the
  first 8 rows. Sheets with no period header are skipped and listed.
- **A header row is simply a row with text in column A and no data in it**
  (`Income Statement` in A, nothing in D onward). Everything below it belongs
  to that header until the next header row. Indentation (Excel cell indent,
  or leading spaces) tells a sub-category (indented) from a category
  (not indented); with no indentation anywhere, every header is a category.
  No bold / caps / font heuristics.
- **Actuals only** — no estimate columns. A label with a trailing `E`
  (`2025E`, `3Q25E`) is therefore unexpected: the parser skips it and the
  preview shows a warning, so a wrong template is caught before apply.
- **Values are stamped on the report date**, and the calendar period end is
  carried alongside (companion series + tooltip) so each print is lined up
  with the period it reports on. See "Off-calendar fiscal years" below.
- **Fiscal years may end off-calendar.** The parser resolves each company's
  fiscal-year-end month and converts fiscal labels to calendar period ends.
- **The derived transforms apply to every parsed series**, quarterly and
  annual alike (QoQ only on quarterly), and are offered in every picker.

Still parser-side rules (no decision needed):

- Period labels look like `1Q23`, `Q1 23`, `Q1 2023`, `2023Q1`, `FY23`,
  `FY2023`, `2023`, `2023A`, or literal dates.
- Percent rows may come as `68.2` or `0.682`; the parser decides per row.

### Off-calendar fiscal years

A label like `1Q24` on a June fiscal-year company means the quarter ending
2023-09-30, not 2024-03-31. The companion series, the YoY comparator and the
tooltip all need the **calendar period end**, so each sheet resolves a
`fiscalYearEndMonth` and converts every fiscal label with it:

1. An explicit `Fiscal year end` / `FYE` / `FY end` cell in the top rows
   (month name, `MM/DD`, `6/30`, `June`) wins.
2. Else infer it from the **report-date row**: the annual column's report date
   lands 45–90 days after the fiscal year end, and the quarterly report dates
   fall 30–60 days after each quarter end. The month that satisfies both for
   the whole history is the FYE (a single mismatch is reported as a warning).
3. Else, when the mode's `events.json` has earnings dates for the ticker, use
   them the same way (earnings dates cluster ~45 days after quarter ends; the
   phase of that cluster gives the FYE month).
4. Else December.

The preview shows the resolved FYE per ticker (`Dec`, `Jun`, …, with the
source: `cell` / `report dates` / `earnings` / `default`), and the user can
override it per ticker before apply; overrides are stored in the period table
(`fiscalYearEndMonth`, `fyeSource: "override"`) and reused by the next upload
of that ticker. Period labels stay fiscal (`1Q24` is still shown as `1Q24`),
`end` is the calendar date (`2023-09-30`). An FY column's `end` is the last
day of the FYE month of that fiscal year (`FY24` → `2024-06-30`).

Transforms are unaffected: YoY compares period ends exactly 12 months apart,
QoQ 3 months, 2Y 24 months — the fiscal label never enters the math.

The column order is **not** assumed: each column is classified on its own and
sorted by period end, so an interleaved annual column still parses correctly.
The preview just warns that the layout is not `QQQQ QQQQ YY`.

## What exists today (reuse, don't rebuild)

| Piece | Where | Reuse |
|---|---|---|
| Per-mode data folders, active mode, `PER_MODE_ENTRIES` | `server/dataMode.ts` | add `fundamentals/`, `metric-catalog.json`, `fundamentals-sources.json` |
| Ticker files = RLE arrays on the mode's `dates.json` axis; `tickers.json` `metrics[]` is what every picker lists | `scripts/parse-workbook.py`, `server/routes.ts` | project fundamentals into the SAME files so all ~20 pickers, batch endpoints, screeners and Charts see them for free |
| Upload machinery: multipart → `runPythonParser` → temp dir → data-write lock → `setActiveMode` → write; merge-preview / apply two-step | `routes.ts` (`server-parse-async`, `server-merge-apply`, `batch-job`) | same shape for the fundamentals upload (preview → apply) |
| Earnings dates per ticker (both vendors) | `events.json` `[t].earnings` | point-in-time stamping of each period |
| Derived-on-read metrics shared by client + server | `shared/derivedMetrics.ts` (`derivedPairs`, `derivedSeriesSources`, `isMetricBacked`), `routes.ts encodedMetric`, `dataService lazyRaw` / `getMetricSeries` | the transform grammar plugs in here so the 9 variants resolve everywhere by name |
| Sparse print series rendering as a staircase | `ChartPane.tsx` (`seriesType: "step"`, `@Issue` rule), `lib/guidanceMetrics.ts printIndices` | fundamentals render as steps by default |
| Freshness rule (63 bars daily / 378 event series) | `shared/derivedMetrics.ts maxStaleLag`, `lib/freshness.ts`, series-audit | fundamentals = event series (378) |
| Unit/format rules | `dataService isDecimalPercentMetric / metricDecimals / formatMetricValue`, `routes.ts metricDisplayMult` | catalog lookup goes FIRST, name rules stay as the fallback |
| Rule-based categories + collapsible groups | `lib/metricCategories.ts`, `lib/useCollapsedGroups` | catalog category wins for fundamentals; everything else unchanged |
| Mode-scoped client keys | `lib/dataModeBoot.ts SCOPED_KEYS` | any new persisted fundamentals UI state goes here |
| Scratch E2E harness + fixture builders | `verify-data-modes.mjs`, `scripts/test-fixtures/make-*.py` | `verify-fundamentals.mjs` + `make-fundamentals-workbook.py` |

Prior art: the removed `server/fundamentals.ts` (git `c55b31b^`) had a decent
period-label parser (`parsePeriodCell`) and the point-in-time stamping rule.
Its problems were the `Fund: ` namespace, name-rule units, no categories, and
no source of truth outside the ticker files. This plan keeps the good parts in
Python and fixes the rest. Do **not** re-add `Fund: ` or `xl:` names.

## Data model

**Changed 2026-10-20 (user decision): the store is SHARED by both modes.** A
fundamentals workbook is vendor-neutral, so one upload serves Bloomberg and
FactSet; only the projection is per mode (each mode has its own tickers and
date axis). Applying never switches the active mode.

```
data/
  fundamentals/<T>.json          ← SOURCE OF TRUTH per ticker (period table), shared
  metric-catalog.json            ← workbook-wide metric metadata (catalog), shared
  fundamentals-sources.json      ← upload records (workbook, when, counts), shared
  modes/<mode>/
    tickers/<T>.json             ← projection: "<Metric> (Q)", "<Metric> (FY)",
                                   "__fiscal_period_end (Q)", "__fiscal_period_end (FY)"
    tickers.json                 ← metrics[] gains the projected names
    fundamentals-projection.json ← what was projected here last time (per mode)
```

A first-build store left under `data/modes/<mode>/` is moved into `data/`
on boot (`migrateModeFundamentalsToShared`).

**Changed 2026-10-20 (user decision): every company keeps its own metric
set.** A fundamentals sheet is bespoke per name, so a row is stored as
`"<TICKER> · <row> (Q|FY)"` (e.g. `DLR · NOI margin (Q)`): the same row
name on two companies is two series with their own category, units and
source, and nothing merges across sheets (no unit conflicts, `tickers` is
always 1). The catalog (version 2) is derived from the stored tables after
every apply (`buildCatalog`: per company, sheet order; entries carry
`ticker` and `row`; `categories` carry `ticker`), and picker groups read
`"TICKER › Category › Sub-category"`. Transforms follow:
`DLR · NOI margin (Q) YoY Δbps`. The period table keeps plain row names
(the Data Explorer formats with the prefixed name). A version-1 store is
migrated on boot (`ensureCatalogVersion` → rebuild + re-project both modes,
which strips the old unprefixed keys through the projection manifests). `/api/fundamentals/status`
returns the shared counts plus a `modes` map with each mode's projected and
waiting names; the preview returns `waitingByMode`; apply and wipe return
`projectionByMode`.

### `fundamentals/<T>.json` (period table)

```json
{
  "ticker": "WELL",
  "sheet": "WELL",
  "fiscalYearEndMonth": 12,
  "fyeSource": "cell | report dates | earnings | default | override",
  "periods": {
    "Q":  [{ "label": "1Q23", "end": "2023-03-31", "reported": "2023-05-02", "stamp": "earnings" }, …],
    "FY": [{ "label": "FY23", "end": "2023-12-31", "reported": "2024-02-14", "stamp": "earnings" }, …]
  },
  "values": {
    "Revenue": { "Q": [412.1, 418.7, null, …], "FY": [1650.2, …] },
    "NOI margin": { "Q": [0.682, …], "FY": [0.679, …] }
  }
}
```

`stamp` records how `reported` was found: `"row"` (a report-date row in the
sheet), `"earnings"` (events.json), or `"lag"` (period end + fallback lag).

### `metric-catalog.json`

```json
{
  "version": 1,
  "updatedAt": "…",
  "metrics": {
    "Revenue (Q)": {
      "base": "Revenue", "cadence": "Q", "kind": "fundamental",
      "category": "Income Statement", "subcategory": "Revenue",
      "unit": "usd_m", "unitLabel": "$m", "source": "Company filings",
      "decimals": 1, "tickers": 76, "order": 12
    },
    "NOI margin (Q)": { "…": "…", "unit": "pct", "unitLabel": "%", "decimals": 2 }
  },
  "categories": [
    { "name": "Income Statement", "order": 0, "subcategories": ["Revenue", "Margins"] },
    { "name": "Balance Sheet", "order": 1, "subcategories": ["Debt"] }
  ]
}
```

`order` preserves the sheet's row order so pickers can list fundamentals in
workbook order inside a category (A→Z is the fallback the rest of the app
uses). Served by `GET /api/metric-catalog` (mode-scoped), fetched once at boot
next to `/api/tickers`, refetched after an upload and on a mode switch.

### Projection into ticker files

For each ticker with both a period table and a market-data file:

- `"<Metric> (Q)"` gets one point per quarter at index `dates.indexOf(reported)`
  (first trading day **on or after** `reported`), value in app units.
- `"<Metric> (FY)"` likewise for annual columns.
- `"__fiscal_period_end (Q)"` / `"(FY)"`: ONE companion series per cadence per
  ticker holding the period end as `YYYYMMDD` at the same indices. It powers
  (a) period-correct transforms (YoY compares the print whose period end is
  exactly 4 quarters earlier, so a missing quarter yields null instead of a
  wrong comparison) and (b) the Charts tooltip "2Q25 · reported 2025-07-30".
  The `__` prefix is already the synthetic/hidden namespace
  (`dataService SYNTHETIC_METRIC_PREFIXES`); verify pickers hide it in Phase 2.
- Two periods landing on the same trading day keep the later period end.
- Periods before the first date of `dates.json` or reported after today are
  skipped and counted in the result.
- Points whose `reported` falls after the mode's last date are dropped (the
  axis cannot carry them yet); the next market upload re-projects them.

The projection is **rebuilt from the period tables** (per mode) at the end of
every market-data write that can lose or shift it: Replace
(`swapInParsedDataset`), Merge (whole-file replace per ticker),
`server-merge-apply`, `remove-date`, `wipe-workbook`, `wipe`. Update-Dates and
the nightly price extension keep RLE keys aligned already
(`realignTickerFilesAsync` / append-only), but re-projecting after them is
cheap (sparse series) and removes a class of bugs, so do it unconditionally:
one `projectFundamentals(mode)` call inside the existing write lock before
`datesCache = null`. Tickers with fundamentals but no market-data file are
kept in the table and listed as "waiting for market data".

### Stored units (the catalog decides, names only as fallback)

| Unit cell (col B) → `unit` | Stored as | Displayed | Decimals |
|---|---|---|---|
| `$m`, `$mm`, `USD m`, `$ millions`, `(m)` → `usd_m` | $ millions (`$bn` ×1000, `$k`/`$000` ÷1000) | `1,650.2` | 1 |
| `$`, `USD`, `$/sh`, `per share` → `usd` | as given | `2.34` | 2 |
| `%`, `pct`, `percent` → `pct` | **fraction** (row values with any \|v\| > 2 are ÷100) | `68.20%` | 2 |
| `bps`, `bp` → `bps` | as given (bps) | `150 bps` | 0 |
| `x`, `multiple`, `turns` → `mult` | as given | `12.4x` | 2 |
| `#`, `count`, `units`, `properties`, `beds` → `count` | as given | `1,234` | 0 |
| `sh (m)`, `m shares`, `shares (mm)` → `shares_m` | millions | `412.3` | 1 |
| `sq ft`, `sf`, `000 sf`, `msf` → `area` | as given + label kept | `12,345` | 0 |
| `days`, `years`, `months` → `duration` | as given | `4.2` | 1 |
| blank / unknown → `raw` | as given; unit inferred from the name with the EXISTING rules (`growth`/`yield`/`margin`/`%` → pct) | per rule | 2 |

`unitLabel` keeps the sheet's own text for tooltips. Client
`metricMultiplier / isPercentMetric / metricDecimals / formatMetricValue` and
server `metricDisplayMult` consult the catalog first (by exact metric name,
then by the transform grammar below), and fall back to today's name rules for
every non-fundamental metric. Nothing changes for existing metrics.

## Parser: `scripts/parse_fundamentals.py`

Standalone CLI, same contract as the other parsers:
`python3 parse_fundamentals.py <file> <output_dir>` with `DATA_SOURCE=<mode>`
in the env; prints one JSON result on stdout, progress on stderr, and writes
`fundamentals/<T>.json` + `metric-catalog.json` into `<output_dir>`.
It never touches `data/`. It is NOT wired into `parse-workbook.py` (a market
workbook and a fundamentals workbook are different uploads). Reads `.xlsx` /
`.xlsm` with **openpyxl** (needed for bold / indent / outline level — add
`openpyxl` to the Dockerfile pip line next to python-calamine); `.xlsb` falls
back to pyxlsb with text-only heuristics (leading spaces, caps, position).

Per sheet:

1. **Ticker**: sheet name → strip `-US`, ` US Equity`, ` Equity`; uppercase.
   Fallback: a `Ticker` label in A1:C8 with the value to its right.
2. **Header row**: scan the first 15 rows; the row with the most period-like
   cells from column D onward wins. Each cell → `{cadence: Q|FY, fiscalYear,
   fiscalQuarter, label, estimate}` via one regex table (`1Q23`, `Q1 23`,
   `Q1'23`, `Q1 2023`, `2023Q1`, `2023-Q1`, `FY23`, `FY2023`, `2023`, `2023A`,
   Excel dates → quarter/year by spacing). `E`-suffixed labels are skipped
   with a warning (actuals-only workbooks). Report `layout: "QQQQ QQQQ YY" |
   "other"` from the column order.
3. **Report-date row** (optional but expected): a row whose A label matches
   `report|release|filing|announce|earnings date` with date values →
   `reported` per period, `stamp: "row"`. Removed from the metric list.
4. **Fiscal year end** per sheet, in the order given in "Off-calendar fiscal
   years" (cell → report-date row → earnings dates → December), then every
   fiscal label is converted to its calendar `end`.
5. **Rows below the header**, in order:
   - A has text and the row has **no data** (no numeric cell in D+) →
     **header row**. Not indented (openpyxl `alignment.indent` 0 and no
     leading spaces) = **category**: it closes the previous category and its
     sub-category. Indented = **sub-category** of the current category;
     deeper indents collapse into the sub-category label with ` › `. A
     sub-category before any category gets category `""` (shown as the
     sheet's top level). Metric rows may be indented too — their indent is
     ignored; only the nearest preceding header rows matter.
   - A has text and D+ has at least one numeric cell → **metric row** under
     the current (category, sub-category). Values via the shared
     `clean_numeric` rules (parentheses negative, `NA`/`NM`/`—` → null, `%`
     and `,` stripped). A duplicate metric name inside one sheet is keyed
     `"<Sub-category> – <name>"` and flagged.
   - Blank row → ignored (does not close a category).
   - `Units` / `Source` / `Notes`-type label rows (the old `SKIP_LABELS` list)
     → ignored.
6. **Units** per row from column B (table above); for `pct` the ÷100 decision
   uses that row's values. Source from column C (free text, trimmed).
7. **Catalog** is workbook-wide: the first sheet's (category, sub-category,
   unit, source, row order) for a metric name wins; a sheet that disagrees on
   the unit of the same metric is flagged in the preview (`conflicts`).

Result JSON:

```json
{ "ok": true, "mode": "bloomberg", "layout": "QQQQ QQQQ YY",
  "tickers": [{ "ticker": "WELL", "sheet": "WELL", "quarters": 24, "years": 6,
                "firstPeriod": "1Q19", "lastPeriod": "FY24", "metrics": 143,
                "reportDates": "row|none", "fiscalYearEndMonth": 12,
                "fyeSource": "report dates" }],
  "catalog": { "…": "metric-catalog.json contents" },
  "skippedSheets": [{ "sheet": "Cover", "reason": "no period header" }],
  "estimateColumns": 4, "conflicts": [], "duplicates": [], "warnings": [] }
```

## Server (`server/fundamentals/` — new folder, ~4 files)

- `parse.ts` — spawn the Python parser into `uploads/fund-<ts>/` (reuse the
  `runPythonParser` timeout/stdout contract; factor its spawn into a helper
  both can call).
- `store.ts` — read/write period tables, catalog, sources; **merge** (per
  ticker: per metric, per period; new values overwrite the same period, new
  periods and metrics are added, nothing is deleted) and **replace**
  (wipe the mode's `fundamentals/` + catalog first). Catalog merge keeps
  existing categories unless the new workbook has the metric.
- `project.ts` — `projectFundamentals(mode)`: stamping (report-date row →
  earnings dates in `events.json` within [end, end+180d] → fallback lag Q +60d
  / FY +75d, "knew it later, never earlier"), RLE encode, write into ticker
  files, update `tickers.json metrics[]`, return stats (stamped by source,
  skipped pre-history / future, tickers without market data).
- `routes.ts` additions:
  - `POST /api/data/fundamentals/preview` (multipart `workbook`, `dataMode`)
    → parse into a temp dir → the result JSON + `tempPath`. Writes nothing.
  - `POST /api/data/fundamentals/apply` `{ tempPath, dataMode, mergeMode:
    "merge"|"replace", fyeOverrides?: { [ticker]: month } }` → re-date the
    overridden tickers' periods → `assert` the temp dir is sane → `setActiveMode`
    → `beginDataWrite("fundamentals apply")` → store → project → sources →
    `datesCache = null` → release → stats. Refuses while a market upload job
    is running (same rule as the mode switch).
  - `GET /api/metric-catalog`, `GET /api/fundamentals/status` (per mode:
    workbooks, tickers, metrics, period range, last apply, waiting-for-market
    names), `GET /api/fundamentals/:ticker` (the period table, for Data
    Explorer / tooltips), `DELETE /api/data/fundamentals` (wipe for a mode:
    tables, catalog, projected keys, `metrics[]` entries).
  - `DATA_READ_ROUTE` gains `metric-catalog|fundamentals`.
- `dataMode.ts PER_MODE_ENTRIES` gains the three new entries; `ensureModeLayout`
  needs no migration (nothing legacy exists after `c55b31b`).
- `encodedMetric` resolves the transform grammar (below) → every batch
  endpoint, scatter, heatmap, screeners, series-audit and `/api/series`
  resolve `Revenue (Q) YoY %` without changes.
- `metricDisplayMult` / `maxStaleLag`: catalog lookup first; `maxStaleLag`
  returns 378 for `kind: "fundamental"` and for the grammar names (a regex on
  the ` (Q)`/` (FY)` suffix is the shared, catalog-free rule so
  `shared/derivedMetrics.ts` stays dependency-free).
- Every market-data write path calls `projectFundamentals(mode)` before
  releasing the lock (list in Data model). Replace keeps `fundamentals/`,
  because `swapInParsedDataset` only touches `tickers/`, `dates`, `events`,
  `tickers.json`.

## Derived fundamental series (the 3 × 3 transforms)

### Grammar (names are the API; the client and server parse the same regex)

```
<base> (Q|FY) <QoQ|YoY|2Y> <%|Δpts|Δbps>
e.g.  Revenue (Q) YoY %      NOI margin (Q) YoY Δbps      Net debt (FY) 2Y Δpts
```

`shared/fundamentalTransforms.ts` exports `parseTransformName(name)` →
`{ base: "Revenue (Q)", cadence, comparator, output } | null`, `transformName(…)`,
and `computeTransform(basePairs, periodEndPairs, comparator, output, unit)`.
`shared/derivedMetrics.ts`:

- `isDerivedSeriesMetric` / `derivedSeriesSources` recognise the grammar →
  sources = `[base, "__fiscal_period_end (<cadence>)"]`, so
  `isMetricBackedInUniverse` and the stale rule work unchanged.
- `derivedPairs` dispatches to `computeTransform`.

### Math (on stored values, `a` = this period, `b` = comparator period)

| Comparator | Quarterly series | Annual series |
|---|---|---|
| QoQ | period end exactly 1 quarter earlier | not offered (disabled in the UI, resolves to nothing) |
| YoY | exactly 4 quarters earlier | exactly 1 year earlier |
| 2Y (cumulative) | exactly 8 quarters earlier | exactly 2 years earlier |

The comparator is found by **calendar period end**, through the companion
series, not by counting prints: a missing or restated quarter gives null for
the periods that depend on it, and off-calendar fiscal years need no special
case. The result is stamped at `a`'s index (the day the market could compute
it).

| Output | Formula | Stored / displayed |
|---|---|---|
| `%` | `(a / b − 1) × 100`; null when `b ≤ 0` (sign flips are not growth) | percent-stored (shown with `%`, 2 dp) |
| `Δpts` | `(a − b)` in the base's **display** units: percentage points for a `pct` base, $m for `usd_m`, x for `mult` | base unit label, base decimals |
| `Δbps` | `Δpts × 100` | `bps`, 0 dp |

All three are offered for every base, as asked. `Δpts` / `Δbps` are the natural
reading for ratio / percent bases (margins, occupancy, leverage); for a level
base ($m, count) `Δpts` is the absolute change and `Δbps` is 100× that, which
is harmless but rarely useful — the UI defaults to `%` for level bases and to
`Δpts` for `pct` / `bps` / `mult` bases.

### Where the user applies a transform

1. **Charts → Pick Series**: fundamental categories come from the catalog
   (group label `"<Category> › <Sub-category>"`, workbook order, collapsible
   like the others, under a `Fundamentals` divider after the workbook
   categories). Each fundamental row has a small `ƒ` trailer; clicking it (or
   `Shift`+`Enter` on the row) opens the **Transform** popover: comparator
   chips `QoQ · YoY · 2Y`, output chips `% · Δpts · Δbps`, live preview of the
   resulting name, `Add`. The series is added with `seriesType: "step"`.
2. **Pane series menu** (existing metric swap / per-series menu in ChartPane):
   `Transform…` on a fundamental series swaps it to the chosen variant;
   `Remove transform` goes back to the base.
3. **Every other metric picker** (the ~20 `groupMetricsByCategory` call
   sites): every fundamental metric row carries the same `ƒ` trailer, and a
   `Show transforms` toggle (same spirit as Charts' `Show N stale`) expands
   the 9 named variants inline under each row for scrolling / searching.
   Screens, scatter axes, heatmap columns, ranking and presets can therefore
   pick a variant directly, and a saved name keeps resolving by the grammar.
   The transforms exist for EVERY parsed series (all cadences, all units);
   only `QoQ` is disabled on annual series.
4. **Formulas** (`computeFormula`): grammar names are plain metric names, so
   `[Revenue (Q) YoY %] - [Sales growth (FY1)]` just works.

Per-pane UI state (last comparator/output) is a `usePersistedState` key →
add it to `SCOPED_KEYS` only if it depends on data (it does not; keep it
unscoped).

## Client changes (beyond the pickers)

- `lib/metricCatalog.ts` (new): fetch `/api/metric-catalog` with the tickers
  boot fetch; `catalogEntry(name)` (handles grammar names → base entry +
  output override); `useMetricCatalog()`; refetch on upload / mode switch
  (hook into `followServerDataMode`).
- `lib/metricCategories.ts`: `categorizeMetric` consults the catalog first;
  `groupMetricsByCategory` emits catalog categories in catalog order after the
  built-in ones, sorts fundamentals by `order` not A→Z; returns an optional
  `transforms` list per fundamental row.
- `lib/dataService.ts`: `metricMultiplier / isPercentMetric / metricDecimals
  / formatMetricValue` catalog-first (grammar `%` → percent-stored,
  `Δbps` → 0 dp bps, `Δpts` → base unit); `getMetricSeries` and the slim
  `?m=` path resolve grammar names (fetch base + companion in one slim
  request — follows the `slimBatch` merge/prime rules); `canonicalMetric`
  passes them through.
- `ChartPane.tsx`: step rendering by default for `kind: "fundamental"` and
  grammar names (extend the `@Issue` rule to a catalog lookup); crosshair
  tooltip shows `2Q25 · reported 2025-07-30` from the companion series; Y
  axis suffix `%` / `bps` from the catalog.
- `pages/DataExplorer.tsx`: a `Fundamentals` tab per ticker rendering the
  period table (metrics × periods, categories as section rows, units and
  source columns) with CSV export; this is the "did the parser read my sheet
  right" view.
- `components/DataManager.tsx`: a **Fundamentals workbook** card under the
  market-data upload — reuses `DataModeUploadPicker` for the target mode,
  `Merge` / `Replace fundamentals` toggle, file input → preview (tree of
  category › sub-category › metric with unit, source, cadence, period range,
  ticker count; skipped sheets; estimate columns; conflicts) → `Apply` →
  result (stamped by source, skipped, waiting-for-market names). Status line
  from `/api/fundamentals/status`; `Remove fundamentals (this mode)` with
  confirm. `SeriesHealthPanel` lists fundamental series with the 378-bar rule.
- Universal screener / Event Lab: **not in scope** here (no new signal
  families). Grammar names already work as metric inputs in the existing
  generic metric conditions; dedicated "YoY accel flip"-style signals can be a
  follow-up once the data is in.

## Phases

### Phase 0 — sample workbook (user)

- Drop one real fundamentals workbook into `reit-viz/` (untracked, like the
  other workbooks; never `git add`). Phase 1 is built against it plus the
  synthetic fixture. Ideally it includes at least one off-calendar FYE name.
- The design decisions are settled (see "Input format"); the remaining Open
  questions below have defaults and do not block Phase 1.

### Phase 1 — parser + fixture (Python only, no server changes)

- `scripts/parse_fundamentals.py` per the spec; `scripts/test-fixtures/
  make-fundamentals-workbook.py` building a 2-ticker workbook with: 2
  categories × 2 sub-categories (indent levels 0 / 1), ~10 metrics across
  all unit kinds, 8 quarters + 2 FY in `QQQQ QQQQ YY` order, one stray
  `2025E` column (must warn + skip), one missing quarter, one percent row in
  points (`68.2`) and one in fractions (`0.682`), a report-date row on both
  sheets, one December and one **June fiscal-year** company (fiscal `1Q24`
  must resolve to `2023-09-30`, and YoY must pair `1Q24` with `1Q23`), a
  `Cover` sheet, a duplicate metric name under two sub-categories, a `-US`
  sheet-name suffix.
- Acceptance: the fixture parses to the expected catalog / period tables
  (snapshot JSON committed next to the fixture); the real workbook parses
  with 0 skipped company sheets and a category tree the user recognises
  (printed by `--print-tree`).
- Dockerfile: `pip3 install … openpyxl`.

### Phase 2 — server store + projection + routes

- `server/fundamentals/{parse,store,project}.ts`, routes, `PER_MODE_ENTRIES`,
  `encodedMetric` grammar, `metricDisplayMult` / `maxStaleLag` catalog-first,
  `projectFundamentals` hooked into every write path, `DATA_READ_ROUTE`.
- `shared/fundamentalTransforms.ts` + `shared/derivedMetrics.ts` grammar
  hooks (pure functions; unit-tested with the fixture numbers: YoY %, Δpts,
  Δbps, QoQ on Q only, 2Y, missing-quarter null, `b ≤ 0` null).
- Acceptance (`verify-fundamentals.mjs`, scratch server like
  `verify-data-modes.mjs`): preview writes nothing; apply into FactSet mode
  leaves Bloomberg untouched and vice versa; projected points land on the
  earnings date on/after period end (fixture events) or end+60/75d without
  one; `tickers.json metrics[]` lists the new names; `/api/batch-metrics`
  returns `Revenue (Q) YoY %` with the expected numbers; a Replace market
  upload re-projects (fundamental keys present after the swap); merge of a
  second workbook overwrites one period and adds another; `DELETE` removes
  everything including `metrics[]` entries; `__fiscal_period_end` never
  appears in `/api/series-audit` or coverage lists.

### Phase 3 — client: catalog, categories, formatting, Data Explorer, Data Manager

- `lib/metricCatalog.ts`, `metricCategories` catalog-first, `dataService`
  unit/format catalog-first + grammar resolution, Data Explorer
  `Fundamentals` tab, Data Manager card (preview → apply → status/remove).
- Acceptance (`verify-fundamentals-ui.mjs`, read-only Vite proxy against the
  scratch server): the Data Manager preview tree matches the fixture; after
  apply the Charts picker shows `Income Statement › Revenue` with `Revenue (Q)`
  in workbook order; `NOI margin (Q)` formats as `68.20%` in Data Explorer and
  the Data tab; the companion series is hidden everywhere.

### Phase 4 — Charts transforms + step rendering + tooltips

- Pick Series `ƒ` trailer + Transform popover; pane menu `Transform…`; step
  default; period tooltip; axis suffixes.
- Acceptance: adding `Revenue (Q) YoY %` from the popover produces a pane
  series whose LWC options have `lineType: 1` (assert via `__chartsPanes`,
  not pixels) and whose values equal the Phase 2 numbers; swapping to `Δbps`
  renames + rescales; a saved view / workspace with a grammar name reloads.

### Phase 5 — transforms in every other picker + presets

- Shared grouping `transforms` level + `Show transforms` toggle in the
  pickers that use `groupMetricsByCategory` (Screener conditions, Scatter,
  Heatmap columns, Ranking, Z-Score, Premium/Discount, Valuation, Pairs,
  Correlation, walls tile metrics, …). Column filters' displayed-units rules
  pick up the catalog unit (bps / pts / %).
- Acceptance: a Screener condition on `NOI margin (Q) YoY Δbps > 50` returns
  the fixture ticker; a heatmap column renders bps with 0 dp; presets saving
  a grammar name round-trip.

### Phase 6 — deploy + prod

- Push to main (full Vultr deploy). Verify prod unprompted: `/api/metric-
  catalog` answers `{}` in both modes, 13-route crawl 0 errors, pickers
  unchanged with no fundamentals loaded. Then the user uploads the real
  workbook into the mode they want; verify stamping against a few known
  report dates and the category tree; snapshot stores before/after as usual.

## Verification notes (gotchas from memory, apply here)

- Run `tsc` from `reit-viz/` only. Never bulk-edit source via PowerShell
  pipes (mojibake); use the Edit tool. No `$$` in `String.replace`
  replacements. Regex fixtures in `.cjs` with `String.raw`.
- Scratch E2E: junctions for `node_modules`/`scripts`, `npx tsx --tsconfig
  <repo>/tsconfig.json <repo>/server/index.ts` with `NODE_ENV=development`,
  `reusePort` patched off in the scratch copy; remove junctions with
  `cmd /c rmdir`. UI harness must switch the server mode BEFORE booting the
  tab. No `?kiosk=1` for Data Management (nav hidden).
- Prod probes block store endpoints at the network level; a merge-preview /
  fundamentals-preview on prod writes nothing and is the safe parse check.
- New persisted client keys that depend on data → `SCOPED_KEYS`.

## Decisions (2026-10-20, user)

1. One sheet per company, sheet name = ticker.
2. A header is any row with text in A and no data; category vs sub-category
   by indentation only (no formatting heuristics).
3. No estimate columns in these workbooks (any `E` label → warn + skip).
4. Stamp on the report date; keep the calendar period end lined up with it
   (companion series + tooltip). No period-end-stamped twin.
5. Off-calendar fiscal years exist → FYE resolution + per-ticker override.
6. The derived series are available for every parsed series.

## Open questions (defaults in bold; none blocks Phase 1)

1. `Δbps` / `Δpts` on level metrics ($m, counts): **offered everywhere, UI
   defaults to `%` for level bases and `Δpts` for ratio/percent bases**.
2. Derived LTM / TTM (rolling 4-quarter sums) and `P / <metric> TTM` multiples
   — **out of scope now**; easy to add to the grammar later (`<base> (Q) TTM`).
3. When the report-date row is missing for a sheet: **earnings dates from
   `events.json`, else period end + 60d (Q) / 75d (FY)**, flagged in the
   preview as `stamp: earnings / lag`.

## Phase 1 status (2026-10-20)

Built, all against the synthetic fixture (no real workbook was available yet):

- `scripts/parse_fundamentals.py` — streams the workbook with openpyxl
  read-only (cell indent + number formats are available there) and stops
  reading a sheet after 15 rows without a period header, so a wrongly
  uploaded 23 MB market workbook is rejected in ~1.4 s with every sheet listed
  under `skippedSheets` and `tickers: []` (the server must refuse an apply
  with no tickers). `.xlsb` via pyxlsb with text-only indent.
- Fiscal-year-end inference: candidates are scored by how plausible the
  report lags are (quarters 15–75 days, years 20–105) and, among months where
  ≥80 % of lags are plausible, by closeness to typical lags (35 / 60 days).
  A neighbouring month usually fits too (a 50-day lag under June is a 20-day
  lag under July), so the result names the alternatives in `warnings`
  (`"BBB: fiscal year end inferred as Jun …; May would also fit"`) for the
  preview's per-ticker override. Order of sources: FYE cell → report-date
  row → `EVENTS_JSON` earnings dates → December (warned).
- Percent rule as built: Excel `%`-formatted cells are fractions; plain cells
  under an explicit `%` unit are percentage points (÷100); a unit inferred
  from the metric name (or `.xlsb`) uses the magnitude rule (any |v| > 2 →
  points). `$bn` / `$k` rows are rescaled to `$m` and relabelled `$m`.
  ALL-CAPS header rows are title-cased for display (`Income Statement`).
- Output: `fundamentals/<T>.json` (`periods` with `label`, `fiscalYear`,
  `fiscalQuarter`, calendar `end`, `reported`, `stamp`; `values`;
  `metricMeta`; `order`; `fiscalYearEndMonth` + `fyeSource`),
  `metric-catalog.json`, and the stdout result (`ensure_ascii` JSON — the en
  dash in duplicate keys arrives as `–`, which parses fine).
- `scripts/test-fixtures/make-fundamentals-workbook.py` (AAA Dec FYE with an
  FYE cell, BBB June FYE inferred; stray `FY25E`; missing quarter; points vs
  fraction percents; `$bn`; duplicate `Other`; parentheses negatives; Cover
  sheet) and `scripts/test-fixtures/check-fundamentals-parser.py` — 41
  assertions, all passing (`python scripts/test-fixtures/check-fundamentals-parser.py`).
- `Dockerfile` installs `openpyxl` next to python-calamine / pyxlsb.

Still to do in Phase 1 once a real workbook lands in `reit-viz/`: run
`python scripts/parse_fundamentals.py "<file>" <out> --print-tree` and confirm
0 skipped company sheets, the category tree, units and FYEs.

## Phase 2 status (2026-10-20)

Built exactly as specified, with these concrete choices:

- `server/fundamentals/store.ts` — period tables, catalog, upload log
  (`fundamentals-sources.json`: last 20 uploads + per-ticker workbook),
  `mergeTables` (by calendar period end, incoming wins), `recountCatalog`
  (ticker counts + category tree rebuilt from the tables after every apply),
  `applyFyeOverride` (re-dates from `fiscalYear`/`fiscalQuarter`, so no
  re-parse; an override survives later merges unless the new sheet has an
  FYE cell; a Replace resets it), `wipeFundamentals`.
- `server/fundamentals/project.ts` — `projectFundamentals(dataDir)`; keeps
  `fundamentals-projection.json` (ticker → projected keys) so the next run
  strips what it wrote before. Companions are written to the ticker files but
  kept OUT of `tickers.json metrics[]`; `seriesAudit` skips `__` keys.
  Called inside the write lock at every market-data write site in routes.ts
  (batch/async/sync Replace + Merge, merge-apply, ingest/finish, remove-date,
  wipe-workbook, wipe) and by the fundamentals apply/wipe routes.
- `server/fundamentals/routes.ts` — the 6 routes from the plan; `apply`
  refuses while a market upload job runs (409), a preview with no company
  sheets (400) and a tempPath outside `uploads/`. `DATA_READ_ROUTE` gained
  `metric-catalog|fundamentals`.
- `shared/fundamentalTransforms.ts` — grammar + `computeTransform`
  (comparator by calendar period end via `shiftPeriodEnd`; `%` null when the
  base ≤ 0; `Δpts` ×100 for pct bases; `Δbps` = Δpts × 100; QoQ rejected on
  FY). `shared/derivedMetrics.ts` resolves the grammar in
  `isDerivedSeriesMetric` / `derivedSeriesSources` / `derivedPairs` (new
  optional `opts.isPercentUnit`) and `maxStaleLag` returns 378 for any
  `(Q)` / `(FY)` name. routes.ts `encodedMetric` passes the catalog lookup;
  `metricDisplayMult` is catalog-first (pct base → 100, transforms → 1), with
  a catalog cache keyed on the file mtime.
- Units through the batch endpoints, as verified: `/api/batch-metrics`
  returns RAW stored values (the client scales, unchanged behaviour);
  `/api/batch-trailing` applies the catalog multiplier (68.9 for a 0.689
  margin). Phase 3 makes the client's `metricMultiplier` catalog-first too.
- Parser hardening found by the suite: a daily date header row (a market
  sheet) is not a period header (median spacing must be ≥ 28 days), and
  `_mktdata` / `_bbg` / Tickerlist / Field map sheets are skipped by name.
- `scripts/test-fixtures/make-factset-workbook.py` takes an optional start
  date + day count (the suite builds a 2023–2025 axis).
- `verify-fundamentals.mjs` (scratch server, same harness as the data-modes
  suite): preview writes nothing; apply + catalog + status + period table;
  stamping on report dates incl. the June-FYE company (fiscal `1Q24` →
  calendar 2023-09-30, reported 2023-11-07; pre-history skipped);
  transforms numerically (YoY / QoQ / 2Y × % / Δpts / Δbps, missing-quarter
  null, FY QoQ 404); batch endpoints; audit/coverage hide the companion;
  re-projection after a market Replace; merge of a second workbook
  overwriting one period; FYE override + reset on replace; apply into the
  empty Bloomberg mode (waiting-for-market-data, mode switch, FactSet
  untouched); wipe; market-workbook refusal; restart persistence.

Not done in Phase 2 (by design): nothing client-side. Until Phase 3 the new
series are only reachable through the API and by typed names.

## Phase 3 status (2026-10-20)

- `client/src/lib/metricCatalog.ts` — module cache of `GET /api/metric-catalog`
  loaded in parallel with `/api/tickers` inside `dataService.getTickers`
  (so every memo keyed on the ticker list already sees it), cleared by
  `clearAllCaches`; `fundamentalInfo(name)` gives the display rules for a
  catalog metric or a transform (pct base → ×100 + "%"; `%` transform →
  percent-stored; `Δbps` → 0 dp + " bps"; `Δpts` → " pts" on a pct base);
  `useMetricCatalog()` for React.
- `dataService`: `isPercentStoredMetric` / `isDecimalPercentMetric` /
  `metricDecimals` / `formatMetricDisplay` catalog-first (suffix from the
  catalog); `lazyRaw` defines a lazy non-enumerable getter for EVERY
  transform variant of each stored `(Q)`/`(FY)` key, so `raw["Revenue (Q)
  YoY %"]` resolves like a stored series on the full record; slim requests
  add the companion to a transform's inputs; `isBackedIn` ignores `__…`
  sources (companions are stored but kept out of `metrics[]`).
- `metricCategories`: `categorizeMetric` returns the catalog's
  "Category › Sub-category" for fundamentals and their transforms; groups
  sort built-ins first, then catalog groups in workbook order, then unknown,
  then Other; fundamentals inside a group keep sheet order.
- `ChartPane`: fundamentals (and transforms) render as a staircase by default
  (same path as the guidance `@Issue` series).
- `components/FundamentalsPanel.tsx` in Data Management (under the mode
  picker, above the market-upload mode buttons): preview → ticker table with
  an FYE `<select>` per name (override) → warnings / skipped / duplicates →
  category tree → Merge | Replace fundamentals → Apply (clears caches,
  invalidates queries, follows a mode switch with a reload) → result line;
  Remove with confirm. Test ids `fund-*`.
- `components/FundamentalsTable.tsx` in Data Explorer (between the filter bar
  and the main table): period table of the active ticker with category /
  sub-category rows, units, source, fiscal labels (tooltip: end + report
  date), values via `formatMetricValue(v, "<row> (Q|FY)")`, CSV export.
  Test ids `dx-fundamentals*`, `dx-fund-row-<metric>`.
- `verify-fundamentals-ui.mjs` (scratch server + verify Vite + headless
  Chrome): Data Manager preview/apply/status, Charts picker groups and order,
  staircase + 68.9 on the pane, Data Explorer formatting (68.20%, 400.0 /
  1,864.0, blank missing quarter), remove flow, no page errors — 32/32.
  Gotcha: picker group labels are upper-cased by CSS; read `data-testid`.

Not in Phase 3: the Charts transform popover / pane `Transform…` menu
(Phase 4) and the transform toggle in other pickers (Phase 5). Transforms
already resolve anywhere a name is typed or saved.

## Phase 4 status (2026-10-20)

- `components/TransformPicker.tsx` — comparator chips (QoQ hidden on annual
  bases) × output chips, live name preview, Apply, and `Remove transform`
  when opened on a transform. Default output: `Δpts` for pct / bps / mult
  bases, `%` for level bases. Test ids `<prefix>-picker|comp-*|out-*|name|apply|remove`.
- Charts → Pick Series: every fundamental row (`fundamentalInfo(m).kind ===
  "fundamental"`) is now `<div>` = row button + a `ƒ` trailer button
  (`metric-transform-<metric>`) opening a Popover with the picker; Apply calls
  the same `addMetricForTicker` as a click on the row (the staircase default
  comes from `fundamentalInfo` in ChartPane). Row buttons are no longer
  nested inside a button.
- Pane right-click menu (ChartPane): for each fundamental/transform series a
  `Transform…` / `Change transform…` entry (`pane-menu-transform-<pane>-<seriesId>`)
  toggles an inline picker (`pane-transform-<pane>-*`); Apply / Remove call
  the new `onChangeSeriesMetric` prop (ChartArea passes Dashboard's
  `changeSeriesMetric`, which swaps metric + label in place and refetches).
- Readout: `lib/fundamentalPeriods.ts` builds, per ticker and cadence, print
  date → "2Q25 · ends 2025-06-30 · reported 2025-07-30" from the companion
  series (one slim request) + the period table; ChartPane keeps a
  label → (time → text) map for its fundamental series and appends
  `· <period>` (`readout-period`) after the value. Cache cleared with
  `clearAllCaches`.
- Suite additions (B2): ƒ popover default + rename on QoQ, YoY % plotted (4
  prints, last 11.01), pane menu swap to Δbps (4800), Remove transform
  restores the base (8 prints), hover on the last print shows
  `4Q24 · ends 2024-12-31 · reported 2025-02-07`. Hover recipe:
  `window.__chartsPanes.get(paneId).timeScale().timeToCoordinate(time)` +
  the pane container's bounding rect, then `page.mouse.move` in steps.

## Phase 5 status (2026-10-20)

One central switch instead of 20 picker edits: every picker groups through
`metricCategories.groupMetricsByCategory` / `groupMetricsRecord`, so the
expansion lives there.

- `lib/metricCatalog.ts`: app setting `reit-viz:fundamentals:show-transforms`
  (`getShowTransforms` / `setShowTransforms` / `useShowTransforms`; not
  data-scoped, so NOT in `SCOPED_KEYS`). Setting it bumps the catalog version.
- `metricCategories`: with the setting on, `groupMetricsByCategory` appends
  the QoQ / YoY / 2Y × % / Δpts / Δbps variants of every fundamental in the
  list; within a group each base is followed by its variants in variant
  order (`metricSortKey` = [sheet order, variant index, name]).
- Charts → Pick Series: `Show fundamental transforms` toggle
  (`toggle-transforms`, next to the stale toggle); the grouping memo re-runs
  on the catalog version; per-ticker coverage / staleness of a transform use
  its base series. Data Management's fundamentals card has the same setting
  as a checkbox (`fund-show-transforms`). Other pages pick the setting up
  when they next mount.
- Data Explorer: `allMetrics` adds the variants of each stored fundamental
  (they are lazy non-enumerable getters on the record), so transform columns
  show up in the column picker and the table, formatted via the catalog.
  Gotcha found by the suite: toggling a column in the picker from the
  "all visible" state deselects it.
- Column filters needed no change: they compare in displayed units and new
  metrics need no units migration.
- Suite additions: B3 (toggle lists variants right after the base, FY has no
  QoQ, no ƒ trailer on variants, a listed variant plots like any metric, toggle
  off hides them) and C2 (Data Explorer column picker lists the variants and
  the column renders catalog-formatted percents). 52/52.

## Phase 6 — deploy (DONE 2026-10-20, commits 11bb78d + f87ac07)

Pre-deploy regression: parser check 42/42, `verify-fundamentals.mjs` 82/82,
`verify-data-modes.mjs` 55/55, `verify-fundamentals-ui.mjs` 52/52, `tsc`
clean. (A local `docker build` was not possible — Docker Desktop was off —
and does not matter for prod, which runs under pm2.)

Found while deploying: the full deploy only copies `scripts/*.py` and
restarts pm2, so nothing installed openpyxl on the host. Fixed twice over:
the parser falls back to python-calamine when openpyxl is missing (indents
from leading spaces only, percent rows by magnitude, a warning in the
preview; `FUND_FORCE_CALAMINE=1` exercises it), and `deploy-full.yml` now
installs openpyxl idempotently and prints its version — the run printed
`openpyxl 3.1.5`.

Prod after the deploy (read-only): `/api/metric-catalog` answers `{}` for
both modes, `/api/fundamentals/status` 0 names in both, `/api/fundamentals/WELL`
404 JSON, tickers.json / dates.json byte-identical to the pre-deploy
snapshot, active mode still FactSet (76 / 77). Browser probe with every
non-GET request aborted: Charts picker unchanged (no catalog groups, no
toggle, no ƒ trailers), the Data Management card renders with "no
fundamentals yet" and the setting checkbox, Data Explorer has no
fundamentals section, 0 page errors.

Next for the user: upload a real fundamentals workbook through Data
Management → Fundamentals workbook (preview first, check the FYE column and
the tree, then Apply). The upload mode does not matter: the series project
onto both Bloomberg and FactSet for every name that has market data there.

## Fundamentals sheets inside a market workbook (added 2026-10-20, user request)

A Bloomberg / FactSet upload may carry company fundamentals sheets next to
the market sheets; one upload now does both. The market parsers ignore the
company sheets (not `_mktdata` / BQL) and `parse_fundamentals.py` skips the
market sheets by name (`_mktdata`, `_bbg`, Tickerlist, Field map, Periods,
BQL Query) and by shape (a BQL sheet has no period header; a daily date row
is rejected as a header), so the same file goes through both parsers.
`server/fundamentals/routes.ts` exports `parseFundamentalsSheets`,
`applyFundamentalsDir(IfAny)` and `ingestFundamentalsFromWorkbook`; the
market upload routes call them AFTER the market write released its lock
(the ingest takes its own): async Replace and Merge/Update, the batch job
(per file), and the merge-preview → `server-merge-apply` pair (the preview
parses into `<tempDir>/fundamentals-parsed` because the upload file is gone
by apply time; apply merges it and reports `fundamentals` in its response).
Job results carry `fundamentals` (`{tickers, metrics, warnings}`), the
preview carries `fundamentalsFound`; the client toasts "Fundamentals sheets
merged for …" and the merge-preview panel says what it found. A workbook
with no company sheets reports `null` and leaves the store alone. Fixture:
`scripts/test-fixtures/make-mixed-workbook.py`; suite section "Fundamentals
sheets inside a MARKET workbook" (101/101).

## Non-goals

- No change to the market-data parsers (`parse-workbook.py`,
  `parse_bloomberg.py`) themselves.
- No `Fund: ` / `xl:` namespaces, no client-side XLSX parsing, no per-user
  uploads outside the mode folders.
- No new Universal-screener / Event-Lab signal families in this plan.
