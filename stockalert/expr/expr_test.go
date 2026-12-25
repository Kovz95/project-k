package expr

import (
	"math"
	"testing"
	"time"

	"stockalert/indicator"
)

// testOHLCV creates sample OHLCV data for testing.
func testOHLCV(n int) *indicator.OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)

	for i := 0; i < n; i++ {
		base := 100.0 + float64(i)*0.5
		open[i] = base
		high[i] = base + 2.0
		low[i] = base - 1.0
		close[i] = base + 1.0
		volume[i] = 1000000 + float64(i)*10000
	}
	return &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

// =============================================================================
// Tokenizer Tests
// =============================================================================

func TestTokenizeSimple(t *testing.T) {
	tokens, err := Tokenize("Close[-1]")
	if err != nil {
		t.Fatal(err)
	}
	// Close [ -1 ] EOF
	expected := []TokenType{TokenIdent, TokenLBracket, TokenNumber, TokenRBracket, TokenEOF}
	if len(tokens) != len(expected) {
		t.Fatalf("expected %d tokens, got %d: %v", len(expected), len(tokens), tokens)
	}
	for i, tt := range expected {
		if tokens[i].Type != tt {
			t.Errorf("token %d: expected type %d, got %d (%q)", i, tt, tokens[i].Type, tokens[i].Value)
		}
	}
}

func TestTokenizeComparison(t *testing.T) {
	tokens, err := Tokenize("rsi(14)[-1] < 30")
	if err != nil {
		t.Fatal(err)
	}
	// rsi ( 14 ) [ -1 ] < 30 EOF = 10 tokens
	if len(tokens) != 10 {
		t.Fatalf("expected 10 tokens, got %d: %v", len(tokens), tokens)
	}
	if tokens[8].Type != TokenNumber || tokens[8].Value != "30" {
		t.Errorf("expected number 30, got %v", tokens[8])
	}
}

func TestTokenizeKwargs(t *testing.T) {
	tokens, err := Tokenize("EWO(sma1_length=5, sma2_length=35)[-1]")
	if err != nil {
		t.Fatal(err)
	}
	// Should have: EWO ( sma1_length = 5 , sma2_length = 35 ) [ -1 ] EOF
	if len(tokens) < 10 {
		t.Fatalf("expected at least 10 tokens, got %d: %v", len(tokens), tokens)
	}
}

func TestTokenizeOperators(t *testing.T) {
	tests := []struct {
		input string
		op    string
	}{
		{"a > b", ">"},
		{"a < b", "<"},
		{"a >= b", ">="},
		{"a <= b", "<="},
		{"a == b", "=="},
		{"a != b", "!="},
	}
	for _, tt := range tests {
		tokens, err := Tokenize(tt.input)
		if err != nil {
			t.Errorf("%q: %v", tt.input, err)
			continue
		}
		found := false
		for _, tok := range tokens {
			if tok.Type == TokenOp && tok.Value == tt.op {
				found = true
				break
			}
		}
		if !found {
			t.Errorf("%q: did not find operator %q in tokens %v", tt.input, tt.op, tokens)
		}
	}
}

func TestTokenizeQuotedString(t *testing.T) {
	tokens, err := Tokenize("BBANDS(20, 2.0, type='upper')")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, tok := range tokens {
		if tok.Type == TokenString && tok.Value == "upper" {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected to find string token 'upper', got: %v", tokens)
	}
}

// =============================================================================
// Parser Tests - ParseOperand
// =============================================================================

func TestParseOperandNumeric(t *testing.T) {
	tests := []struct {
		input string
		num   float64
	}{
		{"150", 150},
		{"-2.5", -2.5},
		{"0", 0},
		{"3.14", 3.14},
	}
	for _, tt := range tests {
		op, err := ParseOperand(tt.input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", tt.input, err)
			continue
		}
		if !op.IsNum {
			t.Errorf("ParseOperand(%q): expected IsNum=true", tt.input)
		}
		if op.Number != tt.num {
			t.Errorf("ParseOperand(%q): expected %f, got %f", tt.input, tt.num, op.Number)
		}
	}
}

// TestParseRollingStatPositional locks the positional-arg remap for the rolling
// stats and, crucially, the `median` alias — aliases resolve at eval time not
// parse time, so median(50) must be remapped here or the 50 is silently dropped.
func TestParseRollingStatPositional(t *testing.T) {
	for _, name := range []string{"rolling_median", "median", "skew", "kurtosis", "mad", "entropy"} {
		op, err := ParseOperand(name + "(50)")
		if err != nil {
			t.Fatalf("ParseOperand(%q): %v", name, err)
		}
		if _, ok := op.Params["timeperiod"]; !ok {
			t.Errorf("%s(50): positional 50 not remapped to timeperiod (params=%v)", name, op.Params)
		}
		if _, stale := op.Params["period"]; stale {
			t.Errorf("%s(50): stale 'period' key left in params", name)
		}
	}
}

func TestParseOperandColumn(t *testing.T) {
	tests := []struct {
		input     string
		indicator string
		specifier int
	}{
		{"Close", "close", -1},
		{"Close[-1]", "close", -1},
		{"Close[-2]", "close", -2},
		{"Open[-1]", "open", -1},
		{"High", "high", -1},
		{"Volume", "volume", -1},
	}
	for _, tt := range tests {
		op, err := ParseOperand(tt.input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", tt.input, err)
			continue
		}
		if op.IsNum {
			t.Errorf("ParseOperand(%q): expected IsNum=false", tt.input)
		}
		if op.Indicator != tt.indicator {
			t.Errorf("ParseOperand(%q): expected indicator %q, got %q", tt.input, tt.indicator, op.Indicator)
		}
		if op.Specifier != tt.specifier {
			t.Errorf("ParseOperand(%q): expected specifier %d, got %d", tt.input, tt.specifier, op.Specifier)
		}
	}
}

func TestParseOperandIndicator(t *testing.T) {
	tests := []struct {
		input     string
		indicator string
		specifier int
		paramKey  string
		paramVal  interface{}
	}{
		{"rsi(14)", "rsi", -1, "timeperiod", 14},
		{"rsi(14)[-1]", "rsi", -1, "timeperiod", 14},
		{"rsi(14)[-2]", "rsi", -2, "timeperiod", 14},
		{"sma(20)", "sma", -1, "timeperiod", 20},
		{"ema(50)[-1]", "ema", -1, "timeperiod", 50},
	}
	for _, tt := range tests {
		op, err := ParseOperand(tt.input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", tt.input, err)
			continue
		}
		if op.Indicator != tt.indicator {
			t.Errorf("ParseOperand(%q): expected indicator %q, got %q", tt.input, tt.indicator, op.Indicator)
		}
		if op.Specifier != tt.specifier {
			t.Errorf("ParseOperand(%q): expected specifier %d, got %d", tt.input, tt.specifier, op.Specifier)
		}
		if val, ok := op.Params[tt.paramKey]; !ok || val != tt.paramVal {
			t.Errorf("ParseOperand(%q): expected param %s=%v, got %v", tt.input, tt.paramKey, tt.paramVal, op.Params)
		}
	}
}

func TestParseOperandKwargs(t *testing.T) {
	op, err := ParseOperand("EWO(sma1_length=5, sma2_length=35)")
	if err != nil {
		t.Fatal(err)
	}
	if op.Indicator != "ewo" {
		t.Fatalf("expected indicator ewo, got %q", op.Indicator)
	}
	if v, ok := op.Params["sma1_length"]; !ok || v != 5 {
		t.Errorf("expected sma1_length=5, got %v", op.Params)
	}
	if v, ok := op.Params["sma2_length"]; !ok || v != 35 {
		t.Errorf("expected sma2_length=35, got %v", op.Params)
	}
}

func TestParseOperandMixedParams(t *testing.T) {
	op, err := ParseOperand("BBANDS(20, 2.0, type='upper')")
	if err != nil {
		t.Fatal(err)
	}
	if op.Indicator != "bbands" {
		t.Fatalf("expected indicator bbands, got %q", op.Indicator)
	}
	if v, ok := op.Params["timeperiod"]; !ok || v != 20 {
		t.Errorf("expected timeperiod=20, got %v", op.Params)
	}
	if v, ok := op.Params["std_dev"]; !ok || v != 2.0 {
		t.Errorf("expected std_dev=2.0, got %v", op.Params)
	}
	if v, ok := op.Params["type"]; !ok || v != "upper" {
		t.Errorf("expected type=upper, got %v", op.Params)
	}
}

func TestParseOperandMACD(t *testing.T) {
	op, err := ParseOperand("MACD(12, 26, 9)")
	if err != nil {
		t.Fatal(err)
	}
	if op.Indicator != "macd" {
		t.Fatalf("expected indicator macd, got %q", op.Indicator)
	}
	if v := op.Params["fast_period"]; v != 12 {
		t.Errorf("expected fast_period=12, got %v", v)
	}
	if v := op.Params["slow_period"]; v != 26 {
		t.Errorf("expected slow_period=26, got %v", v)
	}
	if v := op.Params["signal_period"]; v != 9 {
		t.Errorf("expected signal_period=9, got %v", v)
	}
}

func TestParseOperandSAR(t *testing.T) {
	op, err := ParseOperand("SAR(0.02, 0.2)")
	if err != nil {
		t.Fatal(err)
	}
	if op.Indicator != "sar" {
		t.Fatalf("expected indicator sar, got %q", op.Indicator)
	}
	if v := op.Params["acceleration"]; v != 0.02 {
		t.Errorf("expected acceleration=0.02, got %v", v)
	}
	if v := op.Params["max_acceleration"]; v != 0.2 {
		t.Errorf("expected max_acceleration=0.2, got %v", v)
	}
}

// =============================================================================
// Parser Tests - ParseCondition
// =============================================================================

func TestParseConditionSimple(t *testing.T) {
	tests := []struct {
		input string
		op    string
	}{
		{"Close[-1] > 150", ">"},
		{"rsi(14)[-1] < 30", "<"},
		{"Close[-1] >= sma(20)[-1]", ">="},
		{"Close[-1] <= 200", "<="},
		{"supertrend(10, 3.0)[-1] == 1", "=="},
		{"Close[-1] != 0", "!="},
	}
	for _, tt := range tests {
		comp, err := ParseCondition(tt.input)
		if err != nil {
			t.Errorf("ParseCondition(%q): %v", tt.input, err)
			continue
		}
		if comp.Op != tt.op {
			t.Errorf("ParseCondition(%q): expected op %q, got %q", tt.input, tt.op, comp.Op)
		}
		if comp.Left == nil || comp.Right == nil {
			t.Errorf("ParseCondition(%q): left or right is nil", tt.input)
		}
	}
}

func TestParseConditionRSI(t *testing.T) {
	comp, err := ParseCondition("rsi(14)[-1] < 30")
	if err != nil {
		t.Fatal(err)
	}
	if comp.Left.Indicator != "rsi" {
		t.Errorf("expected left indicator rsi, got %q", comp.Left.Indicator)
	}
	if comp.Left.Params["timeperiod"] != 14 {
		t.Errorf("expected left timeperiod=14, got %v", comp.Left.Params)
	}
	if comp.Right.Number != 30 {
		t.Errorf("expected right number 30, got %f", comp.Right.Number)
	}
}

// =============================================================================
// Evaluator Tests
// =============================================================================

func TestEvalConditionCloseGtValue(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Close[-1] should be 100 + 49*0.5 + 1 = 125.5
	// Test: Close[-1] > 100
	result, err := eval.EvalCondition(data, "Close[-1] > 100", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected Close[-1] > 100 to be true")
	}

	// Test: Close[-1] > 200
	result, err = eval.EvalCondition(data, "Close[-1] > 200", nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected Close[-1] > 200 to be false")
	}
}

func TestEvalConditionCloseLtValue(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	result, err := eval.EvalCondition(data, "Close[-1] < 200", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected Close[-1] < 200 to be true")
	}
}

func TestExpandCatalogCondition(t *testing.T) {
	tests := []struct {
		in   string
		want string
	}{
		// Price
		{"price_above: 0", "close[-1] > 0"},
		{"price_above: 150", "close[-1] > 150"},
		{"price_below: 200", "close[-1] < 200"},
		{"price_equals: 100", "close[-1] == 100"},
		// Moving average
		{"price_above_ma: 20 (SMA)", "close[-1] > sma(20)[-1]"},
		{"price_below_ma: 50 (EMA)", "close[-1] < ema(50)[-1]"},
		{"ma_crossover: 10 > 20", "sma(10)[-1] > sma(20)[-1]"},
		{"ma_crossover: 10 > 20 (SMA)", "sma(10)[-1] > sma(20)[-1]"},
		{"price_near_ma: 50 within 2", "ma_distance_pct(50, ma_type='SMA')[-1] < 2"},
		{"price_near_ma: 50 within 2.5 (EMA)", "ma_distance_pct(50, ma_type='EMA')[-1] < 2.5"},
		// RSI
		{"rsi_oversold: 30", "rsi(14)[-1] < 30"},
		{"rsi_overbought: 70", "rsi(14)[-1] > 70"},
		// MACD (no value)
		{"macd_bullish_crossover", "macd(12, 26, 9, type=line)[-1] > macd(12, 26, 9, type=signal)[-1]"},
		{"macd_histogram_positive", "macd(12, 26, 9, type=histogram)[-1] > 0"},
		// Bollinger
		{"price_above_upper_band", "close[-1] > bbands(20, 2.0, type='upper')[-1]"},
		{"price_below_lower_band", "close[-1] < bbands(20, 2.0, type='lower')[-1]"},
		// Volume
		{"volume_above_average: 1.5x", "volume_ratio(20)[-1] > 1.5"},
		{"volume_spike: 2x", "volume_ratio(20)[-1] > 2"},
		// Not catalog
		{"close[-1] > 0", ""},
		{"", ""},
		{"nonsense", ""},
	}
	for _, tt := range tests {
		got := ExpandCatalogCondition(tt.in)
		if got != tt.want {
			t.Errorf("ExpandCatalogCondition(%q) = %q, want %q", tt.in, got, tt.want)
		}
	}
}

func TestEvalConditionCatalogPriceAbove(t *testing.T) {
	data := testOHLCV(50) // Close[-1] = 125.5
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Catalog form "price_above: 0" should expand to close[-1] > 0 and match every ticker with positive close
	result, err := eval.EvalCondition(data, "price_above: 0", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected price_above: 0 (close 125.5) to be true")
	}

	result, err = eval.EvalCondition(data, "price_above: 200", nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected price_above: 200 (close 125.5) to be false")
	}
}

func TestEvalConditionCatalogMAAndBollinger(t *testing.T) {
	data := testOHLCV(100) // uptrend: close[-1] > sma(20)[-1] typically
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// price_above_ma: 20 (SMA) -> close > sma(20)
	result, err := eval.EvalCondition(data, "price_above_ma: 20 (SMA)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected price_above_ma: 20 (SMA) in uptrend to be true")
	}

	// price_below_lower_band: close < lower band (in strong uptrend usually false)
	result, err = eval.EvalCondition(data, "price_below_lower_band", nil)
	if err != nil {
		t.Fatal(err)
	}
	// Just ensure no error; result depends on data
	_ = result
}

