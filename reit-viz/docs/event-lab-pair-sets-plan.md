# Event Lab — pair SETS on every sub-tab ("all the pairs, order doesn't matter") — plan

_Drafted 2026-11-05. Status: **P0–P3 BUILT 2026-11-05 on `feat/event-lab-pair-sets`, verified locally against prod's API, not yet deployed.** Companions: `components/AddPairControl.tsx`
(today's one-at-a-time "+ Pair"), `lib/usePairComboPicker.tsx` (the research-tab leg-set →
all-combinations picker this copies), `lib/wallPairs.ts` (pair-key helpers + the 32-leg cap),
`lib/yahooPairsRatio.ts` (A ÷ B series on the global date axis, Yahoo fallback)._

## 0. Ask (user's words)

> "add pairs in the event lab tab to every sub tab — all the pairs where order does not matter
> to the analysis — like the pair combos feature on the research tab. Right now there is a
> + Pair button but you can only add 1 pair at a time."

## 1. Where Event Lab stands today

| Sub-tab | Pair support now | What a pair means there |
|---|---|---|
| Performance | `+ Pair` popover (AddPairControl) → `pairDefs: string[]` of `"A/B"`; one pair per click; rows "Pair · ratio" in periods / seasonality / monthly / seasonal-patterns (NOT the events view); legs fetched **sequentially per pair** | the A ÷ B close ratio run through the basket row builders |
| Sigma | same control → `customPairs: string[]` (also mirrored in `localStorage` `sigma-custom-pairs-v1`); legs cached per leg; pair rows get **no "open in Study" button** | σ-move of the ratio series; live quote synthesised from both legs |
| Event Study | a `pairs` **mode** with two pickers (Ticker A / Ticker B) → exactly one pair per run; `cross` mode runs one study per ticker with an 8-worker loop | conditions + horizons evaluated on the ratio; calendar / guidance conditions read leg A |
| Earnings | none (Playbook = one name; Screen = universe) | — |
| Guidance | none | — (no price series at all; a guidance walk is one company's fundamentals) |
| Drivers | none | — (regresses A's print reaction on A's KPIs) |
| Earnings Calendar | none | — (a month grid of print dates) |

The research tab's "Pair Combo" mode (`usePairComboPicker`) is the model the user points at:
a **leg set** (up to 32 names) that expands to **all N·(N−1)/2 unordered combinations**
(cap 496), plus a chip list, a Clear, a per-page `localStorage` key, and `serialize/hydrate`
for workspaces.

### 1.1 "Order does not matter" — exactly what that buys

Which pairs exist is unordered: `{WELL, VTR}` is one pair, never two. Every number the tabs
report, though, is computed on an **oriented** ratio A ÷ B, and flipping the legs flips the
sign of the move (σ of B/A ≈ −σ of A/B, event returns ≈ negated). So the plan:

- de-duplicates on the **unordered** key (adding `VTR/WELL` when `WELL/VTR` exists is a no-op
  or an orientation change, never a second row);
- shows **one orientation per pair**, chosen by the rule the research tab already uses —
  combos are oriented by leg order (**first-added leg is the numerator**), explicit pairs keep
  the order the user typed;
- gives every pair chip a **Flip** (⇄) so any row can be read the other way round without
  retyping. No tab ever computes both orientations.

## 2. Design — one pair-set model, one control, adopted tab by tab

### 2.1 `lib/pairSet.ts` (new, dependency-free)

```ts
export interface PairSetState { legs: string[]; explicit: string[] /* "A/B", oriented */; flipped: string[] /* unordered keys */ }
export const MAX_PAIR_LEGS = 32;   // re-export from wallPairs
export const MAX_PAIRS = 496;
export function unorderedKey(a, b): string            // "A|B" with A<B — the identity
export function legCombos(legs): string[]              // "L0/L1", "L0/L2", … in leg order (the research-tab rule)
export function resolvePairs(s: PairSetState, cap = MAX_PAIRS): string[]
//   explicit ∪ legCombos(legs), dedup on unorderedKey (explicit wins orientation), flips applied, capped
export function parsePairList(text): string[]          // "WELL/VTR, O/NNN\nPLD/REXR" → ["WELL/VTR", …] via splitPairKey
export function legsOf(pairs): string[]
export function migrateLegacy(x: unknown): PairSetState // string[] (old pairDefs / customPairs) → {legs: [], explicit: x}
```

`resolvePairs` is pure and memoised by the hook below; Perf / Sigma keep consuming a plain
`string[]` of `"A/B"` keys, so their row builders do not change.

`usePairSet(storageKey?)` (same file, React): state + `serialize()` / `hydrate(any)` (accepts
the legacy `string[]` shape through `migrateLegacy`), `pairs` (resolved), `addPair`, `addLegs`,
`removeLeg`, `removePair`, `flip`, `clear`, `addFromTickers(list)` (basket / scope members, capped
at 32 with a notice). Mirrors `usePairComboPicker`'s persistence (`reit-viz:pair-set:<key>` in
`localStorage` as the no-workspace fallback) so the research tab and Event Lab behave alike.

