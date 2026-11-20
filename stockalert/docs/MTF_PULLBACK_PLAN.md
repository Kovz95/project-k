# Plan: Multi-timeframe "pullback in trend" alerts

_Drafted 2026-11-19 on branch `feat/mtf-pullback-alerts` (from `main` 339793a).
Status: **P1 (alert-once trigger mode), P2 (hourly↔daily alignment), P3 (pullback preset
UI) and P4 (Discord name, grouping, `multi_timeframe` channel keyword) done 2026-11-19; P5
verification done the same day (see P5). Merged to `main` (0fbfe0e) and deployed 2026-11-19.
P6 (live values in the embed) built 2026-11-20, not yet merged. A real test webhook send was
never done._

## 0. Ask (user's words)

> "there needs to be a way to be alerted when the hourly or daily has pulled back but the weekly or
> one higher up time frame is still intact … i.e. if weekly or daily is bullish, and the daily or
> hourly pulls back I am alerted of this in discord."

Two pairings: **Weekly → Daily** (evaluated by the daily job at close + 40 min) and
**Daily → Hourly** (evaluated by the hourly job intraday). The higher timeframe has to be "intact"
(bullish). The lower timeframe has to have pulled back. Discord gets a ping when that setup appears.

---

## 1. What already exists (verified 2026-11-19)

| Capability | Where | Notes |
|---|---|---|
| Cross-timeframe operands: `ema(20)_weekly[-1]`, `Close_daily[-1]` inside a lower-TF alert | `expr/parser.go` (`timeframeSuffix`), `expr/evaluator.go` (`computeCrossTimeframe`, `alignSeries`) | Higher-TF series is computed on its own bars and carried forward onto the primary bars by date. |
| Checker loads referenced timeframes automatically | `alert/checker.go` (`PreWarmCache` second pass, `ReferencedTimeframes`) | Secondary lookback: weekly 5y, daily 750d, hourly 90d. |
| Mixed-timeframe groups (`mixed_timeframe_params`) | `alert/evaluator.go` (`EvaluateAlertMixedDiag`) | Each group evaluates on its own TF; cross-TF operands also work inside groups. |
| UI: Cross-Timeframe Builder + mixed-TF section | `apps/ui/web/app/alerts/add/_components/CrossTimeframeBuilder.tsx`, `AddAlertForm.tsx`, scanner | Shared between Add Alert and Scanner. |
| Weekly bars are completed weeks only | `apps/scheduler/internal/price/updater.go` (`resampleDailyToWeekly`) | Stamped with the **Friday week-ending date** and rebuilt only by the Friday weekly job, so a daily alert mid-week sees the last completed week, never a half-built one. |

A hand-built version works today (all four expressions were checked in a throwaway `expr` test on
2026-11-19: they parse and evaluate with no diagnostics). On a **daily** alert:

```
Close[-1] > ema(20)_weekly[-1]            # weekly still intact (today's price vs the 20-week EMA)
ema(10)_weekly[-1] > ema(20)_weekly[-1]   # weekly trend pointing up
rsi(14)[-1] < 40                          # daily pulled back
rsi(14)[-2] >= 40                         # ...and it started on this bar
```

Hourly variant: alert timeframe hourly, `_weekly` → `_daily`.

## 2. Gaps

1. **Repeat pings.** The only dedupe is "already triggered today" on the exchange's local day
   (`alert/checker.go`, `shouldSkipAlreadyTriggered`). A 6-day pullback sends 6 pings. The `[-2]`
   trick only works when the pullback is a single condition.
2. **Manual assembly.** Four raw expressions per alert, per ticker. No pullback concept in the UI.
3. **Discord.** The embed lists raw expressions and omits the alert name (`discord/formatter.go`).
   Routing follows the alert's timeframe + economy; custom channels only match exact condition
   strings (`discord/custom.go`), so pullbacks can't be sent to their own channel.
