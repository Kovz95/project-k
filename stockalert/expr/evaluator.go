package expr

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"stockalert/indicator"
)

// Evaluator evaluates parsed expressions against OHLCV data.
type Evaluator struct {
	registry *indicator.Registry
}

// NewEvaluator creates an Evaluator with the given indicator registry.
func NewEvaluator(registry *indicator.Registry) *Evaluator {
	return &Evaluator{registry: registry}
}

// EvalCondition evaluates a single condition string against OHLCV data.
// Returns true if the condition is met, false otherwise.
//
// Supports both expression form ("close[-1] > 0", "RSI(14)[-1] < 30") and
// catalog form ("price_above: 0", "price_below: 100") from the scanner/alerts UI.
// Also handles compound boolean expressions with "and"/"or" such as those
// produced by catalog expansions like price_cross_above_ma.
func (e *Evaluator) EvalCondition(data *indicator.OHLCV, condition string, ctx map[string]interface{}) (bool, error) {
	if expanded := ExpandCatalogCondition(condition); expanded != "" {
		condition = expanded
	}

	// Handle compound "and"/"or" expressions (e.g. "(A) and (B)") before
	// attempting single-comparison parsing, since ParseCondition only handles
	// one comparison operator at the top level.
	if result, handled, err := e.tryEvalCompound(data, condition, ctx); handled {
		return result, err
	}

	comp, err := ParseCondition(condition)
	if err != nil {
		return false, fmt.Errorf("parse condition: %w", err)
	}
	return e.evalComparison(data, comp, ctx)
}

// tryEvalCompound attempts to evaluate a compound boolean expression like
// "(A) and (B)" or "(A) or (B)". Returns (result, true, err) when a top-level
// "and"/"or" keyword is found, or (false, false, nil) when none is present.
func (e *Evaluator) tryEvalCompound(data *indicator.OHLCV, condition string, ctx map[string]interface{}) (bool, bool, error) {
	op, left, right := splitOnBoolKeyword(condition)
	if op == "" {
		return false, false, nil
	}

	leftResult, err := e.EvalCondition(data, left, ctx)
	if err != nil {
		return false, true, fmt.Errorf("left side of %s: %w", op, err)
	}

	// Short-circuit evaluation
	if op == "and" && !leftResult {
		return false, true, nil
	}
	if op == "or" && leftResult {
		return true, true, nil
	}

	rightResult, err := e.EvalCondition(data, right, ctx)
	if err != nil {
		return false, true, fmt.Errorf("right side of %s: %w", op, err)
	}

	if op == "and" {
		return leftResult && rightResult, true, nil
	}
	return leftResult || rightResult, true, nil
}

// splitOnBoolKeyword scans s for the lowest-precedence boolean operator at
// paren/bracket depth 0. OR/| has lower precedence than AND/&, so we split
// on the last top-level OR first. If no OR is found, we split on the last
// top-level AND. Splitting on the *last* occurrence (rightmost) makes the
// parse left-associative: "A or B or C" becomes "(A or B) or C".
//
// Returns the keyword and the trimmed left/right sub-expressions with their
// outer parentheses stripped, or ("", "", "") if no top-level boolean keyword
// is found.
func splitOnBoolKeyword(s string) (op, left, right string) {
	lower := strings.ToLower(s)

	// Track the rightmost positions for each operator class.
	lastOrPos := -1
	lastOrLen := 0
	lastAndPos := -1
	lastAndLen := 0

	depth := 0
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == '(' || ch == '[' {
			depth++
		} else if ch == ')' || ch == ']' {
			depth--
		} else if depth == 0 {
			if strings.HasPrefix(lower[i:], " or ") {
				lastOrPos = i
				lastOrLen = 4 // len(" or ")
			} else if ch == '|' {
				lastOrPos = i
				lastOrLen = 1
			} else if strings.HasPrefix(lower[i:], " and ") {
				lastAndPos = i
				lastAndLen = 5 // len(" and ")
			} else if ch == '&' {
				lastAndPos = i
				lastAndLen = 1
			}
		}
	}

	// Split on OR first (lower precedence), then AND.
	if lastOrPos >= 0 {
		l := stripOuterParens(strings.TrimSpace(s[:lastOrPos]))
		r := stripOuterParens(strings.TrimSpace(s[lastOrPos+lastOrLen:]))
		return "or", l, r
	}
	if lastAndPos >= 0 {
		l := stripOuterParens(strings.TrimSpace(s[:lastAndPos]))
		r := stripOuterParens(strings.TrimSpace(s[lastAndPos+lastAndLen:]))
		return "and", l, r
	}
	return "", "", ""
}

