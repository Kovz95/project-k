// Chart Walls index (docs/chart-wall-plan.md §7). Phase 1 = minimal builder:
// name / source / tile metric / layout per wall, page links to open as tabs or
// windows, copy-all-URLs. Phase 2 adds the full editor (manual slots, sort,
// hand-offs); Phase 3 adds the positioned pop-out launcher.
import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import { useBaskets } from "@/lib/useBaskets";
import { isAutoBasketId } from "@/lib/autoBaskets";
import type { GridLayout } from "@/components/GridLayoutPicker";
import {
  useWalls, upsertWall, deleteWall, newWallId, resolveWallTickers, wallPageCount, wallPageUrl,
  DEFAULT_WALL_METRIC, type Wall, type WallSource,
} from "@/lib/walls";

const LAYOUTS: GridLayout[] = ["4x2", "2x4", "2x2", "3x2", "2x3", "3x3", "4x4", "2x1", "1x2", "1x1"];

export default function Walls() {
  const { walls, ready } = useWalls();
  const { baskets } = useBaskets();
  const [metas, setMetas] = useState<TickerMeta[]>([]);
  useEffect(() => { getTickers().then(setMetas).catch(() => setMetas([])); }, []);
  const metricOptions = useMemo(() => {
    const set = new Set<string>();
    metas.forEach((m) => m.metrics?.forEach((x) => set.add(x)));
    return [...set].sort();
  }, [metas]);
  const userBaskets = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);

  const addWall = () => {
    const now = Date.now();
    upsertWall({
      id: newWallId(),
      name: `Wall ${walls.length + 1}`,
      source: { kind: "universe" },
      layout: "4x2",
      template: { metrics: [DEFAULT_WALL_METRIC], sync: true },
      createdAt: now,
      updatedAt: now,
    });
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4" data-testid="walls-root">
      <div className="flex items-center gap-3">
        <h1 className="text-sm font-semibold">Chart Walls</h1>
        <span className="text-[11px] text-muted-foreground">
          One definition → N pages of tiles. Every page is a URL: open it as a tab or drag it to a monitor. Add <span className="font-mono">?kiosk=1</span> for chrome-less.
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={addWall} data-testid="walls-add">
          <Plus className="w-3 h-3" /> New wall
        </Button>
      </div>
      {!ready && <div className="text-xs text-muted-foreground">Loading…</div>}
      {ready && walls.length === 0 && <div className="text-xs text-muted-foreground">No walls yet.</div>}
      {walls.map((w) => (
        <WallCard key={w.id} wall={w} metas={metas} metricOptions={metricOptions} baskets={userBaskets} />
      ))}
      <datalist id="wall-metric-options">
        {metricOptions.map((m) => <option key={m} value={m} />)}
      </datalist>
    </div>
  );
}

