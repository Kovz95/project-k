package main

// GetHourlyBars: any listing's or series' hourly candles from hourly_prices,
// filled from FMP on demand (reit-viz/docs/one-price-source-plan.md step 7
// part 3a). viz's hourly charts and research read them through it, so the
// alerts and viz read one store with one rule for the candle still forming.
//
//   - A name's first ask fills five years from FMP in 60-day windows and
//     replaces what hourly_prices held for it from the first candle found: rows
//     stored before 2026-06-16 read FMP's times in another zone, and before
//     2026-12-03 a name's newest row could be a partial hour. FMP having nothing
//     is remembered for a week.
//   - Later asks fetch the tail only when a candle can have closed since the
//     last fetch (hourlyTailDue). The alert worker keeps the names hourly alerts
//     read fresh as before.
//   - The candle still forming is never stored; it is answered apart when asked.
//   - Each candle carries its session day (calendar.HourlyBarDay).
//   - FMP's times are read in calendar.LocationFor's zone, as every hourly
//     writer reads them. The key is shared with the worker and viz: at most
//     hourlyFMPAtOnce calls at once, and one fill per name at a time.

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	"stockalert/calendar"
	pricev1 "stockalert/gen/go/price/v1"
)

const (
	hourlyFillYears   = 5
	hourlyWindow      = 60 * 24 * time.Hour
	hourlyTailTTL     = 10 * time.Minute
	hourlyFormingTTL  = 5 * time.Minute
	hourlyFreshMin    = time.Minute // fresh_from never fetches more often than this
	hourlyMissRetry   = 7 * 24 * time.Hour
	hourlyErrorPause  = 10 * time.Minute
	hourlyTailOverlap = 5 * 24 * time.Hour
	hourlyFMPAtOnce   = 4
	// A fill outlives the caller that started it (a viz call that gave up), up to this.
	hourlyWorkTimeout = 5 * time.Minute
)

// hourlyRangeFetcher is FMP's windowed hourly endpoint (fmpClient.FetchHourlyRange).
type hourlyRangeFetcher interface {
	FetchHourlyRange(ctx context.Context, ticker string, from, to time.Time) ([]hourlyRow, error)
}

// hourlyCandle is one stored candle: its open time and values (a NULL value is NaN).
type hourlyCandle struct {
	t          time.Time
	o, h, l, c float64
	v          float64
}

// hourlyFill is a name's row in hourly_fills; a zero time is a NULL.
type hourlyFill struct {
	exchange   string
	filledAt   time.Time
	filledFrom time.Time
	tailAt     time.Time
	missAt     time.Time
}

// hourlyDB is what the filler reads and writes: stock_metadata, hourly_prices and hourly_fills.
type hourlyDB interface {
	exchangeOf(ctx context.Context, ticker string) (string, error) // "" when not listed
	fill(ctx context.Context, ticker string) (hourlyFill, bool, error)
	saveFill(ctx context.Context, ticker string, f hourlyFill) error
	// replace deletes the name's candles from `from` on and writes rows, in one transaction.
	replace(ctx context.Context, ticker string, from time.Time, rows []hourlyCandle) error
	upsert(ctx context.Context, ticker string, rows []hourlyCandle) error
	newestOpens(ctx context.Context, ticker string, n int) ([]time.Time, error) // newest first
	read(ctx context.Context, ticker string, since time.Time) ([]hourlyCandle, error)
}

type formingEntry struct {
	c  hourlyCandle
	at time.Time
}

type hourlyFiller struct {
	fmp hourlyRangeFetcher
	db  hourlyDB
	now func() time.Time
	sem chan struct{}

	mu       sync.Mutex
	locks    map[string]*sync.Mutex
	forming  map[string]formingEntry
	failedAt map[string]time.Time
}

func newHourlyFiller(fmp hourlyRangeFetcher, db hourlyDB, now func() time.Time) *hourlyFiller {
	if now == nil {
		now = time.Now
	}
	return &hourlyFiller{fmp: fmp, db: db, now: now, sem: make(chan struct{}, hourlyFMPAtOnce),
		locks: map[string]*sync.Mutex{}, forming: map[string]formingEntry{}, failedAt: map[string]time.Time{}}
}

func (f *hourlyFiller) lockFor(ticker string) *sync.Mutex {
	f.mu.Lock()
	defer f.mu.Unlock()
	l, ok := f.locks[ticker]
	if !ok {
		l = &sync.Mutex{}
		f.locks[ticker] = l
	}
	return l
}

