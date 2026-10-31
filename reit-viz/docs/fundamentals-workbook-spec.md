# Fundamentals workbook format (rules for building sheets the parser reads)

These are the rules `scripts/parse_fundamentals.py` follows. Paste them into
any Claude project that generates fundamentals workbooks so the output loads
without manual fixes.

---

## Rules for creating a fundamentals workbook

You are producing an Excel workbook of reported historical fundamentals that
will be parsed by an automated tool. Follow every rule below exactly.

To fix a sheet that is already uploaded, download it back in this exact layout
from the Data Explorer (".xlsx" next to the fundamentals table, or
`GET /api/fundamentals/<TICKER>.xlsx`), edit, and re-upload in merge mode;
every cell the merge overwrites is kept in the revision history
(Data Explorer › Revisions).

### Workbook and sheets

1. One sheet per company. The sheet name is the ticker, for example `WELL`
   or `WELL-US`. No other text in the sheet name.
2. Do not add cover, notes, index or summary sheets unless necessary. If you
   do, name them `Cover`, `Notes`, `Index` or `Summary` so they are skipped.
3. Each company keeps its own metric set: a row is stored as `TICKER · row
   name`, so the same row name on two companies is two different series
   with their own category, units and source. Sheets do not need to share
   names, categories or row order; name rows the way that company reports
   them.

### Columns

4. Column A = metric name (and category / sub-category header text).
5. Column B = units for that metric (see Units below).
6. Column C = source of the data (free text, e.g. `Company filings`,
   `FactSet`, `Bloomberg`, `10-K`).
7. Data starts in column D. One period per column (unless the optional
   Concept column is present — see below — in which case data starts in E).

### Concept column (optional)

7a. A sheet MAY carry a fourth fixed column, **D = Concept**, when cell D1
    says exactly `Concept`. The period columns then start at **E**. Each
    metric row may hold one cross-company concept id in column D (snake_case,
    e.g. `ffo_ps`, `occupancy`, `net_debt_ebitda`) saying what the row IS, so
    the app can line it up with the same concept on other companies
    ("Reported · FFO per share (Q)"). Leave the cell empty for rows that are
    not one of the concepts. Header rows keep column D empty too.
    Without the column the app maps rows from their names (and a manual
    override exists in Data Management), so the column is never required.
    Ids: revenue, rental_revenue, noi, cash_noi, ss_noi_growth, ebitda,
    net_income, noi_margin, ebitda_margin, ga_pct_revenue, ffo, affo, ffo_ps,
    affo_ps, eps, dps, payout, shares_diluted, shares_outstanding, net_debt,
    total_debt, cash, net_debt_ebitda, interest_coverage, wtd_interest_rate,
    occupancy, walt, leasing_spread_cash, leasing_spread_gaap, retention,
    churn, backlog, capex_recurring, capex_development, capex_total,
    acquisitions, dispositions, guidance_ffo_ps_low / _high / _mid,
    guidance_affo_ps_low / _high / _mid, guidance_eps_low / _high / _mid,
    guidance_revenue_low / _high / _mid, guidance_ebitda_low / _high / _mid
    (the full list with units lives in `shared/fundamentalConcepts.ts`).
    Guidance rows hold the outlook AS ISSUED with that quarter's results, so
    the value in a Q4 column is the NEXT fiscal year's guidance (the app's
    guidance walk reads it that way: a year's initial guide = its prior Q4
    print, and "actual vs initial guidance" compares the FY actual with it).
    One row per concept per company; a second row with the same id is ignored.

### Period header row

8. Row 1 holds the period labels from column D onward. Column A of row 1
   may say `Metric`, column B `Units`, column C `Source`.
9. Column order: all quarterly columns first, oldest to newest, then all
   fiscal-year columns, oldest to newest (`1Q23 2Q23 3Q23 4Q23 1Q24 2Q24 3Q24
   4Q24 FY23 FY24`). Never put an annual column after each year's quarters.
10. Quarter labels: `1Q23`, `2Q23`, `3Q23`, `4Q23` (fiscal quarter, two-digit
    fiscal year). Fiscal-year labels: `FY23`, `FY24`.
11. Historical actuals only. No estimate or forecast columns, and never a
    label ending in `E` such as `FY25E` or `3Q25E`.
