package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
)

const (
	dailyFetchLimit = 750
	upsertDailySQL  = `INSERT INTO daily_prices (ticker, date, open, high, low, close, volume)
SELECT unnest($1::text[]), unnest($2::date[]), unnest($3::float8[]), unnest($4::float8[]),
       unnest($5::float8[]), unnest($6::float8[]), unnest($7::bigint[])
ON CONFLICT (ticker, date) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()`
	// The weekly and monthly upserts replace the period's bar: other rows of the
	// ticker in the same Monday-to-Sunday week or calendar month are deleted
	// (as UpsertWeeklyPrice / UpsertMonthlyPrice do in price_queries.sql).
	upsertWeeklySQL = `WITH v AS (
    SELECT unnest($1::text[]) AS ticker, unnest($2::date[]) AS week_ending,
           unnest($3::float8[]) AS open, unnest($4::float8[]) AS high, unnest($5::float8[]) AS low,
           unnest($6::float8[]) AS close, unnest($7::bigint[]) AS volume
), superseded AS (
    DELETE FROM weekly_prices p USING v
    WHERE p.ticker = v.ticker
      AND p.week_ending >= v.week_ending - (EXTRACT(ISODOW FROM v.week_ending)::int - 1)
      AND p.week_ending <= v.week_ending - (EXTRACT(ISODOW FROM v.week_ending)::int - 1) + 6
      AND p.week_ending <> v.week_ending
)
INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume)
SELECT ticker, week_ending, open, high, low, close, volume FROM v
ON CONFLICT (ticker, week_ending) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()`
	upsertHourlySQL = `INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume)
SELECT unnest($1::text[]), unnest($2::timestamptz[]), unnest($3::float8[]), unnest($4::float8[]),
       unnest($5::float8[]), unnest($6::float8[]), unnest($7::bigint[])
ON CONFLICT (ticker, datetime) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()`
	upsertMonthlySQL = `WITH v AS (
    SELECT unnest($1::text[]) AS ticker, unnest($2::date[]) AS month_ending,
           unnest($3::float8[]) AS open, unnest($4::float8[]) AS high, unnest($5::float8[]) AS low,
           unnest($6::float8[]) AS close, unnest($7::bigint[]) AS volume
), superseded AS (
    DELETE FROM monthly_prices p USING v
    WHERE p.ticker = v.ticker
      AND p.month_ending >= date_trunc('month', v.month_ending)::date
      AND p.month_ending < (date_trunc('month', v.month_ending) + INTERVAL '1 month')::date
      AND p.month_ending <> v.month_ending
)
INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume)
SELECT ticker, month_ending, open, high, low, close, volume FROM v
ON CONFLICT (ticker, month_ending) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()`
)

// priceUpdater orchestrates FMP API calls and upserts prices into the DB.
type priceUpdater struct {
	pool    *pgxpool.Pool
	queries *db.Queries
	fmp     fmpFetcher
}

// newPriceUpdater creates a priceUpdater.
func newPriceUpdater(pool *pgxpool.Pool, queries *db.Queries, fmp fmpFetcher) *priceUpdater {
	return &priceUpdater{pool: pool, queries: queries, fmp: fmp}
}

// UpdateForExchange updates prices for all tickers on the given exchange and timeframe.
// Returns price stats for logging and status. For hourly, caller should check exchange is open.
func (u *priceUpdater) UpdateForExchange(ctx context.Context, exchange, timeframe string) (*discord.PriceStats, error) {
	tickers, err := u.tickersForExchange(ctx, exchange)
	if err != nil {
		return nil, err
	}
	stats := &discord.PriceStats{Total: len(tickers)}
	if len(tickers) == 0 {
		return stats, nil
	}

	switch timeframe {
	case "daily":
		stats.Updated, stats.Failed = u.updateDaily(ctx, exchange, tickers)
	case "weekly":
		stats.Updated, stats.Failed = u.updateWeekly(ctx, exchange, tickers)
	case "monthly":
		stats.Updated, stats.Failed = u.updateMonthly(ctx, exchange, tickers)
	case "hourly":
		_ = calendar.GetHourlyAlignment(exchange)
		stats.Updated, stats.Failed = u.updateHourly(ctx, exchange, tickers)
	}
	return stats, nil
}