// SplitBool is how a compound condition is read: op "and" or "or" with its two
// sides, or "" when the condition is a single test.
func SplitBool(condition string) (op, left, right string) {
	return splitOnBoolKeyword(condition)
}

// stripOuterParens removes one layer of surrounding parentheses from s if they
// are balanced and wrap the entire expression.
func stripOuterParens(s string) string {
	s = strings.TrimSpace(s)
	if len(s) < 2 || s[0] != '(' || s[len(s)-1] != ')' {
		return s
	}
	inner := s[1 : len(s)-1]
	depth := 0
	for _, ch := range inner {
		if ch == '(' {
			depth++
		} else if ch == ')' {
			depth--
			if depth < 0 {
				return s
			}
		}
	}
	if depth != 0 {
		return s
	}
	return inner
}

// EvalConditionList evaluates a list of conditions with combination logic.
//
// Combination examples:
//   - "" or "AND" — all must be true
//   - "OR" — any must be true
//   - "1 AND 2" — conditions 1 and 2
//   - "1 AND (2 OR 3)" — complex boolean
func (e *Evaluator) EvalConditionList(
	data *indicator.OHLCV,
	conditions []string,
	combination string,
	ctx map[string]interface{},
) (bool, error) {
	result, _, err := e.EvalConditionListDiag(data, conditions, combination, ctx)
	return result, err
}

// EvalConditionListDiag is EvalConditionList that also returns, for diagnostics,
// the error string of each condition that failed to evaluate (parse error,
// unknown indicator, recovered go-talib panic, operand resolution failure).
//
// Firing behavior is IDENTICAL to EvalConditionList: a failed condition still
// evaluates to false, is still combined normally (so an OR group can still fire
// on another condition), and the returned error is still nil. The diagnostics
// are a separate channel so callers can record silently-broken conditions (e.g.
// into an audit row) instead of them looking like a legitimate non-trigger.
// NaN results (insufficient data) are NOT errors and produce no diagnostic.
func (e *Evaluator) EvalConditionListDiag(
	data *indicator.OHLCV,
	conditions []string,
	combination string,
	ctx map[string]interface{},
) (bool, []string, error) {
	if len(conditions) == 0 {
		return false, nil, nil
	}

	// Evaluate each condition
	results := make([]bool, len(conditions))
	var diagnostics []string
	for i, cond := range conditions {
		result, err := e.EvalCondition(data, cond, ctx)
		if err != nil {
			// Failed conditions evaluate to false (matching Python behavior).
			results[i] = false
			diagnostics = append(diagnostics, fmt.Sprintf("condition %d (%q): %v", i+1, cond, err))
		} else {
			results[i] = result
		}
	}

	// Single condition
	if len(results) == 1 {
		return results[0], diagnostics, nil
	}

	return combineBoolResults(results, combination), diagnostics, nil
}

// evalComparison evaluates a single comparison against OHLCV data.
func (e *Evaluator) evalComparison(data *indicator.OHLCV, comp *Comparison, ctx map[string]interface{}) (bool, error) {
	val1, err := e.resolveOperand(data, comp.Left, ctx)
	if err != nil {
		return false, fmt.Errorf("resolve left operand: %w", err)
	}

	val2, err := e.resolveOperand(data, comp.Right, ctx)
	if err != nil {
		return false, fmt.Errorf("resolve right operand: %w", err)
	}

	// NaN values result in false comparison (matching Python behavior)
	if math.IsNaN(val1) || math.IsNaN(val2) {
		return false, nil
	}

	return compareValues(val1, comp.Op, val2)
}

