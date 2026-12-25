package main

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/expr"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"

	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	scanLookbackDaysDaily   = 400   // ~280 trading days; supports SMA(200) + buffer
	scanLookbackDaysWeekly  = 2000  // ~285 weekly bars; supports SMA(200) weekly + buffer
	scanLookbackDaysMonthly = 11000 // ~30 years of months; whatever monthly history exists
	scanLookbackDaysHourly  = 90    // ~60 trading days x 6.5h ~= 390 hourly bars
	scanMinBars             = 50
	scanMaxConcurrency      = 20
	scanMaxTickersCap       = 20000
	scanMaxLookback         = 250
	scanMaxTotalMatches     = 50000
	// defaultIndicatorBars is the trailing window returned by GetIndicatorSeries
	// when the request leaves max_bars unset (~3 trading years of daily bars).
	defaultIndicatorBars = 750
	maxIndicatorBars     = 5000
)

// metaRow is a convenience view of ListFullStockMetadataRow for filtering and building ScanMatch.
type metaRow struct {
	symbol             string
	name               string
	exchange           string
	country            string
	assetType          string
	rbicsEconomy       string
	rbicsSector        string
	rbicsSubsector     string
	rbicsIndustryGroup string
	rbicsIndustry      string
	rbicsSubindustry   string
}

type scanSeries struct {
	data  *indicator.OHLCV
	times []time.Time
}

func (s *Server) RunScan(ctx context.Context, req *pricev1.RunScanRequest) (resp *pricev1.RunScanResponse, err error) {
	defer func() {
		if r := recover(); r != nil {
			resp = nil
			err = status.Errorf(codes.Internal, "RunScan panic: %v", r)
		}
	}()

	if len(req.GetConditions()) == 0 && !hasMixedTimeframeScan(req) {
		return &pricev1.RunScanResponse{}, nil
	}

	// Use a dedicated connection for metadata only; workers acquire their own
	// connections because pgx connections are not concurrent-safe.
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	metaRows, err := db.New(conn).ListFullStockMetadata(ctx)
	conn.Release()
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list full stock metadata: %v", err)
	}

	metaBySymbol := make(map[string]metaRow, len(metaRows))
	for _, r := range metaRows {
		metaBySymbol[r.Symbol] = metaRow{
			symbol:             r.Symbol,
			name:               pgTextString(r.Name),
			exchange:           pgTextString(r.Exchange),
			country:            pgTextString(r.Country),
			assetType:          pgTextString(r.AssetType),
			rbicsEconomy:       pgTextString(r.RbicsEconomy),
			rbicsSector:        pgTextString(r.RbicsSector),
			rbicsSubsector:     pgTextString(r.RbicsSubsector),
			rbicsIndustryGroup: pgTextString(r.RbicsIndustryGroup),
			rbicsIndustry:      pgTextString(r.RbicsIndustry),
			rbicsSubindustry:   pgTextString(r.RbicsSubindustry),
		}
	}

	var tickers []string
	if len(req.Tickers) > 0 {
		tickers = req.Tickers
	} else {
		tickers = resolveTickersFromFilter(metaRows, req.GetSymbolFilter())
	}

	maxTickers := int(req.GetMaxTickers())
	if maxTickers <= 0 {
		maxTickers = scanMaxTickersCap
	}
	if len(tickers) > maxTickers {
		tickers = tickers[:maxTickers]
	}

	registry := indicator.NewDefaultRegistry()
	legacyEval := expr.NewEvaluator(registry)
	mixedEval := alertpkg.NewEvaluator(registry)
	combinationLogic := req.GetCombinationLogic()
	if combinationLogic == "" {
		combinationLogic = "AND"
	}

	lookbackDays := int(req.GetLookbackDays())
	if lookbackDays < 0 {
		lookbackDays = 0
	}
	if lookbackDays > scanMaxLookback {
		lookbackDays = scanMaxLookback
	}

	mixedParams := scanParamsToAlertParams(req.GetMixedTimeframeParams())

	// The same start: every bar the scan reads (the last lookbackDays+1) must
	// read the value computed from the name's first stored bar, so each
	// timeframe's loader holds the bars the conditions need for that.
	ctx = context.WithValue(ctx, scanNeedKey{}, alertpkg.ConditionsNeed(req.GetConditions(), mixedParams, timeframeEnumToKey(req.GetTimeframe()), lookbackDays))

	// Pair mode: scan ratio (ticker1/ticker2) series instead of single symbols.
	if len(req.GetPairs()) > 0 {
		return s.runPairScan(ctx, req, metaBySymbol, legacyEval, mixedEval, combinationLogic, lookbackDays, mixedParams)
	}

	// Conditions that read a workbook valuation: every name's inputs in one query (valuation_inputs.go).
	if keys := alertpkg.ConditionsValuationKeys(req.GetConditions(), mixedParams); len(keys) > 0 {
		vconn, err := s.pool.Acquire(ctx)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
		}
		ctx = withScanValuations(ctx, db.New(vconn), tickers, keys)
		vconn.Release()
	}

	var mu sync.Mutex
	var matches []*pricev1.ScanMatch
	var tally scanTally
	truncated := false
	sem := make(chan struct{}, scanMaxConcurrency)
	var wg sync.WaitGroup

	for _, ticker := range tickers {
		// Stop scheduling more work once the client has gone away (this can be a
		// scan of up to scanMaxTickersCap tickers; without this the loop keeps
		// spawning workers long after the caller cancelled).
		if ctx.Err() != nil {
			break
		}
		ticker := ticker
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer func() {
				<-sem
				wg.Done()
			}()

			if ctx.Err() != nil {
				return
			}

			mu.Lock()
			if len(matches) >= scanMaxTotalMatches {
				truncated = true
				mu.Unlock()
				return
			}
			mu.Unlock()

			workerConn, err := s.pool.Acquire(ctx)
			if err != nil {
				mu.Lock()
				tally.add(ticker, scanStatus{problem: "the price database didn't answer"}, false)
				mu.Unlock()
				return
			}
			defer workerConn.Release()
			q := db.New(workerConn)

			var tickerMatches []*pricev1.ScanMatch
			var st scanStatus
			if mixedParams != nil && len(mixedParams.TimeframeGroups) > 0 {
				tickerMatches, st = s.scanOneTickerMixed(
					ctx,
					q,
					mixedEval,
					ticker,
					metaBySymbol[ticker],
					req.GetTimeframe(),
					mixedParams,
					lookbackDays,
				)
			} else {
				tickerMatches, st = s.scanOneTicker(
					ctx,
					q,
					legacyEval,
					ticker,
					metaBySymbol[ticker],
					req.GetTimeframe(),
					req.GetConditions(),
					combinationLogic,
					lookbackDays,
				)
			}

			for _, m := range tickerMatches {
				m.LastBar = st.lastBar
			}

			mu.Lock()
			tally.add(ticker, st, len(tickerMatches) > 0)
			matches = append(matches, tickerMatches...)
			if len(matches) >= scanMaxTotalMatches {
				truncated = true
			}
			mu.Unlock()
		}()
	}

	wg.Wait()
	// A scan cut short has names nobody looked at: an error, not an answer.
	if ctx.Err() != nil {
		return nil, status.FromContextError(ctx.Err()).Err()
	}

	resp = &pricev1.RunScanResponse{
		Matches:   matches,
		Checked:   int32(tally.checked),
		Unchecked: tally.unchecked,
		LatestBar: tally.latestBar,
	}
	if truncated {
		resp.ErrorMessage = "Results truncated: exceeded 50,000 match limit."
	}
	return resp, nil
}

