# Rank Matrix — every ranking side by side on one tab — plan

_Drafted 2026-11-12. Status: **P1 + the correlation strip, name card and the Pairs tab (P4, option a) SHIPPED 2026-11-12; P2 Agreement / Split Validate and P3 (page settings, column picker, snapshots + Δ vs) SHIPPED 2026-11-12 — plan complete.** (Extra columns from §2/P3 — Ranking composite, Weekly Ranks — dropped: the user chose the seven.) User answers: all seven columns, equal weight, pairs on a second tab (Level proximity: default, closer to support = higher, with a checkbox to keep it out of Agreement). Companions: the ranking-ideas list (all
shipped, see memory `reit-viz-live-signal-rank`), `docs/pca-residual-rank.md`,
`docs/technical-strength-rank.md`, `docs/earnings-momentum-rank.md`,
`docs/level-proximity-rank.md`, `docs/live-signal-rank.md`._

## 0. Ask (user's words)

> "on a new tab is there any way to show all the different rankings on one page so i could see
> how names are ranking across all of the ranks at once? … if you rank them this way, this is the
> ranking. if you rank them another way, this is the ranking. i see it like 'hey this stock ranks
> really well in this rank but poorly in this rank'"

## 1. What it is

A new tab, **Rank Matrix** (`/rank-matrix`, under Cross-Section next to Ranking): one row per name,
one column per ranking, each cell = that name's rank and percentile in that ranking, coloured
green (top) → red (bottom). Sort by any column. Two summary columns:

- **Agreement**: the mean percentile across the rankings the name has. A high score means many
  ways of ranking put it near the top.
- **Split**: the spread between the name's best and worst rankings (max − min percentile,
  showing which two). This is the "great here, poor there" read the user described.

A **Splits** filter shows only names in the top 20% on one ranking and the bottom 20% on another,
and lists the pair, e.g. `EPRT — top 5% Earnings Momentum, bottom 10% Residual s-score`.

## 2. Columns (phase 1 = the single-stock rankings already shipped)

Every ranking is turned into a **percentile within the scope, oriented so higher = more
bullish**, so the colours mean the same thing across columns:

| Column | Source kernel | Raw value | Orientation (higher percentile = …) |
|---|---|---|---|
| Strength | `lib/strengthRank` | 0–100 composite | stronger trend |
| Earnings momentum | `lib/earningsMomentum` | 0–100 composite | better latest print |
| Residual s-score | `lib/pcaResidRank` | s | **−s** (cheap vs factors = long) |
| Seasonal | `lib/seasonalRankRun` | seasonal score | better seasonal window ahead |
| Analogs | `lib/analogRank` | what followed own analogs | better past analog outcomes |
| Live signal | `lib/signalRank` (`srScore`) | record score, long/short | long signal with a strong record (short = low; no live signal = blank) |
| Level proximity | `lib/levelRank` | distance to support / resistance | closer to support (mean-reversion reading; marked "not directional" in the header) |

Blank cells are normal: a name with no recent print has no Earnings cell; a name with no live
signal has no Live-signal cell. Agreement uses only the cells a name has and shows how many
(e.g. `64 · 5/7`).