// resolveOperand computes the scalar value for an operand.
func (e *Evaluator) resolveOperand(data *indicator.OHLCV, op *Operand, ctx map[string]interface{}) (float64, error) {
	if op.IsNum {
		return op.Number, nil
	}

	// Arithmetic node: resolve both sides to scalars (each with its own bracket
	// specifier already applied) and combine. NaN propagates, so a comparison
	// against an incomputable side fails safe to false in evalComparison.
	if op.ArithOp != "" {
		l, err := e.resolveOperand(data, op.ArithLeft, ctx)
		if err != nil {
			return math.NaN(), fmt.Errorf("arithmetic left: %w", err)
		}
		r, err := e.resolveOperand(data, op.ArithRight, ctx)
		if err != nil {
			return math.NaN(), fmt.Errorf("arithmetic right: %w", err)
		}
		return applyArith(l, op.ArithOp, r), nil
	}

	// Check if it's a price column
	series, err := e.computeSeries(data, op, ctx)
	if err != nil {
		return math.NaN(), err
	}

	// Apply specifier to get scalar value
	s := indicator.NewSeries(series)
	val := s.At(op.Specifier)
	if math.IsNaN(val) {
		return math.NaN(), nil
	}
	return val, nil
}

// computeCrossTimeframe computes a `_<tf>`-qualified operand on the referenced
// timeframe's data and date-aligns the result onto the primary series. If no
// data is available for that timeframe it fails safe with an all-NaN series
// (which never fires) rather than silently comparing the wrong timeframe.
func (e *Evaluator) computeCrossTimeframe(data *indicator.OHLCV, op *Operand, ctx map[string]interface{}) ([]float64, error) {
	tfData := timeframeData(ctx, op.Timeframe)
	if tfData == nil || tfData.Len() == 0 {
		return nanSeries(data.Len()), nil
	}
	base := *op // compute without the suffix to avoid infinite recursion
	base.Timeframe = ""
	otherSeries, err := e.computeSeries(tfData, &base, ctx)
	if err != nil {
		return nil, err
	}
	return alignSeries(tfData.Dates, otherSeries, data.Dates), nil
}

// timeframeData looks up the OHLCV for a normalized timeframe in the eval ctx.
func timeframeData(ctx map[string]interface{}, tf string) *indicator.OHLCV {
	if ctx == nil {
		return nil
	}
	m, ok := ctx[CrossTimeframeDataKey].(map[string]*indicator.OHLCV)
	if !ok {
		return nil
	}
	return m[tf]
}

// nanSeries returns a length-n series of NaN.
func nanSeries(n int) []float64 {
	s := make([]float64, n)
	for i := range s {
		s[i] = math.NaN()
	}
	return s
}

// indicatorAliases maps alternative names to the canonical registry name.
var indicatorAliases = map[string]string{
	"bb":     "bbands",
	"psar":   "sar",
	"harsi":  "harsi_flip",
	"median": "rolling_median",
}

// resolveIndicatorName returns the canonical indicator name for registry lookup.
func resolveIndicatorName(name string) string {
	if canonical, ok := indicatorAliases[name]; ok {
		return canonical
	}
	return name
}

// CrossTimeframeDataKey is the ctx key holding a map[normalizedTimeframe]*OHLCV
// used to resolve cross-timeframe operands (e.g. `sma(50)_weekly`). The alert
// checker populates it — with Dates — for alerts whose conditions reference a
// `_<tf>` suffix, and should include the primary timeframe too so a suffix that
// matches the primary resolves to an identity alignment.
const CrossTimeframeDataKey = "_timeframe_data"

