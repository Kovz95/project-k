package alert

import (
	"fmt"
	"regexp"
	"strings"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"
)

// A signal is what an alert can tell you, one side at a time: a timeframe and a
// condition that only points one way. "RSI under 30 or over 70" is two signals,
// and so is a HARSI flip "either way". Signal Performance, the Dashboard and the
// replay all count by signal (reit-viz/docs/signal-performance-and-direction-ranks-plan.md §4).
//
//   - an OR alert counts for each condition that was met;
//   - an AND alert, or one over several timeframes, is one signal as a whole;
//   - a condition that fires in two directions is split into two narrower
//     conditions (SplitSides), each a condition the evaluator can run.

// Signal is one thing an alert watches for.
type Signal struct {
	Timeframe string // hourly | daily | weekly | monthly
	Condition string // one-sided; "" legs never occur
	// Mixed is set for an alert over several timeframe groups. Condition is then
	// a description ("[weekly] … and [daily] …") and only the whole alert can be
	// evaluated.
	Mixed bool
}

// Which way a signal is read unless the user says otherwise.
const (
	ReadUp   = "up"
	ReadDown = "down"
	ReadNone = "" // no direction of its own: "just watch"
)

// AlertSignals lists the signals an alert watches for, in the order they are written.
func AlertSignals(a *db.Alert) ([]Signal, error) {
	if HasMixedTimeframeGroups(a.MixedTimeframeParams) {
		params, err := ParseMixedTimeframeParams(a.MixedTimeframeParams)
		if err != nil {
			return nil, err
		}
		return []Signal{{Timeframe: alertTimeframe(a), Condition: describeGroups(params), Mixed: true}}, nil
	}
	conds, err := ExtractConditions(a.Conditions)
	if err != nil {
		return nil, err
	}
	return conditionSignals(conds, textStr(a.CombinationLogic), alertTimeframe(a)), nil
}

func alertTimeframe(a *db.Alert) string {
	if tf := textStr(a.Timeframe); tf != "" {
		return NormalizeTimeframe(tf)
	}
	return "daily"
}

// conditionSignals: the signals of a plain alert's conditions.
func conditionSignals(conds []string, logic, timeframe string) []Signal {
	var kept []string
	for _, c := range conds {
		if c = tidyCondition(c); c != "" {
			kept = append(kept, c)
		}
	}
	if len(kept) == 0 {
		return nil
	}
	var parts []string
	switch {
	case len(kept) == 1:
		parts = SplitSides(kept[0])
	case isOr(logic):
		for _, c := range kept {
			parts = append(parts, SplitSides(c)...)
		}
	default:
		// "" and "AND" are all of them; "1 AND (2 OR 3)" is kept as written.
		parts = []string{joinConditions(kept, logic)}
	}
	seen := map[string]bool{}
	var out []Signal
	for _, c := range parts {
		if seen[c] {
			continue
		}
		seen[c] = true
		out = append(out, Signal{Timeframe: timeframe, Condition: c})
	}
	return out
}

func isOr(logic string) bool { return strings.EqualFold(strings.TrimSpace(logic), "or") }

var logicNumberRE = regexp.MustCompile(`\d+`)

// joinConditions writes several conditions as the one condition they make.
func joinConditions(conds []string, logic string) string {
	logic = strings.TrimSpace(logic)
	if logic != "" && !strings.EqualFold(logic, "and") && logicNumberRE.MatchString(logic) {
		ok := true
		joined := logicNumberRE.ReplaceAllStringFunc(strings.ToLower(logic), func(n string) string {
			i := 0
			fmt.Sscanf(n, "%d", &i)
			if i < 1 || i > len(conds) {
				ok = false
				return n
			}
			return "(" + conds[i-1] + ")"
		})
		if ok {
			return joined
		}
	}
	wrapped := make([]string, len(conds))
	for i, c := range conds {
		wrapped[i] = "(" + c + ")"
	}
	if isOr(logic) {
		return strings.Join(wrapped, " or ")
	}
	return strings.Join(wrapped, " and ")
}

