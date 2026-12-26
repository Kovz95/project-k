package expr

import (
	"encoding/json"
	"math"
	"math/rand"
	"os"
	"sort"
	"strings"
	"testing"
	"time"

	"stockalert/indicator"
)

// One set of numbers (reit-viz/docs/one-price-source-plan.md §3.3): a value an alert or a scan reads is the one
// computed from the name's first stored bar, as Charts draws it. These tests hold RequiredBars, and every
// function's rule under it (indicator.Start), to that.

// startOHLCV is a long daily history (6,000 bars, about 24 years) of a random walk with a slow wave, so trends
// last, and highs, lows and volume of their own.
func startOHLCV(n int, seed int64) *indicator.OHLCV {
	rng := rand.New(rand.NewSource(seed))
	d := &indicator.OHLCV{Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n), Dates: make([]string, n)}
	p := 100.0
	day := time.Date(2003, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < n; i++ {
		for day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			day = day.AddDate(0, 0, 1)
		}
		d.Dates[i] = day.Format("2006-01-02")
		day = day.AddDate(0, 0, 1)
		o := p
		p *= 1 + rng.NormFloat64()*0.015 + 0.004*math.Sin(float64(i)/37)
		d.Open[i], d.Close[i] = o, p
		d.High[i] = math.Max(o, p) * (1 + rng.Float64()*0.01)
		d.Low[i] = math.Min(o, p) * (1 - rng.Float64()*0.01)
		d.Volume[i] = 1e6 * (0.5 + rng.Float64())
	}
	return d
}

// startOperands are the operands of every condition Add Alert offers, every expression the parity fixture draws,
// every registered function at its defaults, and nested and indexed forms.
func startOperands(t *testing.T) []*Operand {
	t.Helper()
	var exprs []string
	var ui struct{ Conditions []struct{ Expression string } }
	raw, err := os.ReadFile("testdata/ui_conditions.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &ui); err != nil {
		t.Fatal(err)
	}
	for _, c := range ui.Conditions {
		exprs = append(exprs, c.Expression)
	}
	var parity struct{ Cases []struct{ Expression string } }
	raw, err = os.ReadFile("testdata/indicator_parity.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &parity); err != nil {
		t.Fatal(err)
	}
	for _, c := range parity.Cases {
		exprs = append(exprs, c.Expression+" > 0")
	}
	for _, name := range indicator.NewDefaultRegistry().Names() {
		exprs = append(exprs, name+"() > 0")
	}
	exprs = append(exprs,
		"ema(200) > 0", "ema(50, input=rsi(14)) > 0", "sma(20, input=ema(30)) > 0", "rsi(14, input=ema(10)) > 0",
		"zscore(macd_histogram(12, 26, 9), lookback=50) > 0", "highest(atr(14), 100) > 0", "rsi(14)[-30] > 0",
		"crossover(tema(30), dema(60)) > 0", "change(adx(20), 5)[-3] > 0", "t3(30) > 0", "kalman(sharp=10, k_period=2) > 0",
		"frama(40) > 0", "trix(30) > 0", "keltner_upper(50, atr_period=30) > 0", "fisher(20) > 0", "stoch_rsi_k(21) > 0",
		"ma_distance_pct(100, ma_type='TEMA') > 0", "ma_distance_pct(30, ma_type='KALMAN') > 0",
		"ma_spread_zscore(ma_length=50, ma_type='EMA') > 0", "harsi_ma(period=20, ma_type='DEMA') > 0",
		"percent_rank(100, smooth=10, smooth_type='ema', output_smooth='ema', output_smooth_len=5) > 0",
		"relative_gap(Close, ema(100), 3, typical=50) > 0", "autocorr(source='rsi', rsi_period=21) > 0",
		"macd_sr_line(fast=8, slow=40, signal=12) > 0", "elder_bull(30) > 0", "chaikin_osc(fast=5, slow=20) > 0",
		"my_smoothed_rsi(21, smooth=12) > 0", "close[-1] - ema(150)[-5] > 0",
	)
	seen := map[string]bool{}
	var out []*Operand
	var add func(o *Operand)
	add = func(o *Operand) {
		if o == nil || o.IsNum {
			return
		}
		if o.ArithOp != "" {
			add(o.ArithLeft)
			add(o.ArithRight)
			return
		}
		if k := o.String(); !seen[k] && !hasTimeframe(o) {
			seen[k] = true
			out = append(out, o)
		}
	}
	var collect func(cond string)
	collect = func(cond string) {
		if x := ExpandCatalogCondition(cond); x != "" {
			cond = x
		}
		if b, l, r := splitOnBoolKeyword(cond); b != "" {
			collect(l)
			collect(r)
			return
		}
		c, err := ParseCondition(cond)
		if err != nil {
			return
		}
		add(c.Left)
		add(c.Right)
	}
	for _, e := range exprs {
		collect(e)
	}
	return out
}

