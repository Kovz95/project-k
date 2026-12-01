# Pair Rank — pair up names WITHIN a classification level — plan

_Drafted 2026-10-29 (HEAD 2122df0). Status: **P0 + P1 SHIPPED 35f12ea, prod-verified 2026-10-29**
(kernel helpers + golden test §10, page pairing mode, grouped table / matrix / calls, hashes,
vendor-aware restore). **P2 + P3 SHIPPED 8c7f9fa, prod-verified 2026-10-29** (per-group Weekly
Ranks lists + walls, grouped Validate, per-group nightly alert) — see §7. P4 = this doc._

## 0. Ask (user's words)

> "within the pair rank page — I can also run the analysis by a certain classification level —
> make sure both factset and bloomberg classifications work. i.e. just pair up all stocks within
> a certain classification level"

Reading: a **pairing mode**. Instead of every A/B pair in scope (one tournament of C(N,2)
pairs), pick a classification level (Sector … Sub-Industry) and only pair names that share a
value at that level — one tournament **per group**, side by side, with the Logic Check /
Matrix / Calls / Validate / hand-offs all respecting the group boundaries. Levels and labels
must follow the loaded vendor: 4 BICS levels in Bloomberg mode, 6 RBICS levels in FactSet mode.

## 1. What exists today (build on it, not beside it)

