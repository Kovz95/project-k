# Re-rate + Residence — readable column names plan

Page: `client/src/pages/ValuationRerateResidence.tsx` (route Valuation › Re-rate + Residence).

## 1. What's wrong today

1. **Headers are symbols, not words.** You can't tell what `≥90%`, `Runs≤10`, `Fwd@90`, `S↔R`, `→Mv`,
   `→Med`, `↑Rich`, `PF Rich%`, `Seen%`, `Occ.`, `Prem%`, `ExKurt`, `VaR5` mean without hovering.
2. **No section headers.** Each metric gets up to 28 columns in one header row. Nothing marks where
   Level ends and Tails, Scenario, Re-rate or Residence begin. A thin left border is the only cue.
3. **The explanations are hard to get at.** They live in native `title=` tooltips, which open after
   a delay and can't hold formatted text, plus one long explainer sentence above the table that
   changes as sections are toggled.
4. **One idea, several names.** `Rich%`, `Pctile` and `PF Rich%` are all percentiles. `R:R` and
   `S↔R` are both upside÷downside ratios. "Rich/cheap" and "≥90/≤10" mean the same thing.
5. **The 3 scenario columns change meaning with the Anchor mode.** The same slots show
   `@+10% / PF Rich% / Seen%`, then `↓Supp / ↑Res / S↔R`, then `@MA50 / Rich% @ind / →Mv`.
   Their names don't say they belong to the Anchor control.
6. **Missing units, sign and horizon.** `Fwd@90` doesn't show the horizon (it's in the tooltip
   only). The headers don't say whether `↓Cheap` is negative. `Edge` is rich-side only and the
   name doesn't say so.
7. **Labels are written in 3 places**: the `Th` header calls, `filterColumns` (which feeds the
   filter popovers and the CSV headers) and the explainer paragraph. They will drift apart.

Renaming is safe for saved state. Column filters, sort, presets and workspaces are keyed by
`${col}:${metricKey}`, never by the label. A grep of `scripts/` found no probe matching on header
text.

## 2. Proposed renames

The rule: a short plain-English header (it may wrap to 2 lines) that says the unit or direction,
and a full definition on hover. Horizon and anchor values are filled in live.

| Section | Current | New header | Hover: what it is · how to read it |
|---|---|---|---|
| Snapshot | Now | **Now** | Current value of the metric |
| | Rich% | **Richness** (0–100) | Percentile vs own history, oriented so 100 = most expensive ever and 0 = cheapest. Yields are inverted. |
| | z | **z-score** | σ from the lookback mean. Below 0 = cheaper than usual. |
| Level | Mean | **Hist. avg** | Mean over the lookback |
| | Std | **Hist. σ** | Sample std. dev. over the lookback |
| | Pctile | **Raw %ile** | Percentile *not* oriented (100 = highest number). Same as Richness unless low is cheap. |
| | Prem% | **vs avg** | % above (+) or below (−) the lookback average |
| | Trail | **History** | Sparkline with the mean and ±1σ band |
| Tails | Ann.σ | **Ann. vol** | Annualised volatility of daily log changes |
| | Skew | **Skew** | Below 0 = more big down days than big up days |
| | ExKurt | **Fat tails** | Excess kurtosis. 0 = normal; higher = more extreme days |
| | VaR5 | **Bad day 5%** | 1-in-20 worst daily change |
| | CVaR5 | **Avg bad day** | Average of the days worse than "Bad day 5%" |
| Scenario: fixed % | @+10% | **Value @ +10%** | Metric after a +10% price move |
| | PF Rich% | **Richness @ +10%** | Richness after that move. ATH = never this rich. |
| | Seen% | **% of hist. richer** | Share of history at least this rich. Low = rare. |
| Scenario: levels | ↓Supp | **To support** | % move to the nearest support (negative) |
| | ↑Res | **To resistance** | % move to the nearest resistance (positive) |
| | S↔R | **Up ÷ down (levels)** | Room to resistance ÷ room to support. Above 1 = more upside. |
| Scenario: indicator | @MA50 | **Value @ MA50** | Metric when price/multiple reaches the anchor |
| | Rich% @ind | **Richness @ MA50** | Richness at that anchor |
| | →Mv | **Move to MA50** | % move needed to reach it |
| Re-rate room | →Med | **To median** | % move to re-rate to the historical median |
| | ↑Rich | **Upside to p90** | % move to the rich end of history |
| | ↓Cheap | **Downside to p10** | % move to the cheap end (negative) |
| | R:R | **Up ÷ down** | Upside ÷ downside. Above 1 = more room up. |
| Time in tails | ≥90% | **% time rich** | Share of history with richness ≥ 90 |
| | ≤10% | **% time cheap** | Share of history with richness ≤ 10 |
| | Runs≥90 | **Rich spells** | Number of separate visits (median length in days) |
| | Runs≤10 | **Cheap spells** | Same, for the cheap tail |
| | Fwd@90 | **Fwd 3M when rich** | Median forward return from rich days (horizon filled in live) |
| | Fwd@10 | **Fwd 3M when cheap** | Same, from cheap days |
| | Edge | **Rich − baseline** | Rich-tail forward return minus the all-days median |
| | Occ. | **Time by band** | Bar of time spent per richness band (green = cheap, red = rich) |

Optional follow-up (it changes the numbers, not just the names): add a symmetric
**Cheap − baseline** column.

## 3. Phases

**P1. Single column catalog + renames.**
- New `client/src/lib/vrrColumns.ts` holds, per column: `key`, `section`, `header`, `filterLabel`,
  `unit` (`%`/`x`/`σ`/`pp`/`0–100`), `sign` (signed move vs level), and
  `help(ctx) → { what, read, unit }`. `ctx` carries the horizon, move %, anchor label and basis.
- The `Th` headers, `filterColumns` (so filter popovers and CSV headers match) and the detail
  modal's captions all read from it.

**P2. Section header row.**
- Add a middle `<thead>` row. Under each metric it labels the spans **Snapshot · Level · Tails ·
  Scenario (Anchor: +10% | Levels | MA50) · Re-rate room · Time in tails**.
- Each section gets a faint background tint so the columns read as groups even with 3 metrics side
  by side.
- Rename the toolbar toggle "Residence" to "Time in tails". Keep the page name; the toggle tooltip
  says "a.k.a. residence".

**P3. Better tooltips + a column guide.**
- Replace native `title=` with the shared `Hinted` tooltip and its runtime `hint` override:
  instant, formatted (**What** / **How to read** / **Units**), and probe-readable through
  `data-hint`.
- Add a `HintExplainer` "?" on each section-header cell. It opens a popover glossary of that
  section's columns, built from the same catalog.
- Replace the run-on explainer sentence with a collapsible **Column guide** that is collapsed by
  default and remembered per viewer.

**P4. Verify.**
- `tsc` from `reit-viz/`.
- A probe on 5001 that reads the header text and every column's `data-hint`. It checks each of the
  3 Anchor modes × all sections on/off: no symbol-only headers, every visible column has a hint,
  and the CSV headers equal the visible headers.
- Push, then the same probe against prod.

## 4. Open decisions

1. **Header style.** Recommended: plain English, 2-line wrap (above). The alternative is to keep
   compact headers and rely only on the better tooltips and guide, which is narrower but still
   needs a hover.
2. **Raw %ile.** Keep it, or hide it unless the metric is low-is-cheap (otherwise it duplicates
   Richness).
3. **Add Cheap − baseline** now, or leave it for later.
