package main

import (
	"context"
	"os"
	"reflect"
	"sort"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/database"
	db "stockalert/database/generated"
	alertv1 "stockalert/gen/go/alert/v1"
)

func TestPausedFilterOf(t *testing.T) {
	for in, want := range map[string]string{"paused": "paused", " Paused ": "paused", "RUNNING": "running", "": "", "active": "", "off": ""} {
		if got := pausedFilterOf(in); got != want {
			t.Errorf("pausedFilterOf(%q) = %q, want %q: an unknown word must never hide alerts", in, got, want)
		}
	}
}

func TestPauseIDs(t *testing.T) {
	a, b := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	uuids, asked, err := pauseIDs([]string{b, a, b, "22222222-2222-4222-8222-222222222222"})
	if err != nil {
		t.Fatal(err)
	}
	if len(uuids) != 2 || !reflect.DeepEqual(asked, []string{b, a}) {
		t.Errorf("each id once, in the order asked: got %v (%d uuids)", asked, len(uuids))
	}
	if _, _, err := pauseIDs([]string{a, "not-an-id"}); err == nil {
		t.Error("an id that isn't a UUID must refuse the whole call")
	}
	if got := missingIDs([]string{b, a, "x"}, []string{a}); !reflect.DeepEqual(got, []string{b, "x"}) {
		t.Errorf("missingIDs = %v", got)
	}
	if got := missingIDs([]string{a}, []string{a}); got != nil {
		t.Errorf("nothing missing = %v, want nil", got)
	}
}

