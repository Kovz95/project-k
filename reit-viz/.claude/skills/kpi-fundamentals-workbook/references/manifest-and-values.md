# manifest.json and values/<TICKER>.json

`scripts/assemble_spec.py manifest.json values/ spec.json` merges these into the
spec that `build_workbook.py` renders.

## manifest.json — what to pull, how to group it

```json
{
  "quarters": ["1Q22", "2Q22", "3Q22", "4Q22", "1Q23", "2Q23", "3Q23", "4Q23", "1Q24", "2Q24", "3Q24", "4Q24"],
  "years": ["FY22", "FY23", "FY24"],
  "percentStyle": "fraction",
  "rows": [
    { "category": "Revenue" },
    { "subcategory": "Segments" },
    { "metric": "Total revenue", "units": "$m", "source": "Daloopa",
      "definition": "GAAP total revenues", "daloopa": "Total Revenues",
      "valuesAre": "usd" },
    { "metric": "Recurring revenue (MRR)", "units": "$m", "source": "Daloopa",
      "definition": "Monthly recurring revenue, company KPI", "daloopa": "Recurring Revenues",
      "valuesAre": "usd" },
    { "subcategory": "Volume" },
    { "metric": "Cabinets billing", "units": "#", "source": "Daloopa",
      "definition": "Cabinet equivalents billing at quarter end", "daloopa": "Cabinets Billing" },
    { "subcategory": "Price" },
    { "metric": "MRR per cabinet", "units": "$", "source": "Daloopa",
      "definition": "MRR ÷ average cabinets billing", "daloopa": "MRR per Cabinet" },
    { "category": "Demand & Retention" },
    { "metric": "Churn", "units": "%", "source": "Daloopa",
      "definition": "Quarterly MRR churn", "daloopa": "MRR Churn", "valuesAre": "fraction" },
    { "category": "Cash Flow & Per Share" },
    { "subcategory": "Per Share" },
    { "metric": "AFFO per share", "units": "$", "source": "Daloopa",
      "definition": "Adjusted funds from operations per diluted share", "daloopa": "AFFO per Share" }
  ]
}
```

Row keys:

- `category` / `subcategory` — header rows, exactly as in the workbook skill
  (category = indent 0, sub-category = indent 1). Keep names identical across
  companies.
- `metric` — the company's own name. Unique within the manifest.
- `units` — one of `$m`, `$`, `%`, `bps`, `x`, `#`, `sh (m)`, `sq ft`, `days`,
  `years`, `months`.
- `source` — `Daloopa` (or `Company filings via Daloopa`).
- `concept` (optional) — cross-company concept id for the headline rows
  (`revenue`, `noi`, `ebitda`, `ffo_ps`, `affo_ps`, `eps`, `dps`, `occupancy`,
  `net_debt`, `net_debt_ebitda`, `ss_noi_growth`, `leasing_spread_cash`, … see
  workbook-rules.md). Carried into the workbook's `Concept` column so reit-viz
  lines the row up with the same concept on other companies. One row per
  concept per company; skip it where the app's name rules would get it anyway.
- `definition` — one line from the cheat sheet; goes nowhere in the sheet but
  keeps the pull honest.
- `daloopa` — the Daloopa series name chosen (blank when none exists; the
  metric is listed as a gap and omitted from sheets where it has no values,
  because a named row without numbers would read as a header).
- `valuesAre` — how the numbers in `values/` are scaled, so the assembler can
  convert:
  - `usd` raw dollars → ÷ 1,000,000 into `$m`
  - `usd_m` already millions (default for `$m`)
  - `usd_k` thousands → ÷ 1,000
  - `fraction` 0.682 for 68.2 % (default for `%`)
  - `points` 68.2 for 68.2 %
  - `raw` as-is (default for everything else)

## values/<TICKER>.json — what was pulled

```json
{
  "ticker": "EQIX",
  "fiscalYearEnd": "Dec",
  "reportDates": {
    "1Q22": "2022-04-27", "2Q22": "2022-08-03", "FY22": "2023-02-15"
  },
  "values": {
    "Total revenue": { "1Q22": 1728700000, "2Q22": 1817000000, "FY22": 7263100000 },
    "Cabinets billing": { "1Q22": 265800, "2Q22": 268500 },
    "Churn": { "1Q22": 0.021, "2Q22": 0.019 }
  },
  "extraRows": [
    { "category": "Revenue" },
    { "subcategory": "Segments" },
    { "metric": "xScale fees", "units": "$m", "source": "Daloopa",
      "definition": "Non-recurring xScale leasing fees", "daloopa": "xScale Fees", "valuesAre": "usd" }
  ],
  "extraValues": {
    "xScale fees": { "1Q22": 12000000 }
  },
  "chosenSeries": {
    "Churn": "picked 'MRR Churn' over 'Gross Churn' (company headlines MRR churn)"
  }
}
```

- `reportDates` — one per period column; the assembler stops if any is missing.
- `values` — keyed by the manifest's `metric` name, then by period label.
  Missing periods are simply absent.
- `extraRows` / `extraValues` — company-specific KPIs that other companies
  don't report. They are appended under the matching category/sub-category
  of that sheet only. A category or sub-category entry in `extraRows`
  positions the rows that follow it.
- `chosenSeries` — free text per metric for the gap report.
