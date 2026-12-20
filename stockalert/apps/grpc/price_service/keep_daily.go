package main

// KeepDailyBars (reit-viz/docs/one-price-source-plan.md step 8 part 2).
//
// viz's copy of the store answers every name the store holds. When it misses one,
// viz asks here, with the name's FMP spellings in order. For each ask, the first
// spelling that settles it:
//   - held: the store has daily bars under it (a listing, a series, a kept name);
//   - none: a listing in stock_metadata without bars (FMP has none: the backfill
//     and every job asked), a kept name FMP had no bars for in the last week, or a
//     name FMP's quote didn't know in the last day;
//   - pending: a name FMP's quote knows, recorded in kept_series for the worker to
//     fill (apps/scheduler/internal/price/kept.go: its whole history since 2003,
//     weeks and months by the one rule, dividends), on the calendar
//     calendar.KeptSeriesExchange gives it; kept once filled, if the call waits;
//   - unasked: FMP's quote didn't answer, or keepNewPerDay new names were recorded
//     in the last day (FMP's bandwidth is shared with the jobs).
//
// kept_series is not stock_metadata: a kept name is in no list (viz's Global
// Universe follows stock_metadata) and no alert. An ask for a kept name moves its
// asked_at; the worker refreshes names asked for in the last 180 days.

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/calendar"
	pricev1 "stockalert/gen/go/price/v1"
)

const (
	keepMaxAsks      = 500
	keepMaxSpellings = 8
	keepMaxWait      = 60 * time.Second
	keepNewPerDay    = 200
	keepMissRetry    = 7 * 24 * time.Hour
	keepQuoteMissFor = 24 * time.Hour
	keepQuoteBatch   = 100
	keepPoll         = time.Second
	keepTouchEvery   = time.Hour
)

// keptRow is one row of kept_series.
type keptRow struct {
	exchange string
	status   string // pending | kept | none
	missAt   time.Time
}

// keepDB is what the keeper reads and writes (pgKeepDB; a fake in the tests).
type keepDB interface {
	withBars(ctx context.Context, symbols []string) (map[string]bool, error)
	listed(ctx context.Context, symbols []string) (map[string]bool, error)
	kept(ctx context.Context, symbols []string) (map[string]keptRow, error)
	addedSince(ctx context.Context, since time.Time) (int, error)
	// record makes symbol pending (a new row, or one that was none); inserted
	// says it is new.
	record(ctx context.Context, symbol, exchange, fmpExchange string, now time.Time) (inserted bool, err error)
	touch(ctx context.Context, symbols []string, now time.Time) error
}

// quoteExchanger gives the exchange FMP's quote names for each symbol it knows.
type quoteExchanger interface {
	QuoteExchanges(ctx context.Context, symbols []string) (map[string]string, error)
}

type keeper struct {
	db    keepDB
	fmp   quoteExchanger
	now   func() time.Time
	sleep func(ctx context.Context, d time.Duration) bool

	mu        sync.Mutex
	quoteMiss map[string]time.Time // spelling → when FMP's quote didn't know it
}

func newKeeper(db keepDB, fmp quoteExchanger) *keeper {
	return &keeper{db: db, fmp: fmp, now: time.Now, quoteMiss: map[string]time.Time{},
		sleep: func(ctx context.Context, d time.Duration) bool {
			t := time.NewTimer(d)
			defer t.Stop()
			select {
			case <-ctx.Done():
				return false
			case <-t.C:
				return true
			}
		}}
}

// KeepDailyBars answers each ask (see the top of this file).
func (s *Server) KeepDailyBars(ctx context.Context, req *pricev1.KeepDailyBarsRequest) (*pricev1.KeepDailyBarsResponse, error) {
	k := s.keeper()
	if k == nil {
		return nil, status.Error(codes.Unavailable, "no FMP client to ask")
	}
	return k.answer(ctx, req)
}

func (s *Server) keeper() *keeper {
	s.keepOnce.Do(func() {
		if s.updater == nil {
			return
		}
		if q, ok := s.updater.fmp.(quoteExchanger); ok {
			s.keep = newKeeper(pgKeepDB{pool: s.pool}, q)
		}
	})
	return s.keep
}

type keepAsk struct {
	name      string
	spellings []string
}

func normalizeAsks(req *pricev1.KeepDailyBarsRequest) ([]keepAsk, []string, error) {
	if len(req.GetAsks()) > keepMaxAsks {
		return nil, nil, status.Errorf(codes.InvalidArgument, "at most %d asks a call", keepMaxAsks)
	}
	asks := make([]keepAsk, 0, len(req.GetAsks()))
	seen := map[string]bool{}
	var all []string
	for _, a := range req.GetAsks() {
		ka := keepAsk{name: a.GetName()}
		mine := map[string]bool{}
		for _, sp := range a.GetSpellings() {
			sp = strings.ToUpper(strings.TrimSpace(sp))
			if sp == "" || mine[sp] || len(sp) > 32 {
				continue
			}
			if len(ka.spellings) == keepMaxSpellings {
				break
			}
			mine[sp] = true
			ka.spellings = append(ka.spellings, sp)
			if !seen[sp] {
				seen[sp] = true
				all = append(all, sp)
			}
		}
		asks = append(asks, ka)
	}
	return asks, all, nil
}

