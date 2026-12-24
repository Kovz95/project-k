package expr

import (
	"fmt"
	"strconv"
	"strings"
)

// ParseOperand parses an operand expression string into an Operand struct.
// This is the Go equivalent of Python's ind_to_dict().
//
// Examples:
//   - "150"           → {IsNum: true, Number: 150}
//   - "-2.5"          → {IsNum: true, Number: -2.5}
//   - "Close"         → {Indicator: "close", Specifier: -1}
//   - "Close[-1]"     → {Indicator: "close", Specifier: -1}
//   - "rsi(14)"       → {Indicator: "rsi", Params: {"period": 14}, Specifier: -1}
//   - "rsi(14)[-2]"   → {Indicator: "rsi", Params: {"period": 14}, Specifier: -2}
//   - "EWO(sma1_length=5, sma2_length=35)[-1]" → {Indicator: "ewo", Params: {...}, Specifier: -1}
func ParseOperand(input string) (*Operand, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return nil, fmt.Errorf("empty operand")
	}

	tokens, err := Tokenize(input)
	if err != nil {
		return nil, fmt.Errorf("tokenize operand %q: %w", input, err)
	}

	p := &parser{tokens: tokens, pos: 0}
	op, err := p.parseOperand()
	if err != nil {
		return nil, fmt.Errorf("parse operand %q: %w", input, err)
	}
	return op, nil
}

// ParseWholeOperand is ParseOperand for text that must be one operand and nothing else: ParseOperand stops after the
// first operand and drops what follows ("rsi(14)[-1] < 30" reads as rsi(14)), which a caller drawing the operand
// must not do. PriceService.ComputeSeries reads viz's Alert indicator with it.
func ParseWholeOperand(input string) (*Operand, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return nil, fmt.Errorf("empty operand")
	}
	tokens, err := Tokenize(input)
	if err != nil {
		return nil, fmt.Errorf("tokenize operand %q: %w", input, err)
	}
	p := &parser{tokens: tokens, pos: 0}
	op, err := p.parseOperand()
	if err != nil {
		return nil, fmt.Errorf("parse operand %q: %w", input, err)
	}
	if t := p.peek(); t.Type != TokenEOF {
		return nil, fmt.Errorf("%q is one operand followed by more (%q at position %d)", input, t.Value, t.Pos)
	}
	return op, nil
}

// ParseCondition parses a condition string like "RSI(14)[-1] < 30"
// into a Comparison struct. This is the Go equivalent of simplify_conditions().
func ParseCondition(input string) (*Comparison, error) {
	input = strings.TrimSpace(input)
	if input == "" {
		return nil, fmt.Errorf("empty condition")
	}

	// Find the comparison operator outside of parentheses and brackets
	op, leftStr, rightStr := splitOnOperator(input)
	if op == "" {
		return nil, fmt.Errorf("no comparison operator found in %q", input)
	}

	left, err := ParseOperand(leftStr)
	if err != nil {
		return nil, fmt.Errorf("parse left side: %w", err)
	}

	right, err := ParseOperand(rightStr)
	if err != nil {
		return nil, fmt.Errorf("parse right side: %w", err)
	}

	return &Comparison{Left: left, Op: op, Right: right}, nil
}

// ParseConditionList parses a list of condition strings and a combination
// expression into a CombinedCondition.
func ParseConditionList(conditions []string, combination string) (*CombinedCondition, error) {
	if len(conditions) == 0 {
		return nil, fmt.Errorf("no conditions provided")
	}

	parsed := make([]*Comparison, 0, len(conditions))
	for i, cond := range conditions {
		c, err := ParseCondition(cond)
		if err != nil {
			return nil, fmt.Errorf("condition %d (%q): %w", i+1, cond, err)
		}
		parsed = append(parsed, c)
	}

	return &CombinedCondition{
		Conditions:  parsed,
		Combination: combination,
	}, nil
}

