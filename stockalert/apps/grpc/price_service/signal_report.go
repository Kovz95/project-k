package main

// GetSignalFires (reit-viz/docs/signal-performance-and-direction-ranks-plan.md):
// every time each signal fired and what the stock did next. Two kinds, never
// mixed: real alerts (signal_fires, written by the alert checker) and a replay
// of the same signals over the stored prices, for the names the alerts cover.
// signal_score.go does the arithmetic.

import (
	"context"
	"errors"
	"fmt"
	"math"
	"runtime/debug"
	"sort"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertpkg "stockalert/alert"
	"stockalert/calendar"
	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

const (
	// A report younger than fresh is returned as it is; one younger than usable is
	// returned while a new one is worked out; an older one is waited for.
	signalReportFresh  = 2 * time.Minute
	signalReportUsable = 20 * time.Minute
	// signalReplayMaxAge: the replay only changes with a new bar, so a few times a day.
	signalReplayMaxAge = 6 * time.Hour
	signalRetiredAge   = 12 * time.Hour
	signalLoadTimeout  = 10 * time.Minute
	signalReplayers    = 2
	// signalCandle is how long after an hourly candle opens its alert arrives: the
	// hour itself and the worker's ten minutes.
	signalCandle = 70 * time.Minute
)

type signalKey struct{ timeframe, condition string }

type signalSymbol struct{ ticker, ticker2 string }

func (s signalSymbol) String() string {
	if s.ticker2 != "" {
		return s.ticker + "/" + s.ticker2
	}
	return s.ticker
}

// activeSignal is a signal some alert watches for now.
type activeSignal struct {
	key     signalKey
	alerts  int
	symbols []signalSymbol
	sample  db.Alert
	mixed   bool
}

// signalFire is one fire before it is scored.
type signalFire struct {
	key      signalKey
	symbol   signalSymbol
	firedDay int32
	firedAt  time.Time // zero for a replayed fire that isn't hourly
	replay   bool
	held     bool
	reading  float64
	alertID  string
}

// replayKey is one signal on one name.
type replayKey struct {
	signal signalKey
	symbol signalSymbol
}

type replayRecord struct {
	fires   []signalFire
	problem string
	at      time.Time
}

type signalCache struct {
	mu      sync.Mutex
	active  *pricev1.GetSignalFiresResponse
	retired *pricev1.GetSignalFiresResponse
	// building is closed when the report being worked out is done.
	building map[bool]chan struct{}
	err      error

	replay        map[replayKey]replayRecord
	replayRunning bool
}

func (s *Server) GetSignalFires(ctx context.Context, req *pricev1.GetSignalFiresRequest) (*pricev1.GetSignalFiresResponse, error) {
	active, err := s.signalReport(ctx, false)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "signals: %v", err)
	}
	if !req.GetIncludeRetired() {
		return active, nil
	}
	retired, err := s.signalReport(ctx, true)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "retired signals: %v", err)
	}
	return joinSignalReports(active, retired), nil
}

// joinSignalReports puts the retired signals after the active ones.
func joinSignalReports(a, b *pricev1.GetSignalFiresResponse) *pricev1.GetSignalFiresResponse {
	out := &pricev1.GetSignalFiresResponse{
		Horizons: a.Horizons, PricesTo: a.PricesTo, ComputedAtMs: a.ComputedAtMs, ReplayReady: a.ReplayReady,
		Signals: append(append([]*pricev1.SignalDef(nil), a.Signals...), b.Signals...),
		Fires:   append([]*pricev1.SignalFire(nil), a.Fires...),
		Stocks:  append([]*pricev1.SignalStock(nil), a.Stocks...),
	}
	have := map[string]int{}
	for i, st := range a.Stocks {
		have[st.Ticker] = i
	}
	for _, st := range b.Stocks {
		i, ok := have[st.Ticker]
		if !ok {
			out.Stocks = append(out.Stocks, st)
			continue
		}
		// Known from both: fill in the bar size only the retired signals use.
		if o := a.Stocks[i]; len(o.Usual) < len(st.Usual) || len(o.UsualHourly) < len(st.UsualHourly) {
			m := &pricev1.SignalStock{Ticker: o.Ticker, Name: o.Name, Country: o.Country, Sector: o.Sector, Subindustry: o.Subindustry, GroupSize: o.GroupSize,
				Usual: o.Usual, UsualHourly: o.UsualHourly}
			if len(m.Usual) == 0 {
				m.Usual = st.Usual
			}
			if len(m.UsualHourly) == 0 {
				m.UsualHourly = st.UsualHourly
			}
			out.Stocks[i] = m
		}
	}
	// Copied field by field: the cached messages are shared between requests.
	for _, f := range b.Fires {
		out.Fires = append(out.Fires, &pricev1.SignalFire{
			Signal: f.Signal + int32(len(a.Signals)), Ticker: f.Ticker, Ticker2: f.Ticker2, Day: f.Day, FiredAtMs: f.FiredAtMs,
			Replay: f.Replay, Held: f.Held, Reading: f.Reading, AlertId: f.AlertId, EntryDay: f.EntryDay,
			Returns: f.Returns, Excess: f.Excess, Since: f.Since, ExcessSince: f.ExcessSince,
		})
	}
	return out
}

