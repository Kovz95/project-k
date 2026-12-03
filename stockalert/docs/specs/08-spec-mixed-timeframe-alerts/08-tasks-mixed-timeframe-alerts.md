---
# Tasks: Mixed-Timeframe Alerts (08)
---

## Task 01 — Define Go types, `EvaluateAlertMixed`, and `HasMixedTimeframeGroups` in `alert/evaluator.go`

- In `alert/evaluator.go`, add:
  ```go
  type TimeframeGroup struct {
      Timeframe        string   `json:"timeframe"`
      CombinationLogic string   `json:"combination_logic"`
      Conditions       []string `json:"conditions"`
  }

  type MixedTimeframeParams struct {
      TimeframeGroups []TimeframeGroup `json:"timeframe_groups"`
      InterGroupLogic string           `json:"inter_group_logic"`
  }
  ```
- Add `ParseMixedTimeframeParams(raw []byte) (*MixedTimeframeParams, error)`:
  - Trim whitespace. If the result is `nil`, empty, `"null"`, or `"{}"` → return `(nil, nil)`.
  - Otherwise `json.Unmarshal` into `*MixedTimeframeParams`. Return parsed value and any unmarshal error.
- Add `HasMixedTimeframeGroups(raw []byte) bool` — the canonical routing predicate used everywhere (checker, Discord fallback, future call sites):
  ```go
  func HasMixedTimeframeGroups(raw []byte) bool {
      p, err := ParseMixedTimeframeParams(raw)
      if err != nil || p == nil {
          return false
      }
      return len(p.TimeframeGroups) > 0
  }
  ```
  Do NOT use `len(raw) > 0` anywhere — bytes can legitimately be `"null"` (4) or `"{}"` (2) from a `structpb.Struct` round-trip via the gRPC handler.
- Add `EvaluateAlertMixed(dataMap map[string]*indicator.OHLCV, params *MixedTimeframeParams, ticker string) (bool, error)`:
  - Defensive nil-guards: if `params == nil` or `len(params.TimeframeGroups) == 0`, return `(false, nil)`.
  - Resolve `interLogic := strings.ToUpper(strings.TrimSpace(params.InterGroupLogic))` once, defaulting to `"AND"` when empty.
  - For each group in `params.TimeframeGroups`:
    - Resolve `tfKey := NormalizeTimeframe(group.Timeframe)`.
    - Look up `dataMap[tfKey]`; return `(false, fmt.Errorf("no price data for timeframe %q", group.Timeframe))` if nil or zero-length.
    - Resolve `cl := group.CombinationLogic`; default to `"AND"` if `strings.TrimSpace(cl) == ""`.
    - Call `groupResult, gerr := e.exprEval.EvalConditionList(data, group.Conditions, cl, ctx)`; propagate `gerr` if non-nil.
    - **Inter-group short-circuit** (inside the loop, applies between groups — not within a group): if `interLogic == "AND"` and `groupResult == false`, return `(false, nil)`. If `interLogic == "OR"` and `groupResult == true`, return `(true, nil)`.
  - After the loop completes without short-circuiting: return `(true, nil)` for `"AND"` (all groups passed), or `(false, nil)` for `"OR"` (no group passed).
- Write tests in `alert/evaluator_test.go`:
  - `TestEvaluateAlertMixed_AND`: two groups both true → triggered; first group false → not triggered.
  - `TestEvaluateAlertMixed_OR`: first group true, second false → triggered.
  - `TestEvaluateAlertMixed_MissingData`: requested timeframe absent from `dataMap` → returns error containing `"no price data for timeframe"`.
  - `TestHasMixedTimeframeGroups`: table-driven over `nil`, `[]byte{}`, `[]byte("   ")`, `[]byte("null")`, `[]byte("{}")`, `[]byte("{\"timeframe_groups\":[]}")`, and a populated struct. Only the last returns true.
  - `TestParseMixedTimeframeParams_Empty`: each of the empty-equivalent inputs returns `(nil, nil)`.
  - Use synthetic `*indicator.OHLCV` data (simple Close series) to keep tests self-contained.

**Proof:** 08-proofs/08-task-01-proofs.md

---

## Task 02 — Extend `PreWarmCache` in `alert/checker.go` for secondary timeframes

