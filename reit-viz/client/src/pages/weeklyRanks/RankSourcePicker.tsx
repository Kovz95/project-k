// Weekly Ranks › "Ranking:" picker (docs/weekly-ranks-rebuild-plan.md §1.1): what the
// page ranks. The Long/Short Book (all / longs / shorts), your saved baskets, the auto
// baskets (grouped by level, collapsed until searched), rankings whose basket was
// deleted, and a New basket box. The list is the shared UniversePicker (Breadth uses
// it too); this adds the "ranked" badges, the deleted-basket rankings and the box.
import { useState } from "react";
import { Plus } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { UniversePicker } from "@/components/UniversePicker";
import type { Basket } from "@/lib/useBaskets";
import type { Ranking } from "@/lib/rankingsModel";

export interface SourceOption {
  key: string;
  label: string;
  count: number | null;
}

function rankedBadge(r: Ranking | undefined): string | null {
  if (!r || (!r.order.length && !r.pins.length && !r.snapshots.length)) return null;
  const calls = r.pins.length + r.ties.length;
  const last = r.snapshots.map((s) => s.date).sort().pop();
  return ["ranked", calls ? `${calls} call${calls > 1 ? "s" : ""}` : "", last ? `saved ${last}` : ""].filter(Boolean).join(" · ");
}

export function RankSourcePicker({
  activeKey,
  activeLabel,
  activeCount,
  rankings,
  baskets,
  bookCounts,
  detachedKeys,
  onPick,
  onNewBasket,
}: {
  activeKey: string;
  activeLabel: string;
  activeCount: number;
  rankings: Record<string, Ranking>;
  /** Saved + auto baskets (useBaskets). */
  baskets: Basket[];
  bookCounts: { all: number; long: number; short: number };
  /** Ranking keys whose basket no longer exists. */
  detachedKeys: string[];
  onPick: (key: string) => void;
  onNewBasket: (name: string) => void;
}) {
  const [newName, setNewName] = useState("");
  return (
    <UniversePicker
      activeKey={activeKey}
      activeLabel={activeLabel}
      activeCount={activeCount}
      placeholder="Pick what to rank"
      baskets={baskets}
      bookCounts={bookCounts}
      onPick={onPick}
      badge={(key) => rankedBadge(rankings[key])}
      afterSaved={{
        heading: "Rankings without a basket",
        rows: detachedKeys.map((k) => ({ key: k, label: rankings[k]?.label || k, count: rankings[k]?.order.length ?? null, extra: "basket deleted" })),
      }}
      testId="wr-source"
      hintPrefix="wr-source"
      footer={(close) => (
        <div className="border-t border-border p-1.5 flex gap-1">
          <Hinted id="wr-source-new-name"><input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) { onNewBasket(newName.trim()); setNewName(""); close(); } }}
            placeholder="New basket name…"
            className="flex-1 h-7 px-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid="wr-source-new-name"
          /></Hinted>
          <Hinted id="wr-source-new"><button
            type="button"
            disabled={!newName.trim()}
            onClick={() => { onNewBasket(newName.trim()); setNewName(""); close(); }}
            className="h-7 px-2 inline-flex items-center gap-1 rounded border border-border text-xs hover:bg-accent disabled:opacity-40"
            data-testid="wr-source-new"
          ><Plus className="w-3 h-3" />New basket</button></Hinted>
        </div>
      )}
    />
  );
}
