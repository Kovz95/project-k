// /research — ONE hub for every screener and optimizer (docs/screeners-optimizers-merge-plan.md).
//
// Replaces /screeners (AllScreeners) and /optimizers (AllOptimizers) with the
// same mechanism both used: a picker adds pages; each SELECTED page mounts its
// full, unmodified component (zero feature loss) inside a collapsible section.
// New here:
//   • the picker is grouped by signal FAMILY with a Screen / Optimize / Evaluate
//     verb filter (lib/researchRegistry is the single source of truth);
//   • collapsed sections stay MOUNTED (hidden) so run results survive a
//     collapse — the old hubs unmounted them;
//   • the hub's selection/collapse/verb/scroll live in the "research" workspace
//     slot, seeded once from the old "all-screeners" + "all-optimizers" slots;
//   • leaving the hub writes the Back-to-Research marker (lib/researchReturn)
//     so Charts can offer the way back after a plot hand-off.
// "Run selected" still fans out through OptimizerRunProvider to every mounted
// optimizer that subscribes via useOptimizerRunAll (screeners keep their own
// Run buttons, as before). The old alias routes keep their entrance testids
// (all-screeners-page / all-optimizers-page) and section/toggle testids
// (all-scr-* / all-opt-*) so existing probes keep working.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, X, Play, FlaskConical, ExternalLink } from "lucide-react";
import { useLocation } from "wouter";
import { useWorkspaceState } from "@/lib/workspaceState";
import { useWorkspaceTab } from "@/lib/workspaceContext";
import { OptimizerRunProvider, useOptimizerRunTrigger } from "@/lib/optimizerRunSignal";
import { clearResearchOrigin, markResearchOrigin, RESEARCH_ROUTE } from "@/lib/researchReturn";
import {
  RESEARCH_BY_KEY,
  normalizeResearchKeys,
  RESEARCH_FAMILIES,
  RESEARCH_LINKS,
  RESEARCH_REGISTRY,
  RESEARCH_VERBS,
  entriesForFamily,
  entryHasVerb,
  migrateLegacyKey,
  researchBarsOf,
  type ResearchEntry,
  type ResearchVerb,
} from "@/lib/researchRegistry";

type VerbFilter = ResearchVerb | "all";

interface HubState {
  selected: string[];
  collapsed: Record<string, boolean>;
  verb: VerbFilter;
  scrollTop: number;
}

const WORKSPACE_PREFIX = "reit-viz:workspace:";

/** One-time seed from the two retired hub slots (keys migrated, order kept). */
function readLegacySelections(): { selected: string[]; collapsed: Record<string, boolean> } {
  const selected: string[] = [];
  const collapsed: Record<string, boolean> = {};
  for (const [slot, hub] of [["all-screeners", "scr"], ["all-optimizers", "opt"]] as const) {
    try {
      const raw = sessionStorage.getItem(WORKSPACE_PREFIX + slot);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      for (const k of Array.isArray(parsed?.selected) ? parsed.selected : []) {
        const nk = migrateLegacyKey(hub, String(k));
        if (nk && !selected.includes(nk)) selected.push(nk);
      }
      if (parsed?.collapsed && typeof parsed.collapsed === "object") {
        for (const [k, v] of Object.entries(parsed.collapsed)) {
          const nk = migrateLegacyKey(hub, k);
          if (nk) collapsed[nk] = !!v;
        }
      }
    } catch {}
  }
  return { selected, collapsed };
}

function RunSelectedButton({ disabled, count }: { disabled: boolean; count: number }) {
  const trigger = useOptimizerRunTrigger();
  return (
    <button
      type="button"
      data-testid="all-opt-run"
      disabled={disabled}
      onClick={trigger}
      className="inline-flex items-center gap-1 text-[11px] font-bold px-3 py-1 rounded bg-primary text-primary-foreground disabled:opacity-40"
      title="Fan out and run every mounted optimizer at once (heavy). Screeners keep their own Run buttons."
    >
      <Play className="w-3 h-3" /> Run selected optimizers{count > 0 ? ` (${count})` : ""}
    </button>
  );
}

const VERB_BADGE: Record<ResearchVerb, string> = {
  screen: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  optimize: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  evaluate: "bg-sky-500/15 text-sky-300 border-sky-500/30",
};

