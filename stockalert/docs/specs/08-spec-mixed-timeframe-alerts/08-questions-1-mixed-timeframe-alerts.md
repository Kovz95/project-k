---
# Questions: Mixed-Timeframe Alerts (08) — Round 1
---

## Resolved

| # | Question | Resolution |
|---|----------|------------|
| Q1 | Which DB column holds the new multi-timeframe data? | `mixed_timeframe_params` (JSONB). The column exists, the proto field (**field 19** on `Alert`; fields 17/18 on Create/Update messages) exists, and the gRPC handler already serializes it via `structToJSON` / `jsonToStruct`. No schema changes needed. `multi_timeframe_params` (field 18 on `Alert`) is left unused. |
| Q2 | What is the JSON shape stored in `mixed_timeframe_params`? | `{ "timeframe_groups": [ { "timeframe": "1d", "combination_logic": "AND", "conditions": ["RSI(14)[-1] > 30"] }, ... ], "inter_group_logic": "AND" }`. Condition strings are the same expression language already used in the `conditions` column. |
| Q3 | How is backward compatibility handled for old alerts? | Backward compat rule: if `mixed_timeframe_params` is NULL → use existing `conditions` column path unchanged. New alerts from the UI populate `mixed_timeframe_params` and leave `conditions` NULL. A migration script converts old alerts, but it is optional and can run at any time — both paths remain active indefinitely. |
| Q4 | Which scheduler job evaluates a mixed-timeframe alert? | The fastest timeframe wins. The alert's existing `timeframe` field (e.g. `"1d"`) is unchanged and continues to determine which scheduler job evaluates it. The daily job picks up a `timeframe = "1d"` alert even if it also has weekly conditions in `mixed_timeframe_params`. |
| Q5 | How does the daily job get weekly data for mixed-timeframe alerts? | `PreWarmCache` scans each alert's `mixed_timeframe_params`, collects secondary timeframes, and runs the appropriate batch query (e.g. `GetWeeklyPricesBatch`) for tickers that need it. The `PriceCache` is already keyed by `ticker_timeframe`, so secondary timeframe data slots in naturally. |
| Q6 | What is the combination logic model? | Nested: each `TimeframeGroup` has its own `combination_logic` (AND/OR) governing conditions within the group. The top-level `inter_group_logic` governs how group results are combined. `inter_group_logic` defaults to `"AND"` when absent. |
| Q7 | Should condition expressions change syntax for timeframes? | No. Metadata approach: the condition string stays the same (e.g. `"Close[-1] > sma(50)[-1]"`). The timeframe is stored on the group, not encoded inside the expression. The existing `expr` evaluator is unchanged. |
| Q8 | What about the Discord embed when `conditions` is empty on new alerts? | `dispatchTriggered` in `handler/common.go` currently calls `alert.ExtractConditions(a.Conditions)`. When `a.Conditions` is empty/null (new mixed-timeframe alerts), it must fall back to flattening all condition strings from `mixed_timeframe_params.timeframe_groups[*].conditions`. |
| Q9 | Go or Python for evaluation? | Go only. The Python `stock_alert_checker.py` is not modified. The Go scheduler is the production evaluation path. |
| Q10 | Migration script language and location? | Go binary at `apps/scheduler/cmd/migrate-alerts/main.go`, following the existing `cmd/listqueue` and `cmd/resetqueue` patterns. Dry-run by default; `--execute` flag applies changes. Does not clear the `conditions` column. |
| Q11 | What UI changes are in scope? | When "Enable Mixed Timeframe Conditions" is checked in `AddAlertForm.tsx`, a new `AlertTimeframeGroupsSection` component renders. It allows adding multiple timeframe groups, each with its own condition builder (reusing existing `ConditionBuilder`) and AND/OR toggle. The top-level `timeframe` field is unchanged (it is the primary/fastest timeframe). No edit-alert UI changes in this spec. |
| Q12 | Does the existing `enableMultiTimeframe` / `comparisonTimeframe` atom pair change? | No. Those atoms remain as-is but are not wired to submission in this spec. This spec builds on `enableMixedTimeframe` exclusively. |

## Resolved (Round 2)

| # | Question | Resolution |
|---|----------|------------|
| Q13 | Should `EvaluateAlertMixed` defensively reject ratio alerts? | Yes. The migration filter excludes them; `checkSingleAlert` adds a runtime guard before calling `EvaluateAlertMixed` that returns the explicit error `"mixed-timeframe evaluation does not support ratio alerts"`. Belt-and-suspenders: data filter + runtime check. UI is not modified for this (out of scope). |
| Q14 | `last_triggered` interaction with mixed-timeframe alerts? | Document, don't change. `shouldSkipAlreadyTriggered` behavior is unchanged; the constraint is now documented in §Conventions: a triggered alert skips for the rest of the UTC day regardless of which timeframe contributed. Users wanting same-day re-eval should pick the fastest signal as the primary timeframe. |
| Q15 | Backfill `alert_audits.is_mixed_timeframe`? | Backfill to `FALSE` explicitly. The column is declared `NOT NULL DEFAULT FALSE` so Postgres backfills via the DDL. Validation requires `COUNT(*) WHERE is_mixed_timeframe IS NULL` = 0. |
| Q16 | Migration rollback strategy? | `--backup` flag creates a sidecar table `alert_conditions_backup_<UTC_TIMESTAMP>` with the original `conditions`/`combination_logic`/`timeframe`/`is_ratio`/`created_at` per migrated row. `--execute` requires `--backup` (script fatals otherwise). Summary prints the table name and a one-statement revert SQL. |

## Open

_None._
