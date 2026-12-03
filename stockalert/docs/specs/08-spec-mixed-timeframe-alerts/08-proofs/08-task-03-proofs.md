---
# Proofs: Task 03 — Branch `checkSingleAlert` on `mixed_timeframe_params`
---

## Evidence

### `grep` for branching symbols in `alert/checker.go`

```
57:	IsMixedTimeframe    bool
235:		if !HasMixedTimeframeGroups(a.MixedTimeframeParams) {
238:		params, perr := ParseMixedTimeframeParams(a.MixedTimeframeParams)
380:	if HasMixedTimeframeGroups(alert.MixedTimeframeParams) {
391:		audit.IsMixedTimeframe = true
393:		params, perr := ParseMixedTimeframeParams(alert.MixedTimeframeParams)
419:		triggered, err = ch.evaluator.EvaluateAlertMixed(dataMap, params, ticker)
511:			IsMixedTimeframe:    a.IsMixedTimeframe,
```

### `go build ./apps/scheduler/...` (exit 0)

```
Exit code: 0
```
