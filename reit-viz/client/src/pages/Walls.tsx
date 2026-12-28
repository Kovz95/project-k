// Chart Walls index + editor (docs/chart-wall-plan.md §7, Phase 2).
// Per wall: name / source / tile metric (grouped) / overlay / sync / layout /
// page size / sort, page links (tabs), copy URLs, duplicate, delete, and an
// arranger: every page as a cols×rows slot grid with draggable ticker chips
// (drag between slots or pages → explicit `slots` override; reset → arithmetic).
// Phase 3 adds the positioned pop-out launcher.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listedBaskets } from "@/lib/autoBaskets";
import { Plus, Trash2, CopyPlus, Grid3X3, RotateCcw, X, BookmarkPlus, ChevronRight, ChevronDown } from "lucide-react";
import { useCollapsedGroups } from "@/lib/useCollapsedGroups";
import UnifiedTickerPicker from "@/components/UnifiedTickerPicker";
import WallLauncher from "@/components/wall/WallLauncher";
import { cloneIndicators, loadIndicatorSets, INDICATOR_SETS_KEY, type IndicatorSet } from "@/components/IndicatorsPanel";
import { loadServerPref } from "@/lib/serverPrefs";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { Button } from "@/components/ui/button";
import { getTickers, type TickerMeta } from "@/lib/dataService";
import MetricPicker from "@/components/MetricPicker";
import { metricCoverageSymbols } from "@/lib/useMetricCoverage";
import { useBaskets } from "@/lib/useBaskets";
import { isAutoBasketId } from "@/lib/autoBaskets";
import { parseGrid, type GridLayout } from "@/components/GridLayoutPicker";
import {
  useWalls, useWallTickers, upsertWall, deleteWall, duplicateWall, newWallId, wallPageSize,
  wallPageTickers, swapSlots, setTileOverride, summarizeIndicators, DEFAULT_WALL_METRIC, type Wall, type WallSource, type WallSort,
} from "@/lib/walls";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import { useGroupScope } from "@/lib/useGroupScope";
import type { ScopeRow } from "@/lib/groupScope";
import { scopeSymbolOf, type SavedScope } from "@/lib/scopeResolve";
import { MAX_PAIR_LEGS } from "@/lib/pairValuation";
import { ModeChip, OtherModeToggle, useModeItemFilter } from "@/components/ModeTag";
import { foreignModeLabel } from "@/lib/dataMode";
import {
  useWallTemplates, saveWallAsTemplate, deleteWallTemplate, applyWallTemplate, createWallFromTemplate, describeWallTemplate, type WallTemplate,
} from "@/lib/wallTemplates";

const LAYOUTS: GridLayout[] = ["4x2", "2x4", "2x2", "3x2", "2x3", "3x3", "4x4", "2x1", "1x2", "1x1"];

