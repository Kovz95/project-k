package main

// GetBreadth (reit-viz/docs/breadth-plan.md, breadth-universe-plan.md): for
// every group of names (an RBICS level, country, exchange, portfolio, or groups
// the caller names: a viz basket, tag value or book side), the share above
// their moving averages, today and over time, and for one group how its members
// did after being this far from their average. The maths is
// stockalert/indicator/breadth; this file finds the members and their bars.
//
// Every request reads a panel of every ticker's daily history since
// breadthPanelSince (closes, plus highs, lows and volume for the averages that
// read them), held in memory and refreshed in the background every 30 minutes
// (a request never waits for a refresh, only for the first load). A refresh
// reads again only the tickers price_ticker_changes says changed since the last
// one. The table and the drill-down read the same panel, so a group's
// percentile is the same number in both.

import (
	"context"
	"fmt"
	"math"
	"runtime"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator/breadth"
)

// breadthPanelSince: the panel holds every bar from here on. It is the
// database's first day before the backfill to each ticker's whole FMP history
// (reit-viz/docs/one-price-source-plan.md): the panel is in memory, and its
// 14.9M bars already filled price_service's 1 GiB (2026-12-17), so the deeper
// history stays out of it and Breadth's numbers don't change with it.
var breadthPanelSince = time.Date(2021, 3, 1, 0, 0, 0, 0, time.UTC)

const (
	// breadthChangesMargin: a refresh reads the tickers changed since the last
	// load started, less this. price_ticker_changes.changed_at is the writing
	// transaction's start, so a write that began before the last load and
	// committed after it is still read.
	breadthChangesMargin = 5 * time.Minute
	// breadthChangedFull: when more than this share of the tickers changed, a
	// refresh reads everything again: one scan is then cheaper.
	breadthChangedFull = 0.5
	// breadthPanelMaxAge: an older panel is reloaded in the background.
	breadthPanelMaxAge = 30 * time.Minute
	// breadthLoadTimeout bounds one panel load.
	breadthLoadTimeout = 5 * time.Minute
	// breadthSpecCache: how many moving-average specs keep their per-ticker states.
	breadthSpecCache = 4
	// breadthWorkers: the most cores one spec's states are computed on.
	breadthWorkers = 4
	// breadthAllGroup names the group of every name (group_by = all), and
	// breadthTotalGroup the total row, which detail_group can also ask for.
	breadthAllGroup   = "All names"
	breadthTotalGroup = "__all__"
)

// The group-by levels GetBreadth accepts.
var breadthLevels = map[string]bool{
	"rbics_economy": true, "rbics_sector": true, "rbics_subsector": true,
	"rbics_industry_group": true, "rbics_industry": true, "rbics_subindustry": true,
	"country": true, "exchange": true, "portfolio": true, "all": true, "custom": true,
}

type breadthMeta struct {
	symbol, name, exchange, country, assetType string
	rbics                                      [6]string // economy … sub-industry
	etf                                        [4]string // issuer, asset class, focus, niche
}

// isETF and isStock are the Scanner's asset-type tests (components/market-data-filters.tsx).
func (m breadthMeta) isETF() bool { return m.assetType == "ETF" || m.etf[0] != "" }
func (m breadthMeta) isStock() bool {
	return m.assetType == "Stock" || (m.rbics[0] != "" && m.etf[0] == "")
}

// panelSeries is one ticker's bars as the panel keeps them, oldest first.
// Highs, lows and volume are float32: only FRAMA, T3 and VWMA read them, and
// they are three of the four price columns (about 14M bars on prod).
type panelSeries struct {
	days              []int32
	close             []float64
	high, low, volume []float32
}

// series is the ticker as the engine reads it; highs, lows and volume only
// when hlv.
func (ps *panelSeries) series(hlv bool) breadth.Series {
	s := breadth.Series{Days: ps.days, Close: ps.close}
	if hlv {
		s.High, s.Low, s.Volume = f64s(ps.high), f64s(ps.low), f64s(ps.volume)
	}
	return s
}

func f64s(v []float32) []float64 {
	out := make([]float64, len(v))
	for i, x := range v {
		out[i] = float64(x)
	}
	return out
}

