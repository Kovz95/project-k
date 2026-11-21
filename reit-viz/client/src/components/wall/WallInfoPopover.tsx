// Wall page ⓘ popover: where this wall's names come from (the source) and a
// legend for every box on a tile (header strip, chart toolbar, axis tags).
import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import type { Wall } from "@/lib/walls";
import { summarizeIndicators } from "@/lib/walls";

export function wallSourceLabel(wall: Wall, basketName?: string): string {
  if (wall.source.kind === "universe") return "Universe";
  if (wall.source.kind === "basket") return `Basket · ${basketName ?? wall.source.id}`;
  if (wall.source.kind === "pairs") {
    if (wall.source.basketId) return `Pairs · basket ${basketName ?? wall.source.basketId}`;
    if (wall.source.scope) return wall.source.scope.source === "global" ? "Pairs · group (Global Universe)" : "Pairs · group (workbook)";
    return "Pairs · hand-picked names";
  }
  if (wall.source.kind === "class") return wall.source.scope.source === "global" ? "Group · Global Universe" : "Group · workbook";
  return "Frozen list";
}

export default function WallInfoPopover({ wall, tickers, basketName, onClose }: {
  wall: Wall; tickers: string[]; basketName?: string; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key); };
  }, [onClose]);
  const metric = wall.template.metrics[0] ?? "P/FFO FY2";
  const ind = summarizeIndicators(wall.template.indicators);
  const src = wall.source;
  return (
    <div
      ref={ref}
      className="fixed right-2 top-7 z-[80] w-[26rem] max-h-[80vh] overflow-y-auto rounded border border-border bg-popover shadow-xl text-xs p-3 space-y-3"
      data-testid="wall-info"
    >
      <div className="flex items-center">
        <span className="font-semibold">About this wall</span>
        <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={onClose} title="Close"><X className="w-3.5 h-3.5" /></button>
      </div>

      <section className="space-y-1" data-testid="wall-info-source">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Source · where the names come from</div>
        <div><span className="font-medium">{wallSourceLabel(wall, basketName)}</span> · {tickers.length} {src.kind === "pairs" ? "pairs" : "names"}</div>
        {src.kind === "universe" && (
          <p className="text-muted-foreground leading-snug">
            Every ticker in the app's workbook (the <span className="font-mono">/api/tickers</span> list — the same names the <b>Universe</b> tab
            lists before you filter) that has a <span className="font-mono">{metric}</span> series. Universe-tab filters do <b>not</b> narrow
            a wall; to show a subset, set the source to a basket or a frozen list on the Walls page.
          </p>
        )}
        {src.kind === "basket" && (
          <p className="text-muted-foreground leading-snug">Live: follows the basket's membership. Add/remove names on the Baskets page and the wall re-flows.</p>
        )}
        {src.kind === "pairs" && (
          <p className="text-muted-foreground leading-snug">
            Every A/B combination of {src.basketId ? "the basket's members (live)" : src.scope ? "the group's members (re-resolved on the Walls page)" : "the names picked on the Walls page"}. Each tile plots
            A's series ÷ B's series of the tile metric, matched by date. Removing a tile drops that pair only; restore it on the Walls page.
          </p>
        )}
        {src.kind === "list" && (
          <p className="text-muted-foreground leading-snug">A fixed list typed or saved on the Walls page (a universe wall becomes a list once you remove a name from it).</p>
        )}
        <p className="text-muted-foreground leading-snug">
          Each tile plots <span className="font-mono">{metric}</span>{wall.template.overlayClose ? " + share price" : ""} from that ticker's workbook
          series (<span className="font-mono">/api/ticker/&lt;TICKER&gt;/metric/…</span>).
          Order: {!wall.sort || wall.sort.by === "source" ? "source order" : wall.sort.by === "ticker" ? "ticker A→Z" : `by latest ${wall.sort.metric || metric} (${wall.sort.dir === "desc" ? "high first" : "low first"})`}
          {wall.slots ? ", with a manual slot arrangement" : ""}.
        </p>
        <div className="max-h-24 overflow-y-auto rounded border border-border/50 p-1 font-mono text-[10px] leading-relaxed" data-testid="wall-info-tickers">{tickers.join("  ")}</div>
        <a href="#/walls" className="underline text-muted-foreground hover:text-foreground">Change the source on the Walls page →</a>
      </section>

      <section className="space-y-1.5" data-testid="wall-info-legend">
        <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Reading a tile</div>
        <Row k={<><b>ADC</b> Agree Realty … <span className="font-mono">15.15</span></>}>
          Title strip: ticker, company name, and the <b>latest value</b> of the tile's metric (here a {metric} multiple). Click it to open the name in Charts; <span className="font-mono">⋯</span> / right-click = tile menu. An amber chip = this tile uses its own metric; a blue “own” chip = its own indicators.
        </Row>
        <Row k={<span className="font-mono text-muted-foreground">ADC · 1 series · LOG · Raw Z % SymLog · ⓘ · C W M · 📷</span>}>
          The chart's own toolbar: how many lines are plotted, log scale, a display transform (Raw value / Z-score / percentile / sign-preserving log), bar frequency (C = chart's, W = weekly, M = monthly) and PNG export. These change only that tile, only in this window.
        </Row>
        <Row k={<span className="px-1 rounded bg-sky-700 dark:bg-sky-500 text-white font-mono">ADC P/FFO FY2 15.16</span>}>
          Right-axis tag = a line's <b>last value</b>, in that line's color. The dotted horizontal line carries the same level across the chart.
        </Row>
        <Row k={<span className="px-1 rounded bg-cyan-700 dark:bg-cyan-500 text-white font-mono">HMA 200 (P/FFO FY2) 15.82</span>}>
          An indicator line: <b>HMA 200</b> = 200-day Hull moving average, computed on the tile's {metric} series (the part in parentheses).
          {ind.length ? <> This wall adds <span className="font-mono">{ind.join(", ")}</span> to every tile.</> : null} Change it with the ↗ Indicators button.
        </Row>
        <Row k={<span className="font-mono text-muted-foreground">2024 · May · Sep</span>}>
          Shared time axis — every tile in this window pans/zooms together (“sync axis”), and the crosshair date follows the tile under the mouse.
        </Row>
      </section>
    </div>
  );
}

function Row({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-0.5">
      <div className="text-[11px]">{k}</div>
      <div className="text-muted-foreground leading-snug pl-2 border-l border-border/60">{children}</div>
    </div>
  );
}
