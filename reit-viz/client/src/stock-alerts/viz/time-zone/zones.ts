// The zones the picker offers (docs/time-zone-plan.md §3): the exchange cities
// first, then every zone the browser knows, found by place or by a bigger city
// in the same zone ("Frankfurt" finds Berlin).
import { zoneCity } from "@/stock-alerts/lib/time-format";

export const COMMON_ZONES = [
  "Europe/London",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Sao_Paulo",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Zurich",
  "Europe/Stockholm",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const;

/** Cities people look for that aren't zone names. */
const ALSO: Record<string, string> = {
  "Europe/London": "uk britain england edinburgh manchester gmt bst",
  "America/New_York": "eastern est edt boston miami washington atlanta",
  "America/Chicago": "central cst cdt dallas houston",
  "America/Los_Angeles": "pacific pst pdt san francisco seattle",
  "America/Denver": "mountain mst mdt",
  "America/Toronto": "montreal ottawa",
  "Europe/Berlin": "frankfurt munich hamburg cet",
  "Europe/Zurich": "geneva",
  "Asia/Dubai": "abu dhabi",
  "Asia/Kolkata": "mumbai delhi bangalore india ist",
  "Asia/Calcutta": "mumbai delhi bangalore india ist",
  "Asia/Shanghai": "beijing shenzhen china",
  "Australia/Sydney": "melbourne canberra",
};

let all: string[] | null = null;
/** Every zone, the common ones first. */
export function allZones(): string[] {
  if (!all) {
    let known: string[] = [];
    try {
      known = (Intl as unknown as { supportedValuesOf(key: "timeZone"): string[] }).supportedValuesOf("timeZone");
    } catch {
      // An old browser: the common zones only.
    }
    // Some browsers list Kolkata as Calcutta: don't offer it twice.
    const rest = known.filter((z) => !(COMMON_ZONES as readonly string[]).includes(z) && z !== "Asia/Calcutta");
    all = [...COMMON_ZONES, ...rest, ...(known.includes("UTC") ? [] : ["UTC"])];
  }
  return all;
}

/** Zones whose place, region or bigger city contains every word of `query`. */
export function searchZones(query: string, limit = 40): string[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...COMMON_ZONES];
  const hits: { zone: string; rank: number }[] = [];
  for (const zone of allZones()) {
    const city = zoneCity(zone).toLowerCase();
    const text = `${city} ${zone.toLowerCase().replace(/[_/]/g, " ")} ${ALSO[zone] ?? ""}`;
    if (words.every((w) => text.includes(w))) hits.push({ zone, rank: city.startsWith(words[0]) ? 0 : 1 });
  }
  return hits
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((h) => h.zone);
}
