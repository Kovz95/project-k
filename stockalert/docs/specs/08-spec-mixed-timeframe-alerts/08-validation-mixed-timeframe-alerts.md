---
# Validation: Mixed-Timeframe Alerts (08)
---

## Automated verification

From repo root:

```bash
# Full Go build — must be clean across all packages
go build ./...
```

**Expected:** Exits 0 with no compilation errors.

```bash
# Alert package tests — must include new EvaluateAlertMixed tests
go test ./alert/... -v
```

**Expected:** Exits 0. Output includes `TestEvaluateAlertMixed_AND` and `TestEvaluateAlertMixed_OR` passing.

From `apps/ui/web/`:

```bash
pnpm typecheck
pnpm lint
```

**Expected:** Both exit 0.

Structural grep checks:

```bash
# Go types and routing predicate exist in evaluator
grep -n "MixedTimeframeParams\|TimeframeGroup\|EvaluateAlertMixed\|ParseMixedTimeframeParams\|HasMixedTimeframeGroups" alert/evaluator.go
```

**Expected:** At least five matching lines covering both structs, parse, evaluate, and the `HasMixedTimeframeGroups` predicate.

```bash
# checkSingleAlert routes via HasMixedTimeframeGroups (NOT len > 0)
grep -n "HasMixedTimeframeGroups\|EvaluateAlertMixed\|IsMixedTimeframe" alert/checker.go
```

**Expected:** At least three matching lines: the predicate call, the function call, and the audit field set.

```bash
# Confirm the wrong predicate is NOT present
grep -n "len(alert\.MixedTimeframeParams)" alert/checker.go && echo "FAIL: should use HasMixedTimeframeGroups" || echo OK
```

**Expected:** Prints `OK` (no matches).

```bash
# PreWarmCache handles secondary timeframes with per-TF lookback
grep -n "secondaryByTF\|secondaryLookback\|ParseMixedTimeframeParams" alert/checker.go
```

**Expected:** At least three matching lines including the `secondaryLookback` helper.

```bash
# Discord embed fallback uses HasMixedTimeframeGroups and prefixes timeframe
grep -n "HasMixedTimeframeGroups\|\\[%s\\] %s" apps/scheduler/internal/handler/common.go
```

**Expected:** At least two matches inside `dispatchTriggered` — the predicate and the `"[%s] %s"` format string for the timeframe prefix.

```bash
# Audit table has the new boolean column
grep -rn "IsMixedTimeframe\|is_mixed_timeframe" alert/ database/ apps/scheduler/
```

**Expected:** Matches in `alert/checker.go` (DeferredAudit field + flush), `database/sql/` (migration + queries), and the sqlc-generated `CopyAlertAuditsParams`.

```bash
# New UI types in types.ts
grep -n "TimeframeGroup\|timeframeGroups\|buildMixedTimeframeParams" apps/ui/web/app/alerts/add/_components/types.ts
```

**Expected:** At least three matching lines.

```bash
# New atoms exist
grep -n "timeframeGroupsAtom\|interGroupLogicAtom" apps/ui/web/lib/store/add-alert.ts
```

**Expected:** At least two matching lines.

```bash
# New component exists
test -f apps/ui/web/app/alerts/add/_components/AlertTimeframeGroupsSection.tsx && echo OK
```

**Expected:** Prints `OK`.

```bash
# Migration binary builds
go build ./apps/scheduler/cmd/migrate-alerts/...
```

**Expected:** Exits 0.

```bash
# Migration dry-run runs without error
go run ./apps/scheduler/cmd/migrate-alerts/
```

**Expected:** Exits 0; prints summary lines including `mode = dry-run`, `total = N`, `backup_table = (none)`.

```bash
# Migration refuses --execute without --backup
go run ./apps/scheduler/cmd/migrate-alerts/ --execute
```

**Expected:** Non-zero exit code; clear error message indicating `--backup` is required when `--execute` is set.

