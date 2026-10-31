---
name: kpi-fundamentals-workbook
description: End-to-end pipeline that first builds a company KPI cheat sheet (driver tree, scorecard, red flags — the company-kpi-cheatsheet method) and then uses that cheat sheet to decide which metrics matter, pulls their reported history from Daloopa, and writes a fundamentals Excel workbook in the exact layout the reit-viz fundamentals parser reads (category/sub-category header rows, units and source columns, report-date row, fiscal-year-end cell, quarters then fiscal years). Use this whenever the user wants a KPI cheat sheet AND a fundamentals workbook for one or more tickers, asks to "pull the metrics that matter" for a company into a spreadsheet, wants a reit-viz upload built from the KPIs management actually manages to, or mentions Daloopa together with a fundamentals/actuals workbook — even if they only name one of the two halves.
---

# KPI cheat sheet → fundamentals workbook

Two skills you already have do the halves of this job. The cheat sheet
(`company-kpi-cheatsheet`) works out *what matters* for a company: the KPIs
management reports and is paid on, connected in a driver tree from revenue to
per-share cash. The workbook skill (`fundamentals-workbook`) knows the exact
sheet layout the reit-viz parser reads. This skill runs them in sequence so
the workbook contains the metrics the cheat sheet says to watch, in the
company's own names and units, instead of a generic list of line items.

The order matters: the cheat sheet is the research step that decides the
rows; the workbook is a mechanical rendering of that decision. Don't start
pulling Daloopa series before the driver tree exists, or you end up with
whatever Daloopa tracks rather than what explains the business.

## Workflow

### 1. Build the cheat sheet(s)

Follow the `company-kpi-cheatsheet` skill in full for each ticker (one
Claude Doc per company, or one doc with a translation table when the user is
comparing names). Everything that skill requires still applies: latest
reported quarter confirmed, KPIs harvested from the company's own
disclosures, formulas checked, one-offs stripped, Daloopa citations. Give the
user the doc link(s) before moving on, so the research is visible even if
the workbook step hits data gaps.

### 2. Extract the metric manifest from the cheat sheet

Read back through the finished cheat sheet and list every metric that does
real work in it. A metric qualifies if it is:

- a box in the driver tree (revenue, each price and volume driver, capacity,
  utilization or occupancy, bookings, churn or retention);
- a row in the scorecard;
- an input to a profitability, cash-flow, per-share or leverage formula
  (segment revenue and margins, EBITDA, the headline cash metric such as
  FFO/AFFO/Core FFO/FCF, its per-share version, dividends per share, diluted
  shares, net debt, net debt ÷ EBITDA);
- a cross-check named in the red-flag table (receivables, inventory,
  signed-not-commenced backlog, JV share, pass-through revenue).

Leave out vanity metrics the cheat sheet itself dismissed, and anything the
cheat sheet only computed (label those "(calculated)" in the doc; the
workbook holds reported values — the app derives growth, margins and
multiples itself, so don't pre-compute YoY rows).

Group the manifest by cheat-sheet section. These are the workbook categories
and sub-categories; keep the names identical across every company sheet:

| Cheat-sheet section | Workbook category | Typical sub-categories |
|---|---|---|
| Revenue identities | `Revenue` | `Segments`, `Price`, `Volume`, `Organic vs Reported` |
| Demand and retention | `Demand & Retention` | `Leading Indicators`, `Retention`, `Capacity` |
| Profitability and returns | `Profitability` | `Margins`, `Segment Margins`, `Returns` |
| Cash flow and per-share | `Cash Flow & Per Share` | `Cash Flow`, `Per Share`, `Capital Returns` |
| Leverage / funding (from section 5) | `Balance Sheet` | `Debt`, `Capital` |
| Red-flag cross-checks | `Cross-Checks` | (none, or by flag) |

Write the manifest as `manifest.json` (shape in
`references/manifest-and-values.md`). Each metric row carries the
company's own name, a unit from the allowed list, the source, the
cheat-sheet definition in one line, and the Daloopa series name once found.
Every company gets its own metric set in reit-viz (series are stored as
`TICKER · row`), so for multi-company workbooks the shared manifest rows are
only a convenience for metrics several companies report the same way;
anything company-specific goes in that company's `extraRows`, named the way
that company reports it. Nothing merges across companies.

### 3. Pull the history from Daloopa

For each company:

- `discover_company_series` to match every manifest metric to a Daloopa
  series. Prefer the series whose definition matches the cheat sheet's; when
  two candidates exist (e.g. "Occupancy – stabilized" vs "Occupancy – total"),
  pick the one the company headlines and note the other.
- `get_company_fundamentals` for the manifest's period range, quarterly and
  annual. Keep Daloopa's fiscal-period labels; the workbook's `1Q24` means
  fiscal Q1 2024, which is also what the parser expects.
- `discover_company_documents` for the quarters in range: the 10-Q / 10-K
  (or the earnings 8-K, whichever is earlier) filing date is the period's
  report date. Every period column needs one.
- The fiscal year end comes from the company's filings (the cheat sheet step
  already established the reporting calendar).