// GetHourlyBars answers one name's hourly candles (see the top of this file).
func (s *Server) GetHourlyBars(ctx context.Context, req *pricev1.GetHourlyBarsRequest) (*pricev1.GetHourlyBarsResponse, error) {
	f := s.hourlyFiller()
	if f == nil {
		return nil, status.Error(codes.Unavailable, "no FMP client for hourly fills")
	}
	var since, freshFrom time.Time
	if req.GetSince() != nil {
		since = req.GetSince().AsTime()
	}
	if req.GetFreshFrom() != nil {
		freshFrom = req.GetFreshFrom().AsTime()
	}
	return f.answer(ctx, req.GetTicker(), since, freshFrom, req.GetForming())
}

func (s *Server) hourlyFiller() *hourlyFiller {
	s.hourlyOnce.Do(func() {
		if s.updater == nil {
			return
		}
		if fmp, ok := s.updater.fmp.(hourlyRangeFetcher); ok {
			s.hourly = newHourlyFiller(fmp, pgHourlyDB{pool: s.pool}, nil)
		}
	})
	return s.hourly
}

var errHourlyPaused = errors.New("FMP refused this name a few minutes ago; asking again later")

func (f *hourlyFiller) answer(ctx context.Context, ticker string, since, freshFrom time.Time, wantForming bool) (*pricev1.GetHourlyBarsResponse, error) {
	ticker = strings.ToUpper(strings.TrimSpace(ticker))
	if ticker == "" {
		return nil, status.Error(codes.InvalidArgument, "ticker is required")
	}
	// A listing's or kept name's own calendar first: SOLUSD, kept as crypto,
	// reads as a dollar rate to SeriesExchange.
	exchange, err := f.db.exchangeOf(ctx, ticker)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "look up %s: %v", ticker, err)
	}
	held := exchange != ""
	if !held {
		exchange, held = calendar.SeriesExchange(ticker)
	}
	resp := &pricev1.GetHourlyBarsResponse{Ticker: ticker, Held: held, Exchange: exchange}
	if !held {
		return resp, nil
	}

	l := f.lockFor(ticker)
	l.Lock()
	defer l.Unlock()

	now := f.now()
	fill, has, err := f.db.fill(ctx, ticker)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read hourly_fills for %s: %v", ticker, err)
	}
	// FMP work goes on if the caller goes: the next ask finds the name filled.
	work, cancel := context.WithTimeout(context.WithoutCancel(ctx), hourlyWorkTimeout)
	defer cancel()
	var fetchErr error
	switch {
	case has && fill.filledAt.IsZero() && !fill.missAt.IsZero() && now.Sub(fill.missAt) < hourlyMissRetry:
		resp.NoHistory = true
	case !has || fill.filledAt.IsZero():
		fill.exchange = exchange
		var miss bool
		miss, fetchErr = f.fillAll(work, ticker, &fill, now)
		resp.NoHistory = miss
	default:
		opens, err := f.db.newestOpens(ctx, ticker, 6)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "read %s's newest candles: %v", ticker, err)
		}
		if hourlyTailDue(exchange, fill.tailAt, opens, now, freshFrom, wantForming) {
			fetchErr = f.tail(work, ticker, &fill, opens, now)
		}
	}
	if fetchErr != nil {
		if ctx.Err() != nil {
			return nil, status.FromContextError(ctx.Err()).Err()
		}
		resp.FetchError = fetchErr.Error()
	}
	if !fill.tailAt.IsZero() {
		resp.FetchedAt = timestamppb.New(fill.tailAt)
	}

	if since.IsZero() {
		since = now.AddDate(-hourlyFillYears, 0, 0)
	}
	rows, err := f.db.read(ctx, ticker, since)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read %s's hourly candles: %v", ticker, err)
	}
	for _, r := range rows {
		resp.Times = append(resp.Times, r.t.Unix())
		resp.Open = append(resp.Open, orClose(r.o, r.c))
		resp.High = append(resp.High, orClose(r.h, r.c))
		resp.Low = append(resp.Low, orClose(r.l, r.c))
		resp.Close = append(resp.Close, r.c)
		resp.Volume = append(resp.Volume, r.v)
		resp.Days = append(resp.Days, calendar.HourlyBarDay(exchange, r.t))
	}
	if wantForming {
		if c, ok := f.formingNow(ticker, exchange, rows, now); ok {
			resp.Forming = &pricev1.HourlyCandle{Time: c.t.Unix(), Open: orClose(c.o, c.c), High: orClose(c.h, c.c),
				Low: orClose(c.l, c.c), Close: c.c, Volume: c.v, Day: calendar.HourlyBarDay(exchange, c.t)}
		}
	}
	return resp, nil
}

