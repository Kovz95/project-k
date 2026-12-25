package main

import (
	"context"
	"math"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	alertpkg "stockalert/alert"
	"stockalert/database"
	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
)

// Valuation inputs on the database (stockalert-ci.yml sets SIGNALS_TEST_DATABASE_URL to a throwaway Postgres): a name
// is written whole and read back with its NaNs, a series it stops sending goes, remove_tickers deletes, and the
// engine's valuation on the store's bars is viz's series, which the Scanner reads.
func TestValuationInputsIntegration(t *testing.T) {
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
	const tk, gone = "ZZTEST.VALUATION", "ZZTEST.VALGONE"
	cleanup := func() {
		c := context.WithoutCancel(ctx)
		if _, err := pool.Exec(c, "DELETE FROM valuation_days WHERE ticker = ANY($1)", []string{tk, gone}); err != nil {
			t.Errorf("valuation_days: %v", err)
		}
		if _, err := pool.Exec(c, "DELETE FROM daily_prices WHERE ticker = $1", tk); err != nil {
			t.Errorf("daily_prices: %v", err)
		}
	}
	cleanup()
	t.Cleanup(cleanup)

	// 70 weekdays of bars up to the last weekday before today, a P/FFO between 13 and 15.
	var days []time.Time
	for d := time.Now().UTC().Truncate(24*time.Hour).AddDate(0, 0, -1); len(days) < 70; d = d.AddDate(0, 0, -1) {
		if wd := d.Weekday(); wd != time.Saturday && wd != time.Sunday {
			days = append([]time.Time{d}, days...)
		}
	}
	multiple := func(i int) float64 { return 13 + 2*math.Sin(float64(i)/9) }
	name := &pricev1.ValuationName{Ticker: tk, EstimatesAsOf: "2026-09-30", Digest: "d1",
		SentThrough: days[len(days)-1].Format("2006-01-02")}
	pffo := &pricev1.ValuationSeries{Key: "p_ffo_fy1", Kind: "per_close"}
	yield := &pricev1.ValuationSeries{Key: "div_yield", Kind: "over_close"}
	for i, d := range days {
		c := 50 + float64(i%7)
		if _, err := pool.Exec(ctx, `INSERT INTO daily_prices (ticker, date, open, high, low, close, volume) VALUES ($1, $2, $3, $3, $3, $3, 1000)`, tk, pgtype.Date{Time: d, Valid: true}, c); err != nil {
			t.Fatal(err)
		}
		name.Days = append(name.Days, int32(d.Unix()/86400))
		pffo.K = append(pffo.K, c/multiple(i))
		yield.K = append(yield.K, 4.5*c)
	}
	pffo.K[10] = math.NaN() // a day the workbook has no P/FFO
	name.Series = []*pricev1.ValuationSeries{pffo, yield}

	s := NewServer(pool, nil, nil)
	put, err := s.PutValuationInputs(ctx, &pricev1.PutValuationInputsRequest{Names: []*pricev1.ValuationName{
		name,
		{Ticker: gone, Days: []int32{1}, Series: []*pricev1.ValuationSeries{{Key: "p_nav", Kind: "per_close", K: []float64{1}}}},
		{Ticker: "ZZTEST.BAD", Days: []int32{2, 1}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if put.NamesWritten != 2 || put.SeriesWritten != 3 || put.SeriesRemoved != 0 || len(put.Refused) != 1 || put.Refused[0].Ticker != "ZZTEST.BAD" {
		t.Fatalf("first put: %+v", put)
	}
	got, err := s.GetValuationInputs(ctx, &pricev1.GetValuationInputsRequest{Ticker: tk})
	if err != nil {
		t.Fatal(err)
	}
	if !got.Found || len(got.Name.Series) != 2 || len(got.Name.Days) != 70 || got.Name.EstimatesAsOf != "2026-09-30" || got.UpdatedAt == nil {
		t.Fatalf("read back: found=%v %d series %d days %q", got.Found, len(got.GetName().GetSeries()), len(got.GetName().GetDays()), got.GetName().GetEstimatesAsOf())
	}
	for _, se := range got.Name.Series {
		if se.Key == "p_ffo_fy1" && (!math.IsNaN(se.K[10]) || se.K[11] != pffo.K[11]) {
			t.Errorf("p_ffo_fy1 read back: %v %v", se.K[10], se.K[11])
		}
	}

	// The engine's valuation on the store's bars is the multiple viz has; no reading on its NaN day.
	series, err := s.GetValuationSeries(ctx, &pricev1.GetValuationSeriesRequest{Ticker: tk, Key: "p_ffo_fy1", Timeframe: pricev1.Timeframe_TIMEFRAME_DAILY})
	if err != nil || series.ErrorMessage != "" || len(series.Values) != 70 || series.Kind != "per_close" {
		t.Fatalf("series: %+v %v", series, err)
	}
	for i, v := range series.Values {
		if i == 10 {
			if !math.IsNaN(v) {
				t.Errorf("bar 10 (no P/FFO sent): %v", v)
			}
			continue
		}
		if math.Abs(v-multiple(i)) > 1e-12 {
			t.Fatalf("bar %d: %v, viz's %v", i, v, multiple(i))
		}
	}
	if r, _ := s.GetValuationSeries(ctx, &pricev1.GetValuationSeriesRequest{Ticker: tk, Key: "p_affo_fy1", Timeframe: pricev1.Timeframe_TIMEFRAME_DAILY}); r.ErrorMessage != "no p_affo_fy1 for this name" {
		t.Errorf("a key not sent: %+v", r)
	}

	// The Scanner reads it, and says why on a name viz doesn't send.
	scan, err := s.RunScan(ctx, &pricev1.RunScanRequest{Tickers: []string{tk, gone}, Timeframe: pricev1.Timeframe_TIMEFRAME_DAILY,
		Conditions: []string{"valuation(key='p_ffo_fy1')[-1] < 20"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(scan.Matches) != 1 || scan.Matches[0].GetTicker() != tk {
		t.Errorf("scan matches: %+v", scan.Matches)
	}

	// The checker's load: one query, only the keys asked for.
	loaded, err := alertpkg.LoadValuations(ctx, db.New(pool), []string{tk, gone, "ZZTEST.NEVER"}, []string{"div_yield"})
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded) != 2 || len(loaded[tk].Series) != 1 || loaded[tk].Series["div_yield"].Kind != "over_close" || len(loaded[gone].Series) != 0 {
		t.Errorf("checker load: %+v", loaded)
	}

	// Sent again without the yield: it goes. And the other name is removed with its series.
	name.Series = []*pricev1.ValuationSeries{pffo}
	put, err = s.PutValuationInputs(ctx, &pricev1.PutValuationInputsRequest{Names: []*pricev1.ValuationName{name}, RemoveTickers: []string{gone, "ZZTEST.NEVER"}})
	if err != nil {
		t.Fatal(err)
	}
	if put.NamesWritten != 1 || put.SeriesWritten != 1 || put.SeriesRemoved != 1 || put.NamesRemoved != 1 {
		t.Errorf("second put: %+v", put)
	}
	if got, _ := s.GetValuationInputs(ctx, &pricev1.GetValuationInputsRequest{Ticker: tk}); len(got.GetName().GetSeries()) != 1 {
		t.Errorf("after the second put: %+v", got.GetName().GetSeries())
	}
	if got, _ := s.GetValuationInputs(ctx, &pricev1.GetValuationInputsRequest{Ticker: gone}); got.Found {
		t.Error("removed name still found")
	}
	var orphans int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM valuation_inputs WHERE ticker = $1", gone).Scan(&orphans); err != nil || orphans != 0 {
		t.Errorf("series of a removed name: %d %v", orphans, err)
	}
}