// TestAlertPauseIntegration drives the pause (migration 034) through a real
// Postgres: SetAlertsPaused's counts and not_found, the checker's alert query
// leaving a paused alert out while the hourly-prices query keeps it, the list
// filter, the dashboard's counts, an edit leaving the pause alone, and the
// resume. It runs only when LISTS_TEST_DATABASE_URL is set (stockalert-ci.yml
// sets it to its throwaway database). It removes what it writes.
func TestAlertPauseIntegration(t *testing.T) {
	dsn := os.Getenv("LISTS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("LISTS_TEST_DATABASE_URL not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := database.RunMigrations(ctx, pool); err != nil {
		t.Fatalf("migrations: %v", err)
	}

	const exchange = "PAUSE_TEST_EXCHANGE"
	ids := []string{
		"aaaaaaaa-0000-4000-8000-000000000001",
		"aaaaaaaa-0000-4000-8000-000000000002",
		"aaaaaaaa-0000-4000-8000-000000000003",
	}
	const unknown = "aaaaaaaa-0000-4000-8000-00000000ffff"
	clean := func() {
		if _, err := pool.Exec(context.WithoutCancel(ctx), `DELETE FROM alerts WHERE exchange = $1`, exchange); err != nil {
			t.Errorf("cleanup: %v", err)
		}
	}
	clean()
	t.Cleanup(clean)
	for i, id := range ids {
		if _, err := pool.Exec(ctx, `
			INSERT INTO alerts (alert_id, name, ticker, conditions, combination_logic, timeframe, exchange, is_ratio)
			VALUES ($1, $2, $3, '{}'::jsonb, 'AND', 'daily', $4, false)`,
			id, "pause test "+string(rune('A'+i)), "PZT"+string(rune('A'+i)), exchange); err != nil {
			t.Fatalf("insert: %v", err)
		}
	}

	s := &Server{pool: pool}
	q := db.New(pool)
	checked := func() []string {
		t.Helper()
		rows, err := q.ListAlertsByExchangeAndTimeframes(ctx, db.ListAlertsByExchangeAndTimeframesParams{Exchanges: []string{exchange}, Timeframes: []string{"daily", "1d"}})
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, a := range rows {
			out = append(out, uuidToString(a.AlertID))
		}
		sort.Strings(out)
		return out
	}
	listed := func(filter string) []string {
		t.Helper()
		resp, err := s.ListAlerts(ctx, &alertv1.ListAlertsRequest{PageSize: 50, Exchanges: []string{exchange}, PausedFilter: filter})
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, a := range resp.GetAlerts() {
			out = append(out, a.GetAlertId())
		}
		sort.Strings(out)
		if int(resp.GetTotalCount()) != len(out) {
			t.Errorf("filter %q: total_count %d, %d alerts", filter, resp.GetTotalCount(), len(out))
		}
		return out
	}
	stats := func() (active, paused int32) {
		t.Helper()
		r, err := s.GetDashboardStats(ctx, &alertv1.GetDashboardStatsRequest{})
		if err != nil {
			t.Fatal(err)
		}
		return r.GetActiveAlerts(), r.GetPausedAlerts()
	}

	// A new alert runs.
	if got := checked(); !reflect.DeepEqual(got, ids) {
		t.Fatalf("before any pause the checker loads all three: %v", got)
	}
	active0, paused0 := stats()

	// Pause two; an id that names no alert is answered, and nothing else changes.
	resp, err := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{AlertIds: []string{ids[0], ids[1], unknown, ids[0]}, Paused: true})
	if err != nil {
		t.Fatal(err)
	}
	if resp.GetChangedCount() != 2 || !reflect.DeepEqual(resp.GetNotFound(), []string{unknown}) {
		t.Errorf("pause: changed %d, not_found %v", resp.GetChangedCount(), resp.GetNotFound())
	}
	if again, _ := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{AlertIds: ids[:2], Paused: true}); again.GetChangedCount() != 0 {
		t.Errorf("already paused: changed %d, want 0", again.GetChangedCount())
	}

	// The checker's query leaves them out; the hourly-prices query keeps them,
	// so a resumed alert reads whole bars at once.
	if got := checked(); !reflect.DeepEqual(got, ids[2:]) {
		t.Errorf("the checker loads only the running alert: %v", got)
	}
	if all, err := q.ListAlertsByExchange(ctx, []string{exchange}); err != nil || len(all) != 3 {
		t.Errorf("hourly need still reads all three: %d, %v", len(all), err)
	}
	if got := listed("paused"); !reflect.DeepEqual(got, ids[:2]) {
		t.Errorf("paused filter: %v", got)
	}
	if got := listed("running"); !reflect.DeepEqual(got, ids[2:]) {
		t.Errorf("running filter: %v", got)
	}
	if got := listed(""); !reflect.DeepEqual(got, ids) {
		t.Errorf("no filter: %v", got)
	}
	if got := listed("nonsense"); !reflect.DeepEqual(got, ids) {
		t.Errorf("an unknown filter hides nothing: %v", got)
	}
	if active, paused := stats(); active != active0-2 || paused != paused0+2 {
		t.Errorf("dashboard: active %d→%d, paused %d→%d", active0, active, paused0, paused)
	}
	got, err := s.GetAlert(ctx, &alertv1.GetAlertRequest{AlertId: ids[0]})
	if err != nil || !got.GetAlert().GetPaused() {
		t.Errorf("GetAlert: paused %v, %v", got.GetAlert().GetPaused(), err)
	}

	// An edit keeps the pause, and doesn't move updated_at's meaning: only SetAlertsPaused changes it.
	var before pgtype.Timestamptz
	if err := pool.QueryRow(ctx, `SELECT updated_at FROM alerts WHERE alert_id = $1`, ids[2]).Scan(&before); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{AlertIds: ids[2:], Paused: true}); err != nil {
		t.Fatal(err)
	}
	var after pgtype.Timestamptz
	if err := pool.QueryRow(ctx, `SELECT updated_at FROM alerts WHERE alert_id = $1`, ids[2]).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if !after.Time.Equal(before.Time) {
		t.Errorf("a pause moved updated_at (%v → %v): the lists sort by it", before.Time, after.Time)
	}
	upd, err := s.UpdateAlert(ctx, &alertv1.UpdateAlertRequest{AlertId: ids[0], Name: "pause test A renamed", Ticker: "PZTA", Timeframe: "daily", Exchange: exchange, CombinationLogic: "AND"})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if !upd.GetAlert().GetPaused() || upd.GetAlert().GetName() != "pause test A renamed" {
		t.Errorf("an edit must leave the pause alone: paused %v, name %q", upd.GetAlert().GetPaused(), upd.GetAlert().GetName())
	}

	// Resume all three.
	res, err := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{AlertIds: ids, Paused: false})
	if err != nil || res.GetChangedCount() != 3 || len(res.GetNotFound()) != 0 {
		t.Errorf("resume: changed %d, not_found %v, %v", res.GetChangedCount(), res.GetNotFound(), err)
	}
	if got := checked(); !reflect.DeepEqual(got, ids) {
		t.Errorf("after the resume the checker loads all three: %v", got)
	}
	if active, paused := stats(); active != active0 || paused != paused0 {
		t.Errorf("dashboard after the resume: active %d (was %d), paused %d (was %d)", active, active0, paused, paused0)
	}

	// Refusals change nothing.
	if _, err := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{AlertIds: []string{ids[0], "not-an-id"}, Paused: true}); status.Code(err) != codes.InvalidArgument {
		t.Errorf("a bad id: %v, want InvalidArgument", err)
	}
	if got := checked(); !reflect.DeepEqual(got, ids) {
		t.Errorf("a refused call paused something: %v", got)
	}
	if empty, err := s.SetAlertsPaused(ctx, &alertv1.SetAlertsPausedRequest{Paused: true}); err != nil || empty.GetChangedCount() != 0 {
		t.Errorf("no ids: %v, %v", empty, err)
	}
}
