# Pair Rank — fleshing out the Custom composite — plan

_Drafted 2026-10-29. Status: **C0 SHIPPED cb6811b, prod-verified 2026-10-29** (per-judge series — §6);
**C1 SHIPPED e1374f9, prod-verified 2026-10-29** (value + estimates judges — §7); per-judge rank
columns SHIPPED 1b5733f (§8); **C4 per-judge Validate SHIPPED 3149954, prod-verified 2026-10-29**
(§9); **C4 fitted weights SHIPPED c948edd, prod-verified 2026-10-29** (§14); **C2 gates SHIPPED b0ec265, prod-verified 2026-10-29** (§10); **C3 combination rules SHIPPED
5cf5568, prod-verified 2026-10-29** (§11); **C5 events & flow + C6 composites library / self-check SHIPPED 844e699, prod-verified
2026-10-29** (§12–13). Every phase of this plan is now shipped._
Companion to `docs/pair-rank-plan.md` §4 and `docs/pair-rank-by-classification-plan.md`._

## 0. Ask (user's words)

> "can you also build a plan to flesh out the custom composite more? Is it comprehensive in what
> you can score on or is there more that could be added"

## 1. Honest answer first

**Comprehensive on the pair chart's own technicals; thin everywhere else.** Today a composite
is a weighted mean of judges that all look at ONE series — the pair's log-ratio (or, since
2026-10-29, spread) of ONE basis metric — through a technical lens:

| What you can score on today | Judges |
|---|---|
| Trend of the pair series | `mom` (3/6/12M in σ), `maTrend` (50/200 MA distance + slope), `hh` (higher highs/lows) |
| Reversion of the pair series | `zRev` (rolling/expanding z, DF-gated), `pctRev` (trailing percentile, DF-gated) |
| Breakout of the pair series | `donch` (fresh N-bar high/low, decayed) |
| Oscillators of the pair series | `rsi`, `macdH` |
| ~33 Universal Screener **technical** signals re-aimed at the pair series (`catalog:*`) | EMA/SMA crosses, z-extremes (plain/frac-diff/robust/winsorized), min-max, percentile rank/band, detrend residual, IQR fences, rank ROC, band persistence, dispersion regime, TD Setup/Countdown/DeMarker, … |

Per judge: weight, sign (ride/fade), numeric params. Composite: `s = Σ w·sign·s_j / Σ w`,
`conf = min(conf_j)`. One basis per run.

**What is missing** (each is a real question an analyst asks of a pair that no judge can
express today):

1. **Fundamentals / relative value inside a composite.** You can run the whole tournament on
   a multiple or a yield, but you cannot mix "ratio momentum on price" with "A's P/FFO z vs
   B's" in one composite — every judge sees the same basis.
2. **Hedge quality.** Nothing scores whether the pair is a *tradeable* pair: correlation,
   cointegration (ADF/half-life — only `zRev`'s DF gate touches this), beta stability, relative
   vol. The Pairs Screener computes all of it; Pair Rank ignores it.
3. **Events / catalysts.** Earnings reactions, guidance changes, rating changes, short-interest
   moves, estimate revisions — the catalog's `event` and `fundamental` families are explicitly
   excluded from the judge bridge.
4. **OHLC / volume.** Pairs are close-only, so ATR-normalised moves, gaps, volume-confirmed
   breakouts (7 OHLC + 1 volume catalog signals) are excluded.
5. **Regime gating.** Only `zRev`/`pctRev` have a stationarity gate. No trend-regime (ADX /
   Choppiness / Hurst), no vol-regime, no "only trust reversion when the spread is stationary
   AND calm".
6. **How judges combine.** Weighted mean only. No rank-average, no vote / agreement requirement
   ("≥2 of 3 must agree"), no veto judge, no non-linear combination, no learned weights.
7. **Knowing what each judge contributes.** The pair detail shows per-judge parts, but
   Validate reports only the composite's IC — you cannot see which member carries the signal.
8. **Spread-basis awareness.** Catalog judges rebuild a "close" series as `exp(x)`, which is
   right for a log-ratio and merely monotone-correct for a spread; `relVal`-style judges that
   want the raw multiple ratio do not exist.

## 2. Target design

### 2.1 Per-judge series (the one change that unlocks fundamentals)

`JudgeSpec` gains an optional **`series`**: `{ metric: string; mode: "ratio" | "spread" }`.
A judge with no `series` scores the run's basis (today's behaviour). A judge with one scores
the pair built from THAT metric. The run loads every distinct `(metric, mode)` the composite
needs (N fetches per series, cached per leg as `closesRef` already is), builds one panel per
series, and the chunk payload carries `seriesByKey`; `scorePairChunk` aligns each judge's
series pair-wise exactly as now. Antisymmetry is untouched (each series is still x with
x(B,A) = −x(A,B)). Validate scores each judge on its own series as-of each date — forward
returns stay price returns.

