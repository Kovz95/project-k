package expr

import (
	"fmt"
	"math"
	"strings"

	"stockalert/indicator"
)

// ComputeLine is Charts' "Alert indicator" (reit-viz/docs/indicator-set-parity-plan.md §5 step 6): one expression's
// line on bars a chart holds, every bar's reading, or why it has none. PriceService.ComputeSeries serves it, and the
// engine viz runs in the browser (apps/engine_wasm) computes it with this same code
// (reit-viz/docs/one-indicator-library-plan.md step 3 part 3), so a line is what a scan or an alert computes on the
// same bars, whichever of the two draws it.

// BarsLack is what a caller's bars don't have: ComputeLine refuses an expression that reads it rather than computing
// on made-up values.
type BarsLack int

const (
	// LacksNothing: real candles with their volume.
	LacksNothing BarsLack = iota
	// LacksCandles: a line's closes standing in as candles (open, high and low are the close; no volume).
	LacksCandles
	// LacksVolume: real candles without volume.
	LacksVolume
)

// MaxLineExprLen is the longest expression ComputeLine reads.
const MaxLineExprLen = 400

// Line is one expression's line, or why there is none (Error set, Values nil).
type Line struct {
	// Label is the engine's name for it (OperandLabel), as the scan view labels its lines.
	Label string
	// Pane is "price" when the line is in price units (PaneFor).
	Pane   string
	Values []float64
	Error  string
}

// ComputeLine computes raw on data. A series that changes when what the bars lack is made up reads it, and is refused
// with what the bars lack.
func ComputeLine(eval *Evaluator, data *indicator.OHLCV, raw string, lack BarsLack) (res Line) {
	defer func() {
		if r := recover(); r != nil {
			res = Line{Error: "the engine failed on these bars"}
		}
	}()
	e := strings.TrimSpace(raw)
	if e == "" {
		return Line{Error: "empty expression"}
	}
	if len(e) > MaxLineExprLen {
		return Line{Error: fmt.Sprintf("longer than %d characters", MaxLineExprLen)}
	}
	op, err := ParseWholeOperand(e)
	if err != nil {
		return Line{Error: "the engine can't read it: " + err.Error()}
	}
	if op.ArithOp != "" {
		return Line{Error: "arithmetic (+ - * /) combines one bar's readings in a condition and has no line: draw each side as an indicator of its own"}
	}
	if op.IsNum {
		return Line{Error: "a number, not a series"}
	}
	if op.Specifier != -1 {
		return Line{Error: fmt.Sprintf("[%d] picks one bar; the line is every bar's reading, so leave the index out", op.Specifier)}
	}
	if operandReadsValuation(op) && data.Valuations == nil {
		// PriceService.ComputeSeries and the browser's engine get bars without a name (valuation.go).
		return Line{Error: "valuation() reads a workbook series viz sends the alert database, which these bars don't carry: Charts draws the metric itself"}
	}
	if tf := operandTimeframe(op); tf != "" {
		return Line{Error: fmt.Sprintf("_%s reads the price database's own %s bars, which a chart doesn't send: set the indicator's timeframe instead", tf, tf)}
	}
	vals, err := eval.ComputeOperandSeries(data, op, nil)
	if err != nil {
		return Line{Error: err.Error()}
	}
	if len(vals) != data.Len() {
		return Line{Error: "the engine returned a series of another length"}
	}
	if alt, says := lackingBars(data, lack); alt != nil {
		other, err := eval.ComputeOperandSeries(alt, op, nil)
		if err != nil || !sameLine(vals, other) {
			return Line{Error: says}
		}
	}
	pane, _ := PaneFor(op.Indicator)
	return Line{Label: OperandLabel(op), Pane: pane, Values: vals}
}

// operandTimeframe is the first `_<tf>` suffix in the operand or any operand nested in it.
func operandTimeframe(op *Operand) string {
	if op == nil {
		return ""
	}
	if op.Timeframe != "" {
		return op.Timeframe
	}
	for _, v := range op.Params {
		if n, ok := v.(*Operand); ok {
			if tf := operandTimeframe(n); tf != "" {
				return tf
			}
		}
	}
	return ""
}

// lackingBars is the bars with what they lack made up, and what to say when an expression reads it; nil when they
// lack nothing.
func lackingBars(o *indicator.OHLCV, lack BarsLack) (*indicator.OHLCV, string) {
	switch lack {
	case LacksCandles:
		return withMadeUpCandles(o), "it reads highs, lows, opens or volume, and this line has only closes"
	case LacksVolume:
		return withMadeUpVolume(o), "it reads volume, and these bars have none"
	}
	return nil, ""
}

// withMadeUpCandles is the closes with candles around them that no rule built from closes alone can see: open, high,
// low and their midpoints all off the close, and a volume that changes every bar.
func withMadeUpCandles(o *indicator.OHLCV) *indicator.OHLCV {
	n := o.Len()
	p := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: o.Close, Volume: make([]float64, n), Dates: o.Dates, Days: o.Days,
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

// sameLine: equal on every bar (NaN where the other is NaN), to the last few bits.
func sameLine(a, b []float64) bool {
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