```bash
# Ratio-alert guard exists in checkSingleAlert
grep -n "ratio alerts\|alert\.IsRatio" alert/checker.go
```

**Expected:** Matches inside the mixed-timeframe routing block — the runtime guard added in Task 03.

## Manual checks

1. **Mixed-timeframe alert creation.**
   Open `/alerts/add`. Check "Enable Mixed Timeframe Conditions". Add two groups: group 1 — timeframe `1d`, condition `RSI(14)[-1] > 30`; group 2 — timeframe `1wk`, condition `Close[-1] > sma(50)[-1]`. Set inter-group logic to `AND`. Submit. Verify in the DB:
   ```sql
   SELECT mixed_timeframe_params, conditions FROM alerts ORDER BY created_at DESC LIMIT 1;
   ```
   `mixed_timeframe_params` must be a JSON object with `timeframe_groups` (two entries) and `inter_group_logic: "AND"`. `conditions` must be null or `{}`.

2. **Old-format alert still evaluates correctly.**
   Identify an existing alert with `mixed_timeframe_params IS NULL`. Trigger the scheduler job for its exchange/timeframe. Confirm in the audit log that it evaluates and triggers as before. The existing `conditions` path must remain fully functional.

3. **Mixed-timeframe alert triggers correctly.**
   After creating a daily+weekly alert from step 1, run the scheduler for that alert's exchange+primary timeframe. Inspect the audit log. The alert should appear with `evaluation_type = "daily"` (the primary timeframe, NOT `"mixed_timeframe"`) AND `is_mixed_timeframe = true`. If conditions are met, it triggers. Confirm the Discord embed (if enabled) shows conditions from both groups, each prefixed with its timeframe (e.g. `[1d] RSI(14)[-1] > 30` and `[1wk] Close[-1] > sma(50)[-1]`).

4. **Migration script preview.**
   Run `go run ./apps/scheduler/cmd/migrate-alerts/` and inspect the output. The `total` count should match the result of:
   ```sql
   SELECT COUNT(*) FROM alerts
   WHERE (mixed_timeframe_params IS NULL
          OR mixed_timeframe_params::jsonb = 'null'::jsonb
          OR mixed_timeframe_params::jsonb = '{}'::jsonb)
     AND (is_ratio IS NULL OR is_ratio = FALSE);
   ```
   No DB rows should change. `mode = dry-run`, `backup_table = (none)`.

5. **Migration script execution.**
   Run `go run ./apps/scheduler/cmd/migrate-alerts/ --execute --backup` (the `--backup` flag is mandatory with `--execute`). Re-query using the same predicate:
   ```sql
   SELECT COUNT(*) FROM alerts
   WHERE (mixed_timeframe_params IS NULL
          OR mixed_timeframe_params::jsonb = 'null'::jsonb
          OR mixed_timeframe_params::jsonb = '{}'::jsonb)
     AND (is_ratio IS NULL OR is_ratio = FALSE);
   ```
   Count should equal `skipped_indexed + skipped_no_conds + errors` from the script summary — i.e. zero successful candidates remain. Re-run the scheduler and confirm migrated alerts still evaluate correctly via the new path (audit `is_mixed_timeframe = true`).

6. **Indexed-combinator alerts are NOT migrated.**
   Identify any alert with `combination_logic` containing a digit (e.g. `"1 AND 2"`). Confirm after migration that its `mixed_timeframe_params` is still NULL/null/{} and that it continues to evaluate via the legacy path.

7. **Ratio alerts are NOT migrated AND are rejected at runtime if mis-routed.**
   Identify any alert with `is_ratio = TRUE`. Confirm after migration that its `mixed_timeframe_params` is unchanged and it continues to evaluate via the legacy ratio path. As a separate test: manually `UPDATE` a test ratio alert to set `mixed_timeframe_params` to a valid struct, run the scheduler, and confirm the audit row contains the error message `"mixed-timeframe evaluation does not support ratio alerts"` and the alert does NOT trigger.