// computeSeries computes the indicator or column series for an operand.
func (e *Evaluator) computeSeries(data *indicator.OHLCV, op *Operand, ctx map[string]interface{}) ([]float64, error) {
	// Cross-timeframe operand: compute it on the referenced timeframe's data,
	// then date-align the result back onto the primary series' bars.
	if op.Timeframe != "" {
		return e.computeCrossTimeframe(data, op, ctx)
	}

	name := resolveIndicatorName(op.Indicator)

	// Check if it's a price column
	switch name {
	case "close", "open", "high", "low", "volume":
		col, err := data.Column(capitalize(name))
		if err != nil {
			return nil, err
		}
		return col, nil
	}

	// Look up indicator in registry
	fn, ok := e.registry.Get(name)
	if !ok {
		return nil, fmt.Errorf("unknown indicator %q", name)
	}

	// Build params map - merge operand params with context
	params := make(map[string]interface{})
	for k, v := range op.Params {
		params[k] = v
	}
	if ctx != nil {
		// Only pass through specific context keys like "ticker"
		if ticker, ok := ctx["ticker"]; ok {
			params["ticker"] = ticker
		}
	}

	// Resolve any nested *Operand param values to computed series.
	// e.g. zscore(rsi(14), lookback=20) stores rsi operand under "input";
	// sma(period=20, input=rsi(14)) stores rsi operand under "input".
	for key, val := range params {
		if nestedOp, ok := val.(*Operand); ok {
			nestedSeries, err := e.computeSeries(data, nestedOp, ctx)
			if err != nil {
				return nil, fmt.Errorf("nested indicator param %q: %w", key, err)
			}
			// An index inside the call says which bar it reads: abs(x[-2]) is
			// x two bars back, so the series moves k−1 bars later. [-1] (and no
			// index) is the bar itself. Before, any inner index was dropped.
			if nestedOp.Specifier < -1 {
				nestedSeries = indicator.Shift(nestedSeries, -nestedOp.Specifier-1)
			}
			params["_computed_"+key] = nestedSeries
			delete(params, key)
		}
	}

	var (
		out []float64
		err error
	)
	if lead := nestedLead(data, params); lead > 0 {
		out, err = callFromFirstReading(name, fn, data, params, lead)
	} else {
		out, err = callIndicator(name, fn, data, params)
	}
	if err == nil {
		if runs := nestedRuns(data, params); len(runs) > 1 && emptyAfterGap(out, runs) {
			return callPerFiniteRun(name, fn, data, params, runs), nil
		}
	}
	return out, err
}

// callIndicator runs one registry function, turning a go-talib panic (data too short for the period) into an error.
func callIndicator(name string, fn indicator.IndicatorFunc, data *indicator.OHLCV, params map[string]interface{}) (series []float64, callErr error) {
	defer func() {
		if r := recover(); r != nil {
			series, callErr = nil, fmt.Errorf("indicator %q panicked (data may be too short): %v", name, r)
		}
	}()
	return fn(data, params)
}

// nestedLead is how many bars the nested inputs (params["_computed_*"]) have no reading for before their first one:
// an indicator's warm-up, like rsi(14)'s first 14 bars. 0 when there are none, or one isn't a series of every bar.
func nestedLead(data *indicator.OHLCV, params map[string]interface{}) int {
	lead := 0
	for k, v := range params {
		if !strings.HasPrefix(k, "_computed_") {
			continue
		}
		s, ok := v.([]float64)
		if !ok || len(s) != data.Len() {
			return 0
		}
		lead = max(lead, indicator.LeadingNaN(s))
	}
	return lead
}

// callFromFirstReading runs a function on nested inputs from their first reading on, with the bars before it empty.
// Many functions keep a running sum (go-talib's WMA, STDDEV, LINEARREG…), which one NaN turns into NaN for every bar
// after: hma(input=rsi(14)) had no value at all. Run on the bars from the first reading, they give what they give on
// a price series that starts there. A function that doesn't answer with one value per bar it was given runs on every
// bar, as before.
func callFromFirstReading(name string, fn indicator.IndicatorFunc, data *indicator.OHLCV, params map[string]interface{}, lead int) ([]float64, error) {
	n := data.Len()
	if lead >= n {
		return nanSeries(n), nil
	}
	trimmed := make(map[string]interface{}, len(params))
	for k, v := range params {
		if s, ok := v.([]float64); ok && strings.HasPrefix(k, "_computed_") {
			v = s[lead:]
		}
		trimmed[k] = v
	}
	part, err := callIndicator(name, fn, data.From(lead), trimmed)
	if err != nil || len(part) != n-lead {
		return callIndicator(name, fn, data, params)
	}
	out := nanSeries(n)
	copy(out[lead:], part)
	return out, nil
}

