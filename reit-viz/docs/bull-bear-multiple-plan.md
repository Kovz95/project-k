# Bull / Bear P/FFO multiple (plan)

_Layout and the All names view (2026-12-14): `docs/bull-bear-layout-plan.md`._

_Drafted 2026-11-13. Status: **B0–B3 BUILT and prod-verified 2026-11-13** (00dc0d7, ea16dcf, 512bc94, 7a56016, a13f69b; build notes §5). B4 optional, not recommended given the B3 finding. Builds on Re-Rate (`lib/valuationRerate.ts` — ↑Rich / ↓Cheap
/ R:R, `impliedMoveToMultiple`), the own-history convention (`lib/valuationContext.ts`), the attribution loader with
the FY-roll chain-link (`lib/attribution.ts` `loadBasisAligned`), the peer taxonomy (`lib/classTaxonomy.ts`
`PEER_GROUP_KEYS`), the macro static pipeline (`lib/macroStatic.ts` `fetchStaticSeries("DGS10")`), the Valuation
Screener shell (`pages/ValuationScreener.tsx`), the Valuation Workbench shell (`pages/ValuationWorkbench.tsx`) and the
Validate harness (`lib/rankValidate.ts`)._

## 0. Ask (user's words)

> "is there a feature currently or one we could make to help me gauge what the bull case and bear case multiple
> should be for each stock — upside multiple vs downside multiple."

Decisions (2026-11-13): **both** a universe view and a single-name view · **multiple only** (consensus estimate
held flat — no estimate flex) · **P/FFO**.

The question: for each name, what is a defensible **bear P/FFO** and **bull P/FFO** over the next 12 months? What
price does each imply at today's consensus, and how does the upside compare with the downside? The answer should be
triangulated from independent anchors, not a single percentile.

## 1. What exists

| Today | Where | Gap |
|---|---|---|
| ↑Rich / ↓Cheap = implied move to own-history p90 / p10; R:R | Re-Rate (`/val-rerate`) Columns | History **extremes**, not a realistic 12-month range; own history only |
| ↑Res / ↓Supp = move to nearest S/R level on the multiple | Re-Rate critical mode | Technical, one anchor |
| →Med = move to the median multiple | Re-Rate | Point estimate, no range |
| Premium / discount vs peers, verdict + walk-forward | Workbench › P/D lens | Shows where the name trades vs peers today, but gives no bull/bear multiple |
| P = M × E split, roll-adjusted | Workbench › Attribution lens | Explains the past only |
| Beta to the 10Y | Macro Sensitivity | Beta of **returns**, not of the multiple; not turned into a range |

Nothing combines these into one bear / bull multiple with implied prices. Nothing checks whether a range the app
produced actually contained what happened next.

## 2. Design

### 2.0 Conventions

- **Multiple:** P/FFO. Period picker **FY1 (default) · FY2 · LTM**, P/FFO only. The source is
  `loadBasisAligned(ticker, "FFO", period)`, which gives aligned close / multiple / estimate.
- **Time-series anchors read the constant-maturity NTM P/FFO** _(changed in B0, see §5)_: close ÷ (w·FFO FY1 +
  (1−w)·FFO FY2), w = share of the fiscal year still to run (roll dates from `loadBasisAligned(…, { rollAdjust:
  true }).aligned.rollDates`). The raw FY1 multiple steps down by the growth spread at every roll. The chain-linked
  multiple (`applyRollAdjust`) removes the step but **drifts up by FFO growth every year**, and it biased anchor
  A's mid +4–9% in the spot check. NTM has neither problem. Today's level, the premium (B) and the cross-section (C)
  stay on the raw multiple of the chosen basis. LTM: NTM = raw.
- **Multiple only:** the estimate is held at today's consensus. A target multiple M\* implies
  `price* = M* × E_now`, with `E_now = close_now / M0`. The move is `impliedMoveToMultiple(M0, M*, "direct")`, the
  same function Re-Rate uses, so the numbers line up with ↑Rich / ↓Cheap.
- **Band:** bear = **q20**, bull = **q80** of each anchor's distribution. The band can be changed to q10/q90 or
  q25/q75. Quantiles and percentiles go through `lib/valuationContext`, never a local helper.
- **Horizon:** 12M (252 bars) by default, with 3M and 6M options. **Lookback:** 10Y by default, Max available.
- **Exclusions:** names with M ≤ 0 or no FFO (negative or missing FFO) are left out and counted in a "skipped"
  note. A name needs ≥ 3 years of multiple history for anchors A and D.