8. **Audit column backfill.**
   After the schema migration adding `alert_audits.is_mixed_timeframe`, run:
   ```sql
   SELECT COUNT(*) FROM alert_audits WHERE is_mixed_timeframe IS NULL;
   ```
   Result MUST be 0. All historical rows are backfilled to `false`.

9. **Backup table integrity.**
   After `go run ./apps/scheduler/cmd/migrate-alerts/ --execute --backup`, confirm:
   ```sql
   SELECT COUNT(*) FROM alert_conditions_backup_<UTC_TIMESTAMP>;
   ```
   equals the `migrated` count from the script summary. Spot-check a row: its `conditions` column matches the pre-migration JSON of the corresponding alert. Verify the revert statement printed in the summary runs successfully against a single test alert (then re-apply by re-running the migration if needed).

## Traceability

- Feature spec: `08-spec-mixed-timeframe-alerts.md`
- Task breakdown: `08-tasks-mixed-timeframe-alerts.md`
- Questions and decisions: `08-questions-1-mixed-timeframe-alerts.md`
- Per-task evidence: `08-proofs/08-task-NN-proofs.md`
- Upstream specs: none (this is self-contained; no upstream spec owns the `mixed_timeframe_params` contract).
- Parent epic: none.

## Definition of done

- [ ] AC 1: `MixedTimeframeParams`, `TimeframeGroup`, `ParseMixedTimeframeParams`, `HasMixedTimeframeGroups`, `EvaluateAlertMixed` all exist in `alert/evaluator.go`; `go test ./alert/...` passes including AND/OR inter-group tests and the `HasMixedTimeframeGroups` table-driven test covering `nil`, `[]byte("null")`, `[]byte("{}")`, and a populated struct.
- [ ] AC 2: `PreWarmCache` loads secondary timeframe OHLCV data using `secondaryLookback`-derived per-TF sinceDate; `go build ./alert/...` exits 0.
- [ ] AC 3: `checkSingleAlert` routes via `HasMixedTimeframeGroups` (NOT `len > 0`); audit row sets `IsMixedTimeframe = true` while `EvaluationType` stays the normalized primary timeframe; `go build ./apps/scheduler/...` exits 0.
- [ ] AC 4: `dispatchTriggered` falls back to `mixed_timeframe_params` conditions for the Discord embed when `conditions` is empty, prefixed with the per-group timeframe (`[1d]`, `[1wk]`, etc.).
- [ ] AC 5: `AlertTimeframeGroupsSection` renders correctly; form submission populates `mixedTimeframeParams`; submit is blocked when `enableMixedTimeframe` is true with zero groups or any empty group; `pnpm typecheck` exits 0.
- [ ] AC 6: Migration script dry-runs cleanly; `--execute` requires `--backup` (fatals otherwise); creates a `alert_conditions_backup_<UTC_TIMESTAMP>` sidecar and inserts pre-migration state per row before each UPDATE; filters on `(IS NULL OR = null OR = {}) AND is_ratio = false`; preserves object-form groups; refuses alerts with indexed combinators; reports `mode / backup_table / total / migrated / skipped_indexed / skipped_no_conds / errors / ratio_excluded` and the revert SQL; `go build` exits 0.
- [ ] AC 7: `checkSingleAlert` rejects ratio alerts that reach the mixed-timeframe path with the explicit error `"mixed-timeframe evaluation does not support ratio alerts"`; audit row records the error; no trigger fires. (Belt-and-suspenders with the migration's `is_ratio = false` filter.)
- [ ] AC 8: `alert_audits.is_mixed_timeframe BOOLEAN NOT NULL DEFAULT FALSE` column exists; all historical rows backfilled to `FALSE`; sqlc bindings regenerated; existing audit queries still pass.
- [ ] AC 9: `go build ./...`, `go test ./alert/...`, `pnpm typecheck`, `pnpm lint` all exit 0.
- [ ] Proof artifacts contain real command output, not placeholders.
