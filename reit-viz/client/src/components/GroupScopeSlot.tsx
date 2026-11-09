// For pages that already have workbook filters: those stay exactly as they were,
// and a Global button swaps them for the group control. Workbook stays the default.
import type { ReactNode } from "react";
import { Globe } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { GroupScopeControl } from "@/components/GroupScopeControl";
import type { GroupScope } from "@/lib/useGroupScope";
import "@/lib/hints/sharedPickers";

export function GroupScopeSlot({
  scope,
  children,
  pairs = false,
  dailySessions = false,
}: {
  scope: GroupScope;
  children?: ReactNode;
  pairs?: boolean;
  dailySessions?: boolean;
}) {
  if (scope.source === "global") {
    return (
      <div className="w-full max-w-[640px]">
        <GroupScopeControl scope={scope} pairs={pairs} dailySessions={dailySessions} />
      </div>
    );
  }
  return (
    <>
      {children}
      <Hinted id="shared-scope-go-global">
        <button
          type="button"
          onClick={() => scope.setSource("global")}
          className="h-6 flex items-center gap-1 px-1.5 rounded border border-border/40 text-[10px] font-mono text-muted-foreground hover:bg-accent hover:text-foreground"
          data-testid={`${scope.testIdPrefix}-go-global`}
        >
          <Globe className="w-3 h-3" /> Global group
        </button>
      </Hinted>
    </>
  );
}

/** Results-area prompt for a blank Global start (docs/global-blank-start-plan.md):
 *  nothing is picked yet, so an empty result is expected, not a failed run.
 *  Renders nothing unless the scope is blank (and no basket stands in for a pick). */
export function GroupBlankNote({ scope, basketActive = false, className = "" }: { scope: GroupScope; basketActive?: boolean; className?: string }) {
  if (!scope.isBlank || basketActive) return null;
  return (
    <div className={`flex flex-col items-center justify-center gap-1 py-10 text-center ${className}`} data-testid={`${scope.testIdPrefix}-blank-note`}>
      <Globe className="w-5 h-5 text-muted-foreground" />
      <div className="text-xs text-foreground">No names picked yet</div>
      <div className="text-[11px] text-muted-foreground max-w-md">
        {scope.source === "global" ? "Global starts blank." : "This scope starts blank."} Pick a group, country or exchange, add names in the group
        control, or choose a basket. Use <span className="font-mono">Start from › All names</span> to run on every name.
      </div>
    </div>
  );
}

/** After a run: how many names really loaded. Never silent about the rest. */
export function GroupRunNote({
  loaded,
  total,
  missing,
  loading,
  stopped,
  onCancel,
  testId,
  basis,
}: {
  loaded: number;
  total: number;
  missing: string[];
  loading?: boolean;
  /** The user cancelled, so `loaded` is where it stopped. */
  stopped?: boolean;
  onCancel?: () => void;
  testId: string;
  /** What the price-only numbers are measured on, when a page mixes them with workbook rows. */
  basis?: string;
}) {
  if (!total) return null;
  return (
    <div className="text-[10px] leading-snug text-muted-foreground" data-testid={testId}>
      {loading
        ? `Loading ${loaded.toLocaleString()} of ${total.toLocaleString()} price-only names…`
        : stopped
          ? `Cancelled at ${loaded.toLocaleString()} of ${total.toLocaleString()} price-only names.`
          : `Loaded ${loaded.toLocaleString()} of ${total.toLocaleString()} price-only names.`}
      {loading && onCancel && (
        <Hinted id="shared-run-cancel">
          <button type="button" onClick={onCancel} className="ml-1.5 underline hover:text-destructive" data-testid={`${testId}-cancel`}>Cancel</button>
        </Hinted>
      )}
      {basis ? ` ${basis}` : ""}
      {!loading && missing.length > 0 && (
        <span className="text-yellow-400 font-mono" title={missing.join(", ")}>
          {" "}{missing.length} had no prices: {missing.slice(0, 12).join(", ")}{missing.length > 12 ? "…" : ""}
        </span>
      )}
    </div>
  );
}