This alone makes these composites possible: "price momentum + P/FFO ratio z (fade) + FY1 FFO
growth spread (ride)".

### 2.2 New judge families

| Family | Judge | Score on x (or on the two legs) | Needs |
|---|---|---|---|
| **value** | `relZ` | −tanh(z of the multiple ratio, rolling L / expanding) — the existing `zRev` without the DF gate, on a valuation series | §2.1 |
| **value** | `relPct` | −(2·pct − 1) of the multiple ratio | §2.1 |
| **estimates** | `revDiff` | tanh((rev_A − rev_B)/σ): 1/3M estimate-revision momentum of A minus B (workbook FY1/FY2 series, chain-linked across the FY roll like /attribution) | per-leg series, not a pair series |
| **estimates** | `growthDiff` | tanh((g_A − g_B)/σ_xs): forward growth spread, cross-sectionally scaled | per-leg |
| **hedge** | `coint` | **confidence modifier**: ADF/DF t-stat and half-life of the pair series → conf ∈ [0,1] (reuses `pairsScreenerEngine.adfTest`, `correlationDislocationScan`) | — |
| **hedge** | `corrStab` | **confidence modifier**: rolling-ρ level and stability (e.g. ρ_63 vs ρ_252) | — |
| **hedge** | `relVol` | optional tilt: prefer the leg with lower realised vol at equal signal (sign-flippable) | per-leg |
| **event** | `earnDrift` | post-earnings drift: sign × decay of the last reaction-bar move of A minus B (lib/earningsReaction) | event dates |
| **event** | `ratingsDelta` | net rating/PT changes A − B over 1M (Ratings engine) | per-leg |
| **event** | `siDelta` | short-interest change A − B (SI Δ metrics already exist as series → §2.1 covers it) | §2.1 |
| **regime** (modifiers) | `trendGate` | conf × f(ADX / Choppiness / Hurst of x): trend judges trust trending regimes, reversion judges trust choppy ones — a **per-judge** gate | indicator registry kernels |
| **regime** | `volGate` | conf × f(realised vol of x vs its history) | — |
| **ohlc** | `atrMove`, `gapBreak`, `volConfirm` | the 7 OHLC + 1 volume catalog signals, once the run can load OHLC per leg (lib/basketOhlc / fetchTickerOHLCV) | OHLC loader |

"Per-leg" judges break the "one series x" contract: they score `f(A) − f(B)`, which is
antisymmetric by construction. The kernel gets a second judge shape `scoreLegs(a, b, ctx)`;
the golden antisymmetry test covers both shapes.

### 2.3 Combination rules (composite `combine`)

- `mean` (today), `rankMean` (each judge's s rank-transformed across the run's pairs before
  averaging — immune to one judge's scale), `vote` (sign agreement: s = share of agreeing
  judges, with `minAgree`), `veto` (any judge below −τ zeroes the composite), `geo` (signed
  geometric mean — rewards unanimity).
- **Modifiers vs voters.** `coint`, `corrStab`, `trendGate`, `volGate` multiply confidence;
  they never vote. The editor shows them in a separate "Gates" block.
- `conf` stays `min` by default with `mean` as an option.

### 2.4 Seeing what carries the signal