- **Data-source modes:** works in Workbook / Bloomberg / FactSet modes through the existing loaders. Any new
  persisted key that holds data goes in `SCOPED_KEYS`.

### 2.1 The four anchors

Each anchor returns `{ bear, bull, mid, n, note, ok }` on the multiple's scale.

**A. Own history: forward outcomes from similar starting points.** This is the realistic version of ↑Rich / ↓Cheap.
For every past date t in the lookback:
1. Compute the as-of-t percentile `pct_t` of M(t) using only the trailing lookback window ending at t, so there
   is no lookahead.
2. Compute `r_t = M(t+h) / M(t)`.
3. Keep the t whose `pct_t` is within ±10 pts of today's percentile. If fewer than ~3 independent windows (span ÷
   h) qualify, widen to ±20, then to all dates. The note says which.

Then bear = M0 × q20(r), bull = M0 × q80(r), mid = M0 × median(r). The output also reports the number of
independent windows (overlapping windows are not independent) and the static p10/p90 as "History extremes" for
reference. That is the number Re-Rate shows today.

**B. Peer-relative: premium reverting within its usual range.**
1. Peer group = the name's class at a chosen level (`PEER_GROUP_KEYS`, default **subindustry**). If fewer than 5
   peers have P/FFO, step up a level automatically. A basket can be used as the peer group instead.
2. Peer multiple = the cross-sectional **median of peers excluding the subject**. The minimum number of
   contributors per date adapts: `max(1, min(3, peers))`, the same fix as the 2026-07 P/D small-group guard.
3. Premium `p_t = ln(M_subject / M_peer)` over the lookback.
4. Bear = M_peer_now × exp(q20(p)), bull = M_peer_now × exp(q80(p)).

This anchor holds the **peer multiple flat**. It answers "where would the name trade if its premium went back
inside its normal range." It says nothing about the group re-rating, and the tooltip says so. The peer median is
computed in the engine (pure, from the loaded aligned peers), not through the async `computePremiumSeries`, so
the anchor can run inside a worker.

**C. Growth-justified: the cross-section today.**
1. Take the peer group: the narrowest taxonomy rung with ≥ 8 names carrying growth + P/FFO **on that date**.
   Stale names don't count; the GB industrials stopped in 2026-03, which left PLD's subindustry with 7. Fit `ln(P/FFO) = a + b · g` across names, where
   `g = FFO FY2 / FFO FY1 − 1` from the same aligned estimates, so FY1 vs FY2 is consistent.
2. Use a **Theil–Sen** fit, which holds up in small groups with outliers.
3. Fitted multiple = exp(a + b·g_subject). Bear and bull = fitted × exp(q20 / q80 of the residuals).
4. Report R² and b. If R² < 0.10, or b ≤ 0 (more growth does not mean a higher multiple in this group), set
   `ok = false`. The anchor then shows greyed out with "growth doesn't explain multiples here" and **is left out
   of the blend**.

**D. Rates-conditioned: the multiple's sensitivity to the 10Y.**
1. Use DGS10 from `fetchStaticSeries`.
2. Sample weekly over the lookback. Regress the 13-week change of ln(M) on the 13-week change of the 10Y. This
   uses changes, not levels, because level regressions are spurious. The result is β (log-multiple per 100bp).
3. Shock = q80 of the absolute 12-month change in the 10Y over the lookback. ±50bp is available as a fixed
   option.
4. Bear = M0 × exp(β · +shock), bull = M0 × exp(β · −shock).

If β ≥ 0 (the multiple rose with rates), the bear/bull are still reported, but the anchor is flagged
"rate-insensitive / inverted" and left out of the blend.

### 2.2 Blend, skew, your multiple

- **Blend:** bear = median of the `ok` anchors' bears, bull = median of their bulls, mid = median of their mids.
  With one `ok` anchor the blend is that anchor; with none it is blank.
- **Upside / downside:** `up = impliedMove(M0, bull)`, `down = impliedMove(M0, bear)`, plus the implied prices.
- **Skew** = up ÷ |down|, the headline sortable number.
- **Agreement:** the spread of the anchors' mids as % of M0. If it is wide (> 25%), the row gets a "disagree" tag.
  When the anchors conflict, that is worth knowing.
- **Your multiple** (optional, per ticker): type a P/FFO and see the implied price, where it falls inside each
  anchor's distribution (its quantile), and a ✓ or ⚠ next to each anchor. It is stored in server prefs
  (`serverPrefs.ts`), keyed by data mode + ticker + period, so it follows you between machines.