// orClose is a value, or the close where it is missing (NULL) or not positive (FMP writes 0 for a value it lacks).
func orClose(v, c float64) float64 {
	if math.IsNaN(v) || v <= 0 {
		return c
	}
	return v
}

// formingNow is the candle still forming from the last fetch: no older than hourlyFormingTTL plus a minute, newer
// than every stored candle, and not closed by now.
func (f *hourlyFiller) formingNow(ticker, exchange string, rows []hourlyCandle, now time.Time) (hourlyCandle, bool) {
	f.mu.Lock()
	e, ok := f.forming[ticker]
	f.mu.Unlock()
	if !ok || now.Sub(e.at) > hourlyFormingTTL+time.Minute {
		return hourlyCandle{}, false
	}
	if len(rows) > 0 && !e.c.t.After(rows[len(rows)-1].t) {
		return hourlyCandle{}, false
	}
	opens := []time.Time{e.c.t}
	for i := len(rows) - 1; i >= 0 && len(opens) < 7; i-- {
		opens = append(opens, rows[i].t)
	}
	if calendar.HourlyCandleClosed(exchange, opens, now)(e.c.t) {
		return hourlyCandle{}, false
	}
	return e.c, true
}

// fetch asks FMP for one window, at most hourlyFMPAtOnce at a time. `to` is a day past the window's end: FMP's
// dates are the exchange's, which can be a day ahead of UTC.
func (f *hourlyFiller) fetch(ctx context.Context, ticker string, from, to time.Time) ([]hourlyRow, error) {
	select {
	case f.sem <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-f.sem }()
	return f.fmp.FetchHourlyRange(ctx, ticker, from, to.AddDate(0, 0, 1))
}

func (f *hourlyFiller) paused(ticker string, now time.Time) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	t, ok := f.failedAt[ticker]
	return ok && now.Sub(t) < hourlyErrorPause
}

func (f *hourlyFiller) failed(ticker string, now time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failedAt[ticker] = now
}

// parseHourly reads FMP's rows (the exchange's local times) into candles, oldest first, one per open time.
func parseHourly(exchange string, rows []hourlyRow) []hourlyCandle {
	loc := calendar.LocationFor(exchange)
	seen := make(map[int64]bool, len(rows))
	out := make([]hourlyCandle, 0, len(rows))
	for _, r := range rows {
		t, err := time.ParseInLocation("2006-01-02 15:04:05", r.Date, loc)
		if err != nil || math.IsNaN(r.Close) || r.Close <= 0 || seen[t.Unix()] ||
			calendar.EmptyFuturesCandle(exchange, r.Open, r.High, r.Low, r.Close, float64(r.Volume)) {
			continue
		}
		seen[t.Unix()] = true
		out = append(out, hourlyCandle{t: t.UTC(), o: r.Open, h: r.High, l: r.Low, c: r.Close, v: r.Volume})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].t.Before(out[j].t) })
	return out
}

// splitClosed parts candles into the closed ones and the newest one still forming, if any
// (calendar.HourlyCandleClosed, as every hourly writer drops it).
func splitClosed(exchange string, candles []hourlyCandle, now time.Time) ([]hourlyCandle, *hourlyCandle) {
	opens := make([]time.Time, len(candles))
	for i, c := range candles {
		opens[i] = c.t
	}
	closed := calendar.HourlyCandleClosed(exchange, opens, now)
	out := make([]hourlyCandle, 0, len(candles))
	var forming *hourlyCandle
	for i := range candles {
		if closed(candles[i].t) {
			out = append(out, candles[i])
		} else if forming == nil || candles[i].t.After(forming.t) {
			c := candles[i]
			forming = &c
		}
	}
	return out, forming
}

func (f *hourlyFiller) keepForming(ticker string, c *hourlyCandle, now time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c == nil {
		delete(f.forming, ticker)
		return
	}
	f.forming[ticker] = formingEntry{c: *c, at: now}
}