// nestedRuns are the stretches [start, end) on which every nested input has a reading. Nil when there are no nested
// inputs or one isn't a series of every bar.
func nestedRuns(data *indicator.OHLCV, params map[string]interface{}) [][2]int {
	var ins [][]float64
	for k, v := range params {
		if !strings.HasPrefix(k, "_computed_") {
			continue
		}
		s, ok := v.([]float64)
		if !ok || len(s) != data.Len() {
			return nil
		}
		ins = append(ins, s)
	}
	if len(ins) == 0 {
		return nil
	}
	var runs [][2]int
	start := -1
	for i := 0; i <= data.Len(); i++ {
		ok := i < data.Len()
		for _, s := range ins {
			if ok && math.IsNaN(s[i]) {
				ok = false
			}
		}
		switch {
		case ok && start < 0:
			start = i
		case !ok && start >= 0:
			runs = append(runs, [2]int{start, i})
			start = -1
		}
	}
	return runs
}

// emptyAfterGap: the function has no reading anywhere after its inputs' first gap, though they have readings again.
// That is a running sum turned NaN for good by one missing value (go-talib's SMA, WMA, STDDEV…).
func emptyAfterGap(out []float64, runs [][2]int) bool {
	for i := runs[1][0]; i < len(out); i++ {
		if !math.IsNaN(out[i]) {
			return false
		}
	}
	return true
}

// callPerFiniteRun runs a function on each stretch where its nested inputs have readings, as on a series that starts
// there, with the gaps empty: a gap restarts it. A frozen price leaves an RSI with no reading for a spell
// (indicator/frozen.go), and sma(input=rsi(14)) would otherwise have none for the rest of its history. A stretch the
// function can't compute (too short for its period) stays empty.
func callPerFiniteRun(name string, fn indicator.IndicatorFunc, data *indicator.OHLCV, params map[string]interface{}, runs [][2]int) []float64 {
	out := nanSeries(data.Len())
	for _, r := range runs {
		part := make(map[string]interface{}, len(params))
		for k, v := range params {
			if s, ok := v.([]float64); ok && strings.HasPrefix(k, "_computed_") {
				v = s[r[0]:r[1]]
			}
			part[k] = v
		}
		vals, err := callIndicator(name, fn, data.From(r[0]).Slice(r[1]-r[0]), part)
		if err != nil || len(vals) != r[1]-r[0] {
			continue
		}
		copy(out[r[0]:r[1]], vals)
	}
	return out
}

// applyArith combines two scalars with a binary arithmetic operator. NaN inputs
// propagate to NaN; division by zero yields NaN (rather than ±Inf) so downstream
// comparisons fail safe to false.
func applyArith(a float64, op string, b float64) float64 {
	switch op {
	case "+":
		return a + b
	case "-":
		return a - b
	case "*":
		return a * b
	case "/":
		if b == 0 {
			return math.NaN()
		}
		return a / b
	default:
		return math.NaN()
	}
}

// Compare is how a condition's operator reads two values.
func Compare(a float64, op string, b float64) (bool, error) { return compareValues(a, op, b) }

// compareValues performs the comparison operation.
func compareValues(a float64, op string, b float64) (bool, error) {
	switch op {
	case ">":
		return a > b, nil
	case "<":
		return a < b, nil
	case ">=":
		return a >= b, nil
	case "<=":
		return a <= b, nil
	case "==":
		return a == b, nil
	case "!=":
		return a != b, nil
	default:
		return false, fmt.Errorf("unknown operator %q", op)
	}
}

// combineBoolResults applies combination logic to a list of boolean results.
func combineBoolResults(results []bool, combination string) bool {
	combination = strings.TrimSpace(combination)

	// Normalize
	if combination == "" || combination == "1" {
		combination = "AND"
	}

	upper := strings.ToUpper(combination)

	// Simple AND/OR
	if upper == "AND" {
		for _, r := range results {
			if !r {
				return false
			}
		}
		return true
	}
	if upper == "OR" {
		for _, r := range results {
			if r {
				return true
			}
		}
		return false
	}

	// Complex expression like "1 AND (2 OR 3)"
	return evalBoolExpr(results, combination)
}