/** The bar sizes a tool runs on ("H D W M"), as one small chip. */
function BarsChip({ entry }: { entry: { key: string; bars?: string } }) {
  const bars = entry.bars ?? researchBarsOf(entry.key);
  if (!bars) return null;
  return (
    <span data-testid={`research-bars-${entry.key}`}
      title={bars === "—" ? "Not price-bar based (valuation levels)" : `Bar sizes: ${bars.split(" ").map((b) => ({ H: "hourly", D: "daily", W: "weekly", M: "monthly", Q: "quarterly" } as Record<string, string>)[b] ?? b).join(", ")}`}
      className="text-[9px] leading-none px-1 py-0.5 rounded border border-border/60 text-muted-foreground font-mono">
      {bars}
    </span>
  );
}

function VerbBadges({ entry }: { entry: Pick<ResearchEntry, "verbs"> }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {RESEARCH_VERBS.filter((v) => entry.verbs[v.key]).map((v) => (
        <span
          key={v.key}
          title={`${v.label}: ${entry.verbs[v.key] === "partial" ? "partial (a column or a light form)" : "full mode"}`}
          className={`text-[9px] leading-none px-1 py-0.5 rounded border ${VERB_BADGE[v.key]} ${entry.verbs[v.key] === "partial" ? "opacity-60" : ""}`}
        >
          {v.label[0]}
        </span>
      ))}
    </span>
  );
}

export interface ResearchProps {
  /** Preselect entries (e.g. /pd-screener → ["pd"]). */
  initialKeys?: string[];
  /** Preset the verb filter (e.g. /screeners → "screen", /optimizers → "optimize"). */
  initialVerb?: VerbFilter;
  /** Preset the family filter (/research/<family>[/<verb>] — Phase 2 family links). */
  initialFamily?: string;
  /** Page-root testid; alias routes pass their legacy id. */
  pageTestId?: string;
  params?: unknown;
}