// splitOnOperator finds the comparison operator at the top level (outside
// parens and brackets) and splits the expression into left, operator, right.
func splitOnOperator(expr string) (op, left, right string) {
	parenDepth := 0
	bracketDepth := 0

	for _, checkOp := range ComparisonOps {
		for i := 0; i <= len(expr)-len(checkOp); i++ {
			ch := expr[i]
			if ch == '(' {
				parenDepth++
			} else if ch == ')' {
				parenDepth--
			} else if ch == '[' {
				bracketDepth++
			} else if ch == ']' {
				bracketDepth--
			} else if parenDepth == 0 && bracketDepth == 0 {
				if expr[i:i+len(checkOp)] == checkOp {
					// Make sure we're not matching part of a larger operator
					// e.g., don't match ">" in ">="
					if len(checkOp) == 1 && i+1 < len(expr) && expr[i+1] == '=' {
						continue
					}
					// Don't match "=" in "==" or keyword "="
					if checkOp == "=" {
						continue
					}
					return checkOp,
						strings.TrimSpace(expr[:i]),
						strings.TrimSpace(expr[i+len(checkOp):])
				}
			}
		}
		// Reset depths for next operator search
		parenDepth = 0
		bracketDepth = 0
	}

	return "", "", ""
}

// parser is a recursive descent parser over a token stream.
type parser struct {
	tokens []Token
	pos    int
}

func (p *parser) peek() Token {
	if p.pos < len(p.tokens) {
		return p.tokens[p.pos]
	}
	return Token{Type: TokenEOF}
}

func (p *parser) advance() Token {
	t := p.peek()
	if p.pos < len(p.tokens) {
		p.pos++
	}
	return t
}

func (p *parser) expect(tt TokenType) (Token, error) {
	t := p.advance()
	if t.Type != tt {
		return t, fmt.Errorf("expected token type %d, got %d (%q) at pos %d", tt, t.Type, t.Value, t.Pos)
	}
	return t, nil
}

// parseOperand parses a full operand expression, which may be a binary
// arithmetic tree over primary operands (numbers / indicators / groups).
// Precedence: '*' and '/' bind tighter than '+' and '-'. Each primary operand
// carries its own bracket specifier, so "close[-1] - sma(20)[-1]" combines two
// already-indexed scalars.
func (p *parser) parseOperand() (*Operand, error) {
	return p.parseAddSub()
}

// parseAddSub handles the lowest-precedence arithmetic (+, -).
func (p *parser) parseAddSub() (*Operand, error) {
	left, err := p.parseMulDiv()
	if err != nil {
		return nil, err
	}
	for p.peek().Type == TokenArith && (p.peek().Value == "+" || p.peek().Value == "-") {
		op := p.advance().Value
		right, err := p.parseMulDiv()
		if err != nil {
			return nil, err
		}
		left = &Operand{ArithOp: op, ArithLeft: left, ArithRight: right, Specifier: -1}
	}
	return left, nil
}

// parseMulDiv handles the higher-precedence arithmetic (*, /).
func (p *parser) parseMulDiv() (*Operand, error) {
	left, err := p.parsePrimaryOperand()
	if err != nil {
		return nil, err
	}
	for p.peek().Type == TokenArith && (p.peek().Value == "*" || p.peek().Value == "/") {
		op := p.advance().Value
		right, err := p.parsePrimaryOperand()
		if err != nil {
			return nil, err
		}
		left = &Operand{ArithOp: op, ArithLeft: left, ArithRight: right, Specifier: -1}
	}
	return left, nil
}

// parsePrimaryOperand parses a single number, indicator, or parenthesized
// arithmetic sub-expression.
func (p *parser) parsePrimaryOperand() (*Operand, error) {
	t := p.peek()

	switch t.Type {
	case TokenNumber:
		return p.parseNumber()
	case TokenIdent:
		return p.parseIndicator()
	case TokenLParen:
		// Grouping parentheses: (expr). Distinct from indicator params, which are
		// consumed inside parseIndicator after a name.
		p.advance() // consume '('
		inner, err := p.parseAddSub()
		if err != nil {
			return nil, err
		}
		if _, err := p.expect(TokenRParen); err != nil {
			return nil, fmt.Errorf("expected ')' closing group: %w", err)
		}
		return inner, nil
	case TokenEOF:
		return nil, fmt.Errorf("unexpected end of input")
	default:
		// Try to handle negative number
		if t.Type == TokenOp && t.Value == "-" {
			return p.parseNumber()
		}
		return nil, fmt.Errorf("unexpected token %q at position %d", t.Value, t.Pos)
	}
}

