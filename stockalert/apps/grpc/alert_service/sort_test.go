package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestSortFromListRequest(t *testing.T) {
	for _, k := range alertSortKeys {
		for _, desc := range []bool{false, true} {
			if got := sortFromListRequest(k, desc); got != (alertSort{by: k, desc: desc}) {
				t.Errorf("sortFromListRequest(%q, %v) = %+v", k, desc, got)
			}
		}
	}
	// Empty, unknown, wrong case or anything SQL-ish falls back to the default
	// order, and desc goes with it.
	for _, in := range []string{"", "NAME", "Last_Triggered", "created_at", "name;drop table alerts", " name"} {
		got := sortFromListRequest(in, true)
		if got != (alertSort{}) || !got.isDefault() {
			t.Errorf("sortFromListRequest(%q, true) = %+v, want the default", in, got)
		}
	}
	if (alertSort{by: "name"}).isDefault() {
		t.Error("a name sort is not the default")
	}
}

// queryBlock returns one sqlc query (from its "-- name:" line to the next).
func queryBlock(t *testing.T, sql, name string) string {
	t.Helper()
	start := strings.Index(sql, "-- name: "+name+" ")
	if start < 0 {
		t.Fatalf("query %s not found", name)
	}
	rest := sql[start+1:]
	if end := strings.Index(rest, "-- name: "); end >= 0 {
		rest = rest[:end]
	}
	return rest
}

// Every key the handler accepts has an ASC and a DESC entry in the
// SearchAlertsPaginated ORDER BY, the SQL has no key the handler would never
// send, and both paged queries end with the alert_id tie-breaker.
func TestAlertSortKeysMatchSQL(t *testing.T) {
	raw, err := os.ReadFile("../../../database/sql/queries/alert_queries.sql")
	if err != nil {
		t.Fatal(err)
	}
	sql := strings.ReplaceAll(string(raw), "\r\n", "\n")
	search := queryBlock(t, sql, "SearchAlertsPaginated")

	entry := regexp.MustCompile(`CASE WHEN sqlc\.arg\(sort_by\)::text = '([a-z_]+)'\s+AND (NOT )?sqlc\.arg\(sort_desc\)::bool\s+THEN .+ END (ASC|DESC) NULLS LAST,`)
	type dir struct {
		asc, desc int
	}
	found := map[string]*dir{}
	for _, m := range entry.FindAllStringSubmatch(search, -1) {
		key, notDesc, order := m[1], m[2] != "", m[3]
		if notDesc != (order == "ASC") {
			t.Errorf("sort key %q: %q entry is %s", key, map[bool]string{true: "NOT sort_desc", false: "sort_desc"}[notDesc], order)
		}
		d := found[key]
		if d == nil {
			d = &dir{}
			found[key] = d
		}
		if order == "ASC" {
			d.asc++
		} else {
			d.desc++
		}
	}
	for _, k := range alertSortKeys {
		if d := found[k]; d == nil || d.asc != 1 || d.desc != 1 {
			t.Errorf("sort key %q: want one ASC and one DESC entry in SearchAlertsPaginated, got %+v", k, d)
		}
		delete(found, k)
	}
	for k := range found {
		t.Errorf("SearchAlertsPaginated sorts on %q, which the handler never sends (add it to alertSortKeys)", k)
	}

	tail := regexp.MustCompile(`updated_at DESC, name ASC, alert_id ASC\s*\nLIMIT`)
	for _, name := range []string{"SearchAlertsPaginated", "ListAlertsPaginated"} {
		if !tail.MatchString(queryBlock(t, sql, name)) {
			t.Errorf("%s must end its ORDER BY with updated_at DESC, name ASC, alert_id ASC", name)
		}
	}
}

// The UI sends sort_by from ALERT_SORT_KEYS in reit-viz/client/src/stock-alerts/lib/alert-sort.ts
// (this test reads it, so it needs the whole repo checked out, as CI does).
// A key the handler doesn't know would silently fall back to the default
// order, so the two lists must be the same.
func TestAlertSortKeysMatchUI(t *testing.T) {
	raw, err := os.ReadFile("../../../../reit-viz/client/src/stock-alerts/lib/alert-sort.ts")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`(?s)export const ALERT_SORT_KEYS = \[(.*?)\] as const;`).FindStringSubmatch(string(raw))
	if m == nil {
		t.Fatal("ALERT_SORT_KEYS not found in alert-sort.ts")
	}
	var ui []string
	for _, q := range regexp.MustCompile(`"([^"]*)"`).FindAllStringSubmatch(m[1], -1) {
		ui = append(ui, q[1])
	}
	if strings.Join(ui, ",") != strings.Join(alertSortKeys, ",") {
		t.Errorf("UI ALERT_SORT_KEYS = %v, handler alertSortKeys = %v", ui, alertSortKeys)
	}
}
