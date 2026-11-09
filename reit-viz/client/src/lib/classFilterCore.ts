// Classification-filter state + matching (pure). Was in
// components/ClassificationFilters.tsx; lib/dataService re-exported it from
// there, which pulled a React UI component (and Vite's React-refresh
// preamble) into every Web Worker importing dataService. The component and
// dataService both re-export from here.
import type { ClassifiedBase } from "@/lib/dataService";

// ---- Constants ----
export const CLASSIFICATION_FIELDS = [
  { key: "economy" as const, label: "Economy" },
  { key: "sector" as const, label: "Sector" },
  { key: "subsector" as const, label: "Subsector" },
  { key: "industryGroup" as const, label: "Ind. Group" },
  { key: "industry" as const, label: "Industry" },
  { key: "subindustry" as const, label: "Subindustry" },
];

export type ClassKey = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";

export type ClassFilters = Record<ClassKey, Set<string>>;

export function emptyClassFilters(): ClassFilters {
  return {
    economy: new Set(),
    sector: new Set(),
    subsector: new Set(),
    industryGroup: new Set(),
    industry: new Set(),
    subindustry: new Set(),
  };
}

/** Serialize ClassFilters to a JSON-safe object (Sets → arrays) */
export function serializeClassFilters(filters: ClassFilters): Record<ClassKey, string[]> {
  const result: Record<string, string[]> = {};
  for (const key of Object.keys(filters) as ClassKey[]) {
    result[key] = [...filters[key]];
  }
  return result as Record<ClassKey, string[]>;
}

/** Restore ClassFilters from serialized form (arrays → Sets) */
export function deserializeClassFilters(raw: any): ClassFilters {
  const base = emptyClassFilters();
  if (!raw || typeof raw !== "object") return base;
  for (const key of Object.keys(base) as ClassKey[]) {
    const v = raw[key];
    if (Array.isArray(v)) {
      base[key] = new Set(v);
    } else if (v && typeof v === "object" && typeof v.has === "function") {
      // Already a Set (in-memory restore)
      base[key] = v;
    } else if (typeof v === "string" && v && v !== "all") {
      // Old single-select state: one value per level, "all" = no filter
      base[key] = new Set([v]);
    }
    // else: corrupted or empty {} from old JSON serialization — leave as empty Set
  }
  return base;
}

export const hasClassFilters = (filters: ClassFilters): boolean =>
  CLASSIFICATION_FIELDS.some(({ key }) => filters[key].size > 0);

/** OR within a level, AND across levels. */
export function matchesClassFilters(row: Partial<Record<ClassKey, string>>, filters: ClassFilters): boolean {
  return CLASSIFICATION_FIELDS.every(({ key }) => filters[key].size === 0 || filters[key].has(row[key] as string));
}

/** Apply classification filters + search + manual tickers to any array with ClassifiedBase fields */
export function applyClassFilters<T extends ClassifiedBase>(
  rows: T[],
  filters: ClassFilters,
  search: string,
  manualTickers: Set<string>,
  /** Blank start (docs/global-blank-start-plan.md): with no level filter, search or
   *  geo filter (`geoActive`), only the typed names come back instead of every row.
   *  Absent = the old rule (nothing picked = every row). */
  opts?: { blank?: boolean; geoActive?: boolean },
): T[] {
  if (opts?.blank && !hasClassFilters(filters) && !search && !opts.geoActive) {
    return manualTickers.size ? rows.filter((r) => manualTickers.has(r.ticker)) : [];
  }
  let result = rows;

  // Apply classification filters
  for (const { key } of CLASSIFICATION_FIELDS) {
    const sel = filters[key];
    if (sel.size > 0) {
      result = result.filter((r) => sel.has((r as any)[key]));
    }
  }

  // Apply text search
  if (search) {
    const q = search.toLowerCase();
    result = result.filter(
      (r) =>
        r.ticker.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q)
    );
  }

  // Merge back manually added tickers (union with filtered results)
  if (manualTickers.size > 0) {
    const inResult = new Set(result.map((r) => r.ticker));
    const extras = rows.filter(
      (r) => manualTickers.has(r.ticker) && !inResult.has(r.ticker)
    );
    result = [...result, ...extras];
  }

  return result;
}
