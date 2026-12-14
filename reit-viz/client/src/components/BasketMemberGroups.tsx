// A basket's members under classification headers (docs/universe-group-by-plan.md
// §13): Universe › Baskets, when Group by is on. Test ids: basket-grouprow (with
// data-basket, data-group-key, data-depth, data-count, data-collapsed, data-weight)
// and basket-group-chips.
import { useMemo, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { flattenGroups, type GroupNode } from "@/lib/universeGroups";
import { basketGroupKey, basketMemberTree } from "@/lib/basketGroups";

export interface BasketGrouping {
  levels: string[];
  rows: Map<string, Record<string, unknown>>;
  labelOf: (level: string) => string;
  isCollapsed: (key: string) => boolean;
  toggle: (key: string) => void;
  expand: (keys: string[]) => void;
}

export function BasketMemberGroups({
  basketId,
  tickers,
  grouping,
  weights,
  renderChip,
}: {
  basketId: string;
  tickers: string[];
  grouping: BasketGrouping;
  /** Each member's share of the weight, when the weighting fixes it. */
  weights?: Map<string, number> | null;
  renderChip: (ticker: string) => ReactNode;
}) {
  const { levels, rows, labelOf, isCollapsed, toggle } = grouping;
  const tree = useMemo(() => basketMemberTree(tickers, levels, rows, weights), [tickers, levels, rows, weights]);
  const draw = useMemo(() => flattenGroups(tree, (k) => isCollapsed(basketGroupKey(basketId, k))), [tree, isCollapsed, basketId]);

  // Members under one header wrap together, as the flat list does.
  const blocks: Array<{ kind: "group"; node: GroupNode<string>; depth: number } | { kind: "chips"; tickers: string[]; depth: number }> = [];
  for (const it of draw) {
    if (it.kind === "group") blocks.push(it);
    else {
      const last = blocks[blocks.length - 1];
      if (last?.kind === "chips" && last.depth === it.depth) last.tickers.push(it.row);
      else blocks.push({ kind: "chips", tickers: [it.row], depth: it.depth });
    }
  }

  return (
    <div className="flex flex-col gap-0.5 w-full">
      {blocks.map((b, i) => {
        if (b.kind === "chips") {
          return (
            <div key={`c${i}`} className="flex flex-wrap gap-1 py-0.5" style={{ paddingLeft: b.depth * 14 }} data-testid="basket-group-chips">
              {b.tickers.map((t) => renderChip(t))}
            </div>
          );
        }
        const n = b.node;
        const folded = isCollapsed(basketGroupKey(basketId, n.key));
        const w = n.sums.weight;
        const share = w && w.known > 0 ? w.total : null;
        const path = n.levels.map((lv, j) => `${labelOf(lv)}: ${n.values[j]}`).join(" › ");
        return (
          <button
            key={n.key}
            type="button"
            onClick={() => toggle(basketGroupKey(basketId, n.key))}
            className="flex items-center gap-1.5 text-left text-[10px] text-foreground hover:bg-muted/40 rounded px-1 py-0.5"
            style={{ paddingLeft: 4 + b.depth * 14 }}
            title={`${path}\n${n.count} member${n.count === 1 ? "" : "s"}${share != null ? ` · ${(share * 100).toFixed(1)}% of the basket's weight` : ""}\nClick to ${folded ? "open" : "fold"}.`}
            data-testid="basket-grouprow"
            data-basket={basketId}
            data-group-key={n.key}
            data-depth={b.depth}
            data-count={n.count}
            data-collapsed={folded ? "true" : "false"}
            data-weight={share != null ? share.toFixed(6) : undefined}
          >
            {folded ? <ChevronRight className="w-3 h-3 flex-shrink-0 text-muted-foreground" /> : <ChevronDown className="w-3 h-3 flex-shrink-0 text-muted-foreground" />}
            <span className="font-medium truncate" data-testid="basket-grouprow-name">{n.trail.join(" › ")}</span>
            <span className="font-mono text-muted-foreground flex-shrink-0" data-testid="basket-grouprow-count">· {n.count}</span>
            {share != null && (
              <span className="font-mono text-muted-foreground flex-shrink-0 ml-auto tabular-nums" data-testid="basket-grouprow-weight">
                {(share * 100).toFixed(1)}%
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
