# Seasonal group calls: which groups should outperform now? (plan)

_Drafted 2026-11-13. Status: **G0–G3 SHIPPED 2026-11-13** (6ef0736, 3483012, d598f4c; prod-verified; build notes §5). G4 not recommended (no validated edge). Builds on Event Lab › Performance › Seasonal Patterns
(`pages/eventlab/PerfFamily.tsx`, `pages/eventlab/SeasonalSections.tsx`): the scan in `shared/seasonalScan.ts`,
window relevance and the Upcoming pool in `lib/seasonalWindows.ts` (`checkWindowRelevance`, `seasonalWindowPool`,
`visibleSeasonalRows`, `liveTrack`), pair rows from the page's pair set (`lib/pairSet.ts`, `pairRowData`),
basket rows (`basketRowData`), the classification taxonomy (`lib/classTaxonomy.ts` `getClassTaxonomy()`), and the
point-in-time seasonal machinery from Seasonal Rank (`shared/seasonalRank.ts`)._

## 0. Ask (user's words)

> "based on the live windows currently and the upcoming windows, can you maybe at the top make conclusions about
> which subsectors or categories are going to outperform? … if you see exr paired with any other company is going
> to be bullish during a live window or an upcoming window, then you can make the conclusion that maybe storage
> stocks go up relative to everything else. come up with conclusions using the six levels of classification. for
> bi use either facts or bic depending on the mode you're in and make a conclusion like 'hey these stocks do well
> in this period, these stocks do poorly' if there is some pattern"

So: roll the page's individual live and upcoming windows up into **group-level calls** at every classification
level, such as "Self-Storage tends to outperform from now to mid-December" or "Office tends to lag over the next
two weeks". A call should appear only when the pattern is broad enough to be more than one name or one pair.

## 1. What exists

| Today | Where | Gap |
|---|---|---|
| Per-name / per-pair / per-basket top bullish and bearish windows, with avg, side-aware win %, t, and the live `current` | Seasonal Patterns tables | One row per subject; nothing adds them up by group |
| Upcoming panel: every window live now, starting within the lookahead, or just ended | `UpcomingWindowsPanel` (`seasonalWindowPool`) | A flat list, often hundreds of rows. You have to spot "lots of storage names" yourself |
| Pair rows (A/B ratio windows) from the pair set (leg set → all pairs) | `pairRowData.seasonal` | A bullish EXR/PSA window and a bullish EXR/O window both say "EXR beats X", but nothing combines them |
| Auto-basket rows (one per sub-industry, etc.) | `basketRowData.seasonal` | Already a group view, but absolute (not vs the rest) and not compared across groups |
| Taxonomy: FactSet = 6 levels; Bloomberg BICS = 4 (Sector, Industry Group, Industry, Sub-Industry) | `getClassTaxonomy()` | — |
| Point-in-time seasonal returns (prior years only), calendar placebo | Seasonal Rank (`shared/seasonalRank.ts`) | Used for single-name ranking, not group calls |

## 2. Design

### 2.1 Turn every relevant window into votes