type breadthPanel struct {
	loadedAt time.Time
	// changesFrom: the next refresh reads the tickers changed since this
	// (database time: this load's start less breadthChangesMargin).
	changesFrom time.Time
	meta        map[string]breadthMeta
	series      map[string]*panelSeries
	// changed: the tickers this load read again (-1: it read every ticker).
	changed int
}

type breadthSpecStates struct {
	key     string
	panel   *breadthPanel
	members map[string]breadth.Member
}

type breadthCache struct {
	mu      sync.Mutex
	panel   *breadthPanel
	loading chan struct{} // closed when the running load ends
	err     error
	specs   []*breadthSpecStates // most recent first
}

// WarmBreadth starts the first panel load, so the page's first visit after a
// deploy doesn't wait for it.
func (s *Server) WarmBreadth() {
	s.breadth.mu.Lock()
	defer s.breadth.mu.Unlock()
	if s.breadth.panel == nil && s.breadth.loading == nil {
		s.startBreadthLoad()
	}
}

// startBreadthLoad loads a panel in the background. s.breadth.mu must be held.
func (s *Server) startBreadthLoad() {
	c := s.breadth
	done := make(chan struct{})
	c.loading = done
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), breadthLoadTimeout)
		defer cancel()
		start := time.Now()
		c.mu.Lock()
		prev := c.panel
		c.mu.Unlock()
		p, err := s.loadBreadthPanel(ctx, prev)
		c.mu.Lock()
		c.err = err
		if err == nil {
			c.panel = p
			c.specs = nil
		}
		c.loading = nil
		c.mu.Unlock()
		close(done)
		// A load's spare append capacity and the replaced panel are garbage
		// now: return them to the OS rather than keep twice the panel resident.
		debug.FreeOSMemory()
		if err != nil {
			s.logger.Error("breadth: panel load failed", "error", err, "duration_ms", time.Since(start).Milliseconds())
			return
		}
		bars := 0
		for _, ser := range p.series {
			bars += len(ser.days)
		}
		s.logger.Info("breadth: panel loaded", "tickers", len(p.series), "bars", bars, "names", len(p.meta),
			"full", p.changed < 0, "changed", max(p.changed, 0), "duration_ms", time.Since(start).Milliseconds())
	}()
}

