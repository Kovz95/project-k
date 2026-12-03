// Package main migrates existing single-timeframe alerts to the mixed_timeframe_params format.
//
// Selection: alerts where mixed_timeframe_params is NULL, the JSON literal null, or the empty
// object {} (the gRPC handler writes a non-NULL byte slice for every alert even when the field
// is unset, so IS NULL alone skips most rows).
//
// Usage:
//
//	# Dry run (default — no writes to alerts):
//	DATABASE_URL=... go run ./apps/scheduler/cmd/migrate-alerts/
//
//	# Dry run + create empty backup table (validates DDL permissions):
//	DATABASE_URL=... go run ./apps/scheduler/cmd/migrate-alerts/ --backup
//
//	# Execute migration (--backup required):
//	DATABASE_URL=... go run ./apps/scheduler/cmd/migrate-alerts/ --execute --backup
//
//	# Limit rows per run:
//	DATABASE_URL=... go run ./apps/scheduler/cmd/migrate-alerts/ --execute --backup --limit 500
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/alert"
)

// row holds the data for one alert row from the selection query.
type row struct {
	AlertID          string
	Ticker           string
	Conditions       []byte
	CombinationLogic string
	Timeframe        string
}

// objectGroupEntry is one key in the object-form conditions blob.
type objectGroupEntry struct {
	Conditions       interface{} `json:"conditions"`
	CombinationLogic string      `json:"combination_logic"`
}

var digitRe = regexp.MustCompile(`[0-9]`)