### 2.2 `PairSetControl` — `AddPairControl` grows two sections, keeps its API

Evolve the existing component in place (same file, same `testIdPrefix` ids `-open`, `-quick`,
`-add`, `-chip-<A-B>`, `-remove-<A-B>`, `-error`, `-popover` — the Perf / Sigma probes keep
passing), adding:

1. **Leg set** section — the research tab's leg editor: an `UnifiedTickerPicker` "Add leg",
   amber leg chips with ×, Clear, and the live counter `N legs → M pairs (capped)`. Extracted
   from `usePairComboPicker.ui` into a presentational `PairLegSetEditor` that BOTH the hook and
   this control render, so the two surfaces cannot drift.
   New ids: `-leg-input`, `-leg-<T>`, `-leg-remove-<T>`, `-clear-legs`, `-count`.
2. **Bulk sources** row — `From basket ▾` (any basket / the page's basket scope → its members
   become legs; `-from-basket`), `From scope` (the page's filtered universe when ≤ 32 names;
   `-from-scope`), and `Paste list` (textarea, `parsePairList`; `-paste`).
3. **Active pairs** chip list gains a per-chip **⇄ flip** (`-flip-<A-B>`) and the trigger
   label becomes `Pairs (M)`; above ~60 chips the list collapses to a count + "show all".
4. The single-pair pickers + quick `A/B` field stay exactly as they are (top section).

Props: `set: ReturnType<typeof usePairSet>` (new) **or** the legacy `onAdd/existing/onRemove`
trio (kept so nothing else breaks — only Perf and Sigma use the control today, but the
legacy path costs nothing). `tickers`, `basketScope?` (for From scope/basket), `maxLegs?`.

Hints: the control is a shared component, so new entries go in
`lib/hints/sharedWidgets.ts` as `shared-pairset-*` (leg input, from-basket, from-scope,
paste, flip, count) and `scripts/test-hints.ts` must stay green — every new `data-testid`
needs a `Hinted` or a hint-title (the T0–T5 rule).

### 2.3 `lib/pairLegSeries.ts` — fetch each LEG once, join in memory

Today Perf fetches both legs **per pair, sequentially** (`for (const def of pairDefs)`), so 496
pairs would be ~1,000 serial requests. With a leg set the right unit is the leg:

- `loadLegCloses(sym): Promise<{dates, closes, opens?}>` — workbook (`getMetricSeries(sym,"close",{slim:true})`)
  → `/api/yahoo-prices/<sym>` fallback, in a bounded cache (`lib/boundedCache`), de-duplicated
  in flight; 6-wide concurrency like Perf's basket worker.
- `ratioBars(a, b)` — inner-join on date (the Study / Sigma join, one copy); the global-axis fast
  path (`getYahooPairsRatio`) when both legs are workbook names.
- `resolvePairSeries(pairs)` → `Map<"A/B", bars>`: legs first (N requests), then N·(N−1)/2
  joins on the main thread, chunked through `yieldMain` so 496 joins never block a frame
  (memory rule: heavy client compute off the main thread — joins are cheap, the ROW BUILDERS
  are the heavy part; see per-tab caps below).