func TestEvalConditionCatalogPriceCrossAboveMA(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Build data where close crosses above EMA(20) on the last bar:
	// bars 0..98 are flat below the EMA, bar 99 jumps above it.
	n := 100
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)
	for i := 0; i < n; i++ {
		open[i] = 90.0
		high[i] = 91.0
		low[i] = 89.0
		close[i] = 90.0
		volume[i] = 1000000
	}
	// Last bar jumps to 120 — well above any 20-period EMA of 90
	close[n-1] = 120.0
	high[n-1] = 121.0
	crossData := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}

	// price_cross_above_ma: 20 (EMA) — the exact condition the user reported
	result, err := eval.EvalCondition(crossData, "price_cross_above_ma: 20 (EMA)", nil)
	if err != nil {
		t.Fatalf("price_cross_above_ma: 20 (EMA) returned error: %v", err)
	}
	if !result {
		t.Fatal("expected price_cross_above_ma: 20 (EMA) to be true after cross-up")
	}

	// price_cross_below_ma: 20 (EMA) should be false in the same scenario
	result, err = eval.EvalCondition(crossData, "price_cross_below_ma: 20 (EMA)", nil)
	if err != nil {
		t.Fatalf("price_cross_below_ma: 20 (EMA) returned error: %v", err)
	}
	if result {
		t.Fatal("expected price_cross_below_ma: 20 (EMA) to be false after cross-up")
	}

	// Also verify SMA variant works
	_, err = eval.EvalCondition(crossData, "price_cross_above_ma: 20 (SMA)", nil)
	if err != nil {
		t.Fatalf("price_cross_above_ma: 20 (SMA) returned error: %v", err)
	}
}

func TestEvalConditionCatalogVolume(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// volume_above_average: 0.5x -> volume_ratio(20)[-1] > 0.5 (should be true for normal volume)
	result, err := eval.EvalCondition(data, "volume_above_average: 0.5x", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected volume_ratio > 0.5 for test data")
	}
}

func TestEvalConditionSMAComparison(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// In an uptrend, Close should be above SMA
	result, err := eval.EvalCondition(data, "Close[-1] > sma(10)[-1]", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected Close[-1] > sma(10)[-1] to be true in uptrend")
	}
}

func TestEvalConditionRSI(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// RSI in steady uptrend should be high (> 50)
	result, err := eval.EvalCondition(data, "rsi(14)[-1] > 50", nil)
	if err != nil {
		t.Fatal(err)
	}
	// In a monotonic uptrend, RSI should be very high
	if !result {
		t.Fatal("expected RSI > 50 in steady uptrend")
	}
}

func TestEvalConditionSupertrend(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Supertrend in uptrend should be 1
	result, err := eval.EvalCondition(data, "supertrend(10, 3.0)[-1] == 1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected supertrend == 1 in steady uptrend")
	}
}

func TestEvalConditionEWO(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// EWO with default params
	result, err := eval.EvalCondition(data, "EWO(sma1_length=5, sma2_length=35)[-1] > 0", nil)
	if err != nil {
		t.Fatal(err)
	}
	// In uptrend, fast SMA > slow SMA, so EWO > 0
	if !result {
		t.Fatal("expected EWO > 0 in uptrend")
	}
}

func TestEvalConditionBracketIndex(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Close[-1] should be greater than Close[-2] in uptrend
	result, err := eval.EvalCondition(data, "Close[-1] > Close[-2]", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected Close[-1] > Close[-2] in uptrend")
	}
}

