package expr

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"sort"
	"strings"
	"testing"

	"stockalert/indicator"
)

// Charts and the engine must give the same numbers wherever the indicator list
// (reit-viz/shared/indicatorCatalog.json) says `same`, and the list must say
// `differs` wherever they don't (reit-viz/docs/indicator-set-parity-plan.md
// §3.2). testdata/indicator_parity.json holds, for each engine expression, the
// line Charts draws for it (by the alert → Charts hand-off), from Charts' own
// code, on the condition bridge's three bar sets, one pair, a cent-priced set
// whose lows and closes tie to the bit (SAR on a touch, Williams %R at its low),
// and the first set by week.
//
// When this fails after a change here: either the change is wrong, or the
// entry's status has to change. When Charts' side changed, rewrite the file:
// npx tsx --tsconfig tsconfig.json scripts/indicator-parity-fixture.ts --write
// in reit-viz/.
type paritySeries struct {
	Name  string      `json:"name"`
	Dates []string    `json:"dates"`
	Bars  [][]float64 `json:"bars"`
}

type indicatorParity struct {
	Keep   int          `json:"keep"`
	Ratio  paritySeries `json:"ratio"`
	Ticks  paritySeries `json:"ticks"`
	Weekly paritySeries `json:"weekly"`
	Cases  []struct {
		ID         string       `json:"id"`
		Expression string       `json:"expression"`
		Charts     string       `json:"charts"`
		Values     [][]*float64 `json:"values"`
		Sparse     bool         `json:"sparse"`
	} `json:"cases"`
}

// parityClose: the same number, to rel relative (1e-9 absolute near zero).
// rel is 1e-6, and 1e-3 on the short weekly set, whose recursive lines still
// carry their seeds (see WEEKLY_KEEP in the fixture script).
func parityClose(engine, charts, rel float64) bool {
	if math.IsNaN(engine) || math.IsInf(engine, 0) {
		return false
	}
	return math.Abs(engine-charts) <= 1e-9+rel*math.Abs(charts)
}

func TestIndicatorParity(t *testing.T) {
	raw, err := os.ReadFile("testdata/indicator_parity.json")
	if err != nil {
		t.Fatal(err)
	}
	var f indicatorParity
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	bridge, data := loadVizParity(t)
	names := []string{}
	for _, s := range bridge.Series {
		names = append(names, s.Name)
	}
	// The weekly set stays last: it is compared to 1e-3 below.
	for _, s := range []paritySeries{f.Ratio, f.Ticks, f.Weekly} {
		d := &indicator.OHLCV{Dates: s.Dates}
		for _, b := range s.Bars {
			d.Open = append(d.Open, b[0])
			d.High = append(d.High, b[1])
			d.Low = append(d.Low, b[2])
			d.Close = append(d.Close, b[3])
			d.Volume = append(d.Volume, b[4])
		}
		data = append(data, d)
		names = append(names, s.Name)
	}

	rawCat, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat indicatorCatalog
	if err := json.Unmarshal(rawCat, &cat); err != nil {
		t.Fatal(err)
	}
	status := map[string]string{}
	for _, e := range cat.Entries {
		status[e.ID] = e.Status
	}

	ev := NewEvaluator(indicator.NewDefaultRegistry())
	// Per entry: did every case agree everywhere, the first place one didn't, and
	// which expressions disagreed.
	type verdict struct {
		agree  bool
		first  string
		failed []string
	}
	verdicts := map[string]*verdict{}
	for _, c := range f.Cases {
		if len(c.Values) != len(data) {
			t.Fatalf("%s: %d series of values, want %d", c.Expression, len(c.Values), len(data))
		}
		v := verdicts[c.ID]
		if v == nil {
			v = &verdict{agree: true}
			verdicts[c.ID] = v
		}
		op, err := ParseOperand(c.Expression + "[-1]")
		if err != nil {
			t.Fatalf("%s: %v", c.Expression, err)
		}
		for i, d := range data {
			want := c.Values[i]
			got, err := ev.ComputeOperandSeries(d, op, nil)
			if err != nil {
				// Too few bars for some TA-Lib functions (T3 needs 6×(length−1)+1): no reading, where Charts may have one.
				got = make([]float64, len(d.Close))
				for k := range got {
					got[k] = math.NaN()
				}
				if hasValue(want) {
					t.Logf("%s on %s: the engine errs (%v)", c.Expression, names[i], err)
				}
			}
			tail := got[len(got)-len(want):]
			compared := 0
			for k, w := range want {
				if w == nil {
					// No reading on either side (VWAP over ratio candles, which trade nothing) is agreement; Charts
					// empty where the engine reads (a warm-up) is skipped, and the count below catches too many.
					if math.IsNaN(tail[k]) {
						compared++
					}
					continue
				}
				compared++
				rel := 1e-6
				if i == len(data)-1 {
					rel = 1e-3
				}
				if parityClose(tail[k], *w, rel) {
					continue
				}
				if v.agree {
					v.agree = false
					v.first = fmt.Sprintf("%s on %s, %d bars from the end: engine %v, Charts %v (%s)", c.Expression, names[i], len(want)-k, tail[k], *w, c.Charts)
				}
				if n := len(v.failed); n == 0 || v.failed[n-1] != c.Expression {
					v.failed = append(v.failed, c.Expression)
				}
			}
			if !c.Sparse && len(want) == f.Keep && compared < len(want)/3 && !refusedHere(ev, d, c.Expression) {
				t.Errorf("%s on %s: Charts drew only %d of the last %d bars, too few to compare", c.Expression, names[i], compared, len(want))
			}
		}
	}

	ids := make([]string, 0, len(verdicts))
	for id := range verdicts {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		v := verdicts[id]
		switch st := status[id]; {
		case st == "same" && !v.agree:
			t.Errorf("%s is `same` in the list, but %s. Fix one side, or mark it `differs` with what differs. Disagreeing: %s", id, v.first, strings.Join(v.failed, "; "))
		case st == "differs" && v.agree:
			t.Errorf("%s is `differs` in the list, but every case agrees: mark it `same`.", id)
		case st != "same" && st != "differs":
			verb := "differs: " + v.first + ". Disagreeing: " + strings.Join(v.failed, "; ")
			if v.agree {
				verb = "agrees everywhere"
			}
			t.Errorf("%s is %q in the list; compared, it %s. Mark it `same` or `differs`.", id, st, verb)
		}
	}
	// Every `same` entry is compared.
	for id, st := range status {
		if st == "same" && verdicts[id] == nil && !strings.HasPrefix(id, "_") {
			t.Errorf("%s is `same` in the list but has no case in testdata/indicator_parity.json", id)
		}
	}
}

