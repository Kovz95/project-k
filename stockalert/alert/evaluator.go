package alert

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"stockalert/expr"
	"stockalert/indicator"
)

// Evaluator wraps expr.Evaluator to provide alert-specific evaluation logic.
// It handles extracting conditions from the alert JSON, normalizing timeframes,
// and evaluating conditions against OHLCV price data.
type Evaluator struct {
	exprEval *expr.Evaluator
}

// NewEvaluator creates an Evaluator with the given indicator registry.
func NewEvaluator(registry *indicator.Registry) *Evaluator {
	return &Evaluator{
		exprEval: expr.NewEvaluator(registry),
	}
}

// EvaluateAlert evaluates an alert's conditions against the given OHLCV data.
// conditions is the raw JSON from the alerts.conditions column.
// combinationLogic is the combination expression (e.g., "AND", "1 AND (2 OR 3)").
// ticker is passed through to the expression evaluator context.
//
// Returns true if the alert is triggered, false otherwise.
func (e *Evaluator) EvaluateAlert(
	data *indicator.OHLCV,
	conditions []byte,
	combinationLogic string,
	ticker string,
) (bool, error) {
	triggered, _, err := e.EvaluateAlertDiag(data, conditions, combinationLogic, ticker)
	return triggered, err
}

// EvaluateAlertDiag is EvaluateAlert that also returns per-condition diagnostics
// (see expr.Evaluator.EvalConditionListDiag). Firing behavior is identical; the
// diagnostics let the caller record silently-broken conditions in the audit.
func (e *Evaluator) EvaluateAlertDiag(
	data *indicator.OHLCV,
	conditions []byte,
	combinationLogic string,
	ticker string,
) (bool, []string, error) {
	condStrs, err := ExtractConditions(conditions)
	if err != nil {
		return false, nil, fmt.Errorf("extract conditions: %w", err)
	}
	if len(condStrs) == 0 {
		return false, nil, nil
	}

	ctx := map[string]interface{}{
		"ticker": ticker,
	}

	return e.exprEval.EvalConditionListDiag(data, condStrs, combinationLogic, ctx)
}

// timeframeSuffixRe matches a `_<tf>` cross-timeframe operand suffix.
var timeframeSuffixRe = regexp.MustCompile(`(?i)_(daily|weekly|monthly|hourly)\b`)

// ReferencedTimeframes returns the normalized timeframes (other than primaryTF)
// that an alert's conditions reference via a `_<tf>` operand suffix, so the
// checker can pre-warm and supply that data for cross-timeframe evaluation.
// Over-detection is harmless (an unused timeframe is just loaded); a missed one
// fails safe to NaN in the evaluator.
func ReferencedTimeframes(conditions []byte, primaryTF string) []string {
	condStrs, err := ExtractConditions(conditions)
	if err != nil || len(condStrs) == 0 {
		return nil
	}
	return ReferencedTimeframesFromStrings(condStrs, primaryTF)
}

// ReferencedTimeframesFromStrings is ReferencedTimeframes for already-extracted
// condition strings (e.g. the scanner, which passes conditions as []string).
func ReferencedTimeframesFromStrings(condStrs []string, primaryTF string) []string {
	primary := NormalizeTimeframe(primaryTF)
	seen := map[string]bool{}
	var out []string
	for _, s := range condStrs {
		for _, m := range timeframeSuffixRe.FindAllStringSubmatch(s, -1) {
			tf := NormalizeTimeframe(m[1])
			if tf != primary && !seen[tf] {
				seen[tf] = true
				out = append(out, tf)
			}
		}
	}
	return out
}

// EvaluateAlertDiagCrossTF is EvaluateAlertDiag with cross-timeframe data. The
// tfData map (normalized timeframe → OHLCV with Dates, including the primary)
// lets `_<tf>`-suffixed operands resolve against other timeframes.
func (e *Evaluator) EvaluateAlertDiagCrossTF(
	data *indicator.OHLCV,
	conditions []byte,
	combinationLogic string,
	ticker string,
	tfData map[string]*indicator.OHLCV,
) (bool, []string, error) {
	condStrs, err := ExtractConditions(conditions)
	if err != nil {
		return false, nil, fmt.Errorf("extract conditions: %w", err)
	}
	if len(condStrs) == 0 {
		return false, nil, nil
	}
	ctx := map[string]interface{}{"ticker": ticker}
	if len(tfData) > 0 {
		ctx[expr.CrossTimeframeDataKey] = tfData
	}
	return e.exprEval.EvalConditionListDiag(data, condStrs, combinationLogic, ctx)
}

// ConditionReading is one of a triggered alert's conditions with what it
// evaluated to on the bar that fired it, for the Discord embed.
type ConditionReading struct {
	// Timeframe is the mixed-timeframe group the condition belongs to, as
	// stored ("1wk"); "" for a plain alert, whose `_<tf>` operands carry their
	// own timeframe.
	Timeframe string
	Condition string
	// Met is whether the condition held. A fired alert can still have unmet
	// conditions under OR logic.
	Met bool
	// Values has one entry per comparison in the condition (see
	// expr.Evaluator.ExplainCondition); empty when it failed to evaluate.
	Values []expr.ComparisonValues
}

