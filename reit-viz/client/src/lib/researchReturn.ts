// "Back to Research" round-trip marker.
//
// The Research hub writes a short-lived marker when it leaves the screen
// (unmount for hash navigation, pagehide for the full-reload hand-offs such as
// navigateToTicker). Charts reads and clears it on mount; when it is fresh the
// Charts toolbar shows a "Back to Research" chip. The hub clears the marker on
// mount so a chip never outlives a visit.

const KEY = "reit-viz:research-return";
const MAX_AGE_MS = 10 * 60 * 1000;

export const RESEARCH_ROUTE = "#/research";

export function markResearchOrigin(): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now() })); } catch {}
}

export function clearResearchOrigin(): void {
  try { sessionStorage.removeItem(KEY); } catch {}
}

/** True (and consumes the marker) when Research was left within MAX_AGE_MS. */
export function consumeResearchOrigin(): boolean {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return false;
    sessionStorage.removeItem(KEY);
    const at = Number(JSON.parse(raw)?.at);
    return Number.isFinite(at) && Date.now() - at <= MAX_AGE_MS;
  } catch {
    return false;
  }
}

export function goBackToResearch(): void {
  clearResearchOrigin();
  window.location.hash = RESEARCH_ROUTE;
}