// fillAll fills a name's five years: windows from now back, until the five years or two empty windows in a row.
// miss is true when FMP had no candle at all.
func (f *hourlyFiller) fillAll(ctx context.Context, ticker string, fill *hourlyFill, now time.Time) (miss bool, err error) {
	if f.paused(ticker, now) {
		return false, errHourlyPaused
	}
	floor := now.AddDate(-hourlyFillYears, 0, 0)
	var rows []hourlyRow
	empty := 0
	for to := now; to.After(floor) && empty < 2; {
		from := to.Add(-hourlyWindow)
		if from.Before(floor) {
			from = floor
		}
		got, err := f.fetch(ctx, ticker, from, to)
		if err != nil {
			f.failed(ticker, now)
			return false, fmt.Errorf("FMP hourly for %s: %w", ticker, err)
		}
		if len(got) == 0 {
			empty++
		} else {
			empty = 0
			rows = append(rows, got...)
		}
		to = from.Add(-24 * time.Hour)
	}
	candles := parseHourly(fill.exchange, rows)
	closed, forming := splitClosed(fill.exchange, candles, now)
	if len(candles) == 0 {
		fill.missAt = now
		if err := f.db.saveFill(ctx, ticker, *fill); err != nil {
			return true, fmt.Errorf("save hourly_fills for %s: %w", ticker, err)
		}
		return true, nil
	}
	if len(closed) > 0 {
		if err := f.db.replace(ctx, ticker, closed[0].t, closed); err != nil {
			return false, fmt.Errorf("write %s's hourly candles: %w", ticker, err)
		}
		fill.filledFrom = closed[0].t
	}
	fill.filledAt, fill.tailAt, fill.missAt = now, now, time.Time{}
	f.keepForming(ticker, forming, now)
	if err := f.db.saveFill(ctx, ticker, *fill); err != nil {
		return false, fmt.Errorf("save hourly_fills for %s: %w", ticker, err)
	}
	return false, nil
}

// tail fetches from five days before the newest stored candle to now, and stores the closed candles.
func (f *hourlyFiller) tail(ctx context.Context, ticker string, fill *hourlyFill, newestFirst []time.Time, now time.Time) error {
	if f.paused(ticker, now) {
		return errHourlyPaused
	}
	from := now.Add(-hourlyTailOverlap)
	if len(newestFirst) > 0 {
		from = newestFirst[0].Add(-hourlyTailOverlap)
	}
	got, err := f.fetch(ctx, ticker, from, now)
	if err != nil {
		f.failed(ticker, now)
		return fmt.Errorf("FMP hourly for %s: %w", ticker, err)
	}
	closed, forming := splitClosed(fill.exchange, parseHourly(fill.exchange, got), now)
	// FMP adjusts its hourly history after a split: stored candles then disagree with the ones fetched again, and
	// the whole history is filled again (it replaces the stored rows).
	if len(closed) > 0 {
		stored, err := f.db.read(ctx, ticker, closed[0].t)
		if err != nil {
			return fmt.Errorf("read %s's hourly candles: %w", ticker, err)
		}
		if levelMoved(stored, closed) {
			_, err := f.fillAll(ctx, ticker, fill, now)
			return err
		}
	}
	if len(closed) > 0 {
		if err := f.db.upsert(ctx, ticker, closed); err != nil {
			return fmt.Errorf("write %s's hourly candles: %w", ticker, err)
		}
	}
	fill.tailAt = now
	f.keepForming(ticker, forming, now)
	if err := f.db.saveFill(ctx, ticker, *fill); err != nil {
		return fmt.Errorf("save hourly_fills for %s: %w", ticker, err)
	}
	return nil
}

// hourlyLevelMove is how far apart (median |ln| of the closes' ratio) the stored candles and the same candles fetched
// again may be before the history is filled again: a split moves them by its ratio, a revised print by far less.
const hourlyLevelMove = 0.02

// levelMoved says whether the candles fetched again sit on another level than the stored ones: the median, over the
// open times both hold (at least three), of |ln(fetched close ÷ stored close)| above hourlyLevelMove.
func levelMoved(stored, fetched []hourlyCandle) bool {
	at := make(map[int64]float64, len(stored))
	for _, s := range stored {
		if s.c > 0 {
			at[s.t.Unix()] = s.c
		}
	}
	var d []float64
	for _, c := range fetched {
		if s, ok := at[c.t.Unix()]; ok && c.c > 0 {
			d = append(d, math.Abs(math.Log(c.c/s)))
		}
	}
	if len(d) < 3 {
		return false
	}
	sort.Float64s(d)
	return d[len(d)/2] > hourlyLevelMove
}