func TestEvalConditionEquality(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Close[-1] != 0 should always be true for our test data
	result, err := eval.EvalCondition(data, "Close[-1] != 0", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected Close[-1] != 0")
	}
}

// =============================================================================
// EvalConditionList Tests
// =============================================================================

func TestEvalConditionListAND(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	conditions := []string{
		"Close[-1] > 100",
		"Close[-1] < 200",
	}

	result, err := eval.EvalConditionList(data, conditions, "AND", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected AND of two true conditions to be true")
	}
}

func TestEvalConditionListOR(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	conditions := []string{
		"Close[-1] > 200", // false
		"Close[-1] < 200", // true
	}

	result, err := eval.EvalConditionList(data, conditions, "OR", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected OR with one true condition to be true")
	}
}

func TestEvalConditionListDiag(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// One valid (true) condition plus one that errors (unknown indicator). The
	// broken condition must not change firing behavior — it evaluates to false
	// and combines normally — but must surface a diagnostic.
	conditions := []string{
		"Close[-1] < 200",             // true
		"totallybogusind(14)[-1] > 0", // errors -> false + diagnostic
	}

	// OR still fires on the valid condition despite the broken one.
	result, diags, err := eval.EvalConditionListDiag(data, conditions, "OR", nil)
	if err != nil {
		t.Fatalf("unexpected hard error: %v", err)
	}
	if !result {
		t.Fatal("expected OR to be true (valid condition true) despite a broken condition")
	}
	if len(diags) != 1 {
		t.Fatalf("expected exactly 1 diagnostic, got %d: %v", len(diags), diags)
	}

	// AND is false (broken condition is false), same as before — and still reports the diagnostic.
	result, diags, err = eval.EvalConditionListDiag(data, conditions, "AND", nil)
	if err != nil {
		t.Fatalf("unexpected hard error: %v", err)
	}
	if result {
		t.Fatal("expected AND to be false when one condition is broken/false")
	}
	if len(diags) != 1 {
		t.Fatalf("expected 1 diagnostic for AND, got %d: %v", len(diags), diags)
	}

	// The EvalConditionList wrapper preserves firing behavior and hides diagnostics.
	if r, err := eval.EvalConditionList(data, conditions, "OR", nil); err != nil || !r {
		t.Fatalf("wrapper mismatch: r=%v err=%v", r, err)
	}
}

func TestEvalConditionListComplex(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	conditions := []string{
		"Close[-1] > 100", // true (condition 1)
		"Close[-1] > 200", // false (condition 2)
		"Close[-1] < 200", // true (condition 3)
	}

	// "1 AND (2 OR 3)" = true AND (false OR true) = true AND true = true
	result, err := eval.EvalConditionList(data, conditions, "1 AND (2 OR 3)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected '1 AND (2 OR 3)' to be true")
	}

	// "1 AND 2" = true AND false = false
	result, err = eval.EvalConditionList(data, conditions, "1 AND 2", nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected '1 AND 2' to be false")
	}
}

func TestEvalConditionListDefault(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Empty combination defaults to AND
	conditions := []string{
		"Close[-1] > 100",
		"Close[-1] < 200",
	}

	result, err := eval.EvalConditionList(data, conditions, "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected default (AND) to be true")
	}

	// Combination "1" should also default to AND
	result, err = eval.EvalConditionList(data, conditions, "1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected combination '1' (AND) to be true")
	}
}

// =============================================================================
// Boolean Expression Tests
// =============================================================================

func TestParseBoolExpr(t *testing.T) {
	tests := []struct {
		expr   string
		result bool
	}{
		{"true", true},
		{"false", false},
		{"true AND true", true},
		{"true AND false", false},
		{"true OR false", true},
		{"false OR false", false},
		{"NOT false", true},
		{"NOT true", false},
		{"(true OR false) AND true", true},
		{"true AND (false OR true)", true},
		{"(true AND false) OR true", true},
		{"NOT (true AND false)", true},
	}
	for _, tt := range tests {
		result, err := parseBoolExpr(tt.expr)
		if err != nil {
			t.Errorf("parseBoolExpr(%q): %v", tt.expr, err)
			continue
		}
		if result != tt.result {
			t.Errorf("parseBoolExpr(%q): expected %v, got %v", tt.expr, tt.result, result)
		}
	}
}

// =============================================================================
// Pipe and Ampersand Operator Tests
// =============================================================================

func TestSplitOnBoolKeywordPipe(t *testing.T) {
	tests := []struct {
		input string
		op    string
		left  string
		right string
	}{
		// "|" should behave like " or "
		{
			"Close[-1] > 100 | Close[-1] < 50",
			"or", "Close[-1] > 100", "Close[-1] < 50",
		},
		// "&" should behave like " and "
		{
			"Close[-1] > 100 & Close[-1] < 200",
			"and", "Close[-1] > 100", "Close[-1] < 200",
		},
		// Pipe with parenthesized sub-expressions
		{
			"(Close[-1] > 100) | (Close[-1] < 50)",
			"or", "Close[-1] > 100", "Close[-1] < 50",
		},
		// Ampersand with parenthesized sub-expressions
		{
			"(Close[-1] > 100) & (Close[-1] < 200)",
			"and", "Close[-1] > 100", "Close[-1] < 200",
		},
		// Pipe inside parens should NOT be split (depth > 0)
		{
			"(Close[-1] > 100 | Close[-1] < 50)",
			"", "", "",
		},
		// " or " keyword still works
		{
			"Close[-1] > 100 or Close[-1] < 50",
			"or", "Close[-1] > 100", "Close[-1] < 50",
		},
		// " and " keyword still works
		{
			"Close[-1] > 100 and Close[-1] < 200",
			"and", "Close[-1] > 100", "Close[-1] < 200",
		},
	}
	for _, tt := range tests {
		op, left, right := splitOnBoolKeyword(tt.input)
		if op != tt.op {
			t.Errorf("splitOnBoolKeyword(%q): op = %q, want %q", tt.input, op, tt.op)
		}
		if left != tt.left {
			t.Errorf("splitOnBoolKeyword(%q): left = %q, want %q", tt.input, left, tt.left)
		}
		if right != tt.right {
			t.Errorf("splitOnBoolKeyword(%q): right = %q, want %q", tt.input, right, tt.right)
		}
	}
}

func TestEvalConditionPipeOperator(t *testing.T) {
	data := testOHLCV(50) // Close[-1] = 125.5
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// true | false = true
	result, err := eval.EvalCondition(data, "(Close[-1] > 100) | (Close[-1] > 200)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected (true | false) to be true")
	}

	// false | false = false
	result, err = eval.EvalCondition(data, "(Close[-1] > 200) | (Close[-1] > 300)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected (false | false) to be false")
	}
}

func TestEvalConditionAmpersandOperator(t *testing.T) {
	data := testOHLCV(50) // Close[-1] = 125.5
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// true & true = true
	result, err := eval.EvalCondition(data, "(Close[-1] > 100) & (Close[-1] < 200)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result {
		t.Fatal("expected (true & true) to be true")
	}

	// true & false = false
	result, err = eval.EvalCondition(data, "(Close[-1] > 100) & (Close[-1] > 200)", nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected (true & false) to be false")
	}
}

