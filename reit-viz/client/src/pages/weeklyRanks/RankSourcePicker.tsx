// Weekly Ranks › "Ranking:" picker (docs/weekly-ranks-rebuild-plan.md §1.1): what the
// page ranks. The Long/Short Book (all / longs / shorts), your saved baskets, the auto
// baskets (grouped by level, collapsed until searched), rankings whose basket was
// deleted, and a New basket box.
import { useMemo, useRef, useState } from "react";
import { ChevronDown, Plus, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hinted } from "@/components/Hinted";
import { isAutoBasketId, groupAutoBaskets, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import type { Basket } from "@/lib/useBaskets";
import { BOOK_KEYS, BOOK_KEY_LABEL, basketKey, type Ranking } from "@/lib/rankingsModel";
import { foreignModeLabel } from "@/lib/dataMode";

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
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [newName, setNewName] = useState("");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  // A mouse pick must not hand focus back to the trigger: its hint would open over
  // the toolbar below and eat the next click (same fix as PagePresets).
  const pointerInside = useRef(false);

  const t = q.trim().toLowerCase();
  const match = (s: string) => !t || s.toLowerCase().includes(t);
  const saved = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);
  const autoGroups = useMemo(() => groupAutoBaskets(baskets.filter((b) => isAutoBasketId(b.id))), [baskets]);

  const pick = (key: string) => { onPick(key); setOpen(false); setQ(""); };
  const row = (key: string, label: string, count: number | null, extra?: string) => {
    const badge = rankedBadge(rankings[key]);
    return (
      <button
        key={key}
        type="button"
        onClick={() => pick(key)}
        className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left text-[11px] hover:bg-accent ${key === activeKey ? "bg-primary/10 text-primary" : ""}`}
        data-testid="wr-source-opt"
        data-key={key}
      >
        <span className="truncate flex-1" title={label}>{label}{extra ? <span className="text-muted-foreground"> · {extra}</span> : null}</span>
        {badge && <span className="shrink-0 rounded bg-violet-500/15 text-violet-300 px-1 text-[9.5px]" data-testid="wr-source-ranked">{badge}</span>}
        {count != null && <span className="shrink-0 tabular-nums text-muted-foreground text-[10px]">{count}</span>}
      </button>
    );
  };
  const heading = (s: string) => <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{s}</div>;

  const bookRows = BOOK_KEYS.filter((k) => match(BOOK_KEY_LABEL[k]));
  const savedRows = saved.filter((b) => match(b.name));
  const detachedRows = detachedKeys.filter((k) => match(rankings[k]?.label || k));

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <Hinted id="wr-source"><PopoverTrigger asChild>
        <button
          type="button"
          className="h-7 inline-flex items-center gap-1.5 rounded border border-border bg-background px-2 text-xs max-w-[320px] hover:border-foreground/30"
          data-testid="wr-source"
          data-key={activeKey}
        >
          <span className="truncate font-medium">{activeLabel || "Pick what to rank"}</span>
          <span className="text-muted-foreground tabular-nums">{activeCount}</span>
          <ChevronDown className="w-3 h-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger></Hinted>
      <PopoverContent
        align="start"
        className="w-[360px] p-0"
        onPointerDownCapture={() => { pointerInside.current = true; }}
        onKeyDownCapture={() => { pointerInside.current = false; }}
        onCloseAutoFocus={(e) => { if (pointerInside.current) e.preventDefault(); pointerInside.current = false; }}
        data-testid="wr-source-panel"
      >
        <div className="p-1.5 border-b border-border relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          {/* No Hinted wrapper: it auto-focuses, and a focus-opened hint would sit over the page. */}
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search baskets…"
            className="w-full h-7 pl-7 pr-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid="wr-source-search"
          />
        </div>
        <div className="max-h-[420px] overflow-auto p-1">
          {bookRows.length > 0 && heading("Long/Short Book")}
          {bookRows.map((k) => row(k, BOOK_KEY_LABEL[k], k === "book:all" ? bookCounts.all : k === "book:long" ? bookCounts.long : bookCounts.short))}
          {savedRows.length > 0 && heading("My baskets")}
          {savedRows.map((b) => row(basketKey(b.id), b.name, b.tickers.length, foreignModeLabel((b as { dataMode?: string }).dataMode) || undefined))}
          {detachedRows.length > 0 && heading("Rankings without a basket")}
          {detachedRows.map((k) => row(k, rankings[k]?.label || k, rankings[k]?.order.length ?? null, "basket deleted"))}
          {autoGroups.length > 0 && heading("Auto baskets")}
          {autoGroups.map(([g, list]) => {
            const shown = list.filter((b) => match(b.name));
            if (!shown.length) return null;
            const expanded = !!t || openGroups.has(g);
            return (
              <div key={g}>
                <Hinted id="wr-source-group" side="right"><button
                  type="button"
                  className="w-full flex items-center gap-1 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setOpenGroups((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
                  data-testid="wr-source-group"
                  data-group={g}
                >
                  <span className="inline-block w-3">{expanded ? "▾" : "▸"}</span>
                  <span className="flex-1 text-left">{AUTO_BASKET_GROUP_LABELS[g] ?? g}</span>
                  <span className="tabular-nums text-[10px]">{shown.length}</span>
                </button></Hinted>
                {expanded && <div className="pl-3">{shown.slice(0, 300).map((b) => row(basketKey(b.id), b.name.replace(/^Auto [^:]+:\s*/, ""), b.tickers.length))}</div>}
              </div>
            );
          })}
          {!bookRows.length && !savedRows.length && !detachedRows.length && autoGroups.every(([, l]) => !l.some((b) => match(b.name))) && (
            <div className="px-2 py-2 text-[11px] text-muted-foreground">No basket matches “{q}”.</div>
          )}
        </div>
        <div className="border-t border-border p-1.5 flex gap-1">
          <Hinted id="wr-source-new-name"><input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && newName.trim()) { onNewBasket(newName.trim()); setNewName(""); setOpen(false); } }}
            placeholder="New basket name…"
            className="flex-1 h-7 px-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid="wr-source-new-name"
          /></Hinted>
          <Hinted id="wr-source-new"><button
            type="button"
            disabled={!newName.trim()}
            onClick={() => { onNewBasket(newName.trim()); setNewName(""); setOpen(false); }}
            className="h-7 px-2 inline-flex items-center gap-1 rounded border border-border text-xs hover:bg-accent disabled:opacity-40"
            data-testid="wr-source-new"
          ><Plus className="w-3 h-3" />New basket</button></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}
