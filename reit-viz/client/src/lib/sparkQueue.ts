// Work queue for table sparklines (docs/eventlab-path-sparklines-plan.md S1).
//
// What it fixes in the old per-table loops:
//   - they computed only the first N rows in SORT order, while grouped tables render in a
//     different order, so on-screen rows past N shimmered forever. Here every task is queued
//     (no cap), in the order the caller passes (render order), and cells on screen jump ahead;
//   - "inputs not loaded yet" was cached as "no data" (a permanent "—"). A task returns
//     SPARK_PENDING for that, which is never cached and retries when `depsKey` changes;
//   - failures were cached for the session. A failed task retries once after 3 s, then shows
//     as a failure the user can retry;
//   - one task at a time; now 6 in flight, time-sliced so the page keeps painting;
//   - every landed result re-rendered the WHOLE table (4,000 rows on Seasonal Patterns, ~100 ms
//     each time). Now each cell subscribes to its own key (useSyncExternalStore in SparkCell) and
//     only the cells whose result landed re-render, batched once per animation frame.
import { useEffect, useRef } from "react";
import { yieldMain } from "@/lib/yieldMain";

/** A task's "my inputs aren't loaded yet" answer: not cached; retried when depsKey changes. */
export const SPARK_PENDING: unique symbol = Symbol("spark-pending");
export interface SparkFailure { readonly failed: true; readonly reason: string }
/** undefined = not computed yet · null = no data (permanent) · failure = couldn't load (retryable). */
export type SparkState<T> = T | null | SparkFailure | undefined;
export const isSparkFailure = (v: unknown): v is SparkFailure =>
  typeof v === "object" && v !== null && (v as { failed?: unknown }).failed === true;

export interface SparkTask<T> { key: string; run: () => Promise<T | null | typeof SPARK_PENDING> }

export interface SparkQueue<T> {
  get(key: string): SparkState<T>;
  /** Called (batched per frame) when this key's state changes. */
  subscribe(key: string, cb: () => void): () => void;
  retry(key: string): void;
  /** Ref-callback helper: a watched cell's key jumps the queue while it's on (or near) screen. */
  watch(key: string, el: Element | null): void;
}

class TaskError { message: string; constructor(m: string) { this.message = m; } }

const CONCURRENCY = 6;
const SLICE_MS = 8;
const CACHE_CAP = 40000;
const RETRY_MS = 3000;
const PENDING_GIVE_UP_MS = 20000;
/** Background work stops this many tasks past the furthest on-screen one: windowed tables mount
 *  ~50 rows, and computing all 3,905 off-screen Seasonal Patterns sparks cost seconds of main
 *  thread. Rows scrolled into view jump the queue (IntersectionObserver), so nothing waits long. */
const PREFETCH = 150;

interface State<T> {
  cache: Map<string, T | null | SparkFailure>;
  tasks: readonly SparkTask<T>[];
  byKey: Map<string, SparkTask<T>>;
  indexOf: Map<string, number>;
  cursor: number;
  inflight: Set<string>;
  visible: Set<string>;
  waitUntil: Map<string, number>;
  attempts: Map<string, number>;
  pendingSince: Map<string, number>;
  pendingBlocked: Set<string>;
  running: number;
  alive: boolean;
  enabled: boolean;
  sliceStart: number;
  io: IntersectionObserver | null;
  elKey: Map<Element, string>;
  keyEls: Map<string, Set<Element>>;
  bumpQueued: boolean;
  subs: Map<string, Set<() => void>>;
  changed: Set<string>;
}

/** Live queues, for probes: window.__sparkQueueStats() (counts only, no data). */
const LIVE = new Set<() => Record<string, number>>();
if (typeof window !== "undefined") (window as any).__sparkQueueStats = () => [...LIVE].map((f) => f());

