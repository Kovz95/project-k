package main

import (
	"fmt"
	"math"
	"strings"
	"testing"

	"stockalert/expr"
	"stockalert/indicator"
)

func bars(n int) *indicator.OHLCV {
	d := &indicator.OHLCV{}
	p := 100.0
	for i := 0; i < n; i++ {
		o := p
		p *= 1 + 0.02*math.Sin(float64(i)/5)
		d.Open = append(d.Open, o)
		d.Close = append(d.Close, p)
		d.High = append(d.High, math.Max(o, p)*1.01)
		d.Low = append(d.Low, math.Min(o, p)*0.99)
		d.Volume = append(d.Volume, 1000+float64(i))
	}
	return d
}

func same(a, b []float64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if math.IsNaN(a[i]) != math.IsNaN(b[i]) || (!math.IsNaN(a[i]) && a[i] != b[i]) {
			return false
		}
	}
	return true
}

// Series is the registry's function, to the bit: the engine viz runs is the alerts' own.
func TestSeriesIsTheRegistrys(t *testing.T) {
	d := bars(300)
	got, err := NewEngine().Series("rsi(14)", d)
	if err != nil {
		t.Fatal(err)
	}
	fn, _ := indicator.NewDefaultRegistry().Get("rsi")
	want, _ := fn(d, map[string]interface{}{"timeperiod": 14})
	if !same(got, want) {
		t.Fatal("rsi(14) differs from the registry's")
	}
	if _, err := NewEngine().Series("zscore(rsi(14), lookback=20)", d); err != nil {
		t.Fatalf("a nested expression: %v", err)
	}
}

func TestSeriesRefusesWhatHasNoLine(t *testing.T) {
	for _, e := range []string{"close - sma(20)", "30", "rsi(14)[-2]", "nosuch(3)"} {
		if _, err := NewEngine().Series(e, bars(50)); err == nil {
			t.Errorf("%q: expected an error", e)
		}
	}
}

// Bars cross as bytes both ways; a batch is each series computed on its own.
func TestBatchIsEachSeries(t *testing.T) {
	a, b := bars(120), bars(80)
	raw := make([]byte, Columns*(120+80)*8)
	put := func(d *indicator.OHLCV, at int) {
		n := len(d.Close)
		for k, col := range [][]float64{d.Open, d.High, d.Low, d.Close, d.Volume} {
			EncodeValues(col, raw[at+k*n*8:])
		}
	}
	put(a, 0)
	put(b, Columns*120*8)
	out := make([]byte, (120+80)*8)
	eng := NewEngine()
	if errs := eng.Batch("ema(20)", raw, []int{120, 80}, Columns, out); errs != nil {
		t.Fatal(errs)
	}
	if wa, _ := eng.Series("ema(20)", a); !same(DecodeValues(out, 120), wa) {
		t.Fatal("the first series differs")
	}
	gb := DecodeValues(out[120*8:], 80)
	wb, _ := eng.Series("ema(20)", b)
	if !same(gb, wb) {
		t.Fatal("the second series differs")
	}
}

// Closes alone are bars whose open, high and low are the close, with no volume.
func TestClosesOnly(t *testing.T) {
	d := bars(200)
	raw := make([]byte, 200*8)
	EncodeValues(d.Close, raw)
	got, err := DecodeBars(raw, 200, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !same(got.Close, d.Close) || !same(got.High, d.Close) || !same(got.Low, d.Close) || !same(got.Open, d.Close) || got.Volume[199] != 0 {
		t.Fatal("closes-only bars are wrong")
	}
	if _, err := DecodeBars(raw, 200, 3); err == nil {
		t.Fatal("3 columns: expected an error")
	}
}

// Records reads the call as the alerts' language does (positions included) and is the indicator package's rows.
func TestRecordsAreTheIndicatorsRows(t *testing.T) {
	d := bars(400)
	e := NewEngine()
	got, width, err := e.Records("macd_sr_levels(8, 21, 5, 4, max_levels=3, break_rule='close')", d, nil)
	if err != nil {
		t.Fatal(err)
	}
	want, _, err := indicator.MACDSRLevels(d, map[string]interface{}{"fast": 8.0, "slow": 21.0, "signal": 5.0, "lookback": 4.0,
		"max_levels": 3.0, "break_rule": "close"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if width != 6 || len(got) == 0 || !same(got, want) {
		t.Fatalf("%d rows of %d, want the indicator's %d", len(got)/max(width, 1), width, len(want)/6)
	}
	for _, bad := range []string{"rsi(14)", "macd_sr_levels()[-2]", "macd_sr_levels() + 1", "macd_sr_levels(break_rule='body')"} {
		if _, _, err := e.Records(bad, d, nil); err == nil {
			t.Errorf("%s gave records", bad)
		}
	}
}

// A record function's nested input is computed as the series path computes it: the past legs' percentile at a bar is
// ind_response_pctile's there, on an input with a warm-up (harsi_rsi's first 14 bars have no reading).
func TestRecordsComputeTheirNestedInput(t *testing.T) {
	d := bars(400)
	e := NewEngine()
	pctile, err := e.Series("ind_response_pctile(harsi_rsi(14), 300, tol=0.3, min_analogs=1)", d)
	if err != nil {
		t.Fatal(err)
	}
	legs := 0
	for _, at := range []int{399, 350, 250} {
		rows, width, err := e.Records(fmt.Sprintf("ind_response_legs(harsi_rsi(14), 300, tol=0.3, min_analogs=1, at=%d)", at), d, nil)
		if err != nil || width != 6 {
			t.Fatalf("at %d: width %d, %v", at, width, err)
		}
		if len(rows) == 0 {
			continue
		}
		legs++
		if int(rows[1]) != at || !same(rows[3:4], pctile[at:at+1]) {
			t.Fatalf("at %d: the leg is at bar %v with percentile %v; ind_response_pctile reads %v there", at, rows[1], rows[3], pctile[at])
		}
	}
	if legs == 0 {
		t.Fatal("no legs at all")
	}
	if _, _, err := e.Records("ind_response_legs(nosuch(14), 300)", d, nil); err == nil {
		t.Fatal("an unknown input gave records")
	}
}

// The Alert indicator in the browser is ComputeSeries' own code (expr.ComputeLine) on the bars the door lays out:
// closes alone (one column) are refused what reads highs, and a bar with no price is refused.
func TestLineIsComputeLine(t *testing.T) {
	d := bars(300)
	e := NewEngine()
	want := expr.ComputeLine(expr.NewEvaluator(indicator.NewDefaultRegistry()), d, "mfi(14)", expr.LacksNothing)
	got := e.Line("mfi(14)", d, expr.LacksNothing)
	if got.Error != "" || got.Label != want.Label || got.Pane != want.Pane || !same(got.Values, want.Values) {
		t.Fatalf("mfi(14): %q", got.Error)
	}
	closes, err := BarsOf(append([]float64(nil), d.Close...), len(d.Close), 1)
	if err != nil {
		t.Fatal(err)
	}
	if l := e.Line("rsi(14)", closes, expr.LacksCandles); l.Error != "" {
		t.Fatalf("rsi on closes: %s", l.Error)
	}
	if l := e.Line("atr(14)", closes, expr.LacksCandles); !strings.Contains(l.Error, "only closes") {
		t.Fatalf("atr on closes: %q", l.Error)
	}
	d.High[7] = math.NaN()
	if l := e.Line("rsi(14)", d, expr.LacksNothing); l.Error != "bar 7 has no price" {
		t.Fatalf("a bar with no price: %q", l.Error)
	}
}