The input is the page's **visible** window pool. It passes the same filters the user sees (min |t|, column filters,
rank / showN via `visibleSeasonalRows`) and keeps only windows that are **live** or **start within the
lookahead** (the Upcoming panel's lookahead setting, default 14 days). Each window becomes one or two signed votes:

| Subject | Bullish window | Bearish window |
|---|---|---|
| Single name `EXR` | EXR +1 (absolute) | EXR −1 (absolute) |
| Pair `EXR/O` (ratio up = EXR beats O) | **EXR +1, O −1** (relative) | EXR −1, O +1 |
| Basket (auto basket for a group) | that group +1 (absolute) | that group −1 |

- **Vote weight:** `min(|t|, 4) / 2`, so a t = 2 window counts 1 and a strong window at most 2. The confidence
  is in the t-stat, and capping it stops one huge window from dominating. A window **live and moving with**
  its pattern keeps full weight. A window **live and moving against** it is shown, but marked (the live-window
  course study found "stays the course" ≈ random, 2026-11-12).
- **Relative and absolute stay separate.** Pair votes say "beats the other leg". Single-name and basket votes
  say "goes up". In November–December most REITs go up together, so an absolute "storage up" is not
  "storage beats everything". The two are scored as separate evidence streams (§2.3) and labelled separately.

### 2.2 Roll the votes up every classification level

For each visible taxonomy level (`getClassTaxonomy().keys`: 6 levels in FactSet mode, 4 in Bloomberg/BICS mode;
labels from the taxonomy), each group gets:

- **Net score** = Σ weighted votes of its members. Reported per stream: relative (pairs) and absolute (singles
  + baskets).
- **Breadth** = distinct member names that voted, out of the group's members in scope. "5 of 6 storage names"
  carries more weight than "EXR five times".
- **Counter-party breadth (pairs):** distinct names on the other side of the pairs. "EXR beats 8 different
  names" is broad; "EXR beats PSA" alone is one data point.
- **Within-group pairs are dropped at that level.** EXR/CUBE says nothing about storage vs the rest; at the
  sub-industry level it nets to zero anyway. Those pairs feed an optional "leaders inside the group" note instead
  ("inside Storage, EXR leads CUBE").
- **Period:** the date range where most of the group's voting windows overlap, shown as "now → Dec 15" or
  "starts in 6 days, Nov 19 → Dec 10". Windows that don't overlap the majority are listed, not merged.
- **A level with one group among the voters** (BICS Sector / Industry Group / Industry are all "Real Estate"
  for the REIT workbook) has no contrast. It's shown as "no contrast at this level", never as a call.

### 2.3 When is it a call? (significance, not just counting)

Each group gets two tests, and both must pass:

1. **Breadth:** at least 3 distinct member names voting (and for the relative stream, at least 3 distinct
   counter-parties), and at least 40% of the group's in-scope members voting.
2. **More one-sided than the pool:** compare the group's bullish share of votes with the share across **all**
   votes in the same period, using a permutation test. Shuffle which group each name belongs to (keeping group
   sizes) 2,000 times and see how often a random group is as one-sided. This automatically adjusts for
   market-wide seasonality (if 80% of names are bullish in December, storage at 85% is not a call).
   - Benjamini–Hochberg FDR across every group × level × stream tested.
   - **Call** when q ≤ 0.10. **Lean** when p ≤ 0.10 but q > 0.10, shown greyed with a "could be chance" note.

The relative stream needs pairs, so the panel says so when the pair set is empty ("add pairs, e.g. legs = the
scope, for relative calls"). G2 makes that one click.

### 2.4 What the user sees (top of Seasonal Patterns)

A **"Group calls"** panel above the settings and tables, collapsed to one line when there are no calls:

- **Two sections: "Live now" and "Starting in the next N days".**
  - Each section has **Outperform** cards on the left and **Underperform** cards on the right, top 3 each.
  - Example card: **Self-Storage (Sub-industry) · outperform · now → Dec 15**. "9 of 11 relative windows favour
    storage names (6 of 7 members, beating 8 different names); pool rate 48%; q = 0.04. Absolute: 5 of 6
    bullish."
  - Each card shows a mini list of the contributing windows; a click filters the tables below to the group's
    members and its pairs.
- **Level table** (`sgc-level-*` picker, default the finest level with contrast). Every group at that level, with:
  - net (rel / abs), bull and bear vote counts, breadth, counter-party breadth;
  - the period, p, q, and a call / lean / – status.
  - It sorts and filters like the other tables, and has a CSV export.
- **Mode note:** "Classification: BICS (Bloomberg mode)" or "FactSet RBICS (FactSet mode)", read from the
  taxonomy, so it is clear which six (or four) levels these are.
- **Honesty line:** with the latest validation finding (§2.5) and its date. Until G3 runs it reads "not yet
  validated".

### 2.5 Does it work? (G3)

Calls are only useful if past calls came true. The walk-forward test:

1. **Point-in-time calls.** For each past year Y and each check date (1st and 15th of each month), mine the
   windows using **only years before Y** (`scanSeasonalWindows` with the prior-year list), apply the same
   relevance, vote, roll-up and test, and record the calls.
2. **Outcome.** Over the call's period in year Y, did the group's equal-weight return beat the rest of the scope
   (relative call) or go up (absolute call)? The pricing is the same as the scan's.
3. **Report:**
   - hit rate and average excess return of the calls, against a **calendar placebo** (the same procedure with
     each year's calendar rotated, as in Seasonal Rank §6);
   - per level and per stream;
   - plus how often a "call" was later reversed.

Expectation: the single-name seasonal rank showed no out-of-sample edge (2026-11-11). Group calls pool more
evidence, so they might do better, but the placebo is there so a null result reads as an answer.

### 2.6 Engine and files

| File | What |
|---|---|
| `lib/seasonalGroupCalls.ts` (new, **pure**) | `windowVotes(rows, today, lookahead)`, `rollUp(votes, metas, levels)`, `permutationTest(…)`, `bhAdjust`, `groupCalls(…)` returning cards + the level table; `overlapPeriod`. Worker-safe |
| `components/seasonal/SeasonalGroupCalls.tsx` (new) | The panel (§2.4) |
| `pages/eventlab/PerfFamily.tsx` | Mount above the Seasonal Patterns settings; feed it the same visible rows the tables use (singles + `pairRowData.seasonal` + `basketRowData.seasonal`) and `group.source` metas |
| `workers/seasonalGroupCalls.worker.ts` (new) | The permutation test (2,000 shuffles × groups × levels; fast, but kept off the main thread per house rule) and G3 |
| `lib/hints/seasonalGroupCalls.ts` | Control hints + an explainer of votes / breadth / pool rate / q |
| `scripts/test-seasonal-group-calls.ts` | Golden tests: pair vote signs; within-group pairs dropped; BICS single-group levels give "no contrast"; a group uniformly bullish in a uniformly bullish pool is **not** a call; a planted 6-of-6 group in a 50% pool is; BH ordering; overlap period |

## 3. Phases

| Phase | Scope | Done when |
|---|---|---|
| **G0** | Engine + golden tests (votes, roll-up, permutation + BH, overlap period) | Tests green; hand-check on today's prod pool (which groups come out, and why) |
| **G1** | Panel at the top of Seasonal Patterns: live / upcoming sections, cards, level table, click-to-filter, CSV, hints, mode note | Probe local + prod |
| **G2** _(now essential, see §5)_ | Relative coverage: **each name ÷ the equal-weight scope basket** (one "vs universe" row per name, the purest "beats everything else"), plus **"Pairs from scope"** (leg set = the filtered names, up to the existing 32-leg / 496-pair cap) so the relative stream has data; baskets as group votes; "leaders inside the group" note | Probe: storage legs → relative calls appear |
| **G3** | Walk-forward validation vs the calendar placebo (§2.5); finding on the panel with its date | Results written into §5 with prod numbers |
| **G4** _(optional)_ | Nightly alert "new group call"; open a group's equal-weight basket ratio vs the rest in Charts with the period shaded (the regime-band primitive) | Only if G3 shows calls beat the placebo |

## 4. Open points (defaults chosen; change if wanted)

- **Lookahead:** reuse the Upcoming panel's setting (default 14 days) so the panel and the list agree.
- **Thresholds:** ≥ 3 voting names, ≥ 40% of members, q ≤ 0.10 for a call. Tighten if it is noisy on prod.
- **Pairs:** the relative stream needs a pair set. G2's "pairs from scope" makes that one click; a full
  universe of pairs (77 names → 2,926 pairs) is too heavy for the client scan, so it stays capped.
- **BICS mode** has four levels, not six. The panel uses whatever the mode provides and says which.

## 5. Build notes / results

### G0: engine + golden tests (2026-11-13)

**Files:**
- `client/src/lib/seasonalGroupCalls.ts` (pure, worker-safe).
- `client/src/lib/seasonalGroupInputs.ts` (page side: `buildGroupWindows(rows, today, lookahead, { legsOf,
  basketGroupOf })` over `seasonalWindowPool`; kept apart because `lib/seasonalWindows` pulls in React-side
  modules).
- `scripts/test-seasonal-group-calls.ts` (all checks pass).

**Engine API:**
- `windowVotes` and `groupCalls(windows, metas, scope, { levels })` → `{ levels (contrast flags), rows,
  counts, tests }`.
- Helpers: `bhAdjust` and `overlapPeriod`.

**Golden tests:**
- Vote signs and weights; ended windows dropped.
- BH and overlap.
- A planted "Storage beats everyone" relative call (q 0.02); within-group pairs dropped; single-group level →
  no contrast.
- A uniformly bullish pool → no call.
- 6/6 bullish storage in a 33% pool → call; thin flags; live vs upcoming separate; deterministic.

**Two rules the tests added beyond the plan:**
1. **Leave-one-group-out for relative calls** (`robustMargin` 0.05). When Storage beats everyone, the other
   groups mechanically "underperform", but only against Storage. A relative call must hold with any single
   counter-group's votes removed; it's skipped at two-group levels. Without the rule, Office and Resi came out
   as false underperform calls.
2. **Small groups are hard to call honestly.** With a 55%-bullish pool in a 24-name universe, 6 of 6 bullish
   gives p ≈ 0.04 and q 0.24 across all the tests, which is the honest answer. Expect calls mainly from big
   groups or strong contrasts.

**Prod hand-check (2026-11-13, FactSet mode, 76 names):**
- The page's default scan (semimonth, 30–180 d, top-5 per side, |t| ≥ 2) has 45 live or ≤ 14-day upcoming
  windows. **Every one is bullish** (the mid-Nov → year-end rally): the absolute pool is 100% bullish, so 0
  tests and 0 calls. That is correct, and it is exactly the market-wide case §2.3 guards against.
- Levels: sub-industry has 16 groups; every broader FactSet level has just 2 (Equity REITs vs the rest), so
  sub-industry is where any contrast lives.
- **Consequence:** absolute windows alone will often say "everything is seasonally up". The useful
  "outperform the rest" signal needs relative windows, so **G2 is now essential**. The best version is each
  name ÷ the equal-weight scope basket (a relative window per name, directly "vs everything else"), with
  pairs-from-scope as the second source.

### G1 + G2: panel + vs-scope windows (2026-11-13, 3483012, prod-verified)

**Files:**
- `components/seasonal/SeasonalGroupCalls.tsx` (the panel), mounted at the top of Seasonal Patterns in
  `PerfFamily.tsx` (hidden in the Global group view).
- `lib/excessBars.ts`: each name ÷ the equal-weight index of the OTHER scope names (daily-rebalanced,
  self-excluded via sum − own).
- `workers/seasonalGroupCalls.worker.ts` + `lib/seasonalGroupRun.ts`: worker with an 8 s main-thread fallback.
- `lib/hints/seasonalGroupCalls.ts` (prefix `sgc`, explainer `sgc-explain`).
- Engine stream `ex` (kind "excess").

**PerfFamily wiring:**
- The `/perf-ex-rows` query loads each scope name's closes (`loadLegCloses`, 6 at a time), builds the excess
  bars, and scans them with `basketSeasonalRow` at the page's scan settings.
- The rows are branded `isEx` / `exOf` and **never join the tables**. They pass through the page's
  `visibleSeasonalRows` (min |t|, filters, showN), like everything else the panel reads.
- The toggle is persisted in `reit-viz:sgc-ex` (default on).
- Scope = the page's ticker rows (no price-only names, baskets or pairs), capped at 200.

**What the panel shows:**
- Live / Upcoming sections with up to 3 outperform and 3 underperform cards each. Calls come first; leans
  only when there are no calls.
- A card click lists the contributing windows (a live window moving against its pattern is marked).
- "Every group at <level>" table: levels without contrast are disabled.
- Look-ahead 7 / 14 / 30 d, CSV, the mode note (FactSet / BICS levels), and an honesty line ("not yet
  validated").

**Fixed during the build:** the relevance helper rounds day differences from `today`; a mid-afternoon "now"
turned tomorrow's end into 0 days, so the panel now passes midnight.

**Prod reading (2026-11-13, FactSet mode):**
- Settled in 10 s. Live: 34 vs-scope votes, 38 price votes; upcoming (14 d): 4 vs-scope, 6 price.
- **Retail leans outperform:** 5 of 10 names have bullish vs-scope windows; pool 39%; p 0.044, q 0.122.
  The windows end around Nov 14.
- **NNN leans underperform:** 8 of 14 names; 0% bullish vs pool 39%; p 0.061, q 0.122.
- No calls at q ≤ 0.10. Price windows are 100% bullish, so they're flat (no information).
- On prod's in-scope names, only sub-industry has contrast; every broader FactSet level is one group.

**Probe:** `verify-sgc.mjs` (session scratchpad), local + prod all pass. It covers: panel mounted, the mode
note, a contrast level, table rows, vs-scope votes, card detail, look-ahead 30 d, and no page errors.

### G3: walk-forward validation (2026-11-13, d598f4c, prod-verified)

**Files:**
- `lib/seasonalGroupValidate.ts` + `workers/seasonalGroupValidate.worker.ts`.
- `runGroupValidationJob` in `lib/seasonalGroupRun.ts`: worker only, no fallback.
- The panel's **Validate** button (`sgc-validate-run`) and its result block (`sgc-validate`).
- PerfFamily now also returns the vs-scope bars from `/perf-ex-rows` (query cache only).

**Method:**
- For each year Y: mine each name's vs-scope windows from years ≤ Y−2. Windows that wrap year-end in Y−1
  would otherwise read Y's data.
- Check dates are the 1st and 15th of each month, using the page's scan settings and visible-window rules, at
  the panel's look-ahead. Votes, the test and call rules are identical to the panel's (400 permutations).
- Each call is scored on its group's equal-weight mean excess return over its period, signed by direction.
- Placebos: the same call +182 days, and a random same-size group over the same period. t-stats are taken over
  per-date means.

**Golden test (random walks, |t| filter off so noise produces votes):**
- 214 checks: 17 calls (59% hit, t 0.8) and 83 leans (46%, t −2.0). Calls + leans pooled: 48%.
- So **a lean t of about −2 can appear on pure noise**.
- With the page's |t| ≥ 2 filter on, random walks produce no votes at all (the best mined window has t ≈ 1.3).

**Prod finding (FactSet, 249 check dates 2016–2026, 14-day look-ahead, 4 s in the worker):**

| | Real | Same call +6 months | Random group, same period |
|---|---|---|---|
| Calls | 3 · hit 67% · +0.32% | 3 · 33% · −0.32% | 3 · 33% · −0.12% |
| Leans | 37 · hit 38% · −1.06% (t −2.1) | 37 · 51% · −0.68% (t −1.1) | 37 · 65% · +0.38% (t 1.6) |

**Reading:**
- The call rule (q ≤ 0.10 after FDR) almost never fires on REIT history: 3 calls in ten years, too few to
  judge.
- Leans went the wrong way, but the noise test shows the same magnitude, so this is not a fade signal.
- The panel says so (the explainer finding and the live verdict line).
- **G4 (alerts / Charts hand-off) is not recommended** without a validated edge.

### Pairs from scope, inside each sub-industry, pair breadth (2026-11-13: 0da8a74, 44bed40, prod-verified)

**Pairs from scope (`sgc-pairs-scope`):**
- Replaces the pair-set legs (explicit pairs stay). The scope must fit the 32-leg / 496-pair cap; a bigger
  scope is spread round-robin across the finest groups (`spreadLegs`).
- Prod: 76 names → 32 legs over 16 sub-industries; 496 pairs scanned in 7–8 s; 320 live and 76 upcoming pair
  votes.

**Inside each sub-industry (`sgc-within`, toggle `sgc-in-toggle`):**
- Windows on each name ÷ the other members of its own sub-industry (`excessVsOthersBars` per group with ≥ 3
  names), built from the same closes as the vs-scope scan.
- Shows leaders ▲ and laggards ▼, live and upcoming. Descriptive only: it never votes.
- Prod example: Retail ▲ SKT / SPG, ▼ REG / BRX / FRT; NNN ▲ EPRT, ▼ DOC / BNL / EPR.

**Pair breadth fix (44bed40):**
- With about 2 legs per group, the old gate (≥ 3 names, ≥ 40% of scope members) made every pair row thin by
  construction.
- Pair windows are now judged against the group's legs in the pair set: min names = max(2, min(3, legs)),
  share = voting ÷ legs. A group with 1 leg stays thin; leave-one-group-out is unchanged.
- Prod after the fix, live: **Hotels 97% (2/2 legs, vs 19 names, p 0.039), Multi-Type 94% (2/2, vs 27, p 0.067)
  and Retail 82% (3/3, vs 13, p 0.099) became leans** (q 0.27).
- Towers, Single-Family, NNN, Office and Apartments are now tested but come out "none".
- Still no calls (q ≈ 0.27 after about 30 tests).

### Correction: two-sided p (2026-11-13, 3cbd8a0, prod-verified)

**The bug:** the direction (out / under) was read off the data, but the permutation p was the one-sided tail,
which doubles false positives. It was found by the noise test of the new score engine
(docs/perf-group-calls-plan.md P0): 6 calls in 20 noise draws before the fix, 1 after. p is now 2 × tail in
both engines.

**Prod after the fix:**
- Live: **Retail lean (q 0.24)** is the only card. NNN's lean is gone.
- Pair rows: Hotels is the only lean (p 0.078).
- **Walk-forward: 0 calls; 11 leans, hit 45%, mean −0.5% (t −0.8).**

The earlier "37 leans, t −2.1" and "Hotels / Multi-Type / Retail leans" readings were inflated by the bug and
are superseded. The finding text in the hints is updated.

### Non-overlapping outcomes (2026-11-13, b255f84, prod-verified)

**The fix:** the walk-forward re-scored the same group whenever a long window stayed relevant across
several half-month checks. A call is now scored only when its period starts after the last scored period for
the same level / group / direction / status has ended; placebos follow the call.

**Effect:**
- Random-walk control: lean t went from −2.0 to −1.3.
- **Prod: 0 calls; 10 leans, hit 40%, −0.71% (t −1.1)** (placebos: +15 days −1.69%, random group +0.18%).
- No edge, as before. This supersedes the earlier 11 leans / t −0.8 reading.

### Ranges + bear widening (2026-11-13: ef22917, 05ee089, 737539c; prod-verified)

**The range:**
- Every group row (cards + table) gets a **range for the group's excess return over its period**: 20th /
  median / 80th percentile of the same span in past years.
- Built in `lib/seasonalGroupRange.ts` (`groupPeriodRange`, `groupSpanReturn`) from the vs-scope bars, so it
  needs vs-scope windows on.
- Point-in-time: only spans that ended before the check count.

**Widen bear:**
- Off / ×1.5 / ×2 / ×2.25 (`sgc-bear-widen-*`); `widenRangeBear` = (1 + bear)^k − 1, applied when bear < 0.
- **The default is ×2.25.**

**Calibration in Validate (`sgc-validate-range`):**
- It covers **every listed group** at each check, non-overlapping per level / group. The first version
  scored only calls / leans, which was 10 observations.
- It reports raw / widened below-inside-above and the fitted widening (`fitBearWiden`).

**Prod (684 group-periods):**

| | Below | Inside | Above |
|---|---|---|---|
| Raw | 33.2% | 39.2% | 27.6% |
| **×2.25** | **20.2%** | **52.2%** | 27.6% |

- **Fitted ×2.27.**
- Short-period group means from about 10–15 past years make narrow ranges at both ends. **The bull end is
  also too narrow (27.6% above)**; bull widening is not built.

### Bull widening (2026-11-13: 756b8cd, 86dfb10; prod-verified)

- "Widen bull" (`sgc-bull-widen-*`; options Off / ×1.5 / ×1.75 / ×2 / ×2.25, shared with the bear setting):
  `widenRangeBull` = (1 + bull)^k − 1 when bull > 0.
- Validate also reports the fitted bull widening (`fitBullWiden`: the smallest k leaving ≤ 20% above).
- **Prod fit: ×1.73 → default ×1.75.**
- **With bear ×2.25 + bull ×1.75 (the defaults), the walk-forward is 20.2% below / 60.2% inside / 19.6% above**
  over 684 group-periods: on the 20 / 60 / 20 target. The raw range was 33.2 / 39.2 / 27.6.
- Test gotcha: the LCG + Box–Muller generator used in the older tests gives biased normals for some seeds.
  The bull-fit test uses mulberry32.
