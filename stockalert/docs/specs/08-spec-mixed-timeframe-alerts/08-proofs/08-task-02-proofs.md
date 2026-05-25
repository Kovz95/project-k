---
# Proofs: Task 02 — Extend `PreWarmCache` for secondary timeframes
---

## Evidence

### `grep` for secondary-TF symbols in `alert/checker.go`

```
57:	IsMixedTimeframe    bool
233:	secondaryByTF := make(map[string]map[string]bool)
238:		params, perr := ParseMixedTimeframeParams(a.MixedTimeframeParams)
248:			if secondaryByTF[tfKey] == nil {
249:				secondaryByTF[tfKey] = make(map[string]bool)
253:					secondaryByTF[tfKey][t] = true
260:	for tf, tickerSet := range secondaryByTF {
268:		sinceDate := secondaryLookback(tf)
317:// secondaryLookback returns an appropriate sinceDate for secondary-timeframe pre-warming.
320:func secondaryLookback(tf string) time.Time {
393:		params, perr := ParseMixedTimeframeParams(alert.MixedTimeframeParams)
```

### `go build ./alert/...` (exit 0)

```
Exit code: 0
```
