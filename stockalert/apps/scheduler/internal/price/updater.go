package price

import (
	"context"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
)

const (
	hourlyUpsertChunk  = 10000 // rows per BulkUpsertHourlyPrices call
	defaultDailyConc   = 25    // used when DailyConcurrency <= 0
	defaultWeeklyConc  = 25    // used when WeeklyConcurrency <= 0
	defaultMonthlyConc = 25    // used when MonthlyConcurrency <= 0
	defaultHourlyConc  = 25    // used when HourlyConcurrency <= 0
)

// Updater orchestrates FMP API calls and upserts prices via sqlc.
type Updater struct {
	queries            *db.Queries
	fmp                FMPFetcher
	logger             *slog.Logger
	dailyConcurrency   int
	weeklyConcurrency  int
	monthlyConcurrency int
	hourlyConcurrency  int
}

// NewUpdater creates an Updater. dailyConc, weeklyConc, monthlyConc, hourlyConc are max parallel FMP fetches per timeframe (0 = use defaults).
func NewUpdater(queries *db.Queries, fmp FMPFetcher, logger *slog.Logger, dailyConc, weeklyConc, monthlyConc, hourlyConc int) *Updater {
	if logger == nil {
		logger = slog.Default()
	}
	d := dailyConc
	if d <= 0 {
		d = defaultDailyConc
	}
	w := weeklyConc
	if w <= 0 {
		w = defaultWeeklyConc
	}
	mo := monthlyConc
	if mo <= 0 {
		mo = defaultMonthlyConc
	}
	h := hourlyConc
	if h <= 0 {
		h = defaultHourlyConc
	}
	return &Updater{
		queries:            queries,
		fmp:                fmp,
		logger:             logger.With("component", "price_updater"),
		dailyConcurrency:   d,
		weeklyConcurrency:  w,
		monthlyConcurrency: mo,
		hourlyConcurrency:  h,
	}
}

// UpdateForExchange updates prices for all tickers on the given exchange and timeframe.
// Returns price stats for Discord. For hourly, only runs when exchange is open (caller checks).
func (u *Updater) UpdateForExchange(ctx context.Context, exchange, timeframe string) (*discord.PriceStats, error) {
	tickers, err := u.tickersForExchange(ctx, exchange)
	if err != nil {
		return nil, err
	}
	return u.UpdateTickers(ctx, exchange, timeframe, tickers)
}

// UpdateTickers updates prices for the given tickers only (the hourly job
// passes just the tickers its alerts need — see internal/hourlyneed).
func (u *Updater) UpdateTickers(ctx context.Context, exchange, timeframe string, tickers []string) (*discord.PriceStats, error) {
	start := time.Now()
	stats := &discord.PriceStats{Total: len(tickers)}

	u.logger.Info("starting price update",
		"exchange", exchange,
		"timeframe", timeframe,
		"ticker_count", len(tickers),
	)

	if len(tickers) == 0 {
		u.logger.Info("no tickers found, skipping price update", "exchange", exchange)
		return stats, nil
	}

	switch timeframe {
	case "daily":
		updated, failed := u.updateDaily(ctx, exchange, tickers)
		stats.Updated = updated
		stats.Failed = failed
	case "weekly":
		updated, failed := u.updateWeekly(ctx, exchange, tickers)
		stats.Updated = updated
		stats.Failed = failed
	case "monthly":
		updated, failed := u.updateMonthly(ctx, exchange, tickers)
		stats.Updated = updated
		stats.Failed = failed
	case "hourly":
		updated, failed, herr := u.updateHourly(ctx, exchange, tickers)
		stats.Updated = updated
		stats.Failed = failed
		if herr != nil {
			return stats, herr
		}
	}

	u.logger.Info("price update complete",
		"exchange", exchange,
		"timeframe", timeframe,
		"updated", stats.Updated,
		"failed", stats.Failed,
		"total", stats.Total,
		"duration_ms", time.Since(start).Milliseconds(),
	)
	return stats, nil
}

func (u *Updater) tickersForExchange(ctx context.Context, exchange string) ([]string, error) {
	rows, err := u.queries.ListStockMetadataForAlerts(ctx)
	if err != nil {
		return nil, err
	}
	var tickers []string
	for _, r := range rows {
		if !r.Exchange.Valid {
			continue
		}
		if r.Exchange.String == exchange {
			tickers = append(tickers, r.Symbol)
		}
	}
	return tickers, nil
}