| Piece | Where | Behaviour today |
|---|---|---|
| Scope → legs | `pages/PairRank.tsx` ~157–175 | `universe ∩ basket ∩ ClassFilterRow chips` + manual extras/removed → `legs` (sorted, `LEG_CAP = 120`) |
| Pair enumeration | `lib/pairRank.ts` `pairCount` / `pairAt` / `scorePairChunk` (`ChunkPayload.start/end` in canonical i<j order) / `assembleMatrix` | Always every pair of the panel's legs |
| Run | page `run` ~295–360 | ONE panel (`buildPanel(usable, closes)`), chunks over the worker pool, one N×N antisymmetric `VerdictMatrix`, `RunResult` in `useRunResultsState` |
| Derived | page `derived` memo ~239–252 | `aggregate` → `orderByScore` → `nameStats` → `triangleCensus` / `orderConflicts` / `strongestCalls` — all on the full matrix |
| Rank table grouping | `cfg.groupBy: GroupLevel` + `GROUP_LEVELS` filtered by `visibleLevelsOf(GROUP_LEVELS, "value")` ~811 | **Display-only** grouping of a global 1..N order (group header shows best # / avg #) |
| Vendor-aware levels | `lib/classTaxonomy.ts` (`computeClassTaxonomy`, `visibleLevelsOf`, `visibleClassKey`, `isBics`) | BICS fills 6 fields from 4 levels; hidden twins economy→sector, subsector→industryGroup; labels per vendor ("Industry Group" vs "Ind. Group", "Sub-Industry" vs "Subindustry") |
| Ticker meta | `getTickers()` → `/api/tickers` (per data mode) with the user's overrides applied client-side (`/api/tickers` itself is raw; since 2026-12-01) | Every row carries all six fields + `classSource` |
| Keys / hashes | `scopeHash(legs)`, `judgeHash(...)`; overrides + snapshots are server prefs keyed `${scopeHash}:${judgeHash}` | Stale banner when either hash moves |
| Data-mode scoping | `lib/dataModeBoot.ts` SCOPED_KEYS: `results-v1`, `legs-v1`, `snapshots`, `overrides` are per-mode; **`config-v1` is NOT** | A level key saved in FactSet mode can be read in Bloomberg mode |
| Validate | page `runValidation` ~374–442, kernel `walkForwardEval` / `pairWalkForwardEval` | Name-level IC across ALL active names; pair-level stats over decided pairs |
| Consumers | Calls tab → `stashWeeklyRanksImport` (ONE list), wall button (`createWallFromTickers` ~1170), nightly alert `pair-rank` (`lib/pairRankAlert.runPairRankOrder(spec.legs, …)`, `server/alerts/adapters.ts` ~696), CSV | All assume one global order |
| Precedent | `lib/liquidityPairs.ts` | "Pairs are formed WITHIN a classification group" — same idea, different engine |

What is missing: nothing restricts which pairs are **scored**, and every downstream number
(score, Copeland's `/(n−1)`, Bradley–Terry's per-component normalisation, IC, hand-off order)
assumes one connected tournament.

## 2. Target design

### 2.1 One concept: `pairing`

```ts
// PairRankConfig (lib/pairRank.ts types + page)
pairing: { mode: "all" } | { mode: "within"; level: ClassKey; minGroup: number }   // default { mode: "all" }
```

- **`all`** — today's behaviour, byte-for-byte (same hashes, same results, same snapshots).
- **`within`** — legs are partitioned by `meta[level]`; only intra-group pairs are scored.
  `minGroup` (default **2**: one pair is still a verdict; the Logic Check needs 3) — smaller
  groups and names with an empty value at that level are **skipped and listed** in the run
  note, exactly like `dropped`.

The level selector is the existing `GROUP_LEVELS` list through `visibleLevelsOf` (so it shows
Sector / Industry Group / Industry / Sub-Industry under BICS and all six under FactSet, with the
vendor's labels), restored through **`visibleClassKey()`** because `config-v1` is shared across
data modes (a FactSet `subsector` must come back as `industryGroup` in Bloomberg mode, an old
`supersector` as the broadest level). Group values come from the same `getTickers()` meta the
chips use, so the server-side classification overrides apply automatically.

When `pairing.mode === "within"`, the Rank tab's **group-by is forced to the pairing level**
(the selector shows it disabled with a tooltip "grouped by the pairing level") — a within-group
rank shown under any other grouping would be meaningless.

### 2.2 Kernel: block-diagonal tournament, no new scoring code

Scoring stays the existing `scorePairChunk` on a per-group **sub-panel**; the page stitches the
group matrices into ONE N×N `VerdictMatrix` where every cross-group cell is `s = 0, conf = 0`.
That keeps every existing consumer working on the same shape (matrix tab, detail overlay,
overrides by ticker, triangles, conflicts). New pure helpers in `lib/pairRank.ts`:

```ts
export interface PairGroup { label: string; idx: number[] }             // indices into result.legs
export function partitionLegs(legs: string[], groupOf: (t: string) => string, minGroup: number): { groups: PairGroup[]; skipped: { singleton: string[]; unclassified: string[] } }
export function groupPairCount(groups: PairGroup[]): number             // Σ C(n_g, 2) — the "N legs → P pairs" readout
export function stitchGroupMatrices(n: number, parts: Array<{ idx: number[]; m: VerdictMatrix }>): VerdictMatrix
export function subMatrix(m: VerdictMatrix, idx: number[]): VerdictMatrix
export function aggregateGrouped(m: VerdictMatrix, groups: PairGroup[], method, tau, confMin): { scores: number[]; order: number[]; groupOrders: number[][] }
```

`aggregateGrouped` runs `aggregate` on each `subMatrix` so Copeland normalises by `n_g − 1` and
Bradley–Terry is fitted per connected component (a BT fit on the stitched matrix is only
identified up to a per-group constant — never do that). `order` is the concatenation of group
orders (groups sorted by label; this is what the Matrix tab draws, giving diagonal blocks), and
`groupOrders` gives the within-group rank the table shows. `nameStats`, `triangleCensus`,
`orderConflicts`, `strongestCalls` run unchanged on the stitched matrix: cross-group cells have
`conf = 0`, and the plan **guards `confMin ≥ 0.01` in within mode** so `isDecided` can never
treat them as decided ties (today `confMin` can be 0).

Cost falls from C(N,2) to Σ C(n_g,2), so the cap moves from legs to pairs: in within mode
`LEG_CAP` applies **per group** and the readout shows `k groups · P pairs · x singleton · y
unclassified`.

Also mirrored in `RunResult`: `pairing`, `groups: PairGroup[]`, `skipped`. `scopeHash` gains a
second argument — `scopeHash(legs, pairingKey)` where `pairingKey = "" | "within:<level>:<minGroup>"` —
so "all pairs" and "within Sub-Industry" on the same legs never share overrides, snapshots or
the stale check. In `all` mode the hash is unchanged (existing server prefs keep matching).

### 2.3 Page changes (`pages/PairRank.tsx`)

1. **Toolbar**: after the preset selector, a `Pairs:` select `prk-pairing` — "All pairs in
   scope" | "Within <level>" for each visible level; a `min group` number input `prk-pairing-min`
   shown only in within mode. Both live in `cfg` (persisted, PagePresets `capture/apply`,
   workspace `serialize/restore`, AlertMe `getConfig`).
2. **Scope readout** `prk-scope-count`: within mode shows `N legs · k groups → P pairs`, plus the
   skipped counts in amber.
3. **Run**: `partitionLegs(usable, t => meta[level] ?? "", minGroup)` after the history filter
   (a name dropped for history must not leave its group counted); one `buildPanel` per group
   (dates are the union inside each group — same as today, just per group); chunks per group
   through the same pool (chunk granularity = per group, split further when a group alone has
   more than `pool.size × 3` chunks' worth); `stitchGroupMatrices` → `RunResult.s/conf`. `parts` /
   `whys` / `bars` stay in **canonical global pair order** (unscored pairs = 0 / "" / 0) so the
   detail overlay's `pairIndex` lookups and the `n > 90` slimming are untouched.
4. **Derived**: `aggregateGrouped` when `result.groups`, else today's path. Rows gain
   `groupRank` and `groupSize`; the `#` column shows the within-group rank; group header shows
   `n names · C(n,2) pairs · consistency` (a per-group `triangleCensus` on the sub-matrix, cheap).
   `Δ` against snapshots is a **within-group** delta: `Snapshot` gains `ranks?: Record<string, number>`
   (absent on old snapshots → fall back to position in `order`).
5. **Matrix tab**: `order` is already group-concatenated; add thin separators between blocks
   (`PairRankMatrix` gets an optional `blocks?: number[]` = cumulative group sizes) and grey out
   unscored cells (`conf === 0` renders as the empty colour, today it would read as a neutral verdict).
6. **Logic Check / Calls**: unchanged in code; results are intra-group by construction. Calls
   rows show the group label as a column so a 60-row list reads sensibly.
7. **Hand-offs**:
   - Weekly Ranks: per-group button in the group header (`prk-send-wr-<group>`) creating one
     list `Pair Rank · <preset> · <group> · <date>`; the global "Send" creates one list per
     group — `stashWeeklyRanksImport` takes `WeeklyRanksImport | WeeklyRanksImport[]` and
     `WeeklyRanks.importList` loops. Never concatenate groups into one order: the cross-group
     ordering was not judged.
   - Wall: per-group wall from the header; the global button makes one wall with group dividers
     if `createWallFromTickers` supports sections, else one wall per group.
   - CSV: `group`, `group_rank`, `group_size` columns.
8. **Validate tab** (within mode): name-level IC on **pooled within-group percentile ranks** of
   score and forward return (`walkForwardEval` gets an optional `groups` argument and ranks inside
   each group before pooling; quantile spread Q1−Q5 likewise). Without this the IC is dominated
   by sector drift and says nothing about the pairing. Pair-level `pairWalkForwardEval` is already
   intra-group because only decided pairs trade. The Validate header states "within <level>, k groups".
9. **Nightly alert**: the `pair-rank` spec stores the resolved groups (`groups: {label, legs}[]`
   next to `legs`, like legs are resolved today); `runPairRankOrder` accepts an optional `groups`
   and returns per-group orders; the adapter fires top/bottom `edge_g = min(5, floor(n_g/3))` per
   group and labels hits `#i of n_g in <group>`. Spec `summary` text says "within <level>".

### 2.4 Vendor parity — what "both FactSet and Bloomberg work" means concretely

| Concern | Mechanism | Check |
|---|---|---|
| Level list | `visibleLevelsOf(GROUP_LEVELS)` — hidden twins removed, labels from the taxonomy | Bloomberg: 4 options with BICS names; FactSet: 6 with RBICS names |
| Persisted level across modes | `visibleClassKey(cfg.pairing.level)` on read; `config-v1` is unscoped | Save "within subsector" in FactSet, switch to Bloomberg → "within Industry Group", no blank select |
| Group values | `getTickers()` meta — overrides applied (one store for both modes since 2026-12-01) | A per-ticker override moves the name's group on the next run |
| Empty-ticker-list flash | `computeClassTaxonomy([])` defaults to the active mode | No FactSet labels flashing in Bloomberg mode |
| Hash isolation | `results-v1`, `snapshots`, `overrides`, `legs-v1` are already SCOPED_KEYS | A Bloomberg run never shows as a FactSet result |
| Single-value levels | a level with one value (Sector under the 77-REIT workbook) is a legal choice — it degenerates to "all pairs" with one group | Readout says `1 group`; no option hiding (per the 2026-10-09 BICS audit) |

## 3. Phases

| Phase | Deliverable | Files |
|---|---|---|
| **P0 — kernel** | `partitionLegs`, `groupPairCount`, `subMatrix`, `stitchGroupMatrices`, `aggregateGrouped`, `scopeHash(legs, pairingKey)`; golden tests: stitched matrix antisymmetric, cross-group `conf = 0` and never decided, per-group planted orders recovered by all three aggregations, BT per component, `all` mode hashes unchanged | `lib/pairRank.ts`, `scripts/test-pair-rank.ts` |
| **P1 — page** | `cfg.pairing` + selector + min-group, run per group, stitched result, grouped derived, within-group rank + Δ, readouts, matrix separators/greyed cells, CSV, PagePresets/workspace/`visibleClassKey` restore | `pages/PairRank.tsx`, `components/pairRank/PairRankMatrix.tsx` |
| **P2 — hand-offs** | per-group Weekly Ranks lists (array import), per-group walls, Calls group column | `lib/pairRankHandoff.ts`, `pages/WeeklyRanks.tsx` (`importList` loop), `PairRank.tsx` |
| **P3 — validate + alert** | grouped `walkForwardEval`, Validate header; alert spec `groups` + adapter per-group edges | `lib/pairRank.ts`, `lib/pairRankAlert.ts`, `server/alerts/adapters.ts`, `PairRank.tsx` |
| **P4 — docs** | plan status, `docs/pair-rank-plan.md` §3 scope note, memory update | `docs/*` |

P0+P1 is the user-visible feature; P2–P3 can ship behind it.

## 4. Verify

- **Golden**: `npx tsx scripts/test-pair-rank.ts` (new section 10 "within-group tournament").
- **Typecheck from `reit-viz/`** (`npx tsc -p .` — repo-root invocation reports nothing) and
  **`npx vite build`** before pushing (worker chunking gotcha is unchanged, but the build is the
  only thing that catches it).
- **Headless probe** (scratchpad `verify-pair-rank-within.mjs`, temp Vite config on 5211
  proxying `/api` + `/data` READ-ONLY to prod with in-memory `/api/prefs`; block prefs; **never
  click `prk-send-wr`** — it creates a real Weekly Ranks list):
  1. Bloomberg mode (`/api/data-mode`): `prk-pairing` lists exactly Sector / Industry Group /
     Industry / Sub-Industry; pick Sub-Industry, Run; assert `prk-scope-count` reads
     `k groups → P pairs` with `P === Σ C(n_g,2)` recomputed from the table's group sizes;
     every `prk-row-*` `#` is ≤ its group size; Matrix canvas: sample one cross-group cell →
     empty colour; Logic Check triangles all three names share the group.
  2. Independence check: run "all pairs", then "within Sub-Industry"; for one intra-group pair
     the detail overlay's `s` / `conf` are identical (same judge, same series) — proves the
     stitch didn't shift indices.
  3. FactSet mode on the 5001 editable build: 6 options with RBICS labels; same assertions.
  4. Mode switch with a saved `within subsector` config → Bloomberg shows "within Industry
     Group" selected (not blank), `prk-stale` shown until Run.
  5. Validate in within mode: header says "within Sub-Industry, k groups"; IC rows populate;
     cancel works.
- **Prod** after deploy: the two-run independence check and the vendor level list (prod is
  Bloomberg); diff `/api/prefs` before/after and delete any leaked `__autosave__` or Weekly
  Ranks row.

## 6. Build notes + verification (2026-10-29, P0 + P1)

**Kernel (`lib/pairRank.ts`)**: `Pairing` / `DEFAULT_PAIRING` / `WITHIN_CONF_MIN`, `pairingKey`,
`partitionLegs`, `groupPairCount`, `subMatrix`, `pairIndexOf`, `stitchGroupChunks` (matrix + the
global-pair-order `parts/whys/bars` side arrays), `aggregateGrouped`; `scopeHash(legs, pairing)`.
Golden test section 10 (`npx tsx scripts/test-pair-rank.ts`): partition, stitched antisymmetry,
cross-group never decided, intra verdicts equal the all-pairs run, side-array indices, per-group
orders for all three aggregations, hash isolation — all pass.

**Page (`pages/PairRank.tsx`)**: `cfg.pairing`; the run always goes through groups (all-pairs =
one group covering every leg, so the old path is the same code); within mode re-partitions after
the history filter; `derived` uses `aggregateGrouped` + per-group census (`groupInfo`); rows carry
`groupSize`/within-group `rank`; snapshots store `ranks` for the Δ column; `effConfMin` floors
the confidence at `WITHIN_CONF_MIN` in within mode everywhere the page decides a pair; toolbar
`prk-pairing` / `prk-pairing-min`; group-by forced + disabled on a grouped result; Matrix gets
`blocks` (separators, cross-block cells unpainted and unclickable); Calls rows show the group
label; Send-to-Weekly-Ranks and the nightly alert refuse within-mode results until P2/P3; CSV
adds `group`, `group_size`. Level restore goes through `visibleClassKey` because `config-v1` is
not a data-mode-scoped key.

**Verified** (headless Chrome, editable client on a temp Vite proxy to prod READ-ONLY — prod was
in **FactSet** mode, 76 names, 4 excluded → 72 legs; the Bloomberg layout was exercised by
rewriting `/api/tickers` into the BICS shape (L1→economy+sector, L2→subsector+industryGroup,
`classSource` bloomberg-bics) and `/api/data-mode` to bloomberg on a second proxy):

| Check | FactSet (real data) | BICS layout (mocked shape) |
|---|---|---|
| Level options + labels | 6, RBICS names | 4, BICS names (Industry Group / Sub-Industry) |
| Scope readout = Σ C(n_g,2) over Sub-Industry | 71 legs · 14 groups → 223 pairs, 1 singleton noted | same |
| Run meta, result `groups`, members match the level | ✓ | ✓ |
| Stitched matrix: cross-group s=0/conf=0, antisymmetric, every intra pair conf>0 | ✓ | ✓ |
| Table: 14 headers, label order, ranks 1..n_g per group, header `n names · C(n,2) pairs · consistency` | ✓ | ✓ |
| Row detail lists only group-mates | ✓ | ✓ |
| Matrix canvas: intra-block painted, cross-block alpha 0 | ✓ | ✓ |
| Calls row shows group; Send-to-WR disabled (never clicked) | ✓ | ✓ |
| Switch pairing → stale; all-pairs run; intra-group verdicts identical (223 pairs, max Δ 0) | ✓ | ✓ |
| Saved level restore | subsector→subsector, supersector→economy | subsector→industryGroup, supersector→sector |

Probe: scratchpad `verify-pair-rank-within.mjs` (`BASE=… EXPECT=factset|bics`); temp config
`vite.verify.pairrank.config.mts` (deleted after). Gotchas: prod nginx gzips `/api/tickers` even
without `accept-encoding` (gunzip in the mock); the probe's ground truth must subtract
`/api/excluded-tickers/workbook` (the page's default scope is the universe minus exclusions).
`npx tsc -p .` clean; `npx vite build` clean.

**Prod (35f12ea, deploy run 40885239965):** the same probe straight against
`https://45.63.20.126` with `BLOCK_PREFS=1` (prefs/workspaces/custom-charts blocked at the
network level so the run writes nothing) — 33/33 pass on the FactSet dataset; the snapshots pref
and the Weekly Ranks lists pref were unchanged before/after (4 snapshot keys, no new list).

## 7. Build notes + verification (2026-10-29, P2 + P3)

**P2 hand-offs.** `stashWeeklyRanksImport` takes one import or an array; `takeWeeklyRanksImport`
returns the array and `WeeklyRanks.importList` runs once per entry (the last becomes active).
Pair Rank: `groupImport(label)` = the group's ranked order + its strongest calls (`derived.calls`
filtered to the group, `callMin`/`callMax`, greedy contradiction-free via `analyzeConviction`)
as pins, named `Pair Rank · <preset> · <group> · <date>`. Group header buttons
`prk-send-wr-group-<i>` / `prk-wall-group-<i>` (stopPropagation so the header still collapses);
the Calls-tab Send reads "(k lists)" and makes one list per group; the global Wall makes one wall
per group (`createWallFromTickers` has no sections). A concatenated cross-group order is never
handed off.

**P3 Validate.** `runValidation` partitions after the history filter (same as the run); jobs =
group × round-robin date slice, pulled by `pool.size` lanes; each group's `ValidatePayload` is
its sub-panel **on the full panel's date axis** (so `endIdxs` line up); `stitchValidateResults`
puts the per-date results back in global pair order; `walkForwardEval(…, groups)` scores via
`aggregateGrouped` and measures IC on **pooled within-group percentile ranks** (spread on
group-demeaned returns; groups with <2 eligible names skipped per date). Entry text: "N legs in
k <level> groups (IC on pooled within-group ranks)". Golden test §11: stitched validation equals
the all-pairs verdicts on intra pairs, cross pairs 0/0, pooled n = every eligible name, and on
two groups with opposite sector drift the all-pairs IC is 0.79 (drift) while the within IC is
0.20 with t 3.8 (the real own-drift signal) — exactly the inflation this phase removes.

**P3 alert.** Spec gains `pairing` + `groups` (resolved label → legs at creation, like `legs`)
and `cfg.confMin` is the effective floor; `runPairRankOrder(legs, cfg, specs, pairing?, groups?)`
re-partitions after the history filter, scores per-group sub-panels, stitches, applies the
overrides keyed by `scopeHash(legs, pairingKey)` and returns per-group orders; the adapter fires
`edge_g = max(1, min(edge, ⌊n_g/3⌋))` a side per group, key `name|end|group`, label
`#i of n_g in <group> (top/bottom e)`.

**Verified** (editable client on the read-only prod proxy, in-memory prefs — FactSet data, 72 legs
→ 71 in 14 Sub-Industry groups):

| Check | Result |
|---|---|
| Group header buttons | 14 Weekly Ranks + 14 Wall buttons |
| One group → Weekly Ranks | new list `Pair Rank · Ride relative strength · Apartment Equity REITs · 2026-10-29`, order = group rank order (6), 9 pins all intra-group, list active |
| Global Send | reads "(14 lists)", creates 14 lists, each = its group's own order |
| Group wall / global Wall | wall holds the group's order; global makes 14 walls |
| Validate (2y) | header "within Subindustry · 14 groups · IC on pooled within-group ranks"; entry labelled with the group count; table populated; no error |
| Alert dialog | summary "re-rank these 71 names within their 14 Subindustry groups …"; create never clicked |
| Real alert worker | scratchpad `run-alert-local.mjs` spawns `server/alerts/workerDev.mjs` with a within spec against the proxy: 44 hits, every key `name|end|group`, every hit in its own group, per-group edges correct for all 14 groups (e.g. NNN n=14 edge=4, Data Center n=2 edge=1) |
| P0/P1 probe regression | re-run after P2/P3 (Send assertion flipped to "enabled, (k lists)") |

Probes: scratchpad `verify-pair-rank-p23.mjs` (refuses non-local bases — it writes lists and
walls), `run-alert-local.mjs`. Gotchas: server prefs are data-mode scoped (`<key>@factset`); the
workspace autosave restores the tab you left on, so a probe must click `prk-tab-rank` after
navigating back. `npx tsc -p .` clean; `npx vite build` clean; golden tests all pass.

**Prod (8c7f9fa, deploy run 40889959147):** read-only subset straight against
`https://45.63.20.126` (prefs / alerts / workspaces blocked at the network level; hand-off and
create buttons present but never clicked) — 9/9: 14 group-header button pairs, Calls Send reads
"(14 lists)", grouped Validate (2y) runs with the group-labelled entry and a populated table,
alert summary describes per-group ranking. The P0/P1 probe re-ran on prod as a regression
(`BLOCK_PREFS=1`). The nightly worker itself was exercised locally against prod data (§7 table);
on prod it runs with the nightly job.

## 8. Pooled within-group individual ranking (2026-10-29, SHIPPED 1e430b6, prod-verified)

**Ask:** "can the pair ranking also rank the stocks individually?" — a single 1..N list while
still only judging pairs inside a group.

**Design:** every name gets its **within-group percentile** `pct = (groupRank − 1)/(n_g − 1)`
(0 = top of its group, 1 = bottom); the pooled order sorts by `pct`, then score (desc), then
ticker. A group winner outranks a group loser whatever the groups' drift, and the pooled order
preserves each group's own order, so intra-group pins can never contradict it. Kernel:
`aggregateGrouped` now also returns `pct`, `pooledOrder`, `pooledRank` (golden test §10 asserts
1..N, monotone pct, group order preserved, group winners in the top k). Page: `cfg.rankView`
"group" | "pooled" toggle on the Rank tab (`prk-rank-view-*`, only on a within result); pooled
view = one flat list with `#` = pooled rank and extra columns Group / In group (`r/n_g`) / Pct
(sortable + filterable; `prk-pooled-*-<ticker>` testids); Δ compares pooled ranks (snapshots
gain `pooled`); CSV adds `group_rank`, `group_pct`, `pooled_rank`; Calls tab gains **Pooled
list** (ONE Weekly Ranks list in pooled order, intra-group calls as pins) and **Pooled wall**.

**Verified** (read-only proxy, in-memory prefs, 71 names / 14 Sub-Industry groups): 18/18 —
toggle absent on an all-pairs result; pooled view is one flat list 1..71 with no headers; Group
column matches membership; In group reads `r/n`; Pct non-decreasing and equal to the formula;
the 14 group winners hold the top 14 slots; every group's order preserved; group-by stays
disabled; By-group restores the headers; pooled list named "… · pooled within Subindustry · date"
with order = table order and 60 intra-group pins; pooled wall in pooled order. Probe:
scratchpad `verify-pair-rank-pooled.mjs` (`PROD=1` = read-only, no hand-off clicks). tsc / vite
build / golden tests clean.

**Prod (1e430b6, deploy run 40892850835):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; Pooled list / wall buttons present,
not clicked) — 14/14; the within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 9. Rank columns on an all-pairs run + opaque pair detail (2026-10-29, SHIPPED 1227b9f, prod-verified)

**Ask:** "is there a way to do in scope pair ranks + individual list of ranks 1..N" — both at
once. An all-pairs run already contains every group's tournament as a **sub-matrix** of the full
verdict matrix, so `rank cols by <level>` (`prk-rankcols`, all-pairs results only) adds, from the
same run and with no extra scoring: **Group (<level>)**, **Group #** (`r/n_g`, the group's own
tournament via `aggregateGrouped` on `partitionLegs(result.legs, …, 2)`), **Pooled #** (percentile
pooling as §8); names with a blank value or in a singleton group show "—". The `#` column stays
the in-scope rank. Grouping the table by the same level puts pairs / consistency (and the
per-group Weekly Ranks / Wall buttons, which use the group's tournament order) in the headers;
the Calls tab's Pooled list / Pooled wall work on this result too. The within by-group view also
gained a Pooled # column. Config `cfg.rankColsLevel` (restored through `visibleClassKey`).

**Pair Matrix click-through:** the pair detail overlay (`prk-detail`) used `bg-background/95`,
so the matrix bled through behind the charts; that was a backdrop choice, not a bug the user
wanted — now `bg-background` (opaque).

**Verified** (read-only proxy, in-memory prefs; 72 legs, 71 grouped in 14 Sub-Industry groups),
19/19: selector absent on a within result / present on all-pairs; no extra columns until a level
is chosen; `#` stays 1..72; **Group # and Pooled # equal the within-pairing run's ranks name for
name** (same sub-matrices, same verdicts — 23 of 71 names rank differently inside their group than
their in-scope order would suggest, which is the point); denominators = group sizes; ungrouped
names blank; group headers carry pairs + consistency when grouped by the level; detail overlay
background `rgb(14,17,21)` alpha 1 with chart canvases; pooled list in pooled order with 16
intra-group pins. Probe: scratchpad `verify-pair-rank-rankcols.mjs` (`PROD=1` read-only). tsc /
vite build clean.

**Prod (1227b9f, deploy run 40902373646):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked; hand-off buttons present, not
clicked) — 17/17 incl. Group # = within run name-for-name and the opaque overlay; the
within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 10. Any-metric basis + ratio/spread mode (2026-10-29, SHIPPED b583fdc, prod-verified)

