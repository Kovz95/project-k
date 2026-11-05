// Macro › Sensitivity — one tab for "how do names relate to macro series", hosting
// the two existing pages as lazily-loaded families (Sentiment / Setups / Universe
// shell pattern), mounted UNCHANGED:
//   sensitivity → MacroSensitivity (β of every name in scope to any FRED series or ticker,
//                 optional market control, rolling β, regimes, lag; the Research entry `macrosens`)
//   yields      → YieldCorrelation (REIT returns vs Treasury yield changes — the 16 views of
//                 the former standalone app, served by /api/yc/*)
// Old routes alias here with the matching family pinned (/macro-sensitivity, /yield-correlation).
// docs/valuation-pairs-consolidation-plan.md §19 (X9).
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useWorkspaceTab, useWorkspaceContext } from "@/lib/workspaceContext";
import { Gauge, Link2 } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import "@/lib/hints/sharedPickers"; // family-tab hints (shared-family-sens-*)

const MacroSensitivity = lazy(() => import("@/pages/MacroSensitivity"));
const YieldCorrelation = lazy(() => import("@/pages/YieldCorrelation"));

export type SensitivityFamily = "sensitivity" | "yields";

const FAMILY_TABS: Array<{ id: SensitivityFamily; label: string; icon: typeof Gauge; blurb: string }> = [
  { id: "sensitivity", label: "Sensitivity", icon: Gauge, blurb: "β of every name in scope to any macro factor (FRED series or ticker), with an optional market control" },
  { id: "yields", label: "Yield Corr", icon: Link2, blurb: "REIT returns vs Treasury yield changes — rolling correlations, betas, curve, regimes, spreads (16 views)" },
];

export default function SensitivityHub({ initialFamily }: { initialFamily?: SensitivityFamily }) {
  const [family, setFamily] = useState<SensitivityFamily>(initialFamily ?? "sensitivity");
  const pinnedRef = useRef(initialFamily != null);

  // Alias-route navigation re-renders this SAME instance — useState's initial
  // value never re-applies. Render-time prop sync (same block as the other shells).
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
  const serialize = useCallback(() => (pinnedRef.current ? (getCachedState("sensitivity-hub") ?? {}) : { family }), [family, getCachedState]);
  const restore = useCallback((s: any) => {
    if (!pinnedRef.current && s?.family && FAMILY_TABS.some((t) => t.id === s.family)) {
      setFamily(s.family);
    }
  }, []);
  useWorkspaceTab("sensitivity-hub", serialize, restore);

  return (
    <div className="flex flex-col h-full bg-background" data-testid="sensitivity-hub">
      <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border bg-card/60 flex-shrink-0">
        <span className="text-xs font-bold tracking-tight mr-2" data-testid="sensitivity-hub-title">Macro Sensitivity</span>
        {FAMILY_TABS.map((t) => (
          <Hinted key={t.id} id={`shared-family-sens-${t.id}`}>
          <button
            onClick={() => { pinnedRef.current = false; setFamily(t.id); }}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
              family === t.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            data-testid={`sens-family-${t.id}`}
            data-active={family === t.id ? "true" : undefined}
          >
            <t.icon className="w-3.5 h-3.5" /> {t.label}
          </button>
          </Hinted>
        ))}
        <span className="text-[10px] text-muted-foreground ml-2 hidden lg:inline">{FAMILY_TABS.find((t) => t.id === family)?.blurb}</span>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        <Suspense fallback={<div className="flex items-center justify-center h-full text-muted-foreground text-sm">Loading…</div>}>
          {family === "sensitivity" && <MacroSensitivity />}
          {family === "yields" && <YieldCorrelation />}
        </Suspense>
      </div>
    </div>
  );
}
