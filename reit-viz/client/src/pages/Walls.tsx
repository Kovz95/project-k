// Chart Walls index + editor (docs/chart-wall-plan.md §7, Phase 2).
// Per wall: name / source / tile metric (grouped) / overlay / sync / layout /
// page size / sort, page links (tabs), copy URLs, duplicate, delete, and an
// arranger: every page as a cols×rows slot grid with draggable ticker chips
// (drag between slots or pages → explicit `slots` override; reset → arithmetic).
// Phase 3 adds the positioned pop-out launcher.
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2, CopyPlus, Grid3X3, RotateCcw } from "lucide-react";
import WallLauncher from "@/components/wall/WallLauncher";
import { cloneIndicators, loadIndicatorSets, INDICATOR_SETS_KEY, type IndicatorSet } from "@/components/IndicatorsPanel";
import { loadServerPref } from "@/lib/serverPrefs";
import { Button } from "@/components/ui/button";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import { groupMetricsByCategory } from "@/lib/metricCategories";
import { useBaskets } from "@/lib/useBaskets";
import { isAutoBasketId } from "@/lib/autoBaskets";
import { parseGrid, type GridLayout } from "@/components/GridLayoutPicker";
import {
  useWalls, useWallTickers, upsertWall, deleteWall, duplicateWall, newWallId, wallPageSize,
  wallPageTickers, swapSlots, setTileOverride, summarizeIndicators, DEFAULT_WALL_METRIC, type Wall, type WallSource, type WallSort,
} from "@/lib/walls";

const LAYOUTS: GridLayout[] = ["4x2", "2x4", "2x2", "3x2", "2x3", "3x3", "4x4", "2x1", "1x2", "1x1"];

