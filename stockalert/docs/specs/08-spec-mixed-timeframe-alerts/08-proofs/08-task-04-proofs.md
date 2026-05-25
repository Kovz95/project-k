---
# Proofs: Task 04 — Discord embed condition fallback
---

## Evidence

### `grep` for mixed-timeframe fallback in `apps/scheduler/internal/handler/common.go`

```
256:		} else if alert.HasMixedTimeframeGroups(a.MixedTimeframeParams) {
257:			if params, perr := alert.ParseMixedTimeframeParams(a.MixedTimeframeParams); perr == nil && params != nil {
```

### `go build ./apps/scheduler/...` (exit 0)

```
Exit code: 0
```
