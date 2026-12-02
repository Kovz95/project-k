// Universe — one tab for everything that defines scope, hosting the three
// existing pages as lazily-loaded families (the Sentiment / Setups shell
// pattern), mounted UNCHANGED:
//   workbook → Universe (the REIT workbook universe: filters, ADV, exclusions)
//   global   → GlobalUniverseExplorer (the Bloomberg-wide list the workbook is cut from)
//   baskets  → Baskets (named subsets: editor + saved-basket manager)
//   performance → BasketPerformance (every basket's returns, leaders and laggards; docs/basket-performance-plan.md)
// Old routes alias here with the matching family pinned (/universe, /global-universe, /baskets, /basket-performance).
// docs/valuation-pairs-consolidation-plan.md §17 (X7).
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useWorkspaceTab, useWorkspaceContext } from "@/lib/workspaceContext";
import { Globe, Earth, FolderOpen, TrendingUp } from "lucide-react";

const Universe = lazy(() => import("@/pages/Universe"));
const GlobalUniverseExplorer = lazy(() => import("@/pages/GlobalUniverseExplorer"));
const Baskets = lazy(() => import("@/pages/Baskets"));
const BasketPerformance = lazy(() => import("@/pages/BasketPerformance"));

export type UniverseFamily = "workbook" | "global" | "baskets" | "performance";

const FAMILY_TABS: Array<{ id: UniverseFamily; label: string; icon: typeof Globe; blurb: string }> = [
  { id: "workbook", label: "Workbook", icon: Globe, blurb: "The REIT workbook universe: classification / country / exchange / ADV filters, exclusions and the global universe filter every page reads" },
  { id: "global", label: "Global", icon: Earth, blurb: "The Bloomberg-wide list (~9,400 names) the workbook is cut from" },
  { id: "baskets", label: "Baskets", icon: FolderOpen, blurb: "Named subsets of either universe: editor, weighting schemes, saved-basket manager" },
  { id: "performance", label: "Basket Performance", icon: TrendingUp, blurb: "Every auto and saved basket's returns over 1D–12M, its leaders and laggards, and how unusual its move is" },
];

export default function UniverseHub({ initialFamily }: { initialFamily?: UniverseFamily }) {
  const [family, setFamily] = useState<UniverseFamily>(initialFamily ?? "workbook");
  const pinnedRef = useRef(initialFamily != null);

  // Alias-route navigation re-renders this SAME instance — useState's initial
  // value never re-applies, so /baskets → /global-universe would show the old
  // family. Render-time prop sync (same block as Sentiment / Setups).
  const lastInitialRef = useRef(initialFamily);
  if (initialFamily !== lastInitialRef.current) {
    lastInitialRef.current = initialFamily;
    if (initialFamily != null && initialFamily !== family) {
      pinnedRef.current = true;
      setFamily(initialFamily);
    }
  }

  // Pinned: re-push the snapshot already cached for this key (a no-op after
  // dedupe) — pushing {} would wipe the saved family on every alias-route visit.
  const { getCachedState } = useWorkspaceContext();
  const serialize = useCallback(() => (pinnedRef.current ? (getCachedState("universe-hub") ?? {}) : { family }), [family, getCachedState]);
  const restore = useCallback((s: any) => {
    if (!pinnedRef.current && s?.family && FAMILY_TABS.some((t) => t.id === s.family)) {
      setFamily(s.family);
    }
  }, []);
  useWorkspaceTab("universe-hub", serialize, restore);

  return (
    <div className="flex flex-col h-full bg-background" data-testid="universe-hub">
      <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border bg-card/60 flex-shrink-0">
        <span className="text-xs font-bold tracking-tight mr-2" data-testid="universe-hub-title">Universe</span>
        {FAMILY_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => { pinnedRef.current = false; setFamily(t.id); }}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
              family === t.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            title={t.blurb}
            data-testid={`universe-family-${t.id}`}
            data-active={family === t.id ? "true" : undefined}
          >
            <t.icon className="w-3.5 h-3.5" /> {t.label}
          </button>
        ))}
        <span className="text-[10px] text-muted-foreground ml-2 hidden lg:inline">{FAMILY_TABS.find((t) => t.id === family)?.blurb}</span>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        <Suspense fallback={<div className="flex items-center justify-center h-full text-muted-foreground text-sm">Loading…</div>}>
          {family === "workbook" && <Universe />}
          {family === "global" && <GlobalUniverseExplorer />}
          {family === "baskets" && <Baskets />}
          {family === "performance" && <BasketPerformance />}
        </Suspense>
      </div>
    </div>
  );
}
