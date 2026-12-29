package price

import (
	"context"
	"math"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

// Incremental daily refresh.
//
// FMP bills bandwidth, and re-downloading 750 days per ticker per run just to
// add one new bar is what exhausted the plan. When the DB already holds a
// ticker's recent bars, only the last dailyTailLimit bars are fetched; they
// overlap bars we already have. Otherwise the ticker's whole history is
// downloaded (from FMP's first bar, historyFrom) and written over the stored one
// (rewriteHistory, history.go), when:
//   - those overlapping closes disagree (a split, a back-adjustment, a corrected
//     history);
//   - there is too little overlap to tell;
//   - the ticker has no stored bars (new);
//   - its newest stored bar is older than dailyRecentLookback days and FMP's
//     tail has newer ones (a gap, which may hide a split).
//
// A ticker whose stored bars stopped and whose tail has nothing newer (it
// stopped trading) gets the tail only, every run, not its whole history.
// Until 2026-12-17 every case but the first downloaded the last 750 bars.
const (
	dailyTailLimit      = 15   // bars per incremental FMP request
	dailyRecentLookback = 30   // calendar days of DB bars loaded for the overlap check
	dailyMinOverlapBars = 2    // overlapping bars that must match before a tail is trusted
	dailyOverlapRelTol  = 2e-4 // relative close tolerance for "same bar"
)

// dailyFetch is one ticker's fetched daily rows.
type dailyFetch struct {
	ticker string
	rows   []DailyRow
	// stopped: no stored bar in dailyRecentLookback days and none newer in FMP's
	// tail (the ticker stopped trading); only its tail was fetched.
	stopped bool
	full    bool // more than a tail was downloaded: always the whole history (whole)
	whole   bool // rows are the ticker's whole history: rewriteHistory follows
	err     error
}

// recentDB holds a ticker's recent stored closes for the overlap check.
type recentDB struct {
	closes map[string]float64 // "2006-01-02" -> close
	newest string             // newest stored date
}

// loadRecentDaily loads each ticker's stored closes for the last
// dailyRecentLookback days in one query. ok is false when the query failed:
// then nothing can be checked, and every ticker gets its tail only (a whole
// history for every ticker of an exchange would be gigabytes).
func (u *Updater) loadRecentDaily(ctx context.Context, tickers []string) (recent map[string]*recentDB, ok bool) {
	since := time.Now().UTC().AddDate(0, 0, -dailyRecentLookback)
	rows, err := u.queries.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   tickers,
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil {
		u.logger.Warn("load recent daily bars failed; fetching tails only, unchecked", "error", err)
		return nil, false
	}
	out := make(map[string]*recentDB)
	for _, r := range rows {
		if !r.Date.Valid {
			continue
		}
		d := r.Date.Time.Format("2006-01-02")
		rec := out[r.Ticker]
		if rec == nil {
			rec = &recentDB{closes: make(map[string]float64)}
			out[r.Ticker] = rec
		}
		rec.closes[d] = r.Close
		if d > rec.newest {
			rec.newest = d
		}
	}
	return out, true
}

// newestStored returns the newest stored daily date ("2006-01-02") of each of
// tickers that has any, one index probe each.
func (u *Updater) newestStored(ctx context.Context, tickers []string) (map[string]string, error) {
	out := make(map[string]string, len(tickers))
	if len(tickers) == 0 {
		return out, nil
	}
	rows, err := u.queries.NewestDailyDates(ctx, tickers)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		if r.Date.Valid {
			out[r.Ticker] = r.Date.Time.Format("2006-01-02")
		}
	}
	return out, nil
}

// tailMatches reports whether a tail fetch agrees with the stored bars it
// overlaps. The newest stored bar is skipped (it may have been written before
// the session's final print). Needs at least dailyMinOverlapBars compared.
func tailMatches(tail []DailyRow, rec *recentDB) bool {
	compared, disagree := tailCompare(tail, rec)
	return !disagree && compared >= dailyMinOverlapBars
}

// tailCompare compares a tail fetch with the stored bars it overlaps (the
// newest stored bar skipped): how many it compared, and whether any of them
// disagreed.
func tailCompare(tail []DailyRow, rec *recentDB) (compared int, disagree bool) {
	if rec == nil {
		return 0, false
	}
	for _, row := range tail {
		if row.Date == rec.newest {
			continue
		}
		old, ok := rec.closes[row.Date]
		if !ok {
			continue
		}
		den := math.Max(math.Abs(old), 1e-9)
		if math.Abs(row.Close-old)/den > dailyOverlapRelTol {
			return compared, true
		}
		compared++
	}
	return compared, false
}

