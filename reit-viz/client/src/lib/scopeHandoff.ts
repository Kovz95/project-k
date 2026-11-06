// Universe › Global → a page's group control. The scope rides in sessionStorage
// and the page's useGroupScope takes it on mount, so a page needs no code of its
// own. To add a target, list its route here once the page has the control.
import type { SerializedGroupScope } from "@/lib/useGroupScope";

const KEY = "reit-viz:scope-handoff";
// Long enough for a lazy page to load, short enough never to reach a later visit.
const MAX_AGE_MS = 60_000;

export const SCOPE_TARGETS: { label: string; route: string }[] = [
  { label: "Correlation Matrix", route: "/correlation" },
  { label: "Heatmap", route: "/heatmap" },
  { label: "PCA", route: "/pca" },
  { label: "Pair Rank", route: "/pair-rank" },
  { label: "Macro Sensitivity", route: "/macro-sensitivity" },
  { label: "Macro Regime", route: "/regime" },
  { label: "Event Lab: Performance", route: "/performance" },
  { label: "Event Lab: Event Study", route: "/price-action" },
  { label: "Event Lab: Sigma", route: "/sigma-move" },
  { label: "Event Lab: Earnings", route: "/earnings-reaction" },
];

const routeNow = () => window.location.hash.replace(/^#/, "").split("?")[0];

export function handOffScope(route: string, scope: Partial<SerializedGroupScope>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ route, scope, at: Date.now() }));
  } catch { /* the jump still happens, with the page's own scope */ }
  window.location.hash = `#${route}`;
}

/** The waiting scope for this route, once. */
export function takeScopeHandoff(): Partial<SerializedGroupScope> | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const { route, scope, at } = JSON.parse(raw);
    if (route !== routeNow()) return null;
    sessionStorage.removeItem(KEY);
    return Date.now() - at < MAX_AGE_MS ? scope : null;
  } catch {
    return null;
  }
}