4. **Hourly↔daily look-ahead in history.** `alignSeries` uses `other_date <= primary_date`. Daily
   bars are stamped `D 00:00:00`, so a historical hourly bar on day D picks up **day D's final
   daily close** before the day ended (confirmed in the throwaway test). Live alerts are unaffected
   (today's daily row isn't written until after the close) but scanner charts and any
   "how often would this have fired" preview are optimistic. **Fixed in P2.**

## 3. Decisions (locked 2026-11-19, user accepted the recommendations)

| # | Question | Decision |
|---|---|---|
| D1 | Default trend rule (higher TF) | Price above the higher-TF 20 EMA **and** higher-TF 10 EMA > 20 EMA. "Intact" is judged with the **current lower-TF price** against the higher-TF level, not the last higher-TF close, so a mid-week breakdown cancels the setup instead of lagging up to a week. |
| D2 | Default pullback rule (lower TF) | RSI(14) dips below 40. Alternative preset: price touches the lower-TF 20 EMA. |
| D3 | One ping per pullback, or daily reminders? | **One per pullback** (alert-once trigger mode, P1). |
| D4 | Long only, or the short mirror too? | **Both.** Short = higher TF bearish (price below the 20 EMA, 10 < 20) + lower-TF bounce (RSI(14) above 60). |
| D5 | Discord destination | **Dedicated channel** via a new custom-channel keyword (P4). |

## 4. Phases

### P1: "Alert once per setup" trigger mode (backend). DONE

- New alert column `trigger_on_change BOOLEAN NOT NULL DEFAULT FALSE`:
  `database/sql/schema.sql` + `db/postgres_schema.sql` (appended **after `updated_at`** so fresh and
  migrated databases have the same column order, since `RETURNING *` reads by position) and the
  idempotent migration `010_add_alert_trigger_on_change.sql`.
- Proto: `Alert.trigger_on_change`, `CreateAlertRequest.trigger_on_change`, and
  `UpdateAlertRequest.trigger_on_change` as **`optional bool`**. `UpdateAlert` replaces the whole
  row, so an absent field must keep the stored value instead of resetting it.
- Regenerate: `buf generate` (gen/go + gen/ts), `sqlc generate`. Thread the field through
  `apps/grpc/alert_service` (create/update/mapping + the raw top-triggered query in
  `audit_handler.go`) and the UI server actions (so edits round-trip it).
- Checker semantics: when the flag is set and the conditions are true on the latest bar, evaluate
  them again **as of the previous bar of the run's timeframe** and fire only if they were false
  there.
  - The "as of" view truncates every loaded series to bars dated at or before the previous
    run-TF bar. Higher-TF series lose bars that didn't exist yet, so a higher-TF bar that completed
    between the two bars counts as a change (correct). The run-TF series loses exactly its last bar.
  - Stateless: no per-run writes, deterministic, and the scanner can reuse it later.
  - Applies to the whole alert: "trend intact AND pulled back" newly true. It also fires when the
    trend turns back on during an ongoing pullback (acceptable).
  - Trade-off: if the worker misses the run where the setup first appears, the next run sees
    "already true on the previous bar" and stays quiet. A stateful last-seen flag would catch that
    but costs a write per alert per run. Revisit only if missed runs become a problem.
  - Errors in the previous-bar evaluation fall back to firing (never lose an alert to a
    suppression bug).
  - The once-per-day dedupe still applies on top.
  - Audit: a suppressed evaluation records `alert_triggered=false`,
    `trigger_reason=conditions_still_met`.
- Tests (`alert/`): weekly→daily and daily→hourly cross-TF, "already true on the previous bar
  doesn't re-fire", flag off keeps level behaviour, mixed-TF groups, too-short history.

### P2: Hourly↔daily alignment fix (`expr`). DONE

- The drafted rule ("visible from the next UTC date") was wrong for ASX: its sessions open the
  evening before in UTC (10:00 AEDT = 23:00 UTC), so its first hourly bars would have read a daily
  bar two days old, **in live alerts too**. Implemented instead: a date-only bar dated D is
  complete at **D 21:00 UTC** (`expr/align.go`, `rolloverClock`). Every supported session dated D
  lies inside [D-1 21:00, D 21:00] UTC: the Americas close by 21:00, ASX opens at 23:00 the
  evening before. `calendar/rollover_test.go` checks every exchange for every day of 2026.