func (u *Updater) updateDaily(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	conc := u.dailyConcurrency
	if conc <= 0 {
		conc = defaultDailyConc
	}
	fetched, updated, failed := u.refreshDaily(ctx, exchange, tickers, conc, "daily")
	// A finished day FMP revised since its week or month was built: that period again (revised_periods.go).
	weeks, months, err := revisedPeriods(ctx, u.queries, exchange, fetched, time.Now())
	if err != nil {
		u.logger.Warn("rebuilding weeks and months after revised days failed", "exchange", exchange, "error", err)
	}
	if weeks+months > 0 {
		u.logger.Info("rebuilt weeks and months whose days were revised", "exchange", exchange, "weeks", weeks, "months", months)
	}
	return updated, failed
}

// updateWeekly refreshes daily bars (incrementally) and rebuilds weekly bars
// from them: every week of a fully re-downloaded ticker, otherwise the last
// five weeks from stored dailies. It refreshes dailies itself so it never
// depends on the same-day daily job having run first. A week that hasn't
// finished (a manual run mid-week) is skipped rather than stored as a partial
// bar (calendar.BarPeriodClosed).
func (u *Updater) updateWeekly(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	conc := u.weeklyConcurrency
	if conc <= 0 {
		conc = defaultWeeklyConc
	}
	fetched, _, failed := u.refreshDaily(ctx, exchange, tickers, conc, "weekly")
	now := time.Now()
	rowsByTicker := u.dailyRowsForResample(ctx, fetched, weekResampleStart(now.UTC()))
	for _, f := range fetched {
		if f.whole {
			updated++ // refreshDaily rebuilt every week
			continue
		}
		// A week that hasn't finished is skipped, not stored partial.
		if _, err := writeWeeks(ctx, u.queries, exchange, f.ticker, resampleDailyToWeekly(rowsByTicker[f.ticker]), now); err != nil {
			u.logger.Warn("UpsertWeeklyPrice failed", "ticker", f.ticker, "error", err)
			failed++
			continue
		}
		updated++
	}
	return updated, failed
}

type weeklyBar struct {
	WeekEnding time.Time
	Open       float64
	High       float64
	Low        float64
	Close      float64
	Volume     int64
}

// resampleDailyToWeekly builds the weeks of `rows` by the one rule, calendar.WeeklyBars (Monday to Sunday,
// stamped Friday), oldest first.
func resampleDailyToWeekly(rows []DailyRow) []weeklyBar {
	ps := calendar.WeeklyBars(dayBars(rows))
	if len(ps) == 0 {
		return nil
	}
	out := make([]weeklyBar, 0, len(ps))
	for _, p := range ps {
		out = append(out, weeklyBar{WeekEnding: p.End, Open: p.Open, High: p.High, Low: p.Low, Close: p.Close, Volume: p.Volume})
	}
	return out
}

// dayBars is `rows` as the period rule reads them.
func dayBars(rows []DailyRow) []calendar.DayBar {
	out := make([]calendar.DayBar, len(rows))
	for i, r := range rows {
		out[i] = calendar.DayBar{Date: r.Date, Open: r.Open, High: r.High, Low: r.Low, Close: r.Close, Volume: r.Volume}
	}
	return out
}

// updateMonthly mirrors updateWeekly: incremental daily refresh, then monthly
// bars rebuilt from all fetched rows (full download) or the last three months
// of stored dailies.
func (u *Updater) updateMonthly(ctx context.Context, exchange string, tickers []string) (updated, failed int) {
	conc := u.monthlyConcurrency
	if conc <= 0 {
		conc = defaultMonthlyConc
	}
	fetched, _, failed := u.refreshDaily(ctx, exchange, tickers, conc, "monthly")
	now := time.Now()
	rowsByTicker := u.dailyRowsForResample(ctx, fetched, monthResampleStart(now.UTC()))
	for _, f := range fetched {
		if f.whole {
			updated++ // refreshDaily rebuilt every month
			continue
		}
		// A month that hasn't finished is skipped, not stored partial.
		if _, err := writeMonths(ctx, u.queries, exchange, f.ticker, resampleDailyToMonthly(rowsByTicker[f.ticker]), now); err != nil {
			u.logger.Warn("UpsertMonthlyPrice failed", "ticker", f.ticker, "error", err)
			failed++
			continue
		}
		updated++
	}
	return updated, failed
}