// scanStatus says whether one name could be evaluated on its newest bar.
type scanStatus struct {
	lastBar string // its newest bar; "" without price data
	problem string // why it couldn't be evaluated; "" when it was
}

// scanTally counts what a scan could and couldn't answer for. A name that
// matched was answered, whatever else went wrong (one broken condition under OR).
type scanTally struct {
	checked   int
	unchecked []*pricev1.ScanUnchecked
	latestBar string
}

func (t *scanTally) add(ticker string, st scanStatus, matched bool) {
	t.addPair(ticker, "", st, matched)
}

// addPair is add for a pair (ticker2 its denominator; "" for a single name).
func (t *scanTally) addPair(ticker, ticker2 string, st scanStatus, matched bool) {
	if st.problem != "" && !matched {
		t.unchecked = append(t.unchecked, &pricev1.ScanUnchecked{Ticker: ticker, Ticker2: ticker2, Reason: st.problem})
		return
	}
	t.checked++
	if st.lastBar > t.latestBar {
		t.latestBar = st.lastBar
	}
}

// seriesStatus is the status of a name's primary series before any evaluation.
func seriesStatus(data *indicator.OHLCV) scanStatus {
	if data == nil || data.Len() == 0 {
		return scanStatus{problem: "no price data"}
	}
	st := scanStatus{}
	if n := len(data.Dates); n > 0 {
		st.lastBar = data.Dates[n-1]
	}
	if data.Len() < scanMinBars {
		st.problem = fmt.Sprintf("only %d bars", data.Len())
	}
	return st
}

// runPairScan scans ratio (ticker1/ticker2) series for the request's pairs,
// mirroring RunScan's single-symbol concurrency but over synthesized ratio OHLCV.
// It counts the pairs it answered for and names, by both legs, each it couldn't
// (a ratio valuation a leg can't read, plan step V4; no price data; too few bars).
func (s *Server) runPairScan(
	ctx context.Context,
	req *pricev1.RunScanRequest,
	metaBySymbol map[string]metaRow,
	legacyEval *expr.Evaluator,
	mixedEval *alertpkg.Evaluator,
	combinationLogic string,
	lookbackDays int,
	mixedParams *alertpkg.MixedTimeframeParams,
) (*pricev1.RunScanResponse, error) {
	pairs := req.GetPairs()
	maxPairs := int(req.GetMaxTickers())
	if maxPairs <= 0 {
		maxPairs = scanMaxTickersCap
	}
	if len(pairs) > maxPairs {
		pairs = pairs[:maxPairs]
	}

	// Conditions that read a workbook valuation: every leg's inputs in one query (valuation_inputs.go).
	if keys := alertpkg.ConditionsValuationKeys(req.GetConditions(), mixedParams); len(keys) > 0 {
		var legs []string
		seen := map[string]bool{}
		for _, p := range pairs {
			for _, t := range []string{strings.TrimSpace(p.GetTicker1()), strings.TrimSpace(p.GetTicker2())} {
				if t != "" && !seen[t] {
					seen[t] = true
					legs = append(legs, t)
				}
			}
		}
		vconn, err := s.pool.Acquire(ctx)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
		}
		ctx = withScanValuations(ctx, db.New(vconn), legs, keys)
		vconn.Release()
	}

	var mu sync.Mutex
	var matches []*pricev1.ScanMatch
	var tally scanTally
	truncated := false
	sem := make(chan struct{}, scanMaxConcurrency)
	var wg sync.WaitGroup

	for _, pair := range pairs {
		if ctx.Err() != nil {
			break
		}
		t1 := strings.TrimSpace(pair.GetTicker1())
		t2 := strings.TrimSpace(pair.GetTicker2())
		if t1 == "" || t2 == "" || t1 == t2 {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(t1, t2 string) {
			defer func() {
				<-sem
				wg.Done()
			}()
			if ctx.Err() != nil {
				return
			}

			mu.Lock()
			if len(matches) >= scanMaxTotalMatches {
				truncated = true
				mu.Unlock()
				return
			}
			mu.Unlock()

			workerConn, err := s.pool.Acquire(ctx)
			if err != nil {
				mu.Lock()
				tally.addPair(t1, t2, scanStatus{problem: "the price database didn't answer"}, false)
				mu.Unlock()
				return
			}
			defer workerConn.Release()
			q := db.New(workerConn)

			var pairMatches []*pricev1.ScanMatch
			var st scanStatus
			if mixedParams != nil && len(mixedParams.TimeframeGroups) > 0 {
				pairMatches, st = s.scanOnePairMixed(ctx, q, mixedEval, t1, t2, metaBySymbol[t1], req.GetTimeframe(), mixedParams, lookbackDays)
			} else {
				pairMatches, st = s.scanOnePair(ctx, q, legacyEval, t1, t2, metaBySymbol[t1], req.GetTimeframe(), req.GetConditions(), combinationLogic, lookbackDays)
			}

			mu.Lock()
			tally.addPair(t1, t2, st, len(pairMatches) > 0)
			matches = append(matches, pairMatches...)
			if len(matches) >= scanMaxTotalMatches {
				truncated = true
			}
			mu.Unlock()
		}(t1, t2)
	}

	wg.Wait()
	// A scan cut short has pairs nobody looked at: an error, not an answer.
	if ctx.Err() != nil {
		return nil, status.FromContextError(ctx.Err()).Err()
	}

	resp := &pricev1.RunScanResponse{Matches: matches, Checked: int32(tally.checked), Unchecked: tally.unchecked, LatestBar: tally.latestBar}
	if truncated {
		resp.ErrorMessage = "Results truncated: exceeded 50,000 match limit."
	}
	return resp, nil
}

