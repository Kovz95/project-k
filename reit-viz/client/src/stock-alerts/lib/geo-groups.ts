// Ported from stockalert/apps/ui/web/lib/geo-groups.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
/**
 * Static region tables used to group the Exchange and Country filter menus by
 * continent. Exchange and country are grouped independently because ~130
 * names in the universe are foreign listings (China on NASDAQ, Bermuda on
 * NYSE, …). Anything unmapped lands in "Other" rather than disappearing — a
 * new exchange shows up there until it is added here.
 *
 * Keys are the exact strings stored in `stock_metadata` (upper-case exchange
 * names such as "EURONEXT PARIS"; countries as display names such as
 * "UNITED STATES"). `regionOfCountry` also accepts the 2-letter codes the
 * alerts table stores ("US", "UK").
 */

export type Region =
  | "North America"
  | "Latin America"
  | "Europe"
  | "Nordics"
  | "Middle East & Africa"
  | "Asia"
  | "Oceania"
  | "Other";

/** Display order for region headings. */
export const REGION_ORDER: Region[] = [
  "North America",
  "Europe",
  "Nordics",
  "Asia",
  "Oceania",
  "Latin America",
  "Middle East & Africa",
  "Other",
];

const EXCHANGE_GROUPS: Record<Exclude<Region, "Other">, string[]> = {
  "North America": ["NASDAQ", "NYSE", "NYSE AMERICAN", "NYSE ARCA", "CBOE BZX", "US", "TORONTO"],
  "Latin America": ["SAO PAULO", "MEXICO", "BUENOS AIRES", "SANTIAGO", "COLOMBIA"],
  Europe: [
    "LONDON", "XETRA", "FRANKFURT",
    "EURONEXT PARIS", "EURONEXT AMSTERDAM", "EURONEXT BRUSSELS", "EURONEXT DUBLIN", "EURONEXT LISBON",
    "MILAN", "SPAIN", "MADRID", "SIX SWISS", "VIENNA",
    "WARSAW", "PRAGUE", "BUDAPEST", "ATHENS", "ISTANBUL",
    "BUCHAREST SPOT", "BULGARIA", "LJUBLJANA", "ZAGREB",
  ],
  Nordics: [
    "OMX NORDIC STOCKHOLM", "OMX NORDIC COPENHAGEN", "OMX NORDIC HELSINKI", "OMX NORDIC ICELAND",
    "OSLO", "SPOTLIGHT",
  ],
  "Middle East & Africa": ["JSE"],
  Asia: [
    "TOKYO", "HONG KONG", "TAIWAN", "KOREA", "SINGAPORE", "MALAYSIA", "THAILAND", "INDONESIA",
    "BSE INDIA", "NSE INDIA",
  ],
  Oceania: ["ASX"],
};

const COUNTRY_GROUPS: Record<Exclude<Region, "Other">, string[]> = {
  "North America": [
    "UNITED STATES", "CANADA", "BERMUDA", "CAYMAN ISLANDS", "PUERTO RICO", "BAHAMAS",
    "BRITISH VIRGIN ISLANDS",
  ],
  "Latin America": ["ARGENTINA", "BRAZIL", "CHILE", "COLOMBIA", "MEXICO", "PERU", "PANAMA", "URUGUAY"],
  Europe: [
    "UNITED KINGDOM", "GERMANY", "FRANCE", "SWITZERLAND", "NETHERLANDS", "ITALY", "SPAIN",
    "BELGIUM", "IRELAND", "PORTUGAL", "AUSTRIA", "LUXEMBOURG", "POLAND", "GREECE", "TURKEY",
    "HUNGARY", "CZECH REPUBLIC", "ROMANIA", "BULGARIA", "CROATIA", "SLOVENIA", "CYPRUS",
    "MALTA", "MONACO", "LIECHTENSTEIN", "GIBRALTAR", "LITHUANIA",
  ],
  Nordics: ["SWEDEN", "NORWAY", "DENMARK", "FINLAND", "ICELAND", "FAROE ISLANDS"],
  "Middle East & Africa": [
    "ISRAEL", "UNITED ARAB EMIRATES", "JORDAN", "SOUTH AFRICA", "NIGERIA", "MAURITIUS",
  ],
  Asia: [
    "JAPAN", "CHINA", "HONG KONG", "MACAU", "TAIWAN", "SOUTH KOREA", "INDIA", "SINGAPORE",
    "MALAYSIA", "THAILAND", "INDONESIA", "PHILIPPINES", "VIETNAM", "CAMBODIA", "MONGOLIA",
    "KAZAKHSTAN",
  ],
  Oceania: ["AUSTRALIA", "NEW ZEALAND"],
};