// breadthPanelNow returns the current panel, starting a background refresh
// when it's old, and waits only when there is none yet.
func (s *Server) breadthPanelNow(ctx context.Context) (*breadthPanel, error) {
	c := s.breadth
	c.mu.Lock()
	if p := c.panel; p != nil {
		if time.Since(p.loadedAt) > breadthPanelMaxAge && c.loading == nil {
			s.startBreadthLoad()
		}
		c.mu.Unlock()
		return p, nil
	}
	if c.loading == nil {
		s.startBreadthLoad()
	}
	done := c.loading
	c.mu.Unlock()
	select {
	case <-done:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.panel == nil {
		return nil, fmt.Errorf("loading closes: %w", c.err)
	}
	return c.panel, nil
}

// loadBreadthPanel loads a panel: from prev, reading again only the tickers
// changed since it was loaded, or (prev nil, or the changes unreadable, or most
// tickers changed) every ticker.
func (s *Server) loadBreadthPanel(ctx context.Context, prev *breadthPanel) (*breadthPanel, error) {
	var dbNow time.Time
	if err := s.pool.QueryRow(ctx, "SELECT now()").Scan(&dbNow); err != nil {
		return nil, fmt.Errorf("database time: %w", err)
	}
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := db.New(conn).ListFullStockMetadata(ctx)
	conn.Release()
	if err != nil {
		return nil, fmt.Errorf("stock metadata: %w", err)
	}
	meta := make(map[string]breadthMeta, len(rows))
	for _, r := range rows {
		meta[r.Symbol] = breadthMeta{
			symbol:    r.Symbol,
			name:      pgTextString(r.Name),
			exchange:  pgTextString(r.Exchange),
			country:   pgTextString(r.Country),
			assetType: pgTextString(r.AssetType),
			rbics: [6]string{
				pgTextString(r.RbicsEconomy), pgTextString(r.RbicsSector), pgTextString(r.RbicsSubsector),
				pgTextString(r.RbicsIndustryGroup), pgTextString(r.RbicsIndustry), pgTextString(r.RbicsSubindustry),
			},
			etf: [4]string{interfaceToString(r.EtfIssuer), interfaceToString(r.EtfAssetClass), interfaceToString(r.EtfFocus), interfaceToString(r.EtfNiche)},
		}
	}
	p := &breadthPanel{loadedAt: time.Now(), changesFrom: dbNow.Add(-breadthChangesMargin), meta: meta, changed: -1}
	if prev != nil {
		changed, err := s.changedTickers(ctx, prev.changesFrom)
		switch {
		case err != nil:
			s.logger.Warn("breadth: reading the changed tickers failed; reading every ticker", "error", err)
		case float64(len(changed)) <= breadthChangedFull*float64(len(prev.series)):
			var fresh map[string]*panelSeries
			if len(changed) > 0 {
				if fresh, err = s.loadBars(ctx, breadthPanelSince, changed); err != nil {
					return nil, err
				}
			}
			p.series, p.changed = mergeChanged(prev.series, fresh, changed), len(changed)
			return p, nil
		}
	}
	if p.series, err = s.loadBars(ctx, breadthPanelSince, nil); err != nil {
		return nil, err
	}
	return p, nil
}

// changedTickers lists the tickers whose daily bars (or weekly, monthly or
// dividends: price_ticker_changes doesn't tell them apart) changed since.
func (s *Server) changedTickers(ctx context.Context, since time.Time) ([]string, error) {
	rows, err := s.pool.Query(ctx, "SELECT ticker FROM price_ticker_changes WHERE changed_at >= $1", since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// mergeChanged is prev with each changed ticker's series replaced by its fresh
// one, or dropped when it has none now. prev is never modified: requests may
// be reading it.
func mergeChanged(prev, fresh map[string]*panelSeries, changed []string) map[string]*panelSeries {
	out := make(map[string]*panelSeries, len(prev)+len(fresh))
	for t, ser := range prev {
		out[t] = ser
	}
	for _, t := range changed {
		if ser := fresh[t]; ser != nil {
			out[t] = ser
		} else {
			delete(out, t)
		}
	}
	return out
}

// loadBars reads the daily bars since `since` of every ticker, or only of
// tickers when it isn't nil. Written by hand
// rather than as a sqlc query: the panel is ~14M rows, which sqlc's :many would
// hold as 14M structs. Here each row goes straight into its ticker's arrays
// (the ticker's bytes are only copied for a new ticker), and without ORDER BY:
// sorting each ticker in Go is cheaper than Postgres sorting them all. A
// missing high or low reads as the close, a missing volume as 0.
func (s *Server) loadBars(ctx context.Context, since time.Time, tickers []string) (map[string]*panelSeries, error) {
	sql := `SELECT ticker, date, close, COALESCE(high, close), COALESCE(low, close), COALESCE(volume, 0)::float8
		   FROM daily_prices WHERE date >= $1`
	args := []any{pgtype.Date{Time: since, Valid: true}}
	if tickers != nil {
		sql += " AND ticker = ANY($2)"
		args = append(args, tickers)
	}
	rows, err := s.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("daily bars: %w", err)
	}
	defer rows.Close()
	out := make(map[string]*panelSeries, 12000)
	var (
		ticker          pgtype.DriverBytes
		date            pgtype.Date
		px, hi, lo, vol float64
	)
	for rows.Next() {
		if err := rows.Scan(&ticker, &date, &px, &hi, &lo, &vol); err != nil {
			return nil, fmt.Errorf("daily bars: %w", err)
		}
		ser := out[string(ticker)]
		if ser == nil {
			ser = &panelSeries{}
			out[string(ticker)] = ser
		}
		ser.days = append(ser.days, civilDay(date.Time))
		ser.close = append(ser.close, px)
		ser.high = append(ser.high, float32(hi))
		ser.low = append(ser.low, float32(lo))
		ser.volume = append(ser.volume, float32(vol))
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("daily bars: %w", err)
	}
	for _, ser := range out {
		sortPanelSeries(ser)
	}
	return out, nil
}

// sortPanelSeries puts a ticker's bars in date order, keeps the last of a
// repeated day, and gives back the spare capacity append left (the panel
// lives for the life of the process).
func sortPanelSeries(ser *panelSeries) {
	n := len(ser.days)
	idx := make([]int, n)
	for i := range idx {
		idx[i] = i
	}
	if !sort.SliceIsSorted(ser.days, func(i, j int) bool { return ser.days[i] < ser.days[j] }) {
		sort.SliceStable(idx, func(a, b int) bool { return ser.days[idx[a]] < ser.days[idx[b]] })
	}
	keep := make([]int, 0, n)
	for _, i := range idx {
		if k := len(keep); k > 0 && ser.days[keep[k-1]] == ser.days[i] {
			keep[k-1] = i
			continue
		}
		keep = append(keep, i)
	}
	days := make([]int32, len(keep))
	closes := make([]float64, len(keep))
	hi, lo, vol := make([]float32, len(keep)), make([]float32, len(keep)), make([]float32, len(keep))
	for j, i := range keep {
		days[j], closes[j], hi[j], lo[j], vol[j] = ser.days[i], ser.close[i], ser.high[i], ser.low[i], ser.volume[i]
	}
	ser.days, ser.close, ser.high, ser.low, ser.volume = days, closes, hi, lo, vol
}

func civilDay(t time.Time) int32 {
	y, m, d := t.Date()
	return int32(time.Date(y, m, d, 0, 0, 0, 0, time.UTC).Unix() / 86400)
}

func dayString(day int32) string {
	return time.Unix(int64(day)*86400, 0).UTC().Format("2006-01-02")
}

// specStates returns every panel ticker's states for spec, computed once per
// panel and spec.
func (s *Server) specStates(p *breadthPanel, spec breadth.Spec) (map[string]breadth.Member, error) {
	key := fmt.Sprintf("%s|%v", spec.MAType, spec.Periods)
	c := s.breadth
	c.mu.Lock()
	for i, e := range c.specs {
		if e.key == key && e.panel == p {
			c.specs = append([]*breadthSpecStates{e}, append(c.specs[:i:i], c.specs[i+1:]...)...)
			c.mu.Unlock()
			return e.members, nil
		}
	}
	c.mu.Unlock()
	members, err := memberStates(p.series, spec)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	c.specs = append([]*breadthSpecStates{{key: key, panel: p, members: members}}, c.specs...)
	if len(c.specs) > breadthSpecCache {
		c.specs = c.specs[:breadthSpecCache]
	}
	c.mu.Unlock()
	return members, nil
}

// memberStates computes every ticker's states, on up to breadthWorkers cores
// (a 50-day FRAMA over every ticker takes seconds on one).
func memberStates(series map[string]*panelSeries, spec breadth.Spec) (map[string]breadth.Member, error) {
	hlv := breadth.NeedsHighLowVolume(spec.MAType)
	tickers := make([]string, 0, len(series))
	for t := range series {
		tickers = append(tickers, t)
	}
	members := make([]breadth.Member, len(tickers))
	errs := make([]error, len(tickers))
	var wg sync.WaitGroup
	jobs := make(chan int)
	for w := 0; w < min(runtime.NumCPU(), breadthWorkers); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				ps := series[tickers[i]]
				ser := ps.series(hlv)
				mas, err := breadth.MAs(ser, spec)
				if err != nil {
					errs[i] = fmt.Errorf("%s: %w", tickers[i], err)
					continue
				}
				members[i] = breadth.Member{Days: ps.days, States: breadth.States(ser, mas)}
			}
		}()
	}
	for i := range tickers {
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	out := make(map[string]breadth.Member, len(tickers))
	for i, t := range tickers {
		if errs[i] != nil {
			return nil, errs[i]
		}
		out[t] = members[i]
	}
	return out, nil
}

