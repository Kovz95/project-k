// Page bar for wide tables a group run can overflow: variable-height table rows
// can't use VirtualRows, so the DOM stays bounded by paging, and every row is
// still reachable. A list that fits one page shows no bar.
import { useEffect, useMemo, useState } from "react";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedWidgets";

export const ROWS_PER_PAGE = 500;

export function usePagedRows<T>(rows: T[], size = ROWS_PER_PAGE) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  useEffect(() => { setPage((p) => Math.min(p, pages - 1)); }, [pages]);
  const shown = useMemo(() => (rows.length <= size ? rows : rows.slice(page * size, (page + 1) * size)), [rows, page, size]);
  return { shown, page, pages, setPage, start: page * size, total: rows.length, size };
}

export function PagedRowsBar({ pager, testId }: { pager: ReturnType<typeof usePagedRows<any>>; testId: string }) {
  const { page, pages, setPage, start, total, size } = pager;
  if (pages <= 1) return null;
  const btn = "px-1.5 py-0.5 rounded border border-border/40 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40";
  return (
    <div className="flex items-center justify-center gap-2 py-1.5 text-[10px] font-mono text-muted-foreground" data-testid={testId}>
      <Hinted id="shared-rows-prev"><button className={btn} disabled={page === 0} onClick={() => setPage(page - 1)} data-testid={`${testId}-prev`}>Prev</button></Hinted>
      <span data-testid={`${testId}-range`}>Rows {(start + 1).toLocaleString()}–{Math.min(start + size, total).toLocaleString()} of {total.toLocaleString()}</span>
      <Hinted id="shared-rows-next"><button className={btn} disabled={page >= pages - 1} onClick={() => setPage(page + 1)} data-testid={`${testId}-next`}>Next</button></Hinted>
    </div>
  );
}