func hasTimeframe(o *Operand) bool {
	if o == nil {
		return false
	}
	if o.Timeframe != "" || hasTimeframe(o.ArithLeft) || hasTimeframe(o.ArithRight) {
		return true
	}
	for _, v := range o.Params {
		if n, ok := v.(*Operand); ok && hasTimeframe(n) {
			return true
		}
	}
	return false
}

// The test of the rules: every operand computed on only the bars RequiredBars asks for has, on each of the last 50
// bars (and on the last alone, from its fewest bars), the value it has computed from the first bar of a 6,000-bar history, to 1e-9 of the series' size.
func TestRequiredBarsGiveTheWholeHistoryValue(t *testing.T) {
	for _, checked := range []int{50, 1} {
		requiredBarsGiveTheWholeHistoryValue(t, checked)
	}
}

// requiredBarsGiveTheWholeHistoryValue checks the last `checked` bars of each operand, on the bars it needs for them.
func requiredBarsGiveTheWholeHistoryValue(t *testing.T, checked int) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	counts := map[string]int{}
	for _, seed := range []int64{11, 23} {
		full := startOHLCV(6000, seed)
		n := full.Len()
		for _, op := range startOperands(t) {
			need := map[string]int{}
			walkReach(op, "daily", checked-1, need)
			bars := need["daily"]
			if bars >= AllBars {
				counts["every bar"]++
				continue
			}
			if bars+1 > n-200 {
				counts["longer than the fixture"]++
				t.Logf("%s: needs %d bars, more than the fixture holds", op, bars)
				continue
			}
			a, err := eval.computeSeries(full, op, nil)
			if err != nil {
				counts["error on the whole history"]++
				continue
			}
			b, err := eval.computeSeries(full.From(n-bars-1), op, nil)
			if err != nil {
				t.Errorf("%s: an error on its %d bars, none on the whole history: %v", op, bars+1, err)
				continue
			}
			scale := 1.0
			for i := n - checked - 10; i < n; i++ {
				if v := math.Abs(a[i]); v > scale && !math.IsInf(v, 0) {
					scale = v
				}
			}
			for j := 1; j <= checked; j++ {
				x, y := a[n-j], b[len(b)-j]
				if math.IsNaN(x) && math.IsNaN(y) {
					continue
				}
				if math.IsNaN(x) != math.IsNaN(y) || math.Abs(x-y) > 1e-9*scale {
					t.Errorf("%s: %d bars back it is %v on its %d bars, %v on the whole history", op, j-1, y, bars+1, x)
					break
				}
			}
			counts["checked"]++
		}
	}
	t.Logf("last %d bars, operands: %v", checked, counts)
	if counts["checked"] < 1000 {
		t.Errorf("only %d operands checked", counts["checked"])
	}
}

// A whole function needs every bar, and so does anything that reads it.
func TestWholeFunctionsNeedEveryBar(t *testing.T) {
	for _, cond := range []string{
		"obv() > 0", "sma(20, input=obv()) > 0", "supertrend(10, 3) > Close", "bars_since(crossover(ema(10), ema(50))) < 5",
		"Close > sar()_weekly", "kama(21) > 0", "ma_distance_pct(20, ma_type='VIDYA') < 2", "ind_response_pctile(rsi(14), 500) < 20",
		"not_a_function(14) > 0", "this doesn't parse",
	} {
		need := RequiredBars([]string{cond}, "daily", 0)
		all := false
		for _, b := range need {
			all = all || b == AllBars
		}
		if !all {
			t.Errorf("%s: %v, want every bar somewhere", cond, need)
		}
	}
}

func TestRequiredBarsAddUp(t *testing.T) {
	rsi := wilderBars(14)
	cases := []struct {
		cond    string
		primary string
		span    int
		want    map[string]int
	}{
		{"Close > 100", "daily", 0, map[string]int{"daily": 0}},
		{"Close[-3] > 100", "daily", 0, map[string]int{"daily": 2}},
		{"sma(20) > 0", "daily", 0, map[string]int{"daily": 21}},
		{"sma(20)[-5] > 0", "daily", 10, map[string]int{"daily": 21 + 4 + 10}},
		{"rsi(14) < 30", "hourly", 0, map[string]int{"hourly": rsi}},
		{"sma(20, input=rsi(14)) < 30", "daily", 0, map[string]int{"daily": 21 + rsi}},
		{"Close > sma(20)_weekly", "daily", 0, map[string]int{"daily": 0, "weekly": 21 + 2}},
		{"Close > sma(20)_weekly[-3]", "daily", 0, map[string]int{"daily": 2, "weekly": 21 + 2 + 2}},
		{"sma(10)_daily > 0", "hourly", 0, map[string]int{"hourly": 0, "daily": 11 + 2}},
		{"Close_hourly > 0", "daily", 4, map[string]int{"daily": 4, "hourly": 4*10 + 2}},
		{"Close > sma(20) and rsi(14) < 30", "daily", 0, map[string]int{"daily": rsi}},
	}
	for _, c := range cases {
		got := RequiredBars([]string{c.cond}, c.primary, c.span)
		if len(got) != len(c.want) {
			t.Errorf("%s: %v, want %v", c.cond, got, c.want)
			continue
		}
		for tf, b := range c.want {
			if got[tf] != b {
				t.Errorf("%s: %v, want %v", c.cond, got, c.want)
				break
			}
		}
	}
}