// breadthFilterPasses: does a name pass the filter? Asset type "Stocks" (the
// default), "ETFs" or "All", then every non-empty list. A name without
// metadata (a portfolio ticker missing from stock_metadata) passes only a
// filter without lists, whatever the asset type.
func breadthFilterPasses(f *pricev1.BreadthFilter, m breadthMeta, known bool) bool {
	if f == nil {
		f = &pricev1.BreadthFilter{}
	}
	lists := [][]string{f.Countries, f.Exchanges, f.Economies, f.Sectors, f.Subsectors, f.IndustryGroups, f.Industries, f.Subindustries,
		f.EtfIssuers, f.EtfAssetClasses, f.EtfFocuses, f.EtfNiches}
	if !known {
		for _, l := range lists {
			if len(l) > 0 {
				return false
			}
		}
		return true
	}
	switch f.AssetType {
	case "All":
	case "ETFs":
		if !m.isETF() {
			return false
		}
	default:
		if !m.isStock() {
			return false
		}
	}
	values := []string{m.country, m.exchange, m.rbics[0], m.rbics[1], m.rbics[2], m.rbics[3], m.rbics[4], m.rbics[5],
		m.etf[0], m.etf[1], m.etf[2], m.etf[3]}
	for i, l := range lists {
		if len(l) > 0 && !contains(l, values[i]) {
			return false
		}
	}
	return true
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// breadthScope is what a request groups: the level, the filter, the universe
// (nil = every name) and the caller's own groups.
type breadthScope struct {
	level    string
	filter   *pricev1.BreadthFilter
	universe map[string]bool
	custom   []*pricev1.BreadthGroup
}

func (sc breadthScope) inUniverse(sym string) bool { return sc.universe == nil || sc.universe[sym] }

// breadthGroups maps each group name to its members' symbols.
func (s *Server) breadthGroups(ctx context.Context, p *breadthPanel, sc breadthScope) (map[string][]string, error) {
	groups := map[string][]string{}
	switch sc.level {
	case "custom":
		for _, g := range sc.custom {
			name := g.GetName()
			for k := 2; groups[name] != nil; k++ { // two baskets with one name keep both
				name = fmt.Sprintf("%s (%d)", g.GetName(), k)
			}
			seen := map[string]bool{}
			members := []string{}
			for _, sym := range g.GetSymbols() {
				m, known := p.meta[sym]
				_, priced := p.series[sym]
				if seen[sym] || !sc.inUniverse(sym) || !(known || priced) || !breadthFilterPasses(sc.filter, m, known) {
					continue
				}
				seen[sym] = true
				members = append(members, sym)
			}
			groups[name] = members
		}
		return groups, nil
	case "portfolio":
		conn, err := s.pool.Acquire(ctx)
		if err != nil {
			return nil, err
		}
		defer conn.Release()
		q := db.New(conn)
		names, err := q.ListPortfolioIDNames(ctx)
		if err != nil {
			return nil, fmt.Errorf("portfolios: %w", err)
		}
		stocks, err := q.ListPortfolioStocks(ctx)
		if err != nil {
			return nil, fmt.Errorf("portfolio stocks: %w", err)
		}
		byID := map[string]string{}
		for _, n := range names {
			// viz's auto baskets (ids "auto:…", one per classification value,
			// country, exchange and tag value) repeat the other groupings, and
			// there are hundreds: a portfolio here is a saved list or the Book's.
			if strings.HasPrefix(n.ID, "auto:") {
				continue
			}
			byID[n.ID] = n.Name
		}
		seen := map[string]bool{}
		for _, st := range stocks {
			name := byID[st.PortfolioID]
			if name == "" || seen[name+"\x00"+st.Ticker] || !sc.inUniverse(st.Ticker) {
				continue
			}
			seen[name+"\x00"+st.Ticker] = true
			m, known := p.meta[st.Ticker]
			if breadthFilterPasses(sc.filter, m, known) {
				groups[name] = append(groups[name], st.Ticker)
			}
		}
		return groups, nil
	}
	for sym, m := range p.meta {
		if !sc.inUniverse(sym) || !breadthFilterPasses(sc.filter, m, true) {
			continue
		}
		var g string
		switch sc.level {
		case "all":
			g = breadthAllGroup
		case "country":
			g = m.country
		case "exchange":
			g = m.exchange
		case "rbics_economy":
			g = m.rbics[0]
		case "rbics_sector":
			g = m.rbics[1]
		case "rbics_subsector":
			g = m.rbics[2]
		case "rbics_industry_group":
			g = m.rbics[3]
		case "rbics_industry":
			g = m.rbics[4]
		case "rbics_subindustry":
			g = m.rbics[5]
		}
		// "@NA" is FactSet's "not available": no group, like a blank.
		if g != "" && g != "@NA" {
			groups[g] = append(groups[g], sym)
		}
	}
	return groups, nil
}

// unmatchedSymbols: the requested names the database holds neither metadata
// nor bars for, sorted.
func unmatchedSymbols(p *breadthPanel, req *pricev1.GetBreadthRequest) []string {
	seen := map[string]bool{}
	var out []string
	check := func(sym string) {
		if seen[sym] {
			return
		}
		seen[sym] = true
		_, known := p.meta[sym]
		_, priced := p.series[sym]
		if !known && !priced {
			out = append(out, sym)
		}
	}
	for _, sym := range req.GetSymbols() {
		check(sym)
	}
	for _, g := range req.GetGroups() {
		for _, sym := range g.GetSymbols() {
			check(sym)
		}
	}
	sort.Strings(out)
	return out
}

func membersOf(states map[string]breadth.Member, syms []string) []breadth.Member {
	out := make([]breadth.Member, 0, len(syms))
	for _, sym := range syms {
		if m, ok := states[sym]; ok {
			out = append(out, m)
		}
	}
	return out
}

func breadthRow(name string, names int, sum breadth.Summary, n int) *pricev1.BreadthRow {
	row := &pricev1.BreadthRow{
		Group:         name,
		Names:         int32(names),
		WithData:      int32(sum.Point.WithData),
		Above:         int32(sum.Point.Above),
		Below:         int32(sum.Point.Below),
		PctAbove:      sum.PctAbove,
		PctBelow:      sum.PctBelow,
		PctAboveEach:  sum.PctEach,
		Change_1W:     sum.Change1W,
		Change_1M:     sum.Change1M,
		Percentile:    sum.Percentile,
		Percentile_1Y: sum.Percentile1Y,
		Sparkline:     sum.Sparkline,
	}
	row.AboveEach = make([]int32, n)
	for k := 0; k < n && k < len(sum.Point.AboveEach); k++ {
		row.AboveEach[k] = int32(sum.Point.AboveEach[k])
	}
	return row
}

// GetBreadth implements PriceService.GetBreadth.
func (s *Server) GetBreadth(ctx context.Context, req *pricev1.GetBreadthRequest) (*pricev1.GetBreadthResponse, error) {
	level := req.GetGroupBy()
	if level == "" {
		level = "rbics_sector"
	}
	if !breadthLevels[level] {
		return nil, status.Errorf(codes.InvalidArgument, "group_by %q is not a level", level)
	}
	combine := req.GetCombine()
	if combine != "" && combine != "all" && combine != "any" {
		return nil, status.Errorf(codes.InvalidArgument, "combine %q: use all or any", combine)
	}
	spec := breadth.Spec{MAType: req.GetMaType(), Any: combine == "any"}
	for _, p := range req.GetPeriods() {
		spec.Periods = append(spec.Periods, int(p))
	}
	if err := spec.Validate(); err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}
	n := len(spec.Periods)
	if spi := req.GetStudyPeriodIndex(); spi < 0 || int(spi) >= n {
		return nil, status.Errorf(codes.InvalidArgument, "study_period_index %d: there are %d periods", spi, n)
	}

	panel, err := s.breadthPanelNow(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "breadth: %v", err)
	}
	sc := breadthScope{level: level, filter: req.GetFilter(), custom: req.GetGroups()}
	if syms := req.GetSymbols(); len(syms) > 0 {
		sc.universe = make(map[string]bool, len(syms))
		for _, sym := range syms {
			sc.universe[sym] = true
		}
	}
	groups, err := s.breadthGroups(ctx, panel, sc)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "breadth: %v", err)
	}
	states, err := s.specStates(panel, spec)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "breadth: %v", err)
	}

	resp := &pricev1.GetBreadthResponse{
		DataLoadedAt: panel.loadedAt.UTC().Format(time.RFC3339),
		Unmatched:    unmatchedSymbols(panel, req),
	}
	var asOf, from int32
	union := map[string]bool{}
	for name, syms := range groups {
		for _, sym := range syms {
			union[sym] = true
		}
		pts := breadth.History(membersOf(states, syms), n, spec.Any, 0)
		resp.Rows = append(resp.Rows, breadthRow(name, len(syms), breadth.Summarize(pts, n), n))
		if len(pts) > 0 {
			asOf = max(asOf, pts[len(pts)-1].Day)
			for _, p := range pts {
				if p.WithData > 0 {
					if from == 0 || p.Day < from {
						from = p.Day
					}
					break
				}
			}
		}
	}
	sort.Slice(resp.Rows, func(i, j int) bool { return resp.Rows[i].Group < resp.Rows[j].Group })
	all := make([]string, 0, len(union))
	for sym := range union {
		all = append(all, sym)
	}
	sort.Strings(all)
	if len(groups) > 0 {
		pts := breadth.History(membersOf(states, all), n, spec.Any, 0)
		resp.Total = breadthRow(breadthTotalGroup, len(all), breadth.Summarize(pts, n), n)
	}
	if asOf > 0 {
		resp.AsOf = dayString(asOf)
	}
	if from > 0 {
		resp.HistoryFrom = dayString(from)
	}

	if dg := req.GetDetailGroup(); dg != "" {
		syms, ok := groups[dg]
		if dg == breadthTotalGroup {
			syms, ok = all, len(groups) > 0
		}
		if ok {
			detail, err := s.breadthDetail(panel, dg, syms, spec, req)
			if err != nil {
				return nil, status.Errorf(codes.Internal, "breadth: %v", err)
			}
			resp.Detail = detail
		}
	}
	return resp, nil
}