// WarmSignals names the triggers from before signals were recorded, then works
// out the first report and its replay, so the page's first visit doesn't wait.
func (s *Server) WarmSignals() {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), signalLoadTimeout)
		defer cancel()
		// Breadth's panel is the heavier load: let it finish first.
		_, _ = s.breadthPanelNow(ctx)
		if err := s.backfillSignals(ctx); err != nil {
			s.logger.Error("signals: naming old triggers failed", "error", err)
		}
		if _, err := s.signalReport(ctx, false); err != nil {
			s.logger.Error("signals: first report failed", "error", err)
		}
	}()
}

// signalReport returns the active or the retired signals' report, cached.
func (s *Server) signalReport(ctx context.Context, retired bool) (*pricev1.GetSignalFiresResponse, error) {
	c := s.signals
	c.mu.Lock()
	rep, fresh, usable := c.active, signalReportFresh, signalReportUsable
	if retired {
		rep, fresh, usable = c.retired, signalRetiredAge, 2*signalRetiredAge
	}
	if rep != nil {
		age := time.Since(time.UnixMilli(rep.ComputedAtMs))
		if age < fresh {
			c.mu.Unlock()
			return rep, nil
		}
		if age < usable {
			s.startSignalReport(retired)
			c.mu.Unlock()
			return rep, nil
		}
	}
	s.startSignalReport(retired)
	done := c.building[retired]
	c.mu.Unlock()
	select {
	case <-done:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.active
	if retired {
		now = c.retired
	}
	if now == nil || now == rep {
		if c.err != nil {
			return nil, c.err
		}
		return nil, errors.New("the report isn't ready")
	}
	return now, nil
}

// startSignalReport works a report out in the background. c.mu must be held.
func (s *Server) startSignalReport(retired bool) {
	c := s.signals
	if c.building[retired] != nil {
		return
	}
	done := make(chan struct{})
	c.building[retired] = done
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), signalLoadTimeout)
		defer cancel()
		start := time.Now()
		rep, err := s.buildSignalReport(ctx, retired)
		c.mu.Lock()
		c.err = err
		if err == nil && retired {
			c.retired = rep
		} else if err == nil {
			c.active = rep
		}
		c.building[retired] = nil
		c.mu.Unlock()
		close(done)
		if retired {
			debug.FreeOSMemory() // a few million bars, now garbage
		}
		if err != nil {
			s.logger.Error("signals: report failed", "retired", retired, "error", err)
			return
		}
		s.logger.Info("signals: report ready", "retired", retired, "signals", len(rep.Signals), "fires", len(rep.Fires), "duration_ms", time.Since(start).Milliseconds())
	}()
}

// activeSignals lists what the alerts watch for now, most names first.
func activeSignals(alerts []db.Alert) []*activeSignal {
	byKey := map[signalKey]*activeSignal{}
	seen := map[replayKey]bool{}
	var out []*activeSignal
	for i := range alerts {
		a := &alerts[i]
		if a.Action.String == "off" {
			continue
		}
		signals, err := alertpkg.AlertSignals(a)
		if err != nil {
			continue
		}
		t1, t2 := alertpkg.SignalTickers(a)
		if t1 == "" {
			continue
		}
		for _, sig := range signals {
			k := signalKey{sig.Timeframe, sig.Condition}
			as := byKey[k]
			if as == nil {
				as = &activeSignal{key: k, sample: *a, mixed: sig.Mixed}
				byKey[k] = as
				out = append(out, as)
			}
			as.alerts++
			if rk := (replayKey{k, signalSymbol{t1, t2}}); !seen[rk] {
				seen[rk] = true
				as.symbols = append(as.symbols, rk.symbol)
			}
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if len(out[i].symbols) != len(out[j].symbols) {
			return len(out[i].symbols) > len(out[j].symbols)
		}
		return out[i].key.timeframe+out[i].key.condition < out[j].key.timeframe+out[j].key.condition
	})
	return out
}

