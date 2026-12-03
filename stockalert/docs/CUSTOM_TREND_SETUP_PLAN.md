# Plan: user-defined trend (and trigger) for the "Pullback in trend" preset

_Drafted 2026-11-30 on `main` (03436c2). Builds on `docs/MTF_PULLBACK_PLAN.md` (P1–P6, all
deployed). Branch `feat/custom-trend-setup`. Status: **decisions D1–D6 locked 2026-11-30 (user
accepted the recommendations). P1 done 2026-11-30 (1bb1782). P2 done 2026-11-30 (6033204). P3 done 2026-11-30 (a81b552). P4 done 2026-12-01 (cc2f161). Merged to main as 5b27938 and deployed 2026-12-01 (run 46543431937 green; live JS checked for the new builder). Starter templates changed to pullbacks 2026-12-01 at the user's request (branch `fix/pullback-templates`, see §6).**_

## 0. Ask (user's words)

> "build a plan to create a new feature that allows the user to create what that weekly trend is
> so it's not just the three options but it can be whatever the user defines? one i want is where
> the weekly rsi is under 50 but the daily is oversold … when the daily is oversold and the weekly
> is still under 50, it's probably going to stay under and trend lower."
>
> "maybe you could add in that price needs to be below the 50-day moving average … where it can be
> customized to what the user wants the trend to be defined as: either a long direction or short
> direction."

The target example, Weekly→Daily, short, on a daily alert:

```
rsi(14)_weekly[-1] < 50     # weekly trend: momentum still weak
Close[-1] < sma(50)[-1]     # daily trend filter: below the 50-day SMA
rsi(14)[-1] < 30            # daily trigger: oversold
```

The trigger here goes **with** the trend: oversold in a downtrend, expecting more downside. The
current short preset only has counter-trend triggers (RSI above 60, high touches the 20 EMA, and so
on). So the lower-timeframe leg has to be customisable as well as the trend.

---

## 1. What exists today (checked 2026-11-30)