// ReadConditions evaluates each condition on data for display. groupTF labels
// the readings (a mixed-timeframe group's timeframe, else ""); tfData resolves
// `_<tf>` operands as in EvaluateAlertDiagCrossTF. A condition that fails to
// evaluate, or a nil data series, yields a reading without values.
func (e *Evaluator) ReadConditions(
	data *indicator.OHLCV,
	conditions []string,
	groupTF, ticker string,
	tfData map[string]*indicator.OHLCV,
) []ConditionReading {
	ctx := map[string]interface{}{"ticker": ticker}
	if len(tfData) > 0 {
		ctx[expr.CrossTimeframeDataKey] = tfData
	}
	out := make([]ConditionReading, len(conditions))
	for i, c := range conditions {
		out[i] = ConditionReading{Timeframe: groupTF, Condition: c}
		if data == nil || data.Len() == 0 {
			continue
		}
		if met, vals, err := e.exprEval.ExplainCondition(data, c, ctx); err == nil {
			out[i].Met, out[i].Values = met, vals
		}
	}
	return out
}

// ExtractConditions parses the conditions JSON column into a flat list of
// condition strings. The JSON may be:
//   - A JSON array of strings: ["RSI(14)[-1] < 30", "Close[-1] > 100"]
//   - A JSON array of objects with a "conditions" key: [{"conditions": "RSI(14)[-1] < 30"}]
//   - A JSON array of arrays: [["RSI(14)[-1] < 30"]]
//   - A JSON string (single condition): "RSI(14)[-1] < 30"
func ExtractConditions(raw []byte) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}

	raw = trimBytes(raw)
	if len(raw) == 0 {
		return nil, nil
	}

	// Try as JSON array first (most common)
	if raw[0] == '[' {
		var items []json.RawMessage
		if err := json.Unmarshal(raw, &items); err != nil {
			return nil, fmt.Errorf("unmarshal conditions array: %w", err)
		}

		var result []string
		for _, item := range items {
			item = trimBytes(item)
			if len(item) == 0 {
				continue
			}

			switch item[0] {
			case '"':
				// String element
				var s string
				if err := json.Unmarshal(item, &s); err == nil && s != "" {
					result = append(result, s)
				}

			case '{':
				// Object with "conditions" key
				var obj map[string]interface{}
				if err := json.Unmarshal(item, &obj); err == nil {
					if cond, ok := obj["conditions"]; ok {
						if s, ok := cond.(string); ok && s != "" {
							result = append(result, s)
						}
					}
				}

			case '[':
				// Nested array - take first string
				var arr []interface{}
				if err := json.Unmarshal(item, &arr); err == nil && len(arr) > 0 {
					if s, ok := arr[0].(string); ok && s != "" {
						result = append(result, s)
					}
				}
			}
		}
		return result, nil
	}

	// Try as single JSON string
	if raw[0] == '"' {
		var s string
		if err := json.Unmarshal(raw, &s); err == nil && s != "" {
			return []string{s}, nil
		}
	}

	// Try as object with condition groups (e.g. {"condition_1": {"conditions": ["..."], "combination_logic": "AND"}})
	// Used by web Add Alert and Streamlit when saving via API.
	if raw[0] == '{' {
		var obj map[string]json.RawMessage
		if err := json.Unmarshal(raw, &obj); err != nil {
			return nil, fmt.Errorf("unmarshal conditions object: %w", err)
		}
		var result []string
		for _, v := range obj {
			var group map[string]interface{}
			if err := json.Unmarshal(v, &group); err != nil {
				continue
			}
			condVal, ok := group["conditions"]
			if !ok {
				continue
			}
			switch c := condVal.(type) {
			case []interface{}:
				for _, item := range c {
					if s, ok := item.(string); ok && s != "" {
						result = append(result, s)
					}
				}
			case string:
				if c != "" {
					result = append(result, c)
				}
			}
		}
		if len(result) > 0 {
			return result, nil
		}
	}

	return nil, fmt.Errorf("unsupported conditions format: %s", string(raw[:min(len(raw), 50)]))
}

// TimeframeGroup holds one group of conditions scoped to a specific timeframe.
type TimeframeGroup struct {
	Timeframe        string   `json:"timeframe"`
	CombinationLogic string   `json:"combination_logic"`
	Conditions       []string `json:"conditions"`
}

// MixedTimeframeParams holds multiple groups evaluated with inter-group logic.
type MixedTimeframeParams struct {
	TimeframeGroups []TimeframeGroup `json:"timeframe_groups"`
	InterGroupLogic string           `json:"inter_group_logic"`
}