- Validate gains a **per-judge breakdown**: IC / t / hit per member (score each member alone
  as-of each date — same worker pass, one matrix per judge; cost = judges × today's cost) and
  the composite. Reuses the existing walk-forward; rows get `byJudge`.
- A **"Fit weights"** button (walk-forward ridge on member scores → forward return, like
  `/ranker`) proposes weights; the user applies them to the custom spec. Shown with the
  out-of-sample IC so it is a suggestion, not a trap.

### 2.5 Editor

Grouped judge menu (Trend / Reversion / Breakout / Oscillator / Value / Estimates / Hedge /
Event / Regime / Screener catalog), per-row series picker (MetricPicker + ratio/spread) when
the judge supports it, "Gates" block, combine selector, **antisymmetry self-check** button
(runs the golden test on random series for the current spec in the worker), save/load as
named composites (PagePresets already captures `cfg`; add a dedicated "Composites" library in
server prefs so they are shareable across scopes).

## 3. Phases

| Phase | Deliverable | Files |
|---|---|---|
| **C0 — per-judge series** | `JudgeSpec.series`, multi-series panel + payload, run / validate / alert loaders, editor series picker; golden test: a composite mixing price and a multiple is antisymmetric and equals the single-basis runs member-by-member | `lib/pairRank.ts`, `workers/pairRank.worker.ts`, `pages/PairRank.tsx`, `lib/pairRankAlert.ts` |
| **C1 — value + estimates judges** | `relZ`, `relPct`, `revDiff`, `growthDiff` (per-leg shape) | `lib/pairRank.ts`, `lib/pairRankCatalog.ts` (series resolution) |
| **C2 — hedge + regime gates** | `coint`, `corrStab`, `trendGate`, `volGate` as confidence modifiers; "Gates" editor block | `lib/pairRank.ts` (+ imports of adfTest / indicator kernels via the catalog bridge, kernel stays import-free) |
| **C3 — combination rules** | `combine` + `minAgree` + veto; golden tests for each rule's antisymmetry | `lib/pairRank.ts`, editor |
| **C4 — per-judge Validate + fitted weights** | member IC table, ridge fit button | `lib/pairRank.ts` (walkForwardEval byJudge), `pages/PairRank.tsx` |
| **C5 — events + OHLC** | `earnDrift`, `ratingsDelta`, OHLC loader for pairs, the 8 excluded catalog signals | engines under lib/, `pairRankCatalog.ts` |
| **C6 — composites library + self-check** | named composites in server prefs, antisymmetry self-check | `pages/PairRank.tsx`, `lib/serverPrefs` |

C0 + C1 answer the user's question directly (fundamentals inside a composite); C2–C4 make
composites trustworthy; C5–C6 are breadth and polish.

## 4. Verify

- Golden tests per phase (antisymmetry for every new judge and every combine rule; per-leg
  judges: `score(A,B) = −score(B,A)` exactly; modifiers never change sign).
- Headless probe on the read-only proxy: build a 3-member composite across two series, run,
  assert the pair detail's per-judge parts match single-judge runs; Validate per-judge table
  populated; alert spec carries the series list.
- Cost guard: a composite with k distinct series loads k×N legs — the scope readout says so
  ("3 series · 213 fetches"), and the leg cap stays per series.

## 6. Build notes + verification — C0 per-judge series (2026-10-29)

**Kernel (`lib/pairRank.ts`)**: `JudgeSeries {metric, mode}` + `judgeSeriesKey`; `JudgeSpec.series?`;
`ChunkPayload.panels` / `ValidatePayload.panels` = extra panels keyed by series key, each
**aligned to the run panel's dates** (`extraPanelsFor` = `buildPanel(log by mode)` +
`alignPanelTo`, so a sparse metric just has NaN gaps and `endIdx` means the same date on every
panel); `scorePairChunk` builds one aligned pair series per extra key per pair and hands
`scoreSeries` a per-spec `xBySpec` (undefined = run basis, null = that series is missing or
shorter than `minBars` for this pair → the member **abstains** with conf 0; the composite still
scores from the others); `distinctJudgeSeries`; `judgeHash` includes `series` only when set so
every existing spec keeps its hash. Golden test §13: aligned panels, antisymmetry, each member's
verdict equals a single-judge run on its own series pair-for-pair (sparse axis, missing leg
abstains), hash behaviour.

**Page**: editor "Series" column per judge (MetricPicker `prk-judge-series-<k>` = run basis or
any metric, mode select A/B · A−B `prk-judge-series-mode-<k>`, clear `prk-judge-series-clear-<k>`;
new series default to spread for %-type metrics); `loadJudgeSeries` loads each distinct series
for every leg (cached per series across runs, progress = legs × (1 + series)); run and Validate
pass per-group extra panels; scope readout "+k judge series (N fetches)"; the detail breakdown
tags members "@ <series>". **Alert engine** (`lib/pairRankAlert.ts`) loads the series and passes
the panels, so a nightly alert on such a composite computes exactly what the page does.
Catalog judges on a spread basis still see `exp(x)` (plan §5) — unchanged in C0.

**Verified** (read-only proxy, prod FactSet data; composite = price momentum + P/FFO LTM ratio z
(fade) + Dividend Yield spread momentum), 12/12: readout "+2 judge series (216 fetches)";
editor mode selects only on the two series judges; result specs carry the series; 72-name
composite antisymmetric and finite; detail breakdown tags "@ P/FFO LTM" and "@ Dividend Yield
[spread]"; **the P/FFO member's verdict equals a single-judge run with P/FFO LTM as the run basis
on all 2,415 pairs (max |Δ| 0)**, and abstains on the 141 pairs with a leg lacking P/FFO
history; clearing a series drops the readout to +1; Validate (2y) runs with judge series. Real
alert worker (`run-alert-local.mjs SERIES=1`) with the same composite: 44 hits over 14 groups,
all keys and groups correct. Probe: scratchpad `verify-pair-rank-c0.mjs` (`PROD=1` read-only).
tsc / vite build / golden tests clean.

**Prod (cb6811b, deploy run 40911869148):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; Validate step skipped on prod) —
11/11 with identical numbers, incl. the pair-for-pair member equality on 2,415 pairs; the
within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 7. Build notes + verification — C1 value + estimates judges (2026-10-29)

