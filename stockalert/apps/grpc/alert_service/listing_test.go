package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	db "stockalert/database/generated"
)

type fakeListings struct {
	rows  map[string]db.ResolveStockListingRow
	err   error
	asked []string
}

func (f *fakeListings) ResolveStockListing(_ context.Context, ticker string) (db.ResolveStockListingRow, error) {
	f.asked = append(f.asked, ticker)
	if f.err != nil {
		return db.ResolveStockListingRow{}, f.err
	}
	if r, ok := f.rows[ticker]; ok {
		return r, nil
	}
	return db.ResolveStockListingRow{}, pgx.ErrNoRows
}

func TestAlertListingTicker(t *testing.T) {
	if got := alertListingTicker(false, " O ", "X"); got != "O" {
		t.Errorf("plain = %q, want O", got)
	}
	if got := alertListingTicker(true, "AAPL", " MSFT "); got != "MSFT" {
		t.Errorf("ratio = %q, want first leg MSFT", got)
	}
	if got := alertListingTicker(true, "AAPL", ""); got != "AAPL" {
		t.Errorf("ratio without ticker1 = %q, want AAPL", got)
	}
}

func TestResolveAlertListing(t *testing.T) {
	ctx := context.Background()
	q := &fakeListings{rows: map[string]db.ResolveStockListingRow{
		"O":      {Symbol: "O", Exchange: "NYSE", Country: "UNITED STATES"},
		"7203.T": {Symbol: "7203.T", Exchange: "TOKYO", Country: ""},
	}}

	// The bug: the Add Alert form sent its Exchange filter, blank for "All".
	ex, co, found, err := resolveAlertListing(ctx, q, "O", "", "")
	if err != nil || !found || ex != "NYSE" || co != "UNITED STATES" {
		t.Errorf("blank client values = %q %q %v %v, want NYSE / UNITED STATES / found", ex, co, found, err)
	}

	// A filter value that names the wrong exchange is overridden too.
	ex, _, _, _ = resolveAlertListing(ctx, q, "O", "NASDAQ", "")
	if ex != "NYSE" {
		t.Errorf("wrong client exchange = %q, want listing's NYSE", ex)
	}

	// The client's country survives when the listing has none.
	ex, co, _, _ = resolveAlertListing(ctx, q, "7203.T", "", "JAPAN")
	if ex != "TOKYO" || co != "JAPAN" {
		t.Errorf("listing without country = %q %q, want TOKYO / JAPAN", ex, co)
	}

	// No listing: keep what the client sent (trimmed), report not found.
	ex, co, found, err = resolveAlertListing(ctx, q, "NOPE", " LONDON ", "UK")
	if err != nil || found || ex != "LONDON" || co != "UK" {
		t.Errorf("unknown ticker = %q %q %v %v, want client values, not found", ex, co, found, err)
	}
	ex, _, found, _ = resolveAlertListing(ctx, q, "NOPE", "", "")
	if found || ex != "" {
		t.Errorf("unknown ticker, blank exchange = %q %v, want blank, not found", ex, found)
	}

	// No ticker: no lookup at all.
	q.asked = nil
	if ex, _, found, _ = resolveAlertListing(ctx, q, "", "NYSE", ""); ex != "NYSE" || found || len(q.asked) != 0 {
		t.Errorf("no ticker = %q %v (asked %v), want client value and no lookup", ex, found, q.asked)
	}

	// A real DB error is returned, not mistaken for "no listing".
	boom := errors.New("connection reset")
	if _, _, _, err = resolveAlertListing(ctx, &fakeListings{err: boom}, "O", "", ""); !errors.Is(err, boom) {
		t.Errorf("db error = %v, want wrapped %v", err, boom)
	}
}

func TestUnschedulableAlertMessage(t *testing.T) {
	if msg := unschedulableAlertMessage("XYZ"); !strings.Contains(msg, "XYZ") || !strings.Contains(msg, "stock database") {
		t.Errorf("message = %q", msg)
	}
	if msg := unschedulableAlertMessage(""); !strings.Contains(msg, "no ticker") {
		t.Errorf("blank-ticker message = %q", msg)
	}
}