func (s *Server) buildSignalReport(ctx context.Context, retired bool) (*pricev1.GetSignalFiresResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, err
	}
	q := db.New(conn)
	alerts, err1 := q.ListAlerts(ctx)
	rows, err2 := q.ListSignalFires(ctx)
	meta, err3 := q.ListFullStockMetadata(ctx)
	conn.Release()
	for _, err := range []error{err1, err2, err3} {
		if err != nil {
			return nil, err
		}
	}
	book := newSignalBook(meta)
	active := activeSignals(alerts)
	isActive := map[signalKey]bool{}
	for _, a := range active {
		isActive[a.key] = true
	}

	var fires []signalFire
	for _, r := range rows {
		k := signalKey{r.Timeframe, r.Condition}
		if isActive[k] == retired || !r.FiredAt.Valid {
			continue
		}
		f := signalFire{key: k, symbol: signalSymbol{r.Ticker, r.Ticker2}, firedAt: r.FiredAt.Time.UTC(), held: r.Held, reading: math.NaN(), alertID: r.AlertID}
		if r.Reading.Valid {
			f.reading = r.Reading.Float64
		}
		f.firedDay = civilDay(f.firedAt.In(book.location(r.Ticker)))
		fires = append(fires, f)
	}
	rep := &pricev1.GetSignalFiresResponse{ReplayReady: true}
	for _, h := range signalHorizons {
		rep.Horizons = append(rep.Horizons, int32(h))
	}
	var defs []*activeSignal
	problems := map[signalKey]string{}
	if retired {
		defs = retiredSignals(fires)
	} else {
		defs = active
		replayed, why, ready := s.replayedFires(active, book)
		fires, problems, rep.ReplayReady = append(fires, replayed...), why, ready
	}
	if err := s.scoreSignals(ctx, rep, defs, problems, fires, book, retired); err != nil {
		return nil, err
	}
	rep.ComputedAtMs = time.Now().UnixMilli()
	return rep, nil
}

// retiredSignals: the signals of fires no alert watches for now.
func retiredSignals(fires []signalFire) []*activeSignal {
	byKey := map[signalKey]*activeSignal{}
	seen := map[replayKey]bool{}
	var out []*activeSignal
	for _, f := range fires {
		a := byKey[f.key]
		if a == nil {
			a = &activeSignal{key: f.key}
			byKey[f.key] = a
			out = append(out, a)
		}
		if rk := (replayKey{f.key, f.symbol}); !seen[rk] {
			seen[rk] = true
			a.symbols = append(a.symbols, f.symbol)
		}
	}
	return out
}

// signalBook is what each stock is and which group it is compared with.
type signalBook struct {
	meta    map[string]db.ListFullStockMetadataRow
	groupOf map[string]string
	members map[string][]string
}

func newSignalBook(rows []db.ListFullStockMetadataRow) *signalBook {
	b := &signalBook{meta: make(map[string]db.ListFullStockMetadataRow, len(rows)), groupOf: map[string]string{}, members: map[string][]string{}}
	for _, r := range rows {
		b.meta[r.Symbol] = r
		country, sector := pgTextString(r.Country), pgTextString(r.RbicsSector)
		if country == "" || sector == "" {
			continue // funds have no sector
		}
		g := country + "|" + sector
		b.groupOf[r.Symbol] = g
		b.members[g] = append(b.members[g], r.Symbol)
	}
	return b
}

func (b *signalBook) location(ticker string) *time.Location {
	return calendar.LocationFor(pgTextString(b.meta[ticker].Exchange))
}

