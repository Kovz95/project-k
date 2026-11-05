package expr

import (
	"math"
	"testing"

	"stockalert/indicator"
)

// TestConvergeFamilyResolves parses and evaluates every shape the UI will emit
// for the convergence family (keyword + positional, nested indicators,
// columns, constants, inside bars_since) against the real registry.
func TestConvergeFamilyResolves(t *testing.T) {
	data := testOHLCV(400)
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	exprs := []string{
		"gap(Close, sma(200))[-1] < 0",
		"gap_pct(Close, sma(200))[-1] > -5",
		"converging(Close, sma(200), 3)[-1] == 1",
		"bars_to_cross(Close, sma(200), 3)[-1] <= 5",
		"bars_to_cross(Close, sma(200), 3)[-1] <= 5 and gap_pct(Close, sma(200))[-1] < 0",
		"bars_to_cross(macd_line(12, 26, 9), macd_signal(12, 26, 9), 3)[-1] <= 3 and gap(macd_line(12, 26, 9), macd_signal(12, 26, 9))[-1] < 0",
		"bars_to_cross(rsi(14), 30, 3)[-1] <= 4 and gap(rsi(14), 30)[-1] > 0",
		"converging(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6), 3)[-1] == 1",
		"bars_since(converging(Close, ema(50), 3))[-1] < 5",
		"bars_to_cross(macd_sr_line(fast=12, slow=26, signal=9, lookback=6, ma_type='SMA'), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6, ma_type='SMA'), 3)[-1] <= 3 and gap(macd_sr_line(fast=12, slow=26, signal=9, lookback=6, ma_type='SMA'), macd_sr_signal(fast=12, slow=26, signal=9, lookback=6, ma_type='SMA'))[-1] < 0",
		"bars_to_cross(Close, macd_sr_resistance(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 5 and gap(Close, macd_sr_resistance(fast=12, slow=26, signal=9, lookback=6))[-1] < 0",
		// Tier B presets
		"bars_to_cross(ichimoku_conversion(periods=9), ichimoku_base(periods=26), 3)[-1] <= 5 and gap(ichimoku_conversion(periods=9), ichimoku_base(periods=26))[-1] < 0",
		"bars_to_cross(Close, ichimoku_base(periods=26), 3)[-1] <= 5 and gap(Close, ichimoku_base(periods=26))[-1] > 0",
		"bars_to_cross(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True), 3)[-1] <= 5 and gap(Close, supertrend_line(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True))[-1] < 0",
		"bars_to_cross(Close, sar(0.02, 0.2), 3)[-1] <= 5 and gap(Close, sar(0.02, 0.2))[-1] > 0",
		"bars_to_cross(stoch_k(5, 3, 3), stoch_d(5, 3, 3), 3)[-1] <= 5 and gap(stoch_k(5, 3, 3), stoch_d(5, 3, 3))[-1] < 0",
		"bars_to_cross(fisher(9), fisher(9, type='trigger'), 3)[-1] <= 5 and gap(fisher(9), fisher(9, type='trigger'))[-1] > 0",
		"bars_to_cross(Close, 100, 3)[-1] >= 0",
		"gap_pct(Close, sma(200))[-1] >= -2 and gap_pct(Close, sma(200))[-1] <= 2",
		"relative_gap(Close, sma(200), 3)[-1] <= 0.2 and gap(Close, sma(200))[-1] < 0",
		"relative_gap(rsi(14), 30, 3)[-1] <= 0.2",
		"relative_gap(fisher(9), fisher(9, type='trigger'), 3)[-1] <= 0.2",
		"relative_gap(Close, macd_sr_support(fast=12, slow=26, signal=9, lookback=6), 3)[-1] <= 0.2",
		"(Close[-1] > donchian_upper(20, 1)[-1]) and (Close[-2] <= donchian_upper(20, 1)[-2])",
	}
	for _, e := range exprs {
		if _, err := eval.EvalCondition(data, e, nil); err != nil {
			t.Fatalf("%s: %v", e, err)
		}
	}
}

