// Sentiment — consolidated tab hosting the Short Interest and Ratings
// scanners as lazily-loaded families (Event Lab shell pattern). The family
// pages are mounted UNCHANGED — their state, storage keys, and behavior are
// exactly what the standalone tabs had. Old routes alias here with the
// matching family pinned.
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { useWorkspaceTab, useWorkspaceContext } from "@/lib/workspaceContext";
import { Target, Star, ArrowLeftRight } from "lucide-react";
import { peekAlertApply } from "@/lib/alerts";

const ShortInterest = lazy(() => import("@/pages/ShortInterest"));
const Ratings = lazy(() => import("@/pages/Ratings"));
const SentimentPairs = lazy(() => import("@/pages/SentimentPairs"));

export type SentimentFamily = "si" | "ratings" | "pairs";

const FAMILY_TABS: Array<{ id: SentimentFamily; label: string; icon: typeof Target }> = [
  { id: "si", label: "Short Interest", icon: Target },
  { id: "ratings", label: "Ratings", icon: Star },
  { id: "pairs", label: "Pair Gaps", icon: ArrowLeftRight },
];

export default function Sentiment({ initialFamily }: { initialFamily?: SentimentFamily }) {
  // Opened from a Sentiment Pairs alert → the Pair Gaps family.
  const fromAlertRef = useRef(peekAlertApply("page:sentiment-pairs"));
  const [family, setFamily] = useState<SentimentFamily>(initialFamily ?? (fromAlertRef.current ? "pairs" : "si"));
  const pinnedRef = useRef(initialFamily != null);

  // Alias-route navigation (/short-interest -> /ratings) re-renders this SAME
  // component instance, so the useState initial value never re-applies and the
  // shell kept showing the old family. Sync on prop change (render-time state
  // adjustment).
  const lastInitialRef = useRef(initialFamily);
  if (initialFamily !== lastInitialRef.current) {
    lastInitialRef.current = initialFamily;
    if (initialFamily != null && initialFamily !== family) {
      pinnedRef.current = true;
      setFamily(initialFamily);
    }
  }

  // While alias-pinned, don't overwrite the workspace-saved family.
  // Pinned: re-push the snapshot already cached for this key (a no-op after
  // dedupe) — pushing {} wiped the saved family on every alias-route visit.
  const { getCachedState } = useWorkspaceContext();
  const serialize = useCallback(() => (pinnedRef.current ? (getCachedState("sentiment") ?? {}) : { family }), [family, getCachedState]);
  const restore = useCallback((s: any) => {
    if (!pinnedRef.current && !fromAlertRef.current && s?.family && FAMILY_TABS.some((t) => t.id === s.family)) {
      setFamily(s.family);
    }
  }, []);
  useWorkspaceTab("sentiment", serialize, restore);

  return (
    <div className="flex flex-col h-full bg-background">
      <div className="flex items-center gap-1 px-3 py-1.5 border-b border-border bg-card/60 flex-shrink-0">
        {FAMILY_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => { pinnedRef.current = false; setFamily(t.id); }}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
              family === t.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            data-testid={`sentiment-family-${t.id}`}
          >
            <t.icon className="w-3.5 h-3.5" /> {t.label}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        <Suspense fallback={<div className="flex items-center justify-center h-full text-muted-foreground text-sm">Loading…</div>}>
          {family === "si" && <ShortInterest />}
          {family === "ratings" && <Ratings />}
          {family === "pairs" && <SentimentPairs />}
        </Suspense>
      </div>
    </div>
  );
}