func TestEvalConditionMixedAndPipe(t *testing.T) {
	data := testOHLCV(100) // Close[-1] = 150.5
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Standard boolean precedence: AND binds tighter than OR.
	// (A and B) | (C and D)
	// splitOnBoolKeyword splits on the rightmost top-level OR first (lowest precedence),
	// so the parse tree is: (A and B) OR (C and D).

	// Case 1: (true and true) | (false and false) = true
	cond := "(Close[-1] > 100) and (Close[-1] < 200) | (Close[-1] > 300) and (Close[-1] < 50)"
	result, err := eval.EvalCondition(data, cond, nil)
	if err != nil {
		t.Fatal(err)
	}
	// Left of "|": (Close[-1] > 100) and (Close[-1] < 200) = true and true = true
	// Right of "|": (Close[-1] > 300) and (Close[-1] < 50) = false and false = false
	// Overall: true | false = true
	if !result {
		t.Fatal("expected (true and true) | (false and false) to be true")
	}

	// Case 2: (false and true) | (false and true) = false
	cond2 := "(Close[-1] > 200) and (Close[-1] < 200) | (Close[-1] > 300) and (Close[-1] < 200)"
	result2, err := eval.EvalCondition(data, cond2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if result2 {
		t.Fatal("expected (false and true) | (false and true) to be false")
	}

	// Case 3: (false and false) | (true and true) = true
	cond3 := "(Close[-1] > 300) and (Close[-1] < 50) | (Close[-1] > 100) and (Close[-1] < 200)"
	result3, err := eval.EvalCondition(data, cond3, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result3 {
		t.Fatal("expected (false and false) | (true and true) to be true")
	}
}

func TestEvalConditionChainedAnd(t *testing.T) {
	data := testOHLCV(100) // Close[-1] = 150.5
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// (true and true) and (false and false) = false
	// The inner ANDs are at depth > 0 (inside parens), so only the middle AND
	// is found at depth 0. Both groups are evaluated correctly.
	cond := "(Close[-1] > 100 and Close[-1] < 200) and (Close[-1] > 300 and Close[-1] < 50)"
	result, err := eval.EvalCondition(data, cond, nil)
	if err != nil {
		t.Fatal(err)
	}
	if result {
		t.Fatal("expected (true and true) and (false and false) to be false")
	}

	// (true and true) and (true and true) = true
	cond2 := "(Close[-1] > 100 and Close[-1] < 200) and (Close[-1] > 140 and Close[-1] < 160)"
	result2, err := eval.EvalCondition(data, cond2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !result2 {
		t.Fatal("expected (true and true) and (true and true) to be true")
	}
}

func TestEvalConditionEWOWithPipe(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	cond := "(ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] > 0) and (ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] <= 0) | (ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] < 0) and (ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] >= 0)"

	// Helper to compute EWO and print last few values for diagnostics.
	dumpEWO := func(label string, data *indicator.OHLCV) {
		ewo, err := indicator.EWO(data, map[string]interface{}{
			"sma1_length": 5,
			"sma2_length": 35,
			"source":      "Close",
			"use_percent": true,
		})
		if err != nil {
			t.Fatalf("%s: EWO error: %v", label, err)
		}
		n := len(ewo)
		t.Logf("%s: EWO[-3]=%.6f  EWO[-2]=%.6f  EWO[-1]=%.6f", label, ewo[n-3], ewo[n-2], ewo[n-1])
	}

	// --- Scenario 1: Steady uptrend (no zero crossing) -----------------------
	// SMA(5) > SMA(35) throughout → EWO always positive → condition must be FALSE.
	t.Run("uptrend_no_crossover", func(t *testing.T) {
		data := testOHLCV(100) // linearly rising: close = 101, 101.5, 102 ...
		dumpEWO("uptrend", data)
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if result {
			t.Fatal("expected false for steady uptrend (no zero crossing), got true")
		}
	})

	// --- Scenario 2: Steady downtrend (no zero crossing) ---------------------
	// SMA(5) < SMA(35) throughout → EWO always negative → condition must be FALSE.
	t.Run("downtrend_no_crossover", func(t *testing.T) {
		n := 100
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		for i := 0; i < n; i++ {
			base := 200.0 - float64(i)*0.5
			open[i] = base
			high[i] = base + 2.0
			low[i] = base - 1.0
			close[i] = base + 1.0
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
		dumpEWO("downtrend", data)
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if result {
			t.Fatal("expected false for steady downtrend (no zero crossing), got true")
		}
	})

	// --- Scenario 3: Crossover from negative to positive ---------------------
	// Price trends down for 70 bars then sharply up for 30 bars. The fast SMA(5)
	// should cross above SMA(35) near the end → EWO goes from negative to positive.
	t.Run("cross_above_zero", func(t *testing.T) {
		n := 100
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		// Downtrend for first 70 bars
		for i := 0; i < 70; i++ {
			base := 200.0 - float64(i)*1.0
			open[i] = base
			high[i] = base + 2.0
			low[i] = base - 1.0
			close[i] = base - 0.5
			volume[i] = 1000000
		}
		// Sharp uptrend for last 30 bars
		for i := 70; i < n; i++ {
			base := close[69] + float64(i-69)*3.0
			open[i] = base - 1.0
			high[i] = base + 2.0
			low[i] = base - 2.0
			close[i] = base
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
		dumpEWO("cross_above", data)
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		// This MAY or MAY NOT trigger depending on exact crossing location.
		// The key is that the logic is correct. Log the result.
		t.Logf("cross_above_zero result: %v", result)
	})

	// --- Scenario 4: Flat price (EWO ≈ 0, no meaningful cross) ---------------
	t.Run("flat_no_crossover", func(t *testing.T) {
		n := 100
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		for i := 0; i < n; i++ {
			close[i] = 100.0
			open[i] = 100.0
			high[i] = 100.5
			low[i] = 99.5
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
		dumpEWO("flat", data)
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if result {
			t.Fatal("expected false for flat price (no crossing), got true")
		}
	})

	// --- Scenario 5: Exact zero crossing at [-2] to [-1] -------------------
	// Create data where EWO[-2] < 0 and EWO[-1] > 0 (cross between last 2 bars).
	// Strategy: decline for 99 bars, then ONE big spike on bar 99.
	t.Run("engineered_cross_at_last_bar", func(t *testing.T) {
		n := 100
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)

		// Slow decline: 100 → ~80 over 99 bars
		for i := 0; i < 99; i++ {
			base := 100.0 - float64(i)*0.2
			close[i] = base
			open[i] = base + 0.1
			high[i] = base + 0.5
			low[i] = base - 0.5
			volume[i] = 1000000
		}
		// Only the very last bar spikes to force SMA(5) above SMA(35) on bar [-1]
		close[99] = 130.0
		open[99] = 81.0
		high[99] = 131.0
		low[99] = 80.0
		volume[99] = 2000000

		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
		dumpEWO("engineered_cross_last", data)

		// Also test the individual sub-conditions to understand evaluation
		sub1 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] > 0"
		sub2 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] <= 0"
		sub3 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] < 0"
		sub4 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] >= 0"

		r1, _ := eval.EvalCondition(data, sub1, nil)
		r2, _ := eval.EvalCondition(data, sub2, nil)
		r3, _ := eval.EvalCondition(data, sub3, nil)
		r4, _ := eval.EvalCondition(data, sub4, nil)
		t.Logf("  sub1 (ewo[-1] > 0): %v", r1)
		t.Logf("  sub2 (ewo[-2] <= 0): %v", r2)
		t.Logf("  sub3 (ewo[-1] < 0): %v", r3)
		t.Logf("  sub4 (ewo[-2] >= 0): %v", r4)
		t.Logf("  expected: (sub1 AND sub2) OR (sub3 AND sub4) = (%v AND %v) OR (%v AND %v) = %v",
			r1, r2, r3, r4, (r1 && r2) || (r3 && r4))

		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		expected := (r1 && r2) || (r3 && r4)
		if result != expected {
			t.Fatalf("compound condition returned %v but sub-conditions say %v — boolean logic bug!", result, expected)
		}
		t.Logf("  compound result: %v (matches sub-condition logic: %v)", result, expected)
	})

	// --- Scenario 6: Short data (< 35 bars) — go-talib SMA warmup zeros ----
	// go-talib returns 0 (not NaN) for SMA warmup. With only 36 bars,
	// SMA(35) only has 2 real values; the rest are 0. This could create
	// false zero crossings at the warmup boundary.
	t.Run("short_data_warmup_zeros", func(t *testing.T) {
		n := 36
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		for i := 0; i < n; i++ {
			base := 100.0 + float64(i)*0.5
			close[i] = base + 1.0
			open[i] = base
			high[i] = base + 2.0
			low[i] = base - 1.0
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
		dumpEWO("short_36bars", data)
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		t.Logf("short_data_warmup result: %v", result)
	})

	// --- Scenario 7a: Downtrending short data — warmup false crossing -------
	// With downtrending data and only 36 bars, bars 33→34 see a dramatic EWO
	// shift as SMA(35) warmup kicks in. If that boundary is at [-2]→[-1],
	// it could falsely trigger a zero crossing.
	t.Run("short_downtrend_warmup_boundary", func(t *testing.T) {
		n := 36
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		for i := 0; i < n; i++ {
			base := 200.0 - float64(i)*1.0 // downtrending
			close[i] = base
			open[i] = base + 0.5
			high[i] = base + 1.0
			low[i] = base - 1.0
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}

		// Print more EWO values around the warmup boundary
		ewo, _ := indicator.EWO(data, map[string]interface{}{
			"sma1_length": 5, "sma2_length": 35, "source": "Close", "use_percent": true,
		})
		t.Logf("EWO values around warmup boundary (SMA35 starts at index 34):")
		for i := 32; i < n; i++ {
			t.Logf("  EWO[%d] = %.6f", i, ewo[i])
		}

		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		t.Logf("short_downtrend result: %v", result)
		// If this is true, go-talib warmup zeros are creating false crossovers!
	})

	// --- Scenario 7b: Exactly 35 bars downtrending — warmup on [-2]/[-1] ----
	// With 35 bars, bar[-2]=index33 (SMA35 warmup=0 → EWO huge positive)
	// and bar[-1]=index34 (SMA35 first real value → EWO negative).
	// This is a FALSE zero crossing caused by go-talib returning 0 for warmup!
	t.Run("35bars_downtrend_false_positive", func(t *testing.T) {
		n := 35
		close := make([]float64, n)
		open := make([]float64, n)
		high := make([]float64, n)
		low := make([]float64, n)
		volume := make([]float64, n)
		for i := 0; i < n; i++ {
			base := 200.0 - float64(i)*1.0
			close[i] = base
			open[i] = base + 0.5
			high[i] = base + 1.0
			low[i] = base - 1.0
			volume[i] = 1000000
		}
		data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}

		ewo, _ := indicator.EWO(data, map[string]interface{}{
			"sma1_length": 5, "sma2_length": 35, "source": "Close", "use_percent": true,
		})
		t.Logf("EWO[%d] ([-2]) = %.6f", n-2, ewo[n-2])
		t.Logf("EWO[%d] ([-1]) = %.6f", n-1, ewo[n-1])

		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if result {
			t.Fatal("expected false: warmup NaN should prevent false zero crossing")
		}
	})

	// --- Scenario 8: Use testOHLCV(100) — verify it returns false -----------
	t.Run("original_testOHLCV", func(t *testing.T) {
		data := testOHLCV(100)
		dumpEWO("testOHLCV(100)", data)

		sub1 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] > 0"
		sub2 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] <= 0"
		sub3 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-1] < 0"
		sub4 := "ewo(sma1_length=5, sma2_length=35, source='Close', use_percent=True)[-2] >= 0"

		r1, _ := eval.EvalCondition(data, sub1, nil)
		r2, _ := eval.EvalCondition(data, sub2, nil)
		r3, _ := eval.EvalCondition(data, sub3, nil)
		r4, _ := eval.EvalCondition(data, sub4, nil)
		t.Logf("  sub1 (ewo[-1] > 0): %v", r1)
		t.Logf("  sub2 (ewo[-2] <= 0): %v", r2)
		t.Logf("  sub3 (ewo[-1] < 0): %v", r3)
		t.Logf("  sub4 (ewo[-2] >= 0): %v", r4)

		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		expected := (r1 && r2) || (r3 && r4)
		if result != expected {
			t.Fatalf("compound result %v != expected %v from sub-conditions — boolean logic bug!", result, expected)
		}
		if result {
			t.Fatal("expected false for steady uptrend data, got true")
		}
	})
}