// evalBoolExpr evaluates a boolean expression like "1 AND (2 OR 3)"
// where numbers refer to 1-based condition indices.
func evalBoolExpr(results []bool, expr string) bool {
	// Replace condition numbers with their boolean values
	// Use word boundaries to avoid "10" matching "1"
	replaced := expr
	for i := len(results); i >= 1; i-- {
		re := regexp.MustCompile(`\b` + strconv.Itoa(i) + `\b`)
		val := "false"
		if results[i-1] {
			val = "true"
		}
		replaced = re.ReplaceAllString(replaced, val)
	}

	// Parse and evaluate the boolean expression
	result, err := parseBoolExpr(replaced)
	if err != nil {
		// Fallback to AND
		for _, r := range results {
			if !r {
				return false
			}
		}
		return true
	}
	return result
}

// parseBoolExpr evaluates a simple boolean expression containing true/false, AND, OR, NOT, and parentheses.
func parseBoolExpr(expr string) (bool, error) {
	expr = strings.TrimSpace(expr)
	tokens := tokenizeBoolExpr(expr)
	bp := &boolParser{tokens: tokens, pos: 0}
	result, err := bp.parseOr()
	if err != nil {
		return false, err
	}
	return result, nil
}

type boolParser struct {
	tokens []string
	pos    int
}

func (bp *boolParser) peek() string {
	if bp.pos < len(bp.tokens) {
		return bp.tokens[bp.pos]
	}
	return ""
}

func (bp *boolParser) advance() string {
	t := bp.peek()
	bp.pos++
	return t
}

func (bp *boolParser) parseOr() (bool, error) {
	left, err := bp.parseAnd()
	if err != nil {
		return false, err
	}
	for strings.ToUpper(bp.peek()) == "OR" {
		bp.advance()
		right, err := bp.parseAnd()
		if err != nil {
			return false, err
		}
		left = left || right
	}
	return left, nil
}

func (bp *boolParser) parseAnd() (bool, error) {
	left, err := bp.parseNot()
	if err != nil {
		return false, err
	}
	for strings.ToUpper(bp.peek()) == "AND" {
		bp.advance()
		right, err := bp.parseNot()
		if err != nil {
			return false, err
		}
		left = left && right
	}
	return left, nil
}

func (bp *boolParser) parseNot() (bool, error) {
	if strings.ToUpper(bp.peek()) == "NOT" {
		bp.advance()
		val, err := bp.parsePrimary()
		if err != nil {
			return false, err
		}
		return !val, nil
	}
	return bp.parsePrimary()
}

func (bp *boolParser) parsePrimary() (bool, error) {
	t := bp.peek()
	tUpper := strings.ToUpper(t)

	if tUpper == "TRUE" {
		bp.advance()
		return true, nil
	}
	if tUpper == "FALSE" {
		bp.advance()
		return false, nil
	}
	if t == "(" {
		bp.advance()
		result, err := bp.parseOr()
		if err != nil {
			return false, err
		}
		if bp.peek() == ")" {
			bp.advance()
		}
		return result, nil
	}
	return false, fmt.Errorf("unexpected token in boolean expression: %q", t)
}

// tokenizeBoolExpr splits a boolean expression into tokens.
func tokenizeBoolExpr(expr string) []string {
	var tokens []string
	expr = strings.TrimSpace(expr)
	i := 0
	for i < len(expr) {
		ch := expr[i]
		if ch == ' ' || ch == '\t' {
			i++
			continue
		}
		if ch == '(' || ch == ')' {
			tokens = append(tokens, string(ch))
			i++
			continue
		}
		// Read word
		j := i
		for j < len(expr) && expr[j] != ' ' && expr[j] != '(' && expr[j] != ')' {
			j++
		}
		tokens = append(tokens, expr[i:j])
		i = j
	}
	return tokens
}

// capitalize returns the string with the first letter uppercased.
func capitalize(s string) string {
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}