func hasValue(v []*float64) bool {
	for _, x := range v {
		if x != nil {
			return true
		}
	}
	return false
}

// TestIndicatorParityRatioIsRatioOHLCV: the fixture's pair is the ratio candles a Charts pair pane's indicators read
// (reit-viz/client/src/lib/ratioCandles.ts, written by scripts/indicator-parity-fixture.ts). They must be the engine's
// own, bar for bar: the same days, each field divided by the same field, volume 0 (docs/indicator-set-parity-plan.md
// step 7).
func TestIndicatorParityRatioIsRatioOHLCV(t *testing.T) {
	raw, err := os.ReadFile("testdata/indicator_parity.json")
	if err != nil {
		t.Fatal(err)
	}
	var f indicatorParity
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	_, data := loadVizParity(t)
	want := indicator.RatioOHLCV(data[0], data[1])
	if want.Len() < 500 || len(f.Ratio.Dates) != want.Len() || len(f.Ratio.Bars) != want.Len() {
		t.Fatalf("charts' pair has %d days, the engine's %d", len(f.Ratio.Dates), want.Len())
	}
	for i := range want.Dates {
		got := f.Ratio.Bars[i]
		fields := [5]float64{want.Open[i], want.High[i], want.Low[i], want.Close[i], want.Volume[i]}
		if f.Ratio.Dates[i] != want.Dates[i] {
			t.Fatalf("bar %d: charts' is %s, the engine's %s", i, f.Ratio.Dates[i], want.Dates[i])
		}
		for k, w := range fields {
			if got[k] != w {
				t.Fatalf("%s field %d: charts %v, engine %v", want.Dates[i], k, got[k], w)
			}
		}
	}
}

// refusedHere: whether a chart's line of the expression is refused on these bars, as ComputeLine refuses it: what reads
// volume on bars that carry none (a pair's ratio candles). The engine's own indicators on Charts draw nothing there
// (one-indicator-library step 3 part 3b), where an alert on the pair reads its numbers on zero volume.
func refusedHere(ev *Evaluator, d *indicator.OHLCV, expression string) bool {
	for _, v := range d.Volume {
		if v != 0 {
			return false
		}
	}
	return ComputeLine(ev, d, expression, LacksVolume).Error != ""
}
