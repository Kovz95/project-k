// Reclassifications reach pages that are already built (2026-12-01).
//
// lib/dataService getTickers() applies the override map on every call, so anything computed
// AFTER an edit is right. But query data computed BEFORE it sits in the React Query cache
// with the old groups stamped on its rows (staleTime is Infinity app-wide), and a page
// visited earlier in the session would keep showing them until a reload — exactly the
// "reclassified on Universe, Ranking still says NNN" report.
//
// On every change to the map (an edit in this tab, the first server hydrate, an edit in
// another tab via the storage event) this invalidates the queries whose data carries
// classified rows: arrays of objects with a subindustry/industry/sector/… field (a name's
// row or a group's), at the top level or a couple of levels into a plain object
// ({ data: rows }, { rows, meta }). Active queries
// refetch now; the rest refetch when their page next mounts. Price / series queries hold no
// such rows and are left alone, so an edit never refetches the heavy data.
import { queryClient } from "@/lib/queryClient";
import { OVERRIDES_CHANGE_EVENT, OVERRIDES_STORAGE_KEY, overridesSignature } from "@/lib/reclassificationOverrides";

const CLASS_FIELDS = ["subindustry", "industry", "industryGroup", "sector", "subsector", "economy"] as const;

/** The Universe provider's own RAW workbook list — it layers the live map on itself. */
const SKIP_KEYS = new Set(["/universe-tickers"]);
/** Server responses that group names without class-shaped rows (Yield Corr's dashboard
 *  carries a { ticker: subindustry } map; its sector heatmap is per group). */
const ALWAYS_PREFIXES = ["/api/yc/"];

// A name's row ({ ticker, …, subindustry }) or a group's row ({ sector: "Office", n, … }).
function isClassRow(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  for (const f of CLASS_FIELDS) if (f in (v as object)) return true;
  return false;
}

function rowsCarryClass(a: unknown[]): boolean {
  // Rows of one query share a shape: a few samples decide.
  const n = Math.min(a.length, 5);
  for (let i = 0; i < n; i++) if (isClassRow(a[i])) return true;
  return false;
}

/** Does this cached value hold rows stamped with classifications? (exported for tests) */
export function carriesClassifications(data: unknown, depth = 0): boolean {
  if (Array.isArray(data)) return rowsCarryClass(data);
  if (!data || typeof data !== "object" || depth >= 2) return false;
  if (ArrayBuffer.isView(data) || data instanceof Map || data instanceof Set || data instanceof Date) return false;
  let seen = 0;
  for (const v of Object.values(data as Record<string, unknown>)) {
    if (++seen > 64) break; // a Record<ticker, …> of hundreds of names: the first few decide
    if (Array.isArray(v) ? rowsCarryClass(v) : carriesClassifications(v, depth + 1)) return true;
  }
  return false;
}

/** Mark every class-carrying query stale (active ones refetch at once). */
export function invalidateClassifiedQueries(): void {
  void queryClient.invalidateQueries({
    predicate: (q) => {
      const k = String(q.queryKey?.[0] ?? "");
      if (SKIP_KEYS.has(k)) return false;
      if (ALWAYS_PREFIXES.some((p) => k.startsWith(p))) return true;
      return carriesClassifications(q.state.data);
    },
  });
  for (const cb of listeners) {
    try { cb(); } catch { /* a listener's problem, not the edit's */ }
  }
}

const listeners = new Set<() => void>();
/** For loaders outside React Query (module caches, useEffect fetches): called after each
 *  change to the override map, once the query invalidation has gone out. */
export function onClassOverridesChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

let installed = false;
/** Called once from main.tsx. */
export function installClassOverrideSync(): void {
  if (installed || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  installed = true;
  let lastSig = overridesSignature();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    // Debounced: a bulk import or a quick run of cell edits is one refresh.
    timer = setTimeout(() => {
      timer = null;
      const sig = overridesSignature();
      if (sig === lastSig) return; // a save that changed nothing (hydrate with the same map)
      lastSig = sig;
      invalidateClassifiedQueries();
    }, 300);
  };
  window.addEventListener(OVERRIDES_CHANGE_EVENT, schedule);
  window.addEventListener("storage", (e) => { if (e.key === OVERRIDES_STORAGE_KEY) schedule(); });
}