// loadRatioOHLCVForKey loads both legs and synthesizes the ratio OHLCV for a timeframe.
func (s *Server) loadRatioOHLCVForKey(ctx context.Context, q *db.Queries, t1, t2, timeframeKey string) *indicator.OHLCV {
	num := s.loadOHLCVForKey(ctx, q, t1, timeframeKey)
	den := s.loadOHLCVForKey(ctx, q, t2, timeframeKey)
	if num == nil || den == nil {
		return nil
	}
	return indicator.RatioOHLCV(num, den)
}

// loadRatioSeriesForKey is loadSeriesForKey over a synthesized ratio series.
func (s *Server) loadRatioSeriesForKey(ctx context.Context, q *db.Queries, t1, t2, timeframeKey string) *scanSeries {
	data := s.loadRatioOHLCVForKey(ctx, q, t1, t2, timeframeKey)
	if data == nil || data.Len() == 0 {
		return nil
	}
	times, ok := parseSeriesTimes(data.Dates, timeframeKey)
	if !ok || len(times) != data.Len() {
		return nil
	}
	return &scanSeries{data: data, times: times}
}

// scanOnePair evaluates single-timeframe conditions over one pair's ratio series.
func (s *Server) scanOnePair(
	ctx context.Context,
	q *db.Queries,
	eval *expr.Evaluator,
	t1, t2 string,
	meta metaRow,
	timeframe pricev1.Timeframe,
	conditions []string,
	combinationLogic string,
	lookbackDays int,
) ([]*pricev1.ScanMatch, scanStatus) {
	primaryKey := timeframeEnumToKey(timeframe)
	ohlcv := s.loadRatioOHLCVForKey(ctx, q, t1, t2, primaryKey)
	st := seriesStatus(ohlcv)
	if st.problem != "" {
		return nil, st
	}

	totalBars := ohlcv.Len()
	startBar := totalBars - 1
	if lookbackDays > 0 {
		startBar = totalBars - lookbackDays
		if startBar < scanMinBars {
			startBar = scanMinBars
		}
	}

	var matches []*pricev1.ScanMatch
	ctxMap := map[string]interface{}{"ticker": t1}
	operands, _ := expr.ExtractIndicatorOperands(conditions)

	if refTFs := alertpkg.ReferencedTimeframesFromStrings(conditions, primaryKey); len(refTFs) > 0 {
		tfData := map[string]*indicator.OHLCV{primaryKey: ohlcv}
		for _, tf := range refTFs {
			if d := s.loadRatioOHLCVForKey(ctx, q, t1, t2, tf); d != nil && d.Len() > 0 {
				tfData[tf] = d
			} else {
				st.problem = "no " + tf + " price data"
			}
		}
		ctxMap[expr.CrossTimeframeDataKey] = tfData
	}

	for barIdx := startBar; barIdx < totalBars; barIdx++ {
		evalOHLCV := ohlcv
		if barIdx != totalBars-1 {
			evalOHLCV = ohlcv.Slice(barIdx + 1)
		}

		ok, diags, err := eval.EvalConditionListDiag(evalOHLCV, conditions, combinationLogic, ctxMap)
		if barIdx == totalBars-1 && st.problem == "" {
			// What the newest bar couldn't read (a leg's valuation, a broken condition): the pair isn't answered for.
			if err != nil {
				st.problem = err.Error()
			} else if len(diags) > 0 {
				st.problem = diags[0]
			}
		}
		if err != nil || !ok {
			continue
		}

		match := buildPairScanMatch(t1, t2, meta, evalOHLCV, ohlcv.Dates, barIdx)
		match.ConditionValues = formatOperandValues(eval, evalOHLCV, operands, ctxMap)
		matches = append(matches, match)
	}

	return matches, st
}

// scanOnePairMixed evaluates mixed-timeframe groups over a pair's ratio series.
// Unlike the alert engine (which rejects mixed-timeframe ratio), the scanner
// synthesizes a ratio series per timeframe and evaluates the groups against them.
func (s *Server) scanOnePairMixed(
	ctx context.Context,
	q *db.Queries,
	eval *alertpkg.Evaluator,
	t1, t2 string,
	meta metaRow,
	anchorTimeframe pricev1.Timeframe,
	params *alertpkg.MixedTimeframeParams,
	lookbackDays int,
) ([]*pricev1.ScanMatch, scanStatus) {
	if params == nil || len(params.TimeframeGroups) == 0 {
		return nil, scanStatus{problem: "no conditions"}
	}

	anchorKey := timeframeEnumToKey(anchorTimeframe)
	anchorSeries := s.loadRatioSeriesForKey(ctx, q, t1, t2, anchorKey)
	if anchorSeries == nil || anchorSeries.data == nil {
		return nil, seriesStatus(nil)
	}
	st := seriesStatus(anchorSeries.data)
	if st.problem != "" {
		return nil, st
	}

	seriesByTF := map[string]*scanSeries{anchorKey: anchorSeries}
	for _, group := range params.TimeframeGroups {
		tfKey := alertpkg.NormalizeTimeframe(group.Timeframe)
		if _, exists := seriesByTF[tfKey]; !exists {
			series := s.loadRatioSeriesForKey(ctx, q, t1, t2, tfKey)
			if series == nil || series.data == nil || series.data.Len() == 0 {
				st.problem = "no " + tfKey + " price data"
				return nil, st
			}
			seriesByTF[tfKey] = series
		}
		// Load referenced timeframes for cross-timeframe operands inside this
		// group (synthesized as ratio series). Missing data is non-fatal.
		for _, rtf := range alertpkg.ReferencedTimeframesFromStrings(group.Conditions, tfKey) {
			if _, exists := seriesByTF[rtf]; exists {
				continue
			}
			if series := s.loadRatioSeriesForKey(ctx, q, t1, t2, rtf); series != nil && series.data != nil && series.data.Len() > 0 {
				seriesByTF[rtf] = series
			}
		}
	}

	matches, problem := scanMixedBars(eval, t1, anchorKey, anchorSeries, seriesByTF, params, lookbackDays, func(anchorSlice *indicator.OHLCV, barIdx int) *pricev1.ScanMatch {
		return buildPairScanMatch(t1, t2, meta, anchorSlice, anchorSeries.data.Dates, barIdx)
	})
	if st.problem == "" {
		st.problem = problem
	}
	return matches, st
}

// buildPairScanMatch builds a ScanMatch for a ratio result: ticker holds the
// numerator, ticker2 the denominator, price is the ratio's latest close.
func buildPairScanMatch(t1, t2 string, meta metaRow, evalOHLCV *indicator.OHLCV, dates []string, barIdx int) *pricev1.ScanMatch {
	m := buildScanMatch(t1, meta, evalOHLCV, dates, barIdx)
	m.Ticker2 = t2
	m.IsRatio = true
	m.Name = t1 + " / " + t2
	return m
}

