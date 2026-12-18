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
// Now a disagreeing tail downloads the ticker's whole history again, from FMP's
// first bar (fetchDailyIncremental), and rewriteHistory removes stored days
// inside it that FMP no longer has and rebuilds every weekly and monthly bar
// from it. A new ticker gets its whole history the same way. The history check
// (history_check.go) finds and repairs what was stored before.
//
// Until 2026-12-17 a whole history started at 2021-03-01, the database's first
// day then; since then the database holds each ticker's whole FMP history
// (reit-viz/docs/one-price-source-plan.md).

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

// priceStore is the part of the generated queries that writes a ticker's
// history (*db.Queries; a fake in tests).
type priceStore interface {
	GetDailyPricesBatch(ctx context.Context, arg db.GetDailyPricesBatchParams) ([]db.GetDailyPricesBatchRow, error)
	GetWeeklyPricesBatch(ctx context.Context, arg db.GetWeeklyPricesBatchParams) ([]db.GetWeeklyPricesBatchRow, error)
	GetMonthlyPricesBatch(ctx context.Context, arg db.GetMonthlyPricesBatchParams) ([]db.GetMonthlyPricesBatchRow, error)
	BulkUpsertDailyPrices(ctx context.Context, arg db.BulkUpsertDailyPricesParams) (int64, error)
	UpsertWeeklyPrice(ctx context.Context, arg db.UpsertWeeklyPriceParams) error
	UpsertMonthlyPrice(ctx context.Context, arg db.UpsertMonthlyPriceParams) error
	BulkUpsertWeeklyPrices(ctx context.Context, arg db.BulkUpsertWeeklyPricesParams) (int64, error)
	BulkUpsertMonthlyPrices(ctx context.Context, arg db.BulkUpsertMonthlyPricesParams) (int64, error)
	DeleteWeeklyPricesNotIn(ctx context.Context, arg db.DeleteWeeklyPricesNotInParams) (int64, error)
	DeleteMonthlyPricesNotIn(ctx context.Context, arg db.DeleteMonthlyPricesNotInParams) (int64, error)
	DeleteDailyPricesOnDates(ctx context.Context, arg db.DeleteDailyPricesOnDatesParams) (int64, error)
}

// dividendStore writes dividends (*db.Queries; a fake in tests).
type dividendStore interface {
	BulkUpsertDividends(ctx context.Context, arg db.BulkUpsertDividendsParams) (int64, error)
	DeleteDividendsNotIn(ctx context.Context, arg db.DeleteDividendsNotInParams) (int64, error)
}

func pgDate(t time.Time) pgtype.Date { return pgtype.Date{Time: t, Valid: true} }