export default function Walls() {
  const { walls, ready } = useWalls();
  // Walls hold names, so each remembers the data mode it was saved in (chip + show/hide toggle).
  const modeFilter = useModeItemFilter();
  const { baskets } = useBaskets();
  const [metas, setMetas] = useState<TickerMeta[]>([]);
  useEffect(() => { getTickers().then(setMetas).catch(() => setMetas([])); }, []);
  const userBaskets = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);
  const templates = useWallTemplates();

  // Which wall cards have the drag-to-arrange grid open (lifted from WallCard so
  // a workspace can capture it). Wall DEFINITIONS are not part of the workspace —
  // they live in server prefs (walls:v1).
  const [arrangeIds, setArrangeIds] = useState<string[]>([]);
  const setArrangeFor = useCallback((id: string, on: boolean) => {
    setArrangeIds((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  }, []);
  const serializeWallsIndex = useCallback(() => ({ arrangeIds }), [arrangeIds]);
  const restoreWallsIndex = useCallback((state: any) => {
    if (!state) return;
    if (Array.isArray(state.arrangeIds)) setArrangeIds(state.arrangeIds.filter((x: any) => typeof x === "string"));
  }, []);
  useWorkspaceTab("walls-index", serializeWallsIndex, restoreWallsIndex);

  // Name lists under hand-picked walls start collapsed (keeps the page
  // short); the stored keys are the walls whose list is OPEN.
  const openLists = useCollapsedGroups("reit-viz:walls-open-name-lists");
  const listWallIds = walls
    .filter((w) => w.source.kind === "list" || (w.source.kind === "pairs" && !w.source.basketId && !w.source.scope))
    .map((w) => w.id);
  const allListsOpen = openLists.allCollapsed(listWallIds);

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
        {listWallIds.length > 0 && (
          <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => openLists.toggleAll(listWallIds)} title="Show or hide the name list under every hand-picked wall" data-testid="walls-toggle-all-lists">
            {allListsOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            {allListsOpen ? "Hide all names" : "Show all names"}
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={addWall} data-testid="walls-add">
          <Plus className="w-3 h-3" /> New wall
        </Button>
      </div>
      <TemplatesBar templates={templates} wallCount={walls.length} />
      {!ready && <div className="text-xs text-muted-foreground">Loading…</div>}
      {ready && walls.length === 0 && <div className="text-xs text-muted-foreground">No walls yet.</div>}
      <OtherModeToggle count={walls.filter((w) => foreignModeLabel(w.dataMode)).length} />
      {walls.filter((w) => modeFilter.keep(w.dataMode)).map((w) => (
        <WallCard key={w.id} wall={w} metas={metas} baskets={userBaskets} templates={templates}
          arrange={arrangeIds.includes(w.id)} onArrangeChange={(on) => setArrangeFor(w.id, on)}
          namesOpen={openLists.isCollapsed(w.id)} onToggleNames={() => openLists.toggle(w.id)} />
      ))}
    </div>
  );
}

// Saved wall templates (a wall's look without its names): one chip each
// (hover = what it holds, × = delete) + "new wall from template".
function TemplatesBar({ templates, wallCount }: { templates: WallTemplate[]; wallCount: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="wall-templates">
      <span className="text-muted-foreground">templates{templates.length ? "" : " — none yet (save one from a wall's look with the bookmark button)"}</span>
      {templates.map((t) => (
        <span key={t.id} className="inline-flex items-center gap-1 pl-1.5 pr-0.5 h-6 rounded border border-border bg-muted/30" title={describeWallTemplate(t)} data-testid={`wall-template-${t.id}`}>
          <span className="font-medium">{t.name}</span>
          <span className="text-muted-foreground max-w-[16rem] truncate">{describeWallTemplate(t)}</span>
          <button className="px-0.5 text-muted-foreground hover:text-destructive" onClick={() => { if (window.confirm(`Delete template "${t.name}"? (walls made from it are not affected)`)) void deleteWallTemplate(t.id); }} title="Delete this template" data-testid={`wall-template-delete-${t.id}`}><X className="w-3 h-3" /></button>
        </span>
      ))}
      {templates.length > 0 && (
        <select
          className="h-6 px-1 bg-background border border-border rounded text-[11px]"
          value=""
          onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) createWallFromTemplate(t, `${t.name} · wall ${wallCount + 1}`); }}
          title="Create a new wall with this template's look (source: universe — change it on the new card)"
          data-testid="wall-template-new"
        >
          <option value="">+ new wall from template…</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      )}
    </div>
  );
}

// Wall metric pickers: the shared searchable picker over the app-wide metric
// universe. A value no loaded name backs stays selectable (listed under "Current").
const WALL_METRIC_TRIGGER = "h-7 text-xs max-w-[13rem]";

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
function TileOverridesRow({ wall, tickers }: { wall: Wall; tickers: string[] }) {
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
      <MetricPicker value={addMetric} onChange={setAddMetric} allowEmpty="metric…" placeholder="metric…" symbols={metricCoverageSymbols(addTk)} testId={`wall-override-metric-${wall.id}`} triggerClassName={WALL_METRIC_TRIGGER} />
      <Button size="sm" variant="ghost" className="h-6 text-[11px]" disabled={!addTk || !addMetric} onClick={add} data-testid={`wall-override-add-${wall.id}`}>Set</Button>
    </div>
  );
}

