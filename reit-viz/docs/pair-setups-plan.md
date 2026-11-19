# Pair Setups — pair verdicts + 1..N stock ranking from the MA / pullback study (plan)

Status: PLAN (2026-11-19). Research behind it:
`docs/ma-extension-study-results.md` (rev. 1–8) and `scripts/study-ma-pairs.ts`.

**User decisions (2026-11-19):**
1. Inside Pair Rank, as a leg-aware "Setups" model.
2. Learned walk-forward verdict model.
3. Defaults EMA 50-day + EMA 20-week.
4. **HARSI filters (F8) included in the first build.**

## Build notes (2026-11-19) — P0–P3 BUILT

- **Engine** `lib/pairSetups.ts` (pure):
  - per-leg prep: % from the daily MA, % from the last completed week's MA,
    own-history distance percentile, 63-day return, daily and weekly HARSI quintiles;
  - pair daily / weekly ADX + ROC states, both orientations;
  - **18 features** signed toward leg A, exactly antisymmetric. The state
    features are averaged across the two orientations: f = (g_A − g_B) / 2;
  - ridge and the walk-forward fit helpers.
- **Run** `lib/pairSetupsRun.ts`:
  - per month-end and horizon (21 / 42 / 63), a cross-sectional ridge on pair
    log spreads (entry at the next close);
  - model at date t = mean of past coefficients from dates with d + 1 + h ≤ t
    (purged), Newey-West t, shrunk by t² / (t² + 1);
  - z = edge ÷ √Σ(f·se)²; verdict = tanh(z / 2);
  - 1..N order via Pair Rank's own `aggregate` / `orderByScore` / `nameStats`;
  - out-of-sample validation (top − bottom fifth, rank IC, pair IC, call spread
    and hit rate vs 50 %, early / late halves);
  - `asOf` for the look-ahead test.
- **Worker** `workers/pairSetups.worker.ts`: loads Yahoo OHLC + adjusted closes for
  every leg and VNQ through `lib/yahooBars.loadBars`, drops a partial session bar,
  and runs the model.
- **UI** `components/pairRank/PairSetupsTab.tsx`, the **Setups** tab in Pair Rank:
  - Run; 1M / 2M / 3M switch;
  - daily / weekly MA pickers (Hull warning); call threshold |z|; ranking method;
    market-HARSI toggle;
  - views Ranking / Pair calls (search, calls-only, detail, Open in Pairs) /
    Model / Validate;
  - stale banner; settings persisted in `reit-viz:pair-rank:setups-v1`;
  - hints `prk-setups-*`.
- **Deviation from §3:** Setups runs as its own model in the tab, with its own
  worker. It reuses Pair Rank's ranking functions and scope, but is **not** a
  leg-aware judge kind inside the composite kernel. That keeps the existing Pair
  Rank runs, Validate and alerts untouched. Folding it into the composite (so it
  can be mixed with other judges) is still possible later (§3).
- **Tests:**
  - `scripts/test-pair-setups.ts`: pair states = study script (667 k / 667 k);
    the study's R1 SMA 50 combo cell reproduced exactly (27 bp, t 2.02, 3,791
    days); antisymmetry; fit recovery; full run.
  - **No look-ahead:** asOf 2022-06-30 on full data = data cut there,
    7,038 / 7,038 calls identical.
  - `verify-pair-setups.mjs`: browser suite.
- **Out-of-sample record** (71 names, 2012–2026, all 18 features):

  | Horizon | Ranking top − bottom | Rank IC | Pair calls | Hit rate vs 50 % |
  |---|---|---|---|---|
  | 1M | +32 bp (t 1.2) | 0.019 | +20 bp | +1.9 pp (t 1.8) |
  | 2M | +78 bp (t 1.6) | | +31 bp | |
  | 3M | +70 bp (t 1.2) | 0.029 | +34 bp | |

  Positive, but not significant. Stronger before 2019 (3M top − bottom +108 bp,
  t 2.7) than after.
  - Adding extension × combo interactions made it slightly worse, so they were
    not kept.
  - Today's 1M model is weak (max |t| 1.9), so few pairs clear |z| ≥ 1. 2M and 3M
    have hundreds.
