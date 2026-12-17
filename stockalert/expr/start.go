package expr

import (
	"strings"

	"stockalert/indicator"
)

// AllBars is a load that holds every stored bar (indicator.AllBars).
const AllBars = indicator.AllBars

// RequiredBars returns, for each timeframe a set of conditions reads, how many bars before the last a load must
// hold so every value they read is the one computed from the name's first stored bar: the number Charts draws
// (reit-viz/docs/one-price-source-plan.md §3.3). primary is the conditions' own timeframe ("hourly", "daily",
// "weekly" or "monthly"); an operand with a `_<tf>` suffix counts under its own timeframe. span is how many bars
// before the last the caller also reads them on: 1 for a check of the bar before, N for a scan over the last N.
//
// Each function's reach is its rule (indicator.Start): a window's length, a smoothing's bars until its start
// counts for under 1e-12, or every bar (AllBars) for one whose start never fades. A nested input is read over its
// outer function's reach, so the two add up, and an index [-k] reads k−1 bars further back. Every timeframe read
// is in the map, the primary always. A function with no rule, or a condition that doesn't parse, takes every bar:
// nothing read is ever short.
func RequiredBars(conditions []string, primary string, span int) map[string]int {
	primary = normalizeStartTimeframe(primary)
	need := map[string]int{primary: satAdd(max(span, 0), 0)}
	var collect func(cond string)
	collect = func(cond string) {
		cond = strings.TrimSpace(cond)
		if cond == "" {
			return
		}
		if expanded := ExpandCatalogCondition(cond); expanded != "" {
			cond = expanded
		}
		if boolOp, left, right := splitOnBoolKeyword(cond); boolOp != "" {
			collect(left)
			collect(right)
			return
		}
		comp, err := ParseCondition(cond)
		if err != nil {
			need[primary] = AllBars
			return
		}
		walkReach(comp.Left, primary, max(span, 0), need)
		walkReach(comp.Right, primary, max(span, 0), need)
	}
	for _, c := range conditions {
		collect(c)
	}
	return need
}

// walkReach records what op needs when its series is read over the last read+1 bars of timeframe tf.
func walkReach(op *Operand, tf string, read int, need map[string]int) {
	if op == nil || op.IsNum {
		return
	}
	if op.ArithOp != "" {
		walkReach(op.ArithLeft, tf, read, need)
		walkReach(op.ArithRight, tf, read, need)
		return
	}
	if op.Specifier < -1 {
		read = satAdd(read, -op.Specifier-1)
	}
	if op.Timeframe != "" {
		if other := normalizeStartTimeframe(op.Timeframe); other != tf {
			// The bars of tf it is lined up on.
			if read > need[tf] {
				need[tf] = read
			}
			read, tf = ReadOn(other, tf, read), other
		}
	}
	name := resolveIndicatorName(strings.ToLower(op.Indicator))
	own := 0
	switch name {
	case "close", "open", "high", "low", "volume":
	default:
		_, bars, ok := indicator.Start(name, op.Params)
		if !ok {
			bars = AllBars
		}
		own = bars
	}
	total := satAdd(read, own)
	if total > need[tf] {
		need[tf] = total
	}
	for _, v := range op.Params {
		if nested, ok := v.(*Operand); ok {
			walkReach(nested, tf, total, need)
		}
	}
}

// ReadOn is how many bars before the last of timeframe tf are read when `read` bars before the last of timeframe
// primary are: as many, where the two are the same; else the bars of tf those primary bars span, plus the bar each
// one sees (the latest complete one, which can be one back). A mixed-timeframe group reads its own timeframe so.
func ReadOn(tf, primary string, read int) int {
	tf, primary = normalizeStartTimeframe(tf), normalizeStartTimeframe(primary)
	if tf == primary {
		return read
	}
	return satAdd(satMul(read, barsPer(tf, primary)), 2)
}

// barsPer is how many bars of timeframe other one bar of tf can span, rounded up for any exchange: a day of hourly
// bars (Tokyo's 5, London's 9), a week of daily bars (India trades some Saturdays).
func barsPer(other, tf string) int {
	order := map[string]int{"hourly": 0, "daily": 1, "weekly": 2, "monthly": 3}
	if order[other] >= order[tf] {
		return 1
	}
	return map[string]map[string]int{
		"hourly": {"daily": 10, "weekly": 50, "monthly": 220},
		"daily":  {"weekly": 7, "monthly": 31},
		"weekly": {"monthly": 6},
	}[other][tf]
}

func normalizeStartTimeframe(tf string) string {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "1wk", "1w", "weekly", "week":
		return "weekly"
	case "1mo", "1m", "monthly", "month":
		return "monthly"
	case "1h", "1hr", "hourly", "hour", "60m":
		return "hourly"
	}
	return "daily"
}

func satAdd(a, b int) int {
	if a >= AllBars || b >= AllBars || a+b >= AllBars {
		return AllBars
	}
	return a + b
}

func satMul(a, b int) int {
	if a >= AllBars || (b > 0 && a > AllBars/b) {
		return AllBars
	}
	return a * b
}