// tickersFor is every stock whose prices scoring these symbols reads.
func (b *signalBook) tickersFor(symbols map[signalSymbol]bool) []string {
	want := map[string]bool{}
	groups := map[string]bool{}
	for sym := range symbols {
		want[sym.ticker] = true
		if sym.ticker2 != "" {
			want[sym.ticker2] = true
			continue // a pair is compared with itself
		}
		if g := b.groupOf[sym.ticker]; g != "" && !groups[g] {
			groups[g] = true
			for _, t := range b.members[g] {
				want[t] = true
			}
		}
	}
	out := make([]string, 0, len(want))
	for t := range want {
		out = append(out, t)
	}
	sort.Strings(out)
	return out
}

// scoreSignals loads the prices the fires need and fills in the report.
func (s *Server) scoreSignals(ctx context.Context, rep *pricev1.GetSignalFiresResponse, defs []*activeSignal, problems map[signalKey]string, fires []signalFire, book *signalBook, retired bool) error {
	index := map[signalKey]int32{}
	stocks := map[string]bool{}
	for i, d := range defs {
		index[d.key] = int32(i)
		def := &pricev1.SignalDef{Timeframe: d.key.timeframe, Condition: d.key.condition, Read: alertpkg.DefaultRead(d.key.condition),
			Retired: retired, Alerts: int32(d.alerts), Names: int32(len(d.symbols)), ReplayProblem: problems[d.key]}
		if !retired {
			def.SampleAlertId = alertpkg.AlertID(&d.sample)
		}
		rep.Signals = append(rep.Signals, def)
		for _, sym := range d.symbols {
			stocks[sym.ticker] = true
			if sym.ticker2 != "" {
				stocks[sym.ticker2] = true
			}
		}
	}

	// Two bar sizes: hourly signals are entered at the next candle, the rest at
	// the next session's open. Scored a group at a time, so only one group's bars
	// are held: the retired signals fired on thousands of names.
	type batchKey struct {
		hourly bool
		group  string // "" for pairs and for names with no group
	}
	type batch struct {
		symbols map[signalSymbol]bool
		from    time.Time
		fires   []int
	}
	sort.SliceStable(fires, func(i, j int) bool { return fires[i].firedDay < fires[j].firedDay })
	batches := map[batchKey]*batch{}
	for i, f := range fires {
		k := batchKey{hourly: f.key.timeframe == "hourly"}
		// A year of days before the first fire, to know what is usual for the stock.
		from := time.Unix(int64(f.firedDay)*86400, 0).UTC().AddDate(-1, 0, -7)
		if f.symbol.ticker2 == "" {
			k.group = book.groupOf[f.symbol.ticker]
		} else {
			from = allHistorySince // its ordinary days are all of them
		}
		b := batches[k]
		if b == nil {
			b = &batch{symbols: map[signalSymbol]bool{}, from: from}
			batches[k] = b
		}
		b.symbols[f.symbol] = true
		b.fires = append(b.fires, i)
		if from.Before(b.from) {
			b.from = from
		}
	}
	scores := make([]scoredFire, len(fires))
	usual := map[bool]map[string][]float32{false: {}, true: {}} // hourly -> ticker
	var pricesTo int32
	for k, b := range batches {
		runs, newest, err := s.loadPriceRuns(ctx, book, book.tickersFor(b.symbols), b.from, k.hourly)
		if err != nil {
			return err
		}
		if !k.hourly {
			pricesTo = max(pricesTo, newest)
		}
		scorer := newSignalScorer(k.hourly, runs, book.groupOf)
		for _, i := range b.fires {
			f := fires[i]
			scores[i] = scorer.score(f.symbol.ticker, f.symbol.ticker2, f.firedDay, f.firedAt)
		}
		for sym := range b.symbols {
			if sym.ticker2 == "" {
				usual[k.hourly][sym.ticker] = scorer.usual(sym.ticker)
			}
		}
	}
	if pricesTo > 0 {
		rep.PricesTo = dayString(pricesTo)
	}

	for i, f := range fires {
		sc := scores[i]
		pf := &pricev1.SignalFire{Signal: index[f.key], Ticker: f.symbol.ticker, Ticker2: f.symbol.ticker2, Day: dayString(f.firedDay),
			Replay: f.replay, Held: f.held, Reading: f.reading, AlertId: f.alertID,
			Returns: sc.returns, Excess: sc.excess, Since: sc.since, ExcessSince: sc.excessSince}
		if !f.firedAt.IsZero() {
			pf.FiredAtMs = f.firedAt.UnixMilli()
		}
		if sc.entryDay != 0 {
			pf.EntryDay = dayString(sc.entryDay)
		}
		rep.Fires = append(rep.Fires, pf)
		stocks[f.symbol.ticker] = true
		if f.symbol.ticker2 != "" {
			stocks[f.symbol.ticker2] = true
		}
	}

	names := make([]string, 0, len(stocks))
	for t := range stocks {
		names = append(names, t)
	}
	sort.Strings(names)
	for _, t := range names {
		m := book.meta[t]
		rep.Stocks = append(rep.Stocks, &pricev1.SignalStock{Ticker: t, Name: pgTextString(m.Name), Country: pgTextString(m.Country),
			Sector: pgTextString(m.RbicsSector), Subindustry: pgTextString(m.RbicsSubindustry), GroupSize: int32(len(book.members[book.groupOf[t]])),
			Usual: usual[false][t], UsualHourly: usual[true][t]})
	}
	return nil
}

