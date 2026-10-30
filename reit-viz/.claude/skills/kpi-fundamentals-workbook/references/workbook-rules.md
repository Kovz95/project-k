# Workbook layout rules (copied from the fundamentals-workbook skill)

Kept in sync by hand; the parser is reit-viz/scripts/parse_fundamentals.py.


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