func TestConvergePositionalRemap(t *testing.T) {
	op, err := ParseOperand("bars_to_cross(Close, sma(200), 4)[-1]")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := op.Params["a"]; !ok {
		t.Fatalf("a missing: %v", op.Params)
	}
	if _, ok := op.Params["b"].(*Operand); !ok {
		t.Fatalf("b should be a nested operand: %v", op.Params)
	}
	if l := op.Params["length"]; l != 4 && l != 4.0 {
		t.Fatalf("length = %v (%T), want 4", l, l)
	}
	for _, k := range []string{"period", "_pos_1", "_pos_2"} {
		if _, ok := op.Params[k]; ok {
			t.Fatalf("positional key %s leaked", k)
		}
	}
	g, err := ParseOperand("gap_pct(Close, sma(200))[-1]")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := g.Params["a"]; !ok {
		t.Fatalf("gap_pct a missing: %v", g.Params)
	}
	if _, ok := g.Params["b"]; !ok {
		t.Fatalf("gap_pct b missing: %v", g.Params)
	}
}

func TestConvergeLinearExactThroughEvaluator(t *testing.T) {
	// Close = 100 − t vs the constant 90: the projection must equal 10 − t.
	n := 12
	data := testOHLCV(n)
	for i := 0; i < n; i++ {
		data.Close[i] = 100 - float64(i)
	}
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	op, _ := ParseOperand("bars_to_cross(Close, 90, 3)[-1]")
	series, err := eval.computeSeries(data, op, nil)
	if err != nil {
		t.Fatal(err)
	}
	for i := 3; i < 10; i++ {
		if math.Abs(series[i]-float64(10-i)) > 1e-9 {
			t.Fatalf("bar %d: %v want %d", i, series[i], 10-i)
		}
	}
}

func TestConvergePaneAndLabel(t *testing.T) {
	for _, name := range []string{"converging", "bars_to_cross"} {
		if pane, overlay := PaneFor(name); overlay || pane != "converge" {
			t.Fatalf("%s: pane=%s overlay=%v", name, pane, overlay)
		}
	}
	for _, name := range []string{"gap", "gap_pct"} {
		if pane, overlay := PaneFor(name); overlay || pane != "gap" {
			t.Fatalf("%s: pane=%s overlay=%v", name, pane, overlay)
		}
	}
	// Scanner column labels must carry both operands so two pairs never share a label.
	ops, _ := ExtractIndicatorOperands([]string{
		"bars_to_cross(Close, sma(200), 3)[-1] <= 5",
		"bars_to_cross(Close, sma(50), 3)[-1] <= 5",
		"gap_pct(Close, sma(200))[-1] < 0",
	})
	if len(ops) != 3 {
		t.Fatalf("want 3 distinct operands, got %d", len(ops))
	}
	labels := map[string]bool{}
	for _, op := range ops {
		labels[OperandLabel(op)] = true
	}
	for _, want := range []string{"bars_to_cross(Close, sma(200), 3)", "bars_to_cross(Close, sma(50), 3)", "gap_pct(Close, sma(200))"} {
		if !labels[want] {
			t.Fatalf("label %q missing; got %v", want, labels)
		}
	}
}

func TestRelativeGapPositionalRemap(t *testing.T) {
	op, err := ParseOperand("relative_gap(Close, sma(200), 4, 50)[-1]")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := op.Params["b"].(*Operand); !ok {
		t.Fatalf("b should be a nested operand: %v", op.Params)
	}
	if l := op.Params["length"]; l != 4 && l != 4.0 {
		t.Fatalf("length = %v (%T), want 4", l, l)
	}
	if v := op.Params["typical"]; v != 50 && v != 50.0 {
		t.Fatalf("typical = %v (%T), want 50", v, v)
	}
	for _, k := range []string{"period", "_pos_1", "_pos_2", "_pos_3"} {
		if _, ok := op.Params[k]; ok {
			t.Fatalf("%s left behind: %v", k, op.Params)
		}
	}
}