// loadPriceRuns reads bars straight into per-ticker arrays, and the newest day seen.
func (s *Server) loadPriceRuns(ctx context.Context, book *signalBook, tickers []string, since time.Time, hourly bool) (map[string]*priceRun, int32, error) {
	// A date has no zone: read it as UTC, whatever the connection's is.
	sql := `SELECT ticker, date::timestamp AT TIME ZONE 'UTC', COALESCE(open, 0), close FROM daily_prices WHERE ticker = ANY($1) AND date >= $2 ORDER BY ticker, date`
	var from any = pgtype.Date{Time: since, Valid: true}
	if hourly {
		sql = `SELECT ticker, datetime, COALESCE(open, 0), close FROM hourly_prices WHERE ticker = ANY($1) AND datetime >= $2 ORDER BY ticker, datetime`
		from = pgtype.Timestamptz{Time: since, Valid: true}
	}
	rows, err := s.pool.Query(ctx, sql, tickers, from)
	if err != nil {
		return nil, 0, fmt.Errorf("prices: %w", err)
	}
	defer rows.Close()
	type bars struct {
		at          []int64
		day         []int32
		open, close []float64
		loc         *time.Location
	}
	all := map[string]*bars{}
	var newest int32
	var cur *bars
	var curTicker string
	for rows.Next() {
		var ticker string
		var at time.Time
		var open, cl float64
		if err := rows.Scan(&ticker, &at, &open, &cl); err != nil {
			return nil, 0, fmt.Errorf("prices: %w", err)
		}
		if cur == nil || ticker != curTicker {
			cur, curTicker = &bars{loc: book.location(ticker)}, ticker
			all[ticker] = cur
		}
		if !(cl > 0) {
			continue
		}
		var day int32
		when := at.Unix()
		if hourly {
			day = civilDay(at.In(cur.loc))
		} else {
			day = civilDay(at.UTC())
			when = int64(day)
		}
		cur.at, cur.day = append(cur.at, when), append(cur.day, day)
		cur.open, cur.close = append(cur.open, open), append(cur.close, cl)
		newest = max(newest, day)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("prices: %w", err)
	}
	out := make(map[string]*priceRun, len(all))
	for t, b := range all {
		if len(b.at) > 0 {
			out[t] = newPriceRun(b.at, b.day, b.open, b.close)
		}
	}
	return out, newest, nil
}

// ---------------------------------------------------------------------------
// Replay

// replayedFires returns the replay worked out so far, and starts working out
// whatever is missing or old. ready is false while some of it never has been.
func (s *Server) replayedFires(active []*activeSignal, book *signalBook) (fires []signalFire, problems map[signalKey]string, ready bool) {
	c := s.signals
	c.mu.Lock()
	defer c.mu.Unlock()
	problems = map[signalKey]string{}
	ready = true
	var todo []replayJob
	wanted := map[replayKey]bool{}
	for _, a := range active {
		failed, why := 0, ""
		for _, sym := range a.symbols {
			k := replayKey{a.key, sym}
			wanted[k] = true
			rec, ok := c.replay[k]
			if !ok {
				ready = false
			}
			if !ok || time.Since(rec.at) > signalReplayMaxAge {
				todo = append(todo, replayJob{key: k, signal: a})
			}
			if rec.problem != "" {
				failed, why = failed+1, rec.problem
			}
			fires = append(fires, rec.fires...)
		}
		if failed == len(a.symbols) {
			problems[a.key] = why
		}
	}
	for k := range c.replay {
		if !wanted[k] {
			delete(c.replay, k)
		}
	}
	if len(todo) > 0 && !c.replayRunning {
		c.replayRunning = true
		go s.runReplay(todo, book)
	}
	return fires, problems, ready
}