// ParseMixedTimeframeParams parses raw JSONB bytes from the mixed_timeframe_params column.
// Returns (nil, nil) for nil/empty/null/"{}" inputs.
func ParseMixedTimeframeParams(raw []byte) (*MixedTimeframeParams, error) {
	s := strings.TrimSpace(string(raw))
	if s == "" || s == "null" || s == "{}" {
		return nil, nil
	}
	var p MixedTimeframeParams
	if err := json.Unmarshal([]byte(s), &p); err != nil {
		return nil, err
	}
	return &p, nil
}

// HasMixedTimeframeGroups is the canonical routing predicate. Returns true only when
// raw parses to a non-nil MixedTimeframeParams with at least one group.
// Do NOT use len(raw) > 0 — bytes can legitimately be "null" (4) or "{}" (2).
func HasMixedTimeframeGroups(raw []byte) bool {
	p, err := ParseMixedTimeframeParams(raw)
	if err != nil || p == nil {
		return false
	}
	return len(p.TimeframeGroups) > 0
}

// EvaluateAlertMixed evaluates mixed-timeframe groups against a map of OHLCV data
// keyed by normalized timeframe ("daily"/"weekly"/"hourly").
func (e *Evaluator) EvaluateAlertMixed(
	dataMap map[string]*indicator.OHLCV,
	params *MixedTimeframeParams,
	ticker string,
) (bool, error) {
	triggered, _, err := e.EvaluateAlertMixedDiag(dataMap, params, ticker)
	return triggered, err
}

// EvaluateAlertMixedDiag is EvaluateAlertMixed that also returns per-condition
// diagnostics across all groups. Firing behavior is identical.
func (e *Evaluator) EvaluateAlertMixedDiag(
	dataMap map[string]*indicator.OHLCV,
	params *MixedTimeframeParams,
	ticker string,
) (bool, []string, error) {
	if params == nil || len(params.TimeframeGroups) == 0 {
		return false, nil, nil
	}

	interLogic := strings.ToUpper(strings.TrimSpace(params.InterGroupLogic))
	if interLogic == "" {
		interLogic = "AND"
	}

	// Expose every loaded timeframe to each group's evaluation so a condition
	// inside a group may use a cross-timeframe (`_<tf>`) operand (e.g. a daily
	// group comparing against a weekly MA). dataMap includes the group timeframes
	// plus any timeframe referenced by a group's cross-timeframe operands (the
	// scanner/alert callers load those). Un-suffixed operands still resolve on the
	// group's own timeframe (`data`), so groups without cross-tf are unaffected.
	ctx := map[string]interface{}{
		"ticker":                 ticker,
		expr.CrossTimeframeDataKey: dataMap,
	}

	var diagnostics []string
	for _, group := range params.TimeframeGroups {
		tfKey := NormalizeTimeframe(group.Timeframe)
		data, ok := dataMap[tfKey]
		if !ok || data == nil || data.Len() == 0 {
			return false, diagnostics, fmt.Errorf("no price data for timeframe %q", group.Timeframe)
		}

		cl := group.CombinationLogic
		if strings.TrimSpace(cl) == "" {
			cl = "AND"
		}

		groupResult, groupDiags, gerr := e.exprEval.EvalConditionListDiag(data, group.Conditions, cl, ctx)
		diagnostics = append(diagnostics, groupDiags...)
		if gerr != nil {
			return false, diagnostics, gerr
		}

		// Inter-group short-circuit
		if interLogic == "AND" && !groupResult {
			return false, diagnostics, nil
		}
		if interLogic == "OR" && groupResult {
			return true, diagnostics, nil
		}
	}

	// After loop: AND means all passed, OR means none passed
	if interLogic == "AND" {
		return true, diagnostics, nil
	}
	return false, diagnostics, nil
}

// NormalizeTimeframe normalizes timeframe strings to one of: "daily", "weekly", "monthly", "hourly".
func NormalizeTimeframe(tf string) string {
	switch strings.ToLower(strings.TrimSpace(tf)) {
	case "1wk", "1w", "weekly", "week":
		return "weekly"
	case "1mo", "1m", "monthly", "month":
		return "monthly"
	case "1h", "1hr", "hourly", "hour":
		return "hourly"
	default:
		return "daily"
	}
}

// TimeframeQueryVariants returns all DB timeframe values that correspond to the given job timeframe.
// Alerts may be stored as "1d"/"1h"/"1w" or "1wk" (Streamlit) or "daily"/"weekly"/"hourly", so query all.
func TimeframeQueryVariants(jobTimeframe string) []string {
	switch strings.ToLower(strings.TrimSpace(jobTimeframe)) {
	case "weekly", "1wk", "1w":
		return []string{"weekly", "1wk", "1w"}
	case "monthly", "1mo", "1m":
		return []string{"monthly", "1mo", "1m"}
	case "hourly", "1h", "1hr":
		return []string{"hourly", "1h", "1hr"}
	default:
		return []string{"daily", "1d"}
	}
}

func trimBytes(b []byte) []byte {
	s := strings.TrimSpace(string(b))
	return []byte(s)
}