Optional extra columns (phase 3): the Ranking page's metric composite (valuation / estimate
metrics, `lib/rankValidate` scores), Weekly Ranks (the user's manual conviction list).

## 3. Each column's evidence, shown in its header

Every ranking already has a walk-forward Validate. The header shows that t-stat and the horizon
(e.g. `Residual s-score · IC t 1.75 @10d`), greyed when |t| < 2, so the matrix never presents a
ranking with no edge as if it had one. That matters here: the honest result of the ranking work
was that none of the seven is a proven edge on 5 years of REITs (closest: residual s-score,
strength's MA-slope component). Averaging rankings that lack an edge does not create one, so:

- **Phase 2 adds a Validate for the Agreement column itself.** Every kernel already produces a
  month-end history, so the same month-ends can be scored, combined into Agreement
  point-in-time, and tested (IC + top-minus-bottom third, Newey-West t), alongside a check of
  whether **big splits** predict anything (for example, does "strong trend but poor print" go on
  to underperform?).
- **A rank-correlation strip** (Spearman between every two columns, today and averaged over
  history) shows which rankings say the same thing (Strength and Live signal are probably
  related) and which are independent. Independent rankings are the ones worth combining.

## 4. Compute and data

- **Scope**: the shared group-scope control (Workbook or a Global group, basket scope,
  Top N), the same as PCA. The Global path uses the batched bars route; names outside the workbook
  have no Earnings / Seasonal-metric data, so those cells stay blank.
- **Load once, fan out**: one price load per name (workbook prices, Yahoo bars for outsiders),
  one `loadPrintEvents` per name for Earnings. Then each kernel runs in **its existing worker**,
  in parallel (they already exist: strengthRank, pcaResidRank, signalRank, levelRank,
  seasonalRank, analogs workers). Earnings has no worker; its kernel is light.
- **Progress per column**: each column fills in as its worker finishes. A slow one (Live signal
  sweeps about 400 settings per name) never blocks the others. Cancel stops all of them.
- **Settings**: phase 1 uses each ranking's defaults (shown in a header tooltip). Phase 3 can
  read each page's saved settings so the matrix matches what the user sees there.
- **No persistence of results** (memory rule: never put large results in `usePersistedState`).
  Column choice, sort and filters persist; results recompute on Run. Optional later: one
  snapshot per day, like the Pair Book (latest 30), so the matrix can show how a name's ranks
  moved since a given date.

## 5. UI details

- Cell: `#3 · 96` (rank · percentile), heat colour; hover shows the raw value and its meaning
  (e.g. `s −2.21, half-life 4.8d → cheap vs factors`). Click opens the name on that ranking's
  page.
- Column picker (show/hide, drag to reorder); the user's choice persists.
- Row click → a **name card**: a small bar chart of the name's percentile in each ranking, plus
  each ranking's raw reading. This is the one-name version of "good here, bad there".
- CSV of the whole matrix. OpenInChartsButton per row. Hints catalog `rmx-*` (test-hints
  rule: every interactive control gets a Hinted).

## 6. Pairs (phase 4, optional)

The pair rankings (Pair Book, Disloc reversion, Seasonal pairs, Relative earnings pairs) rank
**pairs**, not names, so they can't sit in the same matrix directly. Two options:
(a) a second **Pairs** tab in the same page: rows = pairs, columns = the four pair rankings, the
same Agreement / Split logic; (b) roll pairs up to names, e.g. "net times the name is the long
leg in the top 20 pairs". (a) is cleaner; (b) is lossy but fits the single matrix.

## 7. Phases

| Phase | Scope | Size |
|---|---|---|
| **P1** | Tab + scope + load-once orchestrator + 7 columns + percentiles + Agreement/Split + Splits filter + sort/colour/CSV + header t-stats (from each ranking's last Validate at defaults) | ~1.5 days |
| **P2** | Agreement + Split walk-forward Validate; rank-correlation strip | ~1 day |
| **P3** | Name card; column picker; use page settings; Ranking-page metric composite + Weekly Ranks columns; daily snapshots + "moved since" | ~1 day |
| **P4** | Pairs tab (option a) | ~1 day |

Every phase: golden test (percentile orientation, blanks, Agreement only over present cells, Split
picks the right two columns, no look-ahead in the P2 combine), `tsc` from `reit-viz/`,
test-hints, local probe, then a prod probe after the push.

## 8. Questions for the user

1. **Which columns**: all seven single-stock rankings, or a subset? Include the Ranking page's
   valuation / estimate composite and your Weekly Ranks?
2. **Level proximity** isn't really bullish or bearish. Show it as "closer to support = higher"
   (default), or leave it out of Agreement and show it for reference only?
3. **Agreement weighting**: equal weight (default), or weight by each ranking's Validate t
   (rewards rankings with evidence, but the weights are fitted on the same history)?
4. **Pairs**: a second tab of pair rankings (6a), roll-up to names (6b), or skip?

## 9. As built (2026-11-12)

- `/rank-matrix` under Cross-Section. `lib/rankMatrix.ts` (percentiles, Agreement, Split, splits filter, column ρ),
  `lib/rankMatrixRun.ts` (one `fetchTickerOHLCV` per name → strength / level / analogs / PCA / seasonal workers;
  Earnings and Live signal use their own loaders and start at once), `lib/pairMatrix.ts` + `lib/pairMatrixRun.ts`,
  `components/rankMatrix/PairMatrixTab.tsx`, hints `rmx-*` / `rmxp-*`, `scripts/test-rank-matrix.ts`.
- Header t comes free for Strength, Earnings, Resid s, Live signal, Level and Relative earnings; Seasonal, Analogs and
  Disloc show "run Validate on its page" (their Validates are expensive); Pair Book has no walk-forward test.
- Analogs column uses the Analogs page's default conditions (RSI + MA distance, each name around its own readings), 21 bars, vs normal.
- Live signal: value = direction × walk-forward expected return per pick, so a short signal with a good record ranks low
  and a short with a LOSING record leans slightly bullish.
- Pair Book column reads the newest saved Pair Rank snapshot (`reit-viz:pair-rank:snapshots`, top 50 by Direct) — pick
  another in the dropdown; it is never recomputed here.
- Pair cell position = 50 ± (share of the column's calls at or below this strength) / 2 toward the favoured leg, so the
  weakest call still leans; invariant to leg order (test §4).
- Local (99 workbook names, data to 2026-07-24): 7 columns in ~65 s; today's ρ: Strength vs Level −0.64, Strength vs
  Earnings +0.53, Analogs vs Earnings −0.32 — Level proximity creates many "splits" by construction.

## 10. P2 as built (2026-11-12)

- `lib/rankMatrixValidate.ts` (pure): per month-end, every column's oriented value (from that kernel's own point-in-time
  month history) → `buildMatrix` exactly as live → Agreement IC + top-minus-bottom third; Agreement IC within consensus
  (Split below the month's median) vs contested names; most-minus-least contested third; each column alone on the same
  months. Outcome = next-21-day log return from each name's month-end close (`forwardByMonth`). Newey-West t.
- Histories: Strength / Earnings / Resid s / Live signal / Level come free with the run (each kernel's `months`, rescored
  per month with its own group scoring). Seasonal = `rankSeasonalMany` (tables once, prior-years-only forecast per date;
  worker message `rankMany`); Analogs = `analogScorePanels` (worker message `rankPanels`, bars up to each date).
- Validate button appears once all seven columns finished; toggling "Level proximity counts" or the minimum re-validates
  without recomputing. Golden test §5: noisy views of one planted signal → Agreement IC t 5.0 beats every single view;
  noise → t 0.4.
- Local (98 workbook names, 59 month-ends, data to 2026-07-24): Agreement IC t 0.43, top − bottom third −0.03% (t −0.09);
  consensus names t 1.74, contested −1.26; most − least contested +0.24% (t 1.03); Resid s alone t 2.12, every other
  column |t| < 1. No edge from combining.

## 11. P3 as built (2026-11-12)

- **Page settings** (`lib/rankSettings.ts`): each ranking panel publishes the settings that shape its current ranking to
  `reit-viz:rank-settings:<k>` (localStorage, shallow-merged, with page + date) via `usePublishRankSettings`: Strength
  components; Earnings components + surprise basis; PCA cfg + half-life filter; Level cfg; Live signal cfg / rank-by /
  min record / enabled signal ids; Seasonal horizon / peers / peer level / calendar-only / lookback / min years / shrink
  (stocks mode only); Analogs conditions + horizon (daily only, from the Analogs page) and rank-by / min matches (from
  Rank the group). `resolveSettings(usePage)` in rankMatrixRun builds every column's settings; a page never opened
  stays on defaults. Header tooltip: "Settings: <page>, <date>" or "defaults". Switch: settings = page | defaults.
- **Column picker**: show / hide + move left / right, persisted. Hidden rankings aren't run and are out of Agreement,
  Split and Validate (Validate runs on whatever is shown, ≥ 2 columns).
- **Snapshots**: every finished run saves `snapshotOf` (per name [Agreement, percentile per column], rounded) to server
  prefs `reit-viz:rank-matrix:snapshots`; one per day per scope hash and settings mode, latest 30 per scope
  (`addSnap`). "Δ vs" picks one (default: the latest before today): Δ Agr column (sortable), ▲/▼ on cells that moved
  15+ points, NEW names, "was N" in the name card. Not saved above 1,500 names.
- Validate verdict now says when Agreement beat every single ranking without reaching t 2, and flags a consensus-names
  t ≥ 2 as a lead (one of nine tests).
- Prod P2 result (72 REITs, data to 2026-11-11): Agreement IC t 1.86 (best single ranking Analogs t 1.74), top − bottom
  third +0.36% (t 1.32); consensus names t 2.75, contested t 0.09 — a lead, not a proven edge (local, older data: t 0.43).

## 12. Pairs Validate (2026-11-12)

- `lib/pairMatrixValidate.ts` (pure): per month-end, each pair ranking's call (point-in-time) → `buildPairMatrix` as
  live → long the consensus leg for the next 21 days (A ÷ B log move on common dates, `pairFwdByMonth`). Tests: consensus
  trade (≥ min calls, capped at 3; and any calls), symmetric IC of the consensus position, strongest third, agreeing vs
  conflicted pairs, each ranking alone. Newey-West t on monthly means.
- Histories: Disloc via `pairHistory` (one pass per pair; identical to `pairNow` on the truncated series — test in
  test-disloc-rank) in the disloc worker (`history`); Seasonal pairs via `rankSeasonalMany` on the ratio bars; Relative
  earnings from `computePairEarnings` months. The Pair Book is left out (no history, only saved snapshots).
- Golden test §7: noisy calls on a planted move → consensus t 9.4 beats every single ranking, agreeing > conflicted;
  noise → t 0.5.
- Local (370 same-sub-industry pairs, 59 month-ends, data to 2026-07-24): consensus +0.09% / 21d (t 0.50); any calls
  +0.28% (t 1.14); each ranking alone |t| < 1. No edge.