- Both directions: an hourly bar sees a daily bar only from its date's 21:00 UTC, and a daily bar
  dated D sees every hourly bar that opened before D 21:00 UTC. The old rule gave a daily alert's
  `_hourly` operand the *previous* day's last bar. Daily↔weekly is unchanged: a Friday daily bar
  still sees that Friday's week.
- "Intraday" is decided per series (any stamp off midnight), so Tokyo's 00:00 UTC bar doesn't
  confuse it. Works with the checker's `YYYY-MM-DD HH:MM:SS` and the scanner's `YYYY-MM-DD` /
  RFC3339 stamps (the scanner's hourly stamps are now forced to UTC).
- `expr.VisibleCounts` exposes the rule. The P1 previous-bar view (`alert/trigger_mode.go`) and
  the mixed-timeframe scanner (`price_service/scan.go`, which had the same look-ahead via its own
  `sliceSeriesAtOrBefore`) now slice by it, so all three agree.
- Tests: `expr/cross_timeframe_test.go` (US, Tokyo, ASX, the 21:00 boundary, scanner formats,
  daily←hourly, daily↔weekly unchanged, end to end), `alert/trigger_mode_test.go`,
  `price_service/scan_test.go`.

### P3: "Pullback in trend" preset (UI). DONE

- A preset builder, not a picker category: a category adds one entry, the preset adds several
  and also changes form settings. `apps/ui/web/app/alerts/add/_components/pullbackPreset.ts`
  (pure: rules, expressions, name) + `PullbackPresetBuilder.tsx` (UI), shown as a
  "Pullback in trend" toggle next to the condition builder on Add Alert (non-grouped mode)
  and in the Scanner.
  - pair (Weekly→Daily, Daily→Hourly), direction (long / short)
  - trend rule: D1 default (price vs 20 EMA + 10 vs 20 EMA), EMA stack 10 > 20 > 50,
    SuperTrend (10, 3)
  - pullback rule: RSI(14) below 40 (D2 default), low touches the 20 EMA, Stoch %K (14, 3, 3)
    below 20, close ≥ X% below the 20-bar high. Short mirrors every rule (RSI above 60, etc.).
    The threshold is editable.
- Emits separate `mtf_pullback` entries, one expression per leg, rather than one
  `(A) and (B)` string: they show as rows, and P4 can group the embed by suffix.
- Add Alert: applying replaces earlier preset legs (other conditions stay), forces AND, sets
  the timeframe (1d / 1h), turns on alert-once, and names the alert "Pullback in uptrend ·
  Weekly→Daily" / "Bounce in downtrend · …" unless the user typed a name. The conditions list
  warns if the combination logic or timeframe is later changed away from what the legs need.
  Bulk create (list, filters, portfolio) uses the same shared payload, so it works as is.
- Scanner: applying replaces the condition list (the scanner keeps plain strings), sets AND and
  the scan timeframe. A latest-bar scan lists symbols in a pullback now: the sanity check.
  The create-alerts dialog has an "Alert once per setup" checkbox, on by default when the scan
  has a `_<tf>` operand.
- "Alert once per setup" checkbox on Add Alert (Settings) and Edit.
- `expr/mtf_pullback_preset_test.go` evaluates every emitted string (both pairs, both
  directions, every rule) and checks each operand resolves to a number. Change it with
  `pullbackPreset.ts`.

### P4: Discord. DONE

- `AlertInfo.Name`: the embed description opens with the alert's name in bold, unless it
  adds nothing to the title (blank, bare ticker/company, "<Company> Alert", "New Alert"). A
  bulk "<TICKER> - " prefix is dropped (`discord/conditions.go` `displayAlertName`).
- Conditions are grouped by the highest timeframe each one reads (`groupByTimeframe`):
  a condition's base is its mixed-group tag or the alert's timeframe, and a `_<tf>` operand
  above that moves it up, so `Close[-1] > ema(20)_weekly[-1]` on a daily alert sits under
  Weekly. Highest timeframe first, bold headers. A single-timeframe alert keeps the flat
  list unchanged. Preset alerts (recognised by the "Pullback in uptrend" / "Bounce in
  downtrend" name) get role headers: **Trend (Weekly)** / **Pullback (Daily)** (or
  **Bounce**). Other cross-TF alerts get plain **Weekly** / **Daily** headers.
- Mixed-group conditions are flattened as `discord.TagTimeframe(tf, cond)` → `"[1wk] cond"`
  (the handler already did this inline; the discord package now owns the format and strips
  the tag when rendering).
- Custom-channel keyword `multi_timeframe` (`discord/custom.go`, `IsMultiTimeframe`):
  matches any `_<tf>` operand or tagged mixed-group condition. Accepted (case-insensitive,
  stored lower-case) by `apps/grpc/discord_service` `validateCondition`; the
  `/discord/custom` form has an "Any multi-timeframe alert" option.
- Found on the way: migration 006 (2026-08-06, 6f19582) set every alert's `action` to `''`,
  but the embed always added an "Action" field, so it showed a blank one. I suspected Discord
  would reject the empty value, but the user confirmed (2026-11-19) that alerts kept arriving
  after August, so it doesn't. Empty Action/Timeframe fields are now left out anyway (tidy-up,
  not a fix). Truncation is now by character, not byte.