func describeGroups(p *MixedTimeframeParams) string {
	var groups []string
	for _, g := range p.TimeframeGroups {
		sep := " and "
		if isOr(g.CombinationLogic) {
			sep = " or "
		}
		conds := make([]string, 0, len(g.Conditions))
		for _, c := range g.Conditions {
			if c = tidyCondition(c); c != "" {
				conds = append(conds, c)
			}
		}
		groups = append(groups, fmt.Sprintf("[%s] %s", NormalizeTimeframe(g.Timeframe), strings.Join(conds, sep)))
	}
	sep := " and "
	if isOr(p.InterGroupLogic) {
		sep = " or "
	}
	return strings.Join(groups, sep)
}

var spaceRunRE = regexp.MustCompile(`\s+`)

// tidyCondition: a catalog name becomes the condition it stands for, and spacing
// never makes two signals out of one.
func tidyCondition(c string) string {
	c = spaceRunRE.ReplaceAllString(strings.TrimSpace(c), " ")
	if full := expr.ExpandCatalogCondition(c); full != "" {
		c = full
	}
	return stripParens(c)
}

// stripParens removes brackets around the whole condition.
func stripParens(c string) string {
	for len(c) > 1 && c[0] == '(' && c[len(c)-1] == ')' {
		depth := 0
		for i := 0; i < len(c)-1; i++ {
			if c[i] == '(' {
				depth++
			} else if c[i] == ')' {
				depth--
			}
			if depth == 0 {
				return c // the first bracket closes before the end
			}
		}
		c = strings.TrimSpace(c[1 : len(c)-1])
	}
	return c
}

// ---------------------------------------------------------------------------
// Sides

// sideRule says how an indicator carries a direction that its condition may
// leave open.
type sideRule struct {
	// signed: above zero is up, below zero is down (pivot_sr, supertrend, …).
	signed bool
	// codes: the value that means each side (harsi_flip: 2 up, 1 down).
	up, down float64
	// upFn and downFn: the indicators that are this one's two halves, with the
	// same arguments (cross = crossover + crossunder).
	upFn, downFn string
	// byClose: an event with no side of its own. The bar that made it says which
	// way price went through.
	byClose bool
	// undirected: fires for two reasons, neither of them up or down.
	undirected bool
}

// sideRules holds every indicator whose value is a code or an event that can go
// either way. TestEveryCodedIndicatorHasASideRule fails when a new one is missing.
var sideRules = map[string]sideRule{
	"harsi_flip":                 {up: 2, down: 1},
	"harsi_charts_flip":          {up: 2, down: 1},
	"pivot_sr":                   {signed: true},
	"pivot_sr_crossover":         {signed: true},
	"pivot_sr_proximity":         {signed: true},
	"supertrend":                 {signed: true},
	"sar_trend":                  {signed: true},
	"trend_magic_signal":         {signed: true},
	"ichimoku_cloud_signal":      {signed: true},
	"kalman_roc_stoch_crossover": {signed: true},
	"kalman_roc_stoch_signal":    {signed: true},
	"obv_macd_signal":            {signed: true},
	"td_setup":                   {signed: true},
	"td_countdown":               {signed: true},
	"td_perfection":              {signed: true},
	"td_combo":                   {signed: true},
	"ind_leg_dir":                {signed: true},
	"ha_color":                   {signed: true},     // 1 a green Heikin-Ashi candle, -1 a red one
	"ha_flip":                    {signed: true},     // 1 turned green, -1 turned red
	"fib_direction":              {signed: true},     // 1 the swing went up, -1 down
	"cusum_mean":                 {signed: true},     // 1 the returns' mean shifted up, -1 down
	"cusum_vol":                  {undirected: true}, // volatility up or down: no way for the price
	"base_break":                 {signed: true},     // 1 a break up out of a base, -1 down
	"cross":                      {upFn: "crossover", downFn: "crossunder"},
	"macd_sr_new_level":          {upFn: "macd_sr_new_support", downFn: "macd_sr_new_resistance"},
	"auto_trendline_cross_any":   {byClose: true},
	"auto_trendline_cross_upper": {byClose: true},
	"auto_trendline_cross_lower": {byClose: true},
	"auto_trendline_new":         {undirected: true},
	// Counts and sizes of a move, whichever way it went.
	"streak":     {undirected: true},
	"bars_since": {undirected: true},
}

