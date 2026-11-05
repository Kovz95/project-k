# Pair Rank — top-down multi-timeframe ranking ("trade the trend of the highest timeframe") — plan

_Drafted 2026-11-04. Status: **PLAN — awaiting go.** Companion to `docs/pair-rank-plan.md`
(§14 hourly frequency), `docs/pair-rank-custom-composite-plan.md` (gates, combine rules,
per-member ranks / Validate) and `lib/mtfData.ts` (the no-look-ahead H→D→W→M maps MTF Setups
uses)._

## 0. Ask (user's words)

> "make a new plan to implement a way to pair rank but in order of the highest time frame —
> the same concept behind trading the trend of the highest time frame"

## 1. What the concept means for a pair tournament

Top-down trading: the **highest timeframe decides direction**; lower timeframes may only
**confirm, time or abstain — never overrule**. A weekly uptrend in A/B that the daily is
pulling back against is a *pullback in an uptrend* (a buy-the-dip candidate), not a
short. A daily uptrend the weekly disagrees with is *counter-trend* and gets no weight.

Applied to Pair Rank, every pair (A, B) gets one verdict per timeframe rung —
`s_M, s_W, s_D, s_H` — from the same kernel that runs today at H / D / W, and the final
verdict is built **lexicographically from the top rung down** instead of averaged:

| Rule | Final verdict `s` | Reads as |
|---|---|---|
| **ladder** (default) | `s_top` if `|s_top| ≥ τ`; else fall through to the next rung; … | "the highest timeframe that has an opinion decides" |
| **confluence** | `sign(s_top) · ( w_top·|s_top| + Σ_lower w_k · max(0, sign(s_top)·s_k) )` | "lower rungs can only add in the top rung's direction" |
| **stack** | `sign(s_top) · |s_top| · (aligned rungs / rungs)` | "strength × how many timeframes agree" |

All three are odd in every `s_k` (each `s_k(−x) = −s_k(x)` already — the tested invariant),
so the N×N matrix stays exactly antisymmetric and every downstream tool (aggregation,
triangles, overrides, Validate, Weekly Ranks hand-off) works unchanged.

Beside the verdict, each pair carries an **alignment** `a ∈ {0..R}`: how many of the R
rungs agree with the top rung's sign (top undecided ⇒ `a = 0`). Alignment is the new
sorting / filtering axis: "3/3 aligned" pairs first, "pullbacks" (top decided, lowest rung
opposed) called out, counter-trend pairs demoted.

### 1.1 Honest answer first

- **It is not expressible today.** Pair Rank runs ONE frequency per run (H / D / W since
  2026-11-04). The composite's gates (C2) scale confidence but all judges see the same
  frequency, so "weekly trend gates the daily verdict" cannot be built from the editor.
  Stretching daily lookbacks ×5 (50-week MA ≈ 250-day MA) approximates a weekly judge
  but not *weekly bars* (a completed weekly close is a different object from any daily
  close) and nothing approximates hourly from daily.
- **MTF Setups already does the single-name version** (`lib/mtfData.ts` bundles H/D/W/M
  with strict no-look-ahead index maps; `mtfEngine` backtests cross-TF conjunctions). This
  plan reuses that data discipline, not its UI.
- **Expect the backtest to be the deliverable.** On the 72–75 REITs no single-frequency
  preset showed |IC t| > 1.3 (`pair-rank-plan.md` §13). Top-down may or may not help; the
  Validate design below is built to answer "does HTF-first beat plain daily, and do
  aligned pairs out-return pullbacks and counter-trend pairs?" — which is the whole point.
- **Monthly does not exist in Pair Rank yet.** It is a 15-line addition (resample like
  weekly) and is needed for a real "highest timeframe" ladder on REITs.

## 2. Target design

### 2.1 Kernel (`lib/pairRank.ts`, pure, tested)

- **`Frequency` gains `"monthly"`** — `monthKey(date)` beside `weekKey`;
  `alignedLogRatio` collapses per month exactly as it does per week. `FREQ_CAL.monthly`
  = month-end rebalances, horizons [3, 6] bars (3M / 6M), 12 bars/yr. `FREQ_LABEL.M`.
