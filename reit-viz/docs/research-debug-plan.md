# Debug plan — every change of the 2026-09-28 session

Scope: the four code commits of this session (the two docs-only commits carry no code):

| Commit | Change |
|---|---|
| `4f95989` | Cup & handle (+inverse), bull/bear flags + pennants in `lib/detectChartPatterns.ts`; adapter keys; Charts panel + Pattern Screener lists; screener hand-off segments polylines |
| `d017e03` | `/research` hub (`pages/Research.tsx`, `lib/researchRegistry.ts`), nav + alias routes, `lib/researchReturn.ts` + Charts "Back to Research" chip; result persistence on Scanner / P/D / Setups / Universal / MA Slope / Oscillators / Pattern |
| `cb6bb50` | `lib/chartIndicatorHandoff.ts` + ChartArea drain; Plot on Charts + Screen this config + firing filter on 13 optimizers + MA Slope; return-route marker |

The screeners-audit commits pushed alongside (`bfdfe2e`, `18765f0`, `dc9801b`, `012adcb`) came from the parallel session and were verified there; here they only enter the regression matrix (D-4).

## D-1 · Static review (every hunk)

Read every diff hunk of the four commits with a bug-hunting brief: wrong conditions, off-by-one bar indices, NaN/undefined through JSON round-trips, stale closures in run handlers, state updates after unmount, duplicate keys, testid collisions, dead branches, behaviour changes to pre-existing paths. Tooling: `/code-review high` over the range, plus a manual pass over the agent-written page code (the largest and least-reviewed surface: 14 optimizer pages, ~3,000 added lines).

Exit: a numbered findings list, each CONFIRMED (repro or reasoning) or dismissed, fixed in D-5.

## D-2 · Engine edge cases (node, `verify-detect-engines.mts` extensions)

- E-1 series shorter than 40 bars, constant series, series with NaN highs/lows → no throw, no pattern.
- E-2 cup: rims exactly equal; rim gap = span 20 and 300 (bounds inclusive); handle deeper than half the cup rejected; interior bar above the rim rejected; handle window truncated by series end (in-progress cup) still emits with `endIdx = n-1`.
- E-3 flags: pole at the very start of the series (`ps` clamp); flag reaching series end (in progress); pole with `poleAbs = 0` guard; a flag followed by a breakout close → `endIdx` before the breakout bar; family dedupe keeps only one of bull_flag/bull_pennant on the same pole.
- E-4 adapter: `detectPatterns` with `enabled: {}` and with dash keys `"bull-flag": false`; `minBars/maxBars` applied to the new kinds; `lookbackBars` boundary (`startBound`) respected by cups and flags.
- E-5 weekly/monthly resampled bars (the Charts panel runs detection on resampled bars) — cups/flags with ~60 bars only.

## D-3 · Behavioural probes the existing suites do not cover (`verify-research-debug.mjs`)

Hub
- H-1 alias switch inside one instance: `/screeners` → `/optimizers` via hash change (no reload) flips the verb filter (prop-sync block).
- H-2 migration runs ONCE: after a `research` slot exists, old hub slots are ignored.
- H-3 "Run selected" from the hub fans out to a mounted optimizer (results appear) and does not touch a mounted screener.
- H-4 collapsing a section mid-run keeps the run going (row count grows while collapsed).
- H-5 scroll position restored after Charts round trip.
- H-6 `/pd-screener` with an existing `research` selection ADDS pd (no clobber).

Persistence
- P-1 Pattern Screener: Run after restore replaces the restored rows (no accumulation); Stop mid-run persists the partial rows.
- P-2 Scanner: switching Singles/Pairs tab after restore shows the right table; NaN ratios render "—" not "null".
- P-3 Universal: change scope after restore → mismatch banner still shows; Run replaces rows.
- P-4 MA Slope: restored deep dive selects row 0 with detail; Send-to-charts still works on restored rows.
- P-5 Oscillators: restored rows expand (profiles slimmed → expand disabled, no crash).
- P-6 Setups / P/D: restored rows sort and filter identically (verdict sort, consensus columns).

Bridge
- B-7 Plot twice for the same config → no duplicate MA line / instance.
- B-8 Plot on a pair row and a basket row → button disabled with a title; nothing written.
- B-9 expired hand-off slot (createdAt − 2h) is dropped, no toast.
- B-10 hand-off for a ticker whose pane is not ready yet: slot is written back and applied on the next render (no infinite loop: slot cleared after apply).
- B-11 Plot from a page mounted INSIDE the hub (section collapsed = hidden) → still lands and returns to `#/research`.
- B-12 Screen this config on MA Cross / Slow Stoch / RSI / DualMA / Z: results table rows have firing chips, the filter "fires today" narrows, "all" restores; a second Screen with another row replaces the panel.
- B-13 Back chip after a Plot from `/screeners` alias returns to `#/screeners` and the hub is intact.

## D-4 · Regression matrix (dev, then prod after fixes)

