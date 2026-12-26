package main

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/database"
	db "stockalert/database/generated"
	alertv1 "stockalert/gen/go/alert/v1"
)

// TestRepeatWithinDayIntegration drives an hourly alert's "fire again within
// the day" choice (migration 035, alerts.repeat_within_day) through a real
// Postgres: CreateAlert stores it, every read answers it, the checker's own
// query loads it, and an UpdateAlert that doesn't send it keeps it (an edit
// from a client that doesn't know the field must not put the once-a-day cap
// back). It runs only when LISTS_TEST_DATABASE_URL is set (stockalert-ci.yml
// sets it to its throwaway database). It removes what it writes.
func TestRepeatWithinDayIntegration(t *testing.T) {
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

	const exchange = "REPEAT_TEST_EXCHANGE"
	clean := func() {
		if _, err := pool.Exec(context.WithoutCancel(ctx), `DELETE FROM alerts WHERE exchange = $1`, exchange); err != nil {
			t.Errorf("cleanup: %v", err)
		}
	}
	clean()
	t.Cleanup(clean)
	s := &Server{pool: pool}

	create := func(name string, repeat bool) string {
		t.Helper()
		resp, err := s.CreateAlert(ctx, &alertv1.CreateAlertRequest{
			Name: name, Ticker: "RPTT", Timeframe: "1h", Exchange: exchange, CombinationLogic: "AND", RepeatWithinDay: repeat,
		})
		if err != nil {
			t.Fatalf("create %q: %v", name, err)
		}
		if got := resp.GetAlert().GetRepeatWithinDay(); got != repeat {
			t.Errorf("create %q: repeat_within_day = %v, want %v", name, got, repeat)
		}
		return resp.GetAlert().GetAlertId()
	}
	capped := create("repeat test capped", false)
	repeats := create("repeat test repeats", true)

	stored := func(id string) bool {
		t.Helper()
		got, err := s.GetAlert(ctx, &alertv1.GetAlertRequest{AlertId: id})
		if err != nil {
			t.Fatalf("GetAlert: %v", err)
		}
		return got.GetAlert().GetRepeatWithinDay()
	}
	if stored(capped) || !stored(repeats) {
		t.Errorf("GetAlert: capped %v, repeats %v, want false and true", stored(capped), stored(repeats))
	}

	// The query a run loads its alerts with, and the list, answer it too.
	rows, err := db.New(pool).ListAlertsByExchangeAndTimeframes(ctx, db.ListAlertsByExchangeAndTimeframesParams{Exchanges: []string{exchange}, Timeframes: []string{"hourly", "1h"}})
	if err != nil {
		t.Fatal(err)
	}
	loaded := map[string]bool{}
	for _, a := range rows {
		loaded[uuidToString(a.AlertID)] = a.RepeatWithinDay
	}
	if len(loaded) != 2 || loaded[capped] || !loaded[repeats] {
		t.Errorf("the checker's query loads %v, want the capped alert false and the other true", loaded)
	}
	list, err := s.ListAlerts(ctx, &alertv1.ListAlertsRequest{PageSize: 50, Exchanges: []string{exchange}})
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]bool{}
	for _, a := range list.GetAlerts() {
		listed[a.GetAlertId()] = a.GetRepeatWithinDay()
	}
	if len(listed) != 2 || listed[capped] || !listed[repeats] {
		t.Errorf("ListAlerts answers %v, want the capped alert false and the other true", listed)
	}

	// An edit that doesn't send the field keeps it, either way.
	edit := func(id, name string, repeat *bool) bool {
		t.Helper()
		upd, err := s.UpdateAlert(ctx, &alertv1.UpdateAlertRequest{
			AlertId: id, Name: name, Ticker: "RPTT", Timeframe: "1h", Exchange: exchange, CombinationLogic: "AND", RepeatWithinDay: repeat,
		})
		if err != nil {
			t.Fatalf("update %q: %v", name, err)
		}
		if upd.GetAlert().GetName() != name {
			t.Errorf("update: name %q, want %q", upd.GetAlert().GetName(), name)
		}
		return upd.GetAlert().GetRepeatWithinDay()
	}
	if !edit(repeats, "repeat test repeats, renamed", nil) || !stored(repeats) {
		t.Error("an edit without the field put the once-a-day cap back")
	}
	if edit(capped, "repeat test capped, renamed", nil) || stored(capped) {
		t.Error("an edit without the field lifted the once-a-day cap")
	}

	// An edit that sends it changes it, both ways.
	yes, no := true, false
	if edit(repeats, "repeat test repeats, capped now", &no) || stored(repeats) {
		t.Error("an edit sending false must put the cap back")
	}
	if !edit(capped, "repeat test capped, repeats now", &yes) || !stored(capped) {
		t.Error("an edit sending true must lift the cap")
	}
}
