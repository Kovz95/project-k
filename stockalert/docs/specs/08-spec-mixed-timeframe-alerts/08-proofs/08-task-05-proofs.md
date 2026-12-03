---
# Proofs: Task 05 — Next.js types, store, component, form wiring
---

## Evidence

### `grep` for `TimeframeGroup` / `buildMixedTimeframeParams` in `types.ts`

```
1206:export interface TimeframeGroup {
1237:  timeframeGroups: TimeframeGroup[];
1244:export function buildMixedTimeframeParams(
1245:  groups: TimeframeGroup[],
```

### `grep` for new atoms in `lib/store/add-alert.ts`

```
53:export const timeframeGroupsAtom = atom<TimeframeGroup[]>([]);
54:export const interGroupLogicAtom = atom<"AND" | "OR">("AND");
```

### `AlertTimeframeGroupsSection.tsx` file exists

```
OK
```

### `npx tsc --noEmit` from `apps/ui/web/` (exit 0)

```
Exit code: 0
```

### ESLint on spec-08 modified files (exit 0)

```
npx eslint AlertTimeframeGroupsSection.tsx AddAlertForm.tsx add-alert.ts alert-actions.ts
Exit code: 0
```