func (u *priceUpdater) tickersForExchange(ctx context.Context, exchange string) ([]string, error) {
	rows, err := u.queries.ListStockMetadataForAlerts(ctx)
	if err != nil {
		return nil, err
	}
	var tickers []string
	for _, r := range rows {
		if r.Exchange.Valid && r.Exchange.String == exchange {
			tickers = append(tickers, r.Symbol)
		}
	}
	return tickers, nil
}

func (u *priceUpdater) updateDaily(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	var allRows []db.CopyDailyPricesParams
	now := time.Now()
	for _, ticker := range tickers {
		rows, err := u.fmp.FetchDaily(ctx, ticker, dailyFetchLimit)
		if err != nil {
			slog.Warn("fmp daily fetch failed", "ticker", ticker, "error", err)
			failed++
			continue
		}
		for _, r := range storableDailyRows(exchange, rows, now) {
			date, err := time.Parse("2006-01-02", r.Date)
			if err != nil {
				continue
			}
			allRows = append(allRows, db.CopyDailyPricesParams{
				Ticker: ticker,
				Date:   pgtype.Date{Time: date, Valid: true},
				Open:   pgtype.Float8{Float64: r.Open, Valid: true},
				High:   pgtype.Float8{Float64: r.High, Valid: true},
				Low:    pgtype.Float8{Float64: r.Low, Valid: true},
				Close:  r.Close,
				Volume: pgtype.Int8{Int64: r.Volume, Valid: true},
			})
		}
		updated++
	}
	if len(allRows) == 0 {
		return updated, failed
	}
	if err := u.bulkUpsertDaily(ctx, allRows); err != nil {
		slog.Error("bulkUpsertDaily failed", "error", err)
		return 0, len(tickers)
	}
	slog.Info("price daily upserted", "rows", len(allRows), "tickers", updated)
	return updated, failed
}

func (u *priceUpdater) bulkUpsertDaily(ctx context.Context, rows []db.CopyDailyPricesParams) error {
	tickers := make([]string, len(rows))
	dates := make([]pgtype.Date, len(rows))
	opens := make([]pgtype.Float8, len(rows))
	highs := make([]pgtype.Float8, len(rows))
	lows := make([]pgtype.Float8, len(rows))
	closes := make([]float64, len(rows))
	volumes := make([]pgtype.Int8, len(rows))
	for i, r := range rows {
		tickers[i] = r.Ticker
		dates[i] = r.Date
		opens[i] = r.Open
		highs[i] = r.High
		lows[i] = r.Low
		closes[i] = r.Close
		volumes[i] = r.Volume
	}
	_, err := u.pool.Exec(ctx, upsertDailySQL, tickers, dates, opens, highs, lows, closes, volumes)
	return err
}

func (u *priceUpdater) updateWeekly(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	var allRows []db.CopyWeeklyPricesParams
	now := time.Now()
	for _, ticker := range tickers {
		rows, err := u.fmp.FetchDaily(ctx, ticker, dailyFetchLimit)
		if err != nil {
			slog.Warn("fmp daily fetch failed (weekly)", "ticker", ticker, "error", err)
			failed++
			continue
		}
		for _, w := range resampleDailyToWeekly(storableDailyRows(exchange, rows, now)) {
			if !calendar.BarPeriodClosed(exchange, w.weekEnding, now) {
				continue
			}
			allRows = append(allRows, db.CopyWeeklyPricesParams{
				Ticker:     ticker,
				WeekEnding: pgtype.Date{Time: w.weekEnding, Valid: true},
				Open:       pgtype.Float8{Float64: w.open, Valid: true},
				High:       pgtype.Float8{Float64: w.high, Valid: true},
				Low:        pgtype.Float8{Float64: w.low, Valid: true},
				Close:      w.close,
				Volume:     pgtype.Int8{Int64: w.volume, Valid: true},
			})
		}
		updated++
	}
	if len(allRows) == 0 {
		return updated, failed
	}
	if err := u.bulkUpsertWeekly(ctx, allRows); err != nil {
		slog.Error("bulkUpsertWeekly failed", "error", err)
		return 0, len(tickers)
	}
	slog.Info("price weekly upserted", "rows", len(allRows), "tickers", updated)
	return updated, failed
}