func resolveTickersFromFilter(rows []db.ListFullStockMetadataRow, filter *pricev1.SymbolFilter) []string {
	if filter == nil {
		out := make([]string, 0, len(rows))
		for _, r := range rows {
			out = append(out, r.Symbol)
		}
		return out
	}

	assetTypes := stringSet(filter.AssetTypes)
	countries := stringSet(filter.Countries)
	exchanges := stringSet(filter.Exchanges)
	rbicsEconomy := stringSet(filter.RbicsEconomy)
	rbicsSector := stringSet(filter.RbicsSector)
	rbicsSubsector := stringSet(filter.RbicsSubsector)
	rbicsIndustryGroup := stringSet(filter.RbicsIndustryGroup)
	rbicsIndustry := stringSet(filter.RbicsIndustry)
	rbicsSubindustry := stringSet(filter.RbicsSubindustry)

	out := make([]string, 0)
	for _, r := range rows {
		if len(assetTypes) > 0 && !assetTypes[pgTextString(r.AssetType)] {
			continue
		}
		if len(countries) > 0 && !countries[pgTextString(r.Country)] {
			continue
		}
		if len(exchanges) > 0 && !exchanges[pgTextString(r.Exchange)] {
			continue
		}
		if len(rbicsEconomy) > 0 && !rbicsEconomy[pgTextString(r.RbicsEconomy)] {
			continue
		}
		if len(rbicsSector) > 0 && !rbicsSector[pgTextString(r.RbicsSector)] {
			continue
		}
		if len(rbicsSubsector) > 0 && !rbicsSubsector[pgTextString(r.RbicsSubsector)] {
			continue
		}
		if len(rbicsIndustryGroup) > 0 && !rbicsIndustryGroup[pgTextString(r.RbicsIndustryGroup)] {
			continue
		}
		if len(rbicsIndustry) > 0 && !rbicsIndustry[pgTextString(r.RbicsIndustry)] {
			continue
		}
		if len(rbicsSubindustry) > 0 && !rbicsSubindustry[pgTextString(r.RbicsSubindustry)] {
			continue
		}
		out = append(out, r.Symbol)
	}
	return out
}

func stringSet(values []string) map[string]bool {
	m := make(map[string]bool, len(values))
	for _, value := range values {
		m[value] = true
	}
	return m
}

func hasMixedTimeframeScan(req *pricev1.RunScanRequest) bool {
	params := req.GetMixedTimeframeParams()
	return params != nil && len(params.GetTimeframeGroups()) > 0
}

func scanParamsToAlertParams(params *pricev1.MixedTimeframeScanParams) *alertpkg.MixedTimeframeParams {
	if params == nil || len(params.GetTimeframeGroups()) == 0 {
		return nil
	}

	groups := make([]alertpkg.TimeframeGroup, 0, len(params.GetTimeframeGroups()))
	for _, group := range params.GetTimeframeGroups() {
		if group == nil {
			continue
		}
		groups = append(groups, alertpkg.TimeframeGroup{
			Timeframe:        group.GetTimeframe(),
			CombinationLogic: group.GetCombinationLogic(),
			Conditions:       append([]string(nil), group.GetConditions()...),
		})
	}

	if len(groups) == 0 {
		return nil
	}

	return &alertpkg.MixedTimeframeParams{
		TimeframeGroups: groups,
		InterGroupLogic: params.GetInterGroupLogic(),
	}
}

func timeframeEnumToKey(timeframe pricev1.Timeframe) string {
	switch timeframe {
	case pricev1.Timeframe_TIMEFRAME_HOURLY:
		return "hourly"
	case pricev1.Timeframe_TIMEFRAME_WEEKLY:
		return "weekly"
	case pricev1.Timeframe_TIMEFRAME_MONTHLY:
		return "monthly"
	default:
		return "daily"
	}
}

func (s *Server) scanOneTicker(
	ctx context.Context,
	q *db.Queries,
	eval *expr.Evaluator,
	ticker string,
	meta metaRow,
	timeframe pricev1.Timeframe,
	conditions []string,
	combinationLogic string,
	lookbackDays int,
) ([]*pricev1.ScanMatch, scanStatus) {
	primaryKey := timeframeEnumToKey(timeframe)
	ohlcv := s.loadOHLCVForKey(ctx, q, ticker, primaryKey)
	st := seriesStatus(ohlcv)
	if st.problem != "" {
		return nil, st
	}

	totalBars := ohlcv.Len()
	startBar := totalBars - 1
	if lookbackDays > 0 {
		startBar = totalBars - lookbackDays
		if startBar < scanMinBars {
			startBar = scanMinBars
		}
	}

	var matches []*pricev1.ScanMatch
	ctxMap := map[string]interface{}{"ticker": ticker}

	// Distinct indicator operands referenced by the conditions, computed once so
	// each match can report the values that made it fire (e.g. "rsi(14)=27.4").
	operands, _ := expr.ExtractIndicatorOperands(conditions)

	// Cross-timeframe conditions (e.g. `Close[-1] > sma(50)_weekly[-1]`): load the
	// referenced timeframes so `_<tf>` operands resolve. Per-bar slicing of the
	// primary keeps alignment as-of (a historical scan bar never sees a future
	// higher-timeframe bar), so the full referenced series can be shared.
	if refTFs := alertpkg.ReferencedTimeframesFromStrings(conditions, primaryKey); len(refTFs) > 0 {
		tfData := map[string]*indicator.OHLCV{primaryKey: ohlcv}
		for _, tf := range refTFs {
			if d := s.loadOHLCVForKey(ctx, q, ticker, tf); d != nil && d.Len() > 0 {
				tfData[tf] = d
			} else {
				st.problem = "no " + tf + " price data"
			}
		}
		ctxMap[expr.CrossTimeframeDataKey] = tfData
	}

	for barIdx := startBar; barIdx < totalBars; barIdx++ {
		evalOHLCV := ohlcv
		if barIdx != totalBars-1 {
			evalOHLCV = ohlcv.Slice(barIdx + 1)
		}

		ok, diags, err := eval.EvalConditionListDiag(evalOHLCV, conditions, combinationLogic, ctxMap)
		if barIdx == totalBars-1 && st.problem == "" {
			if err != nil {
				st.problem = err.Error()
			} else if len(diags) > 0 {
				st.problem = diags[0]
			}
		}
		if err != nil || !ok {
			continue
		}

		match := buildScanMatch(ticker, meta, evalOHLCV, ohlcv.Dates, barIdx)
		match.ConditionValues = formatOperandValues(eval, evalOHLCV, operands, ctxMap)
		matches = append(matches, match)
	}

	return matches, st
}

