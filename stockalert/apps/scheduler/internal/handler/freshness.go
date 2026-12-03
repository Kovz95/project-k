package handler

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/hibiken/asynq"
	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/alert"
	"stockalert/calendar"
	db "stockalert/database/generated"
)

// Session-bar freshness for the daily, weekly and monthly jobs.
//
// A daily job evaluates [-1], the newest stored daily bar. If FMP hasn't
// published the session's bar for a ticker, [-1] is the previous session's bar,
// and evaluating it again re-fires yesterday's triggers (the once-a-day guard
// is per local day, not per bar). So each job first works out the session it
// should be reading (calendar.LastFinalSession: today for the close + 40 run,
// the previous trading day for a manual run during the session) and:
//
//   - when most alert tickers are exactly one session behind, FMP is late for
//     the exchange: the job returns ErrSessionBarMissing and asynq re-runs it
//     after SessionBarRecheckDelay (cmd/worker's RetryDelayFunc), up to
//     sessionBarRechecks times;
//   - otherwise, or once the re-checks are used up, alerts whose tickers lack
//     the session's bar are recorded as "no price data" instead of evaluated.
//     On a normal day that is a handful of halted or delisted tickers.

const (
	// sessionBarRechecks is how many times a job is re-run waiting for FMP
	// before it evaluates what it has.
	sessionBarRechecks = 4
	// SessionBarRecheckDelay is the wait between those re-runs.
	SessionBarRecheckDelay = 15 * time.Minute
	// freshnessLookbackDays bounds the daily bars read to find each ticker's
	// newest; a ticker with none in this window is treated as gone.
	freshnessLookbackDays = 14
)

// ErrSessionBarMissing means most of a job's alert tickers don't have the
// session's daily bar yet. The worker retries the job after
// SessionBarRecheckDelay instead of asynq's default backoff.
var ErrSessionBarMissing = errors.New("FMP hasn't published the session's daily bar yet")

// barFreshness records, for one job, each alert ticker's newest stored daily
// bar against the session the job should be reading.
type barFreshness struct {
	session time.Time            // civil date of the session's bar
	newest  map[string]time.Time // ticker -> newest stored daily bar (civil date)
	tickers int                  // distinct alert tickers
	fresh   int                  // tickers with the session's bar
	late    int                  // tickers whose newest bar is the previous session
}

// loadBarFreshness reads the newest stored daily bar of every ticker the
// alerts use (both legs of a ratio) and classifies them against session.
func (c *Common) loadBarFreshness(ctx context.Context, exchange string, alerts []db.Alert, session time.Time) (*barFreshness, error) {
	seen := make(map[string]bool)
	var tickers []string
	for i := range alerts {
		for _, t := range alertTickers(&alerts[i]) {
			if !seen[t] {
				seen[t] = true
				tickers = append(tickers, t)
			}
		}
	}
	rows, err := c.Queries.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   tickers,
		SinceDate: pgtype.Date{Time: session.AddDate(0, 0, -freshnessLookbackDays), Valid: true},
	})
	if err != nil {
		return nil, err
	}
	newest := make(map[string]time.Time, len(tickers))
	for _, r := range rows {
		if !r.Date.Valid {
			continue
		}
		d := r.Date.Time
		d = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, time.UTC)
		if d.After(newest[r.Ticker]) {
			newest[r.Ticker] = d
		}
	}
	return classifyFreshness(exchange, session, tickers, newest), nil
}

// classifyFreshness counts the tickers that have the session's bar and those
// exactly one session behind (FMP late, or halted today). Older or missing
// bars count as neither: delisted tickers mustn't hold up the job.
func classifyFreshness(exchange string, session time.Time, tickers []string, newest map[string]time.Time) *barFreshness {
	f := &barFreshness{session: session, newest: newest, tickers: len(tickers)}
	prev := calendar.PreviousSession(exchange, session)
	for _, t := range tickers {
		d, ok := newest[t]
		switch {
		case !ok:
		case !d.Before(session):
			f.fresh++
		case d.Equal(prev):
			f.late++
		}
	}
	return f
}

// mostlyLate reports whether more alert tickers are one session behind than
// have the session's bar: FMP hasn't published the exchange's session yet.
func (f *barFreshness) mostlyLate() bool {
	return f.late > 0 && f.late > f.fresh
}

// precheck is the alert.WithPrecheck hook: an alert any of whose tickers lacks
// the session's bar is recorded as having no price data.
func (f *barFreshness) precheck(a *db.Alert) error {
	for _, t := range alertTickers(a) {
		d, ok := f.newest[t]
		if ok && !d.Before(f.session) {
			continue
		}
		latest := fmt.Sprintf("none in the last %d days", freshnessLookbackDays)
		if ok {
			latest = d.Format("2006-01-02")
		}
		return fmt.Errorf("no price data for %s on %s (latest daily bar %s)", t, f.session.Format("2006-01-02"), latest)
	}
	return nil
}

// alertTickers returns every ticker an alert reads (both legs of a ratio).
func alertTickers(a *db.Alert) []string {
	return alert.ReadTickers(a.IsRatio.Bool && a.IsRatio.Valid, textStr(a.Ticker), textStr(a.Ticker1), textStr(a.Ticker2))
}

// nextRecheck returns the attempt number of the next session-bar re-check, or
// ok=false when the job may not be re-run: it isn't running under asynq (a
// test), it has used its sessionBarRechecks, or its retry budget is spent.
func nextRecheck(ctx context.Context) (attempt int, ok bool) {
	retried, ok1 := asynq.GetRetryCount(ctx)
	maxRetry, ok2 := asynq.GetMaxRetry(ctx)
	if !ok1 || !ok2 || retried >= sessionBarRechecks || retried >= maxRetry {
		return 0, false
	}
	return retried + 1, true
}
