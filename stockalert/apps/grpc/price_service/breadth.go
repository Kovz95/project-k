package main

// GetBreadth (reit-viz/docs/breadth-plan.md): for every group of names (an
// RBICS level, country, exchange or portfolio), the share above their moving
// averages, today and over time. The maths is stockalert/indicator/breadth;
// this file finds the members and their closes.
//
// The table reads a panel of the last ~2 years of closes for every ticker,
// held in memory and refreshed in the background every 30 minutes (a request
// never waits for a refresh, only for the first load). A group's full history
// (the drill-down) reads its members' closes from the database.

import (
	"context"
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator/breadth"
)

const (
	// breadthPanelDays of closes are kept: a 250-day average plus a year of readings.
	breadthPanelDays = 760
	// breadthPanelMaxAge: an older panel is reloaded in the background.
	breadthPanelMaxAge = 30 * time.Minute
	// breadthLoadTimeout bounds one panel load.
	breadthLoadTimeout = 5 * time.Minute
	// breadthSpecCache: how many moving-average specs keep their per-ticker states.
	breadthSpecCache = 4
	// breadthDetailMaxDB: a drill-down into a bigger group (a whole country)
	// reads the panel's ~2 years instead of every member's full history.
	breadthDetailMaxDB = 1500
)

// The group-by levels GetBreadth accepts.
var breadthLevels = map[string]bool{
	"rbics_economy": true, "rbics_sector": true, "rbics_subsector": true,
	"rbics_industry_group": true, "rbics_industry": true, "rbics_subindustry": true,
	"country": true, "exchange": true, "portfolio": true,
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

type breadthPanel struct {
	loadedAt time.Time
	meta     map[string]breadthMeta
	series   map[string]*breadth.Series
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
		p, err := s.loadBreadthPanel(ctx)
		c.mu.Lock()
		c.err = err
		if err == nil {
			c.panel = p
			c.specs = nil
		}
		c.loading = nil
		c.mu.Unlock()
		close(done)
		if err != nil {
			s.logger.Error("breadth: panel load failed", "error", err, "duration_ms", time.Since(start).Milliseconds())
			return
		}
		bars := 0
		for _, ser := range p.series {
			bars += len(ser.Days)
		}
		s.logger.Info("breadth: panel loaded", "tickers", len(p.series), "bars", bars, "names", len(p.meta), "duration_ms", time.Since(start).Milliseconds())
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

func (s *Server) loadBreadthPanel(ctx context.Context) (*breadthPanel, error) {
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
	series, err := s.loadCloses(ctx, nil, time.Now().UTC().AddDate(0, 0, -breadthPanelDays))
	if err != nil {
		return nil, err
	}
	return &breadthPanel{loadedAt: time.Now(), meta: meta, series: series}, nil
}

// loadCloses reads ticker, date, close since `since`, for every ticker when
// tickers is nil. Written by hand rather than as a sqlc query: the panel is
// ~4M rows, which sqlc's :many would hold as 4M structs. Here each row goes
// straight into its ticker's arrays (the ticker's bytes are only copied for a
// new ticker), and without ORDER BY: sorting each ticker in Go is cheaper
// than Postgres sorting them all.
func (s *Server) loadCloses(ctx context.Context, tickers []string, since time.Time) (map[string]*breadth.Series, error) {
	q := `SELECT ticker, date, close FROM daily_prices WHERE date >= $1`
	args := []any{pgtype.Date{Time: since, Valid: true}}
	if tickers != nil {
		q += ` AND ticker = ANY($2)`
		args = append(args, tickers)
	}
	rows, err := s.pool.Query(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("daily closes: %w", err)
	}
	defer rows.Close()
	size := 12000 // every ticker
	if tickers != nil {
		size = len(tickers)
	}
	out := make(map[string]*breadth.Series, size)
	var (
		ticker pgtype.DriverBytes
		date   pgtype.Date
		px     float64
	)
	for rows.Next() {
		if err := rows.Scan(&ticker, &date, &px); err != nil {
			return nil, fmt.Errorf("daily closes: %w", err)
		}
		ser := out[string(ticker)]
		if ser == nil {
			ser = &breadth.Series{}
			out[string(ticker)] = ser
		}
		ser.Days = append(ser.Days, civilDay(date.Time))
		ser.Close = append(ser.Close, px)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("daily closes: %w", err)
	}
	for _, ser := range out {
		breadth.SortSeries(ser)
		// append leaves up to half of each array unused; the panel lives for
		// the life of the process, so give it back.
		if cap(ser.Days) > len(ser.Days)+len(ser.Days)/8 {
			ser.Days = append([]int32(nil), ser.Days...)
			ser.Close = append([]float64(nil), ser.Close...)
		}
	}
	return out, nil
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

func memberStates(series map[string]*breadth.Series, spec breadth.Spec) (map[string]breadth.Member, error) {
	out := make(map[string]breadth.Member, len(series))
	for t, ser := range series {
		mas, err := breadth.MAs(*ser, spec)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", t, err)
		}
		out[t] = breadth.Member{Days: ser.Days, States: breadth.States(*ser, mas)}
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

// breadthGroups maps each group name to its members' symbols.
func (s *Server) breadthGroups(ctx context.Context, p *breadthPanel, level string, f *pricev1.BreadthFilter) (map[string][]string, error) {
	groups := map[string][]string{}
	if level == "portfolio" {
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
			byID[n.ID] = n.Name
		}
		seen := map[string]bool{}
		for _, st := range stocks {
			name := byID[st.PortfolioID]
			if name == "" || seen[name+"\x00"+st.Ticker] {
				continue
			}
			seen[name+"\x00"+st.Ticker] = true
			m, known := p.meta[st.Ticker]
			if breadthFilterPasses(f, m, known) {
				groups[name] = append(groups[name], st.Ticker)
			}
		}
		return groups, nil
	}
	for sym, m := range p.meta {
		if !breadthFilterPasses(f, m, true) {
			continue
		}
		var g string
		switch level {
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

	panel, err := s.breadthPanelNow(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Unavailable, "breadth: %v", err)
	}
	groups, err := s.breadthGroups(ctx, panel, level, req.GetFilter())
	if err != nil {
		return nil, status.Errorf(codes.Internal, "breadth: %v", err)
	}
	states, err := s.specStates(panel, spec)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "breadth: %v", err)
	}

	resp := &pricev1.GetBreadthResponse{DataLoadedAt: panel.loadedAt.UTC().Format(time.RFC3339)}
	var asOf, from int32
	for name, syms := range groups {
		members := make([]breadth.Member, 0, len(syms))
		for _, sym := range syms {
			if m, ok := states[sym]; ok {
				members = append(members, m)
			}
		}
		pts := breadth.History(members, n, spec.Any, 0)
		sum := breadth.Summarize(pts, n)
		row := &pricev1.BreadthRow{
			Group:        name,
			Names:        int32(len(syms)),
			WithData:     int32(sum.Point.WithData),
			Above:        int32(sum.Point.Above),
			Below:        int32(sum.Point.Below),
			PctAbove:     sum.PctAbove,
			PctBelow:     sum.PctBelow,
			PctAboveEach: sum.PctEach,
			Change_1W:    sum.Change1W,
			Change_1M:    sum.Change1M,
			Percentile:   sum.Percentile,
			Sparkline:    sum.Sparkline,
		}
		row.AboveEach = make([]int32, n)
		for k := 0; k < n && k < len(sum.Point.AboveEach); k++ {
			row.AboveEach[k] = int32(sum.Point.AboveEach[k])
		}
		resp.Rows = append(resp.Rows, row)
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
	if asOf > 0 {
		resp.AsOf = dayString(asOf)
	}
	if from > 0 {
		resp.HistoryFrom = dayString(from)
	}

	if dg := req.GetDetailGroup(); dg != "" {
		if syms, ok := groups[dg]; ok {
			detail, err := s.breadthDetail(ctx, panel, dg, syms, spec)
			if err != nil {
				return nil, status.Errorf(codes.Internal, "breadth: %v", err)
			}
			resp.Detail = detail
		}
	}
	return resp, nil
}

// breadthDetail is one group's full history and its members today.
func (s *Server) breadthDetail(ctx context.Context, p *breadthPanel, group string, syms []string, spec breadth.Spec) (*pricev1.BreadthDetail, error) {
	n := len(spec.Periods)
	full := p.series
	if len(syms) <= breadthDetailMaxDB {
		var err error
		if full, err = s.loadCloses(ctx, syms, time.Date(2000, 1, 1, 0, 0, 0, 0, time.UTC)); err != nil {
			return nil, err
		}
	}
	members := make([]breadth.Member, 0, len(syms))
	type latest struct {
		sym  string
		ser  *breadth.Series
		mas  [][]float64
		st   []breadth.State
		have bool
	}
	rows := make([]latest, 0, len(syms))
	for _, sym := range syms {
		ser, ok := full[sym]
		if !ok || len(ser.Days) == 0 {
			rows = append(rows, latest{sym: sym})
			continue
		}
		mas, err := breadth.MAs(*ser, spec)
		if err != nil {
			return nil, err
		}
		st := breadth.States(*ser, mas)
		members = append(members, breadth.Member{Days: ser.Days, States: st})
		rows = append(rows, latest{sym: sym, ser: ser, mas: mas, st: st, have: true})
	}
	pts := breadth.History(members, n, spec.Any, 0)
	sum := breadth.Summarize(pts, n)
	d := &pricev1.BreadthDetail{Group: group, Percentile: sum.Percentile}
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
	full8 := uint8(1<<n) - 1
	for _, r := range rows {
		m := p.meta[r.sym]
		bm := &pricev1.BreadthMember{Symbol: r.sym, Name: m.name, Country: m.country, Exchange: m.exchange, State: "no_data"}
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
		d.Members = append(d.Members, bm)
	}
	sort.Slice(d.Members, func(i, j int) bool { return d.Members[i].Symbol < d.Members[j].Symbol })
	return d, nil
}

func maxInt(v []int) int {
	m := 0
	for _, x := range v {
		m = max(m, x)
	}
	return m
}