**What changed from the §2.2 table.** With C0 in place every "per-leg" judge in the table turns
out to be a function of the right pair series, so no second judge shape was needed:
estimate-revision momentum A − B is the 1/3/6M momentum of ln(est_A/est_B); a growth / yield /
margin difference is the level of the spread x = A − B. All four stay odd functions of x and
pass the §1 antisymmetry sweep untouched.

| Judge | Family | Score | Default series (attached on add, editable) |
|---|---|---|---|
| `relZ` Relative value z (fade) | value | `zRev` with no DF gate: −tanh(mean z(6M, 12M, expanding)/k) | `P/FFO (FY1)` ratio |
| `relPct` Relative value percentile (fade) | value | `pctRev` with no gate: −(2·pct − 1) over `win` | `P/FFO (FY1)` ratio |
| `revDiff` Estimate revisions A − B | estimates | `mom` with l = 21/63/126: tanh of the σ-scaled change of ln(est_A/est_B) | `FFO FY1` ratio |
| `levelDiff` Spread level (A − B) | estimates | tanh((x_last / scale)/k), scale = σ of x over `win` (or `scale` param); conf = min(1, n/win) | `FY1 FFO Growth` spread |

Kernel: `JudgeFamily` + `JUDGE_FAMILY_LABELS`, `JudgeDef.defaultSeries`, the four judges in
`JUDGES`. Page: the add menu is grouped by family (Trend / Reversion / Breakout / Oscillator /
Relative value / Estimates / Screener catalog) and names each judge's default series;
`addSpec` attaches `defaultSeries`, after which the row's series picker / mode / clear work as
in C0. Golden test §14: delegation equalities (relZ ≡ zRev gate 0, relPct ≡ pctRev gate 0,
revDiff ≡ mom 1/3/6M), levelDiff sign / oddness / explicit scale, family membership and modes.

**Verified** (read-only proxy, prod FactSet data), 10/10: add menu shows Relative value (2) and
Estimates (2) with "(on …)" series names; adding relZ / levelDiff / revDiff appends rows whose
series modes read ratio / spread / ratio and whose pickers show the default series; readout
"+3 judge series (288 fetches)"; the 7-member composite over 72 names is antisymmetric and
finite and each added member scores on most pairs (2,556 / 2,415 / 2,556 of 2,556 — the growth
spread abstains where a leg lacks the series); the detail breakdown lists all three with their
series; **the relZ member equals a relZ-only run with P/FFO (FY1) as the run basis on all 2,556
pairs (max |Δ| 0)**. Probe: scratchpad `verify-pair-rank-c1.mjs` (`PROD=1` read-only). tsc / vite
build / golden tests clean.

**Prod (e1374f9, deploy run 40915017734):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked) — 10/10 with identical numbers; the
within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 8. Per-judge rank columns (2026-10-29, SHIPPED 1b5733f, prod-verified)

**Ask:** "can you have multiple judges at once rank?" — read as: see each member's OWN ranking
beside the composite. A run already stores every member's signed vote per pair (`parts`), so
each judge's verdict matrix is `memberMatrix(n, parts, K, k, conf)` (antisymmetric by
construction; confidence = the composite's pair conf, so an abstaining member stays neutral)
and the same aggregation gives that judge's rank: global in all-pairs mode, within-group (or
pooled) in within mode. No extra scoring. Rank tab: "judge ranks (K)" checkbox
(`prk-judge-ranks`, persisted `cfg.showJudgeRanks`, shown when a result has parts and ≥ 2
members — slimmed n > 90 results have no parts) adds one sortable column per member
(`prk-jr-head-<k>`, cells `prk-jr-<k>-<ticker>`; header title = judge, series, weight, flip);
amber when a member's rank is far from the composite's (> max(2, n/4)); CSV adds
`rank_judge<k>_<label>` columns. Golden test §15: member matrices antisymmetric with the
composite's conf, the zRev member equals a single-judge zRev run, the momentum member tracks
planted drift while the reversion member orders differently. This is the live-ranking half of
C4 (per-judge Validate is still pending).

**Verified** (read-only proxy, prod FactSet data), 13/13: no toggle before a result; "judge
ranks (4)" on the trend preset; columns hidden by default, 4 labelled columns when on; every
column a permutation 1..72; each member's rank correlates with the composite (ρ 0.97 / 0.98 /
0.79 / 0.96) yet the columns differ; a judge column sorts the table; **the momentum member's
column equals a momentum-only run's rank (ρ 1.000 over 72 names)**; toggle hidden for a
single-judge composite; within mode: every judge column is 1..n_g inside each of 14 groups.
Probe: scratchpad `verify-pair-rank-judgeranks.mjs` (`PROD=1` read-only). tsc / vite build /
golden tests clean.

**Prod (1b5733f, deploy run 40917659699):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked) — 13/13 with identical numbers; the
within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 9. Per-judge Validate (C4, backtest half — 2026-10-29, SHIPPED 3149954, prod-verified)

