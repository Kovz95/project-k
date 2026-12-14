import { useCallback, useMemo } from "react";
import { usePersistedState } from "@/lib/persistedState";
import { useWorkspaceSync } from "@/lib/workspaceContext";

/**
 * Collapsible-group state for tables that render repeating group-header rows
 * (buckets, sectors, classifications, …). Collapsed group keys persist per
 * page in localStorage; keys must be stable across renders (e.g. "sec:Office",
 * "tier:0"). Pattern origin: /liquidity-capacity bucket table.
 */
export function useCollapsedGroups(storageKey: string) {
  const [keys, setKeys] = usePersistedState<string[]>(storageKey, []);
  // Collapsed groups also ride the workspace (entry `groups:<storageKey>`).
  useWorkspaceSync<string[]>("groups:" + storageKey, keys, setKeys, {
    valid: (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"),
    isDefault: (v) => v.length === 0,
  });
  const collapsed = useMemo(() => new Set(keys), [keys]);
  const toggle = useCallback(
    (key: string) => setKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key])),
    [setKeys],
  );
  /** Collapse every listed group, or expand all if all are already collapsed. */
  const toggleAll = useCallback(
    (groupKeys: string[]) =>
      setKeys((prev) => (groupKeys.length > 0 && groupKeys.every((k) => prev.includes(k)) ? [] : groupKeys)),
    [setKeys],
  );
  /** Fold these groups (leave the rest as they are). */
  const collapse = useCallback(
    (groupKeys: string[]) => setKeys((prev) => (groupKeys.every((k) => prev.includes(k)) ? prev : [...new Set([...prev, ...groupKeys])])),
    [setKeys],
  );
  /** Open these groups (leave the rest as they are). */
  const expand = useCallback(
    (groupKeys: string[]) => setKeys((prev) => (prev.some((k) => groupKeys.includes(k)) ? prev.filter((k) => !groupKeys.includes(k)) : prev)),
    [setKeys],
  );
  const isCollapsed = useCallback((key: string) => collapsed.has(key), [collapsed]);
  const allCollapsed = useCallback(
    (groupKeys: string[]) => groupKeys.length > 0 && groupKeys.every((k) => collapsed.has(k)),
    [collapsed],
  );
  return { collapsed, isCollapsed, toggle, toggleAll, allCollapsed, expand, collapse };
}