- A metric with no Daloopa series stays in the manifest (so the gap is
  recorded) but gets no row in that company's sheet: a named row with no
  numbers would read as a header. Do not substitute a different metric
  silently, and do not type numbers from memory.

Write one `values/<TICKER>.json` per company (shape in the reference).

### 4. Assemble, build, validate

```bash
python scripts/assemble_spec.py manifest.json values/ spec.json
python scripts/build_workbook.py spec.json <name>.xlsx
python scripts/validate_workbook.py <name>.xlsx
```

`assemble_spec.py` merges the manifest rows with each company's values and
report dates, converts Daloopa fractions to the chosen percent style, and
refuses to continue when a period column has no report date or a unit is
not on the allowed list. Fix until the validator prints `OK`. The layout
rules themselves (headers by indent, units vocabulary, percent styles,
actuals only) are in `references/workbook-rules.md`; read it if you need to
edit cells by hand.

### 5. Hand-off

Give the user, in this order:

1. The cheat sheet doc link(s).
2. The workbook file, with the percent style used and any non-December
   fiscal year ends.
3. The gap report: manifest metrics with no Daloopa series (per company),
   periods with missing report dates, and Daloopa series chosen where two
   candidates existed.
4. "Data sourced from Daloopa".

## Batch mode (a whole sub-industry)

For many companies in one sub-industry, skip the per-company cheat sheet and
use the canonical row set in `reit-viz/scripts/fundamentals-batch/manifests/`
(one manifest per sub-industry, concept ids on the headline rows). Fill one
`values/<sub-industry>/<TICKER>.json` per company exactly as in step 3, then
`python scripts/fundamentals-batch/build-batch.py <manifest> <values_dir> <out_dir> --check`
builds, validates and parses every workbook and prints the concept map the
app will build from it. The Data Management › Fundamentals coverage box lists
the names still missing per sub-industry. Details in that folder's README.

## Judgement calls

- **Units follow the cheat sheet's definitions, not Daloopa's labels.**
  Daloopa reports many ratios as fractions and dollar totals in various
  scales; the manifest's unit decides the cell. Dollar totals go in `$m`.
- **Segments become rows, not sheets.** `Revenue – Data center` and
  `Revenue – Interconnection` are two metric rows under `Revenue ›
  Segments`. Never one sheet per segment.
- **Keep the company's own metric names** (`Normalized FFO per share`,
  `MRR per cabinet`, `Same-store cash NOI growth`). A reit-viz user searching
  the picker should find the name they read in the supplement.
- **Period range**: default to the last 12 quarters plus the last 3 fiscal
  years unless the user says otherwise. Ask only when the user's request
  makes the range ambiguous (e.g. "since the IPO").
- **One workbook per request**, all companies as sheets, even when the
  cheat sheets were separate docs.
