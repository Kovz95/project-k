// One GET /api/ticker/<sym> per symbol, shared by the app's two raw-ticker
// loaders (dataService.getTickerRaw → compact tuples, tickerData.fetchTickerRaw
// → { dates, metrics } view). Each kept its own cache, so a page using both
// (Universal Screener: 74 names → 147 full-record downloads, ~0.8 MB each)
// fetched every ticker twice. The parsed JSON is shared while in flight and
// kept briefly after, long enough for the second loader to pick it up; each
// loader's own cache holds the long-lived copy.
import { API_BASE } from "@/lib/queryClient";
import { onDataCleared } from "@/lib/dataCaches";

export interface TickerApiJson { dates: string[]; metrics: Record<string, (number | null)[]> }

const SHARE_MS = 60_000;
const shared = new Map<string, { p: Promise<TickerApiJson | null>; at: number }>();
onDataCleared(() => shared.clear());

function looksLikeHtml(text: string): boolean {
  return /^\s*</.test(text);
}

export function fetchTickerApiJson(symbol: string): Promise<TickerApiJson | null> {
  const key = symbol.toUpperCase();
  const now = Date.now();
  const hit = shared.get(key);
  if (hit && now - hit.at < SHARE_MS) return hit.p;
  const p = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/ticker/${encodeURIComponent(key)}`);
      if (!res.ok) return null;
      const text = await res.text();
      if (looksLikeHtml(text)) return null; // SPA fallback page, not JSON
      const j = JSON.parse(text);
      return j && typeof j === "object" && Array.isArray(j.dates) ? (j as TickerApiJson) : null;
    } catch {
      return null;
    }
  })();
  shared.set(key, { p, at: now });
  // Drop the shared copy after the window so the big parsed object isn't pinned.
  setTimeout(() => { const cur = shared.get(key); if (cur && cur.p === p) shared.delete(key); }, SHARE_MS);
  p.then((r) => { if (!r) shared.delete(key); });
  return p;
}