// fetchDailyIncremental fetches daily rows for every ticker with up to conc
// parallel FMP requests: a short tail when the stored history checks out or
// has stopped, the whole history otherwise (see the top of this file). keep
// returns the rows the writers would store (storableDailyRows); nil keeps all.
func (u *Updater) fetchDailyIncremental(ctx context.Context, tickers []string, conc int, keep func([]DailyRow) []DailyRow) []dailyFetch {
	recent, checked := u.loadRecentDaily(ctx, tickers)
	var older []string
	for _, t := range tickers {
		if checked && recent[t] == nil {
			older = append(older, t)
		}
	}
	newest, err := u.newestStored(ctx, older)
	if err != nil {
		u.logger.Warn("load newest stored daily dates failed; fetching tails only for tickers without recent bars", "error", err)
		newest = nil
	}
	stopped := 0

	results := make(chan dailyFetch, len(tickers))
	sem := make(chan struct{}, conc)
	var wg sync.WaitGroup
	for _, ticker := range tickers {
		if ctx.Err() != nil {
			break
		}
		wg.Add(1)
		t := ticker
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			switch {
			case !checked:
				results <- u.fetchTail(ctx, t)
			case recent[t] != nil:
				results <- u.fetchOne(ctx, t, recent[t], "", keep)
			case newest == nil:
				results <- u.fetchTail(ctx, t)
			default:
				results <- u.fetchOne(ctx, t, nil, newest[t], keep)
			}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	out := make([]dailyFetch, 0, len(tickers))
	var tail, whole, failed int
	for r := range results {
		switch {
		case r.err != nil:
			failed++
		case r.whole:
			whole++
		default:
			tail++
			if r.stopped {
				stopped++
			}
		}
		out = append(out, r)
	}
	u.logger.Info("daily FMP fetch", "tail", tail, "full", 0, "whole_history", whole, "failed", failed,
		"stopped", stopped, "unchecked", !checked, "tail_bars", dailyTailLimit, "history_from", historyFrom)
	return out
}

// fetchTail fetches a ticker's last dailyTailLimit bars, unchecked.
func (u *Updater) fetchTail(ctx context.Context, t string) dailyFetch {
	rows, err := u.fmp.FetchDaily(ctx, t, dailyTailLimit)
	return dailyFetch{ticker: t, rows: rows, err: err}
}

// fetchWhole fetches a ticker's whole history.
func (u *Updater) fetchWhole(ctx context.Context, t string) dailyFetch {
	rows, err := u.fmp.FetchDailyRange(ctx, t, historyFrom, "")
	return dailyFetch{ticker: t, rows: rows, full: true, whole: true, err: err}
}

// fetchOne fetches one ticker's daily rows. rec is its stored bars of the last
// dailyRecentLookback days; without them (nil), newest is its newest stored
// date ("" = none stored).
func (u *Updater) fetchOne(ctx context.Context, t string, rec *recentDB, newest string, keep func([]DailyRow) []DailyRow) dailyFetch {
	if rec == nil && newest == "" {
		return u.fetchWhole(ctx, t) // new
	}
	tail, err := u.fmp.FetchDaily(ctx, t, dailyTailLimit)
	if err != nil {
		return dailyFetch{ticker: t, err: err}
	}
	if rec == nil {
		// Only a day the writers would store: a Saturday copy of Friday's bar, or
		// a closed day, would otherwise bring the whole history down every run.
		after := tail
		if keep != nil {
			after = keep(tail)
		}
		for _, r := range after {
			if r.Date > newest {
				return u.fetchWhole(ctx, t) // a gap: FMP has bars after the stored ones
			}
		}
		return dailyFetch{ticker: t, rows: tail, stopped: true}
	}
	if tailMatches(tail, rec) {
		return dailyFetch{ticker: t, rows: tail}
	}
	// FMP has adjusted the ticker's history (a split: every stored bar before it
	// is at the old level), or too few bars overlap to tell.
	return u.fetchWhole(ctx, t)
}

// upsertDailyRows writes one ticker's daily rows.
func (u *Updater) upsertDailyRows(ctx context.Context, ticker string, rows []DailyRow) error {
	if err := writeDailyRows(ctx, u.queries, ticker, rows); err != nil {
		u.logger.Warn("writing daily bars failed", "ticker", ticker, "error", err)
		return err
	}
	return nil
}

// refreshDaily fetches (incrementally) and stores daily bars. It returns the
// fetches that succeeded and stored cleanly, plus updated/failed counts. Bars
// that aren't final yet on the exchange, and weekend-dated bars on an exchange
// that never trades at weekends (storableDailyRows), are neither stored nor
// returned for resampling. A
// ticker whose whole history was downloaded again (whole) has its weekly and
// monthly bars rebuilt here, in every job (rewriteHistory).
func (u *Updater) refreshDaily(ctx context.Context, exchange string, tickers []string, conc int, label string) (ok []dailyFetch, updated, failed int) {
	now := time.Now()
	dropped, removed := 0, int64(0)
	rewritten, daysDeleted, daysKept, dividends := 0, 0, 0, 0
	keep := func(rows []DailyRow) []DailyRow { return storableDailyRows(exchange, rows, now) }
	for _, r := range u.fetchDailyIncremental(ctx, tickers, conc, keep) {
		if r.err != nil {
			u.logger.Warn("FMP daily fetch error", "job", label, "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		if dups := weekendDuplicateDates(exchange, r.rows); len(dups) > 0 {
			removed += u.deleteDailyDates(ctx, label, r.ticker, dups)
		}
		r.rows = u.fillFuturesDays(ctx, exchange, r.ticker, r.rows, now)
		n := len(r.rows)
		r.rows = storableDailyRows(exchange, r.rows, now)
		dropped += n - len(r.rows)
		if err := u.upsertDailyRows(ctx, r.ticker, r.rows); err != nil {
			failed++
			continue
		}
		if r.whole {
			res, err := rewriteHistory(ctx, u.queries, exchange, r.ticker, r.rows, now)
			if err != nil {
				// The dailies are stored; a weekly or monthly job still rebuilds
				// every period from r.rows, as for any full download.
				u.logger.Warn("rebuild after a whole-history download failed", "job", label, "ticker", r.ticker, "error", err)
				r.whole = false
			} else {
				rewritten++
				daysDeleted += res.DaysDeleted
				daysKept += res.DaysKept
				// A split changes the dividends' adjusted amounts too.
				if divs, err := u.fmp.FetchDividends(ctx, r.ticker); err != nil {
					u.logger.Warn("dividends after a whole-history download failed", "job", label, "ticker", r.ticker, "error", err)
				} else if n, _, err := replaceDividends(ctx, u.queries, r.ticker, divs); err != nil {
					u.logger.Warn("writing dividends after a whole-history download failed", "job", label, "ticker", r.ticker, "error", err)
				} else {
					dividends += n
				}
			}
		}
		ok = append(ok, r)
		updated++
	}
	if rewritten > 0 {
		u.logger.Info("rewrote whole daily histories and their weekly and monthly bars", "job", label, "exchange", exchange,
			"tickers", rewritten, "days_fmp_no_longer_has_deleted", daysDeleted, "days_fmp_no_longer_has_kept", daysKept,
			"dividends", dividends)
	}
	if dropped > 0 {
		u.logger.Info("dropped daily bars that aren't final yet or duplicate a weekday bar", "job", label, "exchange", exchange, "bars", dropped)
	}
	if removed > 0 {
		u.logger.Info("deleted stored weekend-dated duplicate daily bars", "job", label, "exchange", exchange, "bars", removed)
	}
	return ok, updated, failed
}

// weekendDuplicateDates returns the dates of the rows that are weekend-dated
// bars on an exchange that never trades at weekends (calendar.WeekendDuplicates).
func weekendDuplicateDates(exchange string, rows []DailyRow) []time.Time {
	dates := make([]time.Time, 0, len(rows))
	for _, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil {
			dates = append(dates, d)
		}
	}
	var out []time.Time
	for i, dup := range calendar.WeekendDuplicates(exchange, dates) {
		if dup {
			out = append(out, dates[i])
		}
	}
	return out
}

// deleteDailyDates removes a ticker's stored daily bars on dates: a weekend-dated
// bar stored before the writers dropped it (until 2026-12-19 only a copy with its
// weekday twin in the same fetch). A failure is logged and otherwise ignored;
// the next fetch that shows it tries again.
func (u *Updater) deleteDailyDates(ctx context.Context, label, ticker string, dates []time.Time) int64 {
	arg := db.DeleteDailyPricesOnDatesParams{Ticker: ticker, Dates: make([]pgtype.Date, len(dates))}
	for i, d := range dates {
		arg.Dates[i] = pgtype.Date{Time: d, Valid: true}
	}
	n, err := u.queries.DeleteDailyPricesOnDates(ctx, arg)
	if err != nil {
		u.logger.Warn("delete weekend-dated duplicate daily bars failed", "job", label, "ticker", ticker, "error", err)
		return 0
	}
	return n
}

// storableDailyRows drops five kinds of FMP row:
//
//   - a bar that isn't final yet on the exchange (calendar.DailyBarFinal):
//     today's bar during the session, and until the regular close + 40
//     minutes, half-days included. It is an intraday snapshot; storing it
//     would let a daily alert, or a weekly or monthly bar built from it, read a
//     partial candle;
//   - a weekend-dated bar on an exchange that never trades at weekends
//     (calendar.WeekendDuplicates): FMP's ASX history and others carry a
//     weekend copy of a weekday bar, or of a suspended listing's frozen price.
//     Stored, it is a session that never happened;
//   - a bar FMP holds for a day the exchange was closed (calendar.ClosedDayBar:
//     the ASX's Anzac Day 2025);
//   - a bar dated before the database's first day (calendar.BeforeHistoryStart,
//     2003): FMP has older ones for some names, but they aren't kept;
//   - a futures bar FMP hasn't filled in yet (calendar.UnfinishedFuturesDay),
//     where fillFuturesDays had no hourly candles to build the day from.
//
// Rows with an unparseable date are kept (the upsert skips them anyway).
func storableDailyRows(exchange string, rows []DailyRow, now time.Time) []DailyRow {
	dates := make([]time.Time, len(rows))
	parsed := make([]bool, len(rows))
	for i, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil {
			dates[i], parsed[i] = d, true
		}
	}
	dup := calendar.WeekendDuplicates(exchange, dates)
	out := make([]DailyRow, 0, len(rows))
	for i, r := range rows {
		if parsed[i] && (dup[i] || calendar.ClosedDayBar(exchange, dates[i]) || calendar.BeforeHistoryStart(dates[i]) ||
			!calendar.DailyBarFinal(exchange, dates[i], now) ||
			calendar.UnfinishedFuturesDay(exchange, dates[i], r.Open, r.High, r.Low, r.Close, now)) {
			continue
		}
		out = append(out, r)
	}
	return out
}