type replayJob struct {
	key    replayKey
	signal *activeSignal
}

// runReplay works the jobs out, then the report that shows them.
func (s *Server) runReplay(jobs []replayJob, book *signalBook) {
	c := s.signals
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), signalLoadTimeout)
	defer cancel()
	next := make(chan replayJob)
	var wg sync.WaitGroup
	for w := 0; w < signalReplayers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range next {
				rec := s.replayOne(ctx, j, book)
				if ctx.Err() != nil {
					continue // cut short: leave it to be asked for again
				}
				c.mu.Lock()
				c.replay[j.key] = rec
				c.mu.Unlock()
			}
		}()
	}
	for _, j := range jobs {
		next <- j
	}
	close(next)
	wg.Wait()
	c.mu.Lock()
	c.replayRunning = false
	s.startSignalReport(false)
	c.mu.Unlock()
	s.logger.Info("signals: replay ready", "jobs", len(jobs), "duration_ms", time.Since(start).Milliseconds())
}

// replayOne steps one signal back over everything stored for one name, exactly
// as "How did this do before?" does (condition_history.go).
func (s *Server) replayOne(ctx context.Context, j replayJob, book *signalBook) (rec replayRecord) {
	rec.at = time.Now()
	defer func() {
		if r := recover(); r != nil {
			s.logger.Error("signals: replay", "symbol", j.key.symbol.String(), "condition", j.key.signal.condition, "error", r)
			rec.problem = "This can't be calculated."
		}
	}()
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		rec.problem = "The price database didn't answer."
		return rec
	}
	defer conn.Release()
	q := db.New(conn)
	test := conditionTest{ticker: j.key.symbol.ticker, anchor: j.key.signal.timeframe, conditions: []string{j.key.signal.condition}, logic: "AND", series: map[string]*indicator.OHLCV{}}
	if j.signal.mixed {
		params, err := alertpkg.ParseMixedTimeframeParams(j.signal.sample.MixedTimeframeParams)
		if err != nil || params == nil {
			rec.problem = "Its timeframes can't be read."
			return rec
		}
		test.mixed, test.conditions = params, nil
	}
	// Every stored bar, and the valuations the signal reads (a workbook valuation, plan part V), as condition history.
	all := historyContext(ctx, q, j.key.symbol.ticker, j.key.symbol.ticker2, test.conditions, test.mixed)
	for _, tf := range test.timeframes() {
		if test.series[tf] != nil {
			continue
		}
		var d *indicator.OHLCV
		if j.key.symbol.ticker2 != "" {
			d = s.loadRatioOHLCVForKey(all, q, j.key.symbol.ticker, j.key.symbol.ticker2, tf)
		} else {
			d = s.loadOHLCVForKey(all, q, j.key.symbol.ticker, tf)
		}
		if d == nil || d.Len() == 0 {
			rec.problem = fmt.Sprintf("No %s prices are stored for it.", tf)
			return rec
		}
		test.series[tf] = d
	}
	turned, problem := test.turns(ctx)
	if turned == nil {
		rec.problem = problem
		return rec
	}
	rec.fires = replayFires(j.key, test.series[test.anchor].Dates, turned.bars, book.location(j.key.symbol.ticker))
	return rec
}

// replayFires turns the bars a signal turned true on into fires.
func replayFires(k replayKey, dates []string, bars []int, loc *time.Location) []signalFire {
	out := make([]signalFire, 0, len(bars))
	for _, i := range bars {
		at, err := barTime(dates[i])
		if err != nil {
			continue
		}
		f := signalFire{key: k.signal, symbol: k.symbol, replay: true, reading: math.NaN()}
		if k.signal.timeframe == "hourly" {
			f.firedAt = at.UTC().Add(signalCandle)
			f.firedDay = civilDay(at.In(loc))
		} else {
			f.firedDay = civilDay(at)
		}
		out = append(out, f)
	}
	return out
}
