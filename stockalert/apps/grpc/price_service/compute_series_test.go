package main

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"strings"
	"testing"
	"time"

	pricev1 "stockalert/gen/go/price/v1"

	"stockalert/expr"
	"stockalert/indicator"
)

// computeWalk is a deterministic path with real candles and a volume that changes every bar (the volume indicators
// read it), on trading days.
func computeWalk(seed int64, n int) *indicator.OHLCV {
	o := &indicator.OHLCV{}
	p := 50.0
	x := seed
	rnd := func() float64 {
		x = (x*1103515245 + 12345) & 0x7fffffff
		return float64(x) / float64(0x7fffffff)
	}
	day := time.Date(2022, 1, 3, 0, 0, 0, 0, time.UTC)
	for len(o.Close) < n {
		if wd := day.Weekday(); wd != time.Saturday && wd != time.Sunday {
			open := p
			p *= 1 + (rnd()-0.48)*0.035
			o.Open = append(o.Open, open)
			o.High = append(o.High, math.Max(open, p)*(1+rnd()*0.012))
			o.Low = append(o.Low, math.Min(open, p)*(1-rnd()*0.012))
			o.Close = append(o.Close, p)
			o.Volume = append(o.Volume, math.Round(5e5+rnd()*1.5e6))
			o.Dates = append(o.Dates, day.Format("2006-01-02"))
		}
		day = day.AddDate(0, 0, 1)
	}
	return o
}

func computeRequest(o *indicator.OHLCV, exprs ...string) *pricev1.ComputeSeriesRequest {
	return &pricev1.ComputeSeriesRequest{
		Times: o.Dates, Open: o.Open, High: o.High, Low: o.Low, Close: o.Close, Volume: o.Volume, Expressions: exprs,
	}
}

func computeSeries(t *testing.T, req *pricev1.ComputeSeriesRequest) *pricev1.ComputeSeriesResponse {
	t.Helper()
	resp, err := (&Server{}).ComputeSeries(context.Background(), req)
	if err != nil {
		t.Fatalf("ComputeSeries: %v", err)
	}
	return resp
}