### 2.4 Per-tab caps (soft, surfaced in the control's counter)

| Tab | Per-pair cost | Cap | Why |
|---|---|---|---|
| Performance | 3 row builders over ~2.5k bars | 200 pairs | monthly + seasonal builders are the slowest; above 200 the "Baskets" worker pattern (6 async workers + `yieldMain`) keeps it fluid |
| Sigma | one σ computation + live quote per leg | 496 (full) | already cached per leg; quote fan-out is per leg, not per pair |
| Event Study | one `computeStudy` per pair | 496 (full) | the cross runner already does 75+ tickers in an 8-worker loop |
| Earnings | one `loadPrintEvents` per pair (prints + consensus for leg A) | 100 pairs | the consensus series fetch per leg A dominates; cached per leg |

Over the cap: the control shows `M pairs · first 200 run` and the tab runs the first M in
resolved order (explicit pairs first, then combos) — never silently drops.

## 3. Tab by tab

### 3.1 Performance (P1)

- `pairDefs: string[]` → `const pairSet = usePairSet("event-lab:perf")`; `pairDefs = pairSet.pairs`.
  Serialize `pairSet.serialize()` under the existing `pairDefs` key; `hydrate` accepts the old
  `string[]` (migrateLegacy) so saved workspaces restore.
- The `/perf-pair-rows` query uses `resolvePairSeries(pairDefs)` instead of the inline
  `legSeries`; row building keeps `basketPerfRow / basketMonthlyRow / basketSeasonalRow`
  unchanged, chunked with `yieldMain` every 25 pairs; `pairsComputing` spinner shows `k / M`.
- Pair rows get a **group** when `groupBy ≠ none`: "Pairs" (one group) so 200 rows don't
  interleave with tickers; a `Pairs only` quick filter chip in the toolbar (`perf-pairs-only`).
- **Events view** (optional in this phase, cheap): event returns for pair rows computed
  client-side from the ratio bars with the same trading-day windows `dataService.getEventReturns`
  uses, keyed on leg A's calendar — closes the only view that pairs are missing from.

### 3.2 Sigma (P1)

- `customPairs` → `usePairSet("event-lab:sigma")`; keep READING `sigma-custom-pairs-v1`
  once as the legacy seed, then write the new key. Workspace `customPairs` key keeps its name,
  new shape (migrateLegacy on restore).
- Pair leg fetch moves to `loadLegCloses` (same cache the other tabs use; the page's own
  `pairLegHistoryCache` goes away).
