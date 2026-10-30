// Pure classification-level logic (no React, no imports) — see classLevels.ts.
//
// Every ticker carries six classification fields (economy … subindustry — the
// FactSet RBICS layout). Bloomberg workbooks bring BICS, which has FOUR levels:
// the parser fills L1 into economy+sector and L2 into subsector+industryGroup,
// so two of the six are exact copies. A level is shown only when it differs
// from the level below it for at least one ticker, and Bloomberg data gets
// Bloomberg's level names. A FactSet upload (six distinct levels) brings all
// six back with no code change. Stored fields never change.

export type ClassKey = "economy" | "sector" | "subsector" | "industryGroup" | "industry" | "subindustry";
export const ALL_CLASS_KEYS: ClassKey[] = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];
/** The levels a "peer group" / cohort can be formed at (finest first) — the one
 *  list behind every Peers / Group / Cohort select (Attribution Screener, Macro
 *  Sensitivity, Universal Hit-Rate). */
export const PEER_GROUP_KEYS = ["subindustry", "industry", "industryGroup", "sector"] as const;
export type PeerGroupKey = typeof PEER_GROUP_KEYS[number];
export const isPeerGroupKey = (k: unknown): k is PeerGroupKey => (PEER_GROUP_KEYS as readonly string[]).includes(k as string);

const FACTSET_LABELS: Record<ClassKey, { label: string; short: string }> = {
  economy: { label: "Economy", short: "Econ" },
  sector: { label: "Sector", short: "Sect" },
  subsector: { label: "Subsector", short: "SubS" },
  industryGroup: { label: "Ind. Group", short: "IndG" },
  industry: { label: "Industry", short: "Ind" },
  subindustry: { label: "Subindustry", short: "SubI" },
};
const BICS_LABELS: Partial<Record<ClassKey, { label: string; short: string }>> = {
  sector: { label: "Sector", short: "Sect" },
  industryGroup: { label: "Industry Group", short: "IndG" },
  industry: { label: "Industry", short: "Ind" },
  subindustry: { label: "Sub-Industry", short: "SubI" },
};
/** A hidden level's visible twin (same values). */
export const CLASS_TWIN: Partial<Record<ClassKey, ClassKey>> = { economy: "sector", subsector: "industryGroup" };

export interface ClassTaxonomy {
  /** Visible levels, broad → narrow. */
  keys: ClassKey[];
  isVisible: (key: string) => boolean;
  label: (key: string) => string;
  short: (key: string) => string;
  /** True when the loaded data is Bloomberg BICS. */
  isBics: boolean;
}

type ClassRow = Partial<Record<ClassKey, string>> & { classSource?: string };

// Layout to assume before any ticker list has loaded (or in a data mode with no
// upload yet): the active data mode's (set by lib/dataModeBoot.ts), so controls
// don't flash the other vendor's levels.
let emptyIsBics = true;
export function setEmptyTaxonomySource(bics: boolean): void {
  emptyIsBics = bics;
  current = computeClassTaxonomy(lastRows);
}

export function computeClassTaxonomy(tickers: ClassRow[] | null | undefined): ClassTaxonomy {
  const rows = tickers ?? [];
  if (rows.length === 0) {
    if (emptyIsBics) return computeClassTaxonomy([{ classSource: "bloomberg-bics" }]);
    // FactSet: all six levels, FactSet names.
    const names = (k: string) => FACTSET_LABELS[k as ClassKey] || { label: k, short: k };
    return { keys: [...ALL_CLASS_KEYS], isVisible: () => true, label: (k) => names(k).label, short: (k) => names(k).short, isBics: false };
  }
  const same = (a: ClassKey, b: ClassKey) => rows.length > 0 && rows.every((t) => (t[a] ?? "") === (t[b] ?? ""));
  const hidden = new Set<ClassKey>();
  if (same("economy", "sector")) hidden.add("economy");
  if (same("subsector", "industryGroup")) hidden.add("subsector");
  const keys = ALL_CLASS_KEYS.filter((k) => !hidden.has(k));
  const bicsCount = rows.filter((t) => t.classSource === "bloomberg-bics").length;
  const isBics = rows.length > 0 && bicsCount >= rows.length / 2;
  const names = (k: string) => (isBics && BICS_LABELS[k as ClassKey]) || FACTSET_LABELS[k as ClassKey] || { label: k, short: k };
  return {
    keys,
    isVisible: (k) => !ALL_CLASS_KEYS.includes(k as ClassKey) || !hidden.has(k as ClassKey),
    label: (k) => names(k).label,
    short: (k) => names(k).short,
    isBics,
  };
}

// Current taxonomy of the loaded workbook universe (set when the ticker list
// loads — dataService), for code that can't use the React hook.
let lastRows: ClassRow[] | null | undefined = null;
let current: ClassTaxonomy = computeClassTaxonomy([]);
export function getClassTaxonomy(): ClassTaxonomy {
  return current;
}
export function setClassTaxonomyFrom(tickers: ClassRow[] | null | undefined): void {
  lastRows = tickers;
  current = computeClassTaxonomy(tickers);
}

/** Filter + relabel a level list ({key|value|field, label, fullLabel?, …})
 *  with the current taxonomy. `keep` keeps a hidden level visible (e.g. one
 *  with an active filter). */
export function visibleLevelsOf<T extends Record<string, any>>(
  list: readonly T[],
  keyField: keyof T = "key" as keyof T,
  keep?: (key: string) => boolean,
  tax: ClassTaxonomy = current,
): T[] {
  return list
    .filter((x) => tax.isVisible(String(x[keyField])) || !!keep?.(String(x[keyField])))
    .map((x) => {
      const k = String(x[keyField]);
      if (!ALL_CLASS_KEYS.includes(k as ClassKey)) return x;
      const out: Record<string, any> = { ...x };
      // Lists with a fullLabel use `label` as the short form ("SubS").
      if ("fullLabel" in x) {
        out.fullLabel = tax.label(k);
        if ("label" in x) out.label = tax.short(k);
      } else if ("label" in x) out.label = tax.label(k);
      return out as T;
    });
}

/** A page's own {classKey: label} map, answering classification keys with the
 *  current taxonomy's label (other keys pass through). Object.keys still lists
 *  the original keys. */
export function taxonomyLabelMap<T extends Record<string, string>>(base: T): T {
  return new Proxy(base, {
    get: (t, k) => (typeof k === "string" && ALL_CLASS_KEYS.includes(k as ClassKey) ? current.label(k) : (t as any)[k]),
  });
}

/** A visible level for a stored level key: a hidden duplicate maps to its twin
 *  (subsector → industryGroup under BICS); an unknown key (old "supersector")
 *  falls back to the broadest level. */
export function visibleClassKey(key: string, tax: ClassTaxonomy = current): ClassKey {
  if (tax.keys.includes(key as ClassKey)) return key as ClassKey;
  const twin = CLASS_TWIN[key as ClassKey];
  if (twin && tax.keys.includes(twin)) return twin;
  return tax.keys[0] ?? "sector";
}
