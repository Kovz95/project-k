package expr

import (
	"testing"

	"stockalert/indicator"
)

// TestTransformAndTier3Resolve parses and evaluates a condition for every new
// transform and Tier-3 indicator against the real registry, exercising
// parse → positional remap → nested-operand resolution → evaluate. A missing
// registration, dropped param, or panic surfaces here.
func TestTransformAndTier3Resolve(t *testing.T) {
	data := testOHLCV(300)
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	exprs := []string{
		// Crossover family (nested indicators, constants, two series)
		"crossover(rsi(14), 30)[-1] > 0",
		"crossunder(rsi(14), 70)[-1] > 0",
		"cross(ema(10), ema(50))[-1] > 0",
		"crossover(Close, sma(50))[-1] > 0",
		// Direction / change
		"rising(obv(), 3)[-1] > 0",
		"falling(rsi(14), 2)[-1] > 0",
		"change(rsi(14), 5)[-1] > -100",
		"rising(Close, 1)[-1] > 0",
		// Rolling extremes / slope
		"highest(rsi(14), 50)[-1] > 0",
		"lowest(rsi(14), 50)[-1] < 100",
		"slope(ema(20), 10)[-1] > -100",
		"highest(Close, 20)[-1] > 0",
		// Event counting (compose over a boolean transform / spread)
		"bars_since(crossover(rsi(14), 30))[-1] >= 0",
		"streak(rising(Close, 1))[-1] >= 0",
		"bars_since(cross(ema(10), ema(50)))[-1] >= 0",
		// Tier-3 base indicators
		"coppock(10, 14, 11)[-1] > -1000",
		"elder_bull(13)[-1] > -100000",
		"elder_bear(13)[-1] > -100000",
		"klinger(34, 55)[-1] > -1e18",
		"klinger_signal(34, 55, 13)[-1] > -1e18",
		"hist_vol(20)[-1] >= 0",
		"hist_vol(20, 252)[-1] >= 0",
		"squeeze_on(20, 20)[-1] >= 0",
		"squeeze_off(20)[-1] >= 0",
		"squeeze_momentum(20)[-1] > -1e18",
	}

	for _, e := range exprs {
		if _, err := eval.EvalCondition(data, e, nil); err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", e, err)
		}
	}
}

// TestArithmeticSemantics verifies the infix arithmetic layer: operator
// precedence, grouping, division, negative literals, and arithmetic over real
// indicator operands. Data is a steady uptrend (Close = base+1, Open = base).
func TestArithmeticSemantics(t *testing.T) {
	data := testOHLCV(250)
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	cases := []struct {
		expr string
		want bool
	}{
		// Column spreads: Close-Open == 1, High-Low == 3.
		{"Close[-1] - Open[-1] > 0", true},
		{"Close[-1] - Open[-1] < 0", false},
		{"High[-1] - Low[-1] > 2", true},
		{"High[-1] - Low[-1] < 2", false},
		// Ratio.
		{"Close[-1] / Open[-1] > 1", true},
		// Precedence: 2 + 3*4 == 14.
		{"2 + 3 * 4 > 13", true},
		{"2 + 3 * 4 < 15", true},
		{"2 + 3 * 4 > 14", false},
		// Grouping: (2+3)*4 == 20.
		{"(2 + 3) * 4 > 19", true},
		{"(2 + 3) * 4 > 21", false},
		// Negative literal after an operator.
		{"5 * -1 < 0", true},
		// Arithmetic over indicators (fast MA above slow MA in an uptrend).
		{"sma(20)[-1] - sma(50)[-1] > 0", true},
		{"Close[-1] - ema(20)[-1] > 0", true},
		// Division by zero → NaN → comparison false (never panics).
		{"Close[-1] / (Open[-1] - Open[-1]) > 0", false},
	}

	for _, c := range cases {
		got, err := eval.EvalCondition(data, c.expr, nil)
		if err != nil {
			t.Errorf("EvalCondition(%q) errored: %v", c.expr, err)
			continue
		}
		if got != c.want {
			t.Errorf("EvalCondition(%q) = %v, want %v", c.expr, got, c.want)
		}
	}
}

// TestArithmeticTokenize checks that arithmetic operators tokenize without
// colliding with negative-number and bracket-index handling.
func TestArithmeticTokenize(t *testing.T) {
	cases := []string{
		"close[-1] - sma(20)[-1]",
		"high[-1]-low[-1]",
		"2+3*4",
		"(2+3)*4",
		"sma(20)[-1] * -1",
	}
	for _, c := range cases {
		if _, err := Tokenize(c); err != nil {
			t.Errorf("Tokenize(%q) errored: %v", c, err)
		}
	}
}
