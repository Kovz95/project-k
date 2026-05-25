---
# Proofs: Task 06 — Migration script
---

## Evidence

### `go build ./apps/scheduler/cmd/migrate-alerts/...` (exit 0)

```
Exit code: 0
```

### Dry-run output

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

### `--execute --backup` output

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

To revert:
  UPDATE alerts SET mixed_timeframe_params = NULL
    FROM alert_conditions_backup_20260525t024559z b
   WHERE alerts.alert_id = b.alert_id;
```
