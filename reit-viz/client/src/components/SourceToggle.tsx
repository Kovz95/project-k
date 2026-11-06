// Workbook / Global buttons on their own, for pages that keep their workbook
// filters and only show GroupScopeControl once the source is Global.
import { Hinted, HintExplainer } from "@/components/Hinted";
import type { GroupScope } from "@/lib/useGroupScope";
import "@/lib/hints/sharedPickers";

export function SourceToggle({ scope }: { scope: Pick<GroupScope, "source" | "setSource" | "testIdPrefix"> }) {
  const p = scope.testIdPrefix;
  const btn = (s: "workbook" | "global", label: string, hint: string) => (
    <Hinted id={hint}>
      <button
        type="button"
        onClick={() => scope.source !== s && scope.setSource(s)}
        className={`px-2 py-0.5 rounded border text-[10px] font-mono transition-colors ${
          scope.source === s ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
        data-testid={`${p}-source-${s}`}
      >
        {label}
      </button>
    </Hinted>
  );
  return (
    <div className="flex items-center gap-1" data-testid={`${p}-source`}>
      <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Source</span>
      <HintExplainer id="shared-source" />
      {btn("workbook", "Workbook", "shared-source-workbook")}
      {btn("global", "Global", "shared-source-global")}
    </div>
  );
}