**Design.** The validation worker pass now keeps the per-judge parts per rebalance date
(`ValidatePayload.keepParts` → `ChunkPayload.keepParts`: `lite` still skips the strings;
`ValidateResult.parts[d]` is P × K). Nothing is scored twice: `memberValidate(val, K, k)` lifts
one member's signed votes per date (with the composite's pair confidence) into a
`ValidateResult`, and the existing `walkForwardEval` (grouped in within mode) runs on it.
`stitchValidateResults` and the page's date merge carry the parts. Entry gets `byJudge`
(label, series, weight, sign, wf); the Validate detail shows a **By member** table
(`prk-val-members`; composite row `prk-val-member-composite` + `prk-val-member-<k>`): IC / t /
IC>0 / Q1−Q5 at 1M and 3M per member, bold t = |t| ≥ 2. Only when the composite has ≥ 2
members. The §2.4 "Fit weights" button is deliberately NOT built yet: on this universe every
member's IC is ≈ 0 (see below), so a ridge fit would only fit noise — revisit once a member
shows a real t.

**Golden test §16:** kept parts have shape P × K and leave the composite s untouched; a member's
validation equals a single-judge validation date by date; the within-group stitch carries parts
(intra = all-pairs values, cross = 0); on drifting walks the momentum member carries the signal
(IC 0.44) while the reversion member is its mirror (−0.44) and the blend lands between (0.19)
— exactly the diagnosis the table is for.

**Verified** (read-only proxy, prod FactSet data, 2y), 10/10: table renders with the composite
row + 4 member rows in composite order, series "run basis" and weights; finite IC and t
everywhere; composite row equals the summary card; a composite with a P/FFO (FY1) series member
shows the series; a single-judge composite shows no table. Real-data readout (honest, as the
panel is meant to be): trend preset composite 1M IC 0.00 (t −0.05); members 0.01 / 0.00 / −0.05
(t −0.99) / 0.00 — no member carries a significant signal on the 72 REITs over 2y, consistent
with the original Validate finding. Probe: scratchpad `verify-pair-rank-valmembers.mjs`
(`PROD=1` read-only). tsc / vite build / golden tests clean.

**Prod (3149954, deploy run 40919653516):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; validation is compute-only) —
10/10 with identical numbers; the within-pairing probe re-ran as a regression with
`BLOCK_PREFS=1`.

## 10. Gates — hedge quality + regime (C2, 2026-10-29, SHIPPED b0ec265, prod-verified)

**Model.** A gate is a `JudgeDef` with `kind: "gate"` in the new `regime` family: its
`score()` returns g ∈ [0,1] in `conf` (s is always 0) and it is an **even** function of x, so
it can never break antisymmetry. In `scoreSeries` gates are evaluated first (on their own
series if they have one), then each voter's confidence is multiplied by the product of the gates
that target it — `JudgeSpec.gateTo` = "all" or one family (`GATE_TARGETS`), defaulting to the
gate's `defaultGateTo`. Gates never vote: they leave 0 in `parts`, so per-judge rank columns
and per-member Validate skip them (`isGateSpec`). A uniform gate cancels out of the
confidence-weighted mean (s unchanged, conf scaled); where g = 0 the pair goes neutral.
`gateTo` enters the judge hash. Editor: the add menu has a "Gates (confidence)" group; a gate
row shows "gate" instead of weight and a target select (`prk-judge-gateto-<k>`) instead of the
sign button; params as usual; the detail breakdown prints "<gate> gate → <target> ×g: <why>".

| Gate | g | Default target | Reads |
|---|---|---|---|
| `gateStat` Stationarity | clamp((−DF_t − lo)/(hi − lo)) over `win` (504) bars; lo 1, hi 3 | reversion | the §2.2 `coint` gate without a half-life (DF t only) |
| `gateTrend` Trend regime | Kaufman efficiency ratio ER = net move ÷ path length over `win` (126): ≤ lo (0.1) → 0, ≥ hi (0.4) → 1; `invert` 1 = 1 − g (trust CHOPPY regimes — point it at reversion) | trend | close-only stand-in for ADX / Choppiness |
| `gateVol` Vol regime | σ(Δx, `short` 21) ÷ σ(Δx, `long` 252): ≤ 1 → 1, fading to 0 at 1 + `k` | all | the §2.2 `corrStab` / hedge-stability gate — a pair's own vol blow-out is what a correlation break looks like from x alone (ρ itself needs the two legs, not x; deferred) |

**Golden test §17:** gates registered; s = 0 and g(x) = g(−x) exactly for all three on four
series shapes; stationarity gate ×1.00 on an AR(1) vs ×0.49 on a drifting walk (DF reads drift
as weak reversion — the gap is the point); trend gate line ×1 / chop ×0 / chop inverted ×1; vol
gate steady ×0.94 / blow-out ×0; in a composite a gate → all leaves s unchanged and scales conf
by g with part 0; gate → reversion scales only zRev's conf (closed-form check); why text;
gateTo in the hash.