- **Not built:** P4 (nightly alert, Pair Book hookup); the composite-kernel
  integration.
- **v2 (2026-11-19), `docs/pair-setups-v2-plan.md` / `-results.md`:**
  - 9 pre-registered variants; none beat v1.
  - On the 2021 → today holdout, v1 has **no edge**: the criteria flipped sign
    after 2021.
  - The tab now shows the before / since-2021 split (banner, Model, Validate).
  - The Setups settings save with the Pair Rank workspace tab (`setups` key).
  - Alert and Pair Book are held.

## 1. What the user asked for

For **every pair** in the universe:
- a conclusion: **long A / short B** (or no call), with a strength;
- the conclusion built from the criteria in the study;
- **every stock ranked 1..N** from all of its pairs, like the Pair Rank page;
- a switch between **1, 2 and 3 month** horizons.

## 2. What the app already has

**Pair Rank** (`pages/PairRank.tsx`, `lib/pairRank.ts`, workers) does most of the frame:
- every unordered pair gets a signed verdict s(A,B) ∈ [−1, +1] from "judges";
- the antisymmetric N×N matrix becomes a **1..N order** (mean / Copeland / Bradley-Terry);
- conflicts and cyclic triangles are surfaced;
- tabs: Rank / Ratios / Matrix / Logic / Validate / Calls;
- walk-forward **Validate** at month-ends (1M / 3M), nightly alert, snapshots, Pair Book, Charts hand-off, judge builder, scope by universe / basket / group.

**The gap:** a Pair Rank judge sees only the pair's **log-ratio** (or one metric's ratio / spread). Our rules also need **each leg's own state**:
- is each leg above or below its MA, and how far;
- each leg's distance percentile versus its own history.

None of that can be read off the ratio alone. (`lib/maPairRanking.ts` is unrelated: it ranks MA-crossover optimizer configs.)

## 3. Recommended design

**A "Setups" model inside Pair Rank**, implemented as a new judge kind, **leg-aware judges**:

- **Kernel extension** (`lib/pairRank.ts`). A judge may define
  `scoreLegs(A: LegView, B: LegView, x)`, where each `LegView` carries the
  leg's precomputed per-bar series (adjusted close, % from MA, own-history
  distance percentile, trailing returns).
  - Antisymmetry by construction: `scoreLegs(B, A, −x) = −scoreLegs(A, B, x)`.
  - The existing self-check gains a leg-swap test.
- **Reuse everything else as is:** the verdict matrix, the 1..N aggregation,
  conflicts, Validate, snapshots, alerts, pair detail, Charts hand-off, scope
  selectors.
- **Alternative:** a standalone "Pair Setups" page that calls Pair Rank's
  `aggregate` / `nameStats`. Less kernel work, but it duplicates the page shell,
  Validate, alerts and snapshots. Not recommended.

## 4. The criteria (features), each signed toward leg A, no look-ahead

| # | Feature | Definition (from the study) |
|---|---|---|
| F1 | Side × extension | Both above → sign(dist_A − dist_B). Both below → sign the other way (the deeper leg wins ≤ 1 month). One above / one below → sign(above leg) |
| F2 | Weekly pair trend | sign of the ratio's ROC over 14 completed weeks; strict variant = weekly ADX(14) rising too |
| F3 | Daily pullback | sign of the ratio's ROC over 14 trading days |
| F4 | Combo | weekly WITH A and a daily pullback against A → toward A; weekly AGAINST A and the daily bounced toward A → away from A |
| F5 | Percentile cells | both legs in their bottom quintile → toward the more depressed; Q5 vs Q1 / Q2 → horizon-dependent (bounce ≤ 1 week, stretched leg over 3 months) |
| F6 | Extension × momentum | Δ 3-month return of the more extended leg: ≥ +10 pp → toward it; similar / worse → away over 1 month |
| F7 | Same return → nearer leg | both above, 3-month returns within 2 pp → toward the leg nearer its MA |
| F8 (phase 2) | HARSI | market (VNQ) HARSI quintile as a gate; each leg's daily HARSI cooled vs hot; weekly HARSI hot |

