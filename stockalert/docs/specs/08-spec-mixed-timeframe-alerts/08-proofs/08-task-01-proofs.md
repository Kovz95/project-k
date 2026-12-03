---
# Proofs: Task 01 — Define Go types and `EvaluateAlertMixed`
---

## Evidence

### `go test ./alert/... -v` (exit 0)

```
=== RUN   TestEvaluateAlertMixed_AND
--- PASS: TestEvaluateAlertMixed_AND (0.00s)
=== RUN   TestEvaluateAlertMixed_OR
--- PASS: TestEvaluateAlertMixed_OR (0.00s)
=== RUN   TestEvaluateAlertMixed_MissingData
--- PASS: TestEvaluateAlertMixed_MissingData (0.00s)
=== RUN   TestHasMixedTimeframeGroups
=== RUN   TestHasMixedTimeframeGroups/nil_input
=== RUN   TestHasMixedTimeframeGroups/empty_slice
=== RUN   TestHasMixedTimeframeGroups/whitespace_only
=== RUN   TestHasMixedTimeframeGroups/json_null
=== RUN   TestHasMixedTimeframeGroups/empty_object
=== RUN   TestHasMixedTimeframeGroups/empty_groups_array
=== RUN   TestHasMixedTimeframeGroups/populated_groups
--- PASS: TestHasMixedTimeframeGroups (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/nil_input (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_slice (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/whitespace_only (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/json_null (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_object (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/empty_groups_array (0.00s)
    --- PASS: TestHasMixedTimeframeGroups/populated_groups (0.00s)
=== RUN   TestParseMixedTimeframeParams_Empty
--- PASS: TestParseMixedTimeframeParams_Empty (0.00s)
=== RUN   TestExtractConditions_condition1Format
--- PASS: TestExtractConditions_condition1Format (0.00s)
PASS
ok  	stockalert/alert	(cached)
```

### `grep` for mixed-timeframe symbols in `alert/evaluator.go`

```
161:// TimeframeGroup holds one group of conditions scoped to a specific timeframe.
162:type TimeframeGroup struct {
168:// MixedTimeframeParams holds multiple groups evaluated with inter-group logic.
169:type MixedTimeframeParams struct {
170:	TimeframeGroups []TimeframeGroup `json:"timeframe_groups"`
174:// ParseMixedTimeframeParams parses raw JSONB bytes from the mixed_timeframe_params column.
176:func ParseMixedTimeframeParams(raw []byte) (*MixedTimeframeParams, error) {
181:	var p MixedTimeframeParams
188:// HasMixedTimeframeGroups is the canonical routing predicate. Returns true only when
189:// raw parses to a non-nil MixedTimeframeParams with at least one group.
191:func HasMixedTimeframeGroups(raw []byte) bool {
192:	p, err := ParseMixedTimeframeParams(raw)
196:	return len(p.TimeframeGroups) > 0
199:// EvaluateAlertMixed evaluates mixed-timeframe groups against a map of OHLCV data
201:func (e *Evaluator) EvaluateAlertMixed(
203:	params *MixedTimeframeParams,
206:	if params == nil || len(params.TimeframeGroups) == 0 {
217:	for _, group := range params.TimeframeGroups {
```

### `go build ./alert/...` (exit 0)

```
Exit code: 0
```