// parseNumber parses a numeric literal.
func (p *parser) parseNumber() (*Operand, error) {
	t := p.advance()
	val, err := strconv.ParseFloat(t.Value, 64)
	if err != nil {
		return nil, fmt.Errorf("invalid number %q: %w", t.Value, err)
	}
	return &Operand{
		IsNum:     true,
		Number:    val,
		Specifier: -1,
	}, nil
}

// parseIndicator parses an indicator reference, possibly with params and bracket index.
func (p *parser) parseIndicator() (*Operand, error) {
	nameToken := p.advance()
	name := nameToken.Value

	op := &Operand{
		Indicator: strings.ToLower(name),
		Params:    make(map[string]interface{}),
		Specifier: -1,
	}

	// Check for parenthesized parameters: name(...)
	if p.peek().Type == TokenLParen {
		p.advance() // consume '('
		if err := p.parseParams(op); err != nil {
			return nil, err
		}
	}

	// Cross-timeframe suffix as a separate token after params: sma(50)_weekly[-1]
	if p.peek().Type == TokenIdent {
		if tf, ok := timeframeSuffix(p.peek().Value); ok {
			p.advance()
			op.Timeframe = tf
		}
	}
	// Cross-timeframe suffix embedded in a bare column ident: Close_weekly[-1].
	// (Only when no params were parsed — indicators split their suffix above.)
	if op.Timeframe == "" {
		if base, tf, ok := splitTimeframeSuffix(op.Indicator); ok {
			op.Indicator = base
			op.Timeframe = tf
		}
	}

	// Check for bracket specifier: [n]
	if p.peek().Type == TokenLBracket {
		p.advance() // consume '['
		numToken, err := p.expect(TokenNumber)
		if err != nil {
			return nil, fmt.Errorf("expected number in bracket index: %w", err)
		}
		idx, err := strconv.Atoi(numToken.Value)
		if err != nil {
			return nil, fmt.Errorf("invalid bracket index %q: %w", numToken.Value, err)
		}
		op.Specifier = idx
		if _, err := p.expect(TokenRBracket); err != nil {
			return nil, fmt.Errorf("expected ']': %w", err)
		}
	}

	return op, nil
}

// timeframeTokens maps a `_<tf>` operand suffix to its normalized timeframe.
var timeframeTokens = map[string]string{
	"_daily":   "daily",
	"_weekly":  "weekly",
	"_monthly": "monthly",
	"_hourly":  "hourly",
}

// timeframeSuffix reports whether a standalone token (e.g. "_weekly") is a
// cross-timeframe qualifier and returns its normalized timeframe.
func timeframeSuffix(token string) (string, bool) {
	tf, ok := timeframeTokens[strings.ToLower(token)]
	return tf, ok
}

// splitTimeframeSuffix strips a trailing `_<tf>` from a bare column/indicator
// name (e.g. "close_weekly" → "close", "weekly"). Returns ok=false unchanged
// when the name carries no known timeframe suffix.
func splitTimeframeSuffix(name string) (string, string, bool) {
	lower := strings.ToLower(name)
	for suffix, tf := range timeframeTokens {
		if len(lower) > len(suffix) && strings.HasSuffix(lower, suffix) {
			return lower[:len(lower)-len(suffix)], tf, true
		}
	}
	return name, "", false
}

// parseParams parses the parameter list inside parentheses.
// Handles: (14), (14, "Close"), (sma1_length=5, sma2_length=35), (20, 2.0, type='upper')
func (p *parser) parseParams(op *Operand) error {
	// Handle empty params
	if p.peek().Type == TokenRParen {
		p.advance()
		return nil
	}

	positionalIdx := 0
	for {
		// Check if this is a key=value pair
		if p.peek().Type == TokenIdent && p.lookAhead(1).Type == TokenEquals {
			// Key = Value
			key := p.advance().Value // ident
			p.advance()              // =
			val, err := p.parseParamValue()
			if err != nil {
				return fmt.Errorf("parameter %q: %w", key, err)
			}
			op.Params[key] = val
		} else {
			// Positional parameter
			val, err := p.parseParamValue()
			if err != nil {
				return fmt.Errorf("positional param %d: %w", positionalIdx, err)
			}
			// Map first positional to "period", second depends on indicator
			if positionalIdx == 0 {
				op.Params["period"] = val
			} else {
				op.Params[fmt.Sprintf("_pos_%d", positionalIdx)] = val
			}
			positionalIdx++
		}

		// Check for comma or closing paren
		if p.peek().Type == TokenComma {
			p.advance() // consume ','
			continue
		}
		break
	}

	if p.peek().Type == TokenRParen {
		p.advance()
	}

	// Remap positional params for specific indicators
	remapPositionalParams(op)

	return nil
}