/** 2-letter codes the alerts table stores → display name (upper-case key). */
const COUNTRY_CODE_TO_UPPER: Record<string, string> = {
  US: "UNITED STATES", CA: "CANADA", UK: "UNITED KINGDOM", GB: "UNITED KINGDOM", JP: "JAPAN",
  DE: "GERMANY", FR: "FRANCE", AU: "AUSTRALIA", CH: "SWITZERLAND", NL: "NETHERLANDS",
  IT: "ITALY", ES: "SPAIN", SE: "SWEDEN", NO: "NORWAY", DK: "DENMARK", FI: "FINLAND",
  BE: "BELGIUM", IE: "IRELAND", PT: "PORTUGAL", AT: "AUSTRIA", PL: "POLAND", GR: "GREECE",
  HU: "HUNGARY", CZ: "CZECH REPUBLIC", TR: "TURKEY", MX: "MEXICO", HK: "HONG KONG",
  SG: "SINGAPORE", TW: "TAIWAN", MY: "MALAYSIA", KR: "SOUTH KOREA", IN: "INDIA", CN: "CHINA",
  TH: "THAILAND", ID: "INDONESIA", PH: "PHILIPPINES", VN: "VIETNAM", BR: "BRAZIL",
  IL: "ISRAEL", ZA: "SOUTH AFRICA", NZ: "NEW ZEALAND", AR: "ARGENTINA", CL: "CHILE",
};

function invert(groups: Record<Exclude<Region, "Other">, string[]>): Map<string, Region> {
  const m = new Map<string, Region>();
  for (const [region, names] of Object.entries(groups) as [Region, string[]][]) {
    for (const n of names) m.set(n, region);
  }
  return m;
}

export const EXCHANGE_REGION: ReadonlyMap<string, Region> = invert(EXCHANGE_GROUPS);
export const COUNTRY_REGION: ReadonlyMap<string, Region> = invert(COUNTRY_GROUPS);

export function regionOfExchange(exchange: string | null | undefined): Region {
  if (!exchange) return "Other";
  return EXCHANGE_REGION.get(exchange.trim().toUpperCase()) ?? "Other";
}

/** Accepts a display name in any case ("United States") or a code ("US"). */
export function regionOfCountry(country: string | null | undefined): Region {
  if (!country) return "Other";
  const raw = country.trim().toUpperCase();
  const name = COUNTRY_CODE_TO_UPPER[raw] ?? raw;
  return COUNTRY_REGION.get(name) ?? "Other";
}

/**
 * Group a list of values into region buckets, in display order, dropping
 * empty regions. `counts` (optional) is shown next to each option.
 */
export function groupByRegion(
  values: string[],
  regionOf: (v: string) => Region,
  counts?: ReadonlyMap<string, number>,
  labelOf?: (v: string) => string
): { name: Region; items: { value: string; label: string; count?: number }[] }[] {
  const buckets = new Map<Region, string[]>();
  for (const v of values) {
    const r = regionOf(v);
    const list = buckets.get(r);
    if (list) list.push(v);
    else buckets.set(r, [v]);
  }
  return REGION_ORDER.filter((r) => buckets.has(r)).map((r) => ({
    name: r,
    items: (buckets.get(r) ?? [])
      .sort((a, b) => a.localeCompare(b))
      .map((v) => ({ value: v, label: labelOf ? labelOf(v) : v, count: counts?.get(v) })),
  }));
}
