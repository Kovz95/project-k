package expr

import (
	"fmt"
	"math"

	"stockalert/indicator"
)

// ComparisonValues is what one comparison's two sides resolved to. A side that
// is a numeric literal in the condition ("rsi(14)[-1] < 40") is flagged, so a
// display can show only the side that was computed.
type ComparisonValues struct {
	Op                        string
	Left, Right               float64
	LeftLiteral, RightLiteral bool
	// Note is said beside the values: "estimates as of 2026-09-30" when a side reads a workbook valuation
	// (valuation.go). "" for anything else.
	Note string
}

// ExplainCondition evaluates condition the way EvalCondition does and also
// returns what each comparison in it resolved to, left to right: one entry for a
// plain comparison, one per leaf for a compound "(A) and (B)" (catalog
// expansions such as price_cross_above_ma). Unlike EvalCondition it does not
// short-circuit, so every leaf is reported. A side that could not be computed
// (too little data) is NaN, and the comparison is then false, as in EvalCondition.
//
// It exists for display (the Discord embed's live values); firing decisions go
// through EvalCondition.
func (e *Evaluator) ExplainCondition(data *indicator.OHLCV, condition string, ctx map[string]interface{}) (bool, []ComparisonValues, error) {
	if expanded := ExpandCatalogCondition(condition); expanded != "" {
		condition = expanded
	}

	if op, left, right := splitOnBoolKeyword(condition); op != "" {
		lMet, lVals, err := e.ExplainCondition(data, left, ctx)
		if err != nil {
			return false, nil, fmt.Errorf("left side of %s: %w", op, err)
		}
		rMet, rVals, err := e.ExplainCondition(data, right, ctx)
		if err != nil {
			return false, nil, fmt.Errorf("right side of %s: %w", op, err)
		}
		met := lMet && rMet
		if op == "or" {
			met = lMet || rMet
		}
		return met, append(lVals, rVals...), nil
	}

	comp, err := ParseCondition(condition)
	if err != nil {
		return false, nil, fmt.Errorf("parse condition: %w", err)
	}
	l, err := e.resolveOperand(data, comp.Left, ctx)
	if err != nil {
		return false, nil, fmt.Errorf("resolve left operand: %w", err)
	}
	r, err := e.resolveOperand(data, comp.Right, ctx)
	if err != nil {
		return false, nil, fmt.Errorf("resolve right operand: %w", err)
	}
	vals := []ComparisonValues{{
		Op:           comp.Op,
		Left:         l,
		Right:        r,
		LeftLiteral:  comp.Left.IsNum,
		RightLiteral: comp.Right.IsNum,
		Note:         valuationNote(data, comp, ctx),
	}}
	if math.IsNaN(l) || math.IsNaN(r) {
		return false, vals, nil
	}
	met, err := compareValues(l, comp.Op, r)
	if err != nil {
		return false, nil, err
	}
	return met, vals, nil
}