- **Completed-bar cut.** `alignedLogRatio(a, b, wk, { dropPartial })`: when the last
  key's period is not complete at the panel's last date, drop it. Completion mirrors
  `mtfData` (`lastWeeklyComplete` / `isMonthComplete`): a week is complete when its
  last bar is a Friday or the next bar's week differs; a month when the next bar's month
  differs or the calendar month has ended. Live default **completed-only** for M / W
  rungs (a forming weekly bar is not a weekly verdict); a toggle lets the user include the
  forming bar, clearly labelled. Validate always completed-only.
- **Rung payloads.** `ChunkPayload` gains `rung?: { freq, dropPartial }` — no change to
  the scoring loop; a ladder run is simply R chunk runs over the same pair range with
  different `freq` (M / W / D read the daily panel; H reads the hourly panel from
  `pairRankSeries`). Output per rung: `s_k, conf_k, parts_k` (per-judge parts kept, so
  per-judge ranks / per-member Validate still work *per rung*).
- **`combineRungs(rungs: VerdictMatrix[], cfg: LadderCfg): { m: VerdictMatrix; align: Int8Array; topDecided: Uint8Array }`**
  `LadderCfg = { rungs: Frequency[] (top first), rule: "ladder" | "confluence" | "stack", tau, weights?: number[] }`.
  Conf of the combined verdict = conf of the rung that decided (ladder) or the weighted
  mean of contributing rungs (confluence / stack). Tested: antisymmetric, `align` symmetric,
  `rule: ladder` with one rung reproduces that rung bit-for-bit.
- **`judgeHash`** adds `ladder` only when set (single-frequency hashes unchanged, so
  existing overrides / snapshots / alerts keep their keys).
- **As-of scoring for Validate.** `scorePairsAtDates` per rung with the daily `endIdx`;
  for M / W rungs `dropPartial` applies *at the as-of date* (the week containing the
  rebalance date is dropped unless the date is its last bar); for the H rung the daily
  `endIdx` maps to the first hourly bar with date > as-of (`hourlyEndIdxFor(dates_h,
  asOfDate)` — the `hourlyToDaily` discipline from `mtfData`, inverted).

### 2.2 Page (`pages/PairRank.tsx`)