engines (82) · research-registry (31) · research-hub (35) · research-persistence (17) · research-bridge (33) · detect-newpatterns (25) · detect-charts C (52) · detect-pages L/P/M (84/86, M-6 dev-only) · detect-handoffs (54) · screeners-pages full (87) · screeners-handoffs (28) · op-pages (53) · op-charts · pairs-* (untouched code, smoke only).

## D-5 · Fix + re-verify

Every CONFIRMED finding fixed with a probe that would have caught it; matrix re-run; commit; push; prod: hub + persistence + bridge + newpatterns + charts C, prefs/baskets diffed.

## D-6 · Findings ledger

All CONFIRMED by reading + a probe (D-2 engines / D-3 `verify-research-debug.mjs`) unless marked.

| # | Area | Defect | Fix |
|---|---|---|---|
| F-1 | Hub / App.tsx | `/pd-screener` passed an inline `["pd"]` — new identity every render, so Research's prop-sync re-applied `initialKeys` on every render (H-6 clobber) | module-level `PD_SCREENER_KEYS` |
| F-2 | Hub scroll | unmount-save read `bodyRef.scrollTop` after React detached the ref → always saved 0 (H-5); restore effect re-fired on every later add/remove and yanked the scroll | live `scrollTopRef` mirror via `onScroll`; restore is one-shot |
| F-3 | Back-to-Research | marker always named `#/research` (alias entrance lost, B-13) and was armed when leaving the hub for ANY page | capture the entrance hash; arm only when the new hash is Charts |
| F-4 | ChartArea drain | hand-off fell back to the first pane with a close — another ticker's — when the target pane was not ready (B-10) | target only this ticker's close pane; bounded re-queue (40 renders) then warn |
| F-5 | chartIndicatorHandoff | empty-string signal dates passed the `typeof` filter → chartBridge route with no valid dates | require non-empty date |
| F-6 | Cup detector | in-progress cup (handle younger than pivot strength) had no confirmed right-rim pivot → never emitted (E-2) | admit "late rims" in the last `strength` bars |
| F-7 | Stoch hand-offs | Oscillators / SlowStoch / Range plotted the close-only, unsmoothed built-in `stochastic`; `smoothK` param silently ignored | registry `slowstoch` gains `slowing`; all three map to it (Range: slowing 1 = fast H/L stoch) |
| F-8 | MA-type hand-offs | `maslope` / `madist` ignored the configured MA type (registry default EMA vs sweep SMA) on Range + Combo | `registryMaTypeParam()` |
| F-9 | Range freq | `weekly_on_daily` / `monthly_on_daily` handed off as chart freq | prefix match |
| F-10 | Screen vs persistence | a Screen (grid-of-one) run overwrote the persisted full sweep on Oscillators / TVA / HARSI / ROC grid / RSI / SlowStoch | `if (!screen) persist…` |
| F-11 | Oscillators restore | workspace `applyInputs` with a stale empty `results` erased rows restored from localStorage; serialize identity didn't change on run completion | guard empty arrays; `results` in serialize deps |
| F-12 | Evaluate → Plot | Plot after changing Evaluate inputs (or after a persisted restore) plotted the NEW config with the OLD signals — all 12 `plot-on-charts-eval` pages (Momentum, Z, Combo, HARSI, ROC, RSI, SlowStoch, TVA, Oscillators, MA Cross, DualMA, MA Slope) | plot-freshness key captured at Evaluate start; Plot disabled + stale title when inputs differ |
| F-13 | Momentum Screen | percentile Screen used one threshold/direction for all categories (reversal / deep-bottom categories screened the wrong tail) | per-category quantile + explicit `cross` |
| F-14 | ROC firing | "bars ago" lost after reload (priceContext slimmed away) | persist `axisTail` (last 300 axis dates) |
| F-15 | MA Slope | opening a shootout combo didn't persist its deep-dive rows | `persistDdResults` |
| F-16 | MA Slope Send | `dd-send-to-charts` paired the live ticker input with the previous run's events (same defect as F-12) | gated on the freshness key; run keys persisted (`maslope:ddRanKey` / `shootoutRanKey`) so a reload keeps restored rows sendable (P-4) |
| F-17 | MA Cross pairs (pre-existing, found by B-8) | Pair / Pair Combo Optimize + Evaluate passed a bare `string[]` to `sliceDateRange` and read `.start/.end` (it returns parallel arrays) → `present.slice(undefined, NaN)` = [] → every pair run silently produced nothing | local `dateRangeBounds()` at all 3 sites |

Dev matrix after fixes (5199): engines 101/101 · research-debug 52/52 (+P-4 stale-guard check) · hub 36 · persistence 18 · bridge 34 · newpatterns 26 · detect-charts 53 · detect-handoffs 54 · screeners-handoffs 29 · op-pages 54 · screeners-pages 87 · detect-pages L/P/M 87/89 (M-6 dev-only, as before; M-5 probe updated for the Plot/Screen action column added in cb6bb50).

Dismissed: B-8's "Screen disabled on a pair row" — MA Cross Screen filters the current result rows by firing (no universe run / hand-off), so it is valid on a pair; the probe now asserts it stays local.