func (u *priceUpdater) bulkUpsertWeekly(ctx context.Context, rows []db.CopyWeeklyPricesParams) error {
	tickers := make([]string, len(rows))
	weekEndings := make([]pgtype.Date, len(rows))
	opens := make([]pgtype.Float8, len(rows))
	highs := make([]pgtype.Float8, len(rows))
	lows := make([]pgtype.Float8, len(rows))
	closes := make([]float64, len(rows))
	volumes := make([]pgtype.Int8, len(rows))
	for i, r := range rows {
		tickers[i] = r.Ticker
		weekEndings[i] = r.WeekEnding
		opens[i] = r.Open
		highs[i] = r.High
		lows[i] = r.Low
		closes[i] = r.Close
		volumes[i] = r.Volume
	}
	_, err := u.pool.Exec(ctx, upsertWeeklySQL, tickers, weekEndings, opens, highs, lows, closes, volumes)
	return err
}

func (u *priceUpdater) updateMonthly(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	var allRows []db.CopyMonthlyPricesParams
	now := time.Now()
	for _, ticker := range tickers {
		rows, err := u.fmp.FetchDaily(ctx, ticker, dailyFetchLimit)
		if err != nil {
			slog.Warn("fmp daily fetch failed (monthly)", "ticker", ticker, "error", err)
			failed++
			continue
		}
		for _, m := range resampleDailyToMonthly(storableDailyRows(exchange, rows, now)) {
			if !calendar.BarPeriodClosed(exchange, calendar.MonthEnd(m.monthEnding), now) {
				continue
			}
			allRows = append(allRows, db.CopyMonthlyPricesParams{
				Ticker:      ticker,
				MonthEnding: pgtype.Date{Time: m.monthEnding, Valid: true},
				Open:        pgtype.Float8{Float64: m.open, Valid: true},
				High:        pgtype.Float8{Float64: m.high, Valid: true},
				Low:         pgtype.Float8{Float64: m.low, Valid: true},
				Close:       m.close,
				Volume:      pgtype.Int8{Int64: m.volume, Valid: true},
			})
		}
		updated++
	}
	if len(allRows) == 0 {
		return updated, failed
	}
	if err := u.bulkUpsertMonthly(ctx, allRows); err != nil {
		slog.Error("bulkUpsertMonthly failed", "error", err)
		return 0, len(tickers)
	}
	slog.Info("price monthly upserted", "rows", len(allRows), "tickers", updated)
	return updated, failed
}

func (u *priceUpdater) bulkUpsertMonthly(ctx context.Context, rows []db.CopyMonthlyPricesParams) error {
	tickers := make([]string, len(rows))
	monthEndings := make([]pgtype.Date, len(rows))
	opens := make([]pgtype.Float8, len(rows))
	highs := make([]pgtype.Float8, len(rows))
	lows := make([]pgtype.Float8, len(rows))
	closes := make([]float64, len(rows))
	volumes := make([]pgtype.Int8, len(rows))
	for i, r := range rows {
		tickers[i] = r.Ticker
		monthEndings[i] = r.MonthEnding
		opens[i] = r.Open
		highs[i] = r.High
		lows[i] = r.Low
		closes[i] = r.Close
		volumes[i] = r.Volume
	}
	_, err := u.pool.Exec(ctx, upsertMonthlySQL, tickers, monthEndings, opens, highs, lows, closes, volumes)
	return err
}

