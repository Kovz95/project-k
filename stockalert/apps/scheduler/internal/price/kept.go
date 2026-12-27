package price

// Kept series (reit-viz/docs/one-price-source-plan.md step 8 part 2).
//
// A name viz asks for that FMP has and no listing holds (an ETF, a foreign
// index, a cross rate) is recorded in kept_series (migration 031) by
// price_service's KeepDailyBars, as pending. This loop fills each pending name
// within seconds through the refresh the jobs use, which for a ticker with
// nothing stored downloads its whole history since 2003, builds its weeks and
// months by the one rule and stores its dividends (Updater.UpdateTickers,
// refreshDaily), then marks it kept, or none when FMP had no bars. After that it
// refreshes every kept name asked for in the last keptActiveFor once its
// calendar's session bar is final, as the reference series are (refreshGroup).
//
// Its document (app_documents kept_series) holds counts only: the names are
// what someone looked at, and the repo's workflow logs are public.
// REFERENCE_PRICES=0 turns it off with the reference loop.

import (
	"context"
	"encoding/json"
	"log/slog"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"stockalert/calendar"
	db "stockalert/database/generated"
)

const (
	keptDoc       = "kept_series"
	keptPoll      = 5 * time.Second
	keptFillBatch = 20
	// keptActiveFor: a name nobody asked for in this long is no longer refreshed
	// (its bars stay; an ask brings it back).
	keptActiveFor = 180 * 24 * time.Hour
	// keptFillTries: a name whose fill alone failed this many times is marked
	// none (asked again a week later), so one bad name can't hold the others up.
	// A batch that failed whole is FMP refusing or down: its names aren't blamed.
	keptFillTries = 3
)

// KeptName is one row of kept_series.
type KeptName struct {
	Symbol   string
	Exchange string
}

// KeptStore reads and writes kept_series.
type KeptStore interface {
	PendingKept(ctx context.Context, limit int) ([]KeptName, error)
	ActiveKept(ctx context.Context, since time.Time) ([]KeptName, error)
	MarkKept(ctx context.Context, symbol string, at time.Time) error
	MarkKeptMiss(ctx context.Context, symbol string, at time.Time) error
	// SeedFutures queues every listed future that has no daily bar.
	SeedFutures(ctx context.Context, now time.Time) (int64, error)
}

// keptDocStore writes the loop's document (*db.Queries).
type keptDocStore interface {
	UpsertAppDocument(ctx context.Context, arg db.UpsertAppDocumentParams) error
}

// keptState is the document: counts only.
type keptState struct {
	Started time.Time                  `json:"started"`
	Fills   keptFills                  `json:"fills"` // since the worker started
	Groups  map[string]keptGroupCounts `json:"groups"`
}

type keptFills struct {
	At     time.Time `json:"at,omitempty"`
	Filled int       `json:"filled"`
	Missed int       `json:"missed"` // FMP had no bars
	Failed int       `json:"failed"` // fill attempts that failed
}

type keptGroupCounts struct {
	Session string    `json:"session"`
	At      time.Time `json:"at"`
	Names   int       `json:"names"`
	Asked   int       `json:"asked"`
	Updated int       `json:"updated"`
	Failed  int       `json:"failed"`
	Behind  int       `json:"behind"`
	Missing int       `json:"missing"`
	Done    bool      `json:"done"`
}

// KeptSeries is the loop.
type KeptSeries struct {
	store       KeptStore
	docs        keptDocStore
	upd         referenceUpdater
	logger      *slog.Logger
	now         func() time.Time
	pausedUntil time.Time
	lastCycle   time.Time
	groups      map[string]*referenceGroup // by calendar, in memory
	tries       map[string]int
	state       keptState
}

// NewKeptSeries makes the loop; upd should have an FMP client of its own.
func NewKeptSeries(store KeptStore, docs keptDocStore, upd referenceUpdater, logger *slog.Logger) *KeptSeries {
	if logger == nil {
		logger = slog.Default()
	}
	return &KeptSeries{store: store, docs: docs, upd: upd, logger: logger, now: time.Now,
		groups: map[string]*referenceGroup{}, tries: map[string]int{}}
}

