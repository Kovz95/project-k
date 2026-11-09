// "Start from Blank | All names" for the class-filter family of Global modes
// (ClassificationFiltersWithSource, useOptimizerClassFilter) — the same choice
// GroupScopeControl offers (docs/global-blank-start-plan.md). Matching happens in
// applyClassFilters(…, { blank }); this is only the switch and the empty-state line.
import { Hinted, HintExplainer } from "@/components/Hinted";
import type { ScopeStart } from "@/lib/groupScope";
import "@/lib/hints/sharedPickers";

export function ScopeStartToggle({
  start,
  onChange,
  testIdPrefix,
  allLabel = "All names",
}: {
  start: ScopeStart;
  onChange: (s: ScopeStart) => void;
  testIdPrefix: string;
  allLabel?: string;
}) {
  const btn = (s: ScopeStart, label: string, hint: string) => (
    <Hinted id={hint}>
      <button
        type="button"
        onClick={() => start !== s && onChange(s)}
        className={`px-2 py-0.5 rounded border text-[10px] font-mono transition-colors ${
          start === s ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
        data-testid={`${testIdPrefix}-start-${s}`}
      >
        {label}
      </button>
    </Hinted>
  );
  return (
    <span className="inline-flex items-center gap-1" data-testid={`${testIdPrefix}-start`}>
      <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Start from</span>
      <HintExplainer id="shared-scope-start" />
      {btn("blank", "Blank", "shared-scope-start-blank")}
      {btn("all", allLabel, "shared-scope-start-all")}
    </span>
  );
}

/** Amber line shown while a blank start has nothing picked. */
export function ScopeBlankLine({ testIdPrefix }: { testIdPrefix: string }) {
  return (
    <div className="text-[10px] text-amber-400" data-testid={`${testIdPrefix}-blank`}>
      No names yet: pick a group, country or exchange, search, or add tickers. Nothing runs until you do.
    </div>
  );
}