// writeDailyRows upserts one ticker's daily rows in one statement. A date given
// twice keeps its last row (the statement can't write one row twice); a row
// whose date doesn't parse is skipped.
func writeDailyRows(ctx context.Context, store priceStore, ticker string, rows []DailyRow) error {
	at := make(map[string]int, len(rows))
	arg := db.BulkUpsertDailyPricesParams{Ticker: ticker}
	for _, row := range rows {
		date, err := time.Parse("2006-01-02", row.Date)
		if err != nil {
			continue
		}
		if i, ok := at[row.Date]; ok {
			arg.Opens[i], arg.Highs[i], arg.Lows[i], arg.Closes[i], arg.Volumes[i] = row.Open, row.High, row.Low, row.Close, row.Volume
			continue
		}
		at[row.Date] = len(arg.Dates)
		arg.Dates = append(arg.Dates, pgDate(date))
		arg.Opens = append(arg.Opens, row.Open)
		arg.Highs = append(arg.Highs, row.High)
		arg.Lows = append(arg.Lows, row.Low)
		arg.Closes = append(arg.Closes, row.Close)
		arg.Volumes = append(arg.Volumes, row.Volume)
	}
	if len(arg.Dates) == 0 {
		return nil
	}
	if _, err := store.BulkUpsertDailyPrices(ctx, arg); err != nil {
		return fmt.Errorf("%d days from %s: %w", len(arg.Dates), arg.Dates[0].Time.Format("2006-01-02"), err)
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

// replaceWeeks writes a ticker's finished weeks (calendar.BarPeriodClosed) in
// one statement and deletes every other stored weekly row in the span they
// cover, Monday of the first to Sunday of the last: a week whose days are gone,
// or a second row in one week. It returns the weeks written and rows removed.
func replaceWeeks(ctx context.Context, store priceStore, exchange, ticker string, weeks []weeklyBar, now time.Time) (int, int, error) {
	arg := db.BulkUpsertWeeklyPricesParams{Ticker: ticker}
	for _, w := range weeks {
		if !calendar.BarPeriodClosed(exchange, w.WeekEnding, now) {
			continue
		}
		arg.WeekEndings = append(arg.WeekEndings, pgDate(w.WeekEnding))
		arg.Opens = append(arg.Opens, w.Open)
		arg.Highs = append(arg.Highs, w.High)
		arg.Lows = append(arg.Lows, w.Low)
		arg.Closes = append(arg.Closes, w.Close)
		arg.Volumes = append(arg.Volumes, w.Volume)
	}
	n := len(arg.WeekEndings)
	if n == 0 {
		return 0, 0, nil
	}
	first, last := dateSpan(arg.WeekEndings) // the resampler's order is a map's
	removed, err := store.DeleteWeeklyPricesNotIn(ctx, db.DeleteWeeklyPricesNotInParams{
		Ticker:   ticker,
		FromDate: pgDate(first.AddDate(0, 0, -4)),
		ToDate:   pgDate(last.AddDate(0, 0, 2)),
		Keep:     arg.WeekEndings,
	})
	if err != nil {
		return 0, 0, fmt.Errorf("delete superseded weeks: %w", err)
	}
	if _, err := store.BulkUpsertWeeklyPrices(ctx, arg); err != nil {
		return 0, int(removed), fmt.Errorf("%d weeks: %w", n, err)
	}
	return n, int(removed), nil
}

// replaceMonths is replaceWeeks for months: the span is the first month's first
// day to the last month's last.
func replaceMonths(ctx context.Context, store priceStore, exchange, ticker string, months []monthlyBar, now time.Time) (int, int, error) {
	arg := db.BulkUpsertMonthlyPricesParams{Ticker: ticker}
	for _, mo := range months {
		if !calendar.BarPeriodClosed(exchange, calendar.MonthEnd(mo.MonthEnding), now) {
			continue
		}
		arg.MonthEndings = append(arg.MonthEndings, pgDate(mo.MonthEnding))
		arg.Opens = append(arg.Opens, mo.Open)
		arg.Highs = append(arg.Highs, mo.High)
		arg.Lows = append(arg.Lows, mo.Low)
		arg.Closes = append(arg.Closes, mo.Close)
		arg.Volumes = append(arg.Volumes, mo.Volume)
	}
	n := len(arg.MonthEndings)
	if n == 0 {
		return 0, 0, nil
	}
	first, last := dateSpan(arg.MonthEndings)
	removed, err := store.DeleteMonthlyPricesNotIn(ctx, db.DeleteMonthlyPricesNotInParams{
		Ticker:   ticker,
		FromDate: pgDate(time.Date(first.Year(), first.Month(), 1, 0, 0, 0, 0, time.UTC)),
		ToDate:   pgDate(calendar.MonthEnd(last)),
		Keep:     arg.MonthEndings,
	})
	if err != nil {
		return 0, 0, fmt.Errorf("delete superseded months: %w", err)
	}
	if _, err := store.BulkUpsertMonthlyPrices(ctx, arg); err != nil {
		return 0, int(removed), fmt.Errorf("%d months: %w", n, err)
	}
	return n, int(removed), nil
}

// dateSpan returns the earliest and latest of dates (not empty).
func dateSpan(dates []pgtype.Date) (first, last time.Time) {
	first, last = dates[0].Time, dates[0].Time
	for _, d := range dates[1:] {
		if d.Time.Before(first) {
			first = d.Time
		}
		if d.Time.After(last) {
			last = d.Time
		}
	}
	return first, last
}

// historyRewrite is what rewriteHistory did besides the daily bars.
type historyRewrite struct {
	DaysDeleted   int // stored days inside the download that FMP no longer has
	DaysKept      int // the same, kept because there were too many (orphanDays)
	Weeks         int
	Months        int
	WeeksRemoved  int // stored weekly rows the rebuilt weeks don't have
	MonthsRemoved int
}

// orphanDays returns the stored days (sorted, "2006-01-02") that fall inside
// the span a whole-history download covers but that it doesn't hold. They keep
// the old level, a spike by the split ratio once the days around them are
// adjusted. More than a tenth of the download (at least 5) means FMP's answer
// looks incomplete rather than that it dropped bad days, so then they are all
// kept (keep = true). Until 2026-12-17 the line was a fiftieth, which kept 121
// days on four Taiwanese names whose FMP history had dropped 30 days each.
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
	limit := len(fetched) / 10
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
	if res.Weeks, res.WeeksRemoved, err = replaceWeeks(ctx, store, exchange, ticker, resampleDailyToWeekly(rows), now); err != nil {
		return res, err
	}
	if res.Months, res.MonthsRemoved, err = replaceMonths(ctx, store, exchange, ticker, resampleDailyToMonthly(rows), now); err != nil {
		return res, err
	}
	return res, nil
}

// dividendArgs turns FMP's dividend rows into the bulk upsert's columns: one row
// per ticker and ex-dividend date, none without a date or an amount, and none
// before the database's first day (calendar.HistoryStartDay, as the bars).
// symbolOf gives a row's ticker.
//
// FMP lists two dividends that go ex on the same day as two rows, a regular one
// and a special (Toyota's ¥100 and ¥5 on 2020-09-29; 198 names on 2024-03-28,
// most of them in Tokyo). The price falls by both, so a day's rows are summed:
// the table holds one row a day, and until 2026-12-18 the last row given won.
// Rows identical in every field this endpoint gives are summed too: FMP's newer
// endpoint labels each such pair a regular and a special dividend of the same
// size, and four days of its calendar (8,570 rows, 2019 to 2025) held no
// dividend given twice. summed counts the ticker-days with more than one row.
// A day's record, payment and declaration dates are the first row's that has them.
func dividendArgs(rows []DividendRow, symbolOf func(DividendRow) string) (arg db.BulkUpsertDividendsParams, summed int) {
	opt := func(d *pgtype.Date, s string) {
		if t, err := time.Parse("2006-01-02", s); err == nil && !d.Valid {
			*d = pgDate(t)
		}
	}
	at := map[string]int{}
	more := map[int]bool{}
	for _, r := range rows {
		ticker := symbolOf(r)
		ex, err := time.Parse("2006-01-02", r.Date)
		amount := r.AdjDividend
		if amount == 0 {
			amount = r.Dividend
		}
		if ticker == "" || err != nil || amount == 0 || calendar.BeforeHistoryStart(ex) {
			continue
		}
		key := ticker + " " + r.Date
		i, seen := at[key]
		if !seen {
			i = len(arg.Tickers)
			at[key] = i
			arg.Tickers = append(arg.Tickers, ticker)
			arg.ExDates = append(arg.ExDates, pgDate(ex))
			arg.Amounts = append(arg.Amounts, 0)
			arg.Declared = append(arg.Declared, 0)
			arg.RecordDates = append(arg.RecordDates, pgtype.Date{})
			arg.PaymentDates = append(arg.PaymentDates, pgtype.Date{})
			arg.DeclarationDates = append(arg.DeclarationDates, pgtype.Date{})
		} else if !more[i] {
			more[i] = true
			summed++
		}
		arg.Amounts[i] += amount
		arg.Declared[i] += r.Dividend
		opt(&arg.RecordDates[i], r.RecordDate)
		opt(&arg.PaymentDates[i], r.PaymentDate)
		opt(&arg.DeclarationDates[i], r.DeclarationDate)
	}
	return arg, summed
}

// replaceDividends stores a ticker's whole dividend history from FMP and
// deletes the stored ones it no longer lists. An empty history changes nothing:
// FMP answering none for a ticker that pays is likelier a gap than a fact.
// stored counts the days written, summed those with more than one dividend.
func replaceDividends(ctx context.Context, store dividendStore, ticker string, rows []DividendRow) (stored, summed int, err error) {
	arg, summed := dividendArgs(rows, func(DividendRow) string { return ticker })
	if len(arg.Tickers) == 0 {
		return 0, 0, nil
	}
	if _, err := store.DeleteDividendsNotIn(ctx, db.DeleteDividendsNotInParams{Ticker: ticker, Keep: arg.ExDates}); err != nil {
		return 0, 0, fmt.Errorf("delete dividends FMP no longer lists: %w", err)
	}
	if _, err := store.BulkUpsertDividends(ctx, arg); err != nil {
		return 0, 0, fmt.Errorf("%d dividends: %w", len(arg.Tickers), err)
	}
	return len(arg.Tickers), summed, nil
}

// writeDividendCalendar stores the calendar's dividends of listed tickers.
func writeDividendCalendar(ctx context.Context, store dividendStore, listed map[string]bool, rows []DividendRow) (int, error) {
	arg, _ := dividendArgs(rows, func(r DividendRow) string {
		if listed[r.Symbol] {
			return r.Symbol
		}
		return ""
	})
	if len(arg.Tickers) == 0 {
		return 0, nil
	}
	if _, err := store.BulkUpsertDividends(ctx, arg); err != nil {
		return 0, err
	}
	return len(arg.Tickers), nil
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
