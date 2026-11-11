# Pair Book — ranking the pairs themselves on /pair-rank

Status: **ALL PHASES SHIPPED 2026-11-11** (0–2 in 9c01d49, 3 snapshots right after). See §9–10.
Written 2026-09-29. Builds on `docs/pair-rank-plan.md` (Pair Rank, fc0b842).

---

## 1 · The question

Pair Rank scores every pair chart (C(N,2) verdicts `s_ij ∈ [-1,1]`, `conf_ij ∈ [0,1]`)
and then *aggregates* them into a 1..N name ranking. The user wants the pairs
themselves ranked too: "which pair trades are the best right now?"

Nothing new has to be *scored* — every run already produces the full verdict
matrix. The work is (a) deciding what "best pair" means, (b) proving the
pair-level ranking carries information the name ranking doesn't, and
(c) presenting it as a usable trade list.

## 2 · Key insight — decomposing a pair verdict

Every pair verdict splits into two parts:

```
s_ij  =  implied_ij          +  excess_ij
         (u_i − u_j)             (what the name ranking can't express)
```

- **implied** = the part explained by a single score per name. It is the
  weighted least-squares fit of the verdict matrix onto "differences of name
  scores" (HodgeRank gradient component; for a complete, uniformly weighted
  matrix it is exactly the row means). Solve in *pre-tanh* space
  (`atanh(clip(s, ±0.995))`) so tanh saturation doesn't masquerade as
  excess, then map back.
- **excess** = the residual (the cyclic / pair-specific part).

Consequences, and why this matters for "is it worth it":

- **Trend judges** (momentum, MA distance, MACD) are linear in the log-ratio
  → excess ≈ 0. The best pair is always rank #1 long vs rank #N short; a pair
  ranking adds nothing. The UI should *say so* instead of showing a
  redundant list.
- **Non-linear judges** (Fade the extreme, percentile, Donchian, RSI,
  DF-gated z, higher-highs) → excess is real. A pair can be stretched even
  when both legs sit next to each other in the name order. These are the
  ideas a name ranking hides, and they're the same edges that create the
  Logic Check triangles.

## 3 · What "best pair" means — three sort modes