- **Sigma → Study hand-off for pair rows**: `StudyPreset` gains `tickerB?: string`; the Study
  preset effect sets `mode = "pairs"` when present. The `!row.ticker.includes("/")` guard on the
  study button becomes a `splitPairKey(row.ticker, legs)` (tickers like `BRK/A` stay safe
  because the split prefers the page's own legs — the wallPairs rule).

### 3.3 Event Study (P2) — "pairs" mode becomes a pair SET

- The pairs-mode toolbar keeps Ticker A / Ticker B (one pair = the existing single-pair result
  view, byte-identical) and gains the `PairSetControl` beside them. Rule: **A/B picked ⇒ one
  pair; set non-empty ⇒ run the set** (A/B, if filled, is added to the set as an explicit pair).
  Run button reads `Run pair study` / `Run on 45 pairs`.
- `runCrossStudy` is generalised to run over **subjects**: `{ key, name, load(): Promise<EventBundle> }`.
  Tickers map to today's loader; pairs map to `ratioBars` from `pairLegSeries` plus leg A's
  calendar / guidance prints (the existing pairs convention). Same 8-worker loop, same
  `CrossTickerResult` rows (`ticker` = `"A/B"`), same ranked table, column filters
  (`persistKey: "study-cross"` reused — add `"study-cross-pairs"` so filters don't bleed), same
  cross-sectional aggregate card ("average across pairs").
- Expanded pair row = the pair event log; its **Open on Charts** writes the
  `reit-viz:pair-to-charts` session key the single-pair view already writes (RELVAL pane), not
  leg A alone.
- Workspace: `pairSet` added to `serializeStudy`; run output still not captured (today's rule).
- Testids: keep `button-mode-pairs`, `study-picker-a/b`, `study-pairs-event-log`
  (verify-research-* / verify-sigma-analogs drive them); new `study-pairs-results`,
  `study-pair-row-<A-B>`.

### 3.4 Earnings (P3) — "how does A relative to B move after A's print?"

A relative reaction strips the sector / market move out of the print reaction, which is the
long/short question. Implementation stays inside `lib/earningsReaction`:

- `loadPrintEvents(ticker, opts)` gains `opts.relativeTo?: string`. Prints, timing, FMP
  surprise and the FY1 revision series still come from **leg A**; the price series becomes the
  A ÷ B ratio from `ratioBars` (adjusted closes for returns; raw closes + opens for the gap). The
  bar-index / horizon / baseline maths is untouched — only the `closes/opens` arrays change.
- **Playbook**: the Ticker picker row gains a small `vs ▾` leg-B picker (`earnings-vs`); the
  current-print card, matched prints and average path all read "WELL/VTR" and say
  `relative to VTR` in the source line. Peer pooling is disabled in relative mode (peers of a
  ratio are not defined) with the reason shown.
- **Screen**: the toolbar gains the `PairSetControl`; with a non-empty set the screen rows are
  pairs — "A/B reported (leg A) in the last N days" — same conditional-history columns and
  Follow / Fade / Noise verdict on the relative reaction. A `Prints: leg A | either leg` toggle
  (`earnings-pair-prints`) adds rows keyed on B's prints (ratio flipped to B/A for that row so
  the reporter is always the numerator). Nightly alert for the Earnings screen gains the same
  option (alert worker reads the pair set from the saved screen config; no `.tsx` in workers).

### 3.5 Explicitly out of scope (user confirmed 2026-11-05)

- **Guidance** — one company's guidance band vs the Street and actuals; there is no price
  series and "A/B guidance" has no meaning. A *side-by-side* of two walks is a different
  feature (Compare), noted here so it is not mistaken for a gap. No pair support wanted.
- **Drivers** — regresses one name's print reaction on its own KPIs. A relative-reaction
  variant (A ÷ B on A's print day) would be a half-day input swap in `lib/fundamentalDrivers`,
  but it is a different question and the user does not want pairs here. Not planned.
- **Earnings Calendar** — the upcoming-prints month grid mounted unchanged from
  `pages/EarningsCalendar`; a pair has no calendar beyond its legs' dates. User confirmed
  2026-11-05: no pair support wanted here.

## 4. Phases, sizes, verification

| Phase | Scope | Size | Verify |
|---|---|---|---|
| **P0** | `lib/pairSet.ts` + `usePairSet`; `PairLegSetEditor` extracted from `usePairComboPicker` (research-tab behaviour unchanged); `PairSetControl` (AddPairControl grown in place); `lib/pairLegSeries.ts`; hints `shared-pairset-*` | ~1 day | unit: `resolvePairs` dedupe / orientation / flip / cap / migrateLegacy; `verify-research-*` suites still green (picker extraction); `scripts/test-hints.ts` |
| **P1** | Performance + Sigma adopt the set; leg-level fetch; caps + `k / M` progress; Sigma→Study pair preset | ~1 day | headless on the 5210 verify server: leg set of 8 → 28 pair rows on every Perf view; Sigma 28 rows with σ + quotes; study button on a pair row lands in Study pairs mode with both legs |
| **P2** | Event Study pair-set run (subjects runner), results table, Charts hand-off, workspace | ~1 day | `verify-research-*` + a new `verify-eventlab-pairs.mjs`: 10-leg set → 45 results, aggregate card, expand row, open on Charts writes `pair-to-charts` |
| **P3** | Earnings relative mode (`relativeTo`), Playbook `vs`, Screen pair rows + either-leg toggle, alert config | ~1.5 days | Playbook WELL vs VTR: print count equals WELL's, reaction = ratio move; Screen with a 6-leg set lists pairs whose leg A reported; alert worker parity probe |

Every phase: `tsc` from `reit-viz/`, `test-hints`, the probe recipe from
`reit-viz-verify-workflow` (`?kiosk=1`, `Network.setBlockedURLs` on prefs / kv / workspaces /
custom-charts, snapshot stores before and after), then the post-deploy prod check on
`https://45.63.20.126`.

## 5. Gotchas carried in from the codebase

- **Slashed tickers** (`BRK/A`): never `split("/")` a pair key blindly — use
  `splitPairKey(key, legs)` from `wallPairs`, which prefers the page's own legs. Perf, Sigma and
  Study all `split("/")` today; P1/P2 replace them.
- **Workspace shape change**: `pairDefs` / `customPairs` go from `string[]` to
  `{legs, explicit, flipped}`. `hydrate` must accept both (saved workspaces, the
  `__autosave__` row on prod, the Sigma `localStorage` key).
- **Fetch fan-out**: the leg cache must de-duplicate *in-flight* requests — three tabs can
  mount the same leg set within a second when the family tab is switched.
- **Alert workers** can't import `.tsx`; `pairSet.ts` is the only module the Earnings alert
  needs and it must stay `.ts` and React-free apart from the hook (put the hook in
  `usePairSet.tsx`).
- **Study presets vs workspace restore**: the 2-second "preset just applied" guard in
  `restoreStudy` must also protect `tickerB` and the new pair set.
- **Research-tab parity**: `usePairComboPicker` keeps its public shape (`pairs`, `ui`,
  `serialize/hydrate`, `addPair`…) — 20 pages consume it; only its `ui` body moves into
  `PairLegSetEditor`.

## 6. Decisions taken (no answer given, so the defaults stand)

1. Combo orientation: first-added leg is the numerator.
2. Performance runs the first 200 pairs and the counter says so; Earnings runs the first 100.
3. The Earnings Screen keys on leg A's prints, with an "either leg" toggle.

## 7. As built — where the code differs from the sections above

- **Control name**: `AddPairControl` kept its name and now takes a required `set` prop; there is no
  separate `PairSetControl` and no legacy `onAdd/existing/onRemove` path, since all callers moved.
- **Hook file**: `lib/usePairSet.ts`, separate from the React-free `lib/pairSet.ts`.
- **`excluded` state**: added to the model so × on a combo chip works while its legs stay in the set.
- **Sigma legs stay on Yahoo** (`fetchYahooPrices`), not `lib/pairLegSeries`: every other Sigma row uses
  that source, and a workbook-first loader would change the numbers. Its leg cache now holds promises,
  which fixes concurrent pairs fetching the same leg twice.
- **Study legs use the page's `loadAnySeries`**, once per leg per run, so basket legs and the
  global-axis ratio path keep working. `lib/pairLegSeries` serves Performance only.
- **Study rule changed**: the A/B pickers auto-fill with defaults, so merging them into the set would add
  unwanted pairs. A non-empty set runs alone, the pickers are ignored and a note says so.
- **Study results** reuse the cross table, so `study-cross-table`, `row-ticker-*` and the `study-cross`
  filters are shared (no `study-pairs-results` or `study-cross-pairs`).
- **Performance events view** shipped: `getPairEventReturns` shares one extracted kernel
  (`fillEventStats`) with `getEventReturns`.
- **Hints**: Performance and Earnings have no hint catalog, so their new controls use `title`. The paste and
  quick boxes put their hint on the left, because a focus-opened hint below them covered the buttons.

## 8. Verification

`verify-eventlab-pairs.mjs` (all tabs), `scripts/test-pair-set.ts`, `scripts/test-hints.ts`. Measured at 32 legs:

| Tab | Pairs run | Time | Main-thread stalls over 300 ms |
|---|---|---|---|
| Performance | 200 | 3.6 s | 0 |
| Event Study | 496 | 6.0 s | 0 |
| Sigma | 496 | 2.8 s | 0 |

Spot checks: WELL/VTR in a set gives the same event count as that pair run alone (235), and the last four
relative print reactions equal (1+A)/(1+B)−1 from each leg's own closes to four decimals. Not exercised: the
nightly alert adapter's pair path, and Earnings at its full 100 pairs (28 tested).