func (u *priceUpdater) updateHourly(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	// FMP returns intraday candle timestamps in the exchange's local time; load
	// that zone so they convert to true UTC before storage.
	loc := calendar.LocationFor(exchange)
	var allRows []db.CopyHourlyPricesParams
	for _, ticker := range tickers {
		rows, err := u.fmp.FetchHourly(ctx, ticker)
		if err != nil {
			slog.Warn("fmp hourly fetch failed", "ticker", ticker, "error", err)
			failed++
			continue
		}
		opens := make([]time.Time, len(rows))
		var parsed []time.Time
		for i, r := range rows {
			t, err := time.ParseInLocation("2006-01-02 15:04:05", r.Date, loc)
			if err != nil {
				t, _ = time.Parse(time.RFC3339, r.Date)
			}
			opens[i] = t
			if !t.IsZero() {
				parsed = append(parsed, t)
			}
		}
		// FMP includes the candle still forming; store only closed candles, as
		// the scheduled hourly job does (calendar.HourlyCandleClosed).
		closed := calendar.HourlyCandleClosed(exchange, parsed, time.Now())
		for i, r := range rows {
			t := opens[i]
			if !t.IsZero() && !closed(t) {
				continue
			}
			allRows = append(allRows, db.CopyHourlyPricesParams{
				Ticker:   ticker,
				Datetime: pgtype.Timestamptz{Time: t.UTC(), Valid: true},
				Open:     pgtype.Float8{Float64: r.Open, Valid: true},
				High:     pgtype.Float8{Float64: r.High, Valid: true},
				Low:      pgtype.Float8{Float64: r.Low, Valid: true},
				Close:    r.Close,
				Volume:   pgtype.Int8{Int64: int64(r.Volume), Valid: true},
			})
		}
		updated++
	}
	if len(allRows) == 0 {
		return updated, failed
	}
	if err := u.bulkUpsertHourly(ctx, allRows); err != nil {
		slog.Error("bulkUpsertHourly failed", "error", err)
		return 0, len(tickers)
	}
	slog.Info("price hourly upserted", "rows", len(allRows), "tickers", updated)
	return updated, failed
}

func (u *priceUpdater) bulkUpsertHourly(ctx context.Context, rows []db.CopyHourlyPricesParams) error {
	tickers := make([]string, len(rows))
	datetimes := make([]pgtype.Timestamptz, len(rows))
	opens := make([]pgtype.Float8, len(rows))
	highs := make([]pgtype.Float8, len(rows))
	lows := make([]pgtype.Float8, len(rows))
	closes := make([]float64, len(rows))
	volumes := make([]pgtype.Int8, len(rows))
	for i, r := range rows {
		tickers[i] = r.Ticker
		datetimes[i] = r.Datetime
		opens[i] = r.Open
		highs[i] = r.High
		lows[i] = r.Low
		closes[i] = r.Close
		volumes[i] = r.Volume
	}
	_, err := u.pool.Exec(ctx, upsertHourlySQL, tickers, datetimes, opens, highs, lows, closes, volumes)
	return err
}

type weeklyBar struct {
	weekEnding time.Time
	open       float64
	high       float64
	low        float64
	close      float64
	volume     int64
}