| Mode | Score | Use |
|---|---|---|
| **Direct** | `|s_ij| · conf_ij` | Strongest chart calls (≈ today's Calls tab) |
| **Excess** | `|excess_ij| · conf_ij`, only where sign(excess) = sign(s) | Pair-specific ideas the name ranking misses |
| **Tradable** | Direct × tradability multiplier (Phase 2) | The shortlist you'd actually put on |

Always oriented long ▸ short (long = the leg the verdict prefers).

**Overlap control:** a per-name cap (default 3 appearances in the displayed
list, applied greedily down the sorted list), otherwise the top 20 become
"one outlier vs everyone".

## 4 · Phases

### Phase 0 — Decision gate: pair-level Validate (build first, then STOP and report)

Goal: find out, on real data, whether pair-level signal exists *beyond*
the name ranking before building any UI.

- Kernel: new `pairWalkForwardEval(panel, val, horizons, tau, confMin, returnSeries)`
  in `lib/pairRank.ts`. **No new scoring** — reuses the as-of matrices that
  `scorePairsAtDates` already produces for the Validate tab.
- Per month-end rebalance, per horizon (21 / 63 bars):
  - forward pair return = `Δ log(A/B)` = `r_A − r_B` over h bars
    (price basis, even for multiple-basis judges — same rule as today);
  - **pair IC**: Spearman of `s_ij` vs forward pair return across decided pairs;
  - **implied IC** and **excess IC** separately — the direct test of
    "does the pair layer add anything";
  - **top-K pair spread**: mean forward return of the top K pairs by
    Direct / Excess score (with the name cap), traded in the verdict direction;
    K = 10 and 25.
- Statistics honesty: 2,775 pairs from 75 names are heavily overlapping —
  the effective breadth is closer to 75 than 2,775. t-stats are computed
  **across dates** (one IC per rebalance), as the name-level Validate already
  does, never across pairs. Note 63-bar horizons on monthly rebalances
  overlap; report a Newey-West-adjusted t (lag 2) alongside the plain one.
- UI: a "Pair level" block under each Validate entry (IC / excess IC / top-K
  spread per horizon + cumulative spread sparkline). "Run all presets" covers it.
- Golden tests in the existing pair-rank test script:
  (1) a purely linear synthetic matrix → excess ≡ 0 (to tolerance);
  (2) a planted 3-cycle → excess recovers it;
  (3) no look-ahead: as-of pair scores at endIdx are unchanged when future
  bars are appended.
- **Gate:** run on the 75-REIT workbook (3y) for every preset and report
  back. Proceed to Phase 1 only with the user's OK. Honest outcome is
  possible either way (name-level had no preset with |IC t| > 1.3).

### Phase 1 — Pair Book tab

Upgrade the existing **Calls** tab into **Pair Book** (keeps its
"Send to Weekly Ranks" hand-off and Weekly Ranks compare panel).

- New pure helpers in `lib/pairRank.ts`: `decomposeVerdicts(m, confMin)`
  → `{ u: number[], implied: Float32Array, excess: Float32Array }`
  (n ≤ 120 → Laplacian solve is trivial; do it in the `derived` memo) and
  `rankPairs(m, dec, mode, nameCap, filters)`.
- Table columns: Long ▸ Short · verdict s · conf · implied · **excess** ·
  rank(long) / rank(short) · bars · judge "why" (tooltip) · Δ vs last snapshot
  (Phase 3). Every column sortable (table-sort conventions).
- Toolbar: sort mode (Direct / Excess / Tradable), name cap, min |s|,
  "only pairs the name order disagrees with" toggle (reuses `orderConflicts`).
- Header readout: "**Excess share**: X% of verdict variance isn't explained
  by the name ranking." Near 0 → banner: "This judge is transitive — the
  pair list is just rank #1 vs #N; use the Ranking tab."
- Row click → existing pair detail overlay (ratio + z chart); multi-select →
  existing triangle-style multi-chart view is NOT needed.
- Optional: "Plot" chip to open the pair on Charts (existing pair plumbing).

### Phase 2 — Tradability

Per pair, computed in the worker during the normal run (non-`lite` path of
`scorePairChunk`) as extra Float32Arrays, on the **price** panel (for
multiple-basis runs, a second lightweight pass on price):

- daily return correlation (last 252 bars) — reuse the math of
  `pairReturnCorrelation` (`lib/liquidityPairs.ts`), kernel stays import-free;
- ratio volatility (annualised σ of Δlog ratio);
- mean-reversion half-life of the log-ratio (AR(1)), shown for reversion judges;
- liquidity: min-leg ADV $ via `useBulkAdv` / `loadWorkbookAdv`
  (main thread, not the worker).

Filters: min corr, max half-life, min ADV. Tradable score =
Direct × clip(corr, 0, 1) × half-life penalty (reversion judges only).
Results slimming: drop the new arrays for n > 90 like `parts`/`whys`
(lazy recompute on demand) — never through `usePersistedState`.

### Phase 3 — Continuity (small, optional)

- Daily snapshots also store the top-50 pairs (by current sort) → "NEW this
  week" / "dropped" flags and a Δ-rank column. Rides the existing
  `/api/prefs` snapshot key; cap size.

### Phase 4 — Verify + deploy

- Local: tsc, golden tests, `npx vite build` (worker ES-format gotcha),
  headless drive via the read-only prod proxy config (per pair-rank memory),
  prove the worker path is used (count `result` messages).
- Push → auto deploy → **prod functional verify** of the Pair Book tab and
  pair-level Validate; snapshot `/api/prefs` stores before/after and delete
  any probe rows.

## 5 · Files

- `client/src/lib/pairRank.ts` — `decomposeVerdicts`, `rankPairs`,
  `pairWalkForwardEval`, tradability kernels (still zero imports).
- `client/src/workers/pairRank.worker.ts` — tradability arrays in the run
  result (Phase 2); no protocol change for Phase 0.
- `client/src/pages/PairRank.tsx` — Validate "Pair level" block, Calls →
  Pair Book tab.
- New `client/src/components/pairRank/PairBookTable.tsx`.
- Pair-rank golden test script — new cases.
- No server changes.

## 6 · Effort

| Phase | Est. |
|---|---|
| 0 — pair Validate + tests (gate) | ~2–3 h |
| 1 — Pair Book tab | ~3–4 h |
| 2 — Tradability | ~2–3 h |
| 3 — Snapshots Δ | ~1 h |
| 4 — Verify + deploy | ~1–2 h |

## 7 · Decisions for the user (defaults chosen)

1. **Gate on Phase 0?** Default: yes — build pair Validate, report results,
   wait for OK before Phase 1.
2. **Replace Calls tab vs add a new tab** — default: upgrade Calls into
   Pair Book (Calls is a strict subset of it).
3. **Name cap** — default 3 per name in the displayed list.
4. **Top-K for validation** — default 10 and 25.
5. **Tradability weighting** — default Direct × corr × half-life penalty;
   alternative: filters only, no blended score.
6. **Phase 3 snapshots** — default: include (cheap).

---

## 8 · Phase 0 result (2026-09-29)

Built: `decomposeVerdicts`, `neweyWestT`, `pickTopPairs`, `pairWalkForwardEval`
in `lib/pairRank.ts`; `components/pairRank/PairLevelValidation.tsx`; pair
columns in the Validate compare table. Golden tests 8-9 in
`scripts/test-pair-rank.ts` (transitive -> excess 0, planted cycle recovered,
oracle IC = 1, name cap, NW lag-0 = plain t). tsc + `vite build` clean.

Real run: 75-name workbook, 2,775 pairs, 10y, 120 month-ends, prod data via
read-only proxy.

| Judge (basis) | Excess share | Pair IC 1M (t) | Excess IC 1M (t) | Top-10 3M ann. (tNW) |
|---|---|---|---|---|
| Ride relative strength (price) | 7.0% | 0.02 (0.65) | -0.00 (-0.49) | +8.6% (1.70) |
| Catch the break (price) | 20.8% | -0.01 (-0.27) | 0.01 (0.99) | +5.0% (1.34) |
| Fade the extreme (price) | 12.8% | -0.01 (-0.45) | 0.00 (0.43) | **-9.6% (-3.07)** |
| Relative value (P/FFO FY1) | 10.6% | -0.00 (-0.13) | -0.00 (-0.20) | -3.2% (-0.75) |

Read:
- **Excess (pair-only) signal is ~0 everywhere** (|IC| <= 0.01, |t| < 1.4).
  The part of a pair verdict the name ranking can't express does not predict
  the ratio's move on this universe. That is the core Phase 1 premise.
- Direct ~ implied throughout: whatever pair-level signal exists comes
  through the names.
- Only notable result: fading the 10 most-stretched pairs LOST ~9.6%/yr at 3M
  (tNW -3.07; top-25 -2.68). Stretched REIT ratios kept going (pair-level
  momentum), and mostly via the names (implied -2.02, excess -0.18). With
  ~36 tests, treat as suggestive, not proven.

---

## 9 · Phases 1–2 shipped (2026-11-11)

- `lib/pairBook.ts` (pure): `buildBook` (decided pairs oriented long ▸ short with
  implied / excess / name ranks / order-agrees), `rankBook` (Direct / Excess /
  Tradable + filters + greedy per-name cap), `pairTrade` (252-day return ρ, ratio
  σ, AR(1) half-life reported ONLY when the Dickey-Fuller t ≤ −2.57 — a plain fit
  finds ~40-day half-lives on random walks).
- `components/pairRank/PairBookPanel.tsx` on the Calls tab, renamed **Pair Book**
  (Strongest calls / Pullbacks / Weekly Ranks compare stay below it). Prices load
  lazily (Tradable mode or ρ / half-life filters) via `lib/dislocRankLoad`; ADV via
  `loadWorkbookAdv` only when min ADV is set. Half-life penalty auto-on when
  reversion/value judges (or flipped trend judges) carry > 50% of voter weight.
- Tests `scripts/test-pair-book.ts`; hints `prk-book-*`; probe verify-pair-book.mjs.
- Local run (99 names, Fade the extreme): excess share 42%, 425 of 2,853 decided
  calls go against the name order. §8 still stands: excess had no out-of-sample
  edge — the panel says so in Excess mode.

## 10 · Phase 3 shipped (2026-11-11)

- Each run's daily snapshot (`reit-viz:pair-rank:snapshots`, server pref) now carries
  `book: { d, e? }` — the top 50 "LONG>SHORT" keys by Direct and by Excess (uncapped).
  Excess is skipped above 300 names (main-thread decomposition). Pair lists are kept
  on the latest 30 snapshots per scope+judge only (the 90-snapshot cap still applies
  to name ranks), so the pref stays small.
- Pair Book: Δ column (uncapped rank change on the mode's list; Tradable uses the
  Direct list), NEW badge, "only new" filter, "N dropped" list (with current rank or
  "no call"), and its own "Δ vs" snapshot picker (shares compareId with Ranking).
- Kernel: `bookSnapshot`, `basisRanks`, `diffBook`, `snapListFor` in lib/pairBook;
  test 5 in scripts/test-pair-book.ts. Probe verify-pair-book-snap.mjs doctors a
  "yesterday" snapshot via request interception (no prefs writes).
