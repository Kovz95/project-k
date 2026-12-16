package expr

import (
	"strings"

	"stockalert/indicator"
)

// historyIndicators are the registry names whose `history` param states how
// many bars of the primary series they want to look back over. Loaders use
// RequiredHistoryBars to pull enough rows for them.
var historyIndicators = map[string]bool{
	"ind_response_pctile": true,
	"ind_response_ratio":  true,
	"ind_leg_price_pct":   true,
	"ind_leg_move":        true,
	"ind_leg_bars":        true,
	"ind_leg_dir":         true,
	"ind_leg_analogs":     true,
}

// DefaultHistoryBars is the `history` an ind_response_* / ind_leg_* operand
// assumes when the expression leaves it unset (mirrors the indicator default).
const DefaultHistoryBars = 500

// RequiredHistoryBars returns the largest `history` (in bars) any
// history-aware operand in the conditions asks for, walking nested operands
// and arithmetic sides. Zero when none is referenced, so callers can keep
// their usual lookback. Unparseable conditions are skipped.
func RequiredHistoryBars(conditions []string) int {
	maxBars := 0
	params := func(op *Operand) map[string]interface{} {
		p := map[string]interface{}{}
		for k, v := range op.Params {
			if _, nested := v.(*Operand); !nested {
				p[k] = v
			}
		}
		return p
	}
	var walk func(op *Operand)
	walk = func(op *Operand) {
		if op == nil {
			return
		}
		walk(op.ArithLeft)
		walk(op.ArithRight)
		if op.IsNum {
			return
		}
		name := resolveIndicatorName(strings.ToLower(op.Indicator))
		// Charts' ports that reach further back than an ordinary load (indicator/charts_ports.go): the Trend Template's
		// year (252 daily bars), fractional difference's weights (282 bars at d = 0.4). Without the extra bars they
		// would have no reading, or Charts' shortened one, on the latest bar.
		if need := map[string]func(map[string]interface{}) int{"trend_template": indicator.TrendTemplateBars, "frac_diff": indicator.FracDiffBars}[name]; need != nil {
			if bars := need(params(op)); bars > maxBars {
				maxBars = bars
			}
		}
		if historyIndicators[name] {
			bars := DefaultHistoryBars
			switch v := op.Params["history"].(type) {
			case int:
				bars = v
			case int64:
				bars = int(v)
			case float64:
				bars = int(v)
			}
			if bars > maxBars {
				maxBars = bars
			}
		}
		for _, v := range op.Params {
			if nested, ok := v.(*Operand); ok {
				walk(nested)
			}
		}
	}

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
			return
		}
		walk(comp.Left)
		walk(comp.Right)
	}
	for _, c := range conditions {
		collect(c)
	}
	return maxBars
}