| Piece | Where | What it means for this plan |
|---|---|---|
| Preset rules | `apps/ui/web/app/alerts/add/_components/pullbackPreset.ts`: 3 trend rules (`ema`, `ema_stack`, `supertrend`) and 4 pullback rules, each mirrored by direction, strings hard-coded in `mtfPullbackExpression` | These are the "three options" to go beyond |
| Preset UI | `PullbackPresetBuilder.tsx`, used by Add Alert (`AddAlertForm.tsx` `applyPullback`) and the Scanner (`ScannerConditionSection.tsx`) | One component change covers both tabs |
| Engine | A `_weekly` / `_daily` suffix works on any indicator operand (`expr/parser.go` `timeframeSuffix`). The right side can be a number or another operand, and `[-2]` works on suffixed operands | The expressions need no backend change. The example above should already evaluate if typed by hand (P1's test confirms it) |
| Alert storage | Alerts store expression strings only (`conditions.condition_1.conditions`). Edit shows them read-only | Custom rules need no new stored format |
| Saved presets | `scanner_presets` table + PriceService `List/Save/DeleteScannerPreset`. Scanner templates already share it with a `tmpl::` name prefix and a `kind` field (`actions/scanner-template-actions.ts`) | Saved setups can reuse it with no proto change and no migration |
| Discord headers | `discord/conditions.go` groups conditions by timeframe. The role headers "Trend (Weekly)" / "Pullback (Daily)" appear only for names matching `pullback in uptrend\|bounce in downtrend` | Custom setup names won't match, so they get plain "Weekly" / "Daily" headers (D6) |
| Alert-once, live values, `multi_timeframe` channel | MTF plan P1, P6, P4 | Work unchanged for any expression strings |

## 2. Proposal

The preset becomes **trend rules + trigger rules**. Each list is either a built-in (today's
options, unchanged) or custom rows the user edits.

### Rule row

`[Timeframe] [Indicator (params)] [operator] [compare to]`

- **Timeframe:** Weekly / Daily on Weekly→Daily, Daily / Hourly on Daily→Hourly (stored as
  `higher` / `lower`, see D4).
- **Indicator** (curated list, D1): Close / High / Low; SMA / EMA / WMA / HMA (n); RSI (n);
  Stochastic %K (14, 3, 3); Williams %R (n); CCI (n); ROC (n); MACD line and histogram
  (12, 26, 9); ADX (n); +DI / −DI (n); SuperTrend direction (10, 3); % below the N-bar high /
  % above the N-bar low.
- **Operator:** `>` `<` `>=` `<=`.
- **Compare to:**
  - a number: weekly RSI `< 50`;
  - another indicator on either timeframe: daily Close `<` daily SMA 50, or daily Close `>`
    weekly 20 EMA (today's default rule);
  - its own value N bars ago, for rising/falling. On the alert timeframe this is
    `rsi(14)[-1] < rsi(14)[-3]`. On the higher timeframe it is
    `change(ema(20), 1)_weekly[-1] < 0`, because an index on a suffixed operand counts the
    alert's bars, not the weekly ones (found in P1, see there).
- All rows are ANDed, as the preset is today. OR inside a setup is out of scope.

Each row becomes one condition, e.g. `rsi(14)_weekly[-1] < 50`. Operands on the lower (alert)
timeframe get no suffix.

### Builder layout

```
Timeframes [Weekly trend, daily trigger ▾]    Direction [Long] [Short]
Setup name [Weak weekly, oversold daily              ]

Trend    [Custom ▾]      built-ins · saved setups · Custom
  Weekly ▾  RSI 14         <   50                       ✕
  Daily  ▾  Close          <   SMA 50 (Daily)           ✕
  + Add rule

Trigger  [Custom ▾]      RSI below 40 · low touches 20 EMA · … · Custom
  Daily  ▾  RSI 14         <   30                       ✕
  + Add rule

Conditions (all must hold):  …live preview of the strings…
[Apply to alert]   [Save setup…]   [Mirror to long]
```

- Choosing **Custom** after a built-in pre-fills the rows with that built-in's legs, so the
  built-ins double as starting points.
- **Starter templates:** "Weak weekly, oversold daily" (short: the example above) and its mirror
  "Strong weekly, overbought daily" (long: weekly RSI > 50, Close > 50-day SMA, daily RSI > 70).
  _Replaced after deploy by pullback templates; see §6._
- **Direction** no longer rewrites custom rows. It picks the built-ins' variant and labels the
  setup. **Mirror** makes the opposite copy: operators flip and oscillator levels reflect (RSI
  30↔70, 50↔50; Stochastic 20↔80; Williams %R −80↔−20; CCI −100↔100; MACD / ROC 0↔0;
  % below the high ↔ % above the low).
- **Alert name:** "<Setup name> · Weekly→Daily". Built-ins keep "Pullback in uptrend · …" so the
  existing Discord role headers still apply to them.
- **Hint, not a block,** when no rule reads the higher timeframe: the alert is then single
  timeframe and won't route to a `multi_timeframe` Discord channel.
- **Validation:** whole-number periods ≥ 1, finite levels, at least one trigger row. Apply is
  disabled until the rows are valid.

## 3. Decisions (locked 2026-11-30: user accepted the recommendations)

| # | Question | Recommendation | Alternatives |
|---|---|---|---|
| D1 | What can a rule use? | The curated ~15-indicator list above, compared to a number, another indicator, or itself N bars ago | (b) The full 60+ condition catalog with a timeframe switch. That needs a rewriter that injects `_weekly` into arbitrary catalog expressions (nested `input=` arguments, special forms like `volume_spike: 2x`), so it is bigger and riskier. (c) A raw-expression box, checked by a dry-run scan. (c) can be added later as an escape hatch. |
| D2 | Custom trigger as well as custom trend? | **Yes.** The example needs a with-trend trigger. The built-in pullback rules stay as quick picks. | Trend only (the example can't be built) |
| D3 | What does Long / Short mean for custom rules? | A label (name, templates, built-in variant), plus a Mirror button. No silent flipping. | Auto-mirror custom rules. This breaks the example, because "oversold" isn't the mirror of a bounce. |
| D4 | How is a rule's timeframe stored? | **Relative** (`higher` / `lower`), shown as Weekly / Daily. A saved setup then works on either pair. | Absolute. "50-day SMA" would stay daily on Daily→Hourly too, but each setup would only fit the pair it was made for. Under relative, that rule becomes a 50-hour SMA on Daily→Hourly. |
| D5 | Saving setups for reuse | **Yes, server-side** in `scanner_presets` with a `setup::` prefix and `kind: "mtf_setup"`. No proto change, no migration. Shared by Alerts and Scanner, from any device. | Not in v1 (re-enter every time), or browser localStorage (per browser only) |
| D6 | Discord headers for custom setups | **v1: plain "Weekly" / "Daily" headers** under the setup name. A daily trend filter then sits under "Daily" next to the trigger. | Role metadata (P5): "Trend (Weekly)", "Trend (Daily)", "Trigger (Daily)" |

## 4. Phases

### P1: Rule model and expressions (pure TS, plus a Go test). DONE 2026-11-30

- New `apps/ui/web/app/alerts/add/_components/setupRules.ts`: `SetupRule`, `SetupOperand`, the
  operand catalog (label, params, emitted call), `ruleExpression(rule, higherTf)`, `mirrorRule`,
  `validateRule`, the built-ins expressed as rule lists (so Custom can pre-fill from them), and
  the two starter templates.
- `mtf_pullback` entries gain type `custom_rule`, carrying the rule in `ConditionParams.mtfRule`.
  `mtfPullbackExpression` hands that type to `ruleExpression`. Built-in legs keep their exact
  strings, so `expr/mtf_pullback_preset_test.go` and the Discord name detection stay valid.
- Go: `expr/custom_setup_rules_test.go` checks that every catalog operand × {no suffix, `_daily`,
  `_weekly`} × {number, operand, N bars ago} parses and evaluates to a number with no
  diagnostics. It also runs the example setup end to end on a daily alert. The Go strings mirror
  the TS output, checked the way MTF P3 did it: run the `.ts` under Node 24 and diff. The UI has
  no unit-test runner.
- **Found: an index on a suffixed operand counts the alert's bars.** `Close_weekly[-3]` on a
  daily alert is the weekly close as it looked 2 *days* ago, not 2 weeks ago: the weekly series
  is carried forward onto daily bars first (`computeCrossTimeframe` → `alignSeries`), then
  indexed. Mid-week, `ema(20)_weekly[-1] < ema(20)_weekly[-2]` compares the same weekly bar to
  itself, so a "weekly EMA falling" row would almost never fire. Rows therefore write "N bars
  ago" on the higher timeframe as `change(<call>, N)_<tf>[-1] <op> 0`; `change` runs on the
  weekly bars before alignment. The engine is unchanged (other alerts may rely on the current
  meaning). `TestCustomSetupRuleBarsAgoReadsHigherBars` checks it on a Wednesday.
- Built: `setupRules.ts` (20 operands; `ruleExpression`, `ruleLabel`, `validateRule`,
  `mirrorRule`, `builtinTrendRules` / `builtinTriggerRules`, `SETUP_TEMPLATES`);
  `pullbackPreset.ts` `custom_rule` leg + `customSetupEntries` (legs carry `mtfRole`);
  `ConditionParams.mtfRule` / `mtfRole`. Built-in rows reproduce the preset's strings exactly
  (SuperTrend reads `> 0` / `< 0` as a row; the built-in itself still emits `== 1` / `== -1`).
- Verified: `expr/custom_setup_rules_test.go` (240 strings: every operand × both timeframes ×
  number / operand / N-bars-ago, on Weekly→Daily and Daily→Hourly, all resolve to numbers; the
  "Weak weekly, oversold daily" template fires on a downtrend ending in a drop and its long
  mirror doesn't). A scratch Node 24 run of the real `.ts` emitted the same 240 strings (diffed)
  and passed the TS-only checks: built-ins as rows equal the preset strings, mirror(long) =
  short, mirroring twice is a no-op, templates, labels, validation, `customSetupEntries` →
  `mtfPullbackExpression`. Full `expr` suite green; UI lint 0 errors (the 19 existing
  warnings); `pnpm build` green.

### P2: Builder UI (Add Alert and Scanner). DONE 2026-11-30

- `PullbackPresetBuilder.tsx`: the trend and trigger selects gain Custom, plus a rule-row editor
  (`SetupRuleRow.tsx`), setup name, templates, Mirror, preview and validation.
- `AddAlertForm.applyPullback`: names the alert from the setup name. Everything else is
  unchanged: it replaces earlier preset legs (filter on `mtf_pullback`), sets the timeframe,
  forces AND and turns on alert-once. The existing timeframe/AND warnings keep working because
  every leg still carries `mtfHigherTimeframe`.
- Scanner `applyPullback`: unchanged apart from the setup shape.
- Gate: `corepack pnpm lint` and `corepack pnpm build` in `apps/ui/web`.
- Built: `PullbackSetup` gained `trendRows` / `triggerRows` / `name` and a `"custom"` choice for
  each rule; `pullbackEntries` emits built-in legs and `custom_rule` legs side by side (P1's
  `customSetupEntries` folded into it). Helpers: `validateSetup`, `mirrorSetup` (rows mirror,
  built-in RSI/stoch threshold reflects, template name swaps via `SetupTemplate.mirrorId`),
  `applySetupTemplate`, `renameForPair`, `readsHigherTimeframe`, `pairTimeframeLabels`.
  Custom names: "<name or Long/Short setup> · Weekly→Daily"; `isPullbackAlertName` also
  recognises the " · <pair>" suffix, so re-applying replaces it. The direction buttons read
  plain "Long" / "Short" once anything is custom. Rows (`SetupRuleRow.tsx`) wrap as two
  units (indicator side, compare side) with the remove button pinned right.
- Verified: a scratch Node 24 run of the real `.ts` (every built-in rule × direction × pair
  emits the pre-P2 strings; templates, mirror, mixed built-in + custom, renames, validation,
  higher-TF hint). In the browser: `next dev` (backend pointed at a dead port) driven by
  headless Chrome over CDP, 29 checks on /alerts/add: Custom pre-fills from the built-in,
  templates, Mirror both ways, add row, "its earlier value" → `change(...)_weekly`, an empty
  period disables Apply with the row error, built-in trigger next to custom trend, the
  higher-TF hint, a pair switch renames the template, and Apply fills the form (3 conditions,
  name, 1d, alert-once, no warnings). No browser errors. **The Scanner page was not driven**:
  it renders nothing without the price service, and Docker wasn't running (starting it would
  bring back the local stack that sends to real Discord). Its code is unchanged: it takes
  `pullbackExpressions(setup)`, covered above. Full lint 0 errors (the 19 existing warnings),
  `pnpm build` green.

### P3: Saved setups. DONE 2026-11-30

- `lib/mtf-setup-types.ts` (`SETUP_PREFIX = "setup::"`; `SavedSetup { kind: "mtf_setup", name,
  direction, trend: SetupRule[], trigger: SetupRule[] }`) and `actions/mtf-setup-actions.ts`
  (list / save / delete through `priceClient.*ScannerPreset`, the same pattern as
  `scanner-template-actions.ts`).
- `actions/scanner-preset-actions.ts` also skips `setup::` names. Without that, setups would show
  up as scanner presets.
- Builder: saved setups appear in the Trend select under "Saved", with Save…, an overwrite
  confirmation and delete. TanStack Query hook `useMtfSetups`.
- Setups store rules, not strings, so they reopen editable. Alerts already created from a setup
  keep their own strings and don't change when the setup is edited.
- Built as planned, with two UI changes: saved setups load from a **"Saved setups…" picker next
  to the templates** (a setup fills both lists and the direction, so it doesn't belong in the
  Trend select), and **overwriting is explicit in the button** ("Update saved setup" once the
  name matches a saved one) rather than a dialog. Delete has a confirm dialog. Only setups with
  custom rows and a typed name can be saved. `isSavedMtfSetup` (lib/mtf-setup-types.ts) guards
  every stored payload, so a hand-edited or corrupt row is skipped, not crashing the builder;
  the save action re-checks it server-side. Loading keeps the current pair.
- Verified in the browser against a throwaway in-memory PriceService (preset RPCs + two fake
  stocks, built from a temp dir inside price_service and deleted): 21 checks. Malformed stored
  setups skipped; save → `setup::<name>` row with `kind: mtf_setup` and no pair; edit +
  Update overwrites; load restores rows, name and direction; loading onto Daily→Hourly gives
  `_daily` strings and applying sets the alert to 1h with no warnings; delete via the dialog
  reaches the store and the picker disappears; on the **Scanner** (rendered this time, thanks to
  the fake metadata) the setup saved on Add Alert loads and applies, and the scanner preset
  picker lists only the real preset. Go tests and UI lint/build green.

### Both pairs (checked 2026-11-30, at the user's request)

Custom rules on Weekly→Daily **and** Daily→Hourly, at every layer:
- Strings: `expr/custom_setup_rules_test.go` evaluates all 240 row strings on both pairs;
  "N bars ago" counts weekly bars on a daily alert (checked on a Wednesday) and daily bars on an
  hourly alert (checked at 16:30 UTC with today's daily bar already stored, which stays hidden).
- Checker: `alert/custom_setup_checker_test.go` runs the template plus a
  `change(ema(20), 1)_<tf>[-1] < 0` row through `checkSingleAlert` on realistic paths (weeks
  built from completed Fridays, days from completed sessions): a new setup fires with finite live
  values for all four conditions, a continuing one is suppressed by alert-once
  (`conditions_still_met`) and fires with alert-once off. Both pairs.
- Discord: `discord/conditions_test.go` — custom setups get plain Weekly/Daily and Daily/Hourly
  headers, and `change(...)_weekly` / `_daily` rows count as multi-timeframe.
- UI: the P2 run switched pairs; the P3 run loaded and applied on Daily→Hourly.

### P4: Verify and roll out. DONE 2026-12-01 (deployed)

What was done, and how it differs from the plan below:
- **No real-data checker run.** Local prices live only in the Docker Postgres, and Docker
  wasn't running; starting it risks reviving the old local stack (real webhooks, sending on).
  Covered instead by the synthetic checker E2E on both pairs (P3, "Both pairs") plus the gap that
  test skipped: `ReferencedTimeframes` (shared by the checker's PreWarmCache and the scanner)
  detects `change(...)_weekly` / `change(gap_pct(...))_daily`, so the higher timeframe is loaded
  (`alert/cross_timeframe_test.go`). The real-data check is the live scan after deploy.
- **Found: rules could ask for more history than alerts load.** Periods were capped at 500, but
  alerts load ~250 daily bars on a daily alert (365 days), ~260 weekly bars (5 years), ~400 hourly
  bars on an hourly alert (90 days) and ~515 daily bars for an hourly alert's `_daily` operands
  (750 days). A weekly SMA(300) would have saved fine and never fired. `PAIR_HISTORY_BARS` +
  `ruleHistoryError` (setupRules.ts, with a margin) now flag it on the row and block Apply/Save,
  per pair: the same row can be fine on Daily→Hourly. Node-checked; every built-in, template and
  default-period operand passes on both pairs. Not re-driven in the browser (same row-error path
  as the period error that was).
- Static gate: all 12 `go.work` modules build + test; UI lint 0 errors (19 existing warnings);
  `pnpm build` green.

Planned steps:

- Static gate, as `deploy.yml` runs it: every `go.work` module `go build ./... && go test ./...`,
  then UI lint and build.
- End to end **without the local docker stack**, which sends to real Discord webhooks (MTF plan
  P5). Use the scratch-harness pattern from MTF P6 instead: the real `CheckAlerts` over a DB
  wrapper that swallows writes, with nothing sent. Build the example setup on NYSE names where the
  local data (ends 2026-06-19) shows weekly RSI < 50 and a fresh daily RSI < 30. Check that the
  alert fires, stays quiet on the next bar (alert-once), and renders the embed correctly. Use a
  Scanner latest-bar scan of the same setup as the reference.
- Deploying means merging to `main` (auto-deploy). After that: build the setup on the live site,
  scan, then create the alerts.

### P5 (optional): Role-aware Discord headers

- The UI writes `condition_1.roles: ["trend", "trend", "trigger"]` next to `conditions`. The Go
  parser (`alert/evaluator.go`) and `getConditionStrings` read only `conditions`, so older code
  ignores the new key (confirm with a test).
- Thread it through: checker → `CheckResult` → `dispatchTriggered` / `EvaluateExchange` →
  `discord.AlertInfo.Roles`. `formatConditions` groups by role, then by timeframe. The name regex
  stays as the fallback for existing alerts.
- Tests: `discord/conditions_test.go`, handler fan-out.

## 5. Known edges

- A weekly indicator on a daily alert reads the **last completed week**, because weekly bars are
  rebuilt on Fridays. So "weekly RSI < 50" changes at most once a week. Only price-vs-level rules
  (MTF plan D1) react mid-week. A partial-week RSI would need an in-progress weekly bar, which
  doesn't exist.
- Friday race and holiday Fridays: same as MTF plan §5.
- Alerts created from a setup stay read-only on Edit, as today. To change one, recreate it. P5's
  metadata could later let Edit reopen the builder.
- Alert-once fires when the **whole** AND becomes true. With three rules, that can be the trend
  rule turning on during an oversold stretch that has already started. Same as today.
- This builds the alert; it doesn't test the idea. Whether "strong weekly + oversold daily"
  really bounces (or a weak weekly + overbought daily really rolls over) is a separate question.
  The quant-researcher agent can measure it on the local price panel before you rely on it (data
  starts 2021-03 and has survivorship bias).

## 6. Starter templates are pullbacks (2026-12-01, after deploy)

The user: "this was supposed to be a pullback in a trend. if the week is strong, then an oversold
daily would make sense for a long and then a weekly but an overbought daily would mean a good
short for the templates."

The shipped templates were trend-continuation (the trigger went with the trend), built from the
§0 example. They are now pullbacks, like the built-ins (the trigger goes against the trend):

| Template | Direction | Rows (Weekly→Daily) |
|---|---|---|
| Strong weekly, oversold daily | long | `rsi(14)_weekly[-1] > 50`, `Close[-1] > ema(20)_weekly[-1]`, `rsi(14)[-1] < 30` |
| Weak weekly, overbought daily | short | `rsi(14)_weekly[-1] < 50`, `Close[-1] < ema(20)_weekly[-1]`, `rsi(14)[-1] > 70` |

- The price filter moved from the daily 50-day SMA to the weekly 20 EMA (the built-in "Price vs
  weekly 20 EMA" leg). A daily RSI under 30 usually means price is already under its 50-day, so
  "above the 50-day" and "oversold" would rarely hold together.
- The two are each other's Mirror (`mirrorId`), and a pair switch renames them as before. Saved
  setups built from the old templates keep their rows; the §0 continuation setup can still be
  built by hand.
- Verified: `TestCustomSetupPullbackTemplates` (an uptrend ending in a sharp dip fires every long
  row and no short row; the reflected path does the opposite); a scratch Node 24 run of the real
  `.ts` (both templates' strings on both pairs, names, Mirror both ways, mirror twice = no-op,
  rename, validation on both pairs).