func resampleDailyToWeekly(rows []dailyRow) []weeklyBar {
	type dated struct {
		date time.Time
		r    dailyRow
	}
	var list []dated
	for _, r := range rows {
		date, err := time.Parse("2006-01-02", r.Date)
		if err != nil {
			continue
		}
		list = append(list, dated{date, r})
	}
	for i := 0; i < len(list); i++ {
		for j := i + 1; j < len(list); j++ {
			if list[j].date.Before(list[i].date) {
				list[i], list[j] = list[j], list[i]
			}
		}
	}
	byWeek := make(map[string]*weeklyBar)
	for _, d := range list {
		date, r := d.date, d.r
		// A weekend session joins the Monday-to-Sunday week it ends.
		friday := calendar.WeekEndingFriday(date)
		key := friday.Format("2006-01-02")
		if b, ok := byWeek[key]; ok {
			if r.High > b.high {
				b.high = r.High
			}
			if r.Low < b.low {
				b.low = r.Low
			}
			b.close = r.Close
			b.volume += r.Volume
		} else {
			byWeek[key] = &weeklyBar{
				weekEnding: friday,
				open:       r.Open,
				high:       r.High,
				low:        r.Low,
				close:      r.Close,
				volume:     r.Volume,
			}
		}
	}
	var out []weeklyBar
	for _, b := range byWeek {
		out = append(out, *b)
	}
	return out
}

type monthlyBar struct {
	monthEnding time.Time
	open        float64
	high        float64
	low         float64
	close       float64
	volume      int64
}

// resampleDailyToMonthly groups daily rows by calendar month. month_ending is the
// last daily bar's date in each month; Open=first, Close=last, High/Low=max/min,
// Volume=sum. Mirrors resampleDailyToWeekly.
func resampleDailyToMonthly(rows []dailyRow) []monthlyBar {
	type dated struct {
		date time.Time
		r    dailyRow
	}
	var list []dated
	for _, r := range rows {
		date, err := time.Parse("2006-01-02", r.Date)
		if err != nil {
			continue
		}
		list = append(list, dated{date, r})
	}
	for i := 0; i < len(list); i++ {
		for j := i + 1; j < len(list); j++ {
			if list[j].date.Before(list[i].date) {
				list[i], list[j] = list[j], list[i]
			}
		}
	}
	byMonth := make(map[string]*monthlyBar)
	for _, d := range list {
		date, r := d.date, d.r
		key := date.Format("2006-01")
		if b, ok := byMonth[key]; ok {
			if r.High > b.high {
				b.high = r.High
			}
			if r.Low < b.low {
				b.low = r.Low
			}
			b.close = r.Close
			b.volume += r.Volume
			b.monthEnding = date // ascending order → last date in month
		} else {
			byMonth[key] = &monthlyBar{
				monthEnding: date,
				open:        r.Open,
				high:        r.High,
				low:         r.Low,
				close:       r.Close,
				volume:      r.Volume,
			}
		}
	}
	var out []monthlyBar
	for _, b := range byMonth {
		out = append(out, *b)
	}
	return out
}

// storableDailyRows drops the FMP rows whose daily bar isn't final yet on the
// exchange (calendar.DailyBarFinal), so a weekly or monthly bar is never built
// from today's intraday snapshot, weekend-dated bars on an exchange that never
// trades at weekends (calendar.WeekendDuplicates), and bars FMP holds for a day the exchange was
// closed (calendar.ClosedDayBar), and bars dated before the database's first
// day (calendar.BeforeHistoryStart, 2003). Rows with an unparseable date are kept.
func storableDailyRows(exchange string, rows []dailyRow, now time.Time) []dailyRow {
	dates := make([]time.Time, len(rows))
	parsed := make([]bool, len(rows))
	for i, r := range rows {
		if d, err := time.Parse("2006-01-02", r.Date); err == nil {
			dates[i], parsed[i] = d, true
		}
	}
	dup := calendar.WeekendDuplicates(exchange, dates)
	out := make([]dailyRow, 0, len(rows))
	for i, r := range rows {
		if parsed[i] && (dup[i] || calendar.ClosedDayBar(exchange, dates[i]) || calendar.BeforeHistoryStart(dates[i]) ||
			!calendar.DailyBarFinal(exchange, dates[i], now)) {
			continue
		}
		out = append(out, r)
	}
	return out
}
