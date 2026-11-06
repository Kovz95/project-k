// "Add to wall…" target picker. Any surface can request it without knowing
// about walls: `window.dispatchEvent(new CustomEvent("reit-viz:add-to-wall",
// { detail: { ticker } }))` — the Charts pane context menu does. Mounted once
// in App (never in kiosk windows).
import { useEffect, useMemo, useState } from "react";
import { useExcludedTickers } from "@/lib/excludedTickers";
import { LayoutGrid, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import { useBaskets } from "@/lib/useBaskets";
import {
  useWalls, upsertWall, createWallFromTickers, resolveWallTickers, addTickerToWall, wallPairLegs, type Wall,
} from "@/lib/walls";

export const ADD_TO_WALL_EVENT = "reit-viz:add-to-wall";

export default function AddToWallDialog() {
  const [ticker, setTicker] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { walls } = useWalls();
  const { baskets, updateBasket } = useBaskets();
  const excluded = useExcludedTickers("workbook");
  const [metas, setMetas] = useState<TickerMeta[]>([]);
  const [newName, setNewName] = useState("");

  useEffect(() => {
    const h = (e: Event) => {
      const tk = String((e as CustomEvent).detail?.ticker ?? "").toUpperCase().trim();
      if (!tk) return;
      setTicker(tk);
      setDone(null);
      getTickers().then(setMetas).catch(() => {});
    };
    window.addEventListener(ADD_TO_WALL_EVENT, h);
    return () => window.removeEventListener(ADD_TO_WALL_EVENT, h);
  }, []);

  const membership = useMemo(() => {
    const m = new Map<string, boolean>();
    if (!ticker) return m;
    walls.forEach((w) => m.set(w.id, (w.source.kind === "pairs" ? wallPairLegs(w, baskets) : resolveWallTickers(w, baskets, metas, excluded)).includes(ticker)));
    return m;
  }, [walls, baskets, metas, ticker, excluded]);

  if (!ticker) return null;

  const addTo = (w: Wall) => {
    if (w.source.kind === "basket" || (w.source.kind === "pairs" && w.source.basketId)) {
      // A basket-backed wall (names or pairs) grows through its basket.
      const basketId = w.source.kind === "basket" ? w.source.id : w.source.basketId!;
      const basket = baskets.find((x) => x.id === basketId);
      if (!basket) return;
      if (!basket.tickers.includes(ticker)) updateBasket(basket.id, { tickers: [...basket.tickers, ticker] });
    } else {
      upsertWall(addTickerToWall(w, ticker, resolveWallTickers(w, baskets, metas, excluded)));
    }
    setDone(w.name);
    setTimeout(() => setTicker(null), 1200);
  };
  const createNew = () => {
    const w = createWallFromTickers(newName.trim() || `${ticker} wall`, [ticker]);
    setNewName("");
    setDone(w.name);
    setTimeout(() => setTicker(null), 1200);
  };

  return (
    <div
      className="fixed bottom-10 right-4 z-[80] w-72 rounded border border-border bg-popover shadow-xl text-xs"
      data-testid="add-to-wall-dialog"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border/60">
        <LayoutGrid className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="font-medium">Add <span className="font-mono">{ticker}</span> to wall</span>
        <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => setTicker(null)} data-testid="add-to-wall-close"><X className="w-3.5 h-3.5" /></button>
      </div>
      {done ? (
        <div className="px-3 py-3 text-emerald-400" data-testid="add-to-wall-done">Added to “{done}”.</div>
      ) : (
        <div className="p-2 space-y-1 max-h-72 overflow-y-auto">
          {walls.length === 0 && <div className="px-1 py-1 text-muted-foreground">No walls yet.</div>}
          {/* A group wall's names come from its rule, so a name can't be added by hand. */}
          {walls.filter((w) => w.source.kind !== "class").map((w) => {
            const has = membership.get(w.id);
            return (
              <button
                key={w.id}
                className="w-full text-left px-2 py-1.5 rounded hover:bg-accent flex items-center gap-2 disabled:opacity-50"
                disabled={!!has}
                onClick={() => addTo(w)}
                data-testid={`add-to-wall-${w.id}`}
                title={has ? "Already on this wall" : w.source.kind === "basket" ? "Adds the ticker to the wall's basket" : "Adds the ticker to the wall's list"}
              >
                <span className="flex-1 truncate">{w.name}</span>
                <span className="text-[10px] text-muted-foreground">{w.source.kind}{has ? " · on wall" : ""}</span>
              </button>
            );
          })}
          <div className="flex items-center gap-1 pt-1 border-t border-border/60">
            <input
              className="h-7 flex-1 px-2 bg-background border border-border rounded text-xs"
              placeholder="New wall name…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") createNew(); }}
              data-testid="add-to-wall-new-name"
            />
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={createNew} data-testid="add-to-wall-create">New</Button>
          </div>
        </div>
      )}
    </div>
  );
}
