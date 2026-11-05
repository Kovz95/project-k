# Control hints plan — "what does this button do?" tooltips, Pair Rank first, then app-wide

Status: PLAN — nothing built yet (2026-11-05).

## 0. Why

The Pair Rank page grew a ladder mode, three combination rules, per-rung presets, an
Aligned column, a Pullbacks view, Validate, Fit and Logic Check in six weeks. Each
control makes sense to whoever shipped it and to nobody else a week later. The user's
own questions that prompted this ("what's the difference between ladder, confluence and
stack?" / "what does the Aligned column actually tell me?") were answerable only by
reading `lib/pairRank.ts` and the plan doc. Every such answer belongs on the control.

Audit (2026-11-05, static grep of `client/src/pages/PairRank.tsx`):

| | count |
|---|---|
| interactive controls (`<Button> <button> <select> <input> <SortHeader>`) | ~90 |
| `title=` attributes on the page | 85 |
| `<SortHeader>` columns with a `title` | 11 of 21 |
| key controls with **no** hint | preset, aggregation, pairing, Run, Validate, Fit, Export, Compare snapshot, Open wall, Add judge |

Coverage is numerically high but the uncovered ones are the top-level decisions.
The rest of the app is far worse (controls / titles): Correlation 106 / 43,
Oscillators 58 / 18, RSI Regime Optimizer 42 / 9, Pair Optimizer 28 / 3.

Existing pieces to build on, not replace:

- Native `title=` is the house convention; hints are plain strings.
- Hint catalogs already live in the kernel: `LADDER_RULES[].hint`, `COMBINE_RULES[].hint`,
  `ALIGN_BUCKETS[].hint`, `JudgeDef.describe`, `JUDGE_PRESETS[].label`. The page already
  renders `LADDER_RULES` hints as a joined `title` on the rule select (~line 1422).
- `components/ui/tooltip.tsx` (Radix) exists and is used on ~15 surfaces, each wrapping
  its own `<TooltipProvider>`. There is no app-root provider.
- `ShortcutsHelp.tsx` is the one "legend panel" precedent (the `?` key).

## 1. Design

### 1.1 Two tiers, one source

**Tier A — hover hint on every control.** One to three sentences, always present.
**Tier B — "?" explainer** beside the few controls whose options need a table to compare
(ladder rule, aggregation, combine rule, judge presets, Validate metrics). Opens a
popover with the comparison, a one-line "reads as", and the latest validation finding.

Both tiers read from **one catalog per page**: `client/src/lib/hints/pairRank.ts`
exporting `PRK_HINTS: Record<string, Hint>` keyed by the control's `data-testid`
(`prk-run`, `prk-tau`, …). Keying by testid means:

- the probe can assert "every `prk-*` interactive element has a catalog entry";
- hints are greppable and reviewable in one file rather than scattered through JSX;
- the explainer popovers and the hover hints never drift apart.

```ts
export interface Hint {
  /** One line: what the control does. Mandatory. */
  does: string;
  /** How to read the result / what changes when you move it. Optional. */
  read?: string;
  /** Caveat, gotcha, or the validation verdict. Optional. */
  note?: string;
}
```

Rendering joins them as `does`, blank line, `read`, blank line, `note`. Writing rule:
`does` must name the *effect*, not restate the label ("Re-scores every pair and rebuilds
the ranking with the current judges, τ and ladder", not "Runs the ranking").

### 1.2 One component, native `title` underneath

`components/HintTip.tsx`:

```tsx
<Hinted id="prk-run"><Button …/></Hinted>
```

- Looks up the catalog by `id`; wraps the child in the Radix `Tooltip` with
  `delayDuration={300}`, `side="bottom"`, max-width 28rem, `whitespace-pre-line` so the
  three parts stack. Content is text only: no markdown, no links.
- ALSO sets `title` on the child when it is a native element, so (a) kiosk / wall /
  screenshot probes that read `title` keep working and (b) nothing regresses if the Radix
  layer fails to mount. Radix suppresses the native title while its own content is open,
  so there should be no double tooltip. Verify in T0; if the browser still shows the
  native one, switch to `data-hint` and update the probes.
- Emits `data-hint-id` on the trigger so the probe can map DOM to catalog.
- `<select>`: hint goes on the select; `<option title>` keeps the per-option hint
  (native only, Radix cannot attach to options).
- `<SortHeader>`: pass the hint through its existing `title` prop, no Radix wrapper
  (header cells are dense and the native one is fine there).
- Root `<TooltipProvider delayDuration={300} skipDelayDuration={500}>` added once in
  `App.tsx`; the per-page providers stay (nesting is allowed) and get removed
  opportunistically.

### 1.3 "?" explainer (`components/HintExplainer.tsx`)

A 16px `HelpCircle` button, `data-testid="<control>-help"`, opening a Radix Popover
(click, not hover: these are read, not glanced). Body is a small table from a catalog
entry:

```ts
export interface Explainer {
  title: string;
  intro?: string;
  rows: Array<{ label: string; does: string; reads: string }>;
  finding?: string;   // "Validated 2026-11-04 on 73 REITs / 2y: …"
  more?: string;      // docs path, shown as plain text
}
```

Pair Rank explainers (content drafted in §3):

1. **Mode & rule** (beside `prk-ladder-rule`): single vs ladder; ladder / confluence /
   stack with the formula in words, "reads as", and the §8/§9 finding from
   `docs/pair-rank-mtf-plan.md` (no rule beats the best single rung on REITs).
2. **Aligned** (beside the Ranking column header and the Calls min-aligned filter):
   per-pair integer vs per-name mean, the four bucket meanings, "describes state, not
   expected return".
3. **trend ▸ pullback** (beside `prk-ladder-classic`): the three things the button sets
   and the −0.18 IC finding.
4. **Aggregation** (`prk-aggregation`): each option in one row.
5. **Combine rule** (`prk-combine`): mean / vote / geo / rankMean, from `COMBINE_RULES`.
6. **Judge presets** (`prk-preset`): each preset's voters and weights, generated from
   `JUDGE_PRESETS`, not hand-written.
7. **Validate metrics** (Validate tab header): IC, Excess IC, Q1−Q5, hit, t, rebalance.

### 1.4 Coverage test (the part that keeps it true)

- **Static:** `scripts/test-hints.ts` loads each page catalog and greps the page source
  for `data-testid="<prefix>-…"` on interactive tags; fails listing any testid without a
  catalog entry, and any catalog entry whose testid no longer exists (dead hint).
  Runs alongside `test-pair-rank.ts`.
- **Browser probe:** `verify-hints.mjs` (same scaffold as the pair-rank probes, prefs /
  workspaces blocked): walks every `button, select, input, [role=tab], th` under the page
  root; a control passes if it has `title`, `data-hint-id`, or `aria-describedby`.
  Reports misses per page. Hovers a sample of five and asserts the Radix content mounts
  with the catalog text. Later phases run it over the full-crawl route list.

## 2. Phases

| Phase | Scope | Size |
|---|---|---|
| **T0** | `Hint` / `Explainer` types, `Hinted`, `HintExplainer`, root `TooltipProvider`, native-title suppression check, `test-hints.ts` skeleton | S |
| **T1** | `lib/hints/pairRank.ts`: every `prk-*` control (~100 entries), migrating the 85 existing `title` strings into the catalog and rewriting the vague ones; wire `Hinted` onto every control; SortHeader titles for the 10 uncovered columns | M |
| **T2** | Seven Pair Rank explainers (§1.3); Calls-tab badge hints (Aligned badge, "pullback", rung reading chips); pair-detail overlay hints | M |
| **T3** | `verify-hints.mjs` probe, run on Pair Rank against prod; fix misses; memory note | S |
| **T4** | App-wide rollout in gap order (§0): Correlation, Oscillators, the optimizer family (one shared catalog `lib/hints/optimizer.ts`, since the 11 optimizer pages share `OptimizerPresetsProvider` and most controls), Universal Screener, Levels & Trendlines, Ranking, MTF Setups, Weekly Ranks; then everything the probe still flags | L, several PRs |
| **T5** | Shared-component catalogs: `MetricPicker`, `BasketScopeSelect`, `IndicatorsPanel`, `PresetBar`, `ColumnFilterButton`, ticker picker chips. One hint set each, so every page that mounts them inherits it | M |

T0–T3 is one branch, `feat/control-hints-pair-rank`. T4 goes page family by page family
so each PR is reviewable and prod-verifiable on its own.

## 3. Pair Rank catalog — draft content for the controls with no hint today

Written to the `does / read / note` rule; the remaining ~100 entries migrate from existing
titles during T1.

- **prk-run** — does: "Re-score every pair in scope with the current judges, basis, τ and
  mode, then rebuild the ranking, Calls and Logic Check." read: "In ladder mode this is one
  run per rung (W, D, H) plus the combine step; expect ~30 s cold on 73 names." note:
  "Results are cached under a hash of the config; an unchanged config returns instantly."
- **prk-preset** — does: "Swap the judge set for a named composite." read: "Ride relative
  strength = momentum + MA trend + higher highs + Donchian. Fade the extreme = z-score and
  percentile reversion + inverted RSI. Catch the break = Donchian breakout + short momentum
  + MACD histogram. Relative value = multiple-basis judges." note: "Picking a preset
  replaces the custom judge list; tweak in the judge editor afterwards."
- **prk-aggregation** — does: "How a name's N−1 pair verdicts fold into one rank." read:
  one line per option, from the aggregation enum.
- **prk-pairing** — does: "Which pairs are formed: every pair in scope, or only within a
  classification level." read: "Within-level compares a REIT to its peers only; Validate
  then runs one tournament per group."
- **prk-ladder-rule** — from `LADDER_RULES`, plus note: "Ladder leaves the score equal to
  the top rung's; Confluence and Stack scale it by lower-rung agreement. Validated
  2026-11-04: no rule beat a single rung on 73 REITs / 2 y."
- **prk-ladder-classic** — does: "Set the top rung to Ride relative strength, the lowest
  rung to Fade the extreme, and the rule to Confluence." read: "The lowest rung's fade vote
  counts only when it points with the top rung's trend." note: "1M IC t ≈ −0.18 on this
  universe (2026-11-04); a thesis to keep testing, not an edge."
- **prk-align-head / Aligned column** — does: "Mean count of rungs (of R) agreeing with the
  top rung, over this name's top-decided pairs." read: "R/R = every timeframe already
  moving the trade's way; R−1 with the lowest rung opposed = pullback; ≤ R−2 = counter-trend
  below the weekly." note: "Describes state, not expected return: aligned pairs made
  ≈ +0.6 %/month, pullbacks ≈ −0.6 %, neither significant."
- **prk-calls-min-align** — does: "Hide calls with fewer agreeing rungs than this."
- **prk-validate** — does: "Walk-forward: re-score at each month-end with data up to that
  date only, then measure the verdicts against forward ratio moves." read: "IC = rank
  correlation of verdict vs forward move; Q1−Q5 = top minus bottom quintile forward
  return; t across rebalance dates." note: "Ladder mode validates each rule and each rung
  alone side by side."
- **prk-fit** — does: "Fit judge weights to the walk-forward sample and offer them as the
  new weights." read: "Green when the out-of-sample half confirms the in-sample fit."
  note: "Fitting on ~24 monthly rebalances overfits easily; prefer presets unless OOS agrees."
- **prk-export** — does: "Download the current ranking, rung ranks and Aligned as CSV."
- **prk-compare-snap** — does: "Pin this ranking as a snapshot to diff against a later run
  (rank deltas, new / dropped names)."
- **prk-open-wall** — does: "Open the top calls as a chart wall of A/B ratio tiles (pairs
  source) so each pair's ratio can be eyeballed."
- **prk-send-wr** — does: "Send the current ranking to Weekly Ranks as a conviction
  starting point." note: "Weekly Ranks is manual; this only pre-fills."
- **prk-judge-add** — does: "Add a voter to the composite; pick its series, sign and
  weight below." note: "Gates (stat / trend / vol) scale other voters' confidence and never
  vote themselves."
- **prk-tau** — does: "Neutral band: a pair with |score| below τ casts no vote." read:
  "Raise it for fewer, stronger calls. In ladder mode a rung below τ is 'undecided' and
  (Ladder rule only) hands the decision down."
- **prk-confmin** — does: "Confidence floor: votes with conf below this are dropped before
  aggregation."
- **prk-partial** — does: "Completed bars only: ignore the current, unfinished week / day /
  hour on every rung." note: "Off = the latest partial bar counts, so the ranking can change
  intraday."

## 4. Decisions

1. **Catalog keyed by `data-testid`.** Testids already exist on nearly every control and
   are stable (probes depend on them), so no new ID scheme.
2. **Radix on top of native `title`, not instead.** Probes and kiosk screenshots keep
   working; native remains the fallback. Settle the double-tooltip question in T0.
3. **Text only.** No markdown in hints; comparisons go in the explainer table.
4. **Validation findings live in hints.** Where a control encodes a thesis the Validate
   tab has already tested (ladder rules, classic button, Aligned), the hint says what was
   found and when. Refresh when the finding changes; grep the catalog for `Validated 20`.
5. **Shared-component catalogs are separate files** so a page catalog never duplicates a
   `MetricPicker` hint.

## 5. Open questions (decide at T0)

- Touch: Radix tooltips don't open on tap. Acceptable for a desktop app, or add
  long-press to open the explainers only?
- Should the `?` explainers also be reachable from `ShortcutsHelp` (`?` key) as a page
  legend listing every explainer for the current route? Cheap once the catalog exists.
- Density: ~100 Radix wrappers on one page is fine for render cost (content mounts
  lazily), but confirm no interaction with the hover-flicker rule
  (`reit-viz-charts-hover-flicker`); hints never wrap ChartPane internals.

## 6. Verification

- `npm run test:pair-rank` (now including the hints coverage test) green.
- `verify-hints.mjs` on local 5001 and prod: zero misses on Pair Rank; the hover sample
  shows catalog text; `prk-ladder-rule-help` opens, shows three rows plus the finding,
  Esc closes.
- `tsc` from `reit-viz/` clean (not the repo root, see `reit-viz-typecheck-gotcha`).
- Prod functional check after each deploy (`verify-prod-after-every-deploy`).

## 7. Build notes — T0–T3 Pair Rank (2026-11-05)

- **Kernel:** `client/src/lib/hints/types.ts` (`Hint { does, read?, note? }`, `Explainer`,
  `hintText`, registry `registerHints / getHint / getExplainer`).
  `client/src/lib/hints/pairRank.ts`: 113 keys + 7 explainers (`prk-mode`,
  `prk-align-head`, `prk-ladder-classic`, `prk-aggregation`, `prk-combine`, `prk-preset`,
  `prk-val-run`); importing the module registers it. Preset and combine explainers are
  generated from `JUDGE_PRESETS` / `COMBINE_RULES`, never hand-copied.
- **Components:** `components/Hinted.tsx` — `Hinted` (Radix tooltip, text from the catalog
  or an inline `hint`, auto-wraps a disabled child in a span so hover still works, emits
  `data-hint-id` + `data-hint`), `HintExplainer` ("?" → Popover table + finding),
  `hintTitle(id)` for `SortHeader`. Root `TooltipProvider` in `App.tsx` with
  `disableHoverableContent` (text-only tooltips; also what makes a single-jump pointer in
  headless Chrome open every tooltip — see gotcha).
- **Decision changed from §1.2:** the child does NOT also get a native `title` (Radix
  does not suppress it → double tooltip). Probes read `data-hint` instead; native
  `title` stays only on `<option>`s, `SortHeader` cells and a few dynamic spans.
- **Page:** every `prk-*` button / select / input / tab / checkbox wrapped; the old
  `title` strings migrated into the catalog and rewritten to the `does / read / note`
  rule. Group-header and override-row buttons got testids (`prk-send-wr-group-<i>`,
  `prk-wall-group-<i>`, `prk-override-remove-<i>`). The "run judges" option now has a
  title (the run's own composite).
- **Tests:** `scripts/test-hints.ts` (`npx tsx scripts/test-hints.ts`): interactive
  testids ↔ catalog keys both ways, Hinted ids resolve, explainers mounted, text rules.
  Static exempt: `prk-row`, `prk-cycle`, `prk-card` (self-describing).
- **Probe:** `reit-viz/verify-hints.mjs` (`BASE=… ROUTES=pair-rank`; prefs / workspaces
  blocked): coverage walk of visible controls, hover sample ×7 asserting the Radix content
  text, mode + classic explainers open / Esc-close. Local run against prod's API
  (`VERIFY_API=https://45.63.20.126 npx vite --config vite.verify.config.mts`):
  69 visible controls, 42 hinted, 27 deferred (app shell + shared components:
  `basket-scope-select`, `prk-presets`, `prk-filter-*` → T5; `prk-card-*` by design),
  0 misses.
- **Gotcha:** with hoverable content on, Radix sets `isPointerInTransit` on trigger
  pointer-leave and only clears it on the NEXT document pointermove, so a probe that
  jumps the pointer straight to the next trigger loses every other hover. Real mice
  never hit it; `disableHoverableContent` removes the grace logic entirely.
- **Open from §5:** touch and the `?`-key legend untouched. Docker 5001 was down during
  this build; verified against prod's API instead.

## 8. Build notes — T4 app-wide rollout (2026-11-05, branch `feat/control-hints-t4`)

- **Pages (19):** Correlation, Oscillators, Universal Screener, the 12 optimizers
  (MA Crossover, ROC, Combo, Momentum, Dual MA, Z-Score, RSI Regime, HARSI, Range, TVA,
  Pair, Slow Stoch), Levels & Trendlines, Ranking (+ `components/ranking/RankingValidate`),
  MTF Setups, Weekly Ranks. One catalog each under `lib/hints/` (+ `optimizerCommon.ts`
  shared text constants, empty `HINT_PAGE`). ~1,400 catalog entries, 45 explainers.
  Written by five parallel agents from the same brief (§1 mechanics + §3 writing rule);
  each read the page's engine so units / defaults / look-ahead rules are stated from code.
- **Catalog discovery:** `test-hints.ts` now globs `lib/hints/*.ts`; every module exports
  `HINT_PAGE` (`HintPageSpec { name, prefix | prefix[], files, exempt?, routes }`) plus
  any `*_HINTS` / `*_EXPLAINERS`. `npx tsx scripts/test-hints.ts <fragment>` runs one page.
  The testid regex accepts camelCase (`[A-Za-z0-9_-]`); a template base may equal the
  prefix (`sigma-study-${t}`).
- **Shared testids across pages** (`export-csv`, `optimizer-mode-*`, `eval-firing-*`,
  `plot-on-charts-*`, `screen-config-*`, `min-hold`, …): the registry keeps every
  registration with its page's `routes` and `getHint` prefers the entry whose routes
  include the current hash route (`currentHintRoute()`), else the last one. The test's
  collision check fails only when two catalogs disagree AND share a route (or one has no
  routes). Page-specific wording for a shared control otherwise goes through an inline
  `hint=` on the `Hinted`.
- **Templated ids resolve at runtime:** `getHint("combo-horizon-1M")` falls back to the
  longest dash-prefix key (`combo-horizon`), matching the static test's convention —
  before this, base-keyed `<Hinted id={`x-${v}`}>` rendered silently without a tooltip.
- **Probe** `verify-hints.mjs` walks all 21 routes (`ROUTES=` to narrow; `SHOTS=1` for
  screenshots): coverage audit (shell + shared components reported as "deferred", not
  failed — `DEFERRED` / `DEFERRED_TEXT` patterns), hover sample ×4 per route skipping
  `-help` buttons (they open Popovers, not tooltips), first explainer opened with one
  retry, Pair Rank's two checked in depth. Local run on prod's API: 0 misses on every
  T4 route; remaining unhinted controls are PresetBar / UnifiedTickerPicker /
  InputSeriesPicker / DateInput / ClassificationFilters / family tabs (→ T5) and the
  Sigma tab's own controls outside Past-moves.
- **Honest findings the agents surfaced while reading the engines** (hints state the
  behaviour as coded; each deserves its own ticket): RANK BY is a no-op on MA Cross,
  ROC, Combo, Momentum, SlowStoch, HARSI, RSI, TVA (`getScoreWeights` ignores its
  argument); Min Hold never delays hit detection (`computeForwardProfile` ignores
  `minHold`); optimizer date presets count calendar days (`end − 252×years` → "1Y" ≈
  8 months); TVA Divergence can essentially never fire and TVA threshold shorts fire
  only in bullish stretches; HARSI "Stoch fit" is a scaling percentage, not a length;
  Pair Optimizer "Both" never displays reversion summaries; Correlation HRP gives macro
  rows the default 2 % vol (ticker parsed as "MACRO"); Oscillators Score mixes scales
  so its colour thresholds are always green.
- **Gotchas:** an agent's page import of `hintTitle` was missing on Ranking → runtime
  `ReferenceError` that also blanked the next two routes in the probe ("Try again"
  error boundary) — tsc catches it, run tsc before the probe. `TaskStop` does not kill
  the background Vite server (kill by PID).

## 9. Build notes — T5 shared components + Sigma tab (2026-11-05, branch `feat/control-hints-t5`)

- **Shared components** get hints keyed by CONSTANT ids (their testids come from props):
  `lib/hints/sharedWidgets.ts` (`shared-preset-*`, `shared-pagepresets-*`, `shared-alert-*`,
  `shared-datepicker-*`, `shared-colfilter-*` + grammar explainer, `shared-basketscope-*`,
  `shared-basketpicker-*`, `shared-basketpill-*`, `shared-grid-*`, `shared-export-*`,
  `shared-addpair-*`; 69 keys), `lib/hints/sharedPickers.ts` (`shared-ticker-*`,
  `shared-metric-*` + families explainer, `shared-input-series`, `shared-clf-*`,
  `shared-source-*` + explainer, `shared-freq-*` + explainer, `shared-geo-*`,
  `shared-paircombo-*`, `shared-family-{eventlab,setups,sens}-*`; 42 keys),
  `lib/hints/evaluatorPanel.ts` (`shared-eval-*`; 40 keys, 3 explainers),
  `lib/hints/indicatorsPanel.ts` (`shared-ind-*`; 83 keys, 3 explainers; ONE generic
  `shared-ind-param` with the registry's param description as inline `read`). No
  `routes` on shared catalogs (global). Each component imports its catalog for the side
  effect. `test-hints.ts` counts a key live when `<Hinted id>`, `createElement(Hinted,
  { id })` or `hintId="…"` names it.
- **Sigma tab** (`lib/hints/sigma.ts` `SIGMA_TAB_HINTS`, 96 keys + 3 explainers; prefix
  list widened to 28; routes `sigma-move` / `event-lab` scope `export-csv` /
  `refresh-quotes` against the optimizers). σ-move, RV/EWMA, percentile, earnings
  reaction-day and W/M forming-bar rules stated from the code.
- **Nesting rule:** a page may wrap a shared widget's mount in its own `<Hinted span>`
  (page semantics win); `DateInput` checks for an ancestor `[data-hint-id]` on mount and
  suppresses its own widget hints to avoid two stacked tooltips. `MetricPicker`'s default
  trigger turns the host's `title` prop into the tooltip's `read` line; hosts with a
  custom `renderTrigger` keep their own title (wrapping would double).
- **Probe:** `DEFERRED` is now only the app shell (`nav-*`, `stale-data-upload`,
  `status-cmdk`, …); `DEFERRED_TEXT` empty. Full local run: 0 misses on every route
  except Pair Rank's five self-describing preset cards (static-exempt). The Charts tab is
  the ROOT route (`#/`); `ROUTES=charts` maps to it. Panels that only mount after a run
  (Evaluator, Hit Conditions, the Indicators panel) are vacuous for the stock probe; the
  agents' scratch probes (`probe-eval-panel.mjs`, `probe-ind-panel.cjs`) opened them and
  hovered 10/10 — fold an Evaluate step into `verify-hints.mjs` when touching it next.
- **Left unhinted (small, separate owners):** `FindBestMAPanel` (`find-best-ma-toggle`),
  `PatternsPanel` (`patterns-master-switch`), `MetricFamilyTabs` buttons (keep native
  titles), cmdk / dropdown option rows (self-describing; thousands in the global
  universe), `ModeTag` chips.
- **Latent findings (hints state the code as-is):** alerts cannot have settings edited
  after creation; `PagePresets` blank name → `Preset N` and silently overwrites; column
  filter "None" clears the whole filter; EvaluatorPanel equity caption hardcodes "1M"
  (ROC passes 3M), relative-return basis adjusts endpoints but not Hit / Max DD,
  HitConditions sandbox memo omits `allFeatures`, |d| uses means not medians; Sigma
  benchmark rows ignore FREQ (always daily), no quote auto-refresh timer exists, stat
  chips ignore page filters in Live/Earnings; Indicator Sets "apply" fans out to all
  panes while the live switch is on. Each deserves its own ticket.
- **Gotchas:** a network outage killed four agents mid-edit; `SendMessage` to the agent
  id resumed each from its transcript. The Vite verify server served a STALE transform
  of `MetricPicker.tsx` after a rapid edit burst until the file was touched — curl
  `/src/<file>` for a marker before trusting a probe run. While any file has a syntax
  error, tsc reports nothing semantic for the whole project.