**Verified** (read-only proxy, prod FactSet data), 17/17 — **all compared runs in one page
session** (prod extends prices intraday, so a reload between runs refetches a changed last bar
and breaks cross-run equality during market hours; the probe drives the editor instead):
Gates group with the 3 gates; gate row = target select + no sign; vol gate → all, trend gate →
Trend by default; adding a gate flags stale; gate → all: s unchanged where g > 0, 12 cells fully
gated to neutral, 2,232 of 5,112 confidences scaled down, gate part 0, new judge hash, detail
"Vol regime gate gate → all ×1: σ21/σ252 …"; judge-rank columns show the 2 voters only; swapping
to an inverted trend gate → reversion: member votes identical to the base run and every one of
the 999 changed verdicts moves toward the momentum vote; per-member Validate lists composite +
2 voters, no gate row. Probe: scratchpad `verify-pair-rank-c2.mjs` (`PROD=1` read-only). tsc /
vite build / golden tests clean.

**Prod (b0ec265, deploy run 40924783872):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; the Validate step is skipped on
prod) — 16/16 with identical numbers (12 fully gated cells, 2,232 scaled, 999 changed toward
momentum); the within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 11. Combination rules (C3, 2026-10-29, SHIPPED 5cf5568, prod-verified)

**Model.** `CombineCfg { rule, minAgree, voteTau }` on the config (`cfg.combine`, default =
weighted mean with no floor, which keeps every existing hash); `JudgeSpec.veto` per voter.
`scoreSeries(…, combine)` applies, in order: the **rule**, then the **veto**, then the
**agreement floor** — each on the gate-scaled votes, so C2 and C3 compose. All rules are odd in
x (flipping every vote flips the result), so antisymmetry holds by construction.

| Rule | s | Notes |
|---|---|---|
| Weighted mean (default) | Σ w·cv·vote ÷ Σ w·cv | unchanged |
| Vote | Σ w·cv·sign(vote)·[|vote| ≥ voteTau] ÷ Σ w·cv | ±1 exactly when every voter leans one way |
| Unanimous (geometric) | sign × exp(Σ w·cv·ln|vote| ÷ Σ w·cv) if every non-zero vote agrees, else 0 | rewards agreement, punishes any dissent |
| Rank average | per voter: sign × percentile of |vote| among that voter's |votes| across the whole run, then the weight-mean | **post-pass** `rankMeanFromParts` on the assembled parts (needs the run's distribution): page run, Validate (per date, parts kept) and the alert engine all apply it; scale-free; gates / zero weights skipped |
| Veto (per voter) | s → 0 when a veto voter opposes the verdict's sign by ≥ voteTau | |
| Min agree | s → 0 when the weighted share of live votes (|vote| ≥ voteTau) on the verdict's side < minAgree | measured against the verdict's sign, so a light live vote outweighed by abstainers can still fail it |

`judgeHash` gains `combine` (only when non-default) and `veto` (only when set). Editor header:
`prk-combine` rule select (with hints), `prk-combine-minagree`, `prk-combine-votetau`; voter rows
get a `prk-judge-veto-<k>` checkbox; the run meta tags a non-default rule / floor
(`prk-run-combine`); the detail breakdown explains vote / unanimity / veto / agreement outcomes.
Per-judge rank columns and per-member Validate still read the raw votes, so they are unchanged
by the rule.

**Golden test §18:** mean / vote / geo odd in x with even conf; default reproduces the plain
mean; vote in [−1, 1]; geo = geometric mean when unanimous, 0 on dissent (a judge vs its flipped
twin); veto zeroes an opposed verdict; min agree 100% → 0 on a split, 50% keeps it; rank-average
matrix antisymmetric, in [−1, 1], scale-free (one member shrunk 100× changes nothing) and still
tracks planted drift (ρ 0.90); hash behaviour for combine and veto.

**Verified** (read-only proxy, prod FactSet data, one page session), 13/13: no tag on the mean;
rule select with 4 rules; changing the rule flags stale; vote run has identical member votes and
a new hash, antisymmetric, |s| ≤ 1 and exactly ±1 on the 8 unanimous pairs, meta "· Vote"; geo is
0 on all 2,444 dissenting pairs and non-zero when unanimous; **rank-average equals the rank
transform recomputed from the stored votes on every pair (max |Δ| 1.4e-8)**; judge-rank columns
unchanged; min agree 100% sends 2,125 pairs with a live opposing vote to neutral and keeps the
rest, meta "agree ≥ 100%"; veto on the z-score member neutralises exactly the 964 pairs where it
opposes the verdict. Probe: scratchpad `verify-pair-rank-c3.mjs` (`PROD=1` read-only). tsc /
vite build / golden tests clean.