func firstIn(spellings []string, set map[string]bool) (string, bool) {
	for _, s := range spellings {
		if set[s] {
			return s, true
		}
	}
	return "", false
}

func (k *keeper) answer(ctx context.Context, req *pricev1.KeepDailyBarsRequest) (*pricev1.KeepDailyBarsResponse, error) {
	asks, all, err := normalizeAsks(req)
	if err != nil {
		return nil, err
	}
	resp := &pricev1.KeepDailyBarsResponse{Answers: make([]*pricev1.KeepAnswer, len(asks))}
	if len(all) == 0 {
		for i, a := range asks {
			resp.Answers[i] = &pricev1.KeepAnswer{Name: a.name, Status: "none", Reason: "no spelling to look for"}
		}
		return resp, nil
	}
	bars, err := k.db.withBars(ctx, all)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read daily_prices: %v", err)
	}
	listed, err := k.db.listed(ctx, all)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read stock_metadata: %v", err)
	}
	kept, err := k.db.kept(ctx, all)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read kept_series: %v", err)
	}
	now := k.now()
	var toQuote []int
	var touch []string
	for i, a := range asks {
		ans := &pricev1.KeepAnswer{Name: a.name}
		resp.Answers[i] = ans
		if len(a.spellings) == 0 {
			ans.Status, ans.Reason = "none", "no spelling to look for"
			continue
		}
		if s, ok := firstIn(a.spellings, bars); ok {
			ans.Status, ans.Symbol = "held", s
			if r, ok := kept[s]; ok {
				ans.Exchange = r.exchange
				touch = append(touch, s)
			}
			continue
		}
		if s, ok := firstIn(a.spellings, listed); ok {
			ans.Status, ans.Symbol, ans.Reason = "none", s, "listed; FMP has no bars for it"
			continue
		}
		if k.settledByRow(ans, a, kept, now, &touch) {
			continue
		}
		if k.quoteMissed(a.spellings, now) {
			ans.Status, ans.Reason = "none", "FMP doesn't know it"
			continue
		}
		toQuote = append(toQuote, i)
	}
	var recorded map[string]bool
	if len(toQuote) > 0 {
		recorded = k.quoteAndRecord(ctx, asks, resp.Answers, toQuote, now)
	}
	if len(touch) > 0 {
		_ = k.db.touch(ctx, touch, now)
	}
	k.waitForFills(ctx, resp.Answers, recorded, time.Duration(req.GetWaitSeconds())*time.Second)
	return resp, nil
}

// settledByRow answers from a kept_series row: pending, or none within its week.
// A row that says kept but has no bars (deleted since) is asked about again.
func (k *keeper) settledByRow(ans *pricev1.KeepAnswer, a keepAsk, kept map[string]keptRow, now time.Time, touch *[]string) bool {
	for _, s := range a.spellings {
		r, ok := kept[s]
		if !ok {
			continue
		}
		switch {
		case r.status == "pending":
			ans.Status, ans.Symbol, ans.Exchange = "pending", s, r.exchange
			*touch = append(*touch, s)
			return true
		case r.status == "none" && now.Sub(r.missAt) < keepMissRetry:
			ans.Status, ans.Symbol, ans.Reason = "none", s, "FMP has no bars for it"
			return true
		}
	}
	return false
}

func (k *keeper) quoteMissed(spellings []string, now time.Time) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	for _, s := range spellings {
		if at, ok := k.quoteMiss[s]; !ok || now.Sub(at) >= keepQuoteMissFor {
			return false
		}
	}
	return true
}

// quoteAndRecord asks FMP's quote about the asks in idx and records the first
// spelling it knows of each; it returns the symbols recorded.
func (k *keeper) quoteAndRecord(ctx context.Context, asks []keepAsk, answers []*pricev1.KeepAnswer, idx []int, now time.Time) map[string]bool {
	recorded := map[string]bool{}
	seen := map[string]bool{}
	var syms []string
	for _, i := range idx {
		for _, s := range asks[i].spellings {
			if !seen[s] {
				seen[s] = true
				syms = append(syms, s)
			}
		}
	}
	quoted := map[string]string{}
	for i := 0; i < len(syms); i += keepQuoteBatch {
		part, err := k.fmp.QuoteExchanges(ctx, syms[i:min(i+keepQuoteBatch, len(syms))])
		if err != nil {
			for _, j := range idx {
				answers[j].Status, answers[j].Reason = "unasked", "FMP's quote didn't answer: "+err.Error()
			}
			return recorded
		}
		for s, ex := range part {
			quoted[s] = ex
		}
	}
	added, err := k.db.addedSince(ctx, now.Add(-24*time.Hour))
	if err != nil {
		added = keepNewPerDay
	}
	for _, i := range idx {
		a, ans := asks[i], answers[i]
		sym, fmpEx, ok := "", "", false
		for _, s := range a.spellings {
			if ex, has := quoted[s]; has {
				sym, fmpEx, ok = s, ex, true
				break
			}
		}
		if !ok {
			k.mu.Lock()
			for _, s := range a.spellings {
				k.quoteMiss[s] = now
			}
			k.mu.Unlock()
			ans.Status, ans.Reason = "none", "FMP doesn't know it"
			continue
		}
		if added >= keepNewPerDay {
			ans.Status, ans.Symbol, ans.Reason = "unasked", sym, fmt.Sprintf("the day's %d new names are used up", keepNewPerDay)
			continue
		}
		cal := calendar.KeptSeriesExchange(sym, fmpEx)
		inserted, err := k.db.record(ctx, sym, cal, fmpEx, now)
		if err != nil {
			ans.Status, ans.Symbol, ans.Reason = "unasked", sym, "recording it failed: "+err.Error()
			continue
		}
		if inserted {
			added++
		}
		recorded[sym] = true
		ans.Status, ans.Symbol, ans.Exchange = "pending", sym, cal
	}
	return recorded
}