// formatOperandValues computes the latest value of each indicator operand the
// scan referenced and joins them into a compact display string, e.g.
// "rsi(14)=27.4, sma(50)=101.20". Operands whose series can't be computed (too
// little data, cross-timeframe references over the primary series) or resolve to
// NaN are skipped. This is display-only and never affects whether a bar matched.
func formatOperandValues(
	eval *expr.Evaluator,
	ohlcv *indicator.OHLCV,
	operands []*expr.Operand,
	ctxMap map[string]interface{},
) string {
	if len(operands) == 0 {
		return ""
	}
	parts := make([]string, 0, len(operands))
	for _, op := range operands {
		vals, err := eval.ComputeOperandSeries(ohlcv, op, ctxMap)
		if err != nil || len(vals) == 0 {
			continue
		}
		v := vals[len(vals)-1]
		if math.IsNaN(v) || math.IsInf(v, 0) {
			continue
		}
		parts = append(parts, fmt.Sprintf("%s=%s", expr.OperandLabel(op), formatScanValue(v)))
	}
	return strings.Join(parts, ", ")
}

// formatScanValue renders an indicator value compactly: two decimals for typical
// magnitudes, trailing zeros trimmed, falling back to %g for very large or very
// small values so the string stays short.
func formatScanValue(v float64) string {
	abs := math.Abs(v)
	if abs != 0 && (abs < 0.01 || abs >= 1e7) {
		return strconv.FormatFloat(v, 'g', 4, 64)
	}
	s := strconv.FormatFloat(v, 'f', 2, 64)
	// Trim trailing zeros / dot so "27.40" -> "27.4", "101.00" -> "101".
	if strings.Contains(s, ".") {
		s = strings.TrimRight(s, "0")
		s = strings.TrimRight(s, ".")
	}
	return s
}

func (s *Server) scanOneTickerMixed(
	ctx context.Context,
	q *db.Queries,
	eval *alertpkg.Evaluator,
	ticker string,
	meta metaRow,
	anchorTimeframe pricev1.Timeframe,
	params *alertpkg.MixedTimeframeParams,
	lookbackDays int,
) ([]*pricev1.ScanMatch, scanStatus) {
	if params == nil || len(params.TimeframeGroups) == 0 {
		return nil, scanStatus{problem: "no conditions"}
	}

	anchorKey := timeframeEnumToKey(anchorTimeframe)
	anchorSeries := s.loadSeriesForKey(ctx, q, ticker, anchorKey)
	if anchorSeries == nil || anchorSeries.data == nil {
		return nil, seriesStatus(nil)
	}
	st := seriesStatus(anchorSeries.data)
	if st.problem != "" {
		return nil, st
	}

	seriesByTF := map[string]*scanSeries{
		anchorKey: anchorSeries,
	}

	for _, group := range params.TimeframeGroups {
		tfKey := alertpkg.NormalizeTimeframe(group.Timeframe)
		if _, exists := seriesByTF[tfKey]; !exists {
			series := s.loadSeriesForKey(ctx, q, ticker, tfKey)
			if series == nil || series.data == nil || series.data.Len() == 0 {
				st.problem = "no " + tfKey + " price data"
				return nil, st
			}
			seriesByTF[tfKey] = series
		}
		// Also load any timeframe a cross-timeframe operand inside this group
		// references (e.g. a daily group with a `_weekly` operand). Missing
		// referenced data is non-fatal — the operand resolves to NaN.
		for _, rtf := range alertpkg.ReferencedTimeframesFromStrings(group.Conditions, tfKey) {
			if _, exists := seriesByTF[rtf]; exists {
				continue
			}
			if series := s.loadSeriesForKey(ctx, q, ticker, rtf); series != nil && series.data != nil && series.data.Len() > 0 {
				seriesByTF[rtf] = series
			}
		}
	}

	matches, problem := scanOneTickerMixedSeries(eval, ticker, meta, anchorKey, anchorSeries, seriesByTF, params, lookbackDays)
	if st.problem == "" {
		st.problem = problem
	}
	return matches, st
}

// scanOneTickerMixedSeries is a name's mixed-timeframe matches, and what its newest bar couldn't read ("" when it read
// everything).
func scanOneTickerMixedSeries(
	eval *alertpkg.Evaluator,
	ticker string,
	meta metaRow,
	anchorKey string,
	anchorSeries *scanSeries,
	seriesByTF map[string]*scanSeries,
	params *alertpkg.MixedTimeframeParams,
	lookbackDays int,
) ([]*pricev1.ScanMatch, string) {
	return scanMixedBars(eval, ticker, anchorKey, anchorSeries, seriesByTF, params, lookbackDays, func(anchorSlice *indicator.OHLCV, barIdx int) *pricev1.ScanMatch {
		return buildScanMatch(ticker, meta, anchorSlice, anchorSeries.data.Dates, barIdx)
	})
}

// scanMixedBars steps through the anchor's scanned bars, judging the groups on each (the other timeframes as of it),
// and builds a match for each bar they hold on. It also says what the newest bar couldn't read (a valuation a name or
// a leg lacks, a broken condition): the first diagnostic, "" when none.
func scanMixedBars(
	eval *alertpkg.Evaluator,
	ticker string,
	anchorKey string,
	anchorSeries *scanSeries,
	seriesByTF map[string]*scanSeries,
	params *alertpkg.MixedTimeframeParams,
	lookbackDays int,
	match func(anchorSlice *indicator.OHLCV, barIdx int) *pricev1.ScanMatch,
) ([]*pricev1.ScanMatch, string) {
	totalBars := anchorSeries.data.Len()
	startBar := totalBars - 1
	if lookbackDays > 0 {
		startBar = totalBars - lookbackDays
		if startBar < scanMinBars {
			startBar = scanMinBars
		}
	}

	visible := secondaryVisibleCounts(anchorKey, anchorSeries, seriesByTF)
	var matches []*pricev1.ScanMatch
	problem := ""
	for barIdx := startBar; barIdx < totalBars; barIdx++ {
		anchorSlice := anchorSeries.data
		if barIdx != totalBars-1 {
			anchorSlice = anchorSeries.data.Slice(barIdx + 1)
		}

		dataMap := map[string]*indicator.OHLCV{
			anchorKey: anchorSlice,
		}

		skipBar := false
		for tfKey, series := range seriesByTF {
			if tfKey == anchorKey {
				continue
			}
			secondarySlice, ok := sliceVisible(series, visible[tfKey], barIdx)
			if !ok {
				skipBar = true
				break
			}
			dataMap[tfKey] = secondarySlice
		}
		if skipBar {
			continue
		}

		ok, diags, err := eval.EvaluateAlertMixedDiag(dataMap, params, ticker)
		if barIdx == totalBars-1 {
			if err != nil {
				problem = err.Error()
			} else if len(diags) > 0 {
				problem = diags[0]
			}
		}
		if err != nil || !ok {
			continue
		}

		matches = append(matches, match(anchorSlice, barIdx))
	}

	return matches, problem
}