// dailyRowsForResample returns the daily rows to resample for each fetched
// ticker: a full download's rows as-is; for a tail, the stored daily bars since
// `since` (aligned to a period start so the first bucket is complete), loaded
// in one query after the tail was written.
func (u *Updater) dailyRowsForResample(ctx context.Context, fetched []dailyFetch, since time.Time) map[string][]DailyRow {
	out := make(map[string][]DailyRow, len(fetched))
	var tailTickers []string
	for _, f := range fetched {
		if f.full {
			out[f.ticker] = f.rows
		} else {
			tailTickers = append(tailTickers, f.ticker)
		}
	}
	if len(tailTickers) == 0 {
		return out
	}
	rows, err := u.queries.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   tailTickers,
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil {
		u.logger.Warn("load daily bars for resample failed; resampling fetched tail only", "error", err)
		for _, f := range fetched {
			if !f.full {
				out[f.ticker] = f.rows
			}
		}
		return out
	}
	for _, r := range rows {
		if !r.Date.Valid {
			continue
		}
		out[r.Ticker] = append(out[r.Ticker], DailyRow{
			Date:   r.Date.Time.Format("2006-01-02"),
			Open:   r.Open.Float64,
			High:   r.High.Float64,
			Low:    r.Low.Float64,
			Close:  r.Close,
			Volume: r.Volume.Int64,
		})
	}
	return out
}

// weekResampleStart is the Monday four weeks before the current week's Monday:
// rewrites the last five weekly bars from complete weeks of stored dailies.
func weekResampleStart(now time.Time) time.Time {
	d := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	wd := int(d.Weekday())
	if wd == 0 {
		wd = 7
	}
	return d.AddDate(0, 0, -(wd-1)-28)
}

// monthResampleStart is the first day of the month two months back: rewrites
// the last three monthly bars.
func monthResampleStart(now time.Time) time.Time {
	return time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, -2, 0)
}