// hourlyTailDue says whether a later ask fetches the tail from FMP:
//   - a caller waiting for a candle (fresh_from after the last fetch), at most once a minute;
//   - else not within hourlyTailTTL of the last fetch (hourlyFormingTTL when the forming candle is asked for);
//   - nor when the market hasn't traded since the last fetch;
//   - nor, unless the forming candle is asked for, before the candle after the newest stored one has closed.
func hourlyTailDue(exchange string, tailAt time.Time, newestFirst []time.Time, now, freshFrom time.Time, wantForming bool) bool {
	since := now.Sub(tailAt)
	if !freshFrom.IsZero() && freshFrom.After(tailAt) && since >= hourlyFreshMin {
		return true
	}
	ttl := hourlyTailTTL
	if wantForming {
		ttl = hourlyFormingTTL
	}
	if since < ttl || !tradedSince(exchange, tailAt, now) {
		return false
	}
	if wantForming || len(newestFirst) == 0 {
		return true
	}
	dur := calendar.CandleDuration(newestFirst)
	if dur == 0 {
		dur = calendar.HourlyCandleLength(exchange)
	}
	nextOpen := newestFirst[0].Add(dur)
	nextClose := calendar.CapAtSessionClose(exchange, nextOpen, nextOpen.Add(dur))
	return !now.Before(nextClose)
}

// tradedSince says whether the exchange's session ran at some moment in (from, now]. A series with no session hours
// (FX, crypto) always may have.
func tradedSince(exchange string, from, now time.Time) bool {
	if _, ok := calendar.RegularSessionClose[exchange]; !ok {
		return true
	}
	if calendar.IsExchangeOpen(exchange, now) {
		return true
	}
	if c, ok := calendar.SessionClose(exchange, from); ok && c.After(from) {
		return true // from's session went on after it (from was before the open, or during the session)
	}
	loc := calendar.LocationFor(exchange)
	day := from.In(loc)
	for i := 0; i < 14; i++ {
		day = day.AddDate(0, 0, 1)
		noon := time.Date(day.Year(), day.Month(), day.Day(), 12, 0, 0, 0, loc)
		if noon.After(now.Add(24 * time.Hour)) {
			return false
		}
		if c, ok := calendar.SessionClose(exchange, noon); ok && c.After(from) && !c.After(now) {
			return true
		}
	}
	return true // more than two weeks: ask
}

// pgHourlyDB is hourlyDB on the database.
type pgHourlyDB struct{ pool *pgxpool.Pool }

// exchangeOf: a listing's exchange, else a kept series' calendar (kept_series,
// keep_daily.go), except ANYDAY's: FMP's hourly times are the market's own
// clock, which isn't known for those.
func (d pgHourlyDB) exchangeOf(ctx context.Context, ticker string) (string, error) {
	var ex *string
	err := d.pool.QueryRow(ctx, `
SELECT exchange FROM stock_metadata WHERE symbol = $1
UNION ALL
SELECT exchange FROM kept_series WHERE symbol = $1 AND status = 'kept' AND exchange <> $2
LIMIT 1`, ticker, calendar.ExchangeAnyDay).Scan(&ex)
	if errors.Is(err, pgx.ErrNoRows) || ex == nil {
		return "", nil
	}
	return strings.TrimSpace(*ex), err
}

func tsOrZero(t pgtype.Timestamptz) time.Time {
	if !t.Valid {
		return time.Time{}
	}
	return t.Time
}

func tsArg(t time.Time) pgtype.Timestamptz {
	return pgtype.Timestamptz{Time: t, Valid: !t.IsZero()}
}

func (d pgHourlyDB) fill(ctx context.Context, ticker string) (hourlyFill, bool, error) {
	var f hourlyFill
	var filledAt, filledFrom, tailAt, missAt pgtype.Timestamptz
	err := d.pool.QueryRow(ctx, `SELECT exchange, filled_at, filled_from, tail_at, miss_at FROM hourly_fills WHERE ticker = $1`, ticker).
		Scan(&f.exchange, &filledAt, &filledFrom, &tailAt, &missAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return hourlyFill{}, false, nil
	}
	if err != nil {
		return hourlyFill{}, false, err
	}
	f.filledAt, f.filledFrom, f.tailAt, f.missAt = tsOrZero(filledAt), tsOrZero(filledFrom), tsOrZero(tailAt), tsOrZero(missAt)
	return f, true, nil
}