type monthlyBar struct {
	MonthEnding time.Time
	Open        float64
	High        float64
	Low         float64
	Close       float64
	Volume      int64
}

// resampleDailyToMonthly builds the calendar months of `rows` by the one rule, calendar.MonthlyBars
// (stamped with each month's last daily bar), oldest first.
func resampleDailyToMonthly(rows []DailyRow) []monthlyBar {
	ps := calendar.MonthlyBars(dayBars(rows))
	if len(ps) == 0 {
		return nil
	}
	out := make([]monthlyBar, 0, len(ps))
	for _, p := range ps {
		out = append(out, monthlyBar{MonthEnding: p.End, Open: p.Open, High: p.High, Low: p.Low, Close: p.Close, Volume: p.Volume})
	}
	return out
}

type hourlyFetchResult struct {
	ticker string
	rows   []HourlyRow
	err    error
}

func (u *Updater) updateHourly(ctx context.Context, exchange string, tickers []string) (updated, failed int, err error) {
	_ = calendar.GetHourlyAlignment(exchange)

	conc := u.hourlyConcurrency
	if conc <= 0 {
		conc = defaultHourlyConc
	}
	results := make(chan hourlyFetchResult, len(tickers))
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
			rows, err := u.fmp.FetchHourly(ctx, t)
			if err != nil {
				results <- hourlyFetchResult{ticker: t, err: err}
				return
			}
			results <- hourlyFetchResult{ticker: t, rows: rows}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	var tickersCol []string
	var datetimesCol []pgtype.Timestamptz
	var opensCol, highsCol, lowsCol []float64
	var closesCol []float64
	var volumesCol []int64

	// FMP returns intraday candle timestamps in the exchange's local time; load
	// that zone so they convert to true UTC before storage.
	loc := fmpTimezoneFor(exchange)

	// Count a ticker as "updated" only once its rows are actually persisted
	// below — not merely fetched. A successful fetch that returns no new candles
	// is a no-op, not an update, and must not inflate the count or mask a failed
	// write as success.
	tickersWithRows := make(map[string]struct{})
	for r := range results {
		if r.err != nil {
			u.logger.Warn("FMP hourly fetch error", "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		// FMP includes the candle still forming; keep only closed candles so
		// alerts evaluate the hour that just ended (see ClosedHourlyRows).
		rows := ClosedHourlyRows(r.rows, exchange, loc, time.Now())
		if len(rows) == 0 {
			continue
		}
		for _, row := range rows {
			t, perr := time.ParseInLocation("2006-01-02 15:04:05", row.Date, loc)
			if perr != nil {
				t, _ = time.Parse(time.RFC3339, row.Date)
			}
			tickersCol = append(tickersCol, r.ticker)
			datetimesCol = append(datetimesCol, pgtype.Timestamptz{Time: t.UTC(), Valid: true})
			opensCol = append(opensCol, row.Open)
			highsCol = append(highsCol, row.High)
			lowsCol = append(lowsCol, row.Low)
			closesCol = append(closesCol, row.Close)
			volumesCol = append(volumesCol, int64(row.Volume))
		}
		tickersWithRows[r.ticker] = struct{}{}
	}

	if len(tickersCol) == 0 {
		return 0, failed, nil
	}

	// Bulk upsert in chunks to avoid huge single query. If any chunk fails, no
	// hourly data can be reliably counted as written: report the tickers that
	// had data as failed and surface the error so the job is recorded as failed
	// (reportError), rather than a false "N updated, 0 failed" success.
	for i := 0; i < len(tickersCol); i += hourlyUpsertChunk {
		end := i + hourlyUpsertChunk
		if end > len(tickersCol) {
			end = len(tickersCol)
		}
		arg := db.BulkUpsertHourlyPricesParams{
			Column1: tickersCol[i:end],
			Column2: datetimesCol[i:end],
			Column3: opensCol[i:end],
			Column4: highsCol[i:end],
			Column5: lowsCol[i:end],
			Column6: closesCol[i:end],
			Column7: volumesCol[i:end],
		}
		if uerr := u.queries.BulkUpsertHourlyPrices(ctx, arg); uerr != nil {
			u.logger.Error("BulkUpsertHourlyPrices failed", "offset", i, "count", end-i, "error", uerr)
			return 0, failed + len(tickersWithRows), fmt.Errorf("bulk upsert hourly prices: %w", uerr)
		}
	}
	return len(tickersWithRows), failed, nil
}