// breadthDetail is one group's full history, its members today and, when
// asked, the forward-return study.
func (s *Server) breadthDetail(p *breadthPanel, group string, syms []string, spec breadth.Spec, req *pricev1.GetBreadthRequest) (*pricev1.BreadthDetail, error) {
	n := len(spec.Periods)
	hlv := breadth.NeedsHighLowVolume(spec.MAType)
	members := make([]breadth.Member, 0, len(syms))
	type latest struct {
		sym  string
		ser  breadth.Series
		mas  [][]float64
		st   []breadth.State
		have bool
	}
	rows := make([]latest, 0, len(syms))
	for _, sym := range syms {
		ps, ok := p.series[sym]
		if !ok || len(ps.days) == 0 {
			rows = append(rows, latest{sym: sym})
			continue
		}
		ser := ps.series(hlv)
		mas, err := breadth.MAs(ser, spec)
		if err != nil {
			return nil, err
		}
		st := breadth.States(ser, mas)
		members = append(members, breadth.Member{Days: ser.Days, States: st})
		rows = append(rows, latest{sym: sym, ser: ser, mas: mas, st: st, have: true})
	}
	pts := breadth.History(members, n, spec.Any, 0)
	sum := breadth.Summarize(pts, n)
	d := &pricev1.BreadthDetail{Group: group, Percentile: sum.Percentile, Percentile_1Y: sum.Percentile1Y}
	for _, pt := range pts {
		bp := &pricev1.BreadthPoint{Date: dayString(pt.Day), WithData: int32(pt.WithData), PctAbove: breadth.Pct(pt.Above, pt.WithData)}
		for k := 0; k < n; k++ {
			bp.PctAboveEach = append(bp.PctAboveEach, breadth.Pct(pt.AboveEach[k], pt.WithData))
		}
		d.History = append(d.History, bp)
	}
	var lastDay int32
	if len(pts) > 0 {
		lastDay = pts[len(pts)-1].Day
	}

	var study breadth.GroupStudy
	if req.GetStudy() {
		k := int(req.GetStudyPeriodIndex())
		sm := make([]breadth.StudyMember, 0, len(rows))
		for _, r := range rows {
			if r.have {
				sm = append(sm, breadth.StudyMember{Symbol: r.sym, Days: r.ser.Days, Close: r.ser.Close, MA: r.mas[k]})
			}
		}
		var ms *breadth.MemberStudy
		study, ms = breadth.Study(sm, pts, lastDay, req.GetStudyMember())
		d.Study = groupStudyProto(study, spec.Periods[k])
		if ms != nil {
			d.MemberStudy = memberStudyProto(req.GetStudyMember(), ms)
		}
	}

	full8 := uint8(1<<n) - 1
	for _, r := range rows {
		m := p.meta[r.sym]
		bm := &pricev1.BreadthMember{Symbol: r.sym, Name: m.name, Country: m.country, Exchange: m.exchange, State: "no_data",
			DistancePctile: math.NaN(), Decile: -1, Band: -1}
		bm.Ma = make([]float64, n)
		bm.DistancePct = make([]float64, n)
		for k := range bm.Ma {
			bm.Ma[k], bm.DistancePct[k] = math.NaN(), math.NaN()
		}
		if !r.have {
			bm.Note = "no daily closes"
			d.Members = append(d.Members, bm)
			continue
		}
		i := len(r.ser.Days) - 1
		bm.LastDate = dayString(r.ser.Days[i])
		bm.Close = r.ser.Close[i]
		for k := 0; k < n; k++ {
			bm.Ma[k] = r.mas[k][i]
			if !math.IsNaN(bm.Ma[k]) && bm.Ma[k] != 0 {
				bm.DistancePct[k] = (bm.Close/bm.Ma[k] - 1) * 100
			}
		}
		switch st := r.st[i]; {
		case lastDay-r.ser.Days[i] >= breadth.StaleDays:
			bm.Note = "no bar since " + bm.LastDate
		case !st.Valid:
			bm.Note = fmt.Sprintf("only %d bars (needs %d)", len(r.ser.Days), maxInt(spec.Periods))
		case st.Mask == full8:
			bm.State = "above"
		case st.Mask == 0:
			bm.State = "below"
		default:
			bm.State = "mixed"
		}
		if rd, ok := study.Members[r.sym]; ok {
			bm.DistancePctile, bm.Decile, bm.Band = rd.Pctile, int32(rd.Decile), int32(rd.Band)
			bm.Past = cellsProto(rd.Past)
		}
		d.Members = append(d.Members, bm)
	}
	sort.Slice(d.Members, func(i, j int) bool { return d.Members[i].Symbol < d.Members[j].Symbol })
	return d, nil
}

