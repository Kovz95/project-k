---
# Spec: Mixed-Timeframe Alerts (08)
---

## Goal

Alerts currently evaluate all conditions against a single timeframe's OHLCV data. This spec enables an alert to mix conditions across timeframes — for example, requiring both a daily RSI condition and a weekly SMA condition to be true before the alert fires. The scaffolding already exists: the `mixed_timeframe_params` JSONB column, proto field, and gRPC handler serialization are all in place but are never populated or read. This spec wires up the evaluation path in Go and the authoring UI in Next.js, plus a migration script to convert existing single-timeframe alerts to the new format.

## Scope

### In scope

- New `MixedTimeframeParams` / `TimeframeGroup` Go types and `EvaluateAlertMixed()` function in `alert/evaluator.go`.
- Extension of `PreWarmCache()` in `alert/checker.go` to detect and batch-load secondary timeframe data.
- Branch in `checkSingleAlert()` in `alert/checker.go` to route to the new evaluation path when `mixed_timeframe_params` is populated.
- Fallback in `dispatchTriggered()` in `handler/common.go` to extract conditions from `mixed_timeframe_params` when `conditions` is empty (for Discord embed display).
- New `AlertTimeframeGroupsSection` component in `apps/ui/web/` shown when "Enable Mixed Timeframe Conditions" is checked; wired to form submission so `mixedTimeframeParams` is sent in the gRPC `CreateAlert` request.
- Supporting additions to `types.ts` (`TimeframeGroup` type, `buildMixedTimeframeParams()` serializer), `lib/store/add-alert.ts` (new atoms), and `actions/alert-actions.ts` (pass-through of `mixedTimeframeParams`).
- Migration script at `apps/scheduler/cmd/migrate-alerts/main.go` (dry-run by default, `--execute` to apply).

### Out of scope

- DB schema changes (column already exists).
- Proto changes (field 19 `mixed_timeframe_params` already exists).
- Changes to `multi_timeframe_params` (field 18) — left unused.
- Python `stock_alert_checker.py` or any other Python evaluation path.
- Edit-alert UI (`/alerts/[id]/edit` or equivalent) — create-only in this spec.
- The `enableMultiTimeframe` / `comparisonTimeframe` atom pair — not wired to submission in this spec.
- Cross-ticker or ratio alert *support* for mixed timeframes. (Ratio alerts are filtered out by the migration and rejected at runtime by `checkSingleAlert` — that defensive rejection is in scope; allowing them to evaluate is not.)
- Changes to how `weekly_prices` or `hourly_prices` rows are written.

## Source excerpts

- `alert/evaluator.go` — `EvaluateAlert()`, `ExtractConditions()`, `NormalizeTimeframe()` (existing functions extended by this spec).
- `alert/checker.go` — `checkSingleAlert()` (lines 238–318), `PreWarmCache()` (lines 177–230), `PriceCache.Get/Set` (keyed by `ticker_timeframe`).
- `handler/common.go` — `dispatchTriggered()` (lines 242–311), specifically the `ExtractConditions(a.Conditions)` call.
- `apps/grpc/alert_service/handler.go` — `structToJSON` / `jsonToStruct` helpers and their use at lines 238, 284, 430 for `mixed_timeframe_params` (confirms the plumbing exists).
- `apps/ui/web/app/alerts/add/_components/AddAlertForm.tsx` — `TimeframeOptionsCard` with "Enable Mixed Timeframe Conditions" checkbox.
- `apps/ui/web/app/alerts/add/_components/types.ts` — `ConditionEntry`, `buildConditionsStruct()`, `conditionEntryToExpression()`.
- `apps/ui/web/lib/store/add-alert.ts` — `addAlertEnableMixedTimeframeAtom` (already declared).
- `apps/ui/web/app/alerts/add/_components/constants.ts` — `TIMEFRAMES` array.

## Acceptance criteria

1. **Go types and evaluation logic**
   - `alert` package defines `TimeframeGroup` and `MixedTimeframeParams` structs with correct JSON tags.
   - `ParseMixedTimeframeParams(raw []byte) (*MixedTimeframeParams, error)` returns `(nil, nil)` for empty input, the JSON literals `null` or `{}`, or an empty/whitespace blob; returns a valid struct from well-formed JSON; returns an error on malformed input.
   - `HasMixedTimeframeGroups(raw []byte) bool` returns true if and only if `ParseMixedTimeframeParams` yields a non-nil result with `len(TimeframeGroups) > 0`. Used as the canonical routing predicate everywhere.
   - `EvaluateAlertMixed` with a two-group params (one `1d` group, one `1wk` group) and `inter_group_logic: "AND"` returns `true` only when both groups evaluate to true, `false` when either is false.
   - `go test ./alert/...` exits 0 and includes tests covering: `AND` inter-group, `OR` inter-group, and `HasMixedTimeframeGroups` for inputs `nil`, `[]byte{}`, `[]byte("null")`, `[]byte("{}")`, and a populated struct.