- In `alert/checker.go`, add a private helper next to `PreWarmCache`:
  ```go
  // secondaryLookback returns an appropriate `sinceDate` for a secondary
  // timeframe pre-warm. The caller's sinceDate is sized for the primary
  // timeframe only; weekly indicators need years of history, hourly needs
  // weeks. Returning here keeps the policy in one place.
  func secondaryLookback(tf string) time.Time {
      now := time.Now().UTC()
      switch tf {
      case "weekly":
          return now.AddDate(-5, 0, 0)   // ~5 years for sma(200) on weekly
      case "hourly":
          return now.AddDate(0, 0, -60)  // ~60 days
      default: // "daily"
          return now.AddDate(0, 0, -750) // matches FMP max
      }
  }
  ```
- After the existing primary-timeframe batch load in `PreWarmCache`, add a second pass:
  1. Iterate `alerts`. For each alert where `HasMixedTimeframeGroups(a.MixedTimeframeParams)` is true, call `ParseMixedTimeframeParams`. If parse fails, `log.Printf("alert/checker: skipping secondary-TF prewarm for alert %s: parse error: %v", uuidStr(a.AlertID), err)` and continue.
  2. Build `secondaryByTF map[string]map[string]bool` — normalized secondary TF (`"daily"`/`"weekly"`/`"hourly"`) → set of tickers needing that TF. **Exclude the job's `normalizedTF`** (the primary pass already loaded those). Use `alertTickers(a)` to enumerate tickers (handles ratio if any leak through).
  3. For each entry in `secondaryByTF`:
     - Collect tickers as a sorted slice (deterministic ordering for cache testability).
     - Skip if empty.
     - `sinceDate := secondaryLookback(tf)`.
     - Run the appropriate batch query (`GetDailyPricesBatch`, `GetWeeklyPricesBatch`, `GetHourlyPricesBatch`) and call the matching `cache{Daily,Weekly,Hourly}Rows` helper.
     - On query error: `log.Printf("alert/checker: failed secondary prewarm for %s: %v", tf, err)` and continue to the next TF — do NOT return an error from `PreWarmCache`, since failing to load weekly data should not block the primary daily evaluation.
  4. After the loop, log `"alert/checker: secondary-TF prewarm complete: <comma-joined tf:n_tickers pairs>"`.
- The primary-timeframe pre-warming loop is unchanged. The function signature is unchanged.
- Add a test `TestPreWarmCache_SecondaryTimeframes` in `alert/checker_test.go` (or extend existing test file): construct a fake `db.Queries` (or use the in-memory shim if one exists) with a daily-job alert that has a weekly group; verify `cache.Get(ticker, "weekly")` returns non-nil after `PreWarmCache` returns.

**Proof:** 08-proofs/08-task-02-proofs.md

---

## Task 03 — Branch `checkSingleAlert` on `mixed_timeframe_params` in `alert/checker.go`

### Audit struct changes (do this first)

- In `alert/checker.go`, add a new field to `DeferredAudit`:
  ```go
  IsMixedTimeframe bool
  ```
- In `flushAudits`, pass it through to `db.CopyAlertAuditsParams` as `pgtype.Bool{Bool: a.IsMixedTimeframe, Valid: true}`.
- Add a new migration in `database/sql/migrations/` (next available number) that:
  1. Adds the column: `ALTER TABLE alert_audits ADD COLUMN is_mixed_timeframe BOOLEAN NOT NULL DEFAULT FALSE;`
  2. The `DEFAULT FALSE` clause causes Postgres to backfill all existing rows to `false` in the same statement — explicit backfill is automatic for this DDL. Verify by `SELECT COUNT(*) FROM alert_audits WHERE is_mixed_timeframe IS NULL` returning 0 after the migration.
  3. If the table is large enough that `ALTER TABLE ... ADD COLUMN ... DEFAULT FALSE` causes a long lock, fall back to: (a) `ADD COLUMN ... DEFAULT FALSE NULL`, (b) `UPDATE` in batches, (c) `ALTER COLUMN ... SET NOT NULL`. Document which path was used in the migration file's header comment.
- Update the `CopyAlertAudits` query in `database/sql/queries/` to include `is_mixed_timeframe`. Regenerate sqlc bindings (`sqlc generate`) so `CopyAlertAuditsParams` has the field.
- **Important:** `audit.EvaluationType` MUST continue to hold the normalized primary timeframe (`normalizedTF`) — do NOT change it to `"mixed_timeframe"`. Dashboards filter audits by `EvaluationType` to bucket by timeframe; overloading it breaks those queries silently.

