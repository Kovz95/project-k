// Correlation's Matrix tab: its named lists of series (Saved lists, under the matrix's series), a server pref.
// Moved out of pages/Correlation.tsx as they stood, so that the connector's save_matrix_list saves a list as the
// page's Save does, and delete_saved deletes one as its × does.

/** A named list of the matrix's series, as the page's series picker writes them: TICKER:metric, MACRO:id or
 *  BASKET:id. */
export interface MatrixList { id: string; name: string; specs: string[] }

/** Named custom lists for the Matrix tab's Custom scope (server-synced). One list for both data sources. */
export const MATRIX_LISTS_KEY = "reit-viz:corr-matrix-lists";

export function sanitizeMatrixLists(raw: any): MatrixList[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((l) => l && typeof l.id === "string" && typeof l.name === "string" && Array.isArray(l.specs))
    .map((l) => ({ id: l.id, name: l.name, specs: l.specs.filter((s: any) => typeof s === "string") }));
}

/** The name Save files the series under: the typed one, else "List N". */
export const matrixListSaveName = (lists: MatrixList[], typed: string): string => typed.trim() || `List ${lists.length + 1}`;

/** The list Save writes over: one of the same name in any case. */
export const matrixListNamed = (lists: MatrixList[], name: string): MatrixList | undefined =>
  lists.find((l) => l.name.toLowerCase() === name.toLowerCase());

/** The page's Save. Saving under an existing name overwrites that list (case-insensitive), keeping its id and
 *  name; else a new list goes last. */
export function matrixListsWithSaved(lists: MatrixList[], typed: string, specs: string[], now: number): MatrixList[] {
  const name = matrixListSaveName(lists, typed);
  const existing = matrixListNamed(lists, name);
  return existing
    ? lists.map((l) => (l.id === existing.id ? { ...l, specs: [...specs] } : l))
    : [...lists, { id: `ml_${now.toString(36)}`, name, specs: [...specs] }];
}

/** A list's ↻: its series become the matrix's. */
export const matrixListsUpdated = (lists: MatrixList[], id: string, specs: string[]): MatrixList[] =>
  lists.map((x) => (x.id === id ? { ...x, specs: [...specs] } : x));

/** A list's ×. */
export const matrixListsWithout = (lists: MatrixList[], id: string): MatrixList[] => lists.filter((l) => l.id !== id);