- **Frequency control becomes a mode.** `single` (today's H / D / W / M buttons) or
  `ladder`: a rung picker (ordered chips, top first; defaults **W → D → H**; M available),
  rule select (ladder / confluence / stack), `τ` reused, optional per-rung weights for
  confluence / stack, "completed bars only" checkbox (default on). `cfg.ladder` persisted
  with the rest of the config; `prk-ladder-*` testids.
- **Run.** Loads the daily basis once and the hourly series only when H is a rung
  (price basis only, as today). One worker pool, R× the chunk jobs (job carries its rung);
  per-rung chunks stitched into R matrices, then `combineRungs`. `RunResult` gains
  `ladder`, `rungs: { freq, s, conf, parts }[]`, `align`, `topDecided`; slimmed for n > 90
  like `parts` today.
- **Ranking tab.** Final order from the combined matrix (same aggregations). New columns,
  modelled on the per-judge rank columns (§8 of the composite plan): one **rank per rung**
  (`W #`, `D #`, `H #`, from each rung's own matrix — no extra scoring) and **Aligned**
  (mean alignment of the name's decided pairs, e.g. `2.6 / 3`). Rows whose rung ranks
  disagree with the final rank by > n/4 are tinted amber (as judge ranks are today).
- **Banner.** `· W▸D▸H ladder ·` in place of `· D ·`; the rung count and rule in the
  tooltip. Per-rung "data to" (the weekly rung may end on last Friday while H ends today).
- **Calls tab.** Each call shows its rung verdicts as three small signed bars and an
  alignment badge (`3/3`, `2/3 pullback`, `1/3`). New filter: min alignment (default R−1).
  A **"Pullbacks"** view lists pairs where the top rung is decided and the *lowest* rung
  currently opposes it — the classic entry list. Weekly Ranks hand-off pins carry the
  alignment in their note.
- **Pair detail overlay.** Stacked ratio charts per rung (reusing `PairDetailCharts`
  with its existing D / W / M display frequency; the H rung shows session closes as the
  hourly run does today) with each rung's verdict and `why` text beside it.
- **Logic Check.** Unchanged (works on the combined matrix). A note explains that ladder
  verdicts are non-linear even for linear judges, so cycles can appear where single-W
  showed 100% consistency — that is the rule, not a bug.

### 2.3 Validate (the point of the exercise)

Walk-forward on the daily axis at month-ends (today's calendar), per rebalance date:
score each rung as-of (completed bars only), combine, aggregate, measure. Three additions:

1. **Rung comparison table.** One row each for `ladder`, `confluence`, `stack`, and each
   single rung (`M`, `W`, `D`, `H`) run with the same preset — IC / t / hit / Q1−Q5 at 1M
   and 3M. Answers "does top-down beat the best single frequency?" in one table.
2. **Alignment buckets.** Forward pair return (`Δlog(A/B)` in the top rung's direction)
   bucketed by alignment at the rebalance date: `R/R` aligned, `R−1/R` (one dissenter,
   split by *which* rung dissents — lowest = pullback), `≤ R−2`, and *counter-trend* (top
   decided, lowest two opposed). Mean, hit rate, t across dates, count. This is the
   direct test of the trading thesis.
3. **Per-rung "By member"** reuses the existing By-member table with rungs as the
   members (each rung's own votes aggregated the same way).

Same worker `validate` message (payload gains the rung list); horizons stay daily
(21 / 63 bars) because rebalances are monthly — the H rung only changes the *verdict*,
not the return window.

### 2.4 Nightly alert (`lib/pairRankAlert.ts`, `server/alerts/adapters.ts`)

`PairRankRunCfg.ladder` — the engine runs the rung loop inline (same `combineRungs`),
loads hourly only when H is a rung. Alert hits gain `align` in their detail. Existing
alert specs have no `ladder` → unchanged.

### 2.5 Per-rung presets (phase L4)

The classic variant is **HTF trend + LTF pullback**: W rung scored with "Ride relative
strength", H rung with "Fade the extreme", combined with `confluence` so the H reversion
vote only counts when it points *with* the weekly trend. `cfg.ladder.presets?: Record<Frequency, presetId | "run">`
("run" = the toolbar preset). Hash includes per-rung presets. Validate's rung table then
compares "W trend + H pullback" against "W trend alone".

## 3. Phases

| Phase | Scope | Size |
|---|---|---|
| **L0** | `monthly` frequency (single mode) + completed-bar cut + `FREQ_CAL.monthly`; tests | S — ships on its own |
| **L1** | `LadderCfg`, `combineRungs`, rung runs in the worker, mode control, Ranking rung-rank + Aligned columns, banner, hash; tests (antisymmetry, single-rung identity, alignment symmetry) | M |
| **L2** | Calls alignment badges / filter / Pullbacks view, pair-detail stacked rungs, Weekly Ranks hand-off note | M |
| **L3** | Validate: as-of rung scoring (incl. hourly end-index map), rung comparison table, alignment buckets, per-rung By member | M–L |
| **L4** | Per-rung presets (HTF trend + LTF pullback) + alert engine support | S–M |

L0 → L1 → L3 is the minimum that answers the question; L2 / L4 are the trading UI on top.

## 4. Verify

- Golden tests (`scripts/test-pair-rank.ts`): monthly collapse; partial-period drop at
  the tail and at an as-of date; `combineRungs` antisymmetry for all three rules on random
  rung matrices; ladder with one rung ≡ that rung; alignment symmetric and 0 when top
  undecided; hourly end-index map strictly no-look-ahead (hourly bars of the as-of date
  excluded, next session's first bar included).
- Browser probe (`verify-pair-rank-ladder.mjs`, same scaffold as the hourly probe,
  prefs / workspaces blocked): ladder run W▸D▸H on the full scope, rung-rank columns
  populated and the `W #` column equal name-for-name to a single-W run in the same
  session (cached closes — prod extends prices intraday, so never compare across reloads);
  Calls alignment filter; Validate rung table has 7 rows and the alignment-bucket block.
- Alert worker in-page probe as done for hourly (`runPairRankOrder` with `ladder`).

## 5. Decisions for the user (defaults chosen; none block L0)

1. **Default ladder:** W → D → H (M available). Monthly on ~75 REITs gives few bars for
   σ-based judges; make M opt-in.
2. **Default rule:** `ladder` (pure top-down). `confluence` is the "add only in the
   trend's direction" variant; `stack` is the agreement-weighted one.
3. **Completed bars only** for M / W rungs by default; forming bar opt-in and labelled.
4. **Alignment filter default on the Calls tab:** R−1 (allow one dissenter).
5. **Validate rebalances stay monthly** with daily horizons; a weekly-rebalance ladder
   Validate is possible later via `FREQ_CAL` but multiplies the cost by ~4.

## 6. Risks

- **Cost:** R tournaments per run (≈ R × 1.7 s locally on 2,628 pairs; Validate R × today's
  cost). Acceptable at R ≤ 4; the worker pool already handles chunking.
- **Hourly depth:** Yahoo-only hosts have ~2 y of 60m bars; the H rung's Validate window
  is therefore shorter than the daily rungs' — the rung table must show each rung's
  period count, not silently truncate the others to it.
- **Transitivity story changes:** ladder / confluence are non-linear, so the Logic Check
  will show cycles for the trend preset where single-W showed none. Documented in-UI.
- **Interpretation:** a strong weekly verdict with the daily opposed is a *pullback*, not
  a disagreement — the Calls tab must present it that way or users will read ladder
  results as noisy.

## 7. Build notes — L0 + L1 (2026-11-04)

- **L0 (kernel):** `Frequency` gains `"monthly"` (`monthKey`, `periodKeys`), single-mode
  toolbar shows H / D / W / M. **Closed bars only** is now the default for W / M:
  `partialTailKey(dates, freq, end, today)` names the forming period (as-of: the next
  bar's key differs ⇒ closed; live tail: `isPeriodComplete` — Friday / week passed,
  last calendar day / month ended) and `alignedLogRatio(…, dropKey)` skips it.
  `ChunkPayload.partial` (+ `today`) re-includes the forming bar; the option enters
  `judgeHash` only when on, so existing W hashes / overrides / snapshots are unchanged.
  `FREQ_CAL.monthly` = the daily month-end calendar (W / M validate on the daily axis).
- **L1 (kernel):** `LadderCfg { rungs, rule }`, `RUNG_ORDER` (M▸W▸D▸H), `sortRungs`,
  `ladderKey` / `ladderLabel`, `combineRungs(rungs, rule, tau, confMin)` →
  `{ m, align, topDecided }`. Rules ladder / confluence / stack as in §1; when nothing
  decides, the top rung's own sub-τ reading is kept (neutral to the aggregation), so a
  one-rung ladder ≡ that rung. `judgeHash(…, ladder, partial)`.
- **L1 (page):** `cfg.mode` single | ladder, `cfg.ladder`, `cfg.partial`. A ladder run
  loads the daily basis once (+ 60m closes when H is a rung, kept in `hourlyClosesRef`
  so the charts keep the daily feed), builds one panel per feed, scores R× the chunk jobs
  (`freq` per job), stitches one matrix per rung, combines, and stores `rungs` (per-rung
  n×n, dropped when n > 90) + `align`. Ranking gets `W # / D # / H #` (each rung's own
  rank, same aggregation — `prk-rung-<freq>-<ticker>`) and **Aligned** (mean agreeing
  rungs over the name's top-decided pairs, `prk-align-<ticker>`; blank = the top rung
  never decided a pair for that name, e.g. a recent IPO short of weekly bars). Banner
  `W▸D▸H ladder`; pair detail shows each rung's verdict + `aligned a/R`; `why` strings
  are prefixed with the rung readings. Validate and Alert-me refuse ladder mode until
  L3 / L4. CSV exports the rung ranks + aligned.
- **Tests:** `scripts/test-pair-rank.ts` §23 (monthly, closed-bar cut, hash) and §24
  (all three rules antisymmetric / odd / bounded, single-rung identity, fall-through,
  alignment, confluence and stack arithmetic, hash).
- **Verified locally against prod's API** (`verify-pair-rank-ladder.mjs`): W # column
  equals a single-W run name-for-name (73/73); ladder order Spearman 0.98 vs single-W
  with 59/73 names moving (fall-through on W-neutral pairs); W▸D▸H run 2.0 s warm;
  Logic Check reports ~1% cyclic triangles on the ladder (non-linear rule, as §6
  warned). Monthly single run completes; note **min bars counts bars at the compute
  frequency** (as for hourly), so at M the default 126 means 10.5 years of closed
  months — lower it (≈ 36–60) for a monthly run or an M rung, or younger names' pairs
  stay neutral ("only N aligned bars").

## 8. Build notes — L3 ladder Validate (2026-11-04)

- **Kernel:** `combineRungPairs` is now the core (per-pair arrays, canonical i<j order)
  and `combineRungs` wraps it for matrices; it also reports `lowestAgrees`.
  `combineValidateRungs(rungVals, rule, tau, confMin)` combines each rung's as-of
  pair arrays date by date; `hourlyEndIdxFor(datesH, asOf)` is the strict
  session-boundary cut for the H rung (bars of the as-of day in, next session out);
  `alignmentBuckets(panel, lv, horizons, returnSeries, R)` buckets forward pair
  returns taken in the top rung's direction: **aligned** (all rungs agree),
  **pullback** (only the lowest rung dissents), **mixed** (a middle rung dissents,
  R ≥ 3), **counter** (≥ 2 dissent). Pooled mean / hit over pairs, t across dates
  on per-date means.
- **Page:** `runLadderValidation` — month-end rebalances on the daily axis (closed
  W / M bars only; the H rung scored on the 60m panel with `hourlyEndIdxFor`, then
  re-keyed onto the daily indices so every row shares the return axis and period
  count). One as-of result per rung, then rows for **the chosen rule, the other two
  rules, and each rung alone** (`<lab> ladder|confluence|stack`, `<F> alone`) in the
  existing compare table, ranked by 1M IC t. The chosen rule's entry carries the
  **By alignment** block (`prk-val-align`, rows `prk-val-align-<bucket>`). "Compare
  all presets" is ignored in ladder mode (the rung set is the comparison).
- **Tests:** `scripts/test-pair-rank.ts` §25 — pair core ≡ matrix combine for all
  rules, `lowestAgrees`, `hourlyEndIdxFor` strictness, date-by-date combine, bucket
  counts / sign on a planted panel.
- **First read on the 73 REITs, 2 y, trend preset, W▸D▸H** (`verify-pair-rank-ladder-val.mjs`,
  35 s): no rule beats the best single rung — **H alone** had the strongest 1M IC t,
  and the buckets do not line up with the thesis (aligned 1M +0.60% / 51% hit / t 1.2;
  pullback −0.64% / t −1.2; the only |t| ≥ 2 is the small "middle rung dissents"
  bucket, +1.31% / t 2.4 on 3.3k pair-dates). Honest answer, as §1.1 warned: on this
  universe and window, weekly-first ranking adds nothing measurable over daily or
  hourly alone. The table exists to keep saying so (or not) as data accrues.

## 9. Build notes — L4 per-rung presets + ladder alerts (2026-11-04)

- **Kernel:** `LadderCfg.presets` (per-rung JUDGE_PRESETS id; absent / "run" = the
  run's judges), `rungSpecs(lad, freq, runSpecs)`, `ladderPresets` / `ladderPresetLabel`
  ("W: trend · H: fade"), `classicPresets(rungs)` (top = trend, lowest = reversion),
  `PRESET_SHORT`. `ladderKey` appends `|p:weekly=trend,hourly=reversion` only when
  presets are set, so plain ladders keep their hashes.
- **Page:** per-rung preset selects (`prk-rung-preset-<freq>`) and a **trend ▸ pullback**
  button (`prk-ladder-classic`: classic presets + the Confluence rule, so the hourly
  fade vote only counts WITH the weekly trend). The run scores each rung with its own
  judges (result `specs` / parts / judge ranks = the top rung's); judge-series loading
  covers every rung's judges. Banner and Validate header carry the preset label; the
  rung-alone Validate rows are tagged (`W alone (trend)`, `H alone (fade)`).
- **Alert:** `PairRankRunCfg.ladder` + `partial`; `runPairRankOrder` runs the rung loop
  inline (daily feed + 60m feed when H is a rung, per-rung judges, `combineRungs`,
  overrides under the ladder hash) and returns `aligned` per name + `rungCount`; the
  adapter appends `· aligned a/R` to each hit. Alert-me no longer refuses ladder mode;
  the spec summary names the ladder.
- **Tests:** `scripts/test-pair-rank.ts` §26. Probe `verify-pair-rank-l4.mjs` (page +
  in-page alert engine; 73 legs, classic run 31 s cold, 10-leg alert run 1.2 s).
- **First read, classic W trend ▸ H fade, confluence, 73 REITs / 2 y:** 1M IC t −0.18;
  H alone (fade) −1.0; the plain-judges ladder of §8 still sits at ≈ 0.2. The
  pullback-entry framing does not rescue the thesis on this universe either — which is
  exactly what the alignment buckets of §8 (pullback bucket −0.6% / month) predicted.

## 10. Build notes — L2 trading UI (2026-11-05)

- **Calls tab (ladder results).** Every call carries its rung verdicts as three small
  signed bars (`prk-rung-bars`, top rung first, muted when undecided) and an alignment
  badge (`prk-call-align-<k>`: `3/3`, `2/3`, `2/3 pullback` …). "pullback" = top rung
  decided and the *lowest* rung currently opposing it. New **min aligned** filter
  (`prk-calls-min-align`, default R−1 = at most one dissenter) gates the list AND the
  pins handed to Weekly Ranks. A view toggle (`prk-calls-view-calls` /
  `prk-calls-view-pullbacks`) swaps in the **Pullbacks** list (`prk-pullbacks`,
  `prk-pullback-<k>`): intra-group pairs where the top rung is decided and the lowest
  rung opposes it, oriented in the top rung's direction and ordered by its margin — the
  setup list, not the ranking (under the `ladder` rule such a pair may still be a strong
  combined call; under `confluence` it is muted). Raw rung reads; overrides act on the
  combined matrix only.
- **Weekly Ranks hand-off.** `WeeklyRanksImport.note` → `RankList.note` (shown as a
  hover line, `wr-list-note`): the ladder + rule, pin counts by alignment class and, per
  pin, `A ▸ B a/R [pullback] (W … · D … · H …)`. Single-frequency imports carry no note.
- **Pair detail.** `PairDetailCharts` gains `stack?: StackedChart[]` — one chart per rung
  in place of the single ratio chart (z chart stays underneath). M/W rungs open at the
  weekly / monthly display frequency of the daily pair series; D at daily; H shows the
  session closes of the 60m series it was judged on (`hourlyClosesRef`, loaded on demand
  when a restored result lacks them). Each chart carries a caption with that rung's
  verdict, s, conf and its own judge text (`RunResult.rungs[].whys`, kept per rung now).
  Testids `prk-detail-rung-<freq>`. Because the rung charts have different bar counts,
  `usePairChartSync` gained a `"time"` mode (sync the visible date range, not bar
  indices) that only the stack uses — the plain detail and every other surface keep the
  logical sync.
- **Logic Check.** `prk-logic-ladder-note`: ladder verdicts are non-linear, so cycles may
  appear where a single-frequency run was transitive.
- **Probe:** `verify-pair-rank-l2.mjs` (local + PROD with prefs/kv blocked): badges and
  floor, min-aligned 0 / 3 bounds, pullback rows with top-with / lowest-against bars, rung
  stack with the H chart on session closes and W/D sharing one date window, Logic note,
  Weekly Ranks note parsing, and a single-frequency regression (no ladder UI, plain ratio
  chart). First local run: 73 legs, W▸D▸H ladder, top-60 calls at ≥2/3 → 42 fully
  aligned, 9 pullbacks, 9 other; 60+ pullback setups at τ 0.1.