// Run fills and refreshes until ctx ends.
func (k *KeptSeries) Run(ctx context.Context) {
	wait := func(d time.Duration) bool {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return false
		case <-t.C:
			return true
		}
	}
	if !wait(referenceStartDelay) {
		return
	}
	k.state.Started = k.now().UTC()
	if n, err := k.store.SeedFutures(ctx, k.now()); err != nil {
		k.logger.Warn("kept series: queueing the futures failed", "error", err)
	} else if n > 0 {
		k.logger.Info("kept series: futures without bars queued", "count", n)
	}
	for {
		k.step(ctx)
		if !wait(keptPoll) {
			return
		}
	}
}

// step fills what is pending, and every referenceEvery refreshes the kept names.
func (k *KeptSeries) step(ctx context.Context) {
	k.fill(ctx)
	if now := k.now(); now.Sub(k.lastCycle) >= referenceEvery {
		k.cycle(ctx)
		k.lastCycle = now
	}
}

// fill downloads the pending names' whole histories.
func (k *KeptSeries) fill(ctx context.Context) {
	now := k.now()
	if now.Before(k.pausedUntil) {
		return
	}
	pending, err := k.store.PendingKept(ctx, keptFillBatch)
	if err != nil {
		k.logger.Warn("kept series: reading the pending names failed", "error", err)
		return
	}
	if len(pending) == 0 {
		return
	}
	byEx := map[string][]string{}
	for _, p := range pending {
		byEx[p.Exchange] = append(byEx[p.Exchange], p.Symbol)
	}
	exchanges := make([]string, 0, len(byEx))
	for ex := range byEx {
		exchanges = append(exchanges, ex)
	}
	sort.Strings(exchanges)
	filled, missed, failed := 0, 0, 0
	defer func() {
		k.state.Fills.At = now.UTC()
		k.state.Fills.Filled += filled
		k.state.Fills.Missed += missed
		k.state.Fills.Failed += failed
		k.save()
		k.logger.Info("kept series: filled", "filled", filled, "no_bars", missed, "failed", failed)
	}()
	for _, ex := range exchanges {
		if ctx.Err() != nil {
			return
		}
		syms := byEx[ex]
		st, err := k.upd.UpdateTickers(ctx, ex, "daily", syms)
		if err != nil || st == nil || st.Failed >= len(syms) {
			// Leave them pending, and FMP alone for a while.
			failed += len(syms)
			if len(syms) == 1 {
				if k.tries[syms[0]]++; k.tries[syms[0]] >= keptFillTries {
					if err := k.store.MarkKeptMiss(ctx, syms[0], now); err == nil {
						missed++
						delete(k.tries, syms[0])
					}
				}
			}
			k.pausedUntil = now.Add(referencePause)
			return
		}
		newest, err := k.upd.NewestDaily(ctx, syms)
		if err != nil {
			k.logger.Warn("kept series: reading the newest bars failed", "calendar", ex, "error", err)
			continue
		}
		for _, s := range syms {
			delete(k.tries, s)
			if _, ok := newest[s]; ok {
				if err := k.store.MarkKept(ctx, s, now); err == nil {
					filled++
				}
			} else if err := k.store.MarkKeptMiss(ctx, s, now); err == nil {
				missed++ // FMP answered with no bars
			}
		}
	}
}

// cycle refreshes each calendar's kept names once its session bar is final.
func (k *KeptSeries) cycle(ctx context.Context) {
	now := k.now()
	if now.Before(k.pausedUntil) {
		return
	}
	names, err := k.store.ActiveKept(ctx, now.Add(-keptActiveFor))
	if err != nil {
		k.logger.Warn("kept series: reading the kept names failed", "error", err)
		return
	}
	groups := map[string][]string{}
	for _, n := range names {
		groups[n.Exchange] = append(groups[n.Exchange], n.Symbol)
	}
	for ex := range k.groups {
		if _, ok := groups[ex]; !ok {
			delete(k.groups, ex)
		}
	}
	exchanges := make([]string, 0, len(groups))
	for ex, syms := range groups {
		sort.Strings(syms)
		exchanges = append(exchanges, ex)
	}
	sort.Strings(exchanges)
	defer k.save()
	for _, ex := range exchanges {
		if ctx.Err() != nil {
			return
		}
		syms := groups[ex]
		last, ok := calendar.LastFinalSession(ex, now)
		if !ok {
			continue
		}
		g := k.groups[ex]
		ask := syms
		switch {
		case g == nil || g.Session < last.Format("2006-01-02") || !sameStrings(g.Symbols, syms):
		case g.Done:
			continue
		default:
			ask = g.Behind
		}
		next, allFailed := refreshGroup(ctx, k.upd, k.logger, "kept series", ex, syms, ask, last, now)
		k.groups[ex] = next
		if allFailed {
			k.pausedUntil = now.Add(referencePause)
			return
		}
	}
}