// Hand-picked list: names as removable, draggable chips; add one at a time
// from the shared ticker search (classification chips, Enter adds, the box
// clears and stays open for the next), or pull a basket's members in.
// Bulk paste stays available behind "Paste…".
/** A group wall stores the rule, so its tiles follow the universe. A group-
 *  pairs wall (pairs source with `scope`) also gets `onMembers`: the group's
 *  resolved names, largest first and capped at MAX_PAIR_LEGS, become the legs. */
function WallGroupEditor({ wall, metas, tileCount, metric, onChange, onMembers }: {
  wall: Wall; metas: TickerMeta[]; tileCount: number; metric: string; onChange: (scope: SavedScope) => void;
  onMembers?: (legs: string[]) => void;
}) {
  const group = useGroupScope(metas as ScopeRow[], `wall-${wall.id}`);
  const { hydrate, serialize } = group;
  const saved = wall.source.kind === "class" ? wall.source.scope : wall.source.kind === "pairs" ? wall.source.scope ?? null : null;
  useEffect(() => {
    // A wall's group is always built up from blank (it never shows every name).
    if (saved) hydrate({ ...saved, nations: saved.nations ?? [], exchanges: saved.exchanges ?? [], limit: saved.limit ?? null, manual: saved.manual ?? [], start: "blank" });
    else hydrate({ start: "blank" });
    // Once on mount; after that the control owns the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Skip the mount pass: that state is still empty and would wipe the saved group.
  const passes = useRef(0);
  const canon = (x: SavedScope | null) => JSON.stringify([x?.source, x?.filters, x?.nations ?? [], x?.exchanges ?? [], x?.limit ?? null, x?.manual ?? []]);
  useEffect(() => {
    if (passes.current++ === 0) return;
    const s = serialize();
    const next: SavedScope = { source: s.source, filters: s.filters as Record<string, string[]>, nations: s.nations, exchanges: s.exchanges, limit: s.limit, ...(s.manual.length ? { manual: s.manual } : {}) };
    if (canon(next) !== canon(saved)) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialize]);
  // Group pairs: publish the members as legs once the control shows exactly
  // the stored group (so the mount pass and a half-applied edit never write)
  // and the Global list has loaded (an empty pool would wipe the legs).
  const pairsLegs = wall.source.kind === "pairs" ? wall.source.legs : null;
  const ranked = useMemo(() => {
    if (!onMembers) return { legs: [] as string[], total: 0 };
    const seen = new Set<string>();
    const syms = [...group.members]
      .sort((a, b) => (Number(b.marketCapMM) || 0) - (Number(a.marketCapMM) || 0))
      .map((r) => (scopeSymbolOf(r) ?? "").toUpperCase())
      .filter((t) => t && !seen.has(t) && seen.add(t));
    return { legs: syms.slice(0, MAX_PAIR_LEGS), total: syms.length };
  }, [onMembers, group.members]);
  useEffect(() => {
    if (!onMembers || !pairsLegs || group.loading) return;
    const s = serialize();
    const now: SavedScope = { source: s.source, filters: s.filters as Record<string, string[]>, nations: s.nations, exchanges: s.exchanges, limit: s.limit, ...(s.manual.length ? { manual: s.manual } : {}) };
    if (canon(now) !== canon(saved)) return;
    if (ranked.legs.join(" ") !== pairsLegs.join(" ")) onMembers(ranked.legs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranked, group.loading, serialize, saved, pairsLegs]);
  // Switching source resets the start to that source's default; a wall stays blank.
  const { start, setStart } = group;
  useEffect(() => { if (start !== "blank") setStart("blank"); }, [start, setStart]);
  const priceTile = metric === "close" || metric === "open" || metric === "high" || metric === "low" || metric === "Volume";
  return (
    <div className="space-y-1" data-testid={`wall-group-${wall.id}`}>
      <GroupScopeControl scope={group} dailySessions={false} showStart={false} />
      {tileCount === 0 && <div className="text-[10px] text-muted-foreground">Pick a group or add names to fill this wall.</div>}
      {onMembers && ranked.total > 0 && (
        <div className={`text-[10px] ${ranked.total > MAX_PAIR_LEGS ? "text-yellow-400" : "text-muted-foreground"}`} data-testid={`wall-group-pairs-legs-${wall.id}`}>
          {ranked.total > MAX_PAIR_LEGS
            ? `${ranked.total.toLocaleString()} names in the group: pairing the largest ${MAX_PAIR_LEGS} by market cap (${(MAX_PAIR_LEGS * (MAX_PAIR_LEGS - 1) / 2).toLocaleString()} pairs). Narrow the group to pair them all.`
            : `${ranked.total} names → ${(ranked.total * (ranked.total - 1) / 2).toLocaleString()} pairs (every unordered A/B).`}
        </div>
      )}
      {group.priceOnlyCount > 0 && !priceTile && (
        <div className="text-[10px] text-yellow-400" data-testid={`wall-group-metric-note-${wall.id}`}>
          Tiles show {metric}. The {group.priceOnlyCount.toLocaleString()} price-only names will be blank; use close to chart them.
        </div>
      )}
    </div>
  );
}

function WallListEditor({ wall, tickers, metas, baskets, nameOf, onChange, open, onToggle }: {
  wall: Wall; tickers: string[]; metas: TickerMeta[]; baskets: { id: string; name: string; tickers: string[] }[];
  nameOf: Map<string, string>; onChange: (tickers: string[]) => void;
  /** Name chips shown (collapsed by default to keep the page short). */
  open: boolean; onToggle: () => void;
}) {
  const [paste, setPaste] = useState<string | null>(null);
  const dragIdx = useRef<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const inList = useMemo(() => new Set(tickers), [tickers]);
  const available = useMemo(() => metas.filter((m) => !inList.has(m.ticker.toUpperCase())), [metas, inList]);
  const add = (tks: string[]) => {
    const next = [...tickers];
    for (const t of tks) { const u = t.trim().toUpperCase(); if (u && !next.includes(u)) next.push(u); }
    if (next.length !== tickers.length) onChange(next);
  };
  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = [...tickers];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  return (
    <div className="rounded border border-border/50 p-2 space-y-2" data-testid={`wall-list-${wall.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <UnifiedTickerPicker
          tickers={available}
          value=""
          onChange={(t) => add([t])}
          label=""
          placeholder="Add a name — search ticker or company…"
          clearOnSelect
          testId={`wall-list-add-${wall.id}`}
        />
        <select
          className="h-7 px-1 bg-background border border-border rounded text-xs"
          value=""
          onChange={(e) => { const b = baskets.find((x) => x.id === e.target.value); if (b) add(b.tickers); }}
          title="Append every name of a basket (the list stays hand-picked)"
          data-testid={`wall-list-add-basket-${wall.id}`}
        >
          <option value="">+ add a basket's names…</option>
          {listedBaskets(baskets).map((b) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
        </select>
        <button
          type="button"
          className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground"
          onClick={onToggle}
          title={open ? "Hide the name list" : "Show the name list"}
          aria-expanded={open}
          data-testid={`wall-list-toggle-${wall.id}`}
        >
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          <span data-testid={`wall-list-count-${wall.id}`}>{tickers.length} name{tickers.length === 1 ? "" : "s"}</span>
        </button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" className="h-6 text-[11px]" onClick={() => setPaste(paste === null ? tickers.join(" ") : null)} data-testid={`wall-list-paste-${wall.id}`}>{paste === null ? "Paste…" : "Close paste"}</Button>
        {tickers.length > 0 && (
          <Button size="sm" variant="ghost" className="h-6 text-[11px] text-destructive" onClick={() => { if (window.confirm(`Remove all ${tickers.length} names from "${wall.name}"?`)) onChange([]); }} data-testid={`wall-list-clear-${wall.id}`}>Clear all</Button>
        )}
      </div>
      {paste !== null && (
        <div className="flex items-start gap-2">
          <textarea
            className="flex-1 h-16 px-2 py-1 bg-background border border-border rounded text-xs font-mono"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="PLD EQIX AMT …"
            data-testid={`wall-list-paste-text-${wall.id}`}
          />
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { onChange([...new Set(paste.split(/[\s,]+/).filter(Boolean).map((t) => t.toUpperCase()))]); setPaste(null); }} data-testid={`wall-list-paste-apply-${wall.id}`}>Replace list</Button>
        </div>
      )}
      {!open ? null : tickers.length === 0 ? (
        <div className="text-[11px] text-muted-foreground">No names yet — add some above.</div>
      ) : (
        <div className="flex flex-wrap gap-1" onDragLeave={() => setOverIdx(null)}>
          {tickers.map((t, i) => (
            <span
              key={t}
              draggable
              onDragStart={(e) => { dragIdx.current = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", t); }}
              onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }}
              onDrop={(e) => { e.preventDefault(); const f = dragIdx.current; dragIdx.current = null; setOverIdx(null); if (f != null) move(f, i); }}
              onDragEnd={() => { dragIdx.current = null; setOverIdx(null); }}
              className={`inline-flex items-center gap-1 h-6 pl-1.5 pr-0.5 rounded border text-[11px] cursor-grab select-none ${overIdx === i ? "border-primary bg-primary/10" : "border-border bg-muted/30"}`}
              title={`${nameOf.get(t) ?? t} — drag to reorder`}
              data-testid={`wall-list-chip-${wall.id}-${t}`}
            >
              <span className="text-muted-foreground dark:text-muted-foreground/85 font-mono text-[9px]">{i + 1}</span>
              <span className="font-mono font-semibold">{t}</span>
              {nameOf.get(t) && <span className="text-muted-foreground max-w-[9rem] truncate">{nameOf.get(t)}</span>}
              <button className="px-0.5 text-muted-foreground hover:text-destructive" onClick={() => onChange(tickers.filter((x) => x !== t))} title={`Remove ${t}`} data-testid={`wall-list-remove-${wall.id}-${t}`}><X className="w-3 h-3" /></button>
            </span>
          ))}
        </div>
      )}
      {open && <div className="text-[10px] text-muted-foreground">Order here = order on the wall when sort is "source order". Drag chips to reorder.</div>}
    </div>
  );
}

// Pairs source footnote: what the tiles are, the leg cap, and the pairs removed
// from the wall (× on a tile) with a restore chip each.
function PairsSourceNote({ wall, pairCount, onRestore }: { wall: Wall; pairCount: number; onRestore: (key: string) => void }) {
  if (wall.source.kind !== "pairs") return null;
  const excluded = wall.source.excluded ?? [];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground" data-testid={`wall-pairs-note-${wall.id}`}>
      <span>
        {pairCount} pair{pairCount === 1 ? "" : "s"} · each tile plots A ÷ B of the tile metric
        {wall.source.basketId ? " · follows the basket's membership" : wall.source.scope ? " · follows the group" : ""}.
        Sort by metric ranks by the latest ratio.
      </span>
      {excluded.length > 0 && <span>removed:</span>}
      {excluded.map((k) => (
        <button key={k} className="inline-flex items-center gap-1 px-1.5 h-5 rounded border border-border bg-muted/30 font-mono hover:text-foreground" onClick={() => onRestore(k)} title={`Put ${k} back on the wall`} data-testid={`wall-pairs-restore-${wall.id}-${k}`}>
          {k} <RotateCcw className="w-2.5 h-2.5" />
        </button>
      ))}
    </div>
  );
}

function WallCard({ wall, metas, baskets, templates, arrange, onArrangeChange, namesOpen, onToggleNames }: {
  wall: Wall; metas: TickerMeta[]; templates: WallTemplate[]; baskets: { id: string; name: string; tickers: string[] }[];
  arrange: boolean; onArrangeChange: (on: boolean) => void;
  namesOpen: boolean; onToggleNames: () => void;
}) {
  const { tickers, pages } = useWallTickers(wall);
  const nameOf = useMemo(() => new Map(metas.map((m) => [m.ticker.toUpperCase(), m.name])), [metas]);
  const patch = (p: Partial<Wall>) => upsertWall({ ...wall, ...p });
  const patchTemplate = (p: Partial<Wall["template"]>) => patch({ template: { ...wall.template, ...p } });
  const hasSlots = !!wall.slots && Object.keys(wall.slots).length > 0;
  const confirmReflow = (what: string) => !hasSlots || window.confirm(`${what} re-flows every page and clears your manual slot arrangement. Continue?`);

  const src = wall.source;
  const sourceValue = src.kind === "basket" ? `basket:${src.id}` : src.kind === "pairs" ? (src.basketId ? `pairs-basket:${src.basketId}` : src.scope ? "pairs-class" : "pairs") : src.kind;
  const setSource = (v: string) => {
    if (!confirmReflow("Changing the source")) return;
    let source: WallSource;
    if (v === "universe") source = { kind: "universe" };
    // Group <-> group pairs carry the group rule across.
    else if (v === "class") source = { kind: "class", scope: src.kind === "pairs" && src.scope ? src.scope : { source: "global", filters: {} } };
    else if (v === "pairs-class") source = { kind: "pairs", legs: [], scope: src.kind === "class" ? src.scope : src.kind === "pairs" && src.scope ? src.scope : { source: "global", filters: {} } };
    else if (v === "list") source = { kind: "list", tickers: src.kind === "pairs" ? src.legs.slice() : tickers.slice() };
    // Hand-picked pairs start from the names already on the wall (a list's
    // names, or the basket's when switching off basket pairs).
    else if (v === "pairs") source = { kind: "pairs", legs: src.kind === "pairs" ? (src.basketId ? (baskets.find((b) => b.id === src.basketId)?.tickers ?? []).map((t) => t.toUpperCase()) : src.legs) : src.kind === "list" ? src.tickers.slice() : [] };
    else if (v.startsWith("pairs-basket:")) source = { kind: "pairs", legs: src.kind === "pairs" ? src.legs : [], basketId: v.slice("pairs-basket:".length) };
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
        <ModeChip mode={wall.dataMode} testId={`wall-mode-chip-${wall.id}`} />
        <label className="flex items-center gap-1 text-muted-foreground">
          source
          <select className="h-7 px-1 bg-background border border-border rounded text-xs" value={sourceValue} onChange={(e) => setSource(e.target.value)} data-testid={`wall-source-${wall.id}`}>
            <option value="universe">Universe (names with the metric)</option>
            {listedBaskets(baskets, sourceValue.replace(/^basket:/, "")).map((b) => <option key={b.id} value={`basket:${b.id}`}>Basket · {b.name} ({b.tickers.length})</option>)}
            <option value="list">Hand-picked list</option>
            <option value="class">Group (any classification, Global Universe)</option>
            <optgroup label="Pairs — every A/B of a set of names (tile = A ÷ B of the tile metric)">
              <option value="pairs">Pairs · hand-picked names</option>
              <option value="pairs-class">Pairs · group (any classification, Global Universe)</option>
              {listedBaskets(baskets, sourceValue.replace(/^pairs-basket:/, "")).map((b) => <option key={b.id} value={`pairs-basket:${b.id}`}>Pairs · {b.name} ({b.tickers.length} → {(b.tickers.length * (b.tickers.length - 1) / 2).toLocaleString()} pairs)</option>)}
            </optgroup>
          </select>
        </label>
        <label className="flex items-center gap-1 text-muted-foreground">
          tile
          <MetricPicker value={metric} onChange={(m) => patchTemplate({ metrics: [m] })} testId={`wall-metric-${wall.id}`} triggerClassName={WALL_METRIC_TRIGGER} />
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
            <MetricPicker
              value={wall.sort.metric ?? ""}
              onChange={(m) => { if (confirmReflow("Changing the sort metric")) patch({ sort: { ...wall.sort!, metric: m || undefined }, slots: undefined }); }}
              allowEmpty={`= tile (${metric})`}
              placeholder={`= tile (${metric})`}
              testId={`wall-sort-metric-${wall.id}`}
              triggerClassName={WALL_METRIC_TRIGGER}
            />
          )}
        </label>
        <span className="text-muted-foreground" data-testid={`wall-summary-${wall.id}`}>{tickers.length} {src.kind === "pairs" ? "pairs" : "names"} · {pages} page{pages === 1 ? "" : "s"}{hasSlots ? " · manual" : ""}</span>
        <span className="flex-1" />
        <Button size="sm" variant={arrange ? "secondary" : "ghost"} className="h-7 text-xs gap-1" onClick={() => onArrangeChange(!arrange)} title="Arrange tickers on pages by dragging" data-testid={`wall-arrange-${wall.id}`}>
          <Grid3X3 className="w-3 h-3" /> Arrange
        </Button>
        {templates.length > 0 && (
          <select
            className="h-7 px-1 bg-background border border-border rounded text-xs max-w-[9rem]"
            value=""
            onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t && confirmReflow(`Applying "${t.name}"`)) upsertWall(applyWallTemplate(wall, t)); }}
            title="Give this wall a saved template's look (layout, metric, indicators, sort). Its names and per-tile overrides stay."
            data-testid={`wall-template-apply-${wall.id}`}
          >
            <option value="">apply template…</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <Button
          size="sm" variant="ghost" className="h-7 text-xs gap-1"
          onClick={() => {
            const name = window.prompt("Save this wall's look as a template (layout, metric, + close, indicators, sort — not its names). Name:", wall.name)?.trim();
            if (!name) return;
            if (templates.some((t) => t.name.toLowerCase() === name.toLowerCase()) && !window.confirm(`Overwrite template "${name}"?`)) return;
            void saveWallAsTemplate(wall, name);
          }}
          title="Save this wall's look as a template"
          data-testid={`wall-template-save-${wall.id}`}
        >
          <BookmarkPlus className="w-3 h-3" />
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => duplicateWall(wall.id)} title="Duplicate this wall" data-testid={`wall-duplicate-${wall.id}`}>
          <CopyPlus className="w-3 h-3" />
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => { if (window.confirm(`Delete wall "${wall.name}"?`)) deleteWall(wall.id); }} data-testid={`wall-delete-${wall.id}`}>
          <Trash2 className="w-3 h-3" />
        </Button>
      </div>
      {wall.source.kind === "class" && <WallGroupEditor wall={wall} metas={metas} tileCount={tickers.length} metric={metric} onChange={(scope) => patch({ source: { kind: "class", scope }, slots: undefined })} />}
      {wall.source.kind === "list" && (
        <WallListEditor wall={wall} tickers={wall.source.tickers} metas={metas} baskets={baskets} nameOf={nameOf} open={namesOpen} onToggle={onToggleNames} onChange={(t) => patch({ source: { kind: "list", tickers: t }, slots: undefined })} />
      )}
      {src.kind === "pairs" && src.scope && (
        <WallGroupEditor wall={wall} metas={metas} tileCount={src.legs.length} metric={metric}
          onChange={(scope) => patch({ source: { ...src, scope }, slots: undefined })}
          onMembers={(legs) => patch({ source: { ...src, legs }, slots: undefined })} />
      )}
      {src.kind === "pairs" && !src.basketId && !src.scope && (
        <WallListEditor wall={wall} tickers={src.legs} metas={metas} baskets={baskets} nameOf={nameOf} open={namesOpen} onToggle={onToggleNames} onChange={(t) => patch({ source: { ...src, legs: t }, slots: undefined })} />
      )}
      {src.kind === "pairs" && <PairsSourceNote wall={wall} pairCount={tickers.length} onRestore={(k) => patch({ source: { ...src, excluded: (src.excluded ?? []).filter((x) => x !== k) }, slots: undefined })} />}
      <WallLauncher wall={wall} pages={pages} />
      <IndicatorsRow wall={wall} />
      <TileOverridesRow wall={wall} tickers={tickers} />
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
                        className={`h-9 rounded border text-[11px] flex flex-col items-center justify-center px-1 select-none ${tk ? "border-border bg-muted/30 cursor-grab" : "border-dashed border-border/50 text-muted-foreground dark:text-muted-foreground/85"} ${drag && drag.page === p && drag.idx === i ? "opacity-40" : ""}`}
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
