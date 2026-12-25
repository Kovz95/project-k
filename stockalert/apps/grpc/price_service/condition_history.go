package main

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/expr"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// conditionHorizons are the trading days after a signal its record is read at.
var conditionHorizons = []int{5, 10, 20, 60}

const conditionHistoryWorkers = 8

// GetConditionHistory steps one name or ratio back through every bar the
// database holds, finds the bars its conditions turned true on, and returns
// what the price did over the following days beside what it did from any day.
//
// Each bar is judged on its values from the name's first stored bar, as a live
// alert reads them (the same start, reit-viz/docs/one-price-source-plan.md
// §3.3): on the bars before it its conditions need for that (needStarts).
func (s *Server) GetConditionHistory(ctx context.Context, req *pricev1.GetConditionHistoryRequest) (*pricev1.GetConditionHistoryResponse, error) {
	fail := func(format string, a ...any) (*pricev1.GetConditionHistoryResponse, error) {
		return &pricev1.GetConditionHistoryResponse{ErrorMessage: fmt.Sprintf(format, a...)}, nil
	}
	t1, t2 := strings.TrimSpace(req.GetTicker()), strings.TrimSpace(req.GetTicker2())
	if t1 == "" {
		return fail("pick a ticker first")
	}
	name := t1
	if t2 != "" {
		name = t1 + "/" + t2
	}

	test := conditionTest{ticker: t1, anchor: timeframeEnumToKey(req.GetTimeframe()), logic: req.GetCombinationLogic()}
	for _, c := range req.GetConditions() {
		if strings.TrimSpace(c) != "" {
			test.conditions = append(test.conditions, c)
		}
	}
	test.mixed = scanParamsToAlertParams(req.GetMixedTimeframeParams())
	if test.mixed == nil && len(test.conditions) == 0 {
		return fail("add a condition first")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	q := db.New(conn)

	all := historyContext(ctx, q, t1, t2, test.conditions, test.mixed)
	load := func(tf string) *indicator.OHLCV {
		if t2 != "" {
			return s.loadRatioOHLCVForKey(all, q, t1, t2, tf)
		}
		return s.loadOHLCVForKey(all, q, t1, tf)
	}
	test.series = map[string]*indicator.OHLCV{}
	for _, tf := range append(test.timeframes(), "daily") {
		if test.series[tf] != nil {
			continue
		}
		d := load(tf)
		if ctx.Err() != nil {
			return nil, status.FromContextError(ctx.Err()).Err()
		}
		if d == nil || d.Len() == 0 {
			return fail("no %s prices for %s in the alert price database", tf, name)
		}
		test.series[tf] = d
	}

	h, problem := test.run(ctx)
	if ctx.Err() != nil {
		return nil, status.FromContextError(ctx.Err()).Err()
	}
	if problem != "" {
		return fail("%s", problem)
	}
	return h, nil
}

// historyContext is what a test of conditions over one name's or ratio's whole history loads its bars with: every
// stored bar, and the valuations the conditions read (the name's, or both legs' for a ratio: plan step V4). Condition
// history and Signal Performance's replay both load through it, so a signal is replayed as "How did this do before?"
// reads it.
func historyContext(ctx context.Context, q *db.Queries, t1, t2 string, conditions []string, mixed *alertpkg.MixedTimeframeParams) context.Context {
	all := context.WithValue(ctx, scanSinceKey{}, allHistorySince)
	return withScanValuations(all, q, readTickers(t1, t2), alertpkg.ConditionsValuationKeys(conditions, mixed))
}

// conditionTest is one alert's conditions over one name's whole price history.
type conditionTest struct {
	ticker     string
	anchor     string // the timeframe whose bars are stepped through
	conditions []string
	logic      string
	mixed      *alertpkg.MixedTimeframeParams // set: the groups replace conditions
	series     map[string]*indicator.OHLCV    // every timeframe read, and "daily" for the returns
}

// allConditions is every condition, whichever group it is in.
func (t *conditionTest) allConditions() []string {
	if t.mixed == nil {
		return t.conditions
	}
	var out []string
	for _, g := range t.mixed.TimeframeGroups {
		out = append(out, g.Conditions...)
	}
	return out
}

// timeframes lists the anchor and every other timeframe the conditions read.
func (t *conditionTest) timeframes() []string {
	out := []string{t.anchor}
	if t.mixed == nil {
		return append(out, alertpkg.ReferencedTimeframesFromStrings(t.conditions, t.anchor)...)
	}
	for _, g := range t.mixed.TimeframeGroups {
		tf := alertpkg.NormalizeTimeframe(g.Timeframe)
		out = append(append(out, tf), alertpkg.ReferencedTimeframesFromStrings(g.Conditions, tf)...)
	}
	return out
}

// need is how many bars before each bar every timeframe must hold for the
// conditions' values on it to be the ones from the first stored bar.
func (t *conditionTest) need() map[string]int {
	plain := t.conditions
	if t.mixed != nil {
		plain = nil
	}
	return alertpkg.ConditionsNeed(plain, t.mixed, t.anchor, 0)
}

// needStarts gives, for each of n bars, the first bar of the window it is
// judged on: the `need` bars before it, never fewer than scanMinBars (so a bar
// is tested where a scan would test it), and every bar from the first when
// need is expr.AllBars.
func needStarts(n, need int) []int {
	out := make([]int, n)
	if need >= expr.AllBars {
		return out
	}
	w := max(need, scanMinBars)
	for i := range out {
		out[i] = max(0, i-w)
	}
	return out
}

func barTime(s string) (time.Time, error) {
	if len(s) > 10 {
		return time.Parse(time.RFC3339, s)
	}
	return time.Parse("2006-01-02", s)
}

// barsBetween is the series' bars [from, to), sharing its arrays.
func barsBetween(o *indicator.OHLCV, from, to int) *indicator.OHLCV {
	w := &indicator.OHLCV{Open: o.Open[from:to], High: o.High[from:to], Low: o.Low[from:to], Close: o.Close[from:to]}
	if len(o.Volume) >= to {
		w.Volume = o.Volume[from:to]
	}
	if len(o.Dates) >= to {
		w.Dates = o.Dates[from:to]
	}
	w.Valuations = o.Valuations.Between(from, to)
	return w
}

// A bar's answer: untested (too few bars before it), false or true.
const (
	barUntested int8 = iota
	barFalse
	barTrue
)

// view is the series as they stood on anchor bar i, or nil when one of them has
// no finished bar yet.
type conditionView struct {
	starts, counts map[string][]int
}

func (t *conditionTest) newView() conditionView {
	v := conditionView{starts: map[string][]int{}, counts: map[string][]int{}}
	anchor := t.series[t.anchor]
	need := t.need()
	for _, tf := range t.timeframes() {
		if _, ok := v.starts[tf]; ok {
			continue
		}
		v.starts[tf] = needStarts(t.series[tf].Len(), need[tf])
		if tf != t.anchor {
			v.counts[tf] = expr.VisibleCounts(t.series[tf].Dates, anchor.Dates)
		}
	}
	return v
}

func (t *conditionTest) at(v conditionView, i int) map[string]*indicator.OHLCV {
	out := make(map[string]*indicator.OHLCV, len(v.starts))
	for tf, starts := range v.starts {
		end := i + 1
		if tf != t.anchor {
			end = v.counts[tf][i]
		}
		if end == 0 {
			return nil
		}
		out[tf] = barsBetween(t.series[tf], starts[end-1], end)
	}
	return out
}

// conditionTurns is every anchor bar the conditions turned true on.
type conditionTurns struct {
	bars     []int // oldest first
	first    int   // the first bar tested
	barsTrue int
	trueNow  bool
}

// run steps through the anchor's bars and sums the record up. problem is set,
// in words for the page, when there is nothing to show.
func (t *conditionTest) run(ctx context.Context) (h *pricev1.GetConditionHistoryResponse, problem string) {
	turned, problem := t.turns(ctx)
	if turned == nil {
		return nil, problem
	}
	dates := t.series[t.anchor].Dates
	h = summarizeFires(t.anchor, dates, t.series["daily"], turned.bars, turned.first)
	h.BarsTested = int32(len(dates) - turned.first)
	h.BarsTrue = int32(turned.barsTrue)
	h.TrueNow = turned.trueNow
	h.From, h.To = dates[turned.first], dates[len(dates)-1]
	return h, ""
}

// turns judges every anchor bar. nil, with the reason in problem, when nothing
// can be tested.
func (t *conditionTest) turns(ctx context.Context) (out *conditionTurns, problem string) {
	registry := indicator.NewDefaultRegistry()
	plain, mixed := expr.NewEvaluator(registry), alertpkg.NewEvaluator(registry)
	anchor, view := t.series[t.anchor], t.newView()
	n := anchor.Len()

	evaluate := func(i int) (int8, string) {
		data := t.at(view, i)
		if data == nil || data[t.anchor].Len() < scanMinBars {
			return barUntested, ""
		}
		var ok bool
		var diags []string
		var err error
		if t.mixed != nil {
			ok, diags, err = mixed.EvaluateAlertMixedDiag(data, t.mixed, t.ticker)
		} else {
			cm := map[string]interface{}{"ticker": t.ticker, expr.CrossTimeframeDataKey: data}
			ok, diags, err = plain.EvalConditionListDiag(data[t.anchor], t.conditions, t.logic, cm)
		}
		switch {
		case err != nil:
			return barFalse, err.Error()
		case ok:
			return barTrue, ""
		case len(diags) > 0:
			return barFalse, diags[0]
		}
		return barFalse, ""
	}

	state := make([]int8, n)
	if n > 0 {
		if st, why := evaluate(n - 1); why != "" {
			return nil, "This can't be calculated: " + why
		} else if st == barUntested {
			return nil, fmt.Sprintf("Not enough price history: %d %s bars, at least %d are needed.", n, t.anchor, scanMinBars)
		} else {
			state[n-1] = st
		}
	}
	var wg sync.WaitGroup
	for w := 0; w < conditionHistoryWorkers; w++ {
		wg.Add(1)
		go func(w int) {
			defer wg.Done()
			for i := w; i < n-1 && ctx.Err() == nil; i += conditionHistoryWorkers {
				state[i], _ = evaluate(i)
			}
		}(w)
	}
	wg.Wait()
	if ctx.Err() != nil {
		return nil, ""
	}

	first := 0
	for first < n && state[first] == barUntested {
		first++
	}
	var turned []int
	barsTrue := 0
	for i := first; i < n; i++ {
		if state[i] != barTrue {
			continue
		}
		barsTrue++
		// True on the first bar tested, or on the first bar an average could be
		// worked out, isn't a signal: nobody knows when it turned.
		if i > first && state[i-1] == barFalse && !t.becameComputable(mixed, view, i) {
			turned = append(turned, i)
		}
	}

	return &conditionTurns{bars: turned, first: first, barsTrue: barsTrue, trueNow: state[n-1] == barTrue}, ""
}

// becameComputable: some condition had no value on the bar before i and has one on i.
func (t *conditionTest) becameComputable(eval *alertpkg.Evaluator, v conditionView, i int) bool {
	before, now := t.at(v, i-1), t.at(v, i)
	blank := func(data map[string]*indicator.OHLCV, tf string, conditions []string) []bool {
		out := make([]bool, len(conditions))
		for k, r := range eval.ReadConditions(data[tf], conditions, "", t.ticker, data) {
			out[k] = len(r.Values) == 0
			for _, c := range r.Values {
				out[k] = out[k] || math.IsNaN(c.Left) || math.IsNaN(c.Right)
			}
		}
		return out
	}
	check := func(tf string, conditions []string) bool {
		was, is := blank(before, tf, conditions), blank(now, tf, conditions)
		for k := range was {
			if was[k] && !is[k] {
				return true
			}
		}
		return false
	}
	if t.mixed == nil {
		return check(t.anchor, t.conditions)
	}
	for _, g := range t.mixed.TimeframeGroups {
		if check(alertpkg.NormalizeTimeframe(g.Timeframe), g.Conditions) {
			return true
		}
	}
	return false
}

// entryCloses gives, for each anchor bar, the daily close its returns start
// from: the bar's own day, a week's or month's last session, or for an hourly
// bar the close of the session it is in. -1 when that close hasn't happened.
func entryCloses(anchorTF string, anchorDates, dailyDates []string) []int {
	out := make([]int, len(anchorDates))
	if anchorTF == "hourly" {
		for i, done := range expr.VisibleCounts(dailyDates, anchorDates) {
			out[i] = done
			if done >= len(dailyDates) {
				out[i] = -1
			}
		}
		return out
	}
	j := 0
	for i, d := range anchorDates {
		for j < len(dailyDates) && dailyDates[j] <= d {
			j++
		}
		out[i] = j - 1
	}
	return out
}

// summarizeFires reads the daily closes after each fire, and after every day
// since the first bar tested. Two hourly fires in one session are one entry.
func summarizeFires(anchorTF string, anchorDates []string, daily *indicator.OHLCV, turned []int, first int) *pricev1.GetConditionHistoryResponse {
	out := &pricev1.GetConditionHistoryResponse{}
	entries := entryCloses(anchorTF, anchorDates, daily.Dates)
	after := func(e, days int) float64 {
		if e < 0 || e+days >= daily.Len() || daily.Close[e] <= 0 || daily.Close[e+days] <= 0 {
			return math.NaN()
		}
		return (daily.Close[e+days]/daily.Close[e] - 1) * 100
	}

	last := -1
	var used []int
	for _, i := range turned {
		e := entries[i]
		if e < 0 || e == last {
			continue
		}
		last = e
		used = append(used, e)
		f := &pricev1.ConditionFire{Bar: anchorDates[i], EntryDate: daily.Dates[e], Close: daily.Close[e]}
		for _, d := range conditionHorizons {
			f.Returns = append(f.Returns, after(e, d))
		}
		out.Fires = append(out.Fires, f)
	}

	from := daily.Len()
	if first < len(entries) && entries[first] >= 0 {
		from = entries[first]
	}
	for _, d := range conditionHorizons {
		var own, every []float64
		for _, e := range used {
			if r := after(e, d); !math.IsNaN(r) {
				own = append(own, r)
			}
		}
		for e := from; e < daily.Len(); e++ {
			if r := after(e, d); !math.IsNaN(r) {
				every = append(every, r)
			}
		}
		row := &pricev1.ConditionHorizon{Days: int32(d), N: int32(len(own)), AllN: int32(len(every))}
		row.Mean, row.Median, row.Up = returnStats(own)
		row.AllMean, row.AllMedian, row.AllUp = returnStats(every)
		out.Horizons = append(out.Horizons, row)
	}
	return out
}

// returnStats: the mean, the median and the share above zero (%); NaN without any.
func returnStats(xs []float64) (mean, median, up float64) {
	if len(xs) == 0 {
		return math.NaN(), math.NaN(), math.NaN()
	}
	sorted := append([]float64(nil), xs...)
	sort.Float64s(sorted)
	n := len(sorted)
	median = sorted[n/2]
	if n%2 == 0 {
		median = (sorted[n/2-1] + sorted[n/2]) / 2
	}
	wins := 0
	for _, x := range xs {
		mean += x
		if x > 0 {
			wins++
		}
	}
	return mean / float64(n), median, 100 * float64(wins) / float64(n)
}
