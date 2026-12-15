package expr

import (
	"math"
	"strings"
	"testing"

	"stockalert/indicator"
)

// Alert conditions Add Alert and the Scanner write that could never fire, or
// fired on something other than what they name
// (reit-viz/docs/indicator-set-parity-plan.md §2.5). Each test uses the text the
// UI writes (types.ts conditionEntryToExpressionRaw) and checks it against a plain
// equivalent bar by bar, on a series that moves both ways.

// wavyOHLCV is a deterministic random walk with swings: trends, reversals and
// ranges, so every condition here is true on some bars and false on others.
func wavyOHLCV(n int) *indicator.OHLCV {
	d := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n),
	}
	seed := uint64(20261215)
	next := func() float64 {
		seed = seed*6364136223846793005 + 1442695040888963407
		return float64(seed>>11)/float64(uint64(1)<<53) - 0.5
	}
	price := 100.0
	for i := 0; i < n; i++ {
		open := price
		price *= 1 + 0.012*math.Sin(float64(i)/11) + 0.03*next()
		hi := math.Max(open, price) * (1 + 0.01*math.Abs(next()))
		lo := math.Min(open, price) * (1 - 0.01*math.Abs(next()))
		d.Open[i], d.High[i], d.Low[i], d.Close[i] = open, hi, lo, price
		d.Volume[i] = 1e6 * (1 + next())
	}
	return d
}

func headOHLCV(d *indicator.OHLCV, k int) *indicator.OHLCV {
	return &indicator.OHLCV{Open: d.Open[:k], High: d.High[:k], Low: d.Low[:k], Close: d.Close[:k], Volume: d.Volume[:k]}
}

// sameOnEveryBar evaluates got and want on every prefix of data from bar `from`
// and fails where they differ or either errors. It returns how many bars want held.
func sameOnEveryBar(t *testing.T, data *indicator.OHLCV, from int, got, want string) int {
	t.Helper()
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	held, bad := 0, 0
	for k := from; k <= data.Len(); k++ {
		view := headOHLCV(data, k)
		g, err := eval.EvalCondition(view, got, nil)
		if err != nil {
			t.Fatalf("%s: %v", got, err)
		}
		w, err := eval.EvalCondition(view, want, nil)
		if err != nil {
			t.Fatalf("%s: %v", want, err)
		}
		if g != w {
			bad++
			if bad <= 3 {
				t.Errorf("bar %d: %q = %v, %q = %v", k-1, got, g, want, w)
			}
		}
		if w {
			held++
		}
	}
	if bad > 3 {
		t.Errorf("…and %d more bars differ", bad-3)
	}
	return held
}

func TestIchimokuLaggingSpanConditionsFire(t *testing.T) {
	data := wavyOHLCV(260)
	lag := "ichimoku_lagging(displacement=26, visual=True)"
	cases := []struct{ ui, plain string }{
		{lag + "[-1] > Close[-27]", "Close[-1] > Close[-27]"},
		{lag + "[-1] < Close[-27]", "Close[-1] < Close[-27]"},
		{"(" + lag + "[-1] > Close[-27]) and (" + lag + "[-2] <= Close[-28])", "(Close[-1] > Close[-27]) and (Close[-2] <= Close[-28])"},
		{"(" + lag + "[-1] < Close[-27]) and (" + lag + "[-2] >= Close[-28])", "(Close[-1] < Close[-27]) and (Close[-2] >= Close[-28])"},
	}
	for _, c := range cases {
		if held := sameOnEveryBar(t, data, 60, c.ui, c.plain); held == 0 {
			t.Errorf("%q never held on the test series: the test proves nothing", c.plain)
		}
	}
}

func TestPivotSRAbsConditionsEvaluate(t *testing.T) {
	data := wavyOHLCV(260)
	fn := "pivot_sr(left_bars=5, right_bars=5, proximity_threshold=1.0, buffer_percent=0.5)"
	cases := []struct {
		ui, plain string
		mustHold  bool
	}{
		{"abs(" + fn + "[-1]) == 1", "(" + fn + "[-1] == 1) or (" + fn + "[-1] == -1)", true},
		{"abs(" + fn + "[-1]) == 2", "(" + fn + "[-1] == 2) or (" + fn + "[-1] == -2)", false},
		// An index inside abs() is the bar it reads, not dropped.
		{"abs(change(Close, 1)[-2]) > 1", "(Close[-2] - Close[-3] > 1) or (Close[-2] - Close[-3] < -1)", true},
	}
	for _, c := range cases {
		if held := sameOnEveryBar(t, data, 40, c.ui, c.plain); c.mustHold && held == 0 {
			t.Errorf("%q never held on the test series: the test proves nothing", c.plain)
		}
	}
}

func TestTrendMagicAnyCrossEvaluates(t *testing.T) {
	data := wavyOHLCV(260)
	tm := "trend_magic(cci_period=20, atr_multiplier=1, atr_period=5)"
	ui := "((Close[-1] > " + tm + "[-1]) != (Close[-2] > " + tm + "[-2]))"
	plain := "(Close[-1] > " + tm + "[-1] and Close[-2] <= " + tm + "[-2]) or (Close[-1] <= " + tm + "[-1] and Close[-2] > " + tm + "[-2])"
	if held := sameOnEveryBar(t, data, 40, ui, plain); held == 0 {
		t.Error("Trend Magic never crossed on the test series: the test proves nothing")
	}
	// "==" between two comparisons: both sides agree.
	same := "((Close[-1] > " + tm + "[-1]) == (Close[-2] > " + tm + "[-2]))"
	agree := "(Close[-1] > " + tm + "[-1] and Close[-2] > " + tm + "[-2]) or (Close[-1] <= " + tm + "[-1] and Close[-2] <= " + tm + "[-2])"
	sameOnEveryBar(t, data, 40, same, agree)
}