### 2.3 Single-name view: Workbench › Bull / Bear lens

This is a new Workbench mode, `bullbear` (`attr-mode-bullbear`), following the subject rule: ticker only. A pair
or basket subject shows "single names only".
- **Football field** (`bb-field`): one horizontal bar per anchor from bear to bull, with a tick for the mid, a
  vertical line at M0 and a dashed line at your multiple. The blend bar sits on top. The axis can be switched
  between multiple and implied price. Greyed bars mark `ok=false` anchors.
- **Anchor table** (`bb-anchors`): bear / mid / bull multiple, implied price, %, n, note.
- **History chart:** P/FFO (roll-adjusted) with the blended bear/bull drawn as horizontal bands and the static
  p10/p90 as faint lines, using the shared chart chrome (`components/pairs/MiniChart`).
- **Anchor A histogram:** the r-distribution from similar starts, with q20/q80 marked.
- **Controls:** period · band · horizon · lookback · peer level / basket · rates shock mode · your multiple.
- **Hand-off:** "Open in Charts" opens the ticker. _B1: drawing bear/bull as price lines is deferred. The Charts
  hand-off has no horizontal-line field yet (signals are vertical lines), and adding one means changing the Charts
  consumer._

### 2.4 Universe view: Valuation Screener › Bull / Bear tab

A third tab, `bullbear` (`vscr-tab-bullbear`), on the shared `ScreenerScope` (class cascade, search, manual, geo,
basket).
- **Columns:** Ticker · Name · P/FFO · Pctile · Bear · Mid · Bull · ↓Bear% · ↑Bull% · **Skew** · Bear$ · Bull$ ·
  Agree · per-anchor mini cells (A/B/C/D bear–bull, toggled under Columns › Anchors) · Your M · skipped reason.
