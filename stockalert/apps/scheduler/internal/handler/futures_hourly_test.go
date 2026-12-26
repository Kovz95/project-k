package handler

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	db "stockalert/database/generated"
)

func TestHourTradedSkip(t *testing.T) {
	at := func(s string) time.Time {
		v, err := time.Parse(time.RFC3339, s)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	// Sunday 2026-12-20 19:10 New York: the 18:00 candle has closed.
	open := lastClosedHour(at("2026-12-21T00:10:00Z"))
	if want := at("2026-12-20T23:00:00Z"); !open.Equal(want) {
		t.Fatalf("last closed hour = %s, want %s", open, want)
	}
	h := &hourTraded{open: open, newest: map[string]time.Time{
		"ESUSD": open,                       // traded
		"ZCUSX": at("2026-12-18T19:00:00Z"), // corn: Friday afternoon's
	}}
	text := func(s string) pgtype.Text { return pgtype.Text{String: s, Valid: true} }
	for _, c := range []struct {
		name string
		a    db.Alert
		want string
	}{
		{"traded this hour", db.Alert{Ticker: text("ESUSD")}, ""},
		{"last traded on Friday", db.Alert{Ticker: text("ZCUSX")}, alert.SkipNoNewBar},
		{"no candle at all", db.Alert{Ticker: text("KCUSX")}, alert.SkipNoNewBar},
		{"a ratio needs both legs", db.Alert{IsRatio: pgtype.Bool{Bool: true, Valid: true}, Ticker1: text("ESUSD"), Ticker2: text("ZCUSX")}, alert.SkipNoNewBar},
	} {
		if got := h.skip(&c.a); got != c.want {
			t.Errorf("%s: skip = %q, want %q", c.name, got, c.want)
		}
	}
}
