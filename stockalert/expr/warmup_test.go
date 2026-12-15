package expr

import (
	"fmt"
	"math"
	"testing"

	"stockalert/indicator"
)

// A function fed a nested input that starts empty (an indicator's warm-up) runs from the input's first reading
// (callFromFirstReading). abs(Close[-15]) is the close 14 bars back, with no reading on the first 14 bars, so a
// function of it on the last bar is the same function of the close 14 bars back. Before, a function with a running
// sum (go-talib's WMA under HMA, LINEARREG, STDDEV, RSI) was NaN from the first empty bar to the end.
func TestNestedInputReadFromFirstReading(t *testing.T) {
	data := wavyOHLCV(300)
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	read := func(expr string, idx int) float64 {
		t.Helper()
		op, err := ParseOperand(expr)
		if err != nil {
			t.Fatalf("ParseOperand(%q): %v", expr, err)
		}
		s, err := eval.computeSeries(data, op, nil)
		if err != nil {
			t.Fatalf("computeSeries(%q): %v", expr, err)
		}
		return s[len(s)+idx]
	}
	// EMA, DEMA and TEMA aren't here: over a nested input they seed from its first value (nanAwareEWM), over a
	// price column from TA-Lib's SMA, so the two differ by design.
	for _, f := range []string{
		"hma(20, input=%s)", "wma(20, input=%s)", "linear_reg(timeperiod=14, input=%s)",
		"linear_reg_slope(timeperiod=14, input=%s)", "lsma(25, input=%s)", "stddev(timeperiod=20, input=%s)",
		"mom(10, input=%s)", "cmo(14, input=%s)", "roc(10, input=%s)", "rsi(14, input=%s)", "sma(20, input=%s)",
		"bbands(20, 2.0, input=%s, type='upper')",
	} {
		got := read(fmt.Sprintf(f, "abs(Close[-15])"), -1)
		want := read(fmt.Sprintf(f, "Close"), -15)
		if math.IsNaN(got) || math.IsNaN(want) || math.Abs(got-want) > 1e-9*math.Max(1, math.Abs(want)) {
			t.Errorf("%s: %g on the last bar, want %g (the same of the close, 14 bars back)", fmt.Sprintf(f, "abs(Close[-15])"), got, want)
		}
	}
	// And the warm-up of a warm-up: an HMA of the RSI has its first reading once both have warmed up.
	op, _ := ParseOperand("hma(20, input=rsi(14))")
	s, err := eval.computeSeries(data, op, nil)
	if err != nil {
		t.Fatal(err)
	}
	if first := indicator.LeadingNaN(s); first < 14+19 || first > 14+19+5 {
		t.Errorf("hma(20, input=rsi(14)): first reading on bar %d, want about %d", first, 14+19)
	}
	for i := indicator.LeadingNaN(s); i < len(s); i++ {
		if math.IsNaN(s[i]) {
			t.Fatalf("hma(20, input=rsi(14)): no reading on bar %d, after its first", i)
		}
	}
}

// A condition read on a warm-up bar has no reading, so it doesn't hold. Each of these held there before, against
// go-talib's 0 (or Donchian's 0.5): Close above a 0 band, a 0 Stochastic under 20. On 120 bars, [-k] is bar 120−k.
func TestWarmupBarHoldsNoCondition(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	data := wavyOHLCV(120)
	for _, c := range []string{
		"Close[-110] > bbands(20, 2.0, type='upper')[-110]",
		"Close[-115] > hma(20)[-115]",
		"stoch_k()[-117] < 20",
		"stoch_rsi_k()[-110] < 20",
		"macd_line(12, 26, 9)[-100] <= 0",
		"Close[-90] > ichimoku_cloud_top(conversion_periods=9, base_periods=26, span_b_periods=52, displacement=26, visual=True)[-90]",
		"donchian_position(20)[-110] < 0.6",
		"adx(14)[-110] < 20",
		"mfi(14)[-110] < 20",
	} {
		ok, err := eval.EvalCondition(data, c, nil)
		if err != nil {
			t.Errorf("%s: %v", c, err)
			continue
		}
		if ok {
			t.Errorf("%s holds, on a bar inside its warm-up", c)
		}
	}
}
