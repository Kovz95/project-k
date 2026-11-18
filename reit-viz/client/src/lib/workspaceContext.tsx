/**
 * WorkspaceContext – allows each tab/page to persist state into a shared
 * workspace store that survives tab navigation (unmount/mount cycles).
 *
 * Each tab calls `useWorkspaceTab("tabKey", serialize, restore)`.
 *   - On every render (via useEffect), the tab pushes its serialised snapshot
 *     into the context cache so it's preserved even after unmount.
 *   - On mount, if cached state exists for its key, `restore(cached)` is called
 *     so the tab picks up where it left off.
 *
 * The Dashboard calls `serializeAll()` / `restoreAll(state)` which gathers
 * the cached snapshots (not live callbacks) so ALL tab state is captured
 * regardless of which tab is currently mounted.
 */
import { createContext, useContext, useCallback, useRef, useEffect, useLayoutEffect, useState, useMemo } from "react";

type SerializeFn = () => any;
type RestoreFn = (state: any) => void;

interface WorkspaceCtx {
  /** Push a tab's serialized state into the persistent cache */
  pushState: (key: string, state: any) => void;
  /** Get cached state for a tab (used on mount to restore) */
  getCachedState: (key: string) => any | undefined;
  /** Collect all cached tab states */
  serializeAll: () => Record<string, any>;
  /** Bulk-restore: overwrite the cache and notify any mounted tabs */
  restoreAll: (tabStates: Record<string, any>) => void;
  /** Restore-generation counter; tabs watch this to know when to re-restore */
  restoreGen: number;
  /** Cache version counter — bumps on every pushState; read it when needed
   *  (AutoSaveManager polls it). Deliberately NOT React state: a state bump on
   *  every push re-rendered every context consumer (incl. the whole Charts
   *  page) and, through them, rebuilt charts after each settings change. */
  getCacheVersion: () => number;
}

const WorkspaceContext = createContext<WorkspaceCtx>({
  pushState: () => {},
  getCachedState: () => undefined,
  serializeAll: () => ({}),
  restoreAll: () => {},
  restoreGen: 0,
  getCacheVersion: () => 0,
});