**Prod (5cf5568, deploy run 40927705734):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked) — 13/13 with identical numbers (8
unanimous, 2,444 dissenting, 2,125 floored, 964 vetoed); the within-pairing probe re-ran as a
regression with `BLOCK_PREFS=1`.

## 12. Events & flow (C5, 2026-10-29)

**What changed from §2.2.** With C0's per-judge series every event / flow judge is a judge on a
SPREAD of a per-leg series, so the work was mostly in the metric layer, not the kernel:

| Series | Where | Note |
|---|---|---|
| `Earnings drift (decayed)` | new `lib/eventSeries.ts`, served by `getMetricSeries` through a dynamic import (earningsReaction imports dataService — cycle); `decayedEventSeries` (kernel, pure) | per name: latest print's reaction return (prior close → reaction close, %, the lib's reaction-bar rule via `loadPrintEvents` on the FMP basis — no consensus fetch) × exp(−bars since / 21); NaN before the first print; cached per ticker; registered in `DERIVED_METRICS` and `derivedSeriesSources` (["close"]) so the picker treats it as backed |
| `Buy ratings share` | `shared/derivedMetrics.RATIO_METRICS` (Buy Ratings ÷ Total ratings) | materialises app-wide like the other ratio metrics; "Ratings & Sentiment" category |
| `SI Δ 1M`, `HV 60D` | already existed | |

| Judge (family **event** "Events & flow") | Score | Default series |
|---|---|---|
| `earnDrift` Earnings drift A − B | spread level (= `levelDiff`) — prefers the fresher / stronger positive print | Earnings drift (decayed) spread |
| `ratingsDelta` Ratings momentum A − B | 1/3M momentum of the share spread (= `mom` 21/63) — prefers the leg being upgraded | Buy ratings share spread |
| `siDelta` Short-interest change A − B (fade) | spread level, sign-flipped — prefers falling short interest | SI Δ 1M spread |
| `volDiff` Realised vol A − B (prefer calm) | spread level, sign-flipped — prefers the calmer leg | HV 60D spread |

Catalog bridge: close-only, non-costly **event** signals now qualify as judges (52-week break,
capitulation, down-streak, drawdown extreme — 4; gap reversion / volume spike need OHLC or
volume, channel break is costly). A pair has no OHLC bar of its own, so OHLC-only signals stay
out by design; the OHLC half of §2.2 is covered where it matters by `volDiff` on realised vol.

**Golden test §19:** decayed series (NaN before, value at, e-fold after τ, latest print wins,
empty / out-of-range), the four judges' delegation and sign flips, family / default modes; the
§1 antisymmetry sweep covers them (19 judges now).

**Verified** (read-only proxy, prod FactSet data), 12/12: Events & flow group with the 4 judges
naming their spread series; catalog group has the 4 event signals (29 total) and none of the
OHLC / volume / costly ones; the basis picker lists Buy ratings share and Earnings drift
(decayed); adding the four attaches spread series; readout "+4 judge series (360 fetches)"; the
6-member composite (with a catalog 52-week-break judge) is antisymmetric and finite over 72
names; the four members score on 2,556 / 2,328 / 2,556 / 2,556 of 2,556 pairs (ratings share is
missing for a few names); detail breakdown lists each with its series; the vol member's vote is
the flipped spread level. Real alert worker (`run-alert-local.mjs SERIES=2`: momentum +
earnings drift + ratings momentum + vol gate): 44 hits over 14 groups, all keys / groups correct
— the event series load inside the worker thread. tsc / vite build / golden tests clean.

**Prod (844e699, deploy run 40933993007):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked) — 12/12 with identical numbers
(earnings-history and ratings series resolve on prod); the within-pairing probe re-ran as a
regression with `BLOCK_PREFS=1`.

## 13. Composites library + antisymmetry self-check (C6, 2026-10-29)

**Library.** Server pref `reit-viz:pair-rank:composites` = `{ composites: [{ id, name, specs,
combine, savedAt }] }` — a composite is the judges (with params, series, gate targets, veto
flags) plus the combine rule, independent of scope / basket / pairing, so it is shareable across
scopes and devices. Editor header: `prk-comp-select` (load → `presetId: "custom"`, specs and
combine applied), `prk-comp-name` + `prk-comp-save` (upsert by name), `prk-comp-delete` (shown
when the typed name exists). Hydrate / save follow the overrides pattern (hydrated flag, so a
blocked prefs endpoint never triggers a write).

**Self-check.** `selfCheckAntisymmetry(specs, combine, extra, trials = 16, bars = 520)` (kernel,
pure, own PRNG): scores the composite on random walks and their mirror images — judges with
their own series get independent mirrored series — and reports max |s(x) + s(−x)|, max
|conf(x) − conf(−x)| and the worst member. `prk-selfcheck` → `prk-selfcheck-result` (green ✓
under 1e-9, red with the worst member otherwise; tooltip lists every member); the result
clears whenever the judge hash changes. Rationale: screener-catalog signals are bridged through
`exp(x)` and their long / short rules need not mirror, so a composite that includes one should
be checked rather than assumed — this is the "order does not matter" invariant made testable
from the UI.