const (
	closedUp   = "Close[-1] > Close[-2]"
	closedDown = "Close[-1] < Close[-2]"
)

// SplitSides turns a condition into the one-sided conditions it is made of; a
// condition that only points one way comes back as it is.
func SplitSides(condition string) []string {
	c := tidyCondition(condition)
	if op, left, right := expr.SplitBool(c); op == "or" {
		return append(SplitSides(left), SplitSides(right)...)
	} else if op != "" {
		return []string{c}
	}
	comp, err := expr.ParseCondition(c)
	if err != nil || comp.Left == nil || comp.Right == nil {
		return []string{c}
	}
	fn, call := comp.Left.Indicator, c
	if i := topLevelOperator(c); i > 0 {
		call = strings.TrimSpace(c[:i])
	}
	rule, ok := sideRules[fn]
	if !ok || rule.undirected {
		return []string{c}
	}

	switch {
	case rule.upFn != "":
		if !holds(comp, 1) || holds(comp, 0) {
			return []string{c} // "no cross"
		}
		return []string{swapCall(c, fn, rule.upFn), swapCall(c, fn, rule.downFn)}
	case rule.byClose:
		if !holds(comp, 1) || holds(comp, 0) {
			return []string{c}
		}
		return []string{"(" + c + ") and (" + closedUp + ")", "(" + c + ") and (" + closedDown + ")"}
	case rule.signed:
		if !comp.Right.IsNum {
			if comp.Op != "!=" { // supertrend[-1] != supertrend[-2]
				return []string{c}
			}
		} else if !holdsForAny(comp, 1) || !holdsForAny(comp, -1) {
			return []string{c}
		}
		return []string{"(" + c + ") and (" + call + " > 0)", "(" + c + ") and (" + call + " < 0)"}
	default:
		if !comp.Right.IsNum || holds(comp, 0) || !holds(comp, rule.up) || !holds(comp, rule.down) {
			return []string{c}
		}
		return []string{fmt.Sprintf("%s == %g", call, rule.up), fmt.Sprintf("%s == %g", call, rule.down)}
	}
}