### Routing in `checkSingleAlert`

- Replace the current single-path block:
  ```go
  data, ok := ch.cache.Get(ticker, normalizedTF)
  if !ok || data == nil || data.Len() == 0 {
      audit.ErrorMessage = "no price data available"
      result.Error = fmt.Errorf("no price data for %s (%s)", ticker, normalizedTF)
      return result
  }

  audit.PriceDataPulled = true
  audit.PriceDataSource = "cache"
  audit.CacheHit = true

  combinationLogic := textStr(alert.CombinationLogic)
  triggered, err := ch.evaluator.EvaluateAlert(data, alert.Conditions, combinationLogic, ticker)
  ```
  with:
  ```go
  var (
      triggered bool
      err       error
  )

  if HasMixedTimeframeGroups(alert.MixedTimeframeParams) {
      // Defensive guard: ratio alerts are unsupported on this path.
      // The migration excludes them, but a UI regression or direct DB insert
      // could still land us here. Reject loudly rather than silently
      // evaluating only ticker1.
      if alert.IsRatio.Bool && alert.IsRatio.Valid {
          err := fmt.Errorf("mixed-timeframe evaluation does not support ratio alerts")
          audit.ErrorMessage = err.Error()
          result.Error = err
          return result
      }

      audit.IsMixedTimeframe = true

      params, perr := ParseMixedTimeframeParams(alert.MixedTimeframeParams)
      if perr != nil {
          audit.ErrorMessage = fmt.Sprintf("parse mixed_timeframe_params: %v", perr)
          result.Error = perr
          return result
      }

      dataMap := make(map[string]*indicator.OHLCV, len(params.TimeframeGroups))
      for _, g := range params.TimeframeGroups {
          tfKey := NormalizeTimeframe(g.Timeframe)
          if _, already := dataMap[tfKey]; already {
              continue
          }
          d, ok := ch.cache.Get(ticker, tfKey)
          if !ok || d == nil || d.Len() == 0 {
              audit.ErrorMessage = fmt.Sprintf("no price data for %s (%s)", ticker, tfKey)
              result.Error = fmt.Errorf("no price data for %s (%s)", ticker, tfKey)
              return result
          }
          dataMap[tfKey] = d
      }

      audit.PriceDataPulled = true
      audit.PriceDataSource = "cache"
      audit.CacheHit = true

      triggered, err = ch.evaluator.EvaluateAlertMixed(dataMap, params, ticker)
  } else {
      data, ok := ch.cache.Get(ticker, normalizedTF)
      if !ok || data == nil || data.Len() == 0 {
          audit.ErrorMessage = "no price data available"
          result.Error = fmt.Errorf("no price data for %s (%s)", ticker, normalizedTF)
          return result
      }

      audit.PriceDataPulled = true
      audit.PriceDataSource = "cache"
      audit.CacheHit = true

      combinationLogic := textStr(alert.CombinationLogic)
      triggered, err = ch.evaluator.EvaluateAlert(data, alert.Conditions, combinationLogic, ticker)
  }

  audit.ConditionsEvaluated = true
  ```
- All downstream audit / deferred-trigger / error logic (`if err != nil { ... }`, `audit.AlertTriggered = triggered`, deferred-trigger push) is unchanged — it follows this block exactly as today.

**Proof:** 08-proofs/08-task-03-proofs.md

---

## Task 04 — Discord embed condition fallback in `handler/common.go`

- In `dispatchTriggered`, the existing block is:
  ```go
  conditions := []string{}
  if result.Triggered {
      if parsed, err := alert.ExtractConditions(a.Conditions); err == nil && len(parsed) > 0 {
          conditions = parsed
      } else {
          conditions = []string{"Conditions met"}
      }
  }
  ```
- Replace with:
  ```go
  conditions := []string{}
  if result.Triggered {
      if parsed, err := alert.ExtractConditions(a.Conditions); err == nil && len(parsed) > 0 {
          conditions = parsed
      } else if alert.HasMixedTimeframeGroups(a.MixedTimeframeParams) {
          if params, perr := alert.ParseMixedTimeframeParams(a.MixedTimeframeParams); perr == nil && params != nil {
              for _, g := range params.TimeframeGroups {
                  tf := g.Timeframe
                  if tf == "" {
                      tf = "?"
                  }
                  for _, c := range g.Conditions {
                      conditions = append(conditions, fmt.Sprintf("[%s] %s", tf, c))
                  }
              }
          }
      }
      if len(conditions) == 0 {
          conditions = []string{"Conditions met"}
      }
  }
  ```