12. Quarter and year labels are FISCAL periods. For a company whose fiscal
    year does not end in December, `1Q24` means the first quarter of fiscal
    2024, not the calendar quarter.

### Report date row and fiscal year end

13. Row 2 is the report-date row: column A says `Report date`, and columns D
    onward hold the date (a real Excel date, not text) on which the company
    reported each period. Fill it for every period column.
14. Row 3, column A says `Fiscal year end` and column B holds the month the
    fiscal year ends, for example `Dec` or `Jun`. Include this row for every
    company, including December year ends.
15. Leave row 4 blank. Metric rows and headers start at row 5.

### Categories and sub-categories

16. A header row is a row with text in column A and nothing in columns B, C
    or any period column. Everything below a header belongs to it until the
    next header.
17. A CATEGORY header has NO cell indent (Excel indent level 0). Examples:
    `Income Statement`, `Balance Sheet`, `Cash Flow`, `Operating Metrics`,
    `Per Share`, `Portfolio`.
18. A SUB-CATEGORY header has an Excel cell indent of 1 (Home → Alignment →
    Increase Indent once). Do not use leading spaces, bold, colour or font
    size to mark levels; only the indent counts.
19. A category header closes the previous category and its sub-category. A
    sub-category header stays inside the current category. A category may
    hold metrics directly and also have sub-categories further down.
20. Only two levels exist: category and sub-category. Do not indent deeper
    than 1.
21. Metric rows are never indented. Their indent is ignored anyway, but
    keeping them at indent 0 makes the sheet readable.
22. Header text in Title Case (`Income Statement`). ALL CAPS is accepted and
    will be title-cased.
23. A metric name must be unique within a sheet. If the same concept appears
    under two sub-categories, give it a distinct name (`Rental revenue
    growth` and `NOI growth`, not `Growth` twice).

### Units (column B)

24. Use exactly one of these unit strings:
    - `$m` for dollar totals in millions (preferred for every dollar total:
      revenue, NOI, EBITDA, debt, assets). `$bn` and `$k` are accepted and
      rescaled, but avoid them.
    - `$` for per-share and per-unit dollar values (FFO per share, dividend
      per share, rent per square foot).
    - `%` for percentages, margins, growth rates, occupancy, yields.
    - `bps` for basis points.
    - `x` for multiples and ratios (net debt / EBITDA, interest coverage).
    - `#` for counts (properties, units, tenants).
    - `sh (m)` for share counts in millions.
    - `sq ft` for square feet (state thousands or millions in the metric
      name, e.g. `GLA (000 sq ft)`).
    - `days`, `years` or `months` for durations (lease term, debt maturity).
25. Never leave column B blank on a metric row.

### Values

26. Percent values: either enter them as percentage points in plain cells
    (`68.2` meaning 68.2 %) or as fractions in cells formatted with Excel's
    percent format (`0.682` displayed as `68.2%`). Be consistent within a
    sheet. Do not mix points and fractions in one row.
27. Dollar totals in millions as plain numbers (`412.1`), no currency
    symbols, no thousands separators as text.
28. Negative numbers as negatives (`-12.5`) or in parentheses (`(12.5)`).
29. A period with no reported value stays EMPTY. Do not write `NA`, `n/a`,
    `-` or `0` for missing data.
30. Every cell in the period columns is a number or empty, never text or a
    formula that errors.

### Example (first rows of one sheet)

```
      A                      B        C                D          E          …   L        M
1     Metric                 Units    Source           1Q23       2Q23       …   FY23     FY24
2     Report date                                      2023-05-08 2023-08-07 …   2024-02-21 2025-02-21
3     Fiscal year end        Dec
4
5     Income Statement                                                        ← indent 0 (category)
6       Revenue                                                               ← indent 1 (sub-category)
7     Total revenue          $m       Company filings  412.1      418.7      …
8     Rental revenue         $m       Company filings  370.9      376.8      …
9       Margins                                                               ← indent 1 (sub-category)
10    NOI margin             %        Company filings  68.2       68.4       …
11    Occupancy              %        Company filings  95.0       95.2       …
12    Balance Sheet                                                           ← indent 0 (category)
13    Net debt               $m       FactSet          1600.0     1610.0     …
14    Net debt / EBITDA      x        FactSet          5.0        5.1        …
15      Leverage                                                              ← indent 1 (sub-category)
16    Secured debt share     %        Company filings  12.0       11.8       …
```