// save writes the document's counts.
func (k *KeptSeries) save() {
	if k.docs == nil {
		return
	}
	k.state.Groups = map[string]keptGroupCounts{}
	for ex, g := range k.groups {
		k.state.Groups[ex] = keptGroupCounts{Session: g.Session, At: g.At, Names: len(g.Symbols), Updated: g.Updated,
			Failed: g.Failed, Behind: len(g.Behind), Missing: len(g.Missing), Done: g.Done}
	}
	payload, err := json.Marshal(k.state)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := k.docs.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{DocumentKey: keptDoc, Payload: payload}); err != nil {
		k.logger.Warn("kept series: saving the document failed", "error", err)
	}
}

// PgKeptStore is KeptStore on the database.
type PgKeptStore struct{ Pool *pgxpool.Pool }

func (s PgKeptStore) list(ctx context.Context, sql string, args ...any) ([]KeptName, error) {
	rows, err := s.Pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []KeptName
	for rows.Next() {
		var n KeptName
		if err := rows.Scan(&n.Symbol, &n.Exchange); err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (s PgKeptStore) PendingKept(ctx context.Context, limit int) ([]KeptName, error) {
	return s.list(ctx, `SELECT symbol, exchange FROM kept_series WHERE status = 'pending' ORDER BY asked_at LIMIT $1`, limit)
}

func (s PgKeptStore) ActiveKept(ctx context.Context, since time.Time) ([]KeptName, error) {
	return s.list(ctx, `SELECT symbol, exchange FROM kept_series WHERE status = 'kept' AND asked_at >= $1`, since)
}

func (s PgKeptStore) MarkKept(ctx context.Context, symbol string, at time.Time) error {
	_, err := s.Pool.Exec(ctx, `UPDATE kept_series SET status = 'kept', filled_at = $2, miss_at = NULL WHERE symbol = $1`, symbol, at)
	return err
}

func (s PgKeptStore) MarkKeptMiss(ctx context.Context, symbol string, at time.Time) error {
	_, err := s.Pool.Exec(ctx, `UPDATE kept_series SET status = 'none', miss_at = $2 WHERE symbol = $1 AND status = 'pending'`, symbol, at)
	return err
}

// SeedFutures puts every listed future without a daily bar in the queue
// (migration 036 lists them; reit-viz/docs/futures-plan.md), so its whole history
// is there minutes after the worker starts rather than at the first 18:30 run.
// It is done here, not in the migration, because the worker being replaced would
// fill them on a calendar it doesn't know. Dated a year back: the daily job
// keeps them after this, not the kept series' refresh, and they don't use up the
// day's allowance of new names (price_service's keepNewPerDay).
func (s PgKeptStore) SeedFutures(ctx context.Context, now time.Time) (int64, error) {
	tag, err := s.Pool.Exec(ctx, `
INSERT INTO kept_series (symbol, exchange, fmp_exchange, status, added_at, asked_at)
SELECT m.symbol, m.exchange, 'COMMODITY', 'pending', $2, $2
FROM stock_metadata m
WHERE m.exchange = $1 AND NOT EXISTS (SELECT 1 FROM daily_prices d WHERE d.ticker = m.symbol)
ON CONFLICT (symbol) DO UPDATE SET exchange = EXCLUDED.exchange, status = 'pending', miss_at = NULL`,
		calendar.ExchangeFutures, now.AddDate(-1, 0, 0))
	return tag.RowsAffected(), err
}
