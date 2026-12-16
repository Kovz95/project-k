package main

import (
	"context"
	"fmt"
	"math"
	"strings"

	pricev1 "stockalert/gen/go/price/v1"

	"stockalert/expr"
	"stockalert/indicator"
)

// ComputeSeries is viz's "Alert indicator" (reit-viz/docs/indicator-set-parity-plan.md §5 step 6): the engine's
// functions on bars Charts sends, a pane's own (resampled to weekly or monthly on Charts when the indicator is set to).
// Every series is the evaluator's own ComputeOperandSeries, the one GetIndicatorSeries draws, so a line on Charts is
// what a scan or an alert would compute on the same bars. It reads no database.
const (
	maxComputeBars        = 50000
	maxComputeExpressions = 8
	maxComputeExprLen     = 400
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
	// What the bars lack, and the same bars with it made up: a series that moves with it reads what isn't there.
	var lacks *lacking
	switch {
	case req.GetClosesOnly():
		lacks = &lacking{bars: withMadeUpCandles(data), says: "it reads highs, lows, opens or volume, and this line has only closes"}
	case req.GetNoVolume() || len(req.GetVolume()) == 0:
		lacks = &lacking{bars: withMadeUpVolume(data), says: "it reads volume, and these bars have none"}
	}
	out := make([]*pricev1.ComputedSeries, 0, len(exprs))
	for _, e := range exprs {
		out = append(out, computeOne(eval, data, lacks, e))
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

// lacking is what the caller's bars don't have: the same bars with it made up, and what to say when an expression
// reads it.
type lacking struct {
	bars *indicator.OHLCV
	says string
}

// computeOne is one expression's series on the bars, or why it has none.
func computeOne(eval *expr.Evaluator, data *indicator.OHLCV, lacks *lacking, raw string) (res *pricev1.ComputedSeries) {
	res = &pricev1.ComputedSeries{Expression: raw}
	defer func() {
		if r := recover(); r != nil {
			res = &pricev1.ComputedSeries{Expression: raw, Error: "the engine failed on these bars"}
		}
	}()
	e := strings.TrimSpace(raw)
	if e == "" {
		res.Error = "empty expression"
		return res
	}
	if len(e) > maxComputeExprLen {
		res.Error = fmt.Sprintf("longer than %d characters", maxComputeExprLen)
		return res
	}
	op, err := expr.ParseWholeOperand(e)
	if err != nil {
		res.Error = "the engine can't read it: " + err.Error()
		return res
	}
	if op.ArithOp != "" {
		res.Error = "arithmetic (+ - * /) combines one bar's readings in a condition and has no line: draw each side as an indicator of its own"
		return res
	}
	if op.IsNum {
		res.Error = "a number, not a series"
		return res
	}
	if op.Specifier != -1 {
		res.Error = fmt.Sprintf("[%d] picks one bar; the line is every bar's reading, so leave the index out", op.Specifier)
		return res
	}
	if tf := operandTimeframe(op); tf != "" {
		res.Error = fmt.Sprintf("_%s reads the price database's own %s bars, which a chart doesn't send: set the indicator's timeframe instead", tf, tf)
		return res
	}
	vals, err := eval.ComputeOperandSeries(data, op, nil)
	if err != nil {
		res.Error = err.Error()
		return res
	}
	if len(vals) != data.Len() {
		res.Error = "the engine returned a series of another length"
		return res
	}
	if lacks != nil {
		alt, err := eval.ComputeOperandSeries(lacks.bars, op, nil)
		if err != nil || !sameSeries(vals, alt) {
			res.Error = lacks.says
			return res
		}
	}
	res.Label = expr.OperandLabel(op)
	res.Pane, _ = expr.PaneFor(op.Indicator)
	res.Values = vals
	return res
}

// operandTimeframe is the first `_<tf>` suffix in the operand or any operand nested in it.
func operandTimeframe(op *expr.Operand) string {
	if op == nil {
		return ""
	}
	if op.Timeframe != "" {
		return op.Timeframe
	}
	for _, v := range op.Params {
		if n, ok := v.(*expr.Operand); ok {
			if tf := operandTimeframe(n); tf != "" {
				return tf
			}
		}
	}
	return ""
}

// withMadeUpCandles is the closes with candles around them that no rule built from closes alone can see: open, high,
// low and their midpoints all off the close, and a volume that changes every bar.
func withMadeUpCandles(o *indicator.OHLCV) *indicator.OHLCV {
	n := o.Len()
	p := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: o.Close, Volume: make([]float64, n), Dates: o.Dates,
	}
	for i, c := range o.Close {
		p.Open[i] = c * 1.004
		p.High[i] = c * 1.013
		p.Low[i] = c * 0.995
		p.Volume[i] = 1e6 + float64((i*7919)%10007)*100
	}
	return p
}

// withMadeUpVolume is the bars with a volume that changes every bar.
func withMadeUpVolume(o *indicator.OHLCV) *indicator.OHLCV {
	p := *o
	p.Volume = make([]float64, o.Len())
	for i := range p.Volume {
		p.Volume[i] = 1e6 + float64((i*7919)%10007)*100
	}
	return &p
}

// sameSeries: equal on every bar (NaN where the other is NaN), to the last few bits.
func sameSeries(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		x, y := a[i], b[i]
		if math.IsNaN(x) || math.IsNaN(y) {
			if math.IsNaN(x) != math.IsNaN(y) {
				return false
			}
			continue
		}
		if math.Abs(x-y) > 1e-9*math.Max(1, math.Abs(y)) {
			return false
		}
	}
	return true
}