export function useSparkQueue<T>(tasks: readonly SparkTask<T>[], enabled: boolean, depsKey: unknown): SparkQueue<T> {
  const ref = useRef<{ s: State<T>; q: SparkQueue<T>; pump: () => void } | null>(null);
  if (!ref.current) {
    const s: State<T> = {
      cache: new Map(), tasks: [], byKey: new Map(), indexOf: new Map(), cursor: 0, inflight: new Set(), visible: new Set(),
      waitUntil: new Map(), attempts: new Map(), pendingSince: new Map(), pendingBlocked: new Set(),
      running: 0, alive: true, enabled, sliceStart: 0, io: null, elKey: new Map(), keyEls: new Map(), bumpQueued: false,
      subs: new Map(), changed: new Set(),
    };
    /** Tell the changed keys' cells, once per animation frame. */
    const bump = () => {
      if (s.bumpQueued || !s.alive) return;
      s.bumpQueued = true;
      let fired = false;
      const fire = () => {
        if (fired) return;
        fired = true; s.bumpQueued = false;
        const keys = [...s.changed]; s.changed.clear();
        for (const k of keys) s.subs.get(k)?.forEach((cb) => cb());
      };
      // rAF pauses in background tabs; the timer keeps results landing there too.
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(fire);
      setTimeout(fire, 120);
    };
    const cacheSet = (k: string, v: T | null | SparkFailure) => {
      s.cache.set(k, v);
      s.changed.add(k);
      if (s.cache.size > CACHE_CAP) { const old = s.cache.keys().next().value!; s.cache.delete(old); s.changed.add(old); }
    };
    const eligible = (k: string, now: number) =>
      !s.cache.has(k) && !s.inflight.has(k) && !s.pendingBlocked.has(k) && !((s.waitUntil.get(k) ?? 0) > now);
    const next = (): string | null => {
      const now = Date.now();
      let maxVisible = -1;
      for (const k of s.visible) {
        const i = s.indexOf.get(k);
        if (i === undefined) continue;
        if (i > maxVisible) maxVisible = i;
        if (eligible(k, now)) return k;
      }
      // Background, in order, up to PREFETCH past the furthest on-screen task (the cursor waits
      // there; scrolling moves the limit and the IntersectionObserver pumps again).
      const limit = Math.min(s.tasks.length, maxVisible + 1 + PREFETCH);
      while (s.cursor < limit) {
        const k = s.tasks[s.cursor++].key;
        if (eligible(k, now)) return k;
      }
      return null;
    };
    const handle = (k: string, res: T | null | typeof SPARK_PENDING | TaskError) => {
      const now = Date.now();
      if (res === SPARK_PENDING) {
        const since = s.pendingSince.get(k) ?? now;
        s.pendingSince.set(k, since);
        if (now - since >= PENDING_GIVE_UP_MS) { s.pendingSince.delete(k); cacheSet(k, { failed: true, reason: "This row's data didn't arrive" }); return; }
        s.pendingBlocked.add(k);
        // Re-check later even if nothing else changes, so a row can't wait forever.
        setTimeout(() => { if (s.pendingBlocked.delete(k)) { s.cursor = 0; pump(); } }, PENDING_GIVE_UP_MS - (now - since) + 50);
        return;
      }
      if (res instanceof TaskError) {
        const n = (s.attempts.get(k) ?? 0) + 1;
        s.attempts.set(k, n);
        if (n < 2) {
          s.waitUntil.set(k, now + RETRY_MS);
          setTimeout(() => { s.waitUntil.delete(k); s.cursor = 0; pump(); }, RETRY_MS + 10);
        } else {
          cacheSet(k, { failed: true, reason: res.message || "Couldn't load" });
        }
        return;
      }
      s.pendingSince.delete(k);
      s.attempts.delete(k);
      cacheSet(k, res as T | null);
    };
    const runner = async (first: string) => {
      s.running++;
      try {
        let k: string | null = first;
        while (k) {
          const task = s.byKey.get(k);
          if (task) {
            s.inflight.add(k);
            let res: T | null | typeof SPARK_PENDING | TaskError;
            try { res = await task.run(); } catch (e) { res = new TaskError(e instanceof Error ? e.message : String(e)); }
            s.inflight.delete(k);
            if (!s.alive) return;
            handle(k, res);
            bump();
            if (performance.now() - s.sliceStart > SLICE_MS) { await yieldMain(); s.sliceStart = performance.now(); }
          }
          k = s.alive && s.enabled ? next() : null;
        }
      } finally {
        s.running--;
      }
    };
    const pump = () => {
      if (!s.alive || !s.enabled) return;
      if (!s.running) s.sliceStart = performance.now();
      while (s.running < CONCURRENCY) {
        const k = next();
        if (!k) break;
        void runner(k);
      }
    };
    const q: SparkQueue<T> = {
      get: (k) => s.cache.get(k),
      subscribe: (k, cb) => {
        let set = s.subs.get(k);
        if (!set) { set = new Set(); s.subs.set(k, set); }
        set.add(cb);
        return () => { const cur = s.subs.get(k); if (!cur) return; cur.delete(cb); if (!cur.size) s.subs.delete(k); };
      },
      retry: (k) => {
        s.cache.delete(k); s.attempts.delete(k); s.pendingSince.delete(k); s.pendingBlocked.delete(k); s.waitUntil.delete(k);
        s.changed.add(k);
        s.cursor = 0;
        bump();
        pump();
      },
      watch: (k, el) => {
        if (el) {
          if (s.elKey.get(el) === k) return;
          if (!s.io && typeof IntersectionObserver === "function") {
            s.io = new IntersectionObserver((entries) => {
              let any = false;
              for (const e of entries) {
                const key = s.elKey.get(e.target);
                if (!key) continue;
                if (e.isIntersecting) { s.visible.add(key); any = true; } else s.visible.delete(key);
              }
              if (any) pump();
            }, { rootMargin: "300px 0px" });
          }
          const old = s.elKey.get(el);
          if (old !== undefined) s.keyEls.get(old)?.delete(el);
          s.elKey.set(el, k);
          let set = s.keyEls.get(k);
          if (!set) { set = new Set(); s.keyEls.set(k, set); }
          set.add(el);
          s.io?.observe(el);
        } else {
          const set = s.keyEls.get(k);
          if (!set) return;
          // React passes null for the element that went away; drop the ones no longer in the DOM.
          for (const e of [...set]) if (!e.isConnected) { s.io?.unobserve(e); s.elKey.delete(e); set.delete(e); }
          if (!set.size) { s.keyEls.delete(k); s.visible.delete(k); }
        }
      },
    };
    ref.current = { s, q, pump };
    const stats = () => ({ tasks: s.tasks.length, cached: s.cache.size, inflight: s.inflight.size, visible: s.visible.size, pendingBlocked: s.pendingBlocked.size, waiting: s.waitUntil.size, running: s.running, cursor: s.cursor, alive: +s.alive, enabled: +s.enabled });
    (ref.current as any).stats = stats;
  }
  const { s, q, pump } = ref.current;
  if (s.tasks !== tasks) {
    s.tasks = tasks;
    s.byKey = new Map(tasks.map((t) => [t.key, t] as [string, SparkTask<T>]));
    s.indexOf = new Map(tasks.map((t, i) => [t.key, i] as [string, number]));
    s.cursor = 0;
  }
  s.enabled = enabled;
  useEffect(() => { pump(); }, [tasks, enabled, pump]);
  useEffect(() => { ref.current!.s.pendingBlocked.clear(); ref.current!.s.cursor = 0; pump(); }, [depsKey, pump]);
  useEffect(() => {
    const st = ref.current!.s;
    const stats = (ref.current as any).stats as () => Record<string, number>;
    LIVE.add(stats);
    st.alive = true;
    // A remount (StrictMode-style) after the cleanup below: re-watch the cells already registered.
    if (!st.io && st.elKey.size) { const els = [...st.elKey]; st.elKey.clear(); st.keyEls.clear(); for (const [el, k] of els) q.watch(k, el); }
    pump();
    return () => { st.alive = false; st.io?.disconnect(); st.io = null; LIVE.delete(stats); };
  }, [pump, q]);
  return q;
}