2. **Secondary timeframe pre-warming**
   - When `PreWarmCache` is called with a batch of alerts that includes mixed-timeframe alerts requiring `"weekly"` data during a `"daily"` job, the cache contains entries for `ticker_weekly` for those tickers after the call returns.
   - Pre-warming for the primary timeframe is unchanged; secondary timeframe pre-warming is additive.
   - Secondary-timeframe lookback is computed inside `PreWarmCache` per timeframe (helper `secondaryLookback(tf string) time.Time`), not reused from the caller's `sinceDate`. Defaults: daily → `now - 750d`, weekly → `now - 5y`, hourly → `now - 60d`.
   - If `ParseMixedTimeframeParams` returns an error for any alert, the error is logged at Warn level and that alert's secondary TFs are skipped; pre-warm continues for the remaining alerts.
   - `go build ./alert/...` exits 0.

3. **`checkSingleAlert` routing**
   - When `HasMixedTimeframeGroups(alert.MixedTimeframeParams)` is true, `checkSingleAlert` calls `EvaluateAlertMixed` (not `EvaluateAlert`).
   - When it is false — including when the bytes are `nil`, `[]byte("null")`, `[]byte("{}")`, or contain a parseable struct with zero groups — `checkSingleAlert` calls `EvaluateAlert` exactly as before (backward compat).
   - When the new path is taken, the audit row sets `IsMixedTimeframe = true` and leaves `EvaluationType` as the normalized primary timeframe (`"daily"`/`"weekly"`/`"hourly"`).
   - `go build ./apps/scheduler/...` exits 0.

4. **Discord embed condition fallback**
   - When `ExtractConditions(a.Conditions)` yields an empty slice AND `HasMixedTimeframeGroups(a.MixedTimeframeParams)` is true, `dispatchTriggered` populates the `conditions` slice by iterating each group and appending `fmt.Sprintf("[%s] %s", g.Timeframe, cond)` for every condition string.
   - The timeframe prefix uses the value as stored in the JSON (e.g. `"[1d]"`, `"[1wk]"`) — it is NOT normalized — so the display matches how the user authored the alert.
   - When `ExtractConditions` returns a non-empty slice, existing behavior is unchanged.
   - When both are empty, the existing `[]string{"Conditions met"}` fallback is unchanged.

5. **Next.js UI — mixed-timeframe condition groups**
   - `AlertTimeframeGroupsSection` renders when `addAlertEnableMixedTimeframeAtom` is true, hidden when false.
   - Each group shows: a timeframe selector (using `TIMEFRAMES` constant), the existing `ConditionBuilder` component, an AND/OR toggle, and a remove-group button.
   - An "Add Timeframe Group" button appends a new empty group.
   - An inter-group logic (AND/OR) selector is shown when two or more groups exist.
   - On submit with `enableMixedTimeframe = true` and at least one group with at least one condition: the gRPC `CreateAlert` request contains a non-null `mixedTimeframeParams` struct and `conditions` is absent or empty.
   - **Client-side submit guard.** The submit button is disabled (or submission is blocked with a visible inline error) when `enableMixedTimeframe === true` AND (`timeframeGroups.length === 0` OR any group has `conditions.length === 0`). No server-side enforcement is added.
   - `pnpm typecheck` exits 0.