// parseParamValue parses a single parameter value (number, string, identifier,
// or nested indicator call like rsi(14) or ewo(sma1_length=5, sma2_length=35)).
func (p *parser) parseParamValue() (interface{}, error) {
	t := p.peek()
	switch t.Type {
	case TokenNumber:
		p.advance()
		return parseNumericValue(t.Value)
	case TokenString:
		p.advance()
		return t.Value, nil
	case TokenIdent:
		// Check if this is a nested indicator call like rsi(14) or ewo(sma1_length=5)
		if p.lookAhead(1).Type == TokenLParen {
			return p.parseIndicator()
		}
		p.advance()
		// Check for boolean literals
		lower := strings.ToLower(t.Value)
		if lower == "true" {
			return true, nil
		}
		if lower == "false" {
			return false, nil
		}
		return t.Value, nil
	default:
		return nil, fmt.Errorf("unexpected token %q in parameter value", t.Value)
	}
}

func (p *parser) lookAhead(offset int) Token {
	idx := p.pos + offset
	if idx < len(p.tokens) {
		return p.tokens[idx]
	}
	return Token{Type: TokenEOF}
}

// parseNumericValue converts a string to int or float64.
func parseNumericValue(s string) (interface{}, error) {
	if !strings.Contains(s, ".") {
		if v, err := strconv.Atoi(s); err == nil {
			return v, nil
		}
	}
	if v, err := strconv.ParseFloat(s, 64); err == nil {
		return v, nil
	}
	return nil, fmt.Errorf("not a number: %q", s)
}

