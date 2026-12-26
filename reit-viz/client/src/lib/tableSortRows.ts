// The tables' sort rule (moved from lib/useTableSort.tsx as it stood, which re-exports it): pure, so a server run or
// the connector sorts rows as the page's table does, without the hook's React.

export type SortDir = "asc" | "desc";
export type SortValue = number | string | null | undefined;
export type SortAccessor<T> = (row: T, key: string) => SortValue;

function isMissing(v: SortValue): boolean {
  return v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v));
}

/** The table's sort, outside the hook (a server run sorts as the page's table does): missing values last either way. */
export function sortRowsBy<T>(rows: T[], accessor: SortAccessor<T>, sortKey: string | null, sortDir: SortDir): T[] {
    if (!sortKey || rows.length < 2) return rows;
    const arr = [...rows];
    arr.sort((a, b) => {
      const av = accessor(a, sortKey);
      const bv = accessor(b, sortKey);
      const am = isMissing(av), bm = isMissing(bv);
      if (am && bm) return 0;
      if (am) return 1;   // missing always last, regardless of direction
      if (bm) return -1;
      if (typeof av === "string" || typeof bv === "string") {
        const cmp = String(av).localeCompare(String(bv));
        return sortDir === "asc" ? cmp : -cmp;
      }
      return sortDir === "asc" ? (av as number) - (bv as number) : (bv as number) - (av as number);
    });
    return arr;
}