6. **Migration script**
   - Selection filter: `WHERE (mixed_timeframe_params IS NULL OR mixed_timeframe_params::jsonb = 'null'::jsonb OR mixed_timeframe_params::jsonb = '{}'::jsonb)`. Plain `IS NULL` is insufficient because the gRPC handler writes a non-null Struct round-trip for every new alert.
   - **Pre-write backup is required (`--backup` flag).** Before any `UPDATE`, the script MUST write the original (`alert_id`, `conditions`, `combination_logic`, `timeframe`, `is_ratio`, `created_at`) for every row it will touch into a sidecar table `alert_conditions_backup_<UTC-timestamp>` (e.g. `alert_conditions_backup_20260523T140530Z`). Schema: same columns as the source plus `backed_up_at TIMESTAMPTZ NOT NULL DEFAULT now()`. The backup table name is printed in the summary so an operator can revert via a single `UPDATE alerts SET mixed_timeframe_params = NULL FROM <backup_table> WHERE alerts.alert_id = <backup_table>.alert_id`. `--execute` without `--backup` is rejected with a fatal error message; `--backup` without `--execute` (dry-run + backup) is allowed and creates an empty placeholder table for testing.
   - **Object-form preservation.** When the alert's `conditions` column is an object form (`{"condition_1": {"conditions": [...], "combination_logic": "..."}, "condition_2": {...}}`), emit one `TimeframeGroup` per object key — each preserving its own embedded `combination_logic` and conditions list. Do NOT flatten across keys. For array forms (string array, object array, nested array), emit a single `TimeframeGroup` with the alert-level `combination_logic` column value and all conditions.
   - **Indexed-combinator refusal.** If the alert's `combination_logic` (column OR any per-group value) contains a digit (regex `[0-9]`), do NOT migrate that alert. Increment an `errors` counter, log the alert ID and the offending `combination_logic` string, and continue. These alerts use positional references (e.g. `"1 AND (2 OR 3)"`) that cannot be safely reordered.
   - **Counter tracking.** The script tracks: `total` (rows from selection filter), `migrated` (would-migrate in dry-run / actually-wrote in execute), `skipped_indexed` (alerts using positional combinators like `"1 AND (2 OR 3)"`), `skipped_no_conds` (alerts whose condition extraction yields zero strings), `errors` (parse/marshal/backup-INSERT/UPDATE failures only — NOT skips), and `ratio_excluded` (informational COUNT of `is_ratio = true` rows that matched the bucket filter). Each error is logged with the offending alert ID. The summary block prints all six counters plus `mode` and `backup_table`.
   - In dry-run (default): print per-alert action (`migrate-flat-form` / `migrate-object-form` / `skip-indexed-combinator` / `skip-no-conditions`) and the would-be JSON; do not write to `alerts`. If `--backup` is set in dry-run, the backup table is created empty but no rows are inserted.
   - In `--execute` mode (requires `--backup`): for each row, first `INSERT INTO <backup_table> ...` then `UPDATE alerts SET mixed_timeframe_params = $1 WHERE alert_id = $2`. If the INSERT fails, abort that row (do NOT update `alerts`) and count as `errors`. Do NOT clear `conditions`.
   - **Ratio alerts are unsupported on this path (data-level filter).** The migration query MUST include `AND (is_ratio IS NULL OR is_ratio = false)` so ratio alerts remain on the legacy path. Defensive runtime guard is described in §Conventions and Task 03.
   - An alert migrated by `--execute` is subsequently evaluated correctly by `checkSingleAlert` (single-group `mixed_timeframe_params` yields same trigger result as original `conditions`).
   - `go build ./apps/scheduler/cmd/migrate-alerts/...` exits 0.

7. **Ratio-alert runtime guard**
   - When `checkSingleAlert` would route to the mixed-timeframe path AND `alert.IsRatio.Valid && alert.IsRatio.Bool` is true, the function returns early with `result.Error` set to `fmt.Errorf("mixed-timeframe evaluation does not support ratio alerts")` and the audit row's `ErrorMessage` populated identically. The alert does NOT trigger.
   - This is in addition to the migration filter excluding ratios (Acceptance Criterion 6) — both defenses are required.

8. **Audit schema migration**
   - `alert_audits.is_mixed_timeframe BOOLEAN NOT NULL DEFAULT FALSE` column exists.
   - All historical rows are backfilled to `FALSE` (verified by `SELECT COUNT(*) FROM alert_audits WHERE is_mixed_timeframe IS NULL` returning 0).
   - The sqlc-generated `CopyAlertAuditsParams` includes the new field; existing audit queries still pass.

9. **Build and test hygiene**
   - `go build ./...` from repo root exits 0.
   - `go test ./alert/...` exits 0.
   - `pnpm typecheck` and `pnpm lint` from `apps/ui/web/` exit 0.

## Conventions