func wilderBars(n int) int {
	_, b, _ := indicator.Start("rsi", map[string]interface{}{"timeperiod": n})
	return b
}

// The classes in reit-viz/shared/indicatorCatalog.json are the rules' (at each function's defaults): one list says
// how every function's start counts, for both sides.
func TestStartClassesAreTheList(t *testing.T) {
	raw, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat struct {
		Entries []struct {
			ID      string            `json:"id"`
			Engine  []string          `json:"engine"`
			Start   string            `json:"start"`
			StartOf map[string]string `json:"startOf"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatal(err)
	}
	var wrong []string
	for _, e := range cat.Entries {
		if len(e.Engine) == 0 {
			if e.Start != "" || len(e.StartOf) > 0 {
				t.Errorf("%s has no engine function but says how its start counts", e.ID)
			}
			continue
		}
		for fn := range e.StartOf {
			if !contains(e.Engine, fn) {
				t.Errorf("%s: startOf names %s, which isn't one of its engine functions", e.ID, fn)
			}
		}
		for _, fn := range e.Engine {
			want := e.Start
			if s, ok := e.StartOf[fn]; ok {
				want = s
			}
			class, _, ok := indicator.Start(fn, nil)
			if !ok {
				continue // TestEveryFunctionHasAStart says so
			}
			if string(class) != want {
				wrong = append(wrong, fn+": the list says "+strconvQuote(want)+", its rule "+string(class))
			}
		}
	}
	sort.Strings(wrong)
	if len(wrong) > 0 {
		t.Errorf("reit-viz/shared/indicatorCatalog.json's start (or startOf) differs from the rules (indicator/start.go):\n  %s",
			strings.Join(wrong, "\n  "))
	}
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func strconvQuote(s string) string {
	if s == "" {
		return "nothing"
	}
	return `"` + s + `"`
}

// The Charts side: for every expression the list calls `same`, the engine on only the bars RequiredBars loads gives,
// on the last bars, the number Charts draws from the first bar (testdata/indicator_parity.json, from Charts' own
// code, on 900-bar histories and the 1,200-bar cent-priced set). An expression that needs more bars than they hold, or every bar, is the parity test's.
func TestRequiredBarsGiveWhatChartsDraws(t *testing.T) {
	const last = 5
	raw, err := os.ReadFile("testdata/indicator_parity.json")
	if err != nil {
		t.Fatal(err)
	}
	var f indicatorParity
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	_, data := loadVizParity(t)
	// The pair and the cent-priced set, in the fixture's order; the weekly set is too short to load less than all of it.
	for _, ps := range []paritySeries{f.Ratio, f.Ticks} {
		d := &indicator.OHLCV{Dates: ps.Dates}
		for _, b := range ps.Bars {
			d.Open, d.High, d.Low = append(d.Open, b[0]), append(d.High, b[1]), append(d.Low, b[2])
			d.Close, d.Volume = append(d.Close, b[3]), append(d.Volume, b[4])
		}
		data = append(data, d)
	}

	rawCat, err := os.ReadFile("../../reit-viz/shared/indicatorCatalog.json")
	if err != nil {
		t.Fatal(err)
	}
	var cat indicatorCatalog
	if err := json.Unmarshal(rawCat, &cat); err != nil {
		t.Fatal(err)
	}
	same := map[string]bool{}
	for _, e := range cat.Entries {
		same[e.ID] = e.Status == "same"
	}
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	counts := map[string]int{}
	for _, c := range f.Cases {
		if !same[c.ID] {
			continue
		}
		op, err := ParseOperand(c.Expression + "[-1]")
		if err != nil {
			t.Fatalf("%s: %v", c.Expression, err)
		}
		need := map[string]int{}
		walkReach(op, "daily", last-1, need)
		for i, d := range data {
			n := d.Len()
			if need["daily"] >= AllBars {
				counts["every bar"]++
				continue
			}
			if need["daily"]+1 > n-50 {
				counts["longer than the history"]++
				continue
			}
			got, err := ev.ComputeOperandSeries(d.From(n-need["daily"]-1), op, nil)
			if err != nil {
				t.Errorf("%s on series %d: an error on its %d bars: %v", c.Expression, i, need["daily"]+1, err)
				continue
			}
			want := c.Values[i]
			for k := 1; k <= last; k++ {
				w, g := want[len(want)-k], got[len(got)-k]
				if w == nil {
					continue
				}
				if !parityClose(g, *w, 1e-6) {
					t.Errorf("%s on series %d, %d bars from the end: %v on its %d bars, Charts draws %v from the first bar",
						c.Expression, i, k-1, g, need["daily"]+1, *w)
					break
				}
			}
			counts["checked"]++
		}
	}
	t.Logf("cases × series: %v", counts)
	if counts["checked"] < 300 {
		t.Errorf("only %d checked", counts["checked"])
	}
}