// waitForFills polls kept_series for the names this call recorded until they
// settle or wait (at most keepMaxWait) passes. A name already pending before the
// call isn't waited for: the worker is behind or down, and a reader asking again
// shouldn't wait again.
func (k *keeper) waitForFills(ctx context.Context, answers []*pricev1.KeepAnswer, recorded map[string]bool, wait time.Duration) {
	wait = min(wait, keepMaxWait)
	deadline := k.now().Add(wait)
	for {
		var pending []string
		for _, a := range answers {
			if a.Status == "pending" && recorded[a.Symbol] {
				pending = append(pending, a.Symbol)
			}
		}
		if len(pending) == 0 || !k.now().Before(deadline) || !k.sleep(ctx, keepPoll) {
			return
		}
		rows, err := k.db.kept(ctx, pending)
		if err != nil {
			return
		}
		for _, a := range answers {
			if a.Status != "pending" || !recorded[a.Symbol] {
				continue
			}
			switch rows[a.Symbol].status {
			case "kept":
				a.Status = "kept"
			case "none":
				a.Status, a.Reason = "none", "FMP has no bars for it"
			}
		}
	}
}

// pgKeepDB is keepDB on the database.
type pgKeepDB struct{ pool *pgxpool.Pool }

func (d pgKeepDB) set(ctx context.Context, sql string, symbols []string) (map[string]bool, error) {
	rows, err := d.pool.Query(ctx, sql, symbols)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out[s] = true
	}
	return out, rows.Err()
}

func (d pgKeepDB) withBars(ctx context.Context, symbols []string) (map[string]bool, error) {
	return d.set(ctx, `SELECT t FROM unnest($1::text[]) AS t WHERE EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = t)`, symbols)
}

func (d pgKeepDB) listed(ctx context.Context, symbols []string) (map[string]bool, error) {
	return d.set(ctx, `SELECT symbol FROM stock_metadata WHERE symbol = ANY($1::text[])`, symbols)
}

func (d pgKeepDB) kept(ctx context.Context, symbols []string) (map[string]keptRow, error) {
	rows, err := d.pool.Query(ctx, `SELECT symbol, exchange, status, miss_at FROM kept_series WHERE symbol = ANY($1::text[])`, symbols)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]keptRow{}
	for rows.Next() {
		var s string
		var r keptRow
		var miss pgtype.Timestamptz
		if err := rows.Scan(&s, &r.exchange, &r.status, &miss); err != nil {
			return nil, err
		}
		r.missAt = tsOrZero(miss)
		out[s] = r
	}
	return out, rows.Err()
}

func (d pgKeepDB) addedSince(ctx context.Context, since time.Time) (int, error) {
	var n int
	err := d.pool.QueryRow(ctx, `SELECT count(*) FROM kept_series WHERE added_at >= $1`, since).Scan(&n)
	return n, err
}

func (d pgKeepDB) record(ctx context.Context, symbol, exchange, fmpExchange string, now time.Time) (bool, error) {
	var inserted bool
	err := d.pool.QueryRow(ctx, `
INSERT INTO kept_series (symbol, exchange, fmp_exchange, status, added_at, asked_at)
VALUES ($1, $2, $3, 'pending', $4, $4)
ON CONFLICT (symbol) DO UPDATE SET exchange = EXCLUDED.exchange, fmp_exchange = EXCLUDED.fmp_exchange,
  status = 'pending', asked_at = EXCLUDED.asked_at
RETURNING (xmax = 0)`, symbol, exchange, fmpExchange, now).Scan(&inserted)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return inserted, err
}

func (d pgKeepDB) touch(ctx context.Context, symbols []string, now time.Time) error {
	_, err := d.pool.Exec(ctx, `UPDATE kept_series SET asked_at = $2 WHERE symbol = ANY($1::text[]) AND asked_at < $3`,
		symbols, now, now.Add(-keepTouchEvery))
	return err
}
