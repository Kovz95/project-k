package main

import (
	"context"
	"fmt"
	"math"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	alertpkg "stockalert/alert"
	"stockalert/database"
	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
)

// TestSignalFiresIntegration goes through a real Postgres: the migration, naming
// old triggers, writing new ones, and the report with its replay. It runs only
// when SIGNALS_TEST_DATABASE_URL is set and removes everything it creates.
func TestSignalFiresIntegration(t *testing.T) {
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
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%s: %v", sql, err)
		}
	}
	suffix := fmt.Sprintf("%012d", time.Now().UnixNano()%1e12)
	name := func(i int) string { return fmt.Sprintf("ZZ%d_%s", i, suffix) }
	live := "11111111-1111-4111-8111-" + suffix
	// An alert from the June snapshot, deleted since: its id is the first of the
	// daily trendline-cross block.
	block := len(archivedAlerts) / 4
	b := archivedAlerts[block : block+8]
	gone := fmt.Sprintf("%x-%x-%x-8111-%s", b[:4], b[4:6], b[6:8], suffix)
	t.Cleanup(func() {
		c := context.Background()
		for _, q := range []string{`DELETE FROM daily_prices WHERE ticker LIKE $1`, `DELETE FROM stock_metadata WHERE symbol LIKE $1`,
			`DELETE FROM alert_audits WHERE ticker LIKE $1`, `DELETE FROM signal_fires WHERE ticker LIKE $1`, `DELETE FROM inbox_notifications WHERE ticker LIKE $1`, `DELETE FROM alerts WHERE ticker LIKE $1`,
			`DELETE FROM valuation_days WHERE ticker LIKE $1`} {
			_, _ = pool.Exec(c, q, "ZZ%\\_"+suffix)
		}
		_, _ = pool.Exec(c, `DELETE FROM app_documents WHERE document_key = $1`, signalBackfillDoc)
	})
	exec(`DELETE FROM app_documents WHERE document_key = $1`, signalBackfillDoc)

	// Eight stocks in one sector. The first goes sideways, then slides for twelve
	// days, then recovers; the others stay put.
	days := weekdays(time.Now().AddDate(0, 0, -200).Format("2006-01-02"), 130)
	px := 100.0
	var closes []float64
	for i := range days {
		switch {
		case i >= 90 && i < 102:
			px *= 0.985
		case i >= 102:
			px *= 1.01
		default:
			px = 100 + float64(i%2)
		}
		closes = append(closes, px)
		for k := 0; k < 8; k++ {
			c := 50.0
			if k == 0 {
				c = px
			}
			exec(`INSERT INTO daily_prices (ticker, date, open, high, low, close, volume) VALUES ($1, $2::date, $3, $4, $5, $3, 1000000)`, name(k), days[i], c, c*1.01, c*0.99)
		}
	}
	for k := 0; k < 8; k++ {
		exec(`INSERT INTO stock_metadata (symbol, name, exchange, country, rbics_economy, rbics_sector) VALUES ($1, $1, 'NYSE', 'UNITED STATES', 'Finance', $2)`, name(k), "Sector "+suffix)
	}
	exec(`INSERT INTO alerts (alert_id, name, ticker, conditions, combination_logic, timeframe, exchange) VALUES ($1::uuid, 'test', $2, $3::jsonb, 'OR', '1d', 'NYSE')`, live, name(0), rsiEither)
	// Two alerts on a workbook valuation (plan part V): the first stock's P/FFO (its close ÷ 5), and the ratio of it to
	// the second's (50 ÷ 2.5 = 20). Both turn true the day the slide takes the close under 90, which the replay finds
	// only when it loads the valuations viz sent, as condition history does.
	valOne, valRatio := "valuation(key='p_ffo_fy1')[-1] < 18", "valuation(key='p_ffo_fy1')[-1] < 0.9"
	exec(`INSERT INTO alerts (alert_id, name, ticker, conditions, combination_logic, timeframe, exchange) VALUES ($1::uuid, 'cheap', $2, $3::jsonb, 'AND', '1d', 'NYSE')`,
		"33333333-3333-4333-8333-"+suffix, name(0), `["`+valOne+`"]`)
	exec(`INSERT INTO alerts (alert_id, name, ticker, ticker1, ticker2, ratio, is_ratio, conditions, combination_logic, timeframe, exchange) VALUES ($1::uuid, 'cheap vs', $2, $2, $3, 'Yes', TRUE, $4::jsonb, 'AND', '1d', 'NYSE')`,
		"44444444-4444-4444-8444-"+suffix, name(0), name(1), `["`+valRatio+`"]`)
	turn := -1
	for i := 1; i < len(closes) && turn < 0; i++ {
		if closes[i] < 90 && closes[i-1] >= 90 {
			turn = i
		}
	}

	trigger := func(id, day string) time.Time {
		at, _ := time.Parse("2006-01-02 15:04", day+" 21:40")
		exec(`INSERT INTO alert_audits (timestamp, alert_id, ticker, timeframe, evaluation_type, alert_triggered) VALUES ($1, $2, $3, '1d', 'daily', TRUE)`, at, id, name(0))
		return at
	}
	oldCross := trigger(gone, days[40]) // 100 after 101: crossed on the way down
	fromPrices := trigger(live, days[100])
	fromInbox := trigger(live, days[101])
	unknown := trigger("22222222-2222-4222-8222-"+suffix, days[50])
	exec(`INSERT INTO inbox_notifications (created_at, source, alert_id, ticker, timeframe, conditions) VALUES ($1, 'scheduler', $2, $3, '1d', $4::jsonb)`,
		fromInbox.Add(2*time.Minute), live, name(0), `[{"text":"rsi(14)[-1] < 30","met":true,"readings":[{"op":"<","left":12.5,"right":30,"right_literal":true}]},{"text":"rsi(14)[-1] > 70","met":false}]`)

	s := NewServer(pool, nil, nil)
	// viz's figures for the two names, every day, as viz sends them.
	vdays := make([]int32, len(days))
	for i, d := range days {
		at, _ := time.Parse("2006-01-02", d)
		vdays[i] = int32(at.Unix() / 86400)
	}
	sent := func(t string, k float64) *pricev1.ValuationName {
		ks := make([]float64, len(days))
		for i := range ks {
			ks[i] = k
		}
		return &pricev1.ValuationName{Ticker: t, EstimatesAsOf: "2026-09-30", Digest: "d", SentThrough: days[len(days)-1], Days: vdays,
			Series: []*pricev1.ValuationSeries{{Key: "p_ffo_fy1", Kind: "per_close", K: ks}}}
	}
	if put, err := s.PutValuationInputs(ctx, &pricev1.PutValuationInputsRequest{Names: []*pricev1.ValuationName{sent(name(0), 5), sent(name(1), 2.5)}}); err != nil || put.NamesWritten != 2 {
		t.Fatalf("valuations: %+v %v", put, err)
	}
	if err := s.backfillSignals(ctx); err != nil {
		t.Fatalf("backfill: %v", err)
	}
	type row struct {
		condition, source string
		reading           *float64
		held              bool
	}
	read := func(at time.Time) (r row, n int) {
		rows, err := pool.Query(ctx, `SELECT condition, source, reading, held FROM signal_fires WHERE ticker = $1 AND fired_at = $2`, name(0), at)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		for rows.Next() {
			if err := rows.Scan(&r.condition, &r.source, &r.reading, &r.held); err != nil {
				t.Fatal(err)
			}
			n++
		}
		return r, n
	}
	if r, n := read(fromPrices); n != 1 || r.condition != "rsi(14)[-1] < 30" || r.source != "stored" || r.reading == nil || *r.reading >= 30 || !r.held {
		t.Errorf("from prices: %d rows, %+v", n, r)
	}
	if r, n := read(fromInbox); n != 1 || r.reading == nil || *r.reading != 12.5 {
		t.Errorf("from the Inbox: %d rows, %+v", n, r)
	}
	if r, n := read(oldCross); n != 1 || r.condition != alertpkg.SplitSides(archivedCross)[1] || r.source != "archive" {
		t.Errorf("from the snapshot: %d rows, %+v", n, r)
	}
	if _, n := read(unknown); n != 0 {
		t.Errorf("an alert nobody knows was named")
	}
	if err := s.backfillSignals(ctx); err != nil { // again: changes nothing
		t.Fatal(err)
	}

	// A new trigger, written the way the checker writes it; twice is once.
	fire := alertpkg.SignalFire{FiredAt: time.Now().UTC().Truncate(time.Microsecond), AlertID: live, Ticker: name(0), Timeframe: "daily", Condition: "rsi(14)[-1] > 70", Reading: math.NaN()}
	for i, want := range []int64{1, 0} {
		if n, err := alertpkg.InsertSignalFires(ctx, db.New(pool), []alertpkg.SignalFire{fire}, "live"); err != nil || n != want {
			t.Fatalf("write %d: %d rows, %v", i+1, n, err)
		}
	}
	if r, n := read(fire.FiredAt); n != 1 || r.reading != nil {
		t.Errorf("new trigger: %d rows, %+v", n, r)
	}

	// The report. The replay lands in the background.
	var rep *pricev1.GetSignalFiresResponse
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(200 * time.Millisecond) {
		if rep, err = s.GetSignalFires(ctx, &pricev1.GetSignalFiresRequest{IncludeRetired: true}); err != nil {
			t.Fatalf("report: %v", err)
		}
		if rep.ReplayReady {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the replay never finished")
		}
	}
	if rep.PricesTo != days[len(days)-1] {
		t.Errorf("prices to %s, want %s", rep.PricesTo, days[len(days)-1])
	}
	found := map[string]int{}
	valuationDays := map[string][]string{}
	for _, f := range rep.Fires {
		if f.Ticker != name(0) {
			continue
		}
		sig := rep.Signals[f.Signal]
		if f.Replay && strings.HasPrefix(sig.Condition, "valuation(") {
			valuationDays[f.Ticker2+" "+sig.Condition] = append(valuationDays[f.Ticker2+" "+sig.Condition], f.Day)
		}
		kind := "live"
		if f.Replay {
			kind = "replay"
		}
		if sig.Retired {
			kind = "retired"
		}
		found[kind+" "+sig.Condition]++
		if f.Day == days[101] && !f.Replay {
			// In at day 102's open (this data opens at its close), five sessions on.
			if want := math.Pow(1.01, 4) - 1; math.Abs(float64(f.Returns[3])-want) > 1e-5 || math.Abs(float64(f.Excess[3])-want) > 1e-5 {
				t.Errorf("5 days: %v, beyond the group %v, want %v for both", f.Returns[3], f.Excess[3], want)
			}
		}
	}
	for _, st := range rep.Stocks {
		if st.Ticker != name(0) {
			continue
		}
		// 130 sessions: 126 have a close five sessions on, enough to average; 111 have one twenty on.
		if len(st.Usual) != len(signalHorizons) || math.IsNaN(float64(st.Usual[3])) || !math.IsNaN(float64(st.Usual[6])) {
			t.Errorf("its usual lead: %v", st.Usual)
		}
		if len(st.UsualHourly) != 0 {
			t.Errorf("an hourly lead with no hourly signal: %v", st.UsualHourly)
		}
	}
	for _, want := range []string{"live rsi(14)[-1] < 30", "live rsi(14)[-1] > 70", "replay rsi(14)[-1] < 30", "retired " + alertpkg.SplitSides(archivedCross)[1]} {
		if found[want] == 0 {
			t.Errorf("no %q in %v", want, found)
		}
	}
	// The valuation alerts' replay: one day each, the day the close went under 90, on the name and on the ratio.
	for _, k := range []string{" " + valOne, name(1) + " " + valRatio} {
		if got := valuationDays[k]; turn < 0 || len(got) != 1 || got[0] != days[turn] {
			t.Errorf("replay of %q: %v, want [%s]", k, got, days[max(turn, 0)])
		}
	}
	for _, sig := range rep.Signals {
		if strings.HasPrefix(sig.Condition, "valuation(") && sig.ReplayProblem != "" {
			t.Errorf("%q: %s", sig.Condition, sig.ReplayProblem)
		}
	}
}
