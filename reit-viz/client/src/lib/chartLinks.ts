// Links that open Charts on something kept (docs/mcp-full-app-plan.md A1), which the connector gives:
//   - `?chart=<id>`: a saved chart (My Charts), opened as the My Charts menu opens one;
//   - `?scanview=<…>`: a scan's own view (stock-alerts/viz/scan-charts), the view the Scanner's chart icon opens over
//     Charts, carried whole in the link: nothing is stored.
// Charts reads them once, when it mounts (pages/Dashboard), and takes them out of the address, so a reload opens
// Charts as usual. They sit in the address's query, as `?ticker=` does: the hash is the page's route.
// Pure: no page or .tsx imports (the connector builds the links with it; scripts/chart-links.test.ts loads it).
import { SCAN_CHART_TFS, isScanChartSpec, type ScanChartSpec } from "@/stock-alerts/viz/scan-charts";

export const CHART_LINK_PARAM = "chart";
export const SCAN_VIEW_PARAM = "scanview";
/** The longest scan view a link carries. The query reaches the server in the request line, which nginx holds to 8 KB. */
export const SCAN_VIEW_MAX_CHARS = 6000;

/** The saved chart a link asks for, if any. */
export function chartLinkId(search: string): number | null {
  const raw = new URLSearchParams(search).get(CHART_LINK_PARAM)?.trim() ?? "";
  if (!/^[0-9]{1,12}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 ? id : null;
}

export const chartLink = (origin: string, id: number): string => `${origin}/?${CHART_LINK_PARAM}=${id}#/`;

const toBase64Url = (text: string): string => {
  let bin = "";
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64Url = (s: string): string => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

/** A scan's view as a link's parameter. */
export const encodeScanView = (spec: ScanChartSpec): string => toBase64Url(JSON.stringify(spec));

/** The scan view a link carries, if it is one Charts can open: a link is typed, so each chart is checked as well. */
export function scanViewFromSearch(search: string): ScanChartSpec | null {
  const raw = new URLSearchParams(search).get(SCAN_VIEW_PARAM) ?? "";
  if (!raw || raw.length > SCAN_VIEW_MAX_CHARS) return null;
  try {
    const s = JSON.parse(fromBase64Url(raw)) as ScanChartSpec;
    if (!isScanChartSpec(s) || typeof s.name !== "string" || typeof s.from !== "string") return null;
    const panesOk = s.panes.every((p) => SCAN_CHART_TFS.includes(p?.tf) && Array.isArray(p.groups)
      && p.groups.every((g) => Array.isArray(g?.conditions) && g.conditions.every((c) => typeof c === "string") && (g.logic === "AND" || g.logic === "OR")));
    return panesOk && (s.groupLogic === "AND" || s.groupLogic === "OR") ? s : null;
  } catch {
    return null;
  }
}

export const scanViewLink = (origin: string, spec: ScanChartSpec): string => `${origin}/?${SCAN_VIEW_PARAM}=${encodeScanView(spec)}#/`;

/** The address without either link's parameter (the rest of its query, and its route, kept). */
export function withoutChartLinks(href: string): string {
  const url = new URL(href);
  if (!url.searchParams.has(CHART_LINK_PARAM) && !url.searchParams.has(SCAN_VIEW_PARAM)) return href;
  url.searchParams.delete(CHART_LINK_PARAM);
  url.searchParams.delete(SCAN_VIEW_PARAM);
  return url.toString();
}