// =============================================================================
// Edge Case Tests
// =============================================================================

func TestParseOperandEmpty(t *testing.T) {
	_, err := ParseOperand("")
	if err == nil {
		t.Fatal("expected error for empty operand")
	}
}

func TestParseConditionNoOperator(t *testing.T) {
	_, err := ParseCondition("Close[-1]")
	if err == nil {
		t.Fatal("expected error for condition without operator")
	}
}

func TestEvalConditionNaN(t *testing.T) {
	// With very short data, some indicators will produce NaN or panic
	data := testOHLCV(5)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// SMA(20) on 5 bars will be NaN or error (go-talib panics on short data)
	result, _ := eval.EvalCondition(data, "sma(20)[-1] > 100", nil)
	// Either NaN comparison returns false, or error means not-triggered — both should be false
	if result {
		t.Fatal("expected NaN/error comparison to be false")
	}
}

func TestResolveOperandColumn(t *testing.T) {
	data := testOHLCV(10)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	op := &Operand{Indicator: "close", Specifier: -1}
	val, err := eval.resolveOperand(data, op, nil)
	if err != nil {
		t.Fatal(err)
	}
	expected := data.Close[len(data.Close)-1]
	if val != expected {
		t.Fatalf("expected %f, got %f", expected, val)
	}
}

func TestResolveOperandNumeric(t *testing.T) {
	data := testOHLCV(10)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	op := &Operand{IsNum: true, Number: 42.5}
	val, err := eval.resolveOperand(data, op, nil)
	if err != nil {
		t.Fatal(err)
	}
	if val != 42.5 {
		t.Fatalf("expected 42.5, got %f", val)
	}
}

func TestResolveOperandOutOfBounds(t *testing.T) {
	data := testOHLCV(5)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Access index that's too far back
	op := &Operand{Indicator: "close", Specifier: -100}
	val, err := eval.resolveOperand(data, op, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !math.IsNaN(val) {
		t.Fatalf("expected NaN for out-of-bounds, got %f", val)
	}
}

// TestEvalIndicatorAliases ensures alias names (bb, psar, harsi) resolve to canonical indicators.
func TestEvalIndicatorAliases(t *testing.T) {
	data := testOHLCV(50)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// bb -> bbands
	_, err := eval.EvalCondition(data, "bb(20, 2)[-1] > 0", nil)
	if err != nil {
		t.Errorf("alias bb: %v", err)
	}
	// psar -> sar
	_, err = eval.EvalCondition(data, "psar(0.02, 0.2)[-1] > 0", nil)
	if err != nil {
		t.Errorf("alias psar: %v", err)
	}
	// harsi -> harsi_flip
	_, err = eval.EvalCondition(data, "harsi(14)[-1] >= 0", nil)
	if err != nil {
		t.Errorf("alias harsi: %v", err)
	}
}

// TestEvalAdvancedIndicatorConditions ensures key advanced indicators used by the
// scanner can be parsed and evaluated from string conditions without error.
func TestEvalAdvancedIndicatorConditions(t *testing.T) {
	data := testOHLCV(260)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	conditions := []string{
		// Donchian Channels
		"Close[-1] > donchian_upper(20)[-1]",
		"Close[-1] < donchian_lower(20)[-1]",
		"donchian_position(20)[-1] >= 0",
		// Pivot S/R
		"pivot_sr()[-1] >= -3",
		"pivot_sr_proximity()[-1] <= 1",
		"pivot_sr_crossover()[-1] == 0",
		// Kalman ROC Stoch
		"kalman_roc_stoch()[-1] == kalman_roc_stoch()[-1]",
		"kalman_roc_stoch_signal()[-1] >= -1",
		"kalman_roc_stoch_crossover()[-1] <= 1",
		// Ichimoku Cloud
		"ichimoku_cloud_top()[-1] >= ichimoku_cloud_bottom()[-1]",
		"ichimoku_cloud_signal()[-1] >= -1",
		// Trend Magic
		"trend_magic_signal()[-1] >= -1",
		// Supertrend and SAR
		"supertrend(10, 3.0)[-1] == supertrend(10, 3.0)[-1]",
		"sar(0.02, 0.2)[-1] == sar(0.02, 0.2)[-1]",
		// OBV MACD
		"obv_macd()[-1] == obv_macd()[-1]",
		"obv_macd_signal()[-1] == obv_macd_signal()[-1]",
		// MA spread z-score
		"ma_spread_zscore()[-1] == ma_spread_zscore()[-1]",
		// Other core indicators explicitly requested
		"roc(14)[-1] == roc(14)[-1]",
		"willr(14)[-1] == willr(14)[-1]",
		"cci(20)[-1] == cci(20)[-1]",
		"atr(14)[-1] == atr(14)[-1]",
	}

	for _, cond := range conditions {
		if _, err := eval.EvalCondition(data, cond, nil); err != nil {
			t.Errorf("EvalCondition(%q): %v", cond, err)
		}
	}
}

// TestDonchianConditionExpressions verifies that every Donchian condition type
// built by the UI (ConditionBuilder / conditionEntryToExpression) that is a
// single comparison can be parsed and evaluated by the Go expr and indicator
// layers. Note: the UI also emits compound conditions like "(A) and (B)" for
// breakouts; those require EvalConditionList with two separate conditions and
// AND logic, or future support for compound parsing.
func TestDonchianConditionExpressions(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Single-comparison expressions only (ParseCondition supports one comparison per string).
	// Compound forms (breakout, basis_cross_*, position_near_middle) are covered by
	// splitting into two conditions and using EvalConditionList with AND.
	tests := []struct {
		name string
		cond string
	}{
		// Channel Lines — price vs upper/lower/basis
		{"price_vs_upper", "Close[-1] > donchian_upper(20)[-1]"},
		{"price_vs_upper_offset", "Close[-1] > donchian_upper(20, 0)[-1]"},
		{"price_vs_lower", "Close[-1] < donchian_lower(20)[-1]"},
		{"price_vs_lower_offset", "Close[-1] < donchian_lower(20, 0)[-1]"},
		{"price_vs_basis", "Close[-1] > donchian_basis(20)[-1]"},
		{"price_vs_basis_offset", "Close[-1] > donchian_basis(20, 0)[-1]"},
		// Channel Position
		{"position_above", "donchian_position(20)[-1] >= 0.8"},
		{"position_below", "donchian_position(20)[-1] <= 0.2"},
		// Channel Width
		{"width_expanding", "donchian_width(20)[-1] > donchian_width(20)[-2]"},
		{"width_contracting", "donchian_width(20)[-1] < donchian_width(20)[-2]"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			comp, err := ParseCondition(tt.cond)
			if err != nil {
				t.Fatalf("ParseCondition(%q): %v", tt.cond, err)
			}
			if comp == nil {
				t.Fatal("ParseCondition returned nil comparison")
			}
			_, err = eval.EvalCondition(data, tt.cond, nil)
			if err != nil {
				t.Errorf("EvalCondition(%q): %v", tt.cond, err)
			}
		})
	}
}

// TestDonchianCompoundViaConditionList verifies that compound Donchian conditions
// (e.g. breakout, basis cross, position near middle) can be evaluated by sending
// two separate conditions and AND combination logic, matching how the backend
// should handle UI-emitted compound expressions when split.
func TestDonchianCompoundViaConditionList(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Breakout upper: (Close[-1] > upper[-1]) and (Close[-2] <= upper[-2])
	conds := []string{
		"Close[-1] > donchian_upper(20)[-1]",
		"Close[-2] <= donchian_upper(20)[-2]",
	}
	_, err := eval.EvalConditionList(data, conds, "AND", nil)
	if err != nil {
		t.Errorf("EvalConditionList(breakout_upper): %v", err)
	}

	// Position near middle: (position > 0.4) and (position < 0.6)
	conds2 := []string{
		"donchian_position(20)[-1] > 0.4",
		"donchian_position(20)[-1] < 0.6",
	}
	_, err = eval.EvalConditionList(data, conds2, "AND", nil)
	if err != nil {
		t.Errorf("EvalConditionList(position_near_middle): %v", err)
	}
}

