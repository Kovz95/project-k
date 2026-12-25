package expr

import (
	"fmt"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"

	"stockalert/indicator"
)

// fixtureMultiple is a P/FFO-like multiple on bar i: around 14, moving slowly, as a workbook series does.
func fixtureMultiple(i int) float64 {
	return 14 + 3*math.Sin(float64(i)/37) + 0.8*math.Cos(float64(i)/5.3)
}

// fixtureYield is a dividend-yield-like series on bar i, in %.
func fixtureYield(i int) float64 {
	return 4.5 + 0.9*math.Cos(float64(i)/23)
}

// fixtureSent is what viz would send for the bars (dated): for each multiple key k = close ÷ multiple, for each
// "yield" key k = yield × close (reit-viz/docs/valuation-alerts-and-lists-plan.md, decision V-A1), on every bar's day.
func fixtureSent(data *indicator.OHLCV, keys ...string) *indicator.ValuationSent {
	sent := &indicator.ValuationSent{EstimatesAsOf: "2026-09-30", Series: map[string]indicator.ValuationSeries{}}
	for _, s := range data.DateStrings() {
		d, err := time.Parse("2006-01-02", s[:10])
		if err != nil {
			panic(fmt.Sprintf("bar date %q: %v", s, err))
		}
		sent.Days = append(sent.Days, int32(d.Unix()/86400))
	}
	for _, key := range keys {
		k := make([]float64, data.Len())
		kind := indicator.ValuationPerClose
		for i, c := range data.Close {
			if strings.Contains(key, "yield") {
				kind = indicator.ValuationOverClose
				k[i] = fixtureYield(i) * c
			} else {
				k[i] = c / fixtureMultiple(i)
			}
		}
		sent.Series[key] = indicator.ValuationSeries{Kind: kind, K: k}
	}
	return sent
}

// fixtureValuations is fixtureSent aligned to the bars as daily bars.
func fixtureValuations(data *indicator.OHLCV, keys ...string) *indicator.Valuations {
	return indicator.AlignValuations(fixtureSent(data, keys...), data, "daily", nil)
}

// datedWavy is wavyOHLCV on weekdays from 2015, with its dates written as the scanner writes them.
func datedWavy(n int) *indicator.OHLCV {
	d := onWeekdays(wavyOHLCV(n))
	d.Dates = d.DateStrings()
	d.Days = nil
	return d
}

// The valuation an alert reads is viz's series: k worked out from a multiple (or yield) series and the closes gives the
// series back through valuation(), to 1e-12, on every bar.
func TestValuationIsVizsSeries(t *testing.T) {
	data := datedWavy(1500)
	data.Valuations = indicator.AlignValuations(fixtureSent(data, "p_ffo_fy1", "div_yield"), data, "daily", nil)
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	for _, c := range []struct {
		expr string
		want func(int) float64
	}{
		{"valuation(key='p_ffo_fy1')", fixtureMultiple},
		{"valuation('p_ffo_fy1')", fixtureMultiple}, // the key as its first argument
		{"valuation(key='div_yield')", fixtureYield},
	} {
		op, err := ParseOperand(c.expr)
		if err != nil {
			t.Fatalf("%s: %v", c.expr, err)
		}
		got, err := eval.computeSeries(data, op, map[string]interface{}{"ticker": "O"})
		if err != nil {
			t.Fatalf("%s: %v", c.expr, err)
		}
		for i, v := range got {
			if w := c.want(i); math.IsNaN(v) || math.Abs(v-w) > 1e-12*math.Abs(w) {
				t.Fatalf("%s, bar %d: %v, viz's series %v", c.expr, i, v, w)
			}
		}
	}
	// A condition on it fires where the series is under the level, and nowhere else.
	for _, i := range []int{100, 700, 1499} {
		view := data.Slice(i + 1)
		ok, err := eval.EvalCondition(view, "valuation(key='p_ffo_fy1')[-1] < 14", nil)
		if err != nil {
			t.Fatal(err)
		}
		if ok != (fixtureMultiple(i) < 14) {
			t.Errorf("bar %d: P/FFO %v < 14 is %v", i, fixtureMultiple(i), ok)
		}
	}
}

// Every statistic that takes any series through input= reads a valuation as it reads that series anywhere else.
func TestValuationAsAStatisticsInput(t *testing.T) {
	data := datedWavy(900)
	data.Valuations = fixtureValuations(data, "p_ffo_fy1")
	multiple := &indicator.OHLCV{Dates: data.Dates}
	for i := range data.Close {
		m := fixtureMultiple(i)
		multiple.Open, multiple.High, multiple.Low, multiple.Close = append(multiple.Open, m), append(multiple.High, m), append(multiple.Low, m), append(multiple.Close, m)
		multiple.Volume = append(multiple.Volume, 0)
	}
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	for _, f := range []string{"zscore", "robust_zscore", "percent_rank", "percentile", "highest", "lowest", "change", "roc", "sma", "minmax_norm"} {
		read := func(d *indicator.OHLCV, expr string) []float64 {
			op, err := ParseOperand(expr)
			if err != nil {
				t.Fatalf("%s: %v", expr, err)
			}
			s, err := eval.computeSeries(d, op, nil)
			if err != nil {
				t.Fatalf("%s: %v", expr, err)
			}
			return s
		}
		got := read(data, f+"(input=valuation(key='p_ffo_fy1'))")
		want := read(multiple, f+"()")
		readings := 0
		for i := range want {
			if math.IsNaN(got[i]) != math.IsNaN(want[i]) || (!math.IsNaN(want[i]) && math.Abs(got[i]-want[i]) > 1e-9*math.Max(1, math.Abs(want[i]))) {
				t.Fatalf("%s(input=valuation(…)), bar %d: %v, the same of the multiple %v", f, i, got[i], want[i])
			}
			if !math.IsNaN(want[i]) {
				readings++
			}
		}
		if readings < 100 {
			t.Errorf("%s: only %d readings", f, readings)
		}
	}
}

