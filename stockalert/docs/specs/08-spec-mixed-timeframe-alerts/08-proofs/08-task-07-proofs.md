---
# Proofs: Task 07 — Validate and capture proof artifacts
---

## Evidence

### `go build ./alert/...` (exit 0)

```
Exit code: 0
```

### `go build ./apps/scheduler/...` (exit 0)

```
Exit code: 0
```

### `go build ./apps/scheduler/cmd/migrate-alerts/...` (exit 0)

```
Exit code: 0
```

### `go test ./alert/... -v` (exit 0, all 9 test cases pass)

```
=== RUN   TestEvaluateAlertMixed_AND
--- PASS: TestEvaluateAlertMixed_AND (0.00s)
=== RUN   TestEvaluateAlertMixed_OR
--- PASS: TestEvaluateAlertMixed_OR (0.00s)
=== RUN   TestEvaluateAlertMixed_MissingData
--- PASS: TestEvaluateAlertMixed_MissingData (0.00s)
=== RUN   TestHasMixedTimeframeGroups
=== RUN   TestHasMixedTimeframeGroups/nil_input
=== RUN   TestHasMixedTimeframeGroups/empty_slice
=== RUN   TestHasMixedTimeframeGroups/whitespace_only
=== RUN   TestHasMixedTimeframeGroups/json_null
=== RUN   TestHasMixedTimeframeGroups/empty_object
=== RUN   TestHasMixedTimeframeGroups/empty_groups_array
=== RUN   TestHasMixedTimeframeGroups/populated_groups
--- PASS: TestHasMixedTimeframeGroups (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/nil_input (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_slice (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/whitespace_only (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/json_null (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_object (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_groups_array (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/populated_groups (0.00s)
=== RUN   TestParseMixedTimeframeParams_Empty
--- PASS: TestParseMixedTimeframeParams_Empty (0.00s)
=== RUN   TestExtractConditions_condition1Format
--- PASS: TestExtractConditions_condition1Format (0.00s)
PASS
ok  	stockalert/alert	(cached)
```

### `npx tsc --noEmit` from `apps/ui/web/` (exit 0)

```
Exit code: 0
```

### ESLint on spec-08 modified files (exit 0)

```
npx eslint AlertTimeframeGroupsSection.tsx AddAlertForm.tsx add-alert.ts alert-actions.ts
Exit code: 0
```

### Migration dry-run output

```
=== migrate-alerts summary ===
mode             = dry-run
backup_table     = (none)
total            = 9855   (rows matched by selection filter)
migrated         = 9855   (would_migrate in dry-run / actually-wrote in --execute)
skipped_indexed  = 0
skipped_no_conds = 0
errors           = 0   (parse / marshal / backup / update failures)
ratio_excluded   = 0   (informational; is_ratio=true rows matching bucket filter)
```

### Migration `--execute --backup` output

```
=== migrate-alerts summary ===
mode             = execute
backup_table     = alert_conditions_backup_20260525t024559z
total            = 9855   (rows matched by selection filter)
migrated         = 9855   (would_migrate in dry-run / actually-wrote in --execute)
skipped_indexed  = 0
skipped_no_conds = 0
errors           = 0   (parse / marshal / backup / update failures)
ratio_excluded   = 0   (informational; is_ratio=true rows matching bucket filter)
```
