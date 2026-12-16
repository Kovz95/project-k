package price

// A ticker's whole stored history, written again.
//
// FMP back-adjusts a ticker's whole daily history for a split (and for the
// smaller adjustments some markets make for rights issues and bonus shares). The
// daily jobs see it when a tail stops matching the stored bars it overlaps. Until
// 2026-12 they then downloaded only the last 750 bars again, so every older bar
// kept the old level: the stored series jumped by the split ratio about three
// years before the split (viz's Price sources report found 268 such names on
// 2026-12-16). No weekly or monthly bar was rebuilt either, except by a weekly or
// monthly job that happened to make the download itself, so those kept the old
// level before their last five weeks or three months.
//
// Now a disagreeing tail downloads the whole history from historyStart again
// (fetchDailyIncremental), and rewriteHistory removes stored days inside it that
// FMP no longer has and rebuilds every weekly and monthly bar from it. The
// history check (history_check.go) finds and repairs what was stored before.

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

// historyStart is the price database's first day: a whole-history download
// starts here.
const historyStart = "2021-03-01"

// priceStore is the part of the generated queries that writes a ticker's
// history (*db.Queries; a fake in tests).
type priceStore interface {
	GetDailyPricesBatch(ctx context.Context, arg db.GetDailyPricesBatchParams) ([]db.GetDailyPricesBatchRow, error)
	GetWeeklyPricesBatch(ctx context.Context, arg db.GetWeeklyPricesBatchParams) ([]db.GetWeeklyPricesBatchRow, error)
	GetMonthlyPricesBatch(ctx context.Context, arg db.GetMonthlyPricesBatchParams) ([]db.GetMonthlyPricesBatchRow, error)
	UpsertDailyPrice(ctx context.Context, arg db.UpsertDailyPriceParams) error
	UpsertWeeklyPrice(ctx context.Context, arg db.UpsertWeeklyPriceParams) error
	UpsertMonthlyPrice(ctx context.Context, arg db.UpsertMonthlyPriceParams) error
	DeleteDailyPricesOnDates(ctx context.Context, arg db.DeleteDailyPricesOnDatesParams) (int64, error)
}

// writeDailyRows upserts one ticker's daily rows.
func writeDailyRows(ctx context.Context, store priceStore, ticker string, rows []DailyRow) error {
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
		if err := store.UpsertDailyPrice(ctx, arg); err != nil {
			return fmt.Errorf("day %s: %w", row.Date, err)
		}
	}
	return nil
}

// writeWeeks upserts the weeks that have finished on the exchange
// (calendar.BarPeriodClosed) and returns how many it wrote.
func writeWeeks(ctx context.Context, store priceStore, exchange, ticker string, weeks []weeklyBar, now time.Time) (int, error) {
	n := 0
	for _, w := range weeks {
		if !calendar.BarPeriodClosed(exchange, w.WeekEnding, now) {
			continue
		}
		arg := db.UpsertWeeklyPriceParams{
			Ticker:     ticker,
			WeekEnding: pgtype.Date{Time: w.WeekEnding, Valid: true},
			Open:       pgtype.Float8{Float64: w.Open, Valid: true},
			High:       pgtype.Float8{Float64: w.High, Valid: true},
			Low:        pgtype.Float8{Float64: w.Low, Valid: true},
			Close:      w.Close,
			Volume:     pgtype.Int8{Int64: w.Volume, Valid: true},
		}
		if err := store.UpsertWeeklyPrice(ctx, arg); err != nil {
			return n, fmt.Errorf("week ending %s: %w", w.WeekEnding.Format("2006-01-02"), err)
		}
		n++
	}
	return n, nil
}

// writeMonths upserts the months that have finished on the exchange and
// returns how many it wrote.
func writeMonths(ctx context.Context, store priceStore, exchange, ticker string, months []monthlyBar, now time.Time) (int, error) {
	n := 0
	for _, mo := range months {
		if !calendar.BarPeriodClosed(exchange, calendar.MonthEnd(mo.MonthEnding), now) {
			continue
		}
		arg := db.UpsertMonthlyPriceParams{
			Ticker:      ticker,
			MonthEnding: pgtype.Date{Time: mo.MonthEnding, Valid: true},
			Open:        pgtype.Float8{Float64: mo.Open, Valid: true},
			High:        pgtype.Float8{Float64: mo.High, Valid: true},
			Low:         pgtype.Float8{Float64: mo.Low, Valid: true},
			Close:       mo.Close,
			Volume:      pgtype.Int8{Int64: mo.Volume, Valid: true},
		}
		if err := store.UpsertMonthlyPrice(ctx, arg); err != nil {
			return n, fmt.Errorf("month ending %s: %w", mo.MonthEnding.Format("2006-01-02"), err)
		}
		n++
	}
	return n, nil
}