func cellsProto(cs []breadth.Cell) []*pricev1.BreadthStudyCell {
	out := make([]*pricev1.BreadthStudyCell, len(cs))
	for i, c := range cs {
		out[i] = &pricev1.BreadthStudyCell{Horizon: int32(c.Horizon), N: int32(c.N), Days: int32(c.Days),
			MeanRaw: c.MeanRaw, MeanExcess: c.MeanExcess, Hit: c.Hit, TStat: c.T}
	}
	return out
}

func bucketsProto(bs []breadth.Bucket) []*pricev1.BreadthStudyBucket {
	out := make([]*pricev1.BreadthStudyBucket, len(bs))
	for i, b := range bs {
		out[i] = &pricev1.BreadthStudyBucket{Label: b.Label, Lo: b.Lo, Hi: b.Hi, Readings: int32(b.Readings),
			Cells: cellsProto(b.Cells), MembersToday: int32(b.MembersToday)}
	}
	return out
}

func groupStudyProto(g breadth.GroupStudy, period int) *pricev1.BreadthGroupStudy {
	out := &pricev1.BreadthGroupStudy{
		Period:             int32(period),
		Deciles:            bucketsProto(g.Deciles),
		Bands:              bucketsProto(g.Bands),
		AllDays:            cellsProto(g.AllDays),
		BreadthQuintiles:   bucketsProto(g.BreadthQuintiles),
		BreadthAllDays:     cellsProto(g.BreadthAllDays),
		BreadthPctileToday: g.BreadthPctileToday,
	}
	for _, h := range breadth.Horizons {
		out.Horizons = append(out.Horizons, int32(h))
	}
	if g.From > 0 {
		out.From = dayString(g.From)
	}
	return out
}

func memberStudyProto(sym string, m *breadth.MemberStudy) *pricev1.BreadthMemberStudy {
	out := &pricev1.BreadthMemberStudy{Symbol: sym, Deciles: bucketsProto(m.Deciles), Bands: bucketsProto(m.Bands), AllDays: cellsProto(m.AllDays)}
	for _, h := range m.History {
		out.History = append(out.History, &pricev1.BreadthDistancePoint{Date: dayString(h.Day), DistancePct: h.DistancePct, Pctile: h.Pctile})
	}
	return out
}

func maxInt(v []int) int {
	m := 0
	for _, x := range v {
		m = max(m, x)
	}
	return m
}