export default function Walls() {
  const { walls, ready } = useWalls();
  const { baskets } = useBaskets();
  const [metas, setMetas] = useState<TickerMeta[]>([]);
  useEffect(() => { getTickers().then(setMetas).catch(() => setMetas([])); }, []);
  const metricGroups = useMemo(() => {
    const set = new Set<string>();
    metas.forEach((m) => m.metrics?.forEach((x) => set.add(x)));
    return groupMetricsByCategory([...set].sort());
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
          One definition → N pages of tiles. Every page is a URL: open it as a tab or drag it to a monitor. Page links add <span className="font-mono">?kiosk=1</span> (chrome-less).
        </span>
        <span className="flex-1" />
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={addWall} data-testid="walls-add">
          <Plus className="w-3 h-3" /> New wall
        </Button>
      </div>
      {!ready && <div className="text-xs text-muted-foreground">Loading…</div>}
      {ready && walls.length === 0 && <div className="text-xs text-muted-foreground">No walls yet.</div>}
      {walls.map((w) => (
        <WallCard key={w.id} wall={w} metas={metas} metricGroups={metricGroups} baskets={userBaskets} />
      ))}
    </div>
  );
}

function MetricSelect({ value, onChange, groups, testId, allowEmpty }: {
  value: string; onChange: (m: string) => void; groups: { category: string; metrics: string[] }[]; testId?: string; allowEmpty?: string;
}) {
  const known = groups.some((g) => g.metrics.includes(value));
  return (
    <select
      className={`h-7 px-1 bg-background border rounded text-xs max-w-[13rem] ${known || !value ? "border-border" : "border-amber-500"}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      data-testid={testId}
      title={known || !value ? "" : "Metric not in the workbook (kept as typed)"}
    >
      {allowEmpty !== undefined && <option value="">{allowEmpty}</option>}
      {!known && value && <option value={value}>{value}</option>}
      {groups.map((g) => (
        <optgroup key={g.category} label={g.category}>
          {g.metrics.map((m) => <option key={m} value={m}>{m}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

// Wall-default indicators: summary + apply a saved Indicator Set (the same
// sets every Indicators panel in the app saves) + clear. Per-tile edits live on
// the wall page (Indicators panel / tile menu) where you can see the result.
function IndicatorsRow({ wall }: { wall: Wall }) {
  const [sets, setSets] = useState<IndicatorSet[]>(() => loadIndicatorSets());
  useEffect(() => {
    let alive = true;
    void loadServerPref<IndicatorSet[]>(INDICATOR_SETS_KEY).then((srv) => { if (alive && Array.isArray(srv)) setSets(srv); });
    return () => { alive = false; };
  }, []);
  const summary = summarizeIndicators(wall.template.indicators);
  const tileCount = Object.values(wall.tileOverrides ?? {}).filter((o) => o.indicators).length;
  const apply = (id: string) => {
    const s = sets.find((x) => x.id === id);
    if (!s) return;
    upsertWall({ ...wall, template: { ...wall.template, indicators: cloneIndicators(s.indicators) } });
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid={`wall-indicators-${wall.id}`}>
      <span className="text-muted-foreground">indicators</span>
      <span className="font-mono" data-testid={`wall-indicators-summary-${wall.id}`}>{summary.length ? summary.join(", ") : "none"}</span>
      {summary.length > 0 && (
        <button className="text-muted-foreground hover:text-foreground" onClick={() => upsertWall({ ...wall, template: { ...wall.template, indicators: undefined } })} title="Clear the wall's indicators" data-testid={`wall-indicators-clear-${wall.id}`}>×</button>
      )}
      <select className="h-6 px-1 bg-background border border-border rounded text-[11px]" value="" onChange={(e) => { if (e.target.value) apply(e.target.value); }} title="Apply a saved Indicator Set to every tile" data-testid={`wall-indicators-set-${wall.id}`}>
        <option value="">{sets.length ? "apply saved set…" : "no saved sets (save one from any Indicators panel)"}</option>
        {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {tileCount > 0 && <span className="text-sky-300">{tileCount} tile{tileCount === 1 ? "" : "s"} with own indicators</span>}
      <a href={`#/wall/${encodeURIComponent(wall.id)}/1`} className="text-muted-foreground hover:text-foreground underline" title="Edit indicators on the wall page (Indicators panel)">edit on wall →</a>
    </div>
  );
}

// Per-ticker metric overrides (a name without FFO shows P/AFFO, …): list the
// current ones with a clear button, and add one from a ticker + metric pick.
function TileOverridesRow({ wall, tickers, metricGroups }: { wall: Wall; tickers: string[]; metricGroups: { category: string; metrics: string[] }[] }) {
  const entries = Object.entries(wall.tileOverrides ?? {});
  const [addTk, setAddTk] = useState("");
  const [addMetric, setAddMetric] = useState("");
  const add = () => {
    if (!addTk || !addMetric) return;
    upsertWall(setTileOverride(wall, addTk, { ...(wall.tileOverrides?.[addTk] ?? {}), metrics: [addMetric] }));
    setAddTk(""); setAddMetric("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid={`wall-overrides-${wall.id}`}>
      <span className="text-muted-foreground">tile overrides{entries.length ? "" : " (none)"}</span>
      {entries.map(([tk, o]) => (
        <span key={tk} className="inline-flex items-center gap-1 px-1.5 h-6 rounded border border-amber-500/40 bg-amber-500/10 font-mono" data-testid={`wall-override-${wall.id}-${tk}`}>
          <span className="font-semibold">{tk}</span>
          <span className="text-amber-200">{o.metrics?.join(" + ") ?? "(wall metric)"}{o.overlayClose == null ? "" : o.overlayClose ? " + close" : " − close"}{o.indicators ? ` · ${summarizeIndicators(o.indicators).join(", ") || "own indicators"}` : ""}</span>
          <button className="text-muted-foreground hover:text-foreground" onClick={() => upsertWall(setTileOverride(wall, tk, null))} title={`Use the wall's metric for ${tk}`} data-testid={`wall-override-clear-${wall.id}-${tk}`}>×</button>
        </span>
      ))}
      <select className="h-6 px-1 bg-background border border-border rounded text-[11px]" value={addTk} onChange={(e) => setAddTk(e.target.value)} data-testid={`wall-override-ticker-${wall.id}`}>
        <option value="">ticker…</option>
        {tickers.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
      <MetricSelect value={addMetric} onChange={setAddMetric} groups={metricGroups} allowEmpty="metric…" testId={`wall-override-metric-${wall.id}`} />
      <Button size="sm" variant="ghost" className="h-6 text-[11px]" disabled={!addTk || !addMetric} onClick={add} data-testid={`wall-override-add-${wall.id}`}>Set</Button>
    </div>
  );
}

function WallCard({ wall, metas, baskets, metricGroups }: {
  wall: Wall; metas: TickerMeta[]; baskets: { id: string; name: string; tickers: string[] }[]; metricGroups: { category: string; metrics: string[] }[];
}) {
  const { tickers, pages } = useWallTickers(wall);
  const nameOf = useMemo(() => new Map(metas.map((m) => [m.ticker.toUpperCase(), m.name])), [metas]);
  const patch = (p: Partial<Wall>) => upsertWall({ ...wall, ...p });
  const patchTemplate = (p: Partial<Wall["template"]>) => patch({ template: { ...wall.template, ...p } });
  const hasSlots = !!wall.slots && Object.keys(wall.slots).length > 0;
  const confirmReflow = (what: string) => !hasSlots || window.confirm(`${what} re-flows every page and clears your manual slot arrangement. Continue?`);

  const sourceValue = wall.source.kind === "basket" ? `basket:${wall.source.id}` : wall.source.kind;
  const setSource = (v: string) => {
    if (!confirmReflow("Changing the source")) return;
    let source: WallSource;
    if (v === "universe") source = { kind: "universe" };
    else if (v === "list") source = { kind: "list", tickers: tickers.slice() };
    else source = { kind: "basket", id: v.slice("basket:".length) };
    patch({ source, slots: undefined });
  };
  const sortValue = !wall.sort || wall.sort.by === "source" ? "source" : wall.sort.by === "ticker" ? "ticker" : `metric:${wall.sort.dir}`;
  const setSort = (v: string) => {
    if (!confirmReflow("Changing the sort")) return;
    let sort: WallSort | undefined;
    if (v === "source") sort = undefined;
    else if (v === "ticker") sort = { by: "ticker", dir: "asc" };
    else sort = { by: "metric", metric: wall.sort?.metric, dir: v.endsWith("desc") ? "desc" : "asc" };
    patch({ sort, slots: undefined });
  };

  const metric = wall.template.metrics[0] ?? DEFAULT_WALL_METRIC;
  const { cols, rows } = parseGrid(wall.layout);
  const size = wallPageSize(wall);
  const [arrange, setArrange] = useState(false);

  // ── drag & drop between slots (HTML5 DnD) ──
  // Source lives in a ref (state alone can miss a drop that lands before the
  // dragstart re-render commits); state only drives the ghosted styling.
  const dragRef = useRef<{ page: number; idx: number } | null>(null);
  const [drag, setDrag] = useState<{ page: number; idx: number } | null>(null);
  const onDrop = (to: { page: number; idx: number }) => {
    const from = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!from) return;
    if (from.page !== to.page || from.idx !== to.idx) upsertWall(swapSlots(wall, tickers, from, to));
  };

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
          <MetricSelect value={metric} onChange={(m) => patchTemplate({ metrics: [m] })} groups={metricGroups} testId={`wall-metric-${wall.id}`} />
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={!!wall.template.overlayClose} onChange={(e) => patchTemplate({ overlayClose: e.target.checked })} data-testid={`wall-overlay-${wall.id}`} /> + close
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          <input type="checkbox" checked={wall.template.sync !== false} onChange={(e) => patchTemplate({ sync: e.target.checked })} /> sync axis
        </label>
        <label className="flex items-center gap-1 text-muted-foreground" title="Crosshair date follows the hovered tile: within this window, across every open window of the wall, or off">
          crosshair
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={wall.template.crosshair ?? "window"} onChange={(e) => patchTemplate({ crosshair: e.target.value as "off" | "window" | "all" })} data-testid={`wall-crosshair-${wall.id}`}>
            <option value="window">window</option>
            <option value="all">all windows</option>
            <option value="off">off</option>
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          layout
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={wall.layout} onChange={(e) => { if (confirmReflow("Changing the layout")) patch({ layout: e.target.value as GridLayout, pageSize: undefined, slots: undefined }); }} data-testid={`wall-layout-${wall.id}`}>
            {LAYOUTS.map((l) => <option key={l} value={l}>{l.replace("x", "×")}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted-foreground" title="Tiles per page (≤ layout slots)">
          /page
          <input
            type="number" min={1} max={cols * rows}
            className="h-7 w-12 px-1 bg-background border border-border rounded text-xs"
            value={size}
            onChange={(e) => { const n = Math.max(1, Math.min(cols * rows, parseInt(e.target.value, 10) || size)); if (confirmReflow("Changing the page size")) patch({ pageSize: n === cols * rows ? undefined : n, slots: undefined }); }}
            data-testid={`wall-pagesize-${wall.id}`}
          />
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          sort
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={sortValue} onChange={(e) => setSort(e.target.value)} data-testid={`wall-sort-${wall.id}`}>
            <option value="source">source order</option>
            <option value="ticker">ticker A→Z</option>
            <option value="metric:asc">metric ↑ (low first)</option>
            <option value="metric:desc">metric ↓ (high first)</option>
          </select>
          {wall.sort?.by === "metric" && (
            <MetricSelect
              value={wall.sort.metric ?? ""}
              onChange={(m) => { if (confirmReflow("Changing the sort metric")) patch({ sort: { ...wall.sort!, metric: m || undefined }, slots: undefined }); }}
              groups={metricGroups}
              allowEmpty={`= tile (${metric})`}
              testId={`wall-sort-metric-${wall.id}`}
            />
          )}
        </label>
        <span className="text-muted-foreground" data-testid={`wall-summary-${wall.id}`}>{tickers.length} names · {pages} page{pages === 1 ? "" : "s"}{hasSlots ? " · manual" : ""}</span>
        <span className="flex-1" />
        <Button size="sm" variant={arrange ? "secondary" : "ghost"} className="h-7 text-xs gap-1" onClick={() => setArrange((a) => !a)} title="Arrange tickers on pages by dragging" data-testid={`wall-arrange-${wall.id}`}>
          <Grid3X3 className="w-3 h-3" /> Arrange
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => duplicateWall(wall.id)} title="Duplicate this wall" data-testid={`wall-duplicate-${wall.id}`}>
          <CopyPlus className="w-3 h-3" />
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => { if (window.confirm(`Delete wall "${wall.name}"?`)) deleteWall(wall.id); }} data-testid={`wall-delete-${wall.id}`}>
          <Trash2 className="w-3 h-3" />
        </Button>
      </div>
      {wall.source.kind === "list" && (
        <textarea
          className="w-full h-16 px-2 py-1 bg-background border border-border rounded text-xs font-mono"
          value={wall.source.tickers.join(" ")}
          onChange={(e) => patch({ source: { kind: "list", tickers: e.target.value.split(/[\s,]+/).filter(Boolean).map((t) => t.toUpperCase()) }, slots: undefined })}
          placeholder="PLD EQIX AMT …"
          data-testid={`wall-list-${wall.id}`}
        />
      )}
      <WallLauncher wall={wall} pages={pages} />
      <IndicatorsRow wall={wall} />
      <TileOverridesRow wall={wall} tickers={tickers} metricGroups={metricGroups} />
      {arrange && (
        <div className="space-y-2 pt-1 border-t border-border/40" data-testid={`wall-arranger-${wall.id}`}>
          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            Drag a ticker onto another slot (same page or another page) to swap. Empty slots stay empty on the wall.
            <span className="flex-1" />
            {hasSlots && (
              <Button size="sm" variant="ghost" className="h-6 text-[11px] gap-1" onClick={() => patch({ slots: undefined })} data-testid={`wall-slots-reset-${wall.id}`}>
                <RotateCcw className="w-3 h-3" /> Reset to automatic
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            {Array.from({ length: pages }, (_, p) => {
              const row = wallPageTickers(wall, tickers, p);
              const cells = Array.from({ length: size }, (_, i) => row[i] ?? null);
              return (
                <div key={p} className="rounded border border-border/60 p-1.5" data-testid={`wall-arr-page-${wall.id}-${p + 1}`}>
                  <div className="text-[10px] text-muted-foreground mb-1 font-mono">page {p + 1}</div>
                  <div style={{ display: "grid", gridTemplateColumns: `repeat(${cols}, 5.5rem)`, gap: 3 }}>
                    {cells.map((tk, i) => (
                      <div
                        key={i}
                        className={`h-9 rounded border text-[11px] flex flex-col items-center justify-center px-1 select-none ${tk ? "border-border bg-muted/30 cursor-grab" : "border-dashed border-border/50 text-muted-foreground/50"} ${drag && drag.page === p && drag.idx === i ? "opacity-40" : ""}`}
                        draggable={!!tk}
                        onDragStart={(e) => { dragRef.current = { page: p, idx: i }; setDrag({ page: p, idx: i }); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", tk ?? ""); }}
                        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
                        onDrop={(e) => { e.preventDefault(); onDrop({ page: p, idx: i }); }}
                        onDragEnd={() => { dragRef.current = null; setDrag(null); }}
                        title={tk ? nameOf.get(tk) ?? tk : "empty"}
                        data-testid={`wall-slot-${wall.id}-${p + 1}-${i + 1}`}
                      >
                        <span className="font-mono font-semibold leading-none">{tk ?? "·"}</span>
                        {tk && <span className="text-[9px] text-muted-foreground truncate max-w-full leading-tight">{nameOf.get(tk) ?? ""}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