- Use the alert's `HasMixedTimeframeGroups` predicate, NOT `len(a.MixedTimeframeParams) > 0` — see Task 01.
- The timeframe prefix uses the value as stored in the JSON (e.g. `"[1d]"`, `"[1wk]"`, `"[hourly]"`). It is NOT normalized; the goal is to show the user the value as they authored it.
- Add `"fmt"` import if not already present in `common.go`.
- No other changes to `dispatchTriggered`.

**Proof:** 08-proofs/08-task-04-proofs.md

---

## Task 05 — Next.js: types, store, `AlertTimeframeGroupsSection`, form wiring

### `app/alerts/add/_components/types.ts`

- Add:
  ```typescript
  export interface TimeframeGroup {
    id: string;
    timeframe: string;
    combinationLogic: "AND" | "OR";
    conditions: ConditionEntry[];
  }
  ```
- Add to `AddAlertFormState`:
  ```typescript
  timeframeGroups: TimeframeGroup[];
  interGroupLogic: "AND" | "OR";
  ```
- Add `buildMixedTimeframeParams(groups: TimeframeGroup[], interGroupLogic: "AND" | "OR"): Record<string, unknown>` — serializes each group's `conditions` via existing `conditionEntryToExpression()`, returns the `{ timeframe_groups, inter_group_logic }` shape.

### `lib/store/add-alert.ts`

- Add:
  ```typescript
  export const timeframeGroupsAtom = atom<TimeframeGroup[]>([]);
  export const interGroupLogicAtom = atom<"AND" | "OR">("AND");
  ```

### New: `app/alerts/add/_components/AlertTimeframeGroupsSection.tsx`

- `"use client"` component.
- Reads `timeframeGroupsAtom`, `interGroupLogicAtom`, `addAlertEnableMixedTimeframeAtom`.
- Renders nothing (returns null) when `enableMixedTimeframe` is false.
- When true, renders:
  - Inter-group logic (AND/OR) selector, shown only when `groups.length >= 2`.
  - One card per group containing: timeframe `<Select>` (values from `TIMEFRAMES`), existing `<ConditionBuilder>` wired to that group's `conditions`, intra-group AND/OR toggle, remove-group button.
  - "Add Timeframe Group" `<Button>` that appends `{ id: crypto.randomUUID(), timeframe: "1d", combinationLogic: "AND", conditions: [] }`.
- Uses shadcn/ui `Card`, `Select`, `Button`, `Separator`; no new primitives.

### `app/alerts/add/_components/AddAlertForm.tsx`

- In `handleSubmit`, read `timeframeGroups` and `interGroupLogic` from the store using `store.get(...)`.
- **Client-side validation guard.** Before building the payload, if `enableMixedTimeframe === true`:
  - If `timeframeGroups.length === 0`, surface an inline error ("Add at least one timeframe group") and `return` without submitting.
  - If any group has `conditions.length === 0`, surface an inline error ("Each timeframe group needs at least one condition") and `return` without submitting.
  - The submit button itself SHOULD be `disabled` when either of these conditions is true so the user sees the problem before they click. The runtime guard above is the second line of defense.
  - No server-side enforcement is added; the gRPC handler does not need changes for this.
- If `enableMixedTimeframe && timeframeGroups.length > 0` (and validation passes):
  - Call `buildMixedTimeframeParams(timeframeGroups, interGroupLogic)` and pass as `mixedTimeframeParams` in the payload.
  - Pass `conditions` as `undefined` / omit it.
- Else: existing behavior unchanged.
- Render `<AlertTimeframeGroupsSection />` below the existing `TimeframeOptionsCard`.

### `actions/alert-actions.ts`

- Confirm (or add) `mixedTimeframeParams?: unknown` to `CreateAlertInput`.
- Confirm the field is forwarded to `alertClient.createAlert(data as CreateAlertRequest)` — the gRPC handler already maps it to the proto field.

**Proof:** 08-proofs/08-task-05-proofs.md

---

## Task 06 — Migration script `apps/scheduler/cmd/migrate-alerts/main.go`