func buildScanMatch(
	ticker string,
	meta metaRow,
	evalOHLCV *indicator.OHLCV,
	dates []string,
	barIdx int,
) *pricev1.ScanMatch {
	// Always report the date of the bar whose close is used in the calc
	// (dates[barIdx]). With lookbackDays == 0 this is simply the latest bar,
	// so the scanner UI can show a "latest bar" date for every match.
	matchDate := ""
	if barIdx >= 0 && len(dates) > barIdx {
		matchDate = dates[barIdx]
	}

	return &pricev1.ScanMatch{
		Ticker:             ticker,
		Name:               meta.name,
		Exchange:           meta.exchange,
		Country:            meta.country,
		AssetType:          meta.assetType,
		Price:              evalOHLCV.Close[evalOHLCV.Len()-1],
		RbicsEconomy:       meta.rbicsEconomy,
		RbicsSector:        meta.rbicsSector,
		RbicsSubsector:     meta.rbicsSubsector,
		RbicsIndustryGroup: meta.rbicsIndustryGroup,
		RbicsIndustry:      meta.rbicsIndustry,
		RbicsSubindustry:   meta.rbicsSubindustry,
		MatchDate:          matchDate,
	}
}

// secondaryVisibleCounts precomputes, for each anchor bar, how many bars of
// every other loaded timeframe had completed as of it (expr.VisibleCounts, the
// rule cross-timeframe operands align by). A historical hourly anchor bar
// therefore never sees the daily bar of its own unfinished session, and a daily
// anchor bar sees that day's whole hourly session.
func secondaryVisibleCounts(anchorKey string, anchor *scanSeries, seriesByTF map[string]*scanSeries) map[string][]int {
	out := make(map[string][]int, len(seriesByTF))
	for tfKey, series := range seriesByTF {
		if tfKey == anchorKey || series == nil || series.data == nil {
			continue
		}
		out[tfKey] = expr.VisibleCounts(series.data.Dates, anchor.data.Dates)
	}
	return out
}

// sliceVisible returns the first counts[barIdx] bars of series, or false when
// none had completed yet (the bar is skipped).
func sliceVisible(series *scanSeries, counts []int, barIdx int) (*indicator.OHLCV, bool) {
	if series == nil || series.data == nil || barIdx < 0 || barIdx >= len(counts) {
		return nil, false
	}
	end := counts[barIdx]
	if end == 0 {
		return nil, false
	}
	if end > series.data.Len() {
		end = series.data.Len()
	}
	return series.data.Slice(end), true
}

func (s *Server) loadOHLCVForKey(ctx context.Context, q *db.Queries, ticker, timeframeKey string) *indicator.OHLCV {
	var data *indicator.OHLCV
	switch timeframeKey {
	case "hourly":
		data = s.loadHourlyOHLCV(ctx, q, ticker)
	case "weekly":
		data = s.loadWeeklyOHLCV(ctx, q, ticker)
	case "monthly":
		data = s.loadMonthlyOHLCV(ctx, q, ticker)
	default:
		data = s.loadDailyOHLCV(ctx, q, ticker)
	}
	// The name's valuation inputs, when the call's conditions read one (valuation_inputs.go).
	return withLoadedValuations(ctx, ticker, timeframeKey, data)
}

func (s *Server) loadSeriesForKey(ctx context.Context, q *db.Queries, ticker, timeframeKey string) *scanSeries {
	data := s.loadOHLCVForKey(ctx, q, ticker, timeframeKey)
	if data == nil || data.Len() == 0 {
		return nil
	}

	times, ok := parseSeriesTimes(data.Dates, timeframeKey)
	if !ok || len(times) != data.Len() {
		return nil
	}

	return &scanSeries{
		data:  data,
		times: times,
	}
}

func parseSeriesTimes(dates []string, timeframeKey string) ([]time.Time, bool) {
	times := make([]time.Time, 0, len(dates))
	for _, raw := range dates {
		var (
			parsed time.Time
			err    error
		)
		switch timeframeKey {
		case "hourly":
			parsed, err = time.Parse(time.RFC3339, raw)
		default:
			parsed, err = time.Parse("2006-01-02", raw)
		}
		if err != nil {
			return nil, false
		}
		times = append(times, parsed.UTC())
	}
	return times, true
}

// scanNeedKey carries, per timeframe, how many bars before the last the
// request's conditions need (alertpkg.ConditionsNeed), so each loader holds
// enough for their values to be the ones from the first stored bar.
type scanNeedKey struct{}

// scanSinceKey overrides every loader's start date (GetConditionHistory reads
// whatever the database holds).
type scanSinceKey struct{}

// allHistorySince, given as scanSinceKey, reads every stored bar: before the
// database's first day (calendar.HistoryStartDay, 2003). It was 1990 until the
// database held 2021-03-01 on, which the backfill changes
// (reit-viz/docs/one-price-source-plan.md).
var allHistorySince = time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC)

// scanSince is the query start date for a timeframe: its default lookback,
// or earlier when the request's conditions need more bars (scanNeedKey).
func scanSince(ctx context.Context, tf string, defaultDays int) time.Time {
	if all, ok := ctx.Value(scanSinceKey{}).(time.Time); ok {
		return all
	}
	now := time.Now()
	since := now.AddDate(0, 0, -defaultDays)
	if need, ok := ctx.Value(scanNeedKey{}).(map[string]int); ok {
		since = alertpkg.EarliestSince(since, alertpkg.SinceForBars(now, tf, need[tf]))
	}
	return since
}

func (s *Server) loadDailyOHLCV(ctx context.Context, q *db.Queries, ticker string) *indicator.OHLCV {
	since := scanSince(ctx, "daily", scanLookbackDaysDaily)
	rows, err := q.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil || len(rows) == 0 {
		return nil
	}
	return rowsToOHLCVDaily(rows)
}

func (s *Server) loadHourlyOHLCV(ctx context.Context, q *db.Queries, ticker string) *indicator.OHLCV {
	since := scanSince(ctx, "hourly", scanLookbackDaysHourly)
	rows, err := q.GetHourlyPricesBatch(ctx, db.GetHourlyPricesBatchParams{
		Tickers: []string{ticker},
		SinceTs: pgtype.Timestamptz{Time: since, Valid: true},
	})
	if err != nil || len(rows) == 0 {
		return nil
	}
	return rowsToOHLCVHourly(rows)
}