func TestMAPositionalPeriodsAreKept(t *testing.T) {
	data := wavyOHLCV(300)
	cases := []struct{ positional, named, other string }{
		{"kama(20)", "kama(length=20)", "kama(length=21)"},
		{"frama(20)", "frama(length=20)", "frama(length=16)"},
		{"supertrend_line(10, 2)", "supertrend_line(10, multiplier=2)", "supertrend_line(10, multiplier=3)"},
		// Found by the indicator fixtures (indicator_parity_test.go): the MACD parts ran as 12/26/9.
		{"macd_line(8, 21, 5)", "macd_line(fast=8, slow=21, signal=5)", "macd_line(12, 26, 9)"},
		{"macd_signal(8, 21, 5)", "macd_signal(fast=8, slow=21, signal=5)", "macd_signal(12, 26, 9)"},
		{"macd_histogram(8, 21, 5)", "macd_histogram(fast=8, slow=21, signal=5)", "macd_histogram(12, 26, 9)"},
	}
	for _, c := range cases {
		sameOnEveryBar(t, data, 120, c.positional+"[-1] > Close[-1]", c.named+"[-1] > Close[-1]")
		eval := NewEvaluator(indicator.NewDefaultRegistry())
		got, err := eval.EvalCondition(data, c.positional+"[-1] == "+c.named+"[-1]", nil)
		if err != nil || !got {
			t.Errorf("%s ≠ %s on the last bar (err %v)", c.positional, c.named, err)
		}
		differs, err := eval.EvalCondition(data, c.positional+"[-1] != "+c.other+"[-1]", nil)
		if err != nil || !differs {
			t.Errorf("%s = %s: the settings don't reach it (err %v)", c.positional, c.other, err)
		}
	}
	// Add Alert's own form, with the leftover `df`, still works.
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	if ok, err := eval.EvalCondition(data, "KAMA(df, length=20, fast_end=0.666, slow_end=0.0645)[-1] == kama(length=20)[-1]", nil); err != nil || !ok {
		t.Errorf("KAMA(df, length=20) ≠ kama(length=20) (err %v)", err)
	}
	// The MA shortcuts write kama(N): a crossover of two KAMAs compares two different lines.
	if got := ExpandCatalogCondition("ma_crossover: 10 > 30 (KAMA)"); got != "" {
		if ok, err := eval.EvalCondition(data, "kama(10)[-1] != kama(30)[-1]", nil); err != nil || !ok {
			t.Errorf("kama(10) = kama(30): %s compares one line with itself (err %v)", got, err)
		}
	}
}

func TestRSIOverboughtShortcutKeepsItsPeriod(t *testing.T) {
	cases := map[string]string{
		"rsi_overbought: 75 (21)": "rsi(21)[-1] > 75",
		"rsi_overbought: 80":      "rsi(14)[-1] > 80",
		"rsi_oversold: 25 (7)":    "rsi(7)[-1] < 25",
	}
	for in, want := range cases {
		if got := ExpandCatalogCondition(in); got != want {
			t.Errorf("%q expands to %q, want %q", in, got, want)
		}
	}
}

func TestPriceNearMAMeasuresFromTheNamedMA(t *testing.T) {
	data := wavyOHLCV(300)
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	// Each MA as its own indicator draws it (the shortcut for "price above MA" writes these).
	named := map[string]string{
		"KAMA": "kama(length=20)", "FRAMA": "frama(length=20)", "T3": "t3(20)", "LSMA": "lsma(20)",
		"SLSMA": "slsma(20)", "VWMA": "vwma(20)", "EMA": "ema(20)", "HMA": "hma(20)",
	}
	for typ, ma := range named {
		near := ExpandCatalogCondition("price_near_ma: 20 within 1.5 (" + typ + ")")
		if !strings.Contains(near, "ma_distance_pct") {
			t.Fatalf("price_near_ma (%s) expands to %q", typ, near)
		}
		// |Close − MA| / MA < 1.5%, written out.
		plain := "(Close[-1] - " + ma + "[-1] < " + ma + "[-1] * 0.015) and (" + ma + "[-1] - Close[-1] < " + ma + "[-1] * 0.015)"
		if held := sameOnEveryBar(t, data, 120, near, plain); held == 0 {
			t.Errorf("price near the %s never held on the test series: the test proves nothing", typ)
		}
	}
	// A type it can't compute is an error, never a silent HMA.
	if _, err := eval.EvalCondition(data, "ma_distance_pct(20, ma_type='NOPE')[-1] < 2", nil); err == nil {
		t.Error("ma_distance_pct with an unknown ma_type evaluated instead of refusing")
	}
	if _, err := eval.EvalCondition(data, "harsi_ma(9, ma_type='FRAMA')[-1] > 0", nil); err == nil {
		t.Error("harsi_ma with FRAMA (which needs highs and lows) evaluated instead of refusing")
	}
}
