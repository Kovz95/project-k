// The alert engine built for viz (reit-viz/docs/one-indicator-library-plan.md): the indicator and condition code
// the alert services run (stockalert/indicator, stockalert/expr), compiled to WebAssembly so Charts, viz's research
// pages and its server jobs compute every indicator with it. This file is the part that doesn't depend on the
// platform, so the Go gate tests it natively; engine_js.go is the browser's door.
package main

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"slices"

	"stockalert/expr"
	"stockalert/indicator"
)

// Columns is how bars cross into the engine: five float64 columns of n values each (open, high, low, close,
// volume), one after the other, little-endian. A caller holding closes only sends that one column (cols 1): open,
// high and low are then the close and volume is 0, as on Charts' lines drawn from closes.
const Columns = 5

// DatedColumns is Columns and a sixth: each bar's day as days since 1970-01-01 (indicator.OHLCV.Days), for the
// functions that read the bars' dates (harsi_week_decile's weeks). Only the series doors take it (vizSeriesIO,
// vizEngineSeries); every other function leaves it unread.
const DatedColumns = 6

// MemoryLimit is the heap the engine keeps itself under in a browser thread (debug.SetMemoryLimit).
const MemoryLimit = 40 << 20

// Engine computes expressions on bars, keeping each expression's parse.
type Engine struct {
	eval *expr.Evaluator
	ops  map[string]*expr.Operand
	recs map[string]*expr.Operand // Records' parses, as ops holds Series'
}

func NewEngine() *Engine {
	return &Engine{eval: expr.NewEvaluator(indicator.NewDefaultRegistry()), ops: map[string]*expr.Operand{}, recs: map[string]*expr.Operand{}}
}

// Series is one expression's line on the bars, every bar's reading (NaN where there is none): what
// PriceService.ComputeSeries computes for Charts' Alert indicator.
func (e *Engine) Series(text string, data *indicator.OHLCV) ([]float64, error) {
	op, ok := e.ops[text]
	if !ok {
		parsed, err := expr.ParseWholeOperand(text)
		if err != nil {
			return nil, fmt.Errorf("the engine can't read it: %w", err)
		}
		switch {
		case parsed.ArithOp != "":
			return nil, errors.New("arithmetic has no line: compute each side on its own")
		case parsed.IsNum:
			return nil, errors.New("a number, not a series")
		case parsed.Specifier != -1:
			return nil, errors.New("an index picks one bar: leave it out for the line")
		}
		e.ops[text], op = parsed, parsed
	}
	vals, err := e.eval.ComputeOperandSeries(data, op, nil)
	if err != nil {
		return nil, err
	}
	if len(vals) != len(data.Close) {
		return nil, fmt.Errorf("%d values for %d bars", len(vals), len(data.Close))
	}
	return vals, nil
}

// Line is Charts' Alert indicator in the browser: expr.ComputeLine, the code PriceService.ComputeSeries serves, on the
// bars a pane holds. lack is what they don't have (closes only, or no volume): an expression that reads it is refused.
func (e *Engine) Line(text string, data *indicator.OHLCV, lack expr.BarsLack) expr.Line {
	for i := range data.Close {
		for _, v := range []float64{data.Open[i], data.High[i], data.Low[i], data.Close[i]} {
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return expr.Line{Error: fmt.Sprintf("bar %d has no price", i)}
			}
		}
	}
	return expr.ComputeLine(e.eval, data, text, lack)
}

// Records is a drawing's rows (indicator.Records): the call in the engine's words, "macd_sr_levels(12, 26, 9, 6,
// break_rule='close')", and extra, the function's own column when it takes one. Rows of width numbers each. A nested
// indicator ("ind_response_legs(harsi_rsi(14), 500)") is computed as the evaluator computes it for a series, and
// passed as params["_computed_<key>"].
func (e *Engine) Records(text string, data *indicator.OHLCV, extra []float64) ([]float64, int, error) {
	parsed, ok := e.recs[text]
	if !ok {
		var err error
		if parsed, err = expr.ParseWholeOperand(text); err != nil {
			return nil, 0, fmt.Errorf("the engine can't read it: %w", err)
		}
		if parsed.IsNum || parsed.ArithOp != "" || parsed.Specifier != -1 || parsed.Timeframe != "" {
			return nil, 0, errors.New("records are one call, as written: no arithmetic, index or timeframe")
		}
		if e.recs == nil || len(e.recs) >= 4096 { // a sweep's settings, many times over; never without end
			e.recs = map[string]*expr.Operand{}
		}
		e.recs[text] = parsed
	}
	params := make(map[string]interface{}, len(parsed.Params))
	for k, v := range parsed.Params {
		nested, ok := v.(*expr.Operand)
		if !ok {
			params[k] = v
			continue
		}
		series, err := e.eval.ComputeOperandSeries(data, nested, nil)
		if err != nil {
			return nil, 0, fmt.Errorf("%s: %w", expr.OperandLabel(nested), err)
		}
		if nested.Specifier < -1 {
			series = indicator.Shift(series, -nested.Specifier-1)
		}
		params["_computed_"+k] = series
	}
	return indicator.Records(parsed.Indicator, data, params, extra)
}