func TestValuationKeys(t *testing.T) {
	for _, c := range []struct {
		conds []string
		want  []string
	}{
		{[]string{"rsi(14)[-1] < 30", "Close[-1] > sma(200)[-1]"}, nil},
		{[]string{"valuation(key='p_ffo_fy1')[-1] < 12"}, []string{"p_ffo_fy1"}},
		{[]string{"valuation('P_AFFO_FY1')[-1] < 12"}, []string{"p_affo_fy1"}},
		{[]string{
			"zscore(input=valuation(key='div_yield'), lookback=756)[-1] > 2",
			"(valuation(key='p_ffo_fy1')[-1] < 12) and (rsi(14)[-1] < 30)",
			"valuation(key='p_ffo_fy1')[-1] / valuation(key='p_nav')[-1] < 1",
			"sma(20, input=valuation(key='p_e_fy2'))_weekly[-1] < 14",
			"valuation()[-1] < 3", // no key: nothing to load
		}, []string{"div_yield", "p_e_fy2", "p_ffo_fy1", "p_nav"}},
	} {
		got := ValuationKeys(c.conds)
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%v: %v, want %v", c.conds, got, c.want)
		}
	}
	if ReadsValuation([]string{"rsi(14)[-1] < 30"}) || !ReadsValuation([]string{"Valuation(key='x')[-1] > 1"}) {
		t.Error("ReadsValuation")
	}
}

// What can't be read is an error naming why, never a condition that silently doesn't hold.
func TestValuationConditionSaysWhyItCantRead(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	data := datedWavy(300)
	for _, c := range []struct {
		v    *indicator.Valuations
		cond string
		want string
	}{
		{nil, "valuation(key='p_ffo_fy1')[-1] < 12", "no valuations: not a workbook name"},
		{fixtureValuations(data, "p_ffo_fy1"), "valuation(key='p_affo_fy1')[-1] < 12", "no p_affo_fy1 for this name"},
		{fixtureValuations(data, "p_ffo_fy1"), "zscore(input=valuation(key='p_nav'), lookback=20)[-1] > 2", "no p_nav for this name"},
		{indicator.RatioOHLCV(data, data).Valuations, "valuation(key='p_ffo_fy1')[-1] < 12", "a ratio has no valuation"},
	} {
		d := *data
		d.Valuations = c.v
		_, diags, err := eval.EvalConditionListDiag(&d, []string{c.cond}, "AND", nil)
		if err != nil || len(diags) != 1 || !strings.Contains(diags[0], c.want) {
			t.Errorf("%s: %v %v, want %q", c.cond, diags, err, c.want)
		}
	}
}

// A reading of a valuation says which estimates it carries; any other reading says nothing more.
func TestExplainNotesTheEstimatesDay(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	data := datedWavy(300)
	data.Valuations = fixtureValuations(data, "p_ffo_fy1")
	_, vals, err := eval.ExplainCondition(data, "valuation(key='p_ffo_fy1')[-1] < 100", nil)
	if err != nil || len(vals) != 1 {
		t.Fatalf("%v %v", vals, err)
	}
	if vals[0].Note != "estimates as of 2026-09-30" || math.Abs(vals[0].Left-fixtureMultiple(299)) > 1e-9 {
		t.Errorf("valuation reading: %+v", vals[0])
	}
	_, vals, _ = eval.ExplainCondition(data, "(rsi(14)[-1] < 100) and (zscore(input=valuation(key='p_ffo_fy1'), lookback=20)[-1] < 9)", nil)
	if len(vals) != 2 || vals[0].Note != "" || vals[1].Note != "estimates as of 2026-09-30" {
		t.Errorf("compound: %+v", vals)
	}
}

// A chart's bars carry no valuations: the Alert indicator (ComputeLine) says so rather than "not a workbook name".
func TestComputeLineRefusesValuationOnAChartsBars(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	data := datedWavy(300)
	for _, e := range []string{"valuation(key='p_ffo_fy1')", "zscore(input=valuation(key='p_ffo_fy1'), lookback=20)"} {
		if l := ComputeLine(eval, data, e, LacksNothing); !strings.Contains(l.Error, "Charts draws the metric itself") {
			t.Errorf("%s: %+v", e, l)
		}
	}
	data.Valuations = fixtureValuations(data, "p_ffo_fy1")
	if l := ComputeLine(eval, data, "valuation(key='p_ffo_fy1')", LacksNothing); l.Error != "" || len(l.Values) != 300 {
		t.Errorf("with inputs: %+v", l.Error)
	}
}

// Its start is its own bar; a statistic over it adds its window.
func TestValuationRequiredBars(t *testing.T) {
	alone := RequiredBars([]string{"valuation(key='p_ffo_fy1')[-1] < 12"}, "daily", 0)["daily"]
	z := RequiredBars([]string{"zscore(input=valuation(key='p_ffo_fy1'), lookback=756)[-1] > 2"}, "daily", 0)["daily"]
	if alone > 1 || z < 756 || z > 760 {
		t.Errorf("valuation alone needs %d bars, its 756-bar z-score %d", alone, z)
	}
}