// topLevelOperator is where the comparison starts, outside brackets.
func topLevelOperator(s string) int {
	depth := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(', '[':
			depth++
		case ')', ']':
			depth--
		case '<', '>', '=', '!':
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

func swapCall(c, from, to string) string {
	re := regexp.MustCompile(`(?i)\b` + regexp.QuoteMeta(from) + `\(`)
	return re.ReplaceAllLiteralString(c, to+"(")
}

func holds(comp *expr.Comparison, value float64) bool {
	if !comp.Right.IsNum {
		return false
	}
	ok, err := expr.Compare(value, comp.Op, comp.Right.Number)
	return err == nil && ok
}

// holdsForAny: the comparison can be true on that side of zero.
func holdsForAny(comp *expr.Comparison, sign float64) bool {
	for v := 1.0; v <= 20; v++ {
		if holds(comp, sign*v) {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------------------
// Which way a signal is read

// oscillatorZones: below low is oversold (read up), above high is overbought
// (read down). In between, higher reads up.
var oscillatorZones = map[string][2]float64{
	"rsi": {40, 60}, "my_smoothed_rsi": {40, 60}, "connors_rsi": {30, 70}, "mfi": {35, 65},
	"stoch_k": {30, 70}, "stoch_d": {30, 70}, "slow_stoch_k": {30, 70}, "slow_stoch_d": {30, 70},
	"stoch_rsi_k": {30, 70}, "stoch_rsi_d": {30, 70}, "kalman_roc_stoch": {30, 70},
	"willr": {-70, -30}, "cci": {-100, 100}, "ult_osc": {35, 65}, "td_demarker": {0.35, 0.65}, "td_rei": {-40, 40},
	"harsi_rsi": {-10, 10}, "harsi_charts_rsi": {-10, 10}, "fisher": {-1.5, 1.5},
	"donchian_position": {0.1, 0.9}, "percent_rank": {20, 80}, "percentile": {20, 80},
	"zscore": {-1.5, 1.5}, "robust_zscore": {-1.5, 1.5}, "winsor_zscore": {-1.5, 1.5}, "ma_spread_zscore": {-1.5, 1.5},
	"bb_percent_b": {0.2, 0.8}, "minmax_norm": {20, 80}, "iqr_position": {0, 100},
}

// higherIsUp: above the number reads up, below it down.
var higherIsUp = map[string]bool{
	"close": true, "open": true, "high": true, "low": true,
	"roc": true, "mom": true, "cmo": true, "macd": true, "macd_line": true, "macd_histogram": true, "macd_signal": true,
	"trix": true, "ppo": true, "ewo": true, "aroon_osc": true, "obv": true, "ad": true, "obv_macd": true, "cmf": true,
	"chaikin_osc": true, "klinger": true, "coppock": true, "squeeze_momentum": true, "elder_bull": true, "elder_bear": true,
	"linear_reg_slope": true, "slope": true, "change": true, "gap": true, "gap_pct": true, "ma_distance_pct": true,
	"slope_sma": true, "slope_ema": true, "slope_hma": true, "ma_slope_curve_slope": true, "ma_slope_curve_curve": true,
	"harsi_close": true, "harsi_ma": true, "harsi_charts_color": true, "plus_di": true, "vortex_plus": true,
	"supertrend": true, "sar_trend": true, "trend_magic_signal": true, "ichimoku_cloud_signal": true, "kalman_roc_stoch_crossover": true,
	"kalman_roc_stoch_signal": true, "obv_macd_signal": true,
	"pivot_sr": true, "pivot_sr_crossover": true, "pivot_sr_proximity": true, "ind_leg_dir": true,
	"td_setup": true, "td_countdown": true, "td_perfection": true, "td_combo": true, // + is a buy setup
	"rank_roc": true, "reg_slope": true, "reg_residual": true, // the trend's way, as linear_reg_slope and ma_distance_pct
	"trend_template": true, // more of its uptrend criteria hold
	"frac_diff":      true, // the price above its long-memory weighting, as a return
	// Heikin-Ashi: green is up, and a green streak counts up; a Fibonacci swing that went up
	"ha_color": true, "ha_flip": true, "ha_streak": true, "fib_direction": true, "cusum_mean": true,
	"base_break":         true,
	"kalman_trend_slope": true, // the Kalman trend's slope, as slope
	// A workbook valuation (indicator/valuation.go), read by the value's own direction: a higher multiple or yield
	// is up. Which way that is for the stock (a dearer multiple, a cheaper yield) is the user's read to pick. On a
	// ratio it is A's ÷ B's: a higher ratio of multiples is up (A dearer against B).
	"valuation": true,
}

// events fire at 1 and have one direction.
var eventReads = map[string]string{
	"crossover": ReadUp, "crossunder": ReadDown, "rising": ReadUp, "falling": ReadDown,
	"macd_sr_break_up": ReadUp, "macd_sr_break_down": ReadDown, "macd_sr_new_support": ReadUp, "macd_sr_new_resistance": ReadDown,
	"auto_trendline_break_up": ReadUp, "auto_trendline_break_down": ReadDown,
	"trendlines_v2_break_up": ReadUp, "trendlines_v2_break_down": ReadDown,
	"ma_slope_curve_turn_up": ReadUp, "ma_slope_curve_turn_dn": ReadDown, "ma_slope_curve_bend_up": ReadUp, "ma_slope_curve_bend_dn": ReadDown,
	"ma_slope_curve_early_up": ReadUp, "ma_slope_curve_early_dn": ReadDown,
}

// lowerIsUp: the bearish half of a pair, where high means falling.
var lowerIsUp = map[string]bool{"minus_di": true, "vortex_minus": true}

// DefaultRead is the direction a one-sided condition is taken to point in until
// the user picks another: oversold up, overbought down, price above a level up.
// A condition with no direction of its own (volume, volatility) is ReadNone.
func DefaultRead(condition string) string {
	c := tidyCondition(condition)
	if strings.HasPrefix(c, "[") {
		return combineReads(groupConditions(c))
	}
	if op, left, right := expr.SplitBool(c); op != "" {
		return combineReads([]string{left, right})
	}
	comp, err := expr.ParseCondition(c)
	if err != nil || comp.Left == nil || comp.Right == nil {
		return ReadNone
	}
	l, r, op := comp.Left, comp.Right, comp.Op
	if l.IsNum && !r.IsNum { // "30 > rsi(14)" reads as "rsi(14) < 30"
		l, r = r, l
		op = map[string]string{">": "<", "<": ">", ">=": "<=", "<=": ">="}[op]
		if op == "" {
			op = comp.Op
		}
	}
	if l.Specifier < -1 || l.ArithOp != "" {
		return ReadNone // what it was before, or a sum: only the latest bar speaks
	}
	above, below := op == ">" || op == ">=", op == "<" || op == "<="
	name := l.Indicator
	if side, ok := eventReads[name]; ok {
		if r.IsNum && holds(comp, 1) {
			return side
		}
		return ReadNone
	}
	if rule, ok := sideRules[name]; ok && rule.up != 0 && r.IsNum && op == "==" {
		switch r.Number {
		case rule.up:
			return ReadUp
		case rule.down:
			return ReadDown
		}
		return ReadNone
	}
	if zone, ok := oscillatorZones[name]; ok && r.IsNum {
		switch {
		case below && r.Number <= zone[0]:
			return ReadUp
		case above && r.Number >= zone[1]:
			return ReadDown
		case above:
			return ReadUp
		case below:
			return ReadDown
		}
		return ReadNone
	}
	if op == "==" && r.IsNum && higherIsUp[name] {
		switch {
		case r.Number > 0:
			return ReadUp
		case r.Number < 0 || name == "harsi_charts_color":
			return ReadDown
		}
		return ReadNone
	}
	_, zoned := oscillatorZones[name]
	switch {
	case lowerIsUp[name]:
		above, below = below, above
	case !higherIsUp[name] && !(zoned && !r.IsNum) && !isAverage(name):
		return ReadNone
	}
	if above {
		return ReadUp
	}
	if below {
		return ReadDown
	}
	return ReadNone
}

// isAverage: a fast average above a slow one reads up.
func isAverage(name string) bool { return indicator.IsMovingAverage(name) }

var groupTagRE = regexp.MustCompile(`\[(hourly|daily|weekly|monthly)\] `)

// groupConditions takes describeGroups' text apart again.
func groupConditions(c string) []string {
	var out []string
	for _, part := range groupTagRE.Split(c, -1) {
		part = strings.TrimSuffix(strings.TrimSuffix(strings.TrimSpace(part), " and"), " or")
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

// combineReads: the legs' shared direction; none when they disagree. Legs
// without one (volume, "and it wasn't true the bar before") don't vote.
func combineReads(legs []string) string {
	read := ReadNone
	for _, leg := range legs {
		switch r := DefaultRead(leg); {
		case r == ReadNone:
		case read == ReadNone:
			read = r
		case read != r:
			return ReadNone
		}
	}
	return read
}