- `AlertService.EvaluateExchange` (manual eval path) also passes the name.
- Tests: `discord/conditions_test.go` (keyword detection, grouping, role headers, name
  rules, no empty fields, rune-safe truncation), `custom_test.go`
  (`TestCustomChannelResolver_MultiTimeframe`), handler `TestFanout_PullbackAlert` /
  `TestFanout_MixedTimeframeGroups` (end to end through `dispatchTriggered`), and
  `discord_service` `TestValidateConditionKeywords`.
- Live values in the embed: done as P6.

### P5: Verify and roll out. VERIFIED (rollout pending)

- Static gate (what deploy.yml runs): all 12 `go.work` modules `go build ./... && go test ./...`;
  `corepack pnpm lint` (0 errors, the 19 existing warnings) and `corepack pnpm build` in
  `apps/ui/web`.
- **Not the local docker stack, on purpose.** Its containers are from August and already broken
  by migration 007 (`column "adjustment_method" does not exist` on every alert query), and it runs
  with `DISCORD_SEND_ENABLED=true` against 65 real webhook URLs, so rebuilding it would have posted
  local alerts to real channels. Instead the branch `alert_service` and `price_service` ran from
  source on the host (`DISCORD_SEND_ENABLED=false`) against the local Postgres, plus a throwaway
  harness that runs `alert.Checker` over a given list of alert IDs and prints the embeds.
- Migration 010 applied itself at `alert_service` startup (`applied migrations
  ["010_add_alert_trigger_on_change.sql"]`). `main`'s generated alert queries list columns
  explicitly (no `SELECT *` on `alerts`), so containers still on old code survive the new column
  during the rollout.
- **Weekly→Daily (local data ends 2026-06-18/19):** RunScan with the preset at `[-1]` and at
  `[-2]` classified NYSE into new / continuing / ended setups (long 10/3/6, short 6/2/2). 10 alerts
  were created through `CreateAlert` (alert-once on, plus one alert-once-off control) and run
  through the checker: **10/10 as expected**. New setups fired, continuing ones stayed quiet
  (audit `trigger_reason = conditions_still_met`), the control fired, the ended one stayed quiet.
  Every fired alert resolved to a `multi_timeframe` channel. A second run on the same data sent
  nothing (6 skipped as already triggered today). Audit rows were written for all 10.
