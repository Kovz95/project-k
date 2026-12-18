package main

import (
	"context"
	"fmt"
	"math"

	pricev1 "stockalert/gen/go/price/v1"

	"stockalert/expr"
	"stockalert/indicator"
)

// ComputeSeries is viz's "Alert indicator" (reit-viz/docs/indicator-set-parity-plan.md §5 step 6): the engine's
// functions on bars Charts sends, a pane's own (resampled to weekly or monthly on Charts when the indicator is set to).
// Each line is expr.ComputeLine, the evaluator's own ComputeOperandSeries (the one GetIndicatorSeries draws), so a line
// on Charts is what a scan or an alert would compute on the same bars. Charts computes the same function in the browser
// when its engine is loaded (reit-viz/docs/one-indicator-library-plan.md step 3 part 3) and asks here when it isn't.
// It reads no database.
const (
	maxComputeBars        = 50000
	maxComputeExpressions = 8
)

func (s *Server) ComputeSeries(_ context.Context, req *pricev1.ComputeSeriesRequest) (*pricev1.ComputeSeriesResponse, error) {
	data, msg := computeBars(req)
	if msg != "" {
		return &pricev1.ComputeSeriesResponse{ErrorMessage: msg}, nil
	}
	exprs := req.GetExpressions()
	if len(exprs) == 0 {
		return &pricev1.ComputeSeriesResponse{ErrorMessage: "no expression to compute"}, nil
	}
	if len(exprs) > maxComputeExpressions {
		return &pricev1.ComputeSeriesResponse{ErrorMessage: fmt.Sprintf("%d expressions: at most %d at a time", len(exprs), maxComputeExpressions)}, nil
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	// What the bars lack: ComputeLine refuses a series that reads it.
	lack := expr.LacksNothing
	switch {
	case req.GetClosesOnly():
		lack = expr.LacksCandles
	case req.GetNoVolume() || len(req.GetVolume()) == 0:
		lack = expr.LacksVolume
	}
	out := make([]*pricev1.ComputedSeries, 0, len(exprs))
	for _, e := range exprs {
		l := expr.ComputeLine(eval, data, e, lack)
		out = append(out, &pricev1.ComputedSeries{Expression: e, Label: l.Label, Pane: l.Pane, Values: l.Values, Error: l.Error})
	}
	return &pricev1.ComputeSeriesResponse{Series: out}, nil
}

// computeBars checks the request's bars and makes them the engine's.
func computeBars(req *pricev1.ComputeSeriesRequest) (*indicator.OHLCV, string) {
	n := len(req.GetTimes())
	if n == 0 {
		return nil, "no bars"
	}
	if n > maxComputeBars {
		return nil, fmt.Sprintf("%d bars: at most %d at a time", n, maxComputeBars)
	}
	if len(req.GetOpen()) != n || len(req.GetHigh()) != n || len(req.GetLow()) != n || len(req.GetClose()) != n {
		return nil, "open, high, low and close must each have one value per bar"
	}
	if v := len(req.GetVolume()); v != 0 && v != n {
		return nil, "volume must have one value per bar, or none"
	}
	o := &indicator.OHLCV{
		Open:   append([]float64(nil), req.GetOpen()...),
		High:   append([]float64(nil), req.GetHigh()...),
		Low:    append([]float64(nil), req.GetLow()...),
		Close:  append([]float64(nil), req.GetClose()...),
		Volume: make([]float64, n),
		Dates:  make([]string, n),
	}
	copy(o.Volume, req.GetVolume())
	var prev string
	for i, raw := range req.GetTimes() {
		t, err := barTime(raw)
		if err != nil {
			return nil, fmt.Sprintf("bar %d: %q is neither YYYY-MM-DD nor an RFC3339 time", i, raw)
		}
		d := raw
		if len(raw) > 10 {
			d = t.UTC().Format("2006-01-02T15:04:05Z")
		}
		if i > 0 && !(barAfter(d, prev)) {
			return nil, fmt.Sprintf("bar %d (%s) isn't after bar %d (%s): send the bars oldest first, once each", i, raw, i-1, prev)
		}
		prev = d
		o.Dates[i] = d
		for _, v := range []float64{o.Open[i], o.High[i], o.Low[i], o.Close[i]} {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return nil, fmt.Sprintf("bar %d (%s) has no price", i, raw)
			}
		}
		if math.IsNaN(o.Volume[i]) || math.IsInf(o.Volume[i], 0) {
			o.Volume[i] = 0
		}
	}
	return o, ""
}

// barAfter: is bar time a after b? Both are YYYY-MM-DD or the UTC form computeBars writes, and a date sorts before
// any time on that day, so plain string order is time order.
func barAfter(a, b string) bool { return a > b }