**Defaults:**
- MA: **EMA 50-day** for daily distance, **EMA 20-week** for daily-on-weekly.
- Any app MA type and length is selectable, including Hull. Short Hull lengths
  get a warning, since the study found they break the extension rule.
- ROC / ADX: 14 bars.
- Percentiles: the app's own-history expanding-window method.

## 5. The verdict model

Two options:

- **A. Rulebook (fixed).** The study's playbook as fixed votes per horizon.
  Transparent, but frozen at today's research.
- **B. Learned walk-forward (recommended).** For each horizon (21 / 42 / 63 trading days):
  - fit an **additive model** over F1–F7 on pair spreads, re-estimated at each
    month-end from **past data only** (expanding window);
  - **shrink toward zero** (ridge / empirical-Bayes), so thin cells can't dominate;
  - per pair, output the **expected spread** for the horizon, a confidence
    (edge ÷ its standard error), and **each feature's contribution** (the "why"
    in the pair detail);
  - s = tanh(edge ÷ scale); conf = from the t-stat.

  This uses the study's rules as the features, so it stays interpretable, but
  lets the weights move with the horizon and with new data.

## 6. Horizons: 1M / 2M / 3M

- Add 42 trading days to the daily calendar for this model.
- The model is fit separately per horizon, so switching the horizon re-scores
  every pair and re-ranks.
- The study never measured 2 months directly. Validate will show it.

## 7. Ranking and views

- **Rank tab:** 1..N order. Per stock: rank, net score, how many pairs it's the
  long vs the short leg in, its strongest pair calls, its sub-industry.
- **Matrix and Calls tabs:** every pair's call (LONG A / SHORT B), strength,
  expected spread, cell (side, weekly / daily state, quintiles), hit rate.
- **Pair detail:** ratio chart with the 14-day / 14-week ROC windows, both legs
  vs their MAs, feature contributions.
- **Validate:** walk-forward at month-ends for 1 / 2 / 3 months.
  - Top-quintile minus bottom-quintile of the 1..N ranking.
  - Pair-call hit rates and spreads.
  - The same by feature and by cell.
  - Early / late halves.

## 8. Performance

- 75 names → 2,775 pairs. Per-leg series, percentiles and pair states take
  ~3 s in the study script. Validate on ~190 month-ends is cheap.
- Bigger scopes (Global Universe) grow N². Reuse Pair Rank's large-run handling
  (tiles, `LARGE_RUN_LEGS`) and its within-group pairing.
- Everything heavy runs in a Web Worker (app rule).

## 9. Phases

- **P0 Engine.** `lib/pairSetups.ts` (pure): per-leg views, pair daily / weekly
  states, features F1–F7, ported from `scripts/study-ma-pairs.ts`. Golden tests
  must reproduce the script's numbers.
- **P1 Model.** Walk-forward additive model per horizon (21 / 42 / 63) with
  shrinkage, plus the worker.
- **P2 Pair Rank integration.** Leg-aware judge kind and the "Setups" preset;
  verdict matrix → 1..N; pair detail "why"; 1M / 2M / 3M switch; MA picker.
- **P3 Validate.** Setups at 1 / 2 / 3 M, by feature / cell; snapshots; CSV.
- **P4 (optional).** Nightly alert ("new top-ranked pair calls"), Pair Book hookup.
- **P5 Verify.** Parity with the study scripts, browser suite, prod verify after deploy.

## 10. Expectations

- The per-pair edges are small: ~+0.3 % per month, 52–55 % hit rate. A single
  pair call is a tilt, not a forecast.
- The ranking should do better than single calls, because it aggregates
  ~74 pairs per name. Validate will say by how much.
- Trading costs are not in the study.

## 11. Open questions

1. **Home:** inside Pair Rank as a leg-aware "Setups" model (recommended), or a
   standalone page?
2. **Verdict model:** learned walk-forward (recommended), or the fixed rulebook?
3. **Default MA:** EMA 50-day + EMA 20-week (recommended), or something else?
4. **HARSI filters (F8):** now, or in a second pass (recommended: second pass)?