**Ask:** "can you make the basis be any available metric amongst the two stocks?"

**Design:** the basis picker is the shared `MetricPicker` with no `metrics` subset — the
app-wide metric universe (646 entries on prod: price, multiples, yields, growth, estimates,
fundamentals, transforms). Legs without ≥ `minBars` of the series are dropped per run and
listed in the note, as before. A metric can be non-positive (yields, growth, spreads), where a
log ratio is undefined, so the pair series has a **mode**: `ratio` x = ln(A/B) (positive values
only) or `spread` x = A − B (raw values, any sign); **auto** = spread for %-type metrics
(`isPercentMetric`), ratio otherwise, with a manual override (`prk-basis-mode`). Every judge
only differences / z-scores x, so both modes are exactly antisymmetric (golden test §12 on a
raw panel with negative values). Kernel: `buildPanel(legs, closes, log)` + `basisKey(basis,
mode)` (the hash key; "close" ratio is unchanged so old hashes still match). Page: `cfg.basisMode`,
`effBasisMode`, `RunResult.basisMode`, closes cache keyed by basis+mode, run / validate /
detail / triangle inspector / alert engine all mode-aware (the detail overlay and triangles
chart A − B on a spread basis). Config read now merges the defaults so a config saved by an
older build cannot leave a field undefined. Catalog judges see `exp(x)` — monotone-correct on a
spread, scale-distorted (see `docs/pair-rank-custom-composite-plan.md` §5).