func (d pgHourlyDB) saveFill(ctx context.Context, ticker string, f hourlyFill) error {
	_, err := d.pool.Exec(ctx, `
INSERT INTO hourly_fills (ticker, exchange, filled_at, filled_from, tail_at, miss_at)
VALUES ($1, $2, $3, $4, $5, $6)
ON CONFLICT (ticker) DO UPDATE SET exchange = EXCLUDED.exchange, filled_at = EXCLUDED.filled_at,
  filled_from = EXCLUDED.filled_from, tail_at = EXCLUDED.tail_at, miss_at = EXCLUDED.miss_at`,
		ticker, f.exchange, tsArg(f.filledAt), tsArg(f.filledFrom), tsArg(f.tailAt), tsArg(f.missAt))
	return err
}

const hourlyUpsertSQL = `
INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume)
SELECT $1, x.t, x.o, x.h, x.l, x.c, x.v
FROM unnest($2::timestamptz[], $3::float8[], $4::float8[], $5::float8[], $6::float8[], $7::bigint[]) AS x(t, o, h, l, c, v)
ON CONFLICT (ticker, datetime) DO UPDATE SET open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
  close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()`

const hourlyChunk = 5000

func writeHourly(ctx context.Context, exec func(ctx context.Context, sql string, args ...any) error, ticker string, rows []hourlyCandle) error {
	for i := 0; i < len(rows); i += hourlyChunk {
		end := min(i+hourlyChunk, len(rows))
		n := end - i
		ts := make([]time.Time, n)
		o, h, l, c := make([]float64, n), make([]float64, n), make([]float64, n), make([]float64, n)
		v := make([]int64, n)
		for k, r := range rows[i:end] {
			ts[k], o[k], h[k], l[k], c[k] = r.t, r.o, r.h, r.l, r.c
			if !math.IsNaN(r.v) {
				v[k] = int64(r.v)
			}
		}
		if err := exec(ctx, hourlyUpsertSQL, ticker, ts, o, h, l, c, v); err != nil {
			return err
		}
	}
	return nil
}

func (d pgHourlyDB) replace(ctx context.Context, ticker string, from time.Time, rows []hourlyCandle) error {
	return pgx.BeginFunc(ctx, d.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM hourly_prices WHERE ticker = $1 AND datetime >= $2`, ticker, from); err != nil {
			return err
		}
		return writeHourly(ctx, func(ctx context.Context, sql string, args ...any) error {
			_, err := tx.Exec(ctx, sql, args...)
			return err
		}, ticker, rows)
	})
}

func (d pgHourlyDB) upsert(ctx context.Context, ticker string, rows []hourlyCandle) error {
	return writeHourly(ctx, func(ctx context.Context, sql string, args ...any) error {
		_, err := d.pool.Exec(ctx, sql, args...)
		return err
	}, ticker, rows)
}

func (d pgHourlyDB) newestOpens(ctx context.Context, ticker string, n int) ([]time.Time, error) {
	rows, err := d.pool.Query(ctx, `SELECT datetime FROM hourly_prices WHERE ticker = $1 ORDER BY datetime DESC LIMIT $2`, ticker, n)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (time.Time, error) {
		var t time.Time
		err := r.Scan(&t)
		return t.UTC(), err
	})
}

func (d pgHourlyDB) read(ctx context.Context, ticker string, since time.Time) ([]hourlyCandle, error) {
	rows, err := d.pool.Query(ctx, `
SELECT datetime, open, high, low, close, volume FROM hourly_prices
WHERE ticker = $1 AND datetime >= $2 ORDER BY datetime`, ticker, since)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (hourlyCandle, error) {
		var t time.Time
		var o, h, l pgtype.Float8
		var c float64
		var v pgtype.Int8
		if err := r.Scan(&t, &o, &h, &l, &c, &v); err != nil {
			return hourlyCandle{}, err
		}
		nan := func(x pgtype.Float8) float64 {
			if !x.Valid {
				return math.NaN()
			}
			return x.Float64
		}
		vol := math.NaN()
		if v.Valid {
			vol = float64(v.Int64)
		}
		return hourlyCandle{t: t.UTC(), o: nan(o), h: nan(h), l: nan(l), c: c, v: vol}, nil
	})
}
