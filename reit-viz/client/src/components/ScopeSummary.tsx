// What a Global run covers: size, price-only names, mixed regions. Same lines as
// GroupScopeControl's summary, for pages whose filters live elsewhere.
import { useMemo } from "react";
import { LARGE_RUN_NAMES, regionsIn, scopeSize } from "@/lib/groupScope";
import type { ListingRow } from "@/lib/scopeListing";

const fmt = (n: number) => n.toLocaleString();

export function ScopeSummary({
  rows,
  testIdPrefix,
  pairs = false,
  dailySessions = true,
}: {
  rows: ListingRow[];
  testIdPrefix: string;
  pairs?: boolean;
  /** Bars are daily, so sessions that don't overlap can mislead. */
  dailySessions?: boolean;
}) {
  const p = testIdPrefix;
  const n = rows.length;
  const priceOnly = useMemo(() => rows.filter((r) => r.priceOnly).length, [rows]);
  const regions = useMemo(() => regionsIn(rows), [rows]);
  const size = scopeSize(n);
  return (
    <div className="text-[10px] leading-snug text-muted-foreground space-y-0.5" data-testid={`${p}-summary`}>
      <div>
        <span className="text-foreground font-semibold" data-testid={`${p}-count`}>{fmt(n)} names</span>
        {priceOnly > 0 && (
          <>
            {" · "}{fmt(n - priceOnly)} workbook,{" "}
            <span className="text-sky-300" data-testid={`${p}-price-only`}>{fmt(priceOnly)} price-only</span>
          </>
        )}
      </div>
      {priceOnly > 0 && <div>Price-only names have the alert price store's price and volume in their local currency, with no fundamentals.</div>}
      {n >= LARGE_RUN_NAMES && (
        <div className="text-yellow-400" data-testid={`${p}-size-note`}>
          Large run: {fmt(size.names)} names{pairs ? `, ${fmt(size.pairs)} pairs` : ""}, up to about {fmt(size.mb)} MB. It may take a while.
        </div>
      )}
      {dailySessions && regions.length > 1 && (
        <div className="text-yellow-400" data-testid={`${p}-region-note`}>
          Mixes {regions.join(", ")}. Their sessions don't overlap, so same-day comparisons can mislead. Weekly bars are safer.
        </div>
      )}
    </div>
  );
}

/** Marks a result row whose name has price and volume only. */
export function PriceOnlyBadge() {
  return (
    <span className="px-1 rounded border border-sky-500/40 text-sky-300 text-[9px] font-normal" title="Not in the workbook: the alert price store's price and volume in local currency, no fundamentals.">
      Price-only
    </span>
  );
}