- **Daily→Hourly:** the scanner can't serve as the reference here, because its 90-day hourly
  lookback from today excludes the stale local hourly data. The reference was recomputed instead
  in Python from raw rows (TA-Lib-seeded EMA/RSI, 21:00 UTC rollover). 10 alerts: **10/10 as
  expected**, including PAG, whose long setup holds on the latest bar only without look-ahead into
  that day's daily bar (the old rule would have kept it quiet). This confirms P2 in the live
  checker path.
- Embeds as built by the checker run: title "Company — TICKER", bold name, **Trend (Weekly)** /
  **Pullback (Daily)** (or Daily/Hourly) groups, fields Timeframe + Exchange, no empty fields.
- Test rows (20 alerts, 30 audits) deleted afterwards; the host processes were stopped.
- **Left to do:** one real test webhook send (outward-facing, needs the user's pick of channel);
  merge to `main` when the user means to deploy. After deploy: create a `multi_timeframe` custom
  channel on `/discord/custom`, then the pullback alerts.

### P6: Live values in the embed. DONE 2026-11-20 (not merged)

Each condition in a fired alert's embed now shows what it evaluated to on the triggering bar:

```
**Trend (Weekly)**
• Close[-1] > ema(20)_weekly[-1] → **75.10** vs **73.19** (+2.6%)
• ema(10)_weekly[-1] > ema(20)_weekly[-1] → **76.81** vs **73.19** (+4.9%)

**Pullback (Daily)**
• rsi(14)[-1] < 40 → **38.57**
```

General for any alert, not only the preset. Natural-language phrasing ("2.1% above the
20-week EMA") was not attempted because it doesn't generalise to arbitrary expressions.

- `expr.Evaluator.ExplainCondition` (`expr/explain.go`) evaluates a condition like
  `EvalCondition` and returns each comparison's two resolved sides, flagging literal sides.
  Compound "(A) and (B)" conditions (catalog `price_cross_above_ma`) report every leaf and don't
  short-circuit. Display only: firing still goes through `EvalCondition`, and a test asserts the
  two agree.
- The checker (`alert/checker.go`) has a `readView` beside `evalView`. Only for a triggered
  alert, it reads the same conditions on the same view (cross-timeframe data, mixed groups
  with their group timeframe, ratio series) into `CheckResult.Readings`
  (`alert.ConditionReading`). Alerts that don't fire pay nothing extra.
- `discord.AlertInfo.Values` (`discord/values.go`) is parallel to `Conditions`. Rendering:
  - against a literal: the computed side only;
  - between two computed sides: both, plus the % gap when both are positive (left out for
    MACD-style series that cross zero);
  - a flag that held (`== 1`): nothing;
  - a condition that didn't hold (OR logic): "(not met)";
  - a side that couldn't be computed: "n/a".
  Numbers: whole numbers bare with thousands separators, 2 decimals from 1 up, 4 significant
  digits below 1.
- The scheduler's `dispatchTriggered` and `AlertService.EvaluateExchange` build the conditions
  from the readings when present, tagging a mixed group's conditions with its timeframe. The old
  extraction remains the fallback. `EvaluateExchange` also gains the mixed-group conditions,
  which used to show only "Conditions met". Each service has its own `embedConditions` helper,
  since `discord` doesn't import `alert`/`expr`.
- Tests: `expr/explain_test.go`, `alert/readings_test.go` (cross-TF, mixed groups, unmet
  under OR, none when not triggered), `discord/values_test.go`, handler `TestFanout_LiveValues`.
- Checked against local prices through the real `CheckAlerts` (scratch harness; DB writes
  swallowed, nothing sent): ADM/VLO/EQR weekly→daily and JPM/UNH daily→hourly render as above,
  matching the P5 setups.

## 5. Known edges

- **Friday race:** the daily and weekly jobs both run at close + 40 min. Depending on which finishes
  first, a Friday daily evaluation sees this week's or last week's weekly bar. Judging "intact"
  with the current price against the weekly EMA keeps the effect small.
- **Weeks whose Friday is a holiday:** the weekly job only runs on Fridays, so that week's bar
  appears on the next Friday's rebuild. The trend input is one week stale for that week.
