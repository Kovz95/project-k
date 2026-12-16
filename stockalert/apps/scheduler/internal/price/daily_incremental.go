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
// FMP bills bandwidth, and re-downloading dailyLimit (750) days per ticker per
// run just to add one new bar is what exhausted the plan. When the DB already
// holds a ticker's recent bars, only the last dailyTailLimit bars are fetched;
// they overlap bars we already have, and if those overlapping closes disagree
// (split / back-adjustment / corrected history) or there is too little overlap
// to tell, the ticker falls back to the full dailyLimit download, which
// rewrites its history exactly as before.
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
	full   bool // true when the full dailyLimit history was downloaded
	err    error
}

// recentDB holds a ticker's recent stored closes for the overlap check.
type recentDB struct {
	closes map[string]float64 // "2006-01-02" -> close
	newest string             // newest stored date
}

// loadRecentDaily loads each ticker's stored closes for the last
// dailyRecentLookback days in one query. On error it returns nil, which makes
// every ticker take the full download (the old behaviour) rather than fail.
func (u *Updater) loadRecentDaily(ctx context.Context, tickers []string) map[string]*recentDB {
	since := time.Now().UTC().AddDate(0, 0, -dailyRecentLookback)
	rows, err := u.queries.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   tickers,
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil {
		u.logger.Warn("load recent daily bars failed; using full downloads", "error", err)
		return nil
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
	return out
}

// tailMatches reports whether a tail fetch agrees with the stored bars it
// overlaps. The newest stored bar is skipped (it may have been written before
// the session's final print). Needs at least dailyMinOverlapBars compared.
func tailMatches(tail []DailyRow, rec *recentDB) bool {
	if rec == nil || len(tail) == 0 {
		return false
	}
	compared := 0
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
			return false
		}
		compared++
	}
	return compared >= dailyMinOverlapBars
}

// fetchDailyIncremental fetches daily rows for every ticker with up to conc
// parallel FMP requests: a short tail when the stored history checks out,
// otherwise the full dailyLimit history.
func (u *Updater) fetchDailyIncremental(ctx context.Context, tickers []string, conc int) []dailyFetch {
	recent := u.loadRecentDaily(ctx, tickers)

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
			if rec := recent[t]; rec != nil {
				tail, err := u.fmp.FetchDaily(ctx, t, dailyTailLimit)
				if err != nil {
					results <- dailyFetch{ticker: t, err: err}
					return
				}
				if tailMatches(tail, rec) {
					results <- dailyFetch{ticker: t, rows: tail}
					return
				}
			}
			rows, err := u.fmp.FetchDaily(ctx, t, dailyLimit)
			results <- dailyFetch{ticker: t, rows: rows, full: true, err: err}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	out := make([]dailyFetch, 0, len(tickers))
	var tail, full, failed int
	for r := range results {
		switch {
		case r.err != nil:
			failed++
		case r.full:
			full++
		default:
			tail++
		}
		out = append(out, r)
	}
	u.logger.Info("daily FMP fetch", "tail", tail, "full", full, "failed", failed,
		"tail_bars", dailyTailLimit, "full_bars", dailyLimit)
	return out
}

// upsertDailyRows writes one ticker's daily rows.
func (u *Updater) upsertDailyRows(ctx context.Context, ticker string, rows []DailyRow) error {
	for _, row := range rows {
		date, err := time.Parse("2006-01-02", row.Date)
		if err != nil {
			continue
		}
		arg := db.UpsertDailyPriceParams{
			Ticker: ticker,
			Date:   pgtype.Date{Time: date, Valid: true},
			Open:   pgtype.Float8{Float64: row.Open, Valid: true},
			High:   pgtype.Float8{Float64: row.High, Valid: true},
			Low:    pgtype.Float8{Float64: row.Low, Valid: true},
			Close:  row.Close,
			Volume: pgtype.Int8{Int64: row.Volume, Valid: true},
		}
		if err := u.queries.UpsertDailyPrice(ctx, arg); err != nil {
			u.logger.Warn("UpsertDailyPrice failed", "ticker", ticker, "date", row.Date, "error", err)
			return err
		}
	}
	return nil
}

// refreshDaily fetches (incrementally) and stores daily bars. It returns the
// fetches that succeeded and stored cleanly, plus updated/failed counts. Bars
// that aren't final yet on the exchange, and weekend copies of a weekday bar
// (storableDailyRows), are neither stored nor returned for resampling.
func (u *Updater) refreshDaily(ctx context.Context, exchange string, tickers []string, conc int, label string) (ok []dailyFetch, updated, failed int) {
	now := time.Now()
	dropped, removed := 0, int64(0)
	for _, r := range u.fetchDailyIncremental(ctx, tickers, conc) {
		if r.err != nil {
			u.logger.Warn("FMP daily fetch error", "job", label, "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		if dups := weekendDuplicateDates(exchange, r.rows); len(dups) > 0 {
			removed += u.deleteDailyDates(ctx, label, r.ticker, dups)
		}
		n := len(r.rows)
		r.rows = storableDailyRows(exchange, r.rows, now)
		dropped += n - len(r.rows)
		if err := u.upsertDailyRows(ctx, r.ticker, r.rows); err != nil {
			failed++
			continue
		}
		ok = append(ok, r)
		updated++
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
// duplicates of a weekday bar in the same fetch (calendar.WeekendDuplicates).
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

// deleteDailyDates removes a ticker's stored daily bars on dates: a weekend
// duplicate stored before FMP published its weekday twin. A failure is logged
// and otherwise ignored; the next fetch that shows both tries again.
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

// storableDailyRows drops three kinds of FMP row:
//
//   - a bar that isn't final yet on the exchange (calendar.DailyBarFinal):
//     today's bar during the session, and until the regular close + 40
//     minutes, half-days included. It is an intraday snapshot; storing it
//     would let a daily alert, or a weekly or monthly bar built from it, read a
//     partial candle;
//   - a weekend-dated duplicate of the adjacent weekday bar
//     (calendar.WeekendDuplicates), which FMP's ASX history and others carry
//     on exchanges that never trade at weekends. Stored, it is a second copy
//     of one session;
//   - a bar FMP holds for a day the exchange was closed (calendar.ClosedDayBar:
//     the ASX's Anzac Day 2025).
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
		if parsed[i] && (dup[i] || calendar.ClosedDayBar(exchange, dates[i]) || !calendar.DailyBarFinal(exchange, dates[i], now)) {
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