// historyRewrite is what rewriteHistory did besides the daily bars.
type historyRewrite struct {
	DaysDeleted int // stored days inside the download that FMP no longer has
	DaysKept    int // the same, kept because there were too many (orphanDays)
	Weeks       int
	Months      int
}

// orphanDays returns the stored days (sorted, "2006-01-02") that fall inside
// the span a whole-history download covers but that it doesn't hold. They keep
// the old level, a spike by the split ratio once the days around them are
// adjusted. More than a few means FMP's download looks incomplete rather than
// that it dropped bad days, so then they are all kept (keep = true).
func orphanDays(stored []string, fetched []DailyRow) (days []string, keep bool) {
	if len(fetched) == 0 {
		return nil, false
	}
	have := make(map[string]bool, len(fetched))
	first, last := fetched[0].Date, fetched[0].Date
	for _, r := range fetched {
		have[r.Date] = true
		if r.Date < first {
			first = r.Date
		}
		if r.Date > last {
			last = r.Date
		}
	}
	for _, d := range stored {
		if d >= first && d <= last && !have[d] {
			days = append(days, d)
		}
	}
	sort.Strings(days)
	limit := len(fetched) / 50
	if limit < 5 {
		limit = 5
	}
	return days, len(days) > limit
}

// rewriteHistory follows a whole-history download that has just been stored
// (rows: storableDailyRows of it): it deletes the stored days inside it that FMP
// no longer has (orphanDays) and rebuilds every finished week and month from it.
func rewriteHistory(ctx context.Context, store priceStore, exchange, ticker string, rows []DailyRow, now time.Time) (historyRewrite, error) {
	var res historyRewrite
	if len(rows) == 0 {
		return res, nil
	}
	first := rows[0].Date
	for _, r := range rows {
		if r.Date < first {
			first = r.Date
		}
	}
	since, err := time.Parse("2006-01-02", first)
	if err != nil {
		return res, fmt.Errorf("first day %q: %w", first, err)
	}
	stored, err := store.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil {
		return res, fmt.Errorf("load stored days: %w", err)
	}
	dates := make([]string, 0, len(stored))
	for _, s := range stored {
		if s.Date.Valid {
			dates = append(dates, s.Date.Time.Format("2006-01-02"))
		}
	}
	gone, keep := orphanDays(dates, rows)
	if keep {
		res.DaysKept = len(gone)
	} else if len(gone) > 0 {
		arg := db.DeleteDailyPricesOnDatesParams{Ticker: ticker}
		for _, d := range gone {
			t, _ := time.Parse("2006-01-02", d)
			arg.Dates = append(arg.Dates, pgtype.Date{Time: t, Valid: true})
		}
		n, err := store.DeleteDailyPricesOnDates(ctx, arg)
		if err != nil {
			return res, fmt.Errorf("delete days FMP no longer has: %w", err)
		}
		res.DaysDeleted = int(n)
	}
	if res.Weeks, err = writeWeeks(ctx, store, exchange, ticker, resampleDailyToWeekly(rows), now); err != nil {
		return res, err
	}
	if res.Months, err = writeMonths(ctx, store, exchange, ticker, resampleDailyToMonthly(rows), now); err != nil {
		return res, err
	}
	return res, nil
}

// storedDailyRows turns stored daily bars into DailyRows, oldest first.
func storedDailyRows(rows []db.GetDailyPricesBatchRow) []DailyRow {
	out := make([]DailyRow, 0, len(rows))
	for _, r := range rows {
		if !r.Date.Valid {
			continue
		}
		out = append(out, DailyRow{
			Date:   r.Date.Time.Format("2006-01-02"),
			Open:   r.Open.Float64,
			High:   r.High.Float64,
			Low:    r.Low.Float64,
			Close:  r.Close,
			Volume: r.Volume.Int64,
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out
}
