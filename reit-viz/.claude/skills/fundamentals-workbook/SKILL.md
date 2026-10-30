---
name: fundamentals-workbook
description: Build or fix an Excel workbook of reported company fundamentals (quarterly and annual actuals — revenue, NOI, FFO, margins, occupancy, debt, per-share data) in the exact layout the reit-viz fundamentals parser reads, with category and sub-category header rows, a units column, a source column, a report-date row and a fiscal-year-end cell. Use this whenever the user asks to create, generate, extend, convert or clean up a fundamentals workbook, fundamental worksheet, comp sheet of historical financials, "quarterly actuals" spreadsheet or REIT operating-metrics sheet for upload into reit-viz, even if they don't name the parser or the format — and whenever they mention categories/sub-categories, units columns or QQQQ QQQQ YY period layouts in a spreadsheet.
---

# Fundamentals workbook for reit-viz

The workbook you produce is read by `scripts/parse_fundamentals.py` in
reit-viz, which never asks a human what a row means. It infers everything from
layout: which rows are headers, which level a header is, what the units are,
when each period was reported. Every rule below exists because the parser
makes a specific decision from it, so a sheet that bends a rule loads wrong
silently (a category that swallows the next one, a margin stored 100× off, a
quarter dated to the wrong fiscal year). Follow the rules, then run the
validator before handing the file over.

## Fast path: build from a JSON spec

Don't hand-place cells with openpyxl; the indent levels and percent formats
are exactly the things that get forgotten. Write a spec and let the bundled
builder lay it out:

```bash
python scripts/build_workbook.py spec.json out.xlsx      # builds
python scripts/validate_workbook.py out.xlsx             # checks every rule
```

Spec shape (one entry per company; `rows` is the sheet from top to bottom):

```json
{
  "quarters": ["1Q23", "2Q23", "3Q23", "4Q23", "1Q24", "2Q24", "3Q24", "4Q24"],
  "years": ["FY23", "FY24"],
  "percentStyle": "points",
  "companies": [
    {
      "ticker": "WELL",
      "fiscalYearEnd": "Dec",
      "reportDates": { "1Q23": "2023-05-08", "2Q23": "2023-08-07", "FY23": "2024-02-21" },
      "rows": [
        { "category": "Income Statement" },
        { "subcategory": "Revenue" },
        { "metric": "Total revenue", "units": "$m", "source": "Company filings", "concept": "revenue",
          "values": { "1Q23": 412.1, "2Q23": 418.7, "FY23": 1672.0 } },
        { "subcategory": "Margins" },
        { "metric": "NOI margin", "units": "%", "source": "Company filings",
          "values": { "1Q23": 68.2, "2Q23": 68.4 } },
        { "category": "Balance Sheet" },
        { "metric": "Net debt", "units": "$m", "source": "FactSet", "values": { "1Q23": 1600 } }
      ]
    }
  ]
}
```

`percentStyle` is `"points"` (68.2 in plain cells) or `"fraction"` (0.682 in
percent-formatted cells). Periods missing from `values` stay empty, which is
what the parser wants for "not reported". `concept` (optional, per metric
row) is a cross-company concept id — `revenue`, `noi`, `ffo_ps`, `affo_ps`,
`eps`, `dps`, `occupancy`, `net_debt`, `net_debt_ebitda`, `ss_noi_growth`,
`leasing_spread_cash`, … (full list: reit-viz `shared/fundamentalConcepts.ts`);
when any row has one the builder adds the `Concept` column (D) and starts the
periods at E. Tag the headline row of each concept (the FFO/share the company
guides to, the portfolio occupancy, the regular dividend) — one row per
concept per company.

If you must write cells directly (editing an existing file), apply the same
rules by hand and still run the validator.

## The rules

### Sheets

- One sheet per company, named with the ticker only (`WELL` or `WELL-US`).
  The parser takes the ticker from the sheet name.
- Each company keeps its own metric set: a row is stored as
  `TICKER · row name`, so `NOI margin` on DLR and on EQIX are two different
  series with their own category, units and source. Sheets do not need to
  share names or row order; name rows the way that company reports them.
- Non-company sheets, if unavoidable, are named `Cover`, `Notes`, `Index` or
  `Summary` so they are skipped on name.

### Columns and the top rows

- Column A = metric name or header text. Column B = units. Column C = source
  (`Company filings`, `FactSet`, `Bloomberg`, `10-K`). Data from column D.