- New package `main` at `apps/scheduler/cmd/migrate-alerts/main.go`.
- Follows the pattern of `cmd/listqueue/main.go`: connect to PostgreSQL via `DATABASE_URL`, parse flags, iterate results, print summary.
- Flags:
  - `--execute` (bool, default false) — apply writes; without it, dry-run only.
  - `--backup` (bool, default false) — create a sidecar backup table of pre-migration state. **Required when `--execute` is set**; the script must `log.Fatal` with a clear message if `--execute` is true and `--backup` is false. Allowed in dry-run mode too (creates an empty placeholder table; useful for testing the backup path without touching `alerts`).
  - `--limit` (int, default 0 = no limit) — cap how many alerts to process per run; useful for staged rollout.

### Selection query

- **Do NOT** use `WHERE mixed_timeframe_params IS NULL` alone. The gRPC handler calls `structToJSON(req.GetMixedTimeframeParams())` for every alert, which produces a non-NULL byte slice (likely `null` or `{}`) even when the request did not include the field. Result: `IS NULL` skips almost every alert created via gRPC.
- Use:
  ```sql
  SELECT alert_id, ticker, conditions, combination_logic, timeframe, is_ratio
  FROM alerts
  WHERE (mixed_timeframe_params IS NULL
         OR mixed_timeframe_params::jsonb = 'null'::jsonb
         OR mixed_timeframe_params::jsonb = '{}'::jsonb)
    AND (is_ratio IS NULL OR is_ratio = FALSE)
  ORDER BY created_at ASC
  ```
- Ratio alerts are explicitly excluded — they are out of scope for mixed-timeframe evaluation and would route to the new path with only ticker1's data available, causing silent miscompares.

### Per-row processing

For each row, run this pipeline. Each row ends in exactly one outcome that increments exactly one counter.

**Step A — Pre-gate: indexed-combinator check.**
If `combination_logic` (column) matches the regex `[0-9]`, the alert uses positional references like `"1 AND (2 OR 3)"`. Migration would re-order conditions and break the references. Log `alert_id` and the offending string. Outcome: `skipped_indexed` (+1). Continue to the next row.

**Step B — Form detection and per-group build.**
Inspect the `conditions` blob's first non-whitespace byte:

- If `{` → **object form** `{"condition_1": {"conditions": [...], "combination_logic": "AND"}, "condition_2": {...}}`. Unmarshal into `map[string]json.RawMessage`, iterate keys in sorted order, and for each key emit:
  ```go
  TimeframeGroup{
      Timeframe:        alertTimeframe, // from alerts.timeframe column, as-is
      CombinationLogic: group["combination_logic"].(string), // default "AND" if missing
      Conditions:       group["conditions"].([]string),
  }
  ```
  Before emitting each group, re-check the per-group `combination_logic` for digits — if any contains `[0-9]`, abort the whole alert with outcome `skipped_indexed` (+1) (Step A only checked the column; per-group strings can also use positional refs).

- Otherwise (string array, object array, nested array, single string) → **flat form**. Call `alert.ExtractConditions(conditions)`. Emit a single group:
  ```go
  TimeframeGroup{
      Timeframe:        alertTimeframe,
      CombinationLogic: alertCombinationLogic, // from alerts.combination_logic column
      Conditions:       extractedConditions,
  }
  ```

If unmarshal / extraction returns an error: log `alert_id` + error. Outcome: `errors` (+1). Continue.

**Step C — Empty-conditions check.**
After Step B, if the resulting `MixedTimeframeParams` has zero groups OR every group has `len(Conditions) == 0`: log `alert_id`. Outcome: `skipped_no_conds` (+1). Continue.

**Step D — Finalize and write.**
Set `InterGroupLogic = "AND"` on the `MixedTimeframeParams` (the only safe default for migrated alerts — source data has no inter-group concept). `json.Marshal` the struct. If marshal fails: outcome `errors` (+1).

Then in `--execute` mode, perform the backup INSERT then the alerts UPDATE (see "Write" below). On either failure: outcome `errors` (+1). On success: outcome `migrated` (+1).

In dry-run mode, "success" simply means "would-migrate" → outcome `migrated` (+1).

### Backup table (when `--backup` is set)

Before processing any alerts, create the sidecar table:

```sql
CREATE TABLE alert_conditions_backup_<UTC_TIMESTAMP> (
    alert_id          UUID PRIMARY KEY,
    conditions        JSONB,
    combination_logic TEXT,
    timeframe         TEXT,
    is_ratio          BOOLEAN,
    created_at        TIMESTAMPTZ,
    backed_up_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

The `<UTC_TIMESTAMP>` is generated at script start as `time.Now().UTC().Format("20060102T150405Z")` (e.g. `20260523T140530Z`). Store the full table name in a local variable so the summary can print it.

Before each successful `UPDATE` to `alerts` in `--execute` mode, `INSERT INTO <backup_table> (alert_id, conditions, combination_logic, timeframe, is_ratio, created_at) VALUES (...)`. If the INSERT fails, ABORT that row (do NOT update `alerts`) and count as `errors`.

In dry-run mode with `--backup`, the table is created but no rows are inserted — it remains an empty placeholder. This validates DDL permissions without touching `alerts`.

A revert is then a single statement (printed at the end of the summary for operator convenience):
```sql
UPDATE alerts
   SET mixed_timeframe_params = NULL
  FROM <backup_table> b
 WHERE alerts.alert_id = b.alert_id;
```

### Write

- Dry-run (default): print `[<bucket>] alert_id=<...> ticker=<...> tf=<...> n_groups=<...>` and the JSON; do not write to `alerts` (the backup table, if `--backup` set, is still created empty).
- `--execute` (requires `--backup`): for each row, in this order:
  1. `INSERT INTO <backup_table> ...` (per-row, own implicit txn).
  2. `UPDATE alerts SET mixed_timeframe_params = $1 WHERE alert_id = $2`.
  3. If either fails, count as `errors`, log alert_id and the error, continue to the next row. Do NOT abort the whole run on a single failure.
- Do NOT clear `conditions`.

### Summary

Print a final block:
```
=== migrate-alerts summary ===
mode             = dry-run | execute
backup_table     = <name or "(none)">
total            = N   (rows matched by selection filter)
migrated         = N   (would_migrate in dry-run mode; actually-wrote in --execute mode)
skipped_indexed  = N
skipped_no_conds = N
errors           = N   (parse / marshal / backup / update failures)
ratio_excluded   = N   (informational; from a COUNT(*) of is_ratio=true alerts also matching the bucket filter)

To revert (only valid with --execute + --backup):
  UPDATE alerts SET mixed_timeframe_params = NULL
    FROM <backup_table> b
   WHERE alerts.alert_id = b.alert_id;
```

- `go build ./apps/scheduler/cmd/migrate-alerts/...` must exit 0.

**Proof:** 08-proofs/08-task-06-proofs.md

---

## Task 07 — Validate and capture proof artifacts

- From repo root:
  ```bash
  go build ./...
  go test ./alert/...
  ```
  Confirm both exit 0.
- From `apps/ui/web/`:
  ```bash
  pnpm typecheck
  pnpm lint
  ```
  Confirm both exit 0.
- Run migration dry-run against dev DB:
  ```bash
  go run ./apps/scheduler/cmd/migrate-alerts/
  ```
  Verify it prints `mode = dry-run`, `backup_table = (none)`, a non-zero `total`, and no DB errors.
- Verify the `--execute` guard:
  ```bash
  go run ./apps/scheduler/cmd/migrate-alerts/ --execute
  ```
  Must fail with a non-zero exit code and a message that `--backup` is required.
- Run the real migration against dev DB:
  ```bash
  go run ./apps/scheduler/cmd/migrate-alerts/ --execute --backup
  ```
  Verify the summary prints the backup table name and a non-zero `migrated`. Then verify the backup table:
  ```sql
  SELECT COUNT(*) FROM alert_conditions_backup_<UTC_TIMESTAMP>;
  ```
  matches the `migrated` count.
- Verify the ratio-alert guard end-to-end: temporarily `UPDATE alerts SET mixed_timeframe_params = '{"timeframe_groups":[{"timeframe":"1d","combination_logic":"AND","conditions":["Close[-1] > 0"]}],"inter_group_logic":"AND"}' WHERE alert_id = '<some-ratio-alert>'`, run the scheduler, and confirm the audit row has `error_message = "mixed-timeframe evaluation does not support ratio alerts"` and the alert did NOT trigger. Revert the test row afterwards.
- Manual end-to-end: open `/alerts/add`, check "Enable Mixed Timeframe Conditions", add two groups (e.g. daily RSI + weekly SMA), submit. Inspect the saved alert in the DB: `mixed_timeframe_params` is populated with two groups; `conditions` is null.
- Capture all command output in proof files.

**Proof:** 08-proofs/08-task-07-proofs.md