// remapPositionalParams converts positional params to named params for specific indicators.
func remapPositionalParams(op *Operand) {
	ind := op.Indicator

	// Map "period" to indicator-specific param names
	if period, ok := op.Params["period"]; ok {
		switch ind {
		case "sma", "ema", "hma", "rsi", "roc", "atr", "cci", "willr", "volume_ratio", "ma_distance_pct", "harsi_close", "harsi_rsi", "harsi_charts_rsi", "harsi_charts_color", "harsi_charts_flip", "my_smoothed_rsi", "adx", "mfi", "mom", "stoch_rsi_k", "stoch_rsi_d", "plus_di", "minus_di", "natr", "linear_reg_slope", "linear_reg", "aroon_osc", "aroon_up", "aroon_down", "cmo", "stddev",
			// New single-period indicators
			"vwma", "zlema", "vidya", "mcginley", "dema", "tema", "wma", "trima", "rma",
			"trix", "cmf", "vortex_plus", "vortex_minus", "choppiness", "fisher", "vwap",
			// Percent Rank (percentile_rank.go)
			"percent_rank",
			// Tier-3 single-period indicators
			"hist_vol",
			// Tom DeMark oscillators (single period)
			"td_demarker", "td_rei",
			// Ported from Charts (indicator/charts_ports.go)
			"drawdown", "efficiency_ratio", "vhf", "minmax_norm", "iqr_position",
			"reg_slope", "reg_r2", "reg_residual", "hurst", "half_life":
			op.Params["timeperiod"] = period
			delete(op.Params, "period")
		case "fib_direction", "fib_depth", "fib_nearest": // the swing's bars (indicator/fib.go)
			op.Params["lookback"] = period
			delete(op.Params, "period")
		}
		if strings.HasPrefix(ind, "ma_slope_curve") {
			op.Params["ma_len"] = period
			delete(op.Params, "period")
		}
		if ind == "donchian_upper" || ind == "donchian_lower" || ind == "donchian_basis" || ind == "donchian_width" || ind == "donchian_position" {
			op.Params["length"] = period
			delete(op.Params, "period")
		}
		// Ported from Charts: frac_diff(d), trend_template('weekly'); valuation('p_ffo_fy1') names its series.
		if first, ok := map[string]string{"frac_diff": "d", "trend_template": "frame", "valuation": "key"}[ind]; ok {
			op.Params[first] = period
			delete(op.Params, "period")
		}
	}

	// cusum_*(k, h, baseline): Charts' Change Points' Drift k, Threshold h and Baseline HL (indicator/cusum.go).
	if ind == "cusum_mean" || ind == "cusum_vol" {
		for src, dst := range map[string]string{"period": "k", "_pos_1": "h", "_pos_2": "baseline"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// base_*(min_bars, tightness, max_height): Charts' Bases' shortest base, Max height (% of normal range) and Max
	// height (% of price) (indicator/bases.go).
	if strings.HasPrefix(ind, "base_") {
		for src, dst := range map[string]string{"period": "min_bars", "_pos_1": "tightness", "_pos_2": "max_height"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// trendlines_v2_*(period, pivots): Charts' Trendlines v2 settings (indicator/trendlines_v2.go).
	if strings.HasPrefix(ind, "trendlines_v2_") {
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["pivots"] = v
			delete(op.Params, "_pos_1")
		}
	}

	// kalman_trend*(window, band): Charts' Kalman Trend settings (indicator/kalman_trend.go).
	if strings.HasPrefix(ind, "kalman_trend") {
		for src, dst := range map[string]string{"period": "window", "_pos_1": "band"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// major_*(min_turns, years, swing_atr): Charts' Major Levels settings (indicator/major_levels.go).
	if strings.HasPrefix(ind, "major_") {
		for src, dst := range map[string]string{"period": "min_turns", "_pos_1": "years", "_pos_2": "swing_atr"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// harsi_decile(timeperiod, min_history), harsi_week_decile: HARSI MTF's RSI length and Min history
	// (indicator/harsi_decile.go).
	if ind == "harsi_decile" || ind == "harsi_week_decile" {
		for src, dst := range map[string]string{"period": "timeperiod", "_pos_1": "min_history"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// macd_sr_*(fast, slow, signal, lookback) — the MACD support/resistance
	// family shares one positional layout (see indicator/macd_sr.go).
	if strings.HasPrefix(ind, "macd_sr_") {
		for src, dst := range map[string]string{"period": "fast", "_pos_1": "slow", "_pos_2": "signal", "_pos_3": "lookback"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	}

	// Handle multi-positional indicators
	switch ind {
	case "macd", "macd_line", "macd_signal", "macd_histogram":
		// The three parts take macd's order too (indicator.macdParams reads either
		// spelling). Until 2026-12-15 their positional settings were dropped, so
		// macd_line(8, 21, 5) ran as 12/26/9.
		if v, ok := op.Params["period"]; ok {
			op.Params["fast_period"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["slow_period"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["signal_period"] = v
			delete(op.Params, "_pos_2")
		}
	case "bbands", "bb":
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["std_dev"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["type"] = v
			delete(op.Params, "_pos_2")
		}
	case "autocorr": // (lag, window): the lag first, as on Charts
		for src, dst := range map[string]string{"period": "lag", "_pos_1": "timeperiod"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	case "rank_roc", "pctl_dispersion", "band_persistence": // (period, then their own settings in Charts' order)
		second := map[string]string{"rank_roc": "lookback", "pctl_dispersion": "upper", "band_persistence": "pct"}[ind]
		for src, dst := range map[string]string{"period": "timeperiod", "_pos_1": second, "_pos_2": "lower"} {
			if src == "_pos_2" && ind != "pctl_dispersion" {
				continue
			}
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	case "bb_percent_b", "bb_width": // (period, std_dev), as bbands
		for src, dst := range map[string]string{"period": "timeperiod", "_pos_1": "std_dev"} {
			if v, ok := op.Params[src]; ok {
				op.Params[dst] = v
				delete(op.Params, src)
			}
		}
	case "sar", "psar", "sar_trend":
		if v, ok := op.Params["period"]; ok {
			op.Params["acceleration"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["max_acceleration"] = v
			delete(op.Params, "_pos_1")
		}
	case "supertrend", "supertrend_upper", "supertrend_lower", "supertrend_line":
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["multiplier"] = v
			delete(op.Params, "_pos_1")
		}
	case "harsi_flip", "harsi", "harsi_open", "harsi_high", "harsi_low":
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["smoothing"] = v
			delete(op.Params, "_pos_1")
		}
	case "stoch_k", "stoch_d":
		if v, ok := op.Params["period"]; ok {
			op.Params["fast_k_period"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["slow_k_period"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["slow_d_period"] = v
			delete(op.Params, "_pos_2")
		}
	case "harsi_charts_k", "harsi_charts_d":
		// harsi_charts_k(14, 3, 1) and harsi_charts_d(14, 3, 1, 3): stoch length, %K smoothing, candle smoothing, then %D's.
		for from, to := range map[string]string{"period": "stoch_length", "_pos_1": "smooth_k", "_pos_2": "candle_smoothing", "_pos_3": "smooth_d"} {
			if v, ok := op.Params[from]; ok {
				op.Params[to] = v
				delete(op.Params, from)
			}
		}
	case "harsi_charts_rsi", "harsi_charts_color", "harsi_charts_flip":
		// harsi_charts_rsi(14, 3, 80): length, candle smoothing, scale. Until 2026-12-16 the second and third were dropped.
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["candle_smoothing"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["scale"] = v
			delete(op.Params, "_pos_2")
		}
	case "slow_stoch_k", "slow_stoch_d":
		if v, ok := op.Params["period"]; ok {
			op.Params["smooth_k"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["smooth_d"] = v
			delete(op.Params, "_pos_1")
		}
	case "stddev":
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["nb_dev"] = v
			delete(op.Params, "_pos_1")
		}
	case "donchian_upper", "donchian_lower", "donchian_basis":
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["offset"] = v
			delete(op.Params, "_pos_1")
		}
	case "t3":
		if v, ok := op.Params["period"]; ok {
			op.Params["length"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["vfactor"] = v
			delete(op.Params, "_pos_1")
		}
	case "lsma", "slsma":
		if v, ok := op.Params["period"]; ok {
			op.Params["length"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["offset"] = v
			delete(op.Params, "_pos_1")
		}
	case "frama", "kama":
		// Add Alert writes `KAMA(df, length=20, ...)`: the first positional is
		// the old Python dataframe, dropped. A number there is the period, as in
		// every other MA (`kama(20)`, which the MA shortcuts write); it used to
		// be dropped too, so kama(20) ran as KAMA(21) and frama(20) as FRAMA(16).
		if v, ok := op.Params["period"]; ok {
			switch v.(type) {
			case int, float64:
				if _, named := op.Params["length"]; !named {
					op.Params["length"] = v
				}
			}
		}
		delete(op.Params, "period")
	case "alma":
		// alma(period, offset, sigma)
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["offset"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["sigma"] = v
			delete(op.Params, "_pos_2")
		}
	case "kalman":
		// kalman(sharp, k_period)
		if v, ok := op.Params["period"]; ok {
			op.Params["sharp"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["k_period"] = v
			delete(op.Params, "_pos_1")
		}
	case "ppo":
		// ppo(fast_period, slow_period)
		if v, ok := op.Params["period"]; ok {
			op.Params["fast_period"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["slow_period"] = v
			delete(op.Params, "_pos_1")
		}
	case "ult_osc":
		// ult_osc(period1, period2, period3)
		if v, ok := op.Params["period"]; ok {
			op.Params["period1"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["period2"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["period3"] = v
			delete(op.Params, "_pos_2")
		}
	case "chaikin_osc":
		// chaikin_osc(fast, slow)
		if v, ok := op.Params["period"]; ok {
			op.Params["fast"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["slow"] = v
			delete(op.Params, "_pos_1")
		}
	case "connors_rsi":
		// connors_rsi(rsi_period, streak_period, rank_period)
		if v, ok := op.Params["period"]; ok {
			op.Params["rsi_period"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["streak_period"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["rank_period"] = v
			delete(op.Params, "_pos_2")
		}
	case "keltner_upper", "keltner_middle", "keltner_lower":
		// keltner_*(timeperiod, mult, atr_period)
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["mult"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["atr_period"] = v
			delete(op.Params, "_pos_2")
		}
	case "fisher":
		// fisher(timeperiod, type); timeperiod already handled by the single-period
		// switch above, so only the second positional (the output type) remains.
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["type"] = v
			delete(op.Params, "_pos_1")
		}
	case "percentile":
		// percentile(timeperiod, percentile) — the value marking the Nth
		// percentile of the lookback window (see indicator/percentile_rank.go).
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["percentile"] = v
			delete(op.Params, "_pos_1")
		}
	case "zscore", "robust_zscore", "winsor_zscore":
		// First positional arg is the inner indicator (already parsed as *Operand);
		// remap it to the "input" key so resolveInput can find it. The second
		// positional is the lookback window, e.g. zscore(rsi(14), 30); without
		// this remap it fell through to the _pos_ cleanup below and was dropped,
		// silently defaulting the lookback to 20. robust_zscore/winsor_zscore share
		// this convention so they drop in for zscore (incl. the z-score wrap).
		if v, ok := op.Params["period"]; ok {
			op.Params["input"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["lookback"] = v
			delete(op.Params, "_pos_1")
		}
	case "rolling_median", "median", "mad", "skew", "kurtosis", "entropy":
		// Single-positional rolling stats: first positional is the window length,
		// e.g. skew(20) -> timeperiod=20 (mirrors the percentile case above).
		// "median" is the alias for rolling_median; aliases resolve at eval time,
		// not parse time, so the alias must be listed here or median(50) silently
		// drops the 50 and defaults to timeperiod=20.
		if v, ok := op.Params["period"]; ok {
			op.Params["timeperiod"] = v
			delete(op.Params, "period")
		}
	case "crossover", "crossunder", "cross", "gap", "gap_pct":
		// cross*(a, b) / gap*(a, b): first operand → "a", second → "b" (each a
		// nested indicator, column, or constant threshold).
		if v, ok := op.Params["period"]; ok {
			op.Params["a"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["b"] = v
			delete(op.Params, "_pos_1")
		}
	case "converging", "bars_to_cross", "relative_gap":
		// converge(a, b, length): two operands then the window length.
		// relative_gap also takes a fourth positional, the typical-gap span.
		if v, ok := op.Params["_pos_3"]; ok {
			op.Params["typical"] = v
			delete(op.Params, "_pos_3")
		}
		if v, ok := op.Params["period"]; ok {
			op.Params["a"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["b"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["length"] = v
			delete(op.Params, "_pos_2")
		}
	case "rising", "falling", "change", "highest", "lowest", "slope":
		// transform(input, length): first operand → "input" (nested/column),
		// second → "length".
		if v, ok := op.Params["period"]; ok {
			op.Params["input"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["length"] = v
			delete(op.Params, "_pos_1")
		}
	case "bars_since", "streak", "abs":
		// single operand → "input".
		if v, ok := op.Params["period"]; ok {
			op.Params["input"] = v
			delete(op.Params, "period")
		}
	case "ind_response_pctile", "ind_response_ratio", "ind_leg_price_pct",
		"ind_leg_move", "ind_leg_bars", "ind_leg_dir", "ind_leg_analogs", "ind_response_legs":
		// ind_*(input, history, reversal): first operand → "input"
		// (nested/column), then history (bars) and reversal (indicator units).
		if v, ok := op.Params["period"]; ok {
			op.Params["input"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["history"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["reversal"] = v
			delete(op.Params, "_pos_2")
		}
	case "coppock":
		// coppock(wma_period, roc1, roc2)
		if v, ok := op.Params["period"]; ok {
			op.Params["wma_period"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["roc1"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["roc2"] = v
			delete(op.Params, "_pos_2")
		}
	case "klinger", "klinger_signal":
		// klinger(fast, slow, signal)
		if v, ok := op.Params["period"]; ok {
			op.Params["fast"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["slow"] = v
			delete(op.Params, "_pos_1")
		}
		if v, ok := op.Params["_pos_2"]; ok {
			op.Params["signal"] = v
			delete(op.Params, "_pos_2")
		}
	case "hist_vol":
		// hist_vol(timeperiod, annual); timeperiod handled by the single-period
		// switch above, so only the second positional remains.
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["annual"] = v
			delete(op.Params, "_pos_1")
		}
	case "squeeze_on", "squeeze_off":
		// squeeze_*(bb_length, kc_length)
		if v, ok := op.Params["period"]; ok {
			op.Params["bb_length"] = v
			delete(op.Params, "period")
		}
		if v, ok := op.Params["_pos_1"]; ok {
			op.Params["kc_length"] = v
			delete(op.Params, "_pos_1")
		}
	case "squeeze_momentum":
		// squeeze_momentum(kc_length)
		if v, ok := op.Params["period"]; ok {
			op.Params["kc_length"] = v
			delete(op.Params, "period")
		}
	}

	// Clean up remaining positional params
	for k := range op.Params {
		if strings.HasPrefix(k, "_pos_") {
			delete(op.Params, k)
		}
	}
}