- **Timeframe values inside `mixed_timeframe_params` JSON are NOT normalized at write time.** They are stored in whatever form the caller has — UI submissions store `"1d"`/`"1wk"`/`"1h"`; migrated rows store whatever the alert's `timeframe` column already contains (could be `"daily"`/`"weekly"`/`"hourly"` or the short forms). All read paths in this spec MUST call `NormalizeTimeframe()` before cache lookup or batch query — cache and DB keys remain `"daily"`/`"weekly"`/`"hourly"`. The JSONB column is intentionally heterogeneous because too much existing code depends on the short forms; do not "fix" this at write time as part of this spec.
- `inter_group_logic` defaults to `"AND"` when the field is absent or empty. Per-group `combination_logic` defaults to `"AND"` when absent or empty.
- The `conditions` column is not cleared by this spec, neither during migration nor during new alert creation. The checker's routing rule (populated **and parseable with ≥1 group** `mixed_timeframe_params` → new path; otherwise → old path) means both paths remain active. The `combination_logic` column is also kept populated by the UI on new alerts so the migration can run at any time; it becomes vestigial for evaluation on the new path but is not removed.
- **Routing predicate.** Do NOT route on `len(alert.MixedTimeframeParams) > 0` — that byte slice can legitimately contain `null` (4 bytes) or `{}` (2 bytes) from a `structpb.Struct` round-trip. All routing and fallback sites MUST use the shared helper `HasMixedTimeframeGroups(raw []byte) bool` defined in `alert/evaluator.go` (returns true only if the raw bytes parse to a non-nil `*MixedTimeframeParams` with `len(TimeframeGroups) > 0`).
- **Migration filter.** The migration must select alerts where `mixed_timeframe_params` is NULL **or** is the JSON literal `null` **or** is the empty object `{}` — because the gRPC handler unconditionally writes `structToJSON(req.GetMixedTimeframeParams())` for every alert, including those where the proto field is unset. Filtering on `IS NULL` alone will silently skip the vast majority of post-gRPC-deployment rows.
- **Per-timeframe lookback in `PreWarmCache`.** Secondary-timeframe pre-warm computes its own `sinceDate` per timeframe inside `PreWarmCache` (e.g. daily → ~750 days, weekly → ~5 years, hourly → ~60 days). It does NOT reuse the caller's `sinceDate`, because that value was sized for the primary timeframe only and would either over-fetch or starve the secondary timeframe.
- New alert creation from the UI: when `enableMixedTimeframe` is true, populate `mixedTimeframeParams` and send `conditions` as `null` / omit it. When `enableMixedTimeframe` is false, existing behavior is unchanged. UI MUST disable the submit button when `enableMixedTimeframe` is true but `groups.length === 0` or any group has zero conditions — this is enforced client-side only; server does not validate this case.
- The migration script must be idempotent: re-running `--execute` on an already-migrated alert should be a no-op (covered by the filter rule above).
- **Audit `EvaluationType` is unchanged.** It continues to hold the normalized primary timeframe (`"daily"`/`"weekly"`/`"hourly"`). Mixed-timeframe alerts are tagged via a new sibling boolean `IsMixedTimeframe` on `DeferredAudit` and the underlying audit table column. Do NOT overload `EvaluationType` with `"mixed_timeframe"` — that breaks every dashboard/query that groups audits by timeframe.
- **Audit column backfill.** The migration adding `alert_audits.is_mixed_timeframe` MUST backfill all existing rows to `FALSE` (not `NULL`) in the same migration. The column is declared `BOOLEAN NOT NULL DEFAULT FALSE` so downstream queries can rely on `WHERE is_mixed_timeframe = false` without nullability handling. Backfill is correct because every existing audit row pre-dates the mixed-timeframe feature.
- **Ratio alerts are explicitly unsupported on the mixed-timeframe path.** The migration filter excludes them (`is_ratio = false`), AND `EvaluateAlertMixed` MUST defensively reject them at runtime: if `alertIsRatio == true` is detectable in the evaluator's call site, return `fmt.Errorf("mixed-timeframe evaluation does not support ratio alerts")`. Because `EvaluateAlertMixed`'s current signature does not take the alert, the check is done in `checkSingleAlert` immediately before calling it (see Task 03). Both defenses are required: the migration prevents the data state, the runtime check prevents the bug from a future UI regression, direct DB insert, or hand-edited row.
- **`last_triggered` semantics with mixed-timeframe alerts.** `shouldSkipAlreadyTriggered` is unchanged — once an alert triggers, it is skipped for the rest of the UTC day regardless of which timeframe contributed. Practical consequence: a daily-primary alert with a weekly condition will not re-evaluate the weekly side same-day after it triggers; a weekly-primary alert with a daily condition only fires when its weekly job runs (Fridays). Users who need same-day re-eval should make the fastest signal the primary timeframe. This is a known constraint accepted as part of this spec; changing dedup is out of scope.
- **Discord embed condition display.** When falling back to `mixed_timeframe_params` for the conditions list, each condition string MUST be prefixed with its group's timeframe (e.g. `"[1d] RSI(14)[-1] > 30"`). Mixed-timeframe alerts are inherently multi-timeframe; the embed must show which signal came from which timeframe or the notification is uninterpretable.
- Follow the `cmd/listqueue` / `cmd/resetqueue` patterns for the migration binary: `main.go` in its own package, flag parsing, clear console output, safety flag required for writes.
- All UI components follow the shadcn/ui component conventions documented in `apps/ui/web/CLAUDE.md`; no hardcoded hex colors; dark-mode semantic tokens only.