function WallCard({ wall, metas, baskets, metricOptions }: {
  wall: Wall; metas: TickerMeta[]; baskets: { id: string; name: string; tickers: string[] }[]; metricOptions: string[];
}) {
  const { baskets: allBaskets } = useBaskets();
  const tickers = useMemo(() => resolveWallTickers(wall, allBaskets, metas), [wall, allBaskets, metas]);
  const pages = wallPageCount(wall, tickers);
  const patch = (p: Partial<Wall>) => upsertWall({ ...wall, ...p });
  const patchTemplate = (p: Partial<Wall["template"]>) => patch({ template: { ...wall.template, ...p } });
  const sourceValue = wall.source.kind === "basket" ? `basket:${wall.source.id}` : wall.source.kind;
  const setSource = (v: string) => {
    let source: WallSource;
    if (v === "universe") source = { kind: "universe" };
    else if (v === "list") source = { kind: "list", tickers: tickers.slice() };
    else source = { kind: "basket", id: v.slice("basket:".length) };
    patch({ source, slots: undefined });
  };
  const [copied, setCopied] = useState(false);
  const urls = Array.from({ length: pages }, (_, k) => wallPageUrl(wall.id, k, true));
  const copyUrls = async () => {
    try { await navigator.clipboard.writeText(urls.join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch {}
  };
  const openAllTabs = () => {
    // Plain tabs (no popup features). Browsers may allow only one per click
    // unless pop-ups are allowed for this site — the positioned launcher is Phase 3.
    urls.forEach((u, k) => window.open(u, `reit-viz-wall-${wall.id}-${k}`));
  };
  const metric = wall.template.metrics[0] ?? DEFAULT_WALL_METRIC;
  const metricKnown = metricOptions.length === 0 || metricOptions.includes(metric) || /\(Default\)$/.test(metric) || /FY1$/.test(metric);

  return (
    <div className="rounded border border-border/60 p-3 space-y-2" data-testid={`wall-card-${wall.id}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <input
          className="h-7 px-2 bg-background border border-border rounded text-xs font-medium w-56"
          value={wall.name}
          onChange={(e) => patch({ name: e.target.value })}
          data-testid={`wall-name-${wall.id}`}
        />
        <label className="flex items-center gap-1 text-muted-foreground">
          source
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={sourceValue} onChange={(e) => setSource(e.target.value)} data-testid={`wall-source-${wall.id}`}>
            <option value="universe">Universe (names with the metric)</option>
            {baskets.map((b) => <option key={b.id} value={`basket:${b.id}`}>Basket · {b.name} ({b.tickers.length})</option>)}
            <option value="list">Frozen list</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          tile
          <input
            className={`h-7 px-2 bg-background border rounded text-xs w-40 ${metricKnown ? "border-border" : "border-amber-500"}`}
            list="wall-metric-options"
            value={metric}
            onChange={(e) => patchTemplate({ metrics: [e.target.value] })}
            title={metricKnown ? "Tile metric" : "Metric not found in the workbook"}
            data-testid={`wall-metric-${wall.id}`}
          />
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={!!wall.template.overlayClose} onChange={(e) => patchTemplate({ overlayClose: e.target.checked })} /> + close
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={wall.template.sync !== false} onChange={(e) => patchTemplate({ sync: e.target.checked })} /> sync axis
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          layout
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={wall.layout} onChange={(e) => patch({ layout: e.target.value as GridLayout, slots: undefined })} data-testid={`wall-layout-${wall.id}`}>
            {LAYOUTS.map((l) => <option key={l} value={l}>{l.replace("x", "×")}</option>)}
          </select>
        </label>
        <span className="text-muted-foreground" data-testid={`wall-summary-${wall.id}`}>{tickers.length} names · {pages} page{pages === 1 ? "" : "s"}</span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={copyUrls} title="Copy every page URL (kiosk) to the clipboard">
          <Copy className="w-3 h-3" /> {copied ? "Copied" : "Copy URLs"}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={openAllTabs} title="Open every page as a tab (browser may limit to one per click)">
          <ExternalLink className="w-3 h-3" /> Open all
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => { if (window.confirm(`Delete wall "${wall.name}"?`)) deleteWall(wall.id); }} data-testid={`wall-delete-${wall.id}`}>
          <Trash2 className="w-3 h-3" />
        </Button>
      </div>
      {wall.source.kind === "list" && (
        <textarea
          className="w-full h-16 px-2 py-1 bg-background border border-border rounded text-xs font-mono"
          value={wall.source.tickers.join(" ")}
          onChange={(e) => patch({ source: { kind: "list", tickers: e.target.value.split(/[\s,]+/).filter(Boolean).map((t) => t.toUpperCase()) } })}
          placeholder="PLD EQIX AMT …"
        />
      )}
      <div className="flex flex-wrap gap-1">
        {urls.map((u, k) => (
          <a
            key={k}
            href={u}
            target={`reit-viz-wall-${wall.id}-${k}`}
            className="px-2 h-6 inline-flex items-center rounded border border-border text-[11px] font-mono hover:bg-accent"
            title={u}
            data-testid={`wall-page-link-${wall.id}-${k + 1}`}
          >
            {k + 1}
          </a>
        ))}
        <a href={`#/wall/${encodeURIComponent(wall.id)}/1`} className="px-2 h-6 inline-flex items-center text-[11px] text-muted-foreground hover:text-foreground" data-testid={`wall-open-here-${wall.id}`}>
          open here →
        </a>
      </div>
    </div>
  );
}