**Verified** (read-only proxy, prod FactSet data), 14/14: price → "auto → ratio"; picker offers
646 metrics incl. yields and multiples; Dividend Yield → "auto → spread", run scores 70 names
(2 dropped for history), every verdict finite, matrix antisymmetric, run meta "(spread A−B)",
detail overlay "Spread: MPT − COLD"; forcing ratio flags stale and re-runs under a different
judge hash; P/FFO LTM → ratio, 70 names. Probe: scratchpad `verify-pair-rank-basis.mjs`
(`PROD=1` read-only). tsc / vite build / golden tests clean.

**Prod (b583fdc, deploy run 40908161015):** the same probe read-only against
`https://45.63.20.126` (prefs / alerts / workspaces blocked) — 14/14, identical numbers; the
within-pairing probe re-ran as a regression with `BLOCK_PREFS=1`.

## 5. Risks / decisions already taken

- **Cross-group cells are "no pair", not "tie"** — encoded as `conf = 0` with a `confMin ≥ 0.01`
  guard in within mode. The alternative (a mask array on `VerdictMatrix`) touches every kernel
  function for no gain.
- **Groups sorted by label, names ranked within** — the global `order` is a display order, never
  a claim about cross-group preference; every consumer that implies a cross-group order (single
  Weekly Ranks list, single alert edge) is split per group instead.
- **No cross-level roll-up** (e.g. rank Sub-Industries by their members) — out of scope; the
  group header's `avg #` already hints at it and a roll-up would need its own judge.
- **Global universe names** are not in Pair Rank's scope today (it reads workbook `/api/tickers`);
  pairing applies to whatever the page scopes to. Adding the 9,413-name BBG universe is a
  separate ask (per-group `LEG_CAP` makes it feasible later).
- **Antisymmetry invariant** is untouched: sub-panels use the same `scorePairChunk`; the golden
  test re-asserts `s[i][j] = −s[j][i]` on the stitched matrix.