- **Standard table behaviour:** every column sorts (null-last convention), header-popover column filters,
  collapsible group rows by class (`useCollapsedGroups`), CSV export, PagePresets, templates with the universe pin,
  and a workspace key `valuation-screener` (extended with the tab's settings).
- **Row click** opens the Workbench Bull / Bear lens for that name (the existing `reit-viz:attr-handoff` pattern).
- **Compute:** the whole universe runs on a worker, `workers/bullBear.worker.ts`, with progress shown. Data loads
  on the main thread through the existing batch loaders (slim records). The worker receives aligned arrays plus
  DGS10 and returns rows. No big results go in `usePersistedState`.

### 2.5 Does it work? (Validate)

Two tests, both walk-forward and point-in-time (estimates, peers and the cross-section as of each date):

1. **Calibration (primary).** The tool's job is to produce honest ranges. Every 21 bars, for every name, the
   engine computes the blended bear/bull from data available that day, then records whether M(t+h) landed below
   bear, inside the band, or above bull. A q20/q80 band should give **~20 / 60 / 20**. Results are reported per
   anchor and for the blend, overall and by sector, with independent-window counts. A blend that tends to be too
   narrow or too wide is the main finding. If one is found, an "inflate band ×k" calibration factor could be added
   as a follow-up, but it is not built by default.
2. **Skew → forward return.** Feed the point-in-time Skew as one member into `runRankValidate` and report IC,
   quintile spreads and hit rate at 3/6/12M. **Honesty note on the page:** every valuation ranking tested in this
   app so far (P/D verdict, Re-Rate, attribution, Rank Matrix) has shown little or no out-of-sample edge. Skew is a
   framing tool first. A weak result is a finding, not a bug.

The UI lives in a "Validate" sub-panel of the Bull / Bear screener tab (`bb-validate`) and runs in a worker. It
reuses `rankValidate.worker.ts` for test 2.

## 3. Engine and files

| File | What |
|---|---|
| `lib/bullBearMultiple.ts` (new, **pure**) | `anchorOwnForward`, `anchorPeerPremium`, `anchorGrowthFit` (Theil–Sen), `anchorRates`, `blendAnchors`, `bullBearRow`, `pointInTimeBullBear(t)`; uses `valuationContext` quantiles + `impliedMoveToMultiple` |
| `lib/bullBearData.ts` (new) | Loads roll-adjusted aligned P/FFO for subject + peers (`loadBasisAligned(..., { rollAdjust: true })`), DGS10, peer resolution with level step-up; builds the worker payload |
| `workers/bullBear.worker.ts` (new) | Universe rows + Validate calibration; `vite worker.format "es"` (already set) |
| `components/valuation/BullBearLens.tsx` (new) | Workbench lens (§2.3) |
| `components/valuation/BullBearScreenerTab.tsx` (new) | Screener tab (§2.4) + Validate panel (§2.5) |
| `pages/ValuationWorkbench.tsx` | Add `bullbear` to `WORKBENCH_MODES`, mode button, hand-off reader |
| `pages/ValuationScreener.tsx` | Add `bullbear` to `ValuationScreenerTabKey` / `TABS`, mount-on-first-visit pane, workspace restore accepts it |
| `scripts/test-bull-bear.ts` (new) | Golden tests (below) |
| Control-hints catalog | `Hinted` entries for every control + an explainer for the four anchors (control-hints plan) |

**Golden tests (`scripts/test-bull-bear.ts`):**
- Anchor A on a synthetic random walk: calibration is about 20/60/20.
- **No lookahead:** truncating the series at t leaves `pointInTimeBullBear(t)` unchanged.
- Roll adjustment: a synthetic FY1 series with a February step gives the same anchor A as the smooth series.
- Theil–Sen matches a hand-computed slope; `ok=false` when R² < 0.10 or b ≤ 0.
- Anchor D sign handling; blend ignores `ok=false`; Skew and implied prices match `impliedMoveToMultiple`.
- Peer median excludes self; the small-group contributor guard holds.

## 4. Phases

| Phase | Scope | Done when |
|---|---|---|
| **B0** | `bullBearMultiple.ts` + `bullBearData.ts` + golden tests | `test-bull-bear.ts` green; spot-check 5 names by hand (e.g. PLD, O, EQIX, AMT, a small-cap) |
| **B1** | Workbench Bull / Bear lens (§2.3), your-multiple prefs, Charts price-line hand-off | Probe `verify-bb1.mjs` local + prod |
| **B2** | Screener tab + worker (§2.4), hand-off to lens, CSV / presets / templates / filters / sort / workspace | Probe `verify-bb2.mjs`; full-universe run time recorded; no main-thread stall in `/api/stalls` |
| **B3** | Validate: calibration + Skew IC (§2.5) | Results written into §5 of this doc, prod numbers |
| **B4** _(optional)_ | Skew as a metric for Rank Matrix / Universal; nightly alert "Skew crosses X"; Re-Rate gets a "Bull/Bear" column group linking to the tab | Only if B3 shows the ranges are calibrated |

Order: B0 → B1 → B2 → B3. B1 comes before B2 because the single-name view is how the anchor maths gets checked by
eye before scaling it to the universe.

## 5. Build notes / results

### B0: engine, loader, golden tests (2026-11-13, uncommitted)

**Files:**
- `client/src/lib/bullBearMultiple.ts` (pure, worker-safe; imports only `valuationContext` + `classTaxonomy`)
- `client/src/lib/bullBearData.ts` (main-thread loader)
- `scripts/test-bull-bear.ts` (`npx tsx scripts/test-bull-bear.ts`; all checks pass)
- `tsc` from `reit-viz/` reports 0 errors.

**Engine API:**
- Setup: `buildContext(inputs, metas, rates, settings)`.
- Rows: `bullBearAt(ctx, ticker, date?)` and `computeBullBearRows(ctx, date?)`.
- Validation: `calibrate(ctx, { every })`.
- Building blocks: `ntmEstimate`, `rollingPercentile` (Fenwick, causal), `theilSen`, `resolvePeers`,
  `peerPremiumSeries`, the four `anchor*` functions and `blendAnchors`.
- Point-in-time by construction. The per-bar percentile and premium are causal, and the growth fit ladder is
  resolved per date. A test checks that a row as of D is identical when the data stops at D.

**Golden tests:**
- Rolling percentile = `percentileRank` brute force (ties, NaN gap).
- Theil–Sen on a hand-computed fixture.
- Random-walk calibration of anchor A: 23.9 / 53.3 / 22.8 (passes the tolerance; slightly narrow even on a
  random walk).
- No lookahead (all four anchors + blend).
- Raw-roll steps don't move A.
- NTM: a 0.05% max move at a roll where FY1 itself jumps 6%; a flat NTM multiple gives mid ≈ today; the
  chain-linked series would drift the mid +5.8%.
- Growth ok / not ok + ladder (skips the narrow rung and stale names).
- Rates β sign + fixed shock.
- Blend / Skew / prices.
- Peer median excludes self + small-group guard.
- `resolvePeers` step-up.

**Spot check:**
- Run against local 5001 data (ends 2026-07-24; 5210 Vite verify server; probe in the session scratchpad
  `probe-bb0.mjs`, in-page `import()`), on PLD / O / EQIX / AMT / PSA plus every name sharing their industry
  (92 loaded).
- Timing: load 26 s, compute 1 s, calibration 5 s.

| | P/FFO (pct) | Bear / Mid / Bull | Down / Up | Skew | Note |
|---|---|---|---|---|---|
| PLD | 23.6 (63) | 20.7 / 23.6 / 26.3 | −12% / +11% | 0.92 | disagree: peers 16.1× (46% premium) |
| O | 15.0 (32) | 14.2 / 15.0 / 16.5 | −6% / +10% | 1.75 | |
| EQIX | 25.2 (72) | 20.6 / 23.3 / 26.9 | −18% / +7% | 0.38 | |
| AMT | 15.2 (0) | 13.0 / 15.2 / 17.8 | −15% / +17% | 1.17 | disagree: own vs peer |
| PSA | 19.0 (41) | 17.3 / 18.8 / 20.9 | −9% / +10% | 1.10 | |

**What the spot check changed:**
- **Chain-linked → NTM.** The first run used the chain-linked multiple. PLD's 2010 multiple was rescaled from 37×
  to 13×, and every own-history mid sat 4–9% above today.
- **Growth fit ladder** is resolved per date (stale GB names had starved PLD's subindustry).

**Findings to carry into B1/B3:**
- **Growth anchor never qualifies on REITs:** R² 0.05–0.08 at subindustry and industry level, so it is always
  greyed out. That is an honest result (P/FFO dispersion isn't explained by FY2/FY1 growth). B1 shows it greyed
  with its fitted value.
- **First calibration** (92 names, every 63 bars, 12M, q20/q80; target 20 / 60 / 20):

  | Anchor | Below | Inside | Above |
  |---|---|---|---|
  | Own | 26.8 | 48.1 | 25.1 |
  | Peer | 31.4 | 36.7 | 31.9 |
  | Growth | 24.1 | 48.9 | 27.0 |
  | Rates | 38.2 | 26.0 | 35.8 |
  | **Blend** | **29.0** | **45.1** | **25.9** |

  Every anchor is too narrow. Rates is narrowest by design: it models only the rate-driven part of the move, so
  it's a scenario, not a distribution. Peer is next: it holds the group multiple flat, so it misses group
  re-ratings. **Decision needed before B1 ships numbers to the page** (§6): widen rates and peer by adding their
  residual variance, add a calibration factor, or show them as scenarios outside the blend.

### B0.1: fix (a), peer and rates anchors become distributions (2026-11-13)

User decision: option (a).
- **Peer:** each past window's outcome = where the premium ended up (t+h) **+** the peer group's own NTM-median
  re-rate over the window (`PeerPremium.peerNtm`, the empirical joint).
- **Rates:** residual e = Δln(NTM) − β·Δ10Y over past h-bar windows. The outcomes pool 10Y ±shock with every
  residual. The bare rate leg is kept in `extra.rateUp` / `extra.rateDown`.
- **Re-measured** (same 92 names, every 63 bars, 12M):

  | Anchor | Below | Inside | Above |
  |---|---|---|---|
  | Peer | 25.5 | 48.2 (was 36.7) | 26.3 |
  | Rates | 26.5 | 53.6 (was 26.0) | 19.9 |
  | **Blend** | **25.1** | **53.9** (was 45.1) | **21.0** |

- **Shock size barely matters** (50bp → 53.2 inside, 100bp → 53.9, historical q80 |Δ| → 53.9), so it stays
  "hist".
- **Remaining gap:** about 6 points, mostly on the downside. That belongs to B3 (an optional calibration factor).
  Calibration now takes 26 s for 92 names (pooled sorts), which is fine in the worker.

### B1: Workbench › Bull / Bear lens (2026-11-13)

**Files:**
- `components/valuation/BullBearLens.tsx`
- `lib/hints/bullBear.ts` (10 hints + the four-anchor explainer)
- `ValuationWorkbench.tsx`: mode `bullbear` (`attr-mode-bullbear`). The attribution Basis / Est / Window,
  Templates and CSV controls are hidden in this mode; the lens scope filters stay, since they narrow the picker.
- `dataModeBoot.ts`: `SCOPED_KEYS` += `reit-viz:bullbear:targets`.
- `workers/bullBear.worker.ts` + `lib/bullBearRun.ts`, built for B2 (rows + calibrate) and not used by the lens.

**What the lens shows:**
- Controls: ticker (plain names only; a pair or basket gets the `bb-single-only` note), Multiple FY1/FY2/LTM,
  Band 10/90 · 20/80 · 25/75, Horizon 3M/6M/12M, Lookback 5Y/10Y/Max, Peers (start level), 10Y move
  Hist/±50/±100bp.
- **Your P/FFO** is saved per ticker|period to server prefs (per data mode).
- Summary cards: m0 + pctile, blend, down/up, Skew + agreement, yours.
- Football field (P/FFO ↔ price axis), anchor table (+ "Yours at" percentile per anchor).
- Outcome histogram for the selected anchor, built from `Anchor.samples` (≤101 quantiles, new in B1).
- P/FFO history with the blended band and own p10/p90; footnote with the calibration finding.
- Settings live in workspace key `valuation-bullbear`.

**Loading:**
- The subject comes first: own + rates anchors in about 0.5 s.
- The peer pool comes next: the narrowest rung ≥ max(peer level, industry) with ≥ 12 names. PLD → Equity REITs,
  91 names, about 26 s on local 5001.
- Loads are cached per session (`bullBearData` input + 10Y caches), so settings changes only recompute.

**Compute on the main thread, not the worker:**
- In the lens, worker replies were intermittent on the Vite dev server. The first job sat for 25 s, then got
  cancelled; one run never replied in 5 min. The likely cause: the worker's module requests queue behind the 92
  peer-data fetches (6 connections per host). Calling the same worker directly from the page took 243 ms.
- Fix: `prepareTicker` is now lazy (percentile and 10Y series only for names that need them). A one-subject row
  then costs a few ms, so the lens computes on the main thread (in a `setTimeout`).
- B2 (the universe) uses the worker. Re-check the worker on the prod bundle before relying on it.

**Probe:** `verify-bb1.mjs` (session scratchpad), 18 checks, all pass locally. It covers:
- the mode button and pick → first numbers → full result;
- four anchor rows, peer used, field / history / distribution drawn;
- your multiple (card, per-anchor percentile, pref write), then cleared again;
- the price axis, anchor select, 10/90 widening the blend, FY2 loading;
- the pair → single-only note, and no page errors.

**Probe gotchas:**
- `#/route?kiosk=1` is a 404 under the hash router. Use `/?kiosk=1#/valuation-workbench`.
- A triple-click + type on `bb-target` appends in headless. Use the native value setter.

`scripts/test-hints.ts`: the bb page passes. Two failures elsewhere (`srk-w-sort-*`, `shared-preset-*`) predate
this work.

**B1 prod-verified 2026-11-13** (deploy run 43468631903): `verify-bb1.mjs PROD=1`, all 18 checks pass. PLD on prod data:
20.5× (pctile 17), blend 15.1 / 18.2 / 21.1, Skew 0.10, anchors disagree. **The growth anchor qualifies on prod**
(R² 0.58, 71 names in Equity REITs). The "never qualifies" finding above came from the stale July local copy;
the explainer text is corrected. The 54% calibration was also measured on local data, so B3 must re-measure it
on prod.

### B2: Valuation Screener › Bull / Bear tab (2026-11-13)

**Files:**
- `components/valuation/BullBearScreenerTab.tsx`
- `components/valuation/bullBearControls.tsx` (shared by lens and tab): option lists, `Seg`, formatters,
  `BBUiSettings` + `readUiSettings` / `settingsFrom`, and `peerPool` (the shared peer-pool rule).
- `lib/hints/bullBearScreener.ts` (prefix `bbs`; reuses the lens hints and the explainer).
- `ValuationScreener.tsx`: tab `bullbear` (`vscr-tab-bullbear`, `vscr-pane-bullbear`).
- `ValuationWorkbench.tsx`: hand-off reader for `reit-viz:bullbear-handoff`, which opens the lens with the row's
  settings through the new `settingsRequest` prop.

**How a run works:**
- Scope = the shell's shared scope. Peers = `peerPool(scope, all workbook names, level)`, so peers can sit
  outside the scope.
- Loads go through `loadBullBearInputs` (session cache). Compute runs in `workers/bullBear.worker.ts`, with a
  15 s silent-worker timeout, then the same engine on the main thread in chunks of 5 names.
- Rows are slim (no samples) and persisted with `useWorkspaceState("bullbear-screener", { resultFields:
  ["rows"] })`. Settings live in workspace key `valuation-screener-bullbear`.

**The table:**
- Columns: Ticker · Name · Sub-industry · P/FFO · Pctile · Bear · Mid · Bull · ↓Bear · ↑Bull · Skew · Bear$ ·
  Bull$ · Agree · Used, optional per-anchor bear–bull columns, Yours · Yours %, and a lens ↗ link.
- Every column sorts (blanks last) and has a header filter (`colfilt:bullbear-screener`).
- Also: CSV of the visible rows, Templates (`reit-viz:bullbear-screener:presets`, with universe), and a stale
  note when the settings differ from the last run.
- Not built: group-by-class rows and the alert (B4).

**Skew floor:** `SKEW_MIN_DOWN = 2`. Skew = up ÷ max(|down|, 2%). The first local run showed 107.75 for a name
whose bear case was a hair under today. When the bear case is above today, the cell reads "all ↑".

**Local run:** 99 in scope, 98 rows (1 skipped), 32 s. 28 names have Skew ≥ 1.5, 30 have ≤ 0.67, and 32
disagree. ARE's spread is 273%: own history 6–9× against life-science peers near 30×.

**Worker on the dev server:** it replied on the first run and stayed silent past 90 s on the second. The
fallback produced the same table. Prod check below.

**Probe:** `verify-bb2.mjs`, 15 checks. It covers:
- the empty state, then a run → rows;
- Skew desc with blanks last, then asc, then ticker A→Z;
- the anchor columns (+4), CSV enabled, the stale note on and off;
- row → lens on the same ticker with the 25/75 band, and lens blend = row blend;
- no page errors.

The worker-path check is strict on prod only.

**B2 prod-verified 2026-11-13** (deploy run 43477890663): `verify-bb2.mjs PROD=1`, all 15 checks pass,
**including the worker replying on the prod bundle** (no fallback). The silent worker is a dev-server artifact.
- Run on 72 names in scope: 21.8 s. 15 names have Skew ≥ 1.5, 28 have ≤ 0.67, and 43 disagree. Lens blend =
  row blend for PLD (15.6 / 18.2 / 20.7 at 25/75).
- **The top of the Skew sort is "cheap names whose anchors disagree":**

  | Name | P/FFO (pctile) | Down / Up | Skew | Agree |
  |---|---|---|---|---|
  | BXP | 8.9× (13) | −1% / +76% | 38 | 50% |
  | GLPI | 9.5× (3) | 0% / +25% | 12.7 | 50% |
  | REG | 15.5× (28) | −1% / +19% | 9.3 | 26% |
  | PK | 8.5× (58) | −4% / +29% | 6.9 | 69% |

  The blended bear is a median, so when one or two anchors put the name well above today, the bear case lands
  at about today's multiple.
- Read Skew next to Agree. Option for B3/B4: a headline that doesn't divide by a near-zero downside
  (up − |down|, or the mid's move).

### B3: Validate (2026-11-13, a13f69b, prod-verified)

**Files and wiring:**
- `lib/bullBearValidate.ts` (pure, in the worker).
- `walkForward()` in the engine: one pass gives the calibration (per anchor, blend, sub-industry) and every
  name's point-in-time Skew and percentile on each rebalance date. Calibration now wraps it.
- The samples feed `buildRankPanel` + `runRankValidate`: IC, Newey-West t, quintiles, top-minus-bottom, at
  3 / 6 / 12M. Plain cheapness (a low own-history percentile is better) runs as the control.
- UI: the **Validate** button on the Screener tab (`bbs-validate-*`) reuses the last run's inputs. The result
  is persisted with the rows. Skew's 2% floor now also applies when the bear case is above today.

**Prod finding** (72 names, FY1, 12M, 20/80; 155 rebalance dates 2013-01 → 2025-11, about 824 independent
observations; 30 s in the worker):

| Calibration | Below (20) | Inside (60) | Above (20) |
|---|---|---|---|
| Own | 28.0 | 47.8 | 24.1 |
| Peer | 27.9 | 45.8 | 26.3 |
| Growth | 24.5 | 46.0 | 29.5 |
| Rates | 27.3 | 53.2 | 19.5 |
| **Blend** | **26.9** | **52.6** | **20.5** |

- **By sub-industry:** NNN 56%, Industrial 57%, Office 58% (only 9% above), Retail 48%, Apartments 48% (30%
  above), Hotels 49%.

| Rank test | IC 3M / 6M / 12M | Top − bottom 12M | 12M by quintile (Q1 → Q5) |
|---|---|---|---|
| Skew | −0.018 / −0.031 / −0.043 (t −0.9 / −1.2 / −1.3) | −1.7% (t −0.9) | +6.1 / +4.7 / +3.8 / +5.2 / +7.4% |
| Cheapness | −0.040 / −0.045 / −0.053 (t ≤ 1.3) | −3.5% (t −1.0) | +3.8 / +6.3 / +5.6 / +4.5 / +7.1% |

**Reading:**
- The ranges are too narrow: about 53% inside against 60%, with the miss on the downside, so bear cases are
  too mild.
- **Skew has no forward-return edge.** It is slightly negative and not significant, and so is plain
  cheapness. This matches every other valuation ranking tested in the app.
- The finding text in the lens, the tab and the hints now quotes these prod numbers.
- **B4 (Skew as a Rank Matrix metric, alerts) is not recommended.** A calibration-factor option (widening
  bear cases by about 1.3×) would be the only follow-up worth considering.

**Gotcha:** writing the probe's JS with Python string escapes turned `"
"` into a real newline inside a JS
string literal (SyntaxError twice). Use template literals or the Edit tool.

## 6. Open points (defaults chosen; change if wanted)

- **FY1 vs FY2 default:** FY1. FY2 is closer to "12 months out" late in the year. A future "blended NTM" P/FFO
  (time-weighted FY1/FY2) would remove the choice, but it is out of scope.
- **Peer level default:** subindustry with step-up. Some REIT subindustries are tiny (towers = 3 names), so
  step-up will be common there.
- **Band default q20/q80:** a "realistic" range. q10/q90 matches Re-Rate's extremes framing.
- **Not in scope:** estimate flex (Street high/low), extra regressors in anchor C (leverage, size, dividend
  payout), and group-level re-rating scenarios for anchor B. Each would be a follow-up.
- **Narrow bands (B0 calibration, §5): decided (a), done in B0.1.** Options:
  (a) rates and peer anchors add their residual 12-month variance, so they become distributions;
  (b) inflate the blend's band by a calibration factor fitted walk-forward;
  (c) keep rates and peer as labelled scenarios outside the blend, so the blend = own history (+ growth when it
  qualifies).
  Recommendation: (a) first, then re-measure.
- **Re-Rate's existing ↑Rich / ↓Cheap** also cross FY rolls on the raw series. They are left unchanged here, but
  the bias is noted. Worth a separate look.

### Bear-case widening (2026-11-13, 1db27f2, prod-verified)

**The option:**
- "Widen bear" Off / ×1.25 / ×1.5 (`bb-bear-widen-*`, `bbs-bear-widen-*`, in `BBUiSettings.bearWiden`).
- The blended bear becomes m0 · exp(k · ln(bear / m0)) when below today. Bull and mid are unchanged.
- Skew, the bear price and the walk-forward use the widened bear. The lens notes the raw bear
  (`bb-bear-widened`), and `BBRow.bearRaw` keeps it.

**Validate's fitted factor:** the smallest k with share(realised < (bear/m0)^k) ≤ q_lo over the walk-forward
pairs (`fitBearWiden`, `WalkForwardResult.fittedBearWiden`). It's shown as `bbs-validate-fitted`.

**Golden tests:**
- The fit recovers 1.68 on a synthetic, giving 20.0% below.
- Random walks fit ×1.39.

**Prod:**
- **Fitted ×1.49** at 20/80, 12M, FY1 (the same 155-date walk-forward). **×1.5 is the calibrated
  choice.**
- PLD at ×1.5: bear 15.0 → 12.8, downside −26.9% → −37.5%.

### ×1.5 is the default (2026-11-13, 1b3580d, prod-verified)

- `DEFAULT_UI.bearWiden = 1.5` on the lens and the tab. Saved workspaces without the key get it; the engine
  default stays at 1.
- **Walk-forward with ×1.5 on prod** (same 155 dates): **blend 19.8% below / 59.7% inside / 20.5% above**,
  on the 20/60/20 target. The raw blend was 26.9 / 52.6 / 20.5.
- Probe gotchas:
  - After a deploy the app can reload once during boot, so every probe now retries the first load.
  - On bb2, "all ↑" Skew cells (bear above today) display no number; the order check skips them.
