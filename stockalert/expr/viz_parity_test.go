package expr

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"testing"

	"stockalert/indicator"
)

// viz carries a condition from its Setups and Screener pages into an alert only
// when both engines give the same answer (reit-viz/client/src/stock-alerts/viz/
// condition-bridge.ts). testdata/viz_parity.json holds price bars and what viz
// computes on them; these tests compare the alert engine's answers.
//
// When this fails after a change here: either the change is wrong, or the
// condition has to leave the table in condition-bridge.ts. When viz's side
// changed, rewrite the file: npx tsx scripts/condition-bridge-fixture.ts --write
// in reit-viz/.
type vizParity struct {
	AlertBars map[string]int `json:"alertBars"`
	Series    []struct {
		Name  string      `json:"name"`
		Dates []string    `json:"dates"`
		Bars  [][]float64 `json:"bars"`
	} `json:"series"`
	Conditions []struct {
		ID         string   `json:"id"`
		Expression string   `json:"expression"`
		Bars       int      `json:"bars"`
		States     []string `json:"states"`
		// States marks the bars a signal fires on: where the expression turns true.
		Fires bool `json:"fires"`
	} `json:"conditions"`
	Harsi []struct {
		Params struct {
			RsiLength       int `json:"rsiLength"`
			CandleSmoothing int `json:"candleSmoothing"`
		} `json:"params"`
		Rsi   [][]*float64 `json:"rsi"`
		Green []string     `json:"green"`
	} `json:"harsi"`
}

func loadVizParity(t *testing.T) (vizParity, []*indicator.OHLCV) {
	t.Helper()
	raw, err := os.ReadFile("testdata/viz_parity.json")
	if err != nil {
		t.Fatal(err)
	}
	var f vizParity
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	var data []*indicator.OHLCV
	for _, s := range f.Series {
		d := &indicator.OHLCV{Dates: s.Dates}
		for _, b := range s.Bars {
			d.Open = append(d.Open, b[0])
			d.High = append(d.High, b[1])
			d.Low = append(d.Low, b[2])
			d.Close = append(d.Close, b[3])
			d.Volume = append(d.Volume, b[4])
		}
		data = append(data, d)
	}
	return f, data
}

// window is bars [from, to) of a series, as a loader would hand it over (with the valuation inputs aligned to them).
func window(d *indicator.OHLCV, from, to int) *indicator.OHLCV {
	if from < 0 {
		from = 0
	}
	return &indicator.OHLCV{
		Dates: d.Dates[from:to], Open: d.Open[from:to], High: d.High[from:to],
		Low: d.Low[from:to], Close: d.Close[from:to], Volume: d.Volume[from:to],
		Valuations: d.Valuations.Between(from, to),
	}
}

// wrongStates counts the last `ends` bars where the alert engine's answer, with
// only `load` bars loaded up to each, isn't viz's.
func wrongStates(t *testing.T, ev *Evaluator, d *indicator.OHLCV, expression, states string, fires bool, load, ends int) (wrong, checked int) {
	t.Helper()
	n := len(d.Close)
	answer := func(end int) bool {
		got, err := ev.EvalCondition(window(d, end-load, end), expression, nil)
		if err != nil {
			t.Fatalf("%s: %v", expression, err)
		}
		return got
	}
	for k := 0; k < ends; k++ {
		end := n - k
		want := states[len(states)-1-k]
		if want == '-' {
			continue
		}
		got := answer(end)
		if fires && got {
			got = !answer(end - 1)
		}
		checked++
		if got != (want == '1') {
			wrong++
		}
	}
	return wrong, checked
}

func TestVizConditionParity(t *testing.T) {
	f, data := loadVizParity(t)
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	if len(f.Conditions) < 80 {
		t.Fatalf("only %d conditions in the file", len(f.Conditions))
	}
	for _, c := range f.Conditions {
		for i, d := range data {
			// With the whole history loaded the two must not differ once.
			if wrong, checked := wrongStates(t, ev, d, c.Expression, c.States[i], c.Fires, len(d.Close), 300); wrong > 0 || checked < 250 {
				t.Errorf("%s (%s) on %s: %d of %d bars differ from viz", c.ID, c.Expression, f.Series[i].Name, wrong, checked)
			}
			// With only the bars an alert loads, a recursive average hasn't quite
			// settled: at most 1 reading in 100 may differ.
			for tf, load := range f.AlertBars {
				if c.Bars > load {
					continue // viz doesn't carry it on this timeframe
				}
				if wrong, checked := wrongStates(t, ev, d, c.Expression, c.States[i], c.Fires, load, 200); wrong*100 > checked {
					t.Errorf("%s (%s) on %s with %s's %d bars: %d of %d differ from viz", c.ID, c.Expression, f.Series[i].Name, tf, load, wrong, checked)
				}
			}
		}
	}
}

// Charts' HARSI (indicator/harsi_charts.go), number by number.
func TestVizHarsiParity(t *testing.T) {
	f, data := loadVizParity(t)
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	for _, h := range f.Harsi {
		args := fmt.Sprintf("timeperiod=%d, candle_smoothing=%d", h.Params.RsiLength, h.Params.CandleSmoothing)
		for i, d := range data {
			series := func(name string) []float64 {
				op, err := ParseOperand(name + "(" + args + ")[-1]")
				if err != nil {
					t.Fatal(err)
				}
				v, err := ev.ComputeOperandSeries(d, op, nil)
				if err != nil {
					t.Fatal(err)
				}
				return v[len(v)-len(h.Rsi[i]):]
			}
			line, color, flip := series("harsi_charts_rsi"), series("harsi_charts_color"), series("harsi_charts_flip")
			for k, want := range h.Rsi[i] {
				if want == nil {
					continue
				}
				if math.Abs(line[k]-*want) > 1e-6 {
					t.Fatalf("%s %s bar %d: RSI line %v, viz %v", f.Series[i].Name, args, k, line[k], *want)
				}
				green := h.Green[i][k] == '1'
				if (color[k] == 1) != green {
					t.Fatalf("%s %s bar %d: colour %v, viz green=%v", f.Series[i].Name, args, k, color[k], green)
				}
				if k == 0 {
					continue
				}
				wantFlip := 0.0
				if was := h.Green[i][k-1] == '1'; green && !was {
					wantFlip = 2
				} else if !green && was {
					wantFlip = 1
				}
				if flip[k] != wantFlip {
					t.Fatalf("%s %s bar %d: flip %v, want %v", f.Series[i].Name, args, k, flip[k], wantFlip)
				}
			}
		}
	}
}