func (s *Server) loadWeeklyOHLCV(ctx context.Context, q *db.Queries, ticker string) *indicator.OHLCV {
	since := scanSince(ctx, "weekly", scanLookbackDaysWeekly)
	rows, err := q.GetWeeklyPricesBatch(ctx, db.GetWeeklyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil || len(rows) == 0 {
		return nil
	}

	today := time.Now().UTC().Truncate(24 * time.Hour)
	filtered := rows[:0]
	for _, row := range rows {
		if row.WeekEnding.Valid && row.WeekEnding.Time.After(today) {
			continue
		}
		filtered = append(filtered, row)
	}
	if len(filtered) == 0 {
		return nil
	}
	return rowsToOHLCVWeekly(filtered)
}

func (s *Server) loadMonthlyOHLCV(ctx context.Context, q *db.Queries, ticker string) *indicator.OHLCV {
	since := scanSince(ctx, "monthly", scanLookbackDaysMonthly)
	rows, err := q.GetMonthlyPricesBatch(ctx, db.GetMonthlyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgtype.Date{Time: since, Valid: true},
	})
	if err != nil || len(rows) == 0 {
		return nil
	}

	today := time.Now().UTC().Truncate(24 * time.Hour)
	filtered := rows[:0]
	for _, row := range rows {
		if row.MonthEnding.Valid && row.MonthEnding.Time.After(today) {
			continue
		}
		filtered = append(filtered, row)
	}
	if len(filtered) == 0 {
		return nil
	}
	return rowsToOHLCVMonthly(filtered)
}

func rowsToOHLCVDaily(rows []db.GetDailyPricesBatchRow) *indicator.OHLCV {
	n := len(rows)
	ohlcv := &indicator.OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
		Dates:  make([]string, n),
	}
	for i, row := range rows {
		ohlcv.Open[i] = row.Open.Float64
		ohlcv.High[i] = row.High.Float64
		ohlcv.Low[i] = row.Low.Float64
		ohlcv.Close[i] = row.Close
		ohlcv.Volume[i] = float64(row.Volume.Int64)
		if row.Date.Valid {
			ohlcv.Dates[i] = row.Date.Time.Format("2006-01-02")
		}
	}
	return ohlcv
}

func rowsToOHLCVHourly(rows []db.GetHourlyPricesBatchRow) *indicator.OHLCV {
	n := len(rows)
	ohlcv := &indicator.OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
		Dates:  make([]string, n),
	}
	for i, row := range rows {
		ohlcv.Open[i] = row.Open.Float64
		ohlcv.High[i] = row.High.Float64
		ohlcv.Low[i] = row.Low.Float64
		ohlcv.Close[i] = row.Close
		ohlcv.Volume[i] = float64(row.Volume.Int64)
		if row.Datetime.Valid {
			// UTC so cross-timeframe alignment compares like with like
			// (pgx returns timestamptz in the process's local zone).
			ohlcv.Dates[i] = row.Datetime.Time.UTC().Format(time.RFC3339)
		}
	}
	return ohlcv
}

func rowsToOHLCVWeekly(rows []db.GetWeeklyPricesBatchRow) *indicator.OHLCV {
	n := len(rows)
	ohlcv := &indicator.OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
		Dates:  make([]string, n),
	}
	for i, row := range rows {
		ohlcv.Open[i] = row.Open.Float64
		ohlcv.High[i] = row.High.Float64
		ohlcv.Low[i] = row.Low.Float64
		ohlcv.Close[i] = row.Close
		ohlcv.Volume[i] = float64(row.Volume.Int64)
		if row.WeekEnding.Valid {
			ohlcv.Dates[i] = row.WeekEnding.Time.Format("2006-01-02")
		}
	}
	return ohlcv
}

func rowsToOHLCVMonthly(rows []db.GetMonthlyPricesBatchRow) *indicator.OHLCV {
	n := len(rows)
	ohlcv := &indicator.OHLCV{
		Open:   make([]float64, n),
		High:   make([]float64, n),
		Low:    make([]float64, n),
		Close:  make([]float64, n),
		Volume: make([]float64, n),
		Dates:  make([]string, n),
	}
	for i, row := range rows {
		ohlcv.Open[i] = row.Open.Float64
		ohlcv.High[i] = row.High.Float64
		ohlcv.Low[i] = row.Low.Float64
		ohlcv.Close[i] = row.Close
		ohlcv.Volume[i] = float64(row.Volume.Int64)
		if row.MonthEnding.Valid {
			ohlcv.Dates[i] = row.MonthEnding.Time.Format("2006-01-02")
		}
	}
	return ohlcv
}