export default function Research({ initialKeys, initialVerb, initialFamily, pageTestId }: ResearchProps = {}) {
  const [, navigate] = useLocation();
  const [selected, setSelected] = useState<string[]>(() => normalizeResearchKeys(initialKeys ?? []));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [verb, setVerb] = useState<VerbFilter>(initialVerb ?? "all");
  const routeFamily = initialFamily && RESEARCH_FAMILIES.some((f) => f.key === initialFamily) ? initialFamily : undefined;
  const [familyFilter, setFamilyFilter] = useState<string | "all">(routeFamily ?? "all");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const restoreScrollRef = useRef<number>(0);
  // Live scrollTop mirror: on a hash navigation React detaches `bodyRef` before
  // the workspace unmount-save runs, so the ref alone would serialize 0.
  const scrollTopRef = useRef<number>(0);
  // The entrance route this hub instance is showing (#/research, #/screeners…),
  // captured while it is current so the Back-to-Research marker can name it.
  const hubRouteRef = useRef<string>(RESEARCH_ROUTE);
  try {
    const h = window.location.hash;
    if (/^#\/(research|screeners|optimizers|pd-screener)(\/|\?|$)/.test(h)) hubRouteRef.current = h;
  } catch {}

  // Alias-route stale-prop bug (4c0956f): navigating /screeners → /optimizers
  // re-renders this same instance, so re-apply the props when they change.
  const lastInitialRef = useRef({ initialKeys, initialVerb, routeFamily });
  if (initialKeys !== lastInitialRef.current.initialKeys || initialVerb !== lastInitialRef.current.initialVerb || routeFamily !== lastInitialRef.current.routeFamily) {
    lastInitialRef.current = { initialKeys, initialVerb, routeFamily };
    if (initialVerb != null && initialVerb !== verb) setVerb(initialVerb);
    if (routeFamily != null && routeFamily !== familyFilter) setFamilyFilter(routeFamily);
    if (initialKeys?.length) {
      const add = normalizeResearchKeys(initialKeys).filter((k) => !selected.includes(k));
      if (add.length) setSelected((prev) => [...prev, ...add]);
    }
  }

  const serialize = useCallback(
    (): HubState => ({ selected, collapsed, verb, scrollTop: bodyRef.current?.scrollTop ?? scrollTopRef.current }),
    [selected, collapsed, verb],
  );
  const hydrate = useCallback((s: any) => {
    if (Array.isArray(s?.selected)) {
      const restored = normalizeResearchKeys(s.selected);
      setSelected((prev) => [...restored, ...prev.filter((k) => !restored.includes(k))]);
    }
    if (s?.collapsed && typeof s.collapsed === "object") setCollapsed(s.collapsed);
    if (initialVerb == null && (s?.verb === "all" || RESEARCH_VERBS.some((v) => v.key === s?.verb))) setVerb(s.verb);
    if (Number.isFinite(s?.scrollTop)) restoreScrollRef.current = s.scrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useWorkspaceState("research", serialize, hydrate);

  // ── Named-workspace save/restore (the session-scoped useWorkspaceState above
  // only survives this browser tab). Each mounted tool registers its own tab. ──
  const serializeResearchWs = useCallback(
    () => ({ selected, collapsed, verb, familyFilter }),
    [selected, collapsed, verb, familyFilter],
  );
  const restoreResearchWs = useCallback((s: any) => {
    if (!s) return;
    if (Array.isArray(s.selected)) {
      const restored = normalizeResearchKeys(s.selected);
      // The alias route's own entries (e.g. /pd-screener → "pd") stay open.
      const routeKeys = normalizeResearchKeys(lastInitialRef.current.initialKeys ?? []).filter((k) => !restored.includes(k));
      setSelected([...restored, ...routeKeys]);
    }
    if (s.collapsed && typeof s.collapsed === "object" && !Array.isArray(s.collapsed)) setCollapsed(s.collapsed);
    // An alias route's preset verb (/screeners, /optimizers) wins over the snapshot.
    if (lastInitialRef.current.initialVerb == null && (s.verb === "all" || RESEARCH_VERBS.some((v) => v.key === s.verb))) setVerb(s.verb);
    // …and so does a family route's family (/research/ma).
    if (lastInitialRef.current.routeFamily == null && (s.familyFilter === "all" || RESEARCH_FAMILIES.some((f) => f.key === s.familyFilter))) setFamilyFilter(s.familyFilter);
  }, []);
  useWorkspaceTab("research", serializeResearchWs, restoreResearchWs);

  // First visit of this browser tab: inherit the retired hubs' open sets.
  useEffect(() => {
    try {
      if (sessionStorage.getItem(WORKSPACE_PREFIX + "research")) return;
      const legacy = readLegacySelections();
      if (legacy.selected.length) setSelected((prev) => [...legacy.selected, ...prev.filter((k) => !legacy.selected.includes(k))]);
      if (Object.keys(legacy.collapsed).length) setCollapsed((prev) => ({ ...legacy.collapsed, ...prev }));
    } catch {}
  }, []);

  // Round-trip marker: clear on arrival, write on the way out (hash nav → unmount; full reload → pagehide).
  useEffect(() => {
    clearResearchOrigin();
    const mark = () => markResearchOrigin(hubRouteRef.current);
    window.addEventListener("pagehide", mark);          // full-reload hand-offs (navigateToTicker / chartBridge)
    return () => {
      window.removeEventListener("pagehide", mark);
      // Hash-navigation hand-offs (pattern/fib/gap seeds → Charts): the new hash
      // is already in place here. Only Charts gets the chip; leaving for any
      // other page must not arm it.
      let h = "";
      try { h = window.location.hash; } catch {}
      if (h === "" || h === "#" || h === "#/" || h.startsWith("#/?")) mark();
    };
  }, []);

  // Scroll restore after the mounted sections have had a chance to lay out.
  useEffect(() => {
    const target = restoreScrollRef.current;
    if (!target) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const el = bodyRef.current;
      if (el) el.scrollTop = target;
      if (++tries < 12 && el && Math.abs(el.scrollTop - target) > 2) timer = setTimeout(tick, 250);
      else restoreScrollRef.current = 0;               // restored once; later add/remove must not yank the scroll
    };
    timer = setTimeout(tick, 50);
    return () => { if (timer) clearTimeout(timer); };
  }, [selected.length]);

  const toggleEntry = useCallback((key: string) => {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  }, []);
  const removeEntry = useCallback((key: string) => setSelected((prev) => prev.filter((k) => k !== key)), []);
  const toggleCollapse = useCallback((key: string) => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] })), []);

  // Render in registry order regardless of selection order.
  const selectedInOrder = useMemo(() => RESEARCH_REGISTRY.filter((e) => selected.includes(e.key)), [selected]);
  const mountedOptimizers = selectedInOrder.filter((e) => e.runAll).length;
  const visibleFamilies = RESEARCH_FAMILIES.filter((f) => familyFilter === "all" || f.key === familyFilter);

  return (
    <OptimizerRunProvider>
      <div className="flex flex-col h-full bg-background text-foreground" data-testid={pageTestId ?? "research-page"}>
        {/* Control bar */}
        <div className="flex flex-col gap-2 px-3 py-2 border-b border-border bg-card/30 flex-shrink-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-sm font-bold">
              <FlaskConical className="w-4 h-4" /> Research
            </span>
            <span className="text-[10px] text-muted-foreground">
              Screeners and optimizers in one place, grouped by signal family. Add tools below — each mounts its full page and shares the universe/filters; results persist across collapse, tab switches, refresh and Charts round-trips.
            </span>
            <span className="ml-auto flex items-center gap-2">
              {selected.length > 0 && (
                <button
                  type="button"
                  data-testid="research-clear"
                  onClick={() => setSelected([])}
                  className="text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 rounded border border-border"
                >
                  Close all ({selected.length})
                </button>
              )}
              <RunSelectedButton disabled={mountedOptimizers === 0} count={mountedOptimizers} />
            </span>
          </div>

          {/* Verb + family filters */}
          <div className="flex items-center gap-1 flex-wrap text-[11px]">
            <span className="text-[10px] text-muted-foreground mr-1">Show tools that</span>
            {(["all", ...RESEARCH_VERBS.map((v) => v.key)] as VerbFilter[]).map((v) => {
              const def = RESEARCH_VERBS.find((x) => x.key === v);
              const on = verb === v;
              return (
                <button
                  key={v}
                  type="button"
                  data-testid={`research-verb-${v}`}
                  data-active={on ? "true" : undefined}
                  onClick={() => setVerb(v)}
                  title={def?.blurb ?? "Every tool"}
                  className={`px-2 py-0.5 rounded border ${on ? "bg-primary/15 text-primary border-primary/40" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
                >
                  {def?.label ?? "All"}
                </button>
              );
            })}
            <span className="mx-2 h-4 border-l border-border" />
            <span className="text-[10px] text-muted-foreground mr-1">Family</span>
            <button
              type="button"
              data-testid="research-family-all"
              data-active={familyFilter === "all" ? "true" : undefined}
              onClick={() => setFamilyFilter("all")}
              className={`px-2 py-0.5 rounded border ${familyFilter === "all" ? "bg-primary/15 text-primary border-primary/40" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
            >
              All
            </button>
            {RESEARCH_FAMILIES.map((f) => (
              <button
                key={f.key}
                type="button"
                data-testid={`research-family-${f.key}`}
                data-active={familyFilter === f.key ? "true" : undefined}
                onClick={() => setFamilyFilter(f.key)}
                title={f.blurb}
                className={`px-2 py-0.5 rounded border ${familyFilter === f.key ? "bg-primary/15 text-primary border-primary/40" : "bg-background text-muted-foreground border-border hover:text-foreground"}`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Picker, grouped by family */}
          <div className="flex flex-col gap-1">
            {visibleFamilies.map((f) => {
              const entries = entriesForFamily(f.key).filter((e) => entryHasVerb(e, verb));
              if (!entries.length) return null;
              return (
                <div key={f.key} className="flex items-center gap-1 flex-wrap" data-testid={`research-group-${f.key}`}>
                  <a
                    href={`${RESEARCH_ROUTE}/${f.key}${verb !== "all" ? `/${verb}` : ""}`}
                    data-testid={`research-family-link-${f.key}`}
                    className="text-[10px] font-semibold text-muted-foreground hover:text-foreground w-[150px] flex-shrink-0"
                    title={`${f.blurb} — link to this family${verb !== "all" ? ` (${verb})` : ""}`}
                  >
                    {f.label}
                  </a>
                  {entries.map((e) => {
                    const on = selected.includes(e.key);
                    return (
                      <button
                        key={e.key}
                        type="button"
                        data-testid={`all-${e.legacy}-toggle-${e.key}`}
                        onClick={() => toggleEntry(e.key)}
                        title={e.blurb}
                        className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded border transition-colors ${
                          on ? "bg-primary/15 text-primary border-primary/40" : "bg-background text-muted-foreground border-border hover:text-foreground"
                        }`}
                      >
                        {on ? "✓ " : "+ "}
                        {e.label}
                        <VerbBadges entry={e} />
                        <BarsChip entry={e} />
                      </button>
                    );
                  })}
                  {familyFilter === f.key && entries.some((e) => !selected.includes(e.key)) && (
                    <button
                      type="button"
                      data-testid={`research-open-family-${f.key}`}
                      onClick={() => setSelected((prev) => [...prev, ...entries.map((e) => e.key).filter((k) => !prev.includes(k))])}
                      title="Add every tool listed in this row (each mounts its full page)"
                      className="text-[10px] px-2 py-0.5 rounded border border-dashed border-border text-muted-foreground hover:text-foreground"
                    >
                      open all {entries.filter((e) => !selected.includes(e.key)).length}
                    </button>
                  )}
                </div>
              );
            })}
            {familyFilter === "all" && RESEARCH_LINKS.some((l) => verb === "all" || l.verbs[verb]) && (
              <div className="flex items-center gap-1 flex-wrap" data-testid="research-group-links">
                <span className="text-[10px] font-semibold text-muted-foreground w-[150px] flex-shrink-0">Elsewhere in the app</span>
                {RESEARCH_LINKS.filter((l) => verb === "all" || l.verbs[verb]).map((l) => (
                  <a
                    key={l.key}
                    href={l.href}
                    title={l.blurb}
                    data-testid={`research-link-${l.key}`}
                    className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded border border-dashed border-border bg-background text-muted-foreground hover:text-foreground"
                  >
                    {l.label}
                    <ExternalLink className="w-3 h-3" />
                    <VerbBadges entry={l} />
                    <BarsChip entry={l} />
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 overflow-auto" data-testid="research-body" onScroll={(e) => { scrollTopRef.current = (e.currentTarget as HTMLDivElement).scrollTop; }}>
          {selectedInOrder.length === 0 ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
              Pick screeners and optimizers above to add them.
            </div>
          ) : (
            <div className="flex flex-col">
              {selectedInOrder.map((e) => {
                const isCollapsed = !!collapsed[e.key];
                const family = RESEARCH_FAMILIES.find((f) => f.key === e.family);
                const { Component } = e;
                return (
                  <section key={e.key} data-testid={`all-${e.legacy}-section-${e.key}`} data-collapsed={isCollapsed ? "true" : undefined} className="border-b border-border">
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-card/50 sticky top-0 z-20">
                      <button
                        type="button"
                        data-testid={`research-collapse-${e.key}`}
                        onClick={() => toggleCollapse(e.key)}
                        className="inline-flex items-center gap-1 text-[12px] font-bold hover:text-primary"
                      >
                        {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        {e.label}
                      </button>
                      <span className="text-[10px] text-muted-foreground">{family?.label}</span>
                      <VerbBadges entry={e} />
                      <BarsChip entry={e} />
                      <button
                        type="button"
                        onClick={() => navigate(e.route)}
                        className="text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-0.5"
                        title={`Open ${e.label} on its own page (${e.route})`}
                      >
                        <ExternalLink className="w-3 h-3" /> full page
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEntry(e.key)}
                        className="ml-auto text-muted-foreground hover:text-destructive p-0.5 rounded"
                        title={`Close ${e.label}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {/* Collapsed sections stay mounted so their results and in-flight runs survive. */}
                    <div className="h-[860px] overflow-hidden border-t border-border/50" hidden={isCollapsed}>
                      <Suspense
                        fallback={
                          <div className="flex items-center justify-center h-full text-xs text-muted-foreground">
                            Loading {e.label}…
                          </div>
                        }
                      >
                        <Component />
                      </Suspense>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </OptimizerRunProvider>
  );
}