- Row 1 = period labels from D onward (A1 `Metric`, B1 `Units`, C1 `Source`).
- Optional **Concept column**: if any row needs a cross-company concept id,
  put `Concept` in D1, the ids in column D of the metric rows (e.g. `ffo_ps`,
  `occupancy`, `net_debt_ebitda`, `dps`, `ss_noi_growth`) and start the
  periods at E. Header rows keep D empty. The ids are listed in the spec
  section "Concept column"; the app also maps rows from their names when the
  column is absent, so only add it when the name is ambiguous.
- Row 2 = `Report date` in A2, then the real Excel date each period was
  reported, one per period column, none missing. The parser stamps each value
  on this date (that is when the market learned the number) and also uses the
  gaps between period ends and report dates to confirm the fiscal year end.
- Row 3 = `Fiscal year end` in A3 and the month in B3 (`Dec`, `Jun`). Write it
  for December companies too; an explicit month beats inference.
- Row 4 blank. Headers and metrics start at row 5.

### Periods

- Quarters first, oldest to newest, then fiscal years, oldest to newest:
  `1Q23 2Q23 3Q23 4Q23 1Q24 2Q24 3Q24 4Q24 FY23 FY24`. Never an annual column
  after each year's four quarters.
- Labels `1Q23`…`4Q24` and `FY23`, `FY24`. These are FISCAL periods: for a
  June year end, `1Q24` is the quarter ending September 2023. The parser
  converts to calendar dates from the fiscal-year-end month.
- Actuals only. No estimate columns and no label ending in `E` (`FY25E`);
  the parser drops them with a warning.

### Categories and sub-categories (the part that goes wrong most)

- A header row is a row with text in column A and nothing in B, C or any
  period column. Everything below it belongs to it until the next header.
- A CATEGORY header has Excel cell indent 0: `Income Statement`,
  `Balance Sheet`, `Cash Flow`, `Operating Metrics`, `Per Share`, `Portfolio`.
- A SUB-CATEGORY header has Excel cell indent 1 (the builder sets
  `Alignment(indent=1)`). Indent is the only level signal. Bold, colour, font
  size and leading spaces do not mark a level, so don't rely on them.
- A category header closes the previous category and its sub-category; a
  sub-category header stays inside the current category. A category may hold
  metrics directly and then sub-categories further down.
- Two levels only. Never indent deeper than 1.
- Metric rows at indent 0.
- Header text in Title Case.
- Metric names unique within a sheet. Two sub-categories that both need a
  `Growth` row get `Rental revenue growth` and `NOI growth` instead; a
  repeated name is keyed `Sub-category – Name`, which nobody wants in a picker.

### Units (column B, exactly one of these)

| Unit | Use for |
|---|---|
| `$m` | every dollar total (revenue, NOI, EBITDA, debt, assets). Not `$bn`/`$k`. |
| `$` | per-share and per-unit dollars (FFO/share, DPS, rent per sq ft) |
| `%` | percentages, margins, growth rates, occupancy, yields |
| `bps` | basis points |
| `x` | multiples and ratios (net debt / EBITDA, coverage) |
| `#` | counts (properties, units, tenants) |
| `sh (m)` | share counts in millions |
| `sq ft` | area; put the scale in the metric name (`GLA (000 sq ft)`) |
| `days` / `years` / `months` | durations (WALT, debt maturity) |

Never leave B empty on a metric row: the parser then guesses the unit from
the name, and a guessed unit is where 0.68 vs 68 mistakes come from.

### Values

- Percents either as points in plain cells (`68.2`) or as fractions in
  percent-formatted cells (`0.682` shown as `68.2%`). One style per workbook,
  never mixed within a row. The parser reads the cell's number format to tell
  the two apart.
- Dollar totals as plain numbers in millions (`412.1`). No currency symbols,
  no text.
- Negatives as `-12.5` or `(12.5)`.
- Missing = empty cell. Not `NA`, `n/a`, `-`, `0`.
- Every period cell is a number or empty. No formulas that can error.

## Before you hand the file over

1. `python scripts/validate_workbook.py out.xlsx` reports every rule break
   with sheet and row. Fix until it prints `OK`.
2. If the reit-viz repo is available, the real parser is the final check:
   `python reit-viz/scripts/parse_fundamentals.py out.xlsx <tmpdir> --print-tree`
   prints the category tree and the fiscal year end it resolved per ticker.
   Confirm the tree matches your intent and `skippedSheets` is empty.
3. Tell the user which percent style you used and list any fiscal year ends
   other than December.
