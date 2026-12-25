package expr

import (
	"sort"
	"strings"

	"stockalert/indicator"
)

// What a condition reads of a workbook name's valuations (indicator/valuation.go,
// reit-viz/docs/valuation-alerts-and-lists-plan.md step V1): the alert checker, the Scanner and condition history load
// a name's valuation inputs only for conditions that read them, and only the keys they read.

// ValuationFunction is the engine function that reads a valuation.
const ValuationFunction = "valuation"

// ReadsValuation: some condition may read a valuation. A quick test on the text, for callers that skip everything
// else when none does: ValuationKeys says which keys.
func ReadsValuation(conditions []string) bool {
	for _, c := range conditions {
		if strings.Contains(strings.ToLower(c), ValuationFunction) {
			return true
		}
	}
	return false
}

// ValuationKeys lists, sorted, the series keys the conditions' valuation() calls read, inside inputs, arithmetic and
// both sides of and/or included. A call without a key is left out (it can't be read). Nil when none reads one.
func ValuationKeys(conditions []string) []string {
	if !ReadsValuation(conditions) {
		return nil
	}
	seen := map[string]bool{}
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
		for _, op := range []*Operand{comp.Left, comp.Right} {
			for _, k := range operandValuationKeys(op) {
				seen[k] = true
			}
		}
	}
	for _, c := range conditions {
		collect(c)
	}
	if len(seen) == 0 {
		return nil
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// operandValuationKeys is every key the operand's valuation() calls read.
func operandValuationKeys(op *Operand) []string {
	if op == nil || op.IsNum {
		return nil
	}
	if op.ArithOp != "" {
		return append(operandValuationKeys(op.ArithLeft), operandValuationKeys(op.ArithRight)...)
	}
	var out []string
	if resolveIndicatorName(strings.ToLower(op.Indicator)) == ValuationFunction {
		if key, ok := op.Params["key"].(string); ok && strings.TrimSpace(key) != "" {
			out = append(out, strings.ToLower(strings.TrimSpace(key)))
		}
	}
	for _, v := range op.Params {
		if nested, ok := v.(*Operand); ok {
			out = append(out, operandValuationKeys(nested)...)
		}
	}
	return out
}

// operandReadsValuation: the operand calls valuation() somewhere, with a key or without.
func operandReadsValuation(op *Operand) bool {
	if op == nil || op.IsNum {
		return false
	}
	if op.ArithOp != "" {
		return operandReadsValuation(op.ArithLeft) || operandReadsValuation(op.ArithRight)
	}
	if resolveIndicatorName(strings.ToLower(op.Indicator)) == ValuationFunction {
		return true
	}
	for _, v := range op.Params {
		if nested, ok := v.(*Operand); ok && operandReadsValuation(nested) {
			return true
		}
	}
	return false
}

// valuationNote is what a reading of the comparison says beside its values: "estimates as of D" when a side reads a
// valuation, the workbook's day its estimates are from (a ratio's: both legs' days when they differ). "" otherwise.
func valuationNote(data *indicator.OHLCV, comp *Comparison, ctx map[string]interface{}) string {
	for _, op := range []*Operand{comp.Left, comp.Right} {
		if !operandReadsValuation(op) {
			continue
		}
		on := data
		if tf := operandTimeframe(op); tf != "" {
			on = timeframeData(ctx, tf)
		}
		if on != nil && on.Valuations != nil && on.Valuations.EstimatesAsOf != "" {
			return "estimates as of " + on.Valuations.EstimatesAsOf
		}
	}
	return ""
}
