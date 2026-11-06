// The one control for "run this on a classification group"
// (docs/group-scope-plan.md §2.3). Levels come from the pool's taxonomy: six on
// the FactSet file, four on BICS. It reports what will run and never trims.
import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { FilterDropdown } from "@/components/ClassificationFilters";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { Input } from "@/components/ui/input";
import { SaveGroupAsBasket } from "@/components/SaveGroupAsBasket";
import { hasScopeFilters, LARGE_RUN_NAMES, levelOptions, regionsIn, scopeSize } from "@/lib/groupScope";
import type { GroupScope } from "@/lib/useGroupScope";
import "@/lib/hints/sharedPickers";

const fmt = (n: number) => n.toLocaleString();
const sorted = (o: Record<string, number>) => Object.keys(o).sort((a, b) => a.localeCompare(b));

function geoOptions(scope: GroupScope, field: "nation" | "exchange"): string[] {
  const s = new Set<string>();
  for (const r of scope.pool) if (r[field]) s.add(r[field]);
  return [...s].sort((a, b) => a.localeCompare(b));
}

export function GroupScopeControl({
  scope,
  pairs = false,
  dailySessions = true,
  saveBasket = true,
}: {
  scope: GroupScope;
  /** The analysis works on every pair, so size grows with the square. */
  pairs?: boolean;
  /** Bars are daily, so sessions that don't overlap understate co-movement. */
  dailySessions?: boolean;
  /** Offer "Save as basket" once a group is chosen. */
  saveBasket?: boolean;
}) {
  const p = scope.testIdPrefix;
  const [typed, setTyped] = useState("");
  const levels = useMemo(
    () => scope.taxonomy.keys.map((k) => ({ key: k, label: scope.taxonomy.label(k), counts: levelOptions(scope.pool, scope.selection, k) })),
    [scope.taxonomy, scope.pool, scope.selection],
  );
  const nations = useMemo(() => geoOptions(scope, "nation"), [scope.pool]);
  const exchanges = useMemo(() => geoOptions(scope, "exchange"), [scope.pool]);
  const active = hasScopeFilters(scope.selection) || scope.manual.size > 0;
  const n = scope.members.length;
  const size = scopeSize(n);
  const regions = useMemo(() => regionsIn(scope.members), [scope.members]);
  const noMatch = active && n === 0;
  const groupName = useMemo(() => {
    const picked = scope.taxonomy.keys.flatMap((k) => [...(scope.filters[k] ?? [])]);
    if (picked.length) return picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0];
    return [...scope.nations, ...scope.exchanges][0] ?? "Group";
  }, [scope.taxonomy, scope.filters, scope.nations, scope.exchanges]);

  const srcBtn = (s: "workbook" | "global", label: string, hint: string) => (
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
    <div className="space-y-1.5" data-testid={`${p}-group-scope`}>
      <div className="flex items-center gap-1 flex-wrap">
        <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Source</span>
        <HintExplainer id="shared-source" />
        {srcBtn("workbook", "Workbook", "shared-source-workbook")}
        {srcBtn("global", scope.loading ? "Global…" : "Global", "shared-source-global")}
        {active && (
          <Hinted id="shared-scope-clear">
            <button onClick={scope.clear} className="ml-auto flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-destructive" data-testid={`${p}-filter-clear`}>
              <X className="w-2.5 h-2.5" /> Clear
            </button>
          </Hinted>
        )}
      </div>

      <div className="flex flex-wrap gap-1">
        {levels.map((l) => (
          <FilterDropdown
            key={l.key}
            label={l.label}
            options={sorted(l.counts)}
            counts={l.counts}
            selected={scope.filters[l.key] || new Set()}
            onChange={(next) => scope.setLevel(l.key, next)}
            testId={`${p}-filter-${l.key}`}
          />
        ))}
        <FilterDropdown label="Country" options={nations} selected={scope.nations} onChange={scope.setNations} testId={`${p}-filter-nation`} hintId="shared-geo-nation" />
        <FilterDropdown label="Exchange" options={exchanges} selected={scope.exchanges} onChange={scope.setExchanges} testId={`${p}-filter-exchange`} hintId="shared-geo-exchange" />
      </div>

      <div className="flex items-center gap-1">
        <Hinted id="shared-scope-add-ticker" className="flex-1">
          <Input
            value={typed}
            onChange={(e) => setTyped(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === "Enter" && typed.trim()) {
                scope.addManual(typed);
                setTyped("");
              }
            }}
            placeholder="Add ticker, press Enter"
            className="h-6 text-[11px] font-mono px-1.5"
            data-testid={`${p}-add-ticker`}
          />
        </Hinted>
        <Hinted id="shared-scope-top-n">
          <Input
            type="number"
            min={2}
            value={scope.limit ?? ""}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              scope.setLimit(Number.isFinite(v) && v > 0 ? v : null);
            }}
            placeholder="Top N"
            className="h-6 w-16 text-[11px] font-mono px-1.5"
            data-testid={`${p}-top-n`}
          />
        </Hinted>
      </div>

      {scope.manual.size > 0 && (
        <div className="flex flex-wrap gap-1">
          {[...scope.manual].map((m) => (
            <span key={m} className="inline-flex items-center gap-0.5 px-1 rounded border border-border/40 text-[10px] font-mono">
              {m}
              <button onClick={() => scope.removeManual(m)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${m}`} data-testid={`${p}-manual-remove-${m}`}>
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="text-[10px] leading-snug text-muted-foreground space-y-0.5" data-testid={`${p}-summary`}>
        {scope.error ? (
          <div className="text-rose-400">Global universe failed to load: {scope.error}</div>
        ) : noMatch ? (
          <div className="text-yellow-400" data-testid={`${p}-no-match`}>Nothing matches these filters{scope.source === "workbook" ? " in the workbook. Try Global." : "."}</div>
        ) : (
          <div>
            <span className="text-foreground font-semibold" data-testid={`${p}-count`}>{fmt(n)} names</span>
            {scope.priceOnlyCount > 0 && (
              <>
                {" · "}{fmt(n - scope.priceOnlyCount)} workbook,{" "}
                <span className="text-sky-300" data-testid={`${p}-price-only`}>{fmt(scope.priceOnlyCount)} price-only</span>
              </>
            )}
          </div>
        )}
        {scope.priceOnlyCount > 0 && <div>Price-only names have Yahoo price and volume in their local currency, with no fundamentals.</div>}
        {n >= LARGE_RUN_NAMES && (
          <div className="text-yellow-400" data-testid={`${p}-size-note`}>
            Large run: {fmt(size.names)} names{pairs ? `, ${fmt(size.pairs)} pairs` : ""}, up to about {fmt(size.mb)} MB. It may take a while. Top N shortens it.
          </div>
        )}
        {dailySessions && regions.length > 1 && (
          <div className="text-yellow-400" data-testid={`${p}-region-note`}>
            Mixes {regions.join(", ")}. Their sessions don't overlap, so daily co-movement reads low. Weekly bars are safer.
          </div>
        )}
      </div>
      {saveBasket && active && <SaveGroupAsBasket rows={scope.members} suggestedName={groupName} testIdPrefix={p} />}
    </div>
  );
}