// TestDonchianOperandParsing verifies that Donchian indicator operands (including
// value-only forms like donchian_upper(20)[-1]) parse correctly and that
// length/offset are passed to the indicator. Covers 1-arg and 2-arg forms.
func TestDonchianOperandParsing(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	operands := []string{
		"donchian_upper(20)[-1]",
		"donchian_upper(20, 0)[-1]",
		"donchian_upper(14, 1)[-1]",
		"donchian_lower(20)[-1]",
		"donchian_lower(20, 0)[-1]",
		"donchian_basis(20)[-1]",
		"donchian_basis(20, 0)[-1]",
		"donchian_position(20)[-1]",
		"donchian_position(20, 0)[-1]",
		"donchian_width(20)[-1]",
		"donchian_width(20, 0)[-1]",
	}

	for _, input := range operands {
		op, err := ParseOperand(input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", input, err)
			continue
		}
		_, err = eval.computeSeries(data, op, nil)
		if err != nil {
			t.Errorf("computeSeries(%q): %v", input, err)
		}
	}
}

// TestDonchianOffsetParamRemapping verifies that the parser maps the second
// positional argument to "offset" for donchian_upper, donchian_lower, donchian_basis.
func TestDonchianOffsetParamRemapping(t *testing.T) {
	op, err := ParseOperand("donchian_upper(20, 3)[-1]")
	if err != nil {
		t.Fatalf("ParseOperand: %v", err)
	}
	if op.Indicator != "donchian_upper" {
		t.Errorf("indicator = %q, want donchian_upper", op.Indicator)
	}
	if v, ok := op.Params["length"]; !ok {
		t.Error("missing param length")
	} else if n, ok := v.(int); !ok || n != 20 {
		t.Errorf("length = %v (%T), want 20", v, v)
	}
	if v, ok := op.Params["offset"]; !ok {
		t.Error("missing param offset (second positional should be remapped)")
	} else {
		switch n := v.(type) {
		case int:
			if n != 3 {
				t.Errorf("offset = %d, want 3", n)
			}
		case float64:
			if n != 3 {
				t.Errorf("offset = %g, want 3", n)
			}
		default:
			t.Errorf("offset = %v (%T), want 3", v, v)
		}
	}
}

// TestPivotSRConditionExpressions verifies that every Pivot S/R condition type
// built by the UI (conditionEntryToExpression) that is a single comparison can be
// parsed and evaluated. The UI uses keyword args: left_bars, right_bars,
// proximity_threshold, buffer_percent. Note: pivot_sr_near_any and
// pivot_sr_any_crossover use abs(pivot_sr(...)[-1]); the expr parser does not
// support abs() yet, so those are evaluated by splitting into two conditions
// (e.g. pivot_sr()[-1] == 1 or pivot_sr()[-1] == -1) with OR.
func TestPivotSRConditionExpressions(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Same keyword args the UI emits (types.ts pivot_sr case).
	kw := "left_bars=5, right_bars=5, proximity_threshold=1.0, buffer_percent=0.5"
	fn := "pivot_sr(" + kw + ")"

	tests := []struct {
		name string
		cond string
	}{
		{"any_signal", fn + "[-1] != 0"},
		{"near_support", fn + "[-1] == 1"},
		{"near_resistance", fn + "[-1] == -1"},
		{"crossover_bullish", fn + "[-1] == 2"},
		{"crossover_bearish", fn + "[-1] == -2"},
		{"broke_strong_support", fn + "[-1] == -3"},
		{"broke_strong_resistance", fn + "[-1] == 3"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			comp, err := ParseCondition(tt.cond)
			if err != nil {
				t.Fatalf("ParseCondition(%q): %v", tt.cond, err)
			}
			if comp == nil {
				t.Fatal("ParseCondition returned nil comparison")
			}
			_, err = eval.EvalCondition(data, tt.cond, nil)
			if err != nil {
				t.Errorf("EvalCondition(%q): %v", tt.cond, err)
			}
		})
	}
}

// TestPivotSROperandParsing verifies that pivot_sr with keyword args (as emitted
// by the UI) parses and that computeSeries runs without error.
func TestPivotSROperandParsing(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	operands := []string{
		"pivot_sr(left_bars=5, right_bars=5, proximity_threshold=1.0, buffer_percent=0.5)[-1]",
		"pivot_sr(left_bars=3, right_bars=3, proximity_threshold=0.5, buffer_percent=0.25)[-1]",
		"pivot_sr()[-1]",
		"pivot_sr_crossover(left_bars=5, right_bars=5, buffer_percent=0.5)[-1]",
		"pivot_sr_proximity(left_bars=5, right_bars=5, proximity_threshold=1.0, buffer_percent=0.5)[-1]",
	}

	for _, input := range operands {
		op, err := ParseOperand(input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", input, err)
			continue
		}
		_, err = eval.computeSeries(data, op, nil)
		if err != nil {
			t.Errorf("computeSeries(%q): %v", input, err)
		}
	}
}

// TestPivotSRKeywordParamsPassThrough verifies that keyword params for pivot_sr
// are passed through to the indicator (no remapping; UI sends left_bars, etc.).
func TestPivotSRKeywordParamsPassThrough(t *testing.T) {
	op, err := ParseOperand("pivot_sr(left_bars=7, right_bars=9, proximity_threshold=1.5, buffer_percent=0.6)[-1]")
	if err != nil {
		t.Fatalf("ParseOperand: %v", err)
	}
	if op.Indicator != "pivot_sr" {
		t.Errorf("indicator = %q, want pivot_sr", op.Indicator)
	}
	want := map[string]float64{
		"left_bars":           7,
		"right_bars":          9,
		"proximity_threshold": 1.5,
		"buffer_percent":      0.6,
	}
	for key, wantVal := range want {
		v, ok := op.Params[key]
		if !ok {
			t.Errorf("missing param %q", key)
			continue
		}
		var got float64
		switch x := v.(type) {
		case int:
			got = float64(x)
		case float64:
			got = x
		default:
			t.Errorf("param %q = %v (%T)", key, v, v)
			continue
		}
		if got != wantVal {
			t.Errorf("param %q = %g, want %g", key, got, wantVal)
		}
	}
}

// TestDiagMySmoothedRSI verifies that MySmoothedRSI produces a non-NaN value.
// talib.Ema applied to RSI's NaN-prefixed output was permanently NaN-poisoned.
func TestDiagMySmoothedRSI(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	op, err := ParseOperand("my_smoothed_rsi(timeperiod=14, smooth=7)[-1]")
	if err != nil {
		t.Fatalf("ParseOperand: %v", err)
	}
	series, err := eval.computeSeries(data, op, nil)
	if err != nil {
		t.Fatalf("computeSeries: %v", err)
	}
	last := series[len(series)-1]
	if math.IsNaN(last) {
		t.Fatalf("my_smoothed_rsi[-1] is NaN with 100 bars")
	}
	if last <= 0 || last > 100 {
		t.Errorf("my_smoothed_rsi[-1] = %f, expected in (0, 100]", last)
	}
}

// TestDiagKalmanROCStoch verifies that KalmanROCStoch produces a non-NaN value.
// talib.Sma applied to kRaw/kSma and talib.Sma/Ema in applyMASmoothing were
// all permanently NaN-poisoned by the stochastic warmup NaN prefix.
func TestDiagKalmanROCStoch(t *testing.T) {
	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	for _, maType := range []string{"SMA", "EMA", "DEMA", "TEMA"} {
		cond := "kalman_roc_stoch(ma_type='" + maType + "', smooth_len=12)[-1] == kalman_roc_stoch(ma_type='" + maType + "', smooth_len=12)[-1]"
		result, err := eval.EvalCondition(data, cond, nil)
		if err != nil {
			t.Errorf("kalman_roc_stoch ma_type=%s: %v", maType, err)
			continue
		}
		if !result {
			t.Errorf("kalman_roc_stoch ma_type=%s: x == x should be true (got NaN)", maType)
		}
	}
}

// TestDiagMASpreadZscore verifies the ma_spread_zscore condition produces a
// non-NaN value and evaluates without error when there is sufficient data.
func TestDiagMASpreadZscore(t *testing.T) {
	const cond = "ma_spread_zscore(price_col='Close', ma_length=20, spread_mean_window=20, spread_std_window=20, ma_type='SMA', use_percent=True, output='zscore')[-1] > 2"

	data := testOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	op, err := ParseOperand("ma_spread_zscore(price_col='Close', ma_length=20, spread_mean_window=20, spread_std_window=20, ma_type='SMA', use_percent=True, output='zscore')[-1]")
	if err != nil {
		t.Fatalf("ParseOperand: %v", err)
	}

	series, err := eval.computeSeries(data, op, nil)
	if err != nil {
		t.Fatalf("computeSeries: %v", err)
	}
	last := series[len(series)-1]
	if math.IsNaN(last) {
		t.Fatalf("ma_spread_zscore[-1] is NaN with 100 bars")
	}

	_, evalErr := eval.EvalCondition(data, cond, nil)
	if evalErr != nil {
		t.Fatalf("EvalCondition returned error: %v", evalErr)
	}
}

