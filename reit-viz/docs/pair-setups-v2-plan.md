# Pair Setups v2 — model experiments, then the remaining pieces (plan)

Status: PLAN (2026-11-19). The user chose "both, model first". v1 is
`docs/pair-setups-plan.md` (shipped 8237c8f6).

**Outcome (2026-11-19):**
- **Part A done** — results in `docs/pair-setups-v2-results.md`.
  - No variant passed. v1 stays.
  - On the untouched 2021 → today holdout, v1 has **no edge** (avg t −0.05),
    because the study's main criteria flipped sign after 2021.
- **Part B, per the user's decision after that result:** *honest display +
  workspaces only*.
  - Built:
    - the tab shows the before / since-2021 record everywhere (a track-record
      banner that names the flipped criteria);
    - the Model view gives each criterion's weight before vs since 2021, with a
      status (flipped / held / faded / new);
    - Validate is split at 2021;
    - the Setups settings save and restore with the Pair Rank workspace tab (B3).
  - **Held:** B1 nightly alert, B2 Pair Book hookup and B4 composite judge. They
    wait until a model shows a recent out-of-sample edge on data after 2026-11.

v1's out-of-sample record is positive but not significant: ranking top − bottom
fifth t 1.2 / 1.6 / 1.2 at 1M / 2M / 3M. Part A tries to improve it **without
fooling ourselves**. Part B builds the pieces v1 left out, on whatever model wins.

## Part A — model experiments (pre-registered)

### Protocol (fixed before any variant is run)

- **Same machinery as v1:**
  - features at month-ends, target = pair log spread from the next close;
  - the model at month-end t uses only months whose forward window closed by t
    (purged); same 71 names and data.
- **Two windows:**
  - **Development:** out-of-sample month-ends 2012 → 2020-12. All variants are
    compared here.
  - **Holdout:** month-ends 2021-01 → today. **Not looked at** until the winner
    is chosen. Then it's evaluated once, for the baseline and the chosen
    variant(s) only.
- **Primary metric:** the ranking's top-fifth minus bottom-fifth forward return —
  the average of its Newey-West t over 1M, 2M and 3M ("avg t").
- **Secondary:** pair-call spread t and hit rate vs 50 %.
- **Adoption rule:**
  - On development, a variant must beat the baseline's avg t by **≥ 0.5**.
  - It must not be worse than the baseline on more than one horizon.
  - On the holdout, it must be **at least as good as the baseline**.
  - Otherwise v1 stays.
- **Report every variant**, including the losers.

### Variants

| # | Variant | Why (from the study) |
|---|---|---|
| E0 | Baseline: v1 (18 features, all pairs, expanding window, t² / (t² + 1) shrink, score = mean tanh(z / 2)) | reference |
| E1 | Sparse: the 10 criteria that held up across MAs and setups (both-above extension, weekly trend, daily move, combo, both-Q1, Q5-vs-low, extension × strong / similar momentum, daily HARSI cooler, weekly HARSI hotter) | fewer parameters, less estimation noise |
| E2 | Study cells: base + interactions for the study's strongest cells (extension × combo, extension × fade, similar-momentum × combo, both-Q1 × daily move) | the effects sit in combinations, not sums |
| E3 | Same sub-industry pairs only (train and score); names ranked from their within-group pairs | hedged pairs, less sector noise |
| E4 | Regime-switched weights: separate weights for market HARSI hot (Q4–5) / neutral / washed out (Q1) | the study's strongest regime split |
| E5 | Rolling 60-month training window instead of expanding | effects weakened after 2019 |
| E6a / E6b | No shrinkage / stronger shrinkage t² / (t² + 4) | shrinkage sensitivity |
| E7 | Volatility-scaled target: spread ÷ the pair ratio's trailing 63-day volatility | stops volatile pairs dominating the fit |
| E8 | Ranking score = mean expected edge (bp) instead of mean tanh(z / 2) | affects the ranking only |

Combinations of winners (e.g. E1 + E5) are tried only if two variants each pass
on development. That's at most 2 extra runs, declared here.

### Implementation

- `scripts/exp-pair-setups.ts`:
  - Builds the month-end feature panel once with `lib/pairSetups` (the engine
    the app uses). Also targets for 21 / 42 / 63, leg forward returns,
    sub-industry, the market-HARSI regime and pair volatility.
  - Fits each variant with the same purged walk-forward.
  - Prints development results. `--holdout <names>` prints the holdout for the
    named variants only.
- Results go to `docs/pair-setups-v2-results.md`.
- If a variant is adopted, it goes into `lib/pairSetupsRun.ts` (as the default,
  or as a "Model" option in the tab) with tests, then the browser suite and a
  prod deploy.

## Part B — remaining pieces (after Part A)

- **B1 Nightly alert**, kind `pair-setups`:
  - the alert runner calls the engine through the server alert adapter, with
    prices via `/api/yahoo-prices/bars`;
  - fires on **new** top calls (|z| ≥ threshold) or a name entering / leaving the
    top / bottom N, for the chosen horizon;
  - created from the tab with the app's standard "Alert me" button.
- **B2 Pair Book hookup:** the tab saves a small snapshot of today's top calls
  (server prefs, like Pair Rank snapshots); Pair Book can show "Setups" calls
  next to the judge-based book.
- **B3 Workspaces:** Setups settings (horizon, MAs, threshold, ranking method,
  market toggle, view) save and restore with the Pair Rank workspace tab.
- **B4 (optional, decided after A):** fold Setups into Pair Rank's judge
  composite as a leg-aware judge, so it can be mixed with other judges.
  Only worth it if Part A leaves a model that adds something.
- **B5 Verify:** engine and run tests, browser suite (including the alert and
  workspace round-trips), deploy, prod verify.
