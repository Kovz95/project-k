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
	dailyLimit         = 750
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
		updated, failed := u.updateDaily(ctx, tickers)
		stats.Updated = updated
		stats.Failed = failed
	case "weekly":
		updated, failed := u.updateWeekly(ctx, tickers)
		stats.Updated = updated
		stats.Failed = failed
	case "monthly":
		updated, failed := u.updateMonthly(ctx, tickers)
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

type dailyFetchResult struct {
	ticker string
	rows   []DailyRow
	err    error
}

func (u *Updater) updateDaily(ctx context.Context, tickers []string) (updated, failed int) {
	conc := u.dailyConcurrency
	if conc <= 0 {
		conc = defaultDailyConc
	}
	results := make(chan dailyFetchResult, len(tickers))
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
			rows, err := u.fmp.FetchDaily(ctx, t, dailyLimit)
			if err != nil {
				results <- dailyFetchResult{ticker: t, err: err}
				return
			}
			results <- dailyFetchResult{ticker: t, rows: rows}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	for r := range results {
		if r.err != nil {
			u.logger.Warn("FMP daily fetch error", "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		ok := true
		for _, row := range r.rows {
			date, err := time.Parse("2006-01-02", row.Date)
			if err != nil {
				continue
			}
			arg := db.UpsertDailyPriceParams{
				Ticker: r.ticker,
				Date:   pgtype.Date{Time: date, Valid: true},
				Open:   pgtype.Float8{Float64: row.Open, Valid: true},
				High:   pgtype.Float8{Float64: row.High, Valid: true},
				Low:    pgtype.Float8{Float64: row.Low, Valid: true},
				Close:  row.Close,
				Volume: pgtype.Int8{Int64: row.Volume, Valid: true},
			}
			if err := u.queries.UpsertDailyPrice(ctx, arg); err != nil {
				u.logger.Warn("UpsertDailyPrice failed", "ticker", r.ticker, "date", row.Date, "error", err)
				failed++
				ok = false
				break
			}
		}
		if ok {
			updated++
		}
	}
	return updated, failed
}

type weeklyFetchResult struct {
	ticker string
	rows   []DailyRow
	err    error
}

func (u *Updater) updateWeekly(ctx context.Context, tickers []string) (updated, failed int) {
	conc := u.weeklyConcurrency
	if conc <= 0 {
		conc = defaultWeeklyConc
	}
	results := make(chan weeklyFetchResult, len(tickers))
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
			rows, err := u.fmp.FetchDaily(ctx, t, dailyLimit)
			if err != nil {
				results <- weeklyFetchResult{ticker: t, err: err}
				return
			}
			results <- weeklyFetchResult{ticker: t, rows: rows}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	for r := range results {
		if r.err != nil {
			u.logger.Warn("FMP daily (weekly) fetch error", "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		weekly := resampleDailyToWeekly(r.rows)
		ok := true
		for _, w := range weekly {
			arg := db.UpsertWeeklyPriceParams{
				Ticker:     r.ticker,
				WeekEnding: pgtype.Date{Time: w.WeekEnding, Valid: true},
				Open:       pgtype.Float8{Float64: w.Open, Valid: true},
				High:       pgtype.Float8{Float64: w.High, Valid: true},
				Low:        pgtype.Float8{Float64: w.Low, Valid: true},
				Close:      w.Close,
				Volume:     pgtype.Int8{Int64: w.Volume, Valid: true},
			}
			if err := u.queries.UpsertWeeklyPrice(ctx, arg); err != nil {
				u.logger.Warn("UpsertWeeklyPrice failed", "ticker", r.ticker, "week_ending", w.WeekEnding.Format("2006-01-02"), "error", err)
				failed++
				ok = false
				break
			}
		}
		if ok {
			updated++
		}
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

func resampleDailyToWeekly(rows []DailyRow) []weeklyBar {
	if len(rows) == 0 {
		return nil
	}
	// Sort by date (FMP may return newest first)
	type dated struct {
		date time.Time
		r    DailyRow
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
	// Group by week ending Friday: Open = first day of week, Close = last, High/Low = max/min
	byWeek := make(map[string]*weeklyBar)
	for _, d := range list {
		date, r := d.date, d.r
		weekday := int(date.Weekday())
		if weekday == 0 {
			weekday = 7
		}
		friday := date.AddDate(0, 0, 5-weekday)
		if friday.Before(date) {
			friday = date.AddDate(0, 0, 7)
		}
		key := friday.Format("2006-01-02")
		if b, ok := byWeek[key]; ok {
			if r.High > b.High {
				b.High = r.High
			}
			if r.Low < b.Low || b.Low == 0 {
				b.Low = r.Low
			}
			b.Close = r.Close
			b.Volume += r.Volume
		} else {
			byWeek[key] = &weeklyBar{
				WeekEnding: friday,
				Open:       r.Open,
				High:       r.High,
				Low:        r.Low,
				Close:      r.Close,
				Volume:     r.Volume,
			}
		}
	}
	var out []weeklyBar
	for _, b := range byWeek {
		out = append(out, *b)
	}
	return out
}

type monthlyFetchResult struct {
	ticker string
	rows   []DailyRow
	err    error
}

func (u *Updater) updateMonthly(ctx context.Context, tickers []string) (updated, failed int) {
	conc := u.monthlyConcurrency
	if conc <= 0 {
		conc = defaultMonthlyConc
	}
	results := make(chan monthlyFetchResult, len(tickers))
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
			rows, err := u.fmp.FetchDaily(ctx, t, dailyLimit)
			if err != nil {
				results <- monthlyFetchResult{ticker: t, err: err}
				return
			}
			results <- monthlyFetchResult{ticker: t, rows: rows}
		}()
	}
	go func() {
		wg.Wait()
		close(results)
	}()

	for r := range results {
		if r.err != nil {
			u.logger.Warn("FMP daily (monthly) fetch error", "ticker", r.ticker, "error", r.err)
			failed++
			continue
		}
		monthly := resampleDailyToMonthly(r.rows)
		ok := true
		for _, mo := range monthly {
			arg := db.UpsertMonthlyPriceParams{
				Ticker:      r.ticker,
				MonthEnding: pgtype.Date{Time: mo.MonthEnding, Valid: true},
				Open:        pgtype.Float8{Float64: mo.Open, Valid: true},
				High:        pgtype.Float8{Float64: mo.High, Valid: true},
				Low:         pgtype.Float8{Float64: mo.Low, Valid: true},
				Close:       mo.Close,
				Volume:      pgtype.Int8{Int64: mo.Volume, Valid: true},
			}
			if err := u.queries.UpsertMonthlyPrice(ctx, arg); err != nil {
				u.logger.Warn("UpsertMonthlyPrice failed", "ticker", r.ticker, "month_ending", mo.MonthEnding.Format("2006-01-02"), "error", err)
				failed++
				ok = false
				break
			}
		}
		if ok {
			updated++
		}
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

// resampleDailyToMonthly groups daily rows by calendar month. month_ending is the
// last daily bar's date in each month; Open=first, Close=last, High/Low=max/min,
// Volume=sum. Mirrors resampleDailyToWeekly.
func resampleDailyToMonthly(rows []DailyRow) []monthlyBar {
	if len(rows) == 0 {
		return nil
	}
	type dated struct {
		date time.Time
		r    DailyRow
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
		key := date.Format("2006-01") // year-month
		if b, ok := byMonth[key]; ok {
			if r.High > b.High {
				b.High = r.High
			}
			if r.Low < b.Low || b.Low == 0 {
				b.Low = r.Low
			}
			b.Close = r.Close
			b.Volume += r.Volume
			b.MonthEnding = date // ascending order → last date in month
		} else {
			byMonth[key] = &monthlyBar{
				MonthEnding: date,
				Open:        r.Open,
				High:        r.High,
				Low:         r.Low,
				Close:       r.Close,
				Volume:      r.Volume,
			}
		}
	}
	var out []monthlyBar
	for _, b := range byMonth {
		out = append(out, *b)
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
		if len(r.rows) == 0 {
			continue
		}
		for _, row := range r.rows {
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