// TestDiagMaSlopeCurveSlope verifies the exact user-reported condition parses
// and evaluates without error, and that the params survive remapping correctly.
func TestDiagMaSlopeCurveSlope(t *testing.T) {
	const cond = "ma_slope_curve_slope(ma_len=200, slope_lookback=3, ma_type='HMA', smooth_type='SMA', smooth_len=2, norm_mode='ATR', atr_len=14, slope_thr=8, curve_thr=0)[-1] > 0"

	// 1. Parse operand – check every named param survives remapping.
	op, err := ParseOperand("ma_slope_curve_slope(ma_len=200, slope_lookback=3, ma_type='HMA', smooth_type='SMA', smooth_len=2, norm_mode='ATR', atr_len=14, slope_thr=8, curve_thr=0)[-1]")
	if err != nil {
		t.Fatalf("ParseOperand: %v", err)
	}
	paramChecks := map[string]interface{}{
		"ma_len":         200,
		"slope_lookback": 3,
		"ma_type":        "HMA",
		"smooth_type":    "SMA",
		"smooth_len":     2,
		"norm_mode":      "ATR",
		"atr_len":        14,
		"slope_thr":      8,
		"curve_thr":      0,
	}
	for k, want := range paramChecks {
		got, ok := op.Params[k]
		if !ok {
			t.Errorf("param %q missing after remapPositionalParams", k)
			continue
		}
		if got != want {
			t.Errorf("param %q = %v (%T), want %v (%T)", k, got, got, want, want)
		}
	}
	if op.Specifier != -1 {
		t.Errorf("specifier = %d, want -1", op.Specifier)
	}

	// 2. Evaluate with enough bars – must not error and must not be NaN.
	data := testOHLCV(300)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	series, err := eval.computeSeries(data, op, nil)
	if err != nil {
		t.Fatalf("computeSeries: %v", err)
	}
	last := series[len(series)-1]
	if math.IsNaN(last) {
		t.Fatalf("ma_slope_curve_slope[-1] is NaN with 300 bars – insufficient warmup compensation")
	}

	// 3. Full EvalCondition must not return an error.
	_, evalErr := eval.EvalCondition(data, cond, nil)
	if evalErr != nil {
		t.Fatalf("EvalCondition returned error: %v", evalErr)
	}
}

// TestEvalAllIndicators ensures every registered indicator can be evaluated with
// default params and sufficient OHLCV data (no panic, no "unknown indicator").
func TestEvalAllIndicators(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)
	// Use enough bars for long lookbacks (e.g. ma_slope_curve_ma default ma_len 200)
	data := testOHLCV(260)
	// Weekdays, for the functions that read the bars' dates (harsi_week_decile's weeks)
	day := time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	for range data.Close {
		for day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			day = day.AddDate(0, 0, 1)
		}
		data.Dates = append(data.Dates, day.Format("2006-01-02"))
		day = day.AddDate(0, 0, 1)
	}

	// A workbook name's valuation input, which valuation() reads by its key (indicator/valuation.go).
	data.Valuations = fixtureValuations(data, "p_ffo_fy1")

	names := reg.Names()
	if len(names) == 0 {
		t.Fatal("registry has no indicators")
	}

	for _, name := range names {
		op := &Operand{
			Indicator: name,
			Params:    make(map[string]interface{}),
			Specifier: -1,
		}
		if name == "valuation" {
			op.Params["key"] = "p_ffo_fy1"
		}
		series, err := eval.computeSeries(data, op, nil)
		if err != nil {
			t.Errorf("indicator %q: computeSeries failed: %v", name, err)
			continue
		}
		if len(series) != data.Len() {
			t.Errorf("indicator %q: series length %d, want %d", name, len(series), data.Len())
		}
	}
}

// =============================================================================
// Slow Stochastic — Parser Tests
// =============================================================================

// TestParseOperand_SlowStochKwargs checks that keyword-arg syntax (as emitted by the
// UI's conditionEntryToExpression) is parsed correctly into the expected param map.
func TestParseOperand_SlowStochKwargs(t *testing.T) {
	tests := []struct {
		input   string
		ind     string
		smoothK int
		smoothD int
		spec    int
	}{
		{"slow_stoch_k(smooth_k=14, smooth_d=3)[-1]", "slow_stoch_k", 14, 3, -1},
		{"slow_stoch_d(smooth_k=14, smooth_d=3)[-1]", "slow_stoch_d", 14, 3, -1},
		{"slow_stoch_k(smooth_k=5, smooth_d=3)[-2]", "slow_stoch_k", 5, 3, -2},
		{"slow_stoch_d(smooth_k=21, smooth_d=5)[-1]", "slow_stoch_d", 21, 5, -1},
	}
	for _, tt := range tests {
		op, err := ParseOperand(tt.input)
		if err != nil {
			t.Errorf("ParseOperand(%q): %v", tt.input, err)
			continue
		}
		if op.Indicator != tt.ind {
			t.Errorf("ParseOperand(%q): indicator = %q, want %q", tt.input, op.Indicator, tt.ind)
		}
		if op.Specifier != tt.spec {
			t.Errorf("ParseOperand(%q): specifier = %d, want %d", tt.input, op.Specifier, tt.spec)
		}
		if v, ok := op.Params["smooth_k"]; !ok || v != tt.smoothK {
			t.Errorf("ParseOperand(%q): smooth_k = %v, want %d", tt.input, op.Params["smooth_k"], tt.smoothK)
		}
		if v, ok := op.Params["smooth_d"]; !ok || v != tt.smoothD {
			t.Errorf("ParseOperand(%q): smooth_d = %v, want %d", tt.input, op.Params["smooth_d"], tt.smoothD)
		}
	}
}

// TestParseOperand_SlowStochPositional checks that positional args are remapped
// correctly: slow_stoch_k(14) → smooth_k=14; slow_stoch_k(14, 3) → smooth_k=14, smooth_d=3.
func TestParseOperand_SlowStochPositional(t *testing.T) {
	op, err := ParseOperand("slow_stoch_k(14)")
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := op.Params["smooth_k"]; !ok || v != 14 {
		t.Errorf("positional: smooth_k = %v, want 14", op.Params["smooth_k"])
	}

	op2, err := ParseOperand("slow_stoch_d(21, 5)")
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := op2.Params["smooth_k"]; !ok || v != 21 {
		t.Errorf("positional 2-arg: smooth_k = %v, want 21", op2.Params["smooth_k"])
	}
	if v, ok := op2.Params["smooth_d"]; !ok || v != 5 {
		t.Errorf("positional 2-arg: smooth_d = %v, want 5", op2.Params["smooth_d"])
	}
}

// =============================================================================
// Slow Stochastic — Evaluator Tests
// =============================================================================

// testDowntrendOHLCV builds monotonically decreasing OHLCV data where close stays
// near the low (close = base - 1, low = base - 2), producing a low slow stochastic.
func testDowntrendOHLCV(n int) *indicator.OHLCV {
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)
	for i := 0; i < n; i++ {
		base := 200.0 - float64(i)*0.5
		open[i] = base
		high[i] = base + 1.0
		low[i] = base - 2.0
		close[i] = base - 1.0
		volume[i] = 1000000
	}
	return &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

// TestEvalSlowStoch_KOversold confirms that the oversold condition fires as expected.
// In a strong downtrend the slow stochastic %K is low, so `slow_stoch_k < 90` is true.
func TestEvalSlowStoch_KOversold(t *testing.T) {
	data := testDowntrendOHLCV(100)
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// k should be well below 90 in a downtrend
	expr := "slow_stoch_k(smooth_k=14, smooth_d=3)[-1] < 90"
	result, err := eval.EvalCondition(data, expr, nil)
	if err != nil {
		t.Fatalf("%q returned error: %v", expr, err)
	}
	if !result {
		t.Fatalf("%q expected true in downtrend", expr)
	}
}

// TestEvalSlowStoch_KOverbought confirms that the overbought condition fires as expected.
// In a sustained uptrend the slow stochastic %K is high, so `slow_stoch_k > 10` is true.
func TestEvalSlowStoch_KOverbought(t *testing.T) {
	data := testOHLCV(100) // uptrend
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	expr := "slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > 10"
	result, err := eval.EvalCondition(data, expr, nil)
	if err != nil {
		t.Fatalf("%q returned error: %v", expr, err)
	}
	if !result {
		t.Fatalf("%q expected true in uptrend", expr)
	}
}

// TestEvalSlowStoch_KVsD evaluates a raw K vs D comparison expression end-to-end
// to confirm the evaluator can handle two slow_stoch indicator operands in one condition.
func TestEvalSlowStoch_KVsD(t *testing.T) {
	data := testOHLCV(100) // uptrend
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// K and D should be close to each other in a steady trend; comparing K >= D - 5
	// is a sanity check that both sides resolve without error.
	expr := "slow_stoch_k(smooth_k=14, smooth_d=3)[-1] >= slow_stoch_d(smooth_k=14, smooth_d=3)[-1]"
	_, err := eval.EvalCondition(data, expr, nil)
	if err != nil {
		t.Fatalf("%q returned unexpected error: %v", expr, err)
	}
}

// TestEvalSlowStoch_KCrossAboveD evaluates the crossover expression generated by the UI
// (a compound AND expression) and confirms it parses and evaluates without error.
func TestEvalSlowStoch_KCrossAboveD(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	// Craft data where %K crosses above %D on the last bar.
	// 99 bars of downtrend (low K), then a sharp reversal so K jumps above D.
	n := 100
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)
	for i := 0; i < n-1; i++ {
		base := 200.0 - float64(i)*1.5 // strong downtrend
		open[i] = base
		high[i] = base + 1.0
		low[i] = base - 3.0
		close[i] = base - 2.0
		volume[i] = 1000000
	}
	// Last bar: sharp reversal — close near high of the recent range
	base := 200.0 - float64(n-2)*1.5
	open[n-1] = base
	high[n-1] = base + 20.0
	low[n-1] = base - 1.0
	close[n-1] = base + 18.0
	volume[n-1] = 1000000

	data := &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}

	crossExpr := "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > slow_stoch_d(smooth_k=14, smooth_d=3)[-1]) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] <= slow_stoch_d(smooth_k=14, smooth_d=3)[-2])"
	_, err := eval.EvalCondition(data, crossExpr, nil)
	if err != nil {
		t.Fatalf("K cross above D expression returned error: %v", err)
	}
}