// The line Charts draws is the engine's own: what the evaluator computes for the operand, on every bar, with the
// label and pane GetIndicatorSeries gives it.
func TestComputeSeriesIsTheEnginesOwnLine(t *testing.T) {
	bars := computeWalk(7, 700)
	exprs := []string{
		"mfi(14)", "trix(15)", "zscore(rsi(14), lookback=20)", "trima(20)", "vwma(20)",
		"ind_response_pctile(rsi(14), 300)", "kalman_roc_stoch()", "rsi(14)[-1]",
	}
	resp := computeSeries(t, computeRequest(bars, exprs...))
	if resp.GetErrorMessage() != "" || len(resp.GetSeries()) != len(exprs) {
		t.Fatalf("error %q, %d series for %d expressions", resp.GetErrorMessage(), len(resp.GetSeries()), len(exprs))
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	for i, e := range exprs {
		got := resp.GetSeries()[i]
		if got.GetExpression() != e || got.GetError() != "" {
			t.Errorf("%s: expression %q, error %q", e, got.GetExpression(), got.GetError())
			continue
		}
		op, err := expr.ParseOperand(e)
		if err != nil {
			t.Fatal(err)
		}
		want, err := eval.ComputeOperandSeries(bars, op, nil)
		if err != nil {
			t.Fatal(err)
		}
		if !sameSeries(got.GetValues(), want) {
			t.Errorf("%s: not the evaluator's series", e)
		}
		finite := 0
		for _, v := range got.GetValues() {
			if !math.IsNaN(v) {
				finite++
			}
		}
		if finite < 300 {
			t.Errorf("%s: only %d readings in 700 bars", e, finite)
		}
		pane, _ := expr.PaneFor(op.Indicator)
		if got.GetLabel() != expr.OperandLabel(op) || got.GetPane() != pane {
			t.Errorf("%s: label %q pane %q, want %q %q", e, got.GetLabel(), got.GetPane(), expr.OperandLabel(op), pane)
		}
	}
	if p := resp.GetSeries()[3].GetPane(); p != "price" {
		t.Errorf("trima(20) belongs on the price chart, got pane %q", p)
	}
	if p := resp.GetSeries()[0].GetPane(); p == "price" {
		t.Errorf("mfi(14) is an oscillator, got pane %q", p)
	}
}

// Every function Charts has no line of its own for draws on Charts from its bare call (the engine's defaults), which is
// what the Alert indicator's function list offers (reit-viz's alert-expr.ts): a `same` entry's events, sides and the
// lines Charts derives or marks (its draw.lines' "!", "=" and "marks"), and every function of a `differs` or
// `engine-only` entry (none since one-indicator-library step 3 part 3b).
func TestComputeSeriesDrawsEveryEngineOnlyFunction(t *testing.T) {
	raw, err := os.ReadFile("../../../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat struct {
		Entries []struct {
			ID     string   `json:"id"`
			Engine []string `json:"engine"`
			Status string   `json:"status"`
			Draw   *struct {
				Lines map[string]json.RawMessage `json:"lines"`
			} `json:"draw"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatal(err)
	}
	bars := computeWalk(11, 900)
	var exprs []string
	for _, e := range cat.Entries {
		// Which functions are in price units (drawn on the candles) is the list's priceUnits, held to expr.PaneFor by
		// expr's TestIndicatorCatalogPriceUnitsArePaneFor. (A check here read the "Moving averages" group, which the
		// list spells "Moving Averages", so it never ran; that group holds slopes and distances too.)
		if e.Status != "same" && e.Status != "engine-only" && e.Status != "differs" {
			continue
		}
		for _, fn := range e.Engine {
			if e.Status == "same" && e.Draw != nil {
				var line string
				if raw, ok := e.Draw.Lines[fn]; ok && (json.Unmarshal(raw, &line) != nil || !(strings.HasPrefix(line, "!") || strings.HasPrefix(line, "=") || line == "marks")) {
					continue // one of Charts' own lines
				}
			}
			exprs = append(exprs, fn+"()")
		}
	}
	if len(exprs) < 50 {
		t.Fatalf("only %d functions Charts has no line of its own for in the list", len(exprs))
	}
	for start := 0; start < len(exprs); start += maxComputeExpressions {
		batch := exprs[start:min(start+maxComputeExpressions, len(exprs))]
		resp := computeSeries(t, computeRequest(bars, batch...))
		if resp.GetErrorMessage() != "" {
			t.Fatalf("%v: %s", batch, resp.GetErrorMessage())
		}
		for i, s := range resp.GetSeries() {
			if s.GetError() != "" {
				t.Errorf("%s: %s", batch[i], s.GetError())
				continue
			}
			finite := 0
			for _, v := range s.GetValues() {
				if !math.IsNaN(v) && !math.IsInf(v, 0) {
					finite++
				}
			}
			if finite == 0 {
				t.Errorf("%s: no reading on any of 900 bars", batch[i])
			}
		}
	}
}

// A line with only closes (a pair, a metric) stands in as candles: what reads only closes is computed, what reads
// more is refused, never drawn from made-up highs and lows.
func TestComputeSeriesOnClosesOnly(t *testing.T) {
	walk := computeWalk(3, 500)
	closes := &indicator.OHLCV{Close: walk.Close, Open: walk.Close, High: walk.Close, Low: walk.Close, Dates: walk.Dates}
	req := computeRequest(closes,
		"rsi(14)", "trix(15)", "zscore(Close, lookback=20)", "trima(20)", "ppo()", "percentile()",
		"mfi(14)", "natr(14)", "vwma(20)", "ult_osc()", "ad()", "elder_bull()",
	)
	req.Volume = nil
	req.ClosesOnly = true
	resp := computeSeries(t, req)
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	closes.Volume = make([]float64, closes.Len())
	for i, s := range resp.GetSeries() {
		e := req.GetExpressions()[i]
		if i < 6 {
			if s.GetError() != "" {
				t.Errorf("%s reads only closes, but: %s", e, s.GetError())
				continue
			}
			op, _ := expr.ParseOperand(e)
			want, _ := eval.ComputeOperandSeries(closes, op, nil)
			if !sameSeries(s.GetValues(), want) {
				t.Errorf("%s: not the engine's series on the closes", e)
			}
		} else if !strings.Contains(s.GetError(), "only closes") || len(s.GetValues()) != 0 {
			t.Errorf("%s reads more than closes: want it refused, got error %q and %d values", e, s.GetError(), len(s.GetValues()))
		}
	}
	// The same expressions on real candles all draw.
	req.ClosesOnly = false
	for i, s := range computeSeries(t, req).GetSeries() {
		if s.GetError() != "" {
			t.Errorf("%s without closes_only: %s", req.GetExpressions()[i], s.GetError())
		}
	}
}

func TestComputeSeriesSaysWhy(t *testing.T) {
	bars := computeWalk(5, 120)
	cases := map[string]string{
		"":                                      "empty",
		"30":                                    "a number",
		"rsi(14)[-2]":                           "leave the index out",
		"ema(20)_weekly":                        "_weekly",
		"zscore(ema(20)_monthly, lookback=5)":   "_monthly",
		"nosuch(3)":                             "nosuch",
		"rsi(14)[-1] < 30":                      "followed by more",
		"mfi(14) trix(15)":                      "followed by more",
		")rsi(":                                 "can't read it",
		"close - sma(20)":                       "arithmetic",
		"rsi(" + strings.Repeat("1", 500) + ")": "longer than",
	}
	var exprs []string
	for e := range cases {
		exprs = append(exprs, e)
	}
	for start := 0; start < len(exprs); start += maxComputeExpressions {
		batch := exprs[start:min(start+maxComputeExpressions, len(exprs))]
		for i, s := range computeSeries(t, computeRequest(bars, batch...)).GetSeries() {
			if want := cases[batch[i]]; !strings.Contains(s.GetError(), want) || len(s.GetValues()) != 0 {
				t.Errorf("%q: error %q, %d values; want it refused, saying %q", batch[i], s.GetError(), len(s.GetValues()), want)
			}
		}
	}

	refused := func(name string, mutate func(r *pricev1.ComputeSeriesRequest), want string) {
		t.Helper()
		r := computeRequest(computeWalk(5, 120), "rsi(14)")
		mutate(r)
		if got := computeSeries(t, r).GetErrorMessage(); !strings.Contains(got, want) {
			t.Errorf("%s: error %q, want %q", name, got, want)
		}
	}
	refused("no bars", func(r *pricev1.ComputeSeriesRequest) {
		r.Times, r.Open, r.High, r.Low, r.Close, r.Volume = nil, nil, nil, nil, nil, nil
	}, "no bars")
	refused("short highs", func(r *pricev1.ComputeSeriesRequest) { r.High = r.High[1:] }, "one value per bar")
	refused("short volume", func(r *pricev1.ComputeSeriesRequest) { r.Volume = r.Volume[1:] }, "or none")
	refused("a bad time", func(r *pricev1.ComputeSeriesRequest) { r.Times[3] = "yesterday" }, "bar 3")
	refused("out of order", func(r *pricev1.ComputeSeriesRequest) { r.Times[5], r.Times[6] = r.Times[6], r.Times[5] }, "oldest first")
	refused("a repeated bar", func(r *pricev1.ComputeSeriesRequest) { r.Times[6] = r.Times[5] }, "oldest first")
	refused("no close", func(r *pricev1.ComputeSeriesRequest) { r.Close[9] = math.NaN() }, "no price")
	refused("no expression", func(r *pricev1.ComputeSeriesRequest) { r.Expressions = nil }, "no expression")
	refused("too many expressions", func(r *pricev1.ComputeSeriesRequest) {
		r.Expressions = strings.Split(strings.Repeat("rsi(14),", maxComputeExpressions+1), ",")[:maxComputeExpressions+1]
	}, "at most")
	refused("too many bars", func(r *pricev1.ComputeSeriesRequest) { r.Times = make([]string, maxComputeBars+1) }, "at most")
}

// Real candles without volume (an index): what reads volume is refused, never computed on zeros; the rest draws.
func TestComputeSeriesWithoutVolume(t *testing.T) {
	bars := computeWalk(13, 300)
	exprs := []string{"rsi(14)", "natr(14)", "ult_osc()", "mfi(14)", "vwma(20)", "ad()", "cmf()"}
	for _, name := range []string{"empty volume", "no_volume"} {
		req := computeRequest(bars, exprs...)
		if name == "empty volume" {
			req.Volume = nil
		} else {
			req.NoVolume = true
		}
		for i, s := range computeSeries(t, req).GetSeries() {
			readsVolume := i >= 3
			if readsVolume != strings.Contains(s.GetError(), "volume") || readsVolume != (len(s.GetValues()) == 0) {
				t.Errorf("%s, %s: error %q, %d values", name, exprs[i], s.GetError(), len(s.GetValues()))
			}
		}
	}
}

// Intraday bars come as RFC3339 times (Charts' 1H panes), with or without milliseconds.
func TestComputeSeriesOnHourlyBars(t *testing.T) {
	walk := computeWalk(9, 200)
	at := time.Date(2026, 12, 14, 14, 30, 0, 0, time.UTC)
	for i := range walk.Dates {
		walk.Dates[i] = at.Add(time.Duration(i) * time.Hour).Format("2006-01-02T15:04:05.000Z")
	}
	resp := computeSeries(t, computeRequest(walk, "rsi(14)", "mfi(14)"))
	if resp.GetErrorMessage() != "" {
		t.Fatal(resp.GetErrorMessage())
	}
	for _, s := range resp.GetSeries() {
		if s.GetError() != "" || len(s.GetValues()) != 200 || math.IsNaN(s.GetValues()[199]) {
			t.Errorf("%s: error %q, %d values", s.GetExpression(), s.GetError(), len(s.GetValues()))
		}
	}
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