// GetIndicatorSeries returns a single ticker's OHLCV bars plus the bar-aligned
// time series of every indicator referenced by the given scan conditions, so a
// scan result can be charted. It reuses the same OHLCV loader and evaluator the
// scanner runs, guaranteeing the plotted series match what the scan evaluated.
func (s *Server) GetIndicatorSeries(ctx context.Context, req *pricev1.GetIndicatorSeriesRequest) (resp *pricev1.GetIndicatorSeriesResponse, err error) {
	defer func() {
		if r := recover(); r != nil {
			resp = &pricev1.GetIndicatorSeriesResponse{ErrorMessage: "internal error computing indicator series"}
			err = nil
		}
	}()

	ticker := strings.TrimSpace(req.GetTicker())
	if ticker == "" {
		return &pricev1.GetIndicatorSeriesResponse{ErrorMessage: "ticker is required"}, nil
	}
	ticker2 := strings.TrimSpace(req.GetTicker2())
	name := ticker
	if ticker2 != "" {
		name = ticker + "/" + ticker2
	}
	key := timeframeEnumToKey(req.GetTimeframe())

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	q := db.New(conn)

	// Trailing window shared by bars, every series and every condition's answers.
	maxBars := int(req.GetMaxBars())
	if maxBars <= 0 {
		maxBars = defaultIndicatorBars
	}
	if maxBars > maxIndicatorBars {
		maxBars = maxIndicatorBars
	}

	// The same start: every bar is judged, and read, on its value from the
	// name's first stored bar, which is what the scan reads on its bars. Each bar
	// is judged on the bars before it its conditions need for that (needStarts),
	// and the load holds them for every bar shown: the last maxBars, or with
	// full_history every bar the database holds. The scan's own load starts at
	// scanFrom (shown as ScanStart).
	need := alertpkg.ConditionsNeed(req.GetConditions(), nil, key, 0)
	scanFrom := scanSince(context.WithValue(ctx, scanNeedKey{}, need), key, scanDefaultDays(key))
	loadCtx := context.WithValue(ctx, scanNeedKey{}, alertpkg.ConditionsNeed(req.GetConditions(), nil, key, maxBars))
	if req.GetFullHistory() {
		loadCtx = context.WithValue(ctx, scanSinceKey{}, allHistorySince)
	}
	// A valuation the conditions read: the name's inputs, or both legs' for a ratio (plan step V4).
	loadCtx = withScanValuations(loadCtx, q, readTickers(ticker, ticker2), alertpkg.ConditionsValuationKeys(req.GetConditions(), nil))
	var data *indicator.OHLCV
	if ticker2 != "" {
		data = s.loadRatioOHLCVForKey(loadCtx, q, ticker, ticker2, key)
	} else {
		data = s.loadOHLCVForKey(loadCtx, q, ticker, key)
	}
	if data == nil || data.Len() == 0 {
		return &pricev1.GetIndicatorSeriesResponse{ErrorMessage: "no price data for " + name}, nil
	}
	times, ok := parseSeriesTimes(data.Dates, key)
	if !ok || len(times) != data.Len() {
		return &pricev1.GetIndicatorSeriesResponse{ErrorMessage: "could not parse bar times for " + name}, nil
	}

	start := 0
	if n := data.Len(); n > maxBars {
		start = n - maxBars
	}

	scanStart := firstBarFrom(data.Dates, scanFrom, key)
	windows := needStarts(data.Len(), need[key])

	ctxMap := map[string]interface{}{"ticker": ticker}
	// An operand of another timeframe (rsi(14)_weekly[-1]) reads that timeframe's
	// bars, loaded to hold what every bar shown needs (with full_history, all).
	if refTFs := alertpkg.ReferencedTimeframesFromStrings(req.GetConditions(), key); len(refTFs) > 0 {
		tfData := map[string]*indicator.OHLCV{key: data}
		for _, tf := range refTFs {
			var d *indicator.OHLCV
			if ticker2 != "" {
				d = s.loadRatioOHLCVForKey(loadCtx, q, ticker, ticker2, tf)
			} else {
				d = s.loadOHLCVForKey(loadCtx, q, ticker, tf)
			}
			if d != nil && d.Len() > 0 {
				tfData[tf] = d
			}
		}
		ctxMap[expr.CrossTimeframeDataKey] = tfData
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	series, traces := indicatorChart(eval, data, req.GetConditions(), ctxMap, start, windows)

	bars := make([]*pricev1.PriceRow, 0, data.Len()-start)
	for i := start; i < data.Len(); i++ {
		bars = append(bars, &pricev1.PriceRow{
			Ticker: name,
			Time:   timestamppb.New(times[i]),
			Open:   data.Open[i],
			High:   data.High[i],
			Low:    data.Low[i],
			Close:  data.Close[i],
			Volume: int64(data.Volume[i]),
		})
	}
	return &pricev1.GetIndicatorSeriesResponse{Bars: bars, Series: series, Conditions: traces, ScanStart: int32(max(scanStart-start, 0))}, nil
}

// scanDefaultDays is how far back RunScan loads a timeframe.
func scanDefaultDays(key string) int {
	switch key {
	case "hourly":
		return scanLookbackDaysHourly
	case "weekly":
		return scanLookbackDaysWeekly
	case "monthly":
		return scanLookbackDaysMonthly
	default:
		return scanLookbackDaysDaily
	}
}

// firstBarFrom is the first bar the scan's loader would return for a start of
// since: dated on or after since's day (its date query), or for hourly at or
// after since. len(dates) when none is.
func firstBarFrom(dates []string, since time.Time, key string) int {
	day := since.Format("2006-01-02")
	for i, d := range dates {
		if key == "hourly" {
			if at, err := barTime(d); err == nil && !at.Before(since) {
				return i
			}
			continue
		}
		if len(d) >= 10 && d[:10] >= day {
			return i
		}
	}
	return len(dates)
}

// indicatorChart computes the line of every indicator the conditions use over
// all the bars, and each condition's answer and operand readings on every bar
// from `start` on. A bar is judged the way scanOneTicker and scanOnePair judge
// it: on the bars up to and including it, from windows[i] (nil: from the first
// bar). Series and answers come back trimmed to the bars from `start`.
func indicatorChart(eval *expr.Evaluator, data *indicator.OHLCV, conditions []string, ctxMap map[string]interface{}, start int, windows []int) ([]*pricev1.IndicatorSeries, []*pricev1.ConditionTrace) {
	n := data.Len()
	if start < 0 || start > n {
		start = 0
	}
	ops, _ := expr.ExtractIndicatorOperands(conditions)
	series := make([]*pricev1.IndicatorSeries, 0, len(ops))
	for _, op := range ops {
		vals, cerr := eval.ComputeOperandSeries(data, op, ctxMap)
		if cerr != nil || len(vals) != n {
			continue // skip an indicator that fails rather than failing the whole chart
		}
		// go-talib fills the warm-up period with zeros; NaN them so a chart
		// starts the line at the first real value instead of a flat line at 0.
		for i := 0; i < len(vals) && vals[i] == 0; i++ {
			vals[i] = math.NaN()
		}
		pane, _ := expr.PaneFor(op.Indicator)
		series = append(series, &pricev1.IndicatorSeries{
			Label:  expr.OperandLabel(op),
			Values: vals[start:],
			Pane:   pane,
		})
	}

	traces := make([]*pricev1.ConditionTrace, 0, len(conditions))
	for _, c := range conditions {
		if strings.TrimSpace(c) == "" {
			continue
		}
		tr := &pricev1.ConditionTrace{Condition: c, Passes: make([]bool, n-start)}
		cops, _ := expr.ExtractIndicatorOperands([]string{c})
		for _, op := range cops {
			tr.Operands = append(tr.Operands, expr.OperandLabel(op))
			tr.Readings = append(tr.Readings, &pricev1.OperandReading{Operand: expr.OperandLabel(op), Values: make([]float64, n-start)})
		}
		for i := start; i < n; i++ {
			from := 0
			if windows != nil {
				from = windows[i]
			}
			view := data
			if from != 0 || i != n-1 {
				view = barsBetween(data, from, i+1)
			}
			ok, err := eval.EvalConditionList(view, []string{c}, "AND", ctxMap)
			tr.Passes[i-start] = err == nil && ok
			for k, op := range cops {
				tr.Readings[k].Values[i-start] = lastReading(eval, view, op, ctxMap)
			}
		}
		traces = append(traces, tr)
	}
	return series, traces
}

// lastReading is an operand's value on the last bar of view, NaN when it has
// none (go-talib's warm-up zeros, as the lines above treat them).
func lastReading(eval *expr.Evaluator, view *indicator.OHLCV, op *expr.Operand, ctxMap map[string]interface{}) float64 {
	vals, err := eval.ComputeOperandSeries(view, op, ctxMap)
	if err != nil || len(vals) == 0 || len(vals) != view.Len() {
		return math.NaN()
	}
	for _, v := range vals {
		if v != 0 {
			return vals[len(vals)-1]
		}
	}
	return math.NaN()
}