func testSlowStochCrossAboveOversoldOHLCV() *indicator.OHLCV {
	n := 60
	open := make([]float64, n)
	high := make([]float64, n)
	low := make([]float64, n)
	close := make([]float64, n)
	volume := make([]float64, n)

	for i := 0; i < n-1; i++ {
		base := 200.0 - float64(i)*2.0
		open[i] = base
		high[i] = base + 1.0
		low[i] = base - 3.0
		close[i] = base - 2.5
		volume[i] = 1000000
	}

	lastBase := close[n-2]
	open[n-1] = lastBase
	high[n-1] = lastBase + 30.0
	low[n-1] = lastBase - 1.0
	close[n-1] = lastBase + 28.0
	volume[n-1] = 1500000

	return &indicator.OHLCV{Open: open, High: high, Low: low, Close: close, Volume: volume}
}

func TestSlowStochLevelCross(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "k_cross_above_oversold_explicit",
			in:   "slow_stoch_k_cross_above_oversold: 20",
			want: "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > 20) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] <= 20)",
		},
		{
			name: "k_cross_above_oversold_default",
			in:   "slow_stoch_k_cross_above_oversold",
			want: "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > 20) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] <= 20)",
		},
		{
			name: "k_cross_below_oversold_explicit",
			in:   "slow_stoch_k_cross_below_oversold: 20",
			want: "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] < 20) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] >= 20)",
		},
		{
			name: "k_cross_above_overbought_explicit",
			in:   "slow_stoch_k_cross_above_overbought: 80",
			want: "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] > 80) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] <= 80)",
		},
		{
			name: "k_cross_below_overbought_explicit",
			in:   "slow_stoch_k_cross_below_overbought: 80",
			want: "(slow_stoch_k(smooth_k=14, smooth_d=3)[-1] < 80) and (slow_stoch_k(smooth_k=14, smooth_d=3)[-2] >= 80)",
		},
		{
			name: "d_cross_above_oversold_explicit",
			in:   "slow_stoch_d_cross_above_oversold: 20",
			want: "(slow_stoch_d(smooth_k=14, smooth_d=3)[-1] > 20) and (slow_stoch_d(smooth_k=14, smooth_d=3)[-2] <= 20)",
		},
		{
			name: "d_cross_below_oversold_default",
			in:   "slow_stoch_d_cross_below_oversold",
			want: "(slow_stoch_d(smooth_k=14, smooth_d=3)[-1] < 20) and (slow_stoch_d(smooth_k=14, smooth_d=3)[-2] >= 20)",
		},
		{
			name: "d_cross_above_overbought_default",
			in:   "slow_stoch_d_cross_above_overbought",
			want: "(slow_stoch_d(smooth_k=14, smooth_d=3)[-1] > 80) and (slow_stoch_d(smooth_k=14, smooth_d=3)[-2] <= 80)",
		},
		{
			name: "d_cross_below_overbought_explicit",
			in:   "slow_stoch_d_cross_below_overbought: 80",
			want: "(slow_stoch_d(smooth_k=14, smooth_d=3)[-1] < 80) and (slow_stoch_d(smooth_k=14, smooth_d=3)[-2] >= 80)",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := ExpandCatalogCondition(tt.in)
			if got != tt.want {
				t.Fatalf("ExpandCatalogCondition(%q) = %q, want %q", tt.in, got, tt.want)
			}
		})
	}

	data := testSlowStochCrossAboveOversoldOHLCV()
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)

	result, err := eval.EvalCondition(data, "slow_stoch_k_cross_above_oversold: 20", nil)
	if err != nil {
		t.Fatalf("slow_stoch_k_cross_above_oversold returned error: %v", err)
	}
	if !result {
		t.Fatal("expected slow_stoch_k_cross_above_oversold: 20 to be true")
	}

	result, err = eval.EvalCondition(data, "slow_stoch_k_cross_below_oversold: 20", nil)
	if err != nil {
		t.Fatalf("slow_stoch_k_cross_below_oversold returned error: %v", err)
	}
	if result {
		t.Fatal("expected slow_stoch_k_cross_below_oversold: 20 to be false")
	}
}

// TestEvalSlowStoch_AllUIExpressions exercises every expression string that the UI's
// conditionEntryToExpression can generate for the "slow_stoch" category, confirming
// each one parses and evaluates without error on both uptrend and downtrend data.
func TestEvalSlowStoch_AllUIExpressions(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)
	up := testOHLCV(100)
	down := testDowntrendOHLCV(100)

	const k = "slow_stoch_k(smooth_k=14, smooth_d=3)"
	const d = "slow_stoch_d(smooth_k=14, smooth_d=3)"

	exprs := []string{
		k + "[-1] < 20", // slow_stoch_k_oversold
		k + "[-1] > 80", // slow_stoch_k_overbought
		d + "[-1] < 20", // slow_stoch_d_oversold
		d + "[-1] > 80", // slow_stoch_d_overbought
		"(" + k + "[-1] > " + d + "[-1]) and (" + k + "[-2] <= " + d + "[-2])", // k_cross_above_d
		"(" + k + "[-1] < " + d + "[-1]) and (" + k + "[-2] >= " + d + "[-2])", // k_cross_below_d
		k + "[-1] < 20", // slow_stoch_k_compare (operator=<, level=20)
		d + "[-1] > 80", // slow_stoch_d_compare (operator=>, level=80)
	}

	for _, expr := range exprs {
		for _, data := range []*indicator.OHLCV{up, down} {
			_, err := eval.EvalCondition(data, expr, nil)
			if err != nil {
				t.Errorf("EvalCondition(%q) returned error: %v", expr, err)
			}
		}
	}
}

// TestEvalHARSI_AllUIExpressions exercises every expression string that the UI's
// conditionEntryToExpression can generate for the "harsi" category — including the
// new harsi_close / harsi_rsi / harsi_ma family — confirming each parses and
// evaluates without error on both uptrend and downtrend data.
func TestEvalHARSI_AllUIExpressions(t *testing.T) {
	reg := indicator.NewDefaultRegistry()
	eval := NewEvaluator(reg)
	up := testOHLCV(150)
	down := testDowntrendOHLCV(150)

	const hArgs = "period=14, smoothing=1"
	const hClose = "harsi_close(" + hArgs + ")"
	const hRsi = "harsi_rsi(" + hArgs + ")"
	const hMa = "harsi_ma(period=9, ma_type='EMA', harsi_period=14, smoothing=1)"

	exprs := []string{
		hClose + "[-1] > 0",                                // harsi_bullish
		hClose + "[-1] < 0",                                // harsi_bearish
		"harsi_flip(" + hArgs + ")[-1] == 2",               // harsi_flip_buy
		hMa + "[-1] > 0",                                   // harsi_ma_compare (>)
		"(" + hMa + "[-1] >= -10) and (" + hMa + "[-1] <= 10)", // harsi_ma_compare (between)
		hClose + "[-1] > " + hMa + "[-1]",                  // harsi_above_ma
		hClose + "[-1] < " + hMa + "[-1]",                  // harsi_below_ma
		"(" + hRsi + "[-1] >= -20) and (" + hRsi + "[-1] <= 20)", // harsi_rsi_level (between)
		hRsi + "[-1] > 20",                                 // harsi_rsi_level (>)
	}

	for _, expr := range exprs {
		for _, data := range []*indicator.OHLCV{up, down} {
			if _, err := eval.EvalCondition(data, expr, nil); err != nil {
				t.Errorf("EvalCondition(%q) returned error: %v", expr, err)
			}
		}
	}

	// The built-in RSI line is the standard RSI centered at zero (RSI - 50), on every bar: with no reading in the
	// warm-up, where it read TA-Lib's 0 - 50 until 2026-12-16 (Indicator Response took the jump for a leg).
	fRsi := reg.MustGet("harsi_rsi")
	fPlain := reg.MustGet("rsi")
	hr, err := fRsi(up, map[string]interface{}{"timeperiod": 14, "smoothing": 1})
	if err != nil {
		t.Fatalf("harsi_rsi error: %v", err)
	}
	pr, err := fPlain(up, map[string]interface{}{"timeperiod": 14})
	if err != nil {
		t.Fatalf("rsi error: %v", err)
	}
	for i := range hr {
		if math.IsNaN(hr[i]) != math.IsNaN(pr[i]) {
			t.Fatalf("bar %d: harsi_rsi %.4f, rsi %.4f: a reading on one side only", i, hr[i], pr[i])
		}
		if diff := hr[i] - (pr[i] - 50); diff > 1e-9 || diff < -1e-9 {
			t.Fatalf("bar %d: harsi_rsi should equal rsi-50: got %.4f vs %.4f", i, hr[i], pr[i]-50)
		}
	}
	if !math.IsNaN(hr[13]) || math.IsNaN(hr[14]) {
		t.Errorf("harsi_rsi(14) should first read on bar 14: bar 13 %.4f, bar 14 %.4f", hr[13], hr[14])
	}
}