**Golden test §20:** all four presets antisymmetric to float noise (zRev / pctRev leave ~1e-16);
series judges + a gate + the vote rule exactly 0 for every member; a deliberately biased test
judge is caught (max 0.20) and named as the worst member while momentum stays at 0.

**Verified** (read-only proxy, in-memory prefs), 11/11: trend preset ✓ with 0.0e+0 / 0.0e+0;
result clears on a composite change; momentum + relZ@P/FFO + earnDrift@spread + trend gate
under the vote rule ✓; a composite with a catalog 52-week-break judge reports a number (0 here);
library: empty → save "Probe composite" (2 judges, series, geo rule persisted) → Delete appears
→ change the composite → load restores 2 judges, the series and the geo rule → same-named save
overwrites → delete empties it. Probe: scratchpad `verify-pair-rank-c6.mjs` (`PROD=1` = self-check
only, prefs blocked). tsc / vite build / golden tests clean.

**Prod (844e699):** self-check subset read-only against `https://45.63.20.126` — 4/4 (trend
preset ✓, clears on change, series + gate + vote ✓, catalog-signal composite reports 0 ✓); the
library was not exercised on prod (it writes a real server pref).

## 14. Fitted weights (C4, second half — 2026-10-29, SHIPPED c948edd, prod-verified)

**Design.** From the same validation pass that feeds the By-member table: at every rebalance
date each voter's as-of score per name (member matrix → the run's aggregation, grouped in
within mode) becomes a column, cross-sectionally standardised; the target is the 1M forward
log return, demeaned (per group in within mode). `buildFitRows` → `ridgeSolve` (normal
equations, λ scaled by the row count) → `fitMemberWeights`: **walk-forward** — for each date
after the first 6, fit on earlier dates only and take the Spearman of the prediction with the
realised return (OOS IC, t, periods); the proposal is the full fit, reported as |coef| ÷ max
(0..1) plus a sign (−1 = "flip this member"). Gates are excluded (their parts are 0).

**UI.** A "Fitted weights" block above the By-member table (`prk-fit`): OOS IC / t / periods
(`prk-fit-oos`), in-sample IC and the composite's own IC for comparison, one chip per voter
"current → proposed (⇄ flip)" (`prk-fit-weight-<k>`), and **Apply to composite**
(`prk-fit-apply`) which rewrites the voters' weights (|coef| ÷ max, < 0.05 → 0) and flips their
signs where proposed, as a Custom composite, opening the editor — never applied on its own.
When |OOS t| < 2 the button is outlined and a warning says the weights would fit noise
(`prk-fit-warn`); it turns primary only when the fitted composite beats noise out of sample.

**Golden test §21:** synthetic rows (signal / noise / inverted twin): ridge finds the signal
member, zeroes the noise, flags the twin for a flip, OOS IC 0.67 (t 44) over 24 periods; too few
dates → no proposal; from real kept parts on drifting walks: momentum keeps weight 1, the fade
member is proposed flipped.

**Verified** (read-only proxy, prod FactSet data, momentum + z-score + RSI + vol gate, 2y),
11/11: block renders; OOS IC 0.01 (t 0.27, 18 periods) → correctly flagged as noise; 3 chips
(none for the gate), weights in [0,1] with the strongest at 1 (RSI 0.5 → 1, momentum 1 → 0.48,
z-score 1 → 0.55, no flips); Apply yields a 4-spec Custom composite with exactly those weights
and signs, the gate untouched, the editor open showing 0.48 for judge 0. Probe: scratchpad
`verify-pair-rank-fit.mjs` (`PROD=1` read-only — apply only changes localStorage). **Probe
gotcha:** polling the DOM every 500 ms through puppeteer while Validate runs stalled the run;
poll every ≥ 5 s. tsc / vite build / golden tests clean.

**Prod (c948edd, deploy run 40939963466):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; Apply only touches localStorage) —
11/11 with identical numbers (OOS IC 0.01, t 0.27, 18 periods; proposals 0.48 / 0.55 / 1, no
flips); the within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 5. Risks / decisions

- **Antisymmetry is non-negotiable** — every addition is either a function of x (odd) or
  `f(A) − f(B)`; nothing cross-sectional sneaks in as a voter (cross-sectional context only
  ever scales, never signs).
- **Catalog judges on a spread basis** see `exp(x)`: monotone-correct, scale-distorted. C0
  should give catalog judges their own `series` default of price-ratio so they stay on the
  series they were designed for.
- **Learned weights are shown, never silently applied** — the existing Validate finding (no
  preset had |IC t| > 1.3 on the 75 REITs over 3y) is exactly why.