func main() {
	execute := flag.Bool("execute", false, "apply writes (default: dry-run)")
	backup := flag.Bool("backup", false, "create backup table of pre-migration state")
	limit := flag.Int("limit", 0, "cap number of alerts to process (0 = no limit)")
	flag.Parse()

	if *execute && !*backup {
		log.Fatal("--execute requires --backup. Re-run with both flags to proceed.")
	}

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		log.Fatal("DATABASE_URL environment variable is required")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("connect: %v", err)
	}
	defer pool.Close()

	mode := "dry-run"
	if *execute {
		mode = "execute"
	}

	// Backup table name (always computed so we can print "(none)" consistently).
	timestamp := time.Now().UTC().Format("20060102t150405z")
	backupTable := ""
	if *backup {
		backupTable = "alert_conditions_backup_" + timestamp
		if err := createBackupTable(ctx, pool, backupTable); err != nil {
			log.Fatalf("create backup table %s: %v", backupTable, err)
		}
		fmt.Printf("backup table created: %s\n", backupTable)
	}

	// Informational: count ratio alerts that match the bucket but are excluded.
	var ratioExcluded int
	err = pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM alerts
		WHERE (mixed_timeframe_params IS NULL
		       OR mixed_timeframe_params::jsonb = 'null'::jsonb
		       OR mixed_timeframe_params::jsonb = '{}'::jsonb)
		  AND is_ratio = TRUE
	`).Scan(&ratioExcluded)
	if err != nil {
		log.Printf("warn: could not count ratio alerts: %v", err)
	}

	// Selection query: excludes ratio alerts and already-migrated rows.
	selectSQL := `
		SELECT alert_id::text, ticker, conditions, combination_logic, timeframe
		FROM alerts
		WHERE (mixed_timeframe_params IS NULL
		       OR mixed_timeframe_params::jsonb = 'null'::jsonb
		       OR mixed_timeframe_params::jsonb = '{}'::jsonb)
		  AND (is_ratio IS NULL OR is_ratio = FALSE)
		ORDER BY created_at ASC
	`
	if *limit > 0 {
		selectSQL += fmt.Sprintf(" LIMIT %d", *limit)
	}

	pgrows, err := pool.Query(ctx, selectSQL)
	if err != nil {
		log.Fatalf("selection query: %v", err)
	}
	var rows []row
	for pgrows.Next() {
		var r row
		var ticker, combLogic, timeframe *string
		if err := pgrows.Scan(&r.AlertID, &ticker, &r.Conditions, &combLogic, &timeframe); err != nil {
			log.Fatalf("scan row: %v", err)
		}
		if ticker != nil {
			r.Ticker = *ticker
		}
		if combLogic != nil {
			r.CombinationLogic = *combLogic
		}
		if timeframe != nil {
			r.Timeframe = *timeframe
		}
		rows = append(rows, r)
	}
	pgrows.Close()
	if err := pgrows.Err(); err != nil {
		log.Fatalf("row iteration: %v", err)
	}

	total := len(rows)
	var migrated, skippedIndexed, skippedNoConds, errors int

	for _, r := range rows {
		params, action, jsonBytes, err := processRow(r)
		if err != nil {
			fmt.Printf("[error] alert_id=%s ticker=%s: %v\n", r.AlertID, r.Ticker, err)
			errors++
			continue
		}
		if params == nil {
			// skipped counters already incremented inside processRow via return values
			// Re-check action to route counters correctly.
			switch action {
			case "skip-indexed-combinator":
				skippedIndexed++
			case "skip-no-conditions":
				skippedNoConds++
			default:
				skippedNoConds++
			}
			fmt.Printf("[%s] alert_id=%s ticker=%s tf=%s\n", action, r.AlertID, r.Ticker, r.Timeframe)
			continue
		}

		nGroups := len(params.TimeframeGroups)
		if *execute {
			if err := writeRow(ctx, pool, r, jsonBytes, backupTable); err != nil {
				fmt.Printf("[error] alert_id=%s ticker=%s write: %v\n", r.AlertID, r.Ticker, err)
				errors++
				continue
			}
			migrated++
			fmt.Printf("[%s] alert_id=%s ticker=%s tf=%s n_groups=%d\n", action, r.AlertID, r.Ticker, r.Timeframe, nGroups)
		} else {
			migrated++
			fmt.Printf("[%s] alert_id=%s ticker=%s tf=%s n_groups=%d json=%s\n",
				action, r.AlertID, r.Ticker, r.Timeframe, nGroups, string(jsonBytes))
		}
	}

	backupTableDisplay := "(none)"
	if backupTable != "" {
		backupTableDisplay = backupTable
	}

	fmt.Println()
	fmt.Println("=== migrate-alerts summary ===")
	fmt.Printf("mode             = %s\n", mode)
	fmt.Printf("backup_table     = %s\n", backupTableDisplay)
	fmt.Printf("total            = %d   (rows matched by selection filter)\n", total)
	fmt.Printf("migrated         = %d   (would_migrate in dry-run / actually-wrote in --execute)\n", migrated)
	fmt.Printf("skipped_indexed  = %d\n", skippedIndexed)
	fmt.Printf("skipped_no_conds = %d\n", skippedNoConds)
	fmt.Printf("errors           = %d   (parse / marshal / backup / update failures)\n", errors)
	fmt.Printf("ratio_excluded   = %d   (informational; is_ratio=true rows matching bucket filter)\n", ratioExcluded)

	if *execute && backupTable != "" {
		fmt.Println()
		fmt.Println("To revert:")
		fmt.Printf("  UPDATE alerts SET mixed_timeframe_params = NULL\n")
		fmt.Printf("    FROM %s b\n", backupTable)
		fmt.Printf("   WHERE alerts.alert_id = b.alert_id;\n")
	}
}

// processRow converts one DB row into a MixedTimeframeParams or returns a skip action.
// Returns (nil, action, nil, nil) for skipped rows; (params, action, jsonBytes, nil) for
// rows that should be migrated; (nil, "", nil, err) for hard errors.
func processRow(r row) (*alert.MixedTimeframeParams, string, []byte, error) {
	// Step A: indexed-combinator check on the column-level combination_logic.
	if digitRe.MatchString(r.CombinationLogic) {
		log.Printf("skip-indexed-combinator alert_id=%s combination_logic=%q", r.AlertID, r.CombinationLogic)
		return nil, "skip-indexed-combinator", nil, nil
	}

	// Step B: form detection.
	conds := strings.TrimSpace(string(r.Conditions))
	if conds == "" || conds == "null" {
		return nil, "skip-no-conditions", nil, nil
	}

	var groups []alert.TimeframeGroup
	action := "migrate-flat-form"

	if len(conds) > 0 && conds[0] == '{' {
		// Object form: {"condition_1": {"conditions": [...], "combination_logic": "AND"}, ...}
		action = "migrate-object-form"
		var obj map[string]json.RawMessage
		if err := json.Unmarshal([]byte(conds), &obj); err != nil {
			return nil, "", nil, fmt.Errorf("unmarshal object conditions: %w", err)
		}

		// Sort keys for deterministic ordering.
		keys := make([]string, 0, len(obj))
		for k := range obj {
			keys = append(keys, k)
		}
		sort.Strings(keys)

		for _, k := range keys {
			var entry objectGroupEntry
			if err := json.Unmarshal(obj[k], &entry); err != nil {
				return nil, "", nil, fmt.Errorf("unmarshal group %s: %w", k, err)
			}

			cl := entry.CombinationLogic
			if strings.TrimSpace(cl) == "" {
				cl = "AND"
			}
			// Per-group indexed-combinator check.
			if digitRe.MatchString(cl) {
				log.Printf("skip-indexed-combinator alert_id=%s group=%s combination_logic=%q", r.AlertID, k, cl)
				return nil, "skip-indexed-combinator", nil, nil
			}

			condStrs := extractCondStrings(entry.Conditions)
			groups = append(groups, alert.TimeframeGroup{
				Timeframe:        r.Timeframe,
				CombinationLogic: cl,
				Conditions:       condStrs,
			})
		}
	} else {
		// Flat form: string array, object array, or nested array.
		condStrs, err := alert.ExtractConditions(r.Conditions)
		if err != nil {
			return nil, "", nil, fmt.Errorf("extract conditions: %w", err)
		}
		cl := r.CombinationLogic
		if strings.TrimSpace(cl) == "" {
			cl = "AND"
		}
		groups = []alert.TimeframeGroup{
			{
				Timeframe:        r.Timeframe,
				CombinationLogic: cl,
				Conditions:       condStrs,
			},
		}
	}

	// Step C: empty-conditions check.
	hasAnyCond := false
	for _, g := range groups {
		if len(g.Conditions) > 0 {
			hasAnyCond = true
			break
		}
	}
	if len(groups) == 0 || !hasAnyCond {
		log.Printf("skip-no-conditions alert_id=%s", r.AlertID)
		return nil, "skip-no-conditions", nil, nil
	}

	// Step D: finalize.
	params := &alert.MixedTimeframeParams{
		TimeframeGroups: groups,
		InterGroupLogic: "AND",
	}
	jsonBytes, err := json.Marshal(params)
	if err != nil {
		return nil, "", nil, fmt.Errorf("marshal mixed_timeframe_params: %w", err)
	}

	return params, action, jsonBytes, nil
}

// extractCondStrings converts the raw interface{} from an object-form "conditions" field
// into a []string.
func extractCondStrings(v interface{}) []string {
	switch cv := v.(type) {
	case string:
		if cv != "" {
			return []string{cv}
		}
	case []interface{}:
		var out []string
		for _, item := range cv {
			if s, ok := item.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

// createBackupTable creates the sidecar backup table.
func createBackupTable(ctx context.Context, pool *pgxpool.Pool, tableName string) error {
	// Validate table name (no SQL injection via timestamp format).
	if !regexp.MustCompile(`^[a-z0-9_]+$`).MatchString(tableName) {
		return fmt.Errorf("invalid backup table name: %s", tableName)
	}
	_, err := pool.Exec(ctx, fmt.Sprintf(`
		CREATE TABLE %s (
			alert_id          UUID PRIMARY KEY,
			conditions        JSONB,
			combination_logic TEXT,
			timeframe         TEXT,
			is_ratio          BOOLEAN,
			created_at        TIMESTAMPTZ,
			backed_up_at      TIMESTAMPTZ NOT NULL DEFAULT now()
		)
	`, pgx.Identifier{tableName}.Sanitize()))
	return err
}

// writeRow backs up then updates a single alert row.
func writeRow(ctx context.Context, pool *pgxpool.Pool, r row, jsonBytes []byte, backupTable string) error {
	// Step 1: backup INSERT.
	backupSQL := fmt.Sprintf(`
		INSERT INTO %s (alert_id, conditions, combination_logic, timeframe, is_ratio, created_at)
		SELECT alert_id, conditions, combination_logic, timeframe, is_ratio, created_at
		  FROM alerts
		 WHERE alert_id::text = $1
	`, pgx.Identifier{backupTable}.Sanitize())
	if _, err := pool.Exec(ctx, backupSQL, r.AlertID); err != nil {
		return fmt.Errorf("backup INSERT: %w", err)
	}

	// Step 2: UPDATE alerts.
	updateSQL := `UPDATE alerts SET mixed_timeframe_params = $1 WHERE alert_id::text = $2`
	if _, err := pool.Exec(ctx, updateSQL, jsonBytes, r.AlertID); err != nil {
		return fmt.Errorf("UPDATE alerts: %w", err)
	}
	return nil
}