export function WorkspaceTabProvider({ children }: { children: React.ReactNode }) {
  // Persistent cache: key → last known serialized state
  const cache = useRef<Record<string, any>>({});
  // Bumped when restoreAll is called so mounted tabs re-read their state
  const [restoreGen, setRestoreGen] = useState(0);
  // Bumped on every pushState; polled by AutoSaveManager (no re-render).
  const cacheVersion = useRef(0);

  const pushState = useCallback((key: string, state: any) => {
    cache.current[key] = state;
    cacheVersion.current++;
  }, []);

  const getCacheVersion = useCallback(() => cacheVersion.current, []);

  const getCachedState = useCallback((key: string) => {
    return cache.current[key];
  }, []);

  const serializeAll = useCallback(() => {
    return { ...cache.current };
  }, []);

  const restoreAll = useCallback((tabStates: Record<string, any>) => {
    if (!tabStates) return;
    // Merge incoming state into cache — incoming keys overwrite, but
    // keys already in cache that are NOT in incoming state are preserved.
    // This prevents the auto-load from wiping out tab states that were
    // cached during the current browser session but not yet saved.
    for (const [key, value] of Object.entries(tabStates)) {
      cache.current[key] = value;
    }
    // Bump generation so any mounted tab re-restores
    setRestoreGen((g) => g + 1);
  }, []);

  // Read-only debug hook for the workspace round-trip probes
  // (docs/workspaces-verify-plan.md), like the app's other window.__ hooks.
  useEffect(() => {
    (window as any).__ws = { serializeAll, getCachedState, getCacheVersion };
  }, [serializeAll, getCachedState, getCacheVersion]);

  // Stable across pushes — only an actual workspace restore changes it.
  const value = useMemo(
    () => ({ pushState, getCachedState, serializeAll, restoreAll, restoreGen, getCacheVersion }),
    [pushState, getCachedState, serializeAll, restoreAll, restoreGen, getCacheVersion],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

/**
 * Hook for a tab/page to participate in workspace saving.
 *
 * `serialize` – returns the tab's current state (should be useCallback-wrapped).
 * `restore`  – applies saved state to the tab (should be useCallback-wrapped).
 *
 * On mount: if cached state exists, restore is called.
 * On every serialize change: the latest snapshot is pushed into the cache.
 * On unmount: a final snapshot is pushed before cleanup.
 */
export function useWorkspaceTab(key: string, serialize: SerializeFn, restore: RestoreFn, opts?: any) {
  const ctx = useContext(WorkspaceContext);
  const initialRestoreDone = useRef(false);
  const lastRestoreGen = useRef(ctx.restoreGen);
  // After restore, suppress pushState for a time window. This avoids pushing
  // intermediate/empty state while React batches the setState calls from restore().
  // Once the window expires, a deferred push fires to capture the settled state.
  const suppressUntil = useRef(0);
  const deferredPushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Refs keep the effects below independent of callback identities.
  const serializeRef = useRef(serialize);
  serializeRef.current = serialize;
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  // Last pushed payload (JSON) — used to skip pushes whose content is unchanged.
  // Several pages rebuild their serialize callback every render (unstable deps),
  // which re-runs the push effect every render; comparing payloads keeps those
  // from bumping the cache version (→ autosave) when nothing changed.
  const lastPushedJson = useRef<string | null>(null);

  const pushIfChanged = useCallback((payload: any) => {
    let json: string | null = null;
    try { json = JSON.stringify(payload); } catch { /* non-serializable — always push */ }
    if (json !== null && json === lastPushedJson.current) return;
    lastPushedJson.current = json;
    ctxRef.current.pushState(key, payload);
  }, [key]);

  const scheduleRestoredPush = useCallback((delayMs: number) => {
    if (deferredPushTimer.current) clearTimeout(deferredPushTimer.current);
    deferredPushTimer.current = setTimeout(() => {
      deferredPushTimer.current = null;
      suppressUntil.current = 0;
      pushIfChanged(serializeRef.current());
    }, delayMs);
  }, [pushIfChanged]);

  // On mount, restore from cache if available
  useEffect(() => {
    const cached = ctxRef.current.getCachedState(key);
    if (cached && !initialRestoreDone.current) {
      suppressUntil.current = Date.now() + 1500;
      restoreRef.current(cached);
      scheduleRestoredPush(1600);
    }
    initialRestoreDone.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When restoreGen bumps (workspace loaded), re-restore.
  // ONLY depend on restoreGen, not the whole ctx.
  useEffect(() => {
    if (ctx.restoreGen > lastRestoreGen.current) {
      lastRestoreGen.current = ctx.restoreGen;
      const cached = ctxRef.current.getCachedState(key);
      if (cached) {
        suppressUntil.current = Date.now() + 1500;
        restoreRef.current(cached);
        scheduleRestoredPush(1600);
      }
    }
  }, [ctx.restoreGen, key, scheduleRestoredPush]);

  // Push latest state into cache on every serialize change.
  // Depend ONLY on serialize. pushIfChanged skips content-identical payloads.
  useEffect(() => {
    if (Date.now() < suppressUntil.current) return;
    pushIfChanged(serialize());
  }, [serialize, key, pushIfChanged]);

  // Push final snapshot on TRUE unmount only.
  useEffect(() => {
    return () => {
      if (deferredPushTimer.current) clearTimeout(deferredPushTimer.current);
      try {
        ctxRef.current.pushState(key, serializeRef.current());
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Keep one piece of existing component state in the workspace under `key` (e.g. a panel
 * width or grid splits). On mount and on a workspace load the cached value (if `valid`) is
 * applied via `apply`; changes are pushed when they differ from the cache. A value still at
 * its default with nothing cached is not written, so mounting doesn't trigger autosaves.
 */
export function useWorkspaceSync<S>(
  key: string | null | undefined,
  value: S,
  apply: (v: S) => void,
  opts: { valid: (v: unknown) => v is S; isDefault?: (v: S) => boolean },
) {
  const ctx = useContext(WorkspaceContext);
  const applyRef = useRef(apply); applyRef.current = apply;
  const optsRef = useRef(opts); optsRef.current = opts;
  const lastGen = useRef(ctx.restoreGen);
  const readCached = (): S | undefined => {
    if (!key) return undefined;
    const c = ctx.getCachedState(key);
    return c !== undefined && optsRef.current.valid(c) ? c : undefined;
  };
  // Mount: apply the workspace copy before the first paint where possible.
  const mounted = useRef(false);
  // JSON of a value just applied; pushes wait until state has caught up with it.
  const pending = useRef<string | null>(null);
  useLayoutEffectSafe(() => {
    mounted.current = true;
    const c = readCached();
    if (c !== undefined && JSON.stringify(c) !== JSON.stringify(value)) { pending.current = JSON.stringify(c); applyRef.current(c); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Workspace load.
  useEffect(() => {
    if (ctx.restoreGen === lastGen.current) return;
    lastGen.current = ctx.restoreGen;
    const c = readCached();
    if (c !== undefined && JSON.stringify(c) !== JSON.stringify(value)) { pending.current = JSON.stringify(c); applyRef.current(c); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.restoreGen, key]);
  // Push changes.
  const json = JSON.stringify(value);
  useEffect(() => {
    if (!key || !mounted.current) return;
    if (pending.current !== null) {
      // Waiting for an applied value; give up waiting if the component overrode it (e.g. a clamp).
      const waited = pending.current;
      pending.current = null;
      if (waited !== json) return;
    }
    const cached = ctx.getCachedState(key);
    if (cached === undefined && optsRef.current.isDefault?.(value)) return;
    if (cached !== undefined && JSON.stringify(cached) === json) return;
    ctx.pushState(key, value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, json]);
}

const useLayoutEffectSafe = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function useWorkspaceContext() {
  return useContext(WorkspaceContext);
}
