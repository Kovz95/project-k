package main

import (
	"context"
	"math"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/timestamppb"

	"stockalert/database"
	pricev1 "stockalert/gen/go/price/v1"
)

// fakeBarsStream collects what StreamBars sends.
type fakeBarsStream struct {
	grpc.ServerStream
	ctx context.Context
	got []*pricev1.StreamBarsResponse
}

func (f *fakeBarsStream) Send(m *pricev1.StreamBarsResponse) error {
	f.got = append(f.got, m)
	return nil
}

func (f *fakeBarsStream) Context() context.Context { return f.ctx }

// TestBarsMirrorIntegration checks the three calls viz's copy syncs through on
// a real Postgres: the ticker lists (all, and changed since), whole and
// updated-since reads, the history version a delete moves, and digests that
// match the rows read. It runs only when SIGNALS_TEST_DATABASE_URL is set
// (stockalert-ci.yml sets it) and removes everything it creates.
func TestBarsMirrorIntegration(t *testing.T) {
	dsn := os.Getenv("SIGNALS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("SIGNALS_TEST_DATABASE_URL not set")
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
	const tk, other = "ZZTEST.MIRROR", "ZZTEST.MIRROR2"
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	cleanup := func() {
		for _, table := range []string{"daily_prices", "weekly_prices", "monthly_prices", "dividends", "price_ticker_changes"} {
			if _, err := pool.Exec(context.WithoutCancel(ctx), "DELETE FROM "+table+" WHERE ticker = ANY($1)", []string{tk, other}); err != nil {
				t.Errorf("%s: %v", table, err)
			}
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	exec(`INSERT INTO daily_prices (ticker, date, open, high, low, close, volume) VALUES
($1, '2003-01-02', 10, 11, 9, 10.5, 1000), ($1, '2003-01-03', NULL, 12, 10, 11.5, NULL), ($1, '2003-01-06', 11, 13, 10.5, 12.25, 3000),
($2, '2024-05-01', 1, 1, 1, 1, 1)`, tk, other)
	exec(`INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume) VALUES ($1, '2003-01-03', 10, 12, 9, 11.5, 4000)`, tk)
	exec(`INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume) VALUES ($1, '2003-01-31', 10, 13, 9, 12.25, 7000)`, tk)
	exec(`INSERT INTO dividends (ticker, ex_date, amount, dividend) VALUES ($1, '2003-01-15', 0.25, NULL)`, tk)

	s := NewServer(pool, nil, nil)
	stream := func(req *pricev1.StreamBarsRequest) map[pricev1.BarKind]*pricev1.StreamBarsResponse {
		t.Helper()
		f := &fakeBarsStream{ctx: ctx}
		if err := s.StreamBars(req, f); err != nil {
			t.Fatalf("StreamBars: %v", err)
		}
		out := map[pricev1.BarKind]*pricev1.StreamBarsResponse{}
		for _, m := range f.got {
			if m.Ticker != tk {
				t.Fatalf("block for %s", m.Ticker)
			}
			if out[m.Kind] != nil {
				t.Fatalf("two %v blocks", m.Kind)
			}
			out[m.Kind] = m
		}
		return out
	}

	// Every ticker: both test tickers are listed.
	all, err := s.GetBarTickers(ctx, &pricev1.GetBarTickersRequest{})
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]*pricev1.BarTicker{}
	for _, x := range all.Tickers {
		listed[x.Ticker] = x
	}
	if listed[tk] == nil || listed[other] == nil || all.AsOf == nil {
		t.Fatalf("all tickers: %v %v as of %v", listed[tk], listed[other], all.AsOf)
	}
	v0 := listed[tk].HistoryVersion

	// Whole: every kind, oldest first, NULL as NaN.
	whole := stream(&pricev1.StreamBarsRequest{Tickers: []string{tk}})
	d := whole[pricev1.BarKind_BAR_KIND_DAILY]
	day := func(s string) int32 { x, _ := time.Parse("2006-01-02", s); return int32(x.Unix() / 86400) }
	if d == nil || len(d.Days) != 3 || d.Days[0] != day("2003-01-02") || d.Days[2] != day("2003-01-06") {
		t.Fatalf("daily: %+v", d)
	}
	if !math.IsNaN(d.Open[1]) || !math.IsNaN(d.Volume[1]) || d.Close[2] != 12.25 || d.Volume[2] != 3000 || d.HistoryVersion != v0 {
		t.Errorf("daily values: open %v volume %v close %v version %d", d.Open, d.Volume, d.Close, d.HistoryVersion)
	}
	if w := whole[pricev1.BarKind_BAR_KIND_WEEKLY]; w == nil || len(w.Days) != 1 || w.Close[0] != 11.5 {
		t.Errorf("weekly: %+v", w)
	}
	if m := whole[pricev1.BarKind_BAR_KIND_MONTHLY]; m == nil || len(m.Days) != 1 || m.High[0] != 13 {
		t.Errorf("monthly: %+v", m)
	}
	if v := whole[pricev1.BarKind_BAR_KIND_DIVIDENDS]; v == nil || len(v.Days) != 1 || v.Amount[0] != 0.25 || !math.IsNaN(v.Dividend[0]) || len(v.Close) != 0 {
		t.Errorf("dividends: %+v", v)
	}

	// Digests match the rows read, and every ticker and kind asked for is answered.
	dg, err := s.GetBarDigests(ctx, &pricev1.GetBarDigestsRequest{Tickers: []string{tk, "ZZTEST.NONE", tk}})
	if err != nil {
		t.Fatal(err)
	}
	if len(dg.Digests) != 8 {
		t.Fatalf("%d digests", len(dg.Digests))
	}
	for _, x := range dg.Digests {
		if x.Ticker == "ZZTEST.NONE" {
			if x.Rows != 0 || x.Sha256 != "" {
				t.Errorf("none: %+v", x)
			}
			continue
		}
		b := whole[x.Kind]
		var cols [][]float64
		if x.Kind == pricev1.BarKind_BAR_KIND_DIVIDENDS {
			cols = [][]float64{b.Amount, b.Dividend}
		} else {
			cols = [][]float64{b.Open, b.High, b.Low, b.Close, b.Volume}
		}
		if x.Rows != int32(len(b.Days)) || x.FirstDay != b.Days[0] || x.LastDay != b.Days[len(b.Days)-1] || x.Sha256 != barDigest(b.Days, cols...) {
			t.Errorf("%v digest %+v", x.Kind, x)
		}
	}

	// Changed since: a write after the clock lists the ticker, and only the row written is read.
	since := all.AsOf.AsTime()
	time.Sleep(20 * time.Millisecond)
	exec(`UPDATE daily_prices SET close = 12.5, updated_at = NOW() WHERE ticker = $1 AND date = '2003-01-06'`, tk)
	changed, err := s.GetBarTickers(ctx, &pricev1.GetBarTickersRequest{Since: timestamppb.New(since)})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, x := range changed.Tickers {
		found = found || x.Ticker == tk
		if x.Ticker == other {
			t.Error("an unchanged ticker is listed as changed")
		}
	}
	if !found || !changed.AsOf.AsTime().After(since) {
		t.Fatalf("changed since: %v, as of %v", changed.Tickers, changed.AsOf)
	}
	inc := stream(&pricev1.StreamBarsRequest{Tickers: []string{tk}, Kinds: []pricev1.BarKind{pricev1.BarKind_BAR_KIND_DAILY, pricev1.BarKind_BAR_KIND_WEEKLY}, UpdatedSince: timestamppb.New(since)})
	if b := inc[pricev1.BarKind_BAR_KIND_DAILY]; b == nil || len(b.Days) != 1 || b.Close[0] != 12.5 || b.HistoryVersion != v0 {
		t.Errorf("updated since: %+v", b)
	}
	if inc[pricev1.BarKind_BAR_KIND_WEEKLY] != nil {
		t.Error("an unchanged weekly bar was read")
	}

	// A delete moves the history version, which the next read carries.
	exec(`DELETE FROM daily_prices WHERE ticker = $1 AND date = '2003-01-03'`, tk)
	after := stream(&pricev1.StreamBarsRequest{Tickers: []string{tk}, Kinds: []pricev1.BarKind{pricev1.BarKind_BAR_KIND_DAILY}})
	if b := after[pricev1.BarKind_BAR_KIND_DAILY]; b == nil || len(b.Days) != 2 || b.HistoryVersion != v0+1 {
		t.Errorf("after a delete: %+v (version was %d)", b, v0)
	}
}
