// "Back to Research" round-trip marker.
//
// Written when research leaves the screen: the Research hub on unmount /
// pagehide (hash navigation vs the full-reload hand-offs such as
// navigateToTicker), and every research → Charts hand-off (sendConfigToCharts)
// with the route it came from, so a Plot clicked on a direct page route
// (/ma-crossover) returns there rather than to the hub. Charts reads and clears
// it on mount; when fresh, the toolbar shows a "← Back to Research" chip. The
// hub clears the marker on mount so a chip never outlives a visit.

const KEY = "reit-viz:research-return";
const MAX_AGE_MS = 10 * 60 * 1000;

export const RESEARCH_ROUTE = "#/research";

interface Marker { at: number; route?: string }

function currentHashRoute(): string | undefined {
  try {
    const h = window.location.hash || "";
    return h.startsWith("#/") && h !== "#/" ? h : undefined;
  } catch {
    return undefined;
  }
}

/** Mark that research is being left. `route` defaults to the current hash route
 *  (a research page or the hub); pass RESEARCH_ROUTE explicitly for the hub. */
export function markResearchOrigin(route?: string): void {
  const r = typeof route === "string" ? route : currentHashRoute();
  const m: Marker = { at: Date.now(), ...(r ? { route: r } : {}) };
  try { sessionStorage.setItem(KEY, JSON.stringify(m)); } catch {}
}

export function clearResearchOrigin(): void {
  try { sessionStorage.removeItem(KEY); } catch {}
}

let lastRoute: string | undefined;

/** True (and consumes the marker) when research was left within MAX_AGE_MS. */
export function consumeResearchOrigin(): boolean {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return false;
    sessionStorage.removeItem(KEY);
    const m = JSON.parse(raw) as Marker;
    const at = Number(m?.at);
    if (!Number.isFinite(at) || Date.now() - at > MAX_AGE_MS) return false;
    lastRoute = typeof m.route === "string" && m.route.startsWith("#/") ? m.route : RESEARCH_ROUTE;
    return true;
  } catch {
    return false;
  }
}

export function goBackToResearch(): void {
  clearResearchOrigin();
  window.location.hash = lastRoute ?? RESEARCH_ROUTE;
}