// DecodeBars reads n bars of cols columns (Columns, DatedColumns, or 1 for closes only) from raw.
func DecodeBars(raw []byte, n, cols int) (*indicator.OHLCV, error) {
	if cols != 1 && cols != Columns && cols != DatedColumns {
		return nil, fmt.Errorf("%d columns: send %d (%d with the days), or the closes alone", cols, Columns, DatedColumns)
	}
	if len(raw) < cols*n*8 {
		return nil, fmt.Errorf("%d bytes for %d bars", len(raw), n)
	}
	return BarsOf(DecodeValues(raw, cols*n), n, cols)
}

// BarsOf lays n bars of cols columns (Columns, DatedColumns, or 1 for closes only) out of vals, the columns one after
// the other, without copying them. Closes alone give open, high and low as copies of the close, and volume 0.
func BarsOf(vals []float64, n, cols int) (*indicator.OHLCV, error) {
	if cols != 1 && cols != Columns && cols != DatedColumns {
		return nil, fmt.Errorf("%d columns: send %d (%d with the days), or the closes alone", cols, Columns, DatedColumns)
	}
	if len(vals) < cols*n {
		return nil, fmt.Errorf("%d values for %d bars", len(vals), n)
	}
	col := func(k int) []float64 { return vals[k*n : (k+1)*n : (k+1)*n] }
	if cols == 1 {
		c := col(0)
		return &indicator.OHLCV{Open: slices.Clone(c), High: slices.Clone(c), Low: slices.Clone(c), Close: c, Volume: make([]float64, n)}, nil
	}
	bars := &indicator.OHLCV{Open: col(0), High: col(1), Low: col(2), Close: col(3), Volume: col(4)}
	if cols == DatedColumns {
		bars.Days = col(5)
	}
	return bars, nil
}

// DecodeValues reads n float64s from raw.
func DecodeValues(raw []byte, n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.Float64frombits(binary.LittleEndian.Uint64(raw[i*8:]))
	}
	return out
}

// EncodeValues writes vals into raw as float64s.
func EncodeValues(vals []float64, raw []byte) {
	for i, v := range vals {
		binary.LittleEndian.PutUint64(raw[i*8:], math.Float64bits(v))
	}
}

// Batch computes one expression on many series laid end to end (each cols × its length), writing the lines end
// to end into out. A series the engine can't compute is NaN, with its error in errs.
func (e *Engine) Batch(text string, raw []byte, lens []int, cols int, out []byte) (errs map[int]string) {
	total := 0
	for _, n := range lens {
		total += n
	}
	vals := make([]float64, total)
	errs = e.BatchValues(text, DecodeValues(raw, min(len(raw)/8, cols*total)), lens, cols, vals)
	EncodeValues(vals, out)
	return errs
}

// BatchValues is Batch on float64s.
func (e *Engine) BatchValues(text string, raw []float64, lens []int, cols int, out []float64) (errs map[int]string) {
	in, at := 0, 0
	for k, n := range lens {
		data, err := BarsOf(raw[in:], n, cols)
		var vals []float64
		if err == nil {
			vals, err = e.Series(text, data)
		}
		if err != nil {
			if errs == nil {
				errs = map[int]string{}
			}
			errs[k] = err.Error()
			vals = make([]float64, n)
			for i := range vals {
				vals[i] = math.NaN()
			}
		}
		copy(out[at:at+n], vals)
		in += cols * n
		at += n
	}
	return errs
}
