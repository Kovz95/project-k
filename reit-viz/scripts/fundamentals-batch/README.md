# Fundamentals batch pipeline (plan Phase E / P9)

Builds reit-viz fundamentals workbooks for a whole sub-industry at a time from
one canonical row set ("manifest") per sub-industry plus one Daloopa values
file per company, using the `kpi-fundamentals-workbook` skill's own scripts.
The Data Management › Fundamentals › *Coverage of the universe* box shows which
names are still missing per sub-industry (copy button → the ticker list).

```
scripts/fundamentals-batch/
  manifests/<sub-industry>.json    canonical rows (category / sub-category / metric / units / concept id)
  values/<sub-industry>/<T>.json   what was pulled from Daloopa for that company (skill shape)
  out/<sub-industry>/<T>.xlsx      built workbooks (one per company; upload them together)
  build-batch.py                   values → spec → workbook → validate → (--check) parse + concept map
  concept-check.ts                 the concept map the app would build from a parsed workbook
```

## Run

```bash
python scripts/fundamentals-batch/build-batch.py scripts/fundamentals-batch/manifests/net-lease.json \
       scripts/fundamentals-batch/values/net-lease scripts/fundamentals-batch/out/net-lease --check
```

Per company it prints the periods used (the manifest's period list is narrowed
to the periods the company has a report date for — a name that has not printed
the latest quarter still builds), the gap report, the parser summary and the
concept map (`--check`). The gate fails only when a row the sheet tagged with a
concept id did not map (unknown id / lost tag); missing concepts are reported
as Daloopa coverage gaps.

## Filling `values/<T>.json`

Exactly the skill's step 3 (`.claude/skills/kpi-fundamentals-workbook/SKILL.md`),
per company:

1. `discover_companies([T])` → company id.
2. `discover_company_series(company_id, keywords=[…])` with the manifest's
   metric words; pick the series whose definition matches the manifest row's
   and note the choice in `chosenSeries`. Company-specific KPIs (segment
   volumes, a second per-share measure) go in `extraRows` / `extraValues`,
   positioned under a manifest category / sub-category.
3. `get_company_fundamentals(company_id, series_ids, calendar_periods)` for
   the manifest's quarters and years (one call; the result lands in a file —
   parse it with python, never retype numbers). Convert to the manifest's units
   (`$m`, fractions, millions of shares) before writing `values`.
4. Report dates: the earnings-release 8-K / 10-Q filing dates from
   `discover_company_documents`; where Daloopa stamps a filing on the period
   end, use the app's FMP earnings history (`/api/earnings-history/<T>`).
5. Guidance rows hold the FULL-YEAR outlook as issued with each quarter
   (quarter columns only); drop a Daloopa guidance series that is not that.

Daloopa budget: ~25 series × 18 periods ≈ 450 datapoints per company
(`get_usage` shows the annual allowance).

## Canonical rows (manifests)

| Sub-industry | Manifest | Headline concepts | Sector KPIs |
|---|---|---|---|
| Data Center | `data-center.json` | revenue, ebitda, affo, affo_ps, ffo_ps, eps, dps, shares, total_debt, cash, guidance (revenue / EBITDA / AFFO per share) | cabinets, utilization (= occupancy), MRR churn, bookings (= backlog), recurring / expansion capex |
| Land / Timber | `timber.json` | revenue, ebitda, CAD (= affo), eps, dps, shares, total_debt, cash | harvest volume and price by region, segment EBITDA |
| Net Lease | `net-lease.json` | revenue, rental_revenue, ebitda, affo, affo_ps, ffo_ps, eps, dps, payout, shares, net_debt, net_debt_ebitda, interest_coverage, wtd_interest_rate, guidance (AFFO per share) | occupancy, WALT, investment-grade %, acquisitions / cap rate / dispositions, same-store rent growth, rent recapture (= cash leasing spread) |

Rows carry the concept id in the sheet's `Concept` column, so the app's
cross-company names (`Reported · FFO per share (Q)`, the Heatmap / Ranking /
Scatter templates, the print signals) line up without manual mapping.

## Status

| Sub-industry | Universe names | Built | Notes |
|---|---|---|---|
| Data Center | DLR, EQIX | EQIX (2026-10-31, `out/data-center/EQIX.xlsx`, upload pending) | DLR uploaded earlier by hand. Daloopa has no worldwide cabinets-billing total, no net debt / leverage, no EPS series for EQIX |
| Land / Timber | RYN, WY | RYN (2026-10-31, `out/timber/RYN.xlsx`, upload pending) | WY uploaded earlier by hand. Daloopa's RYN guidance series are not the annual outlook; no CAD per share, no net debt |
| Net Lease | ADC + 13 | — | ADC uploaded earlier by hand; 13 names ≈ 6,000 Daloopa datapoints — run when the allowance permits |
