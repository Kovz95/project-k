// The one control for "run this on a classification group"
// (docs/group-scope-plan.md §2.3). Levels come from the pool's taxonomy: six on
// the FactSet file, four on BICS. It reports what will run and never trims.
import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { FilterDropdown, TagFilterDropdowns } from "@/components/ClassificationFilters";
import { tagKeyLabel } from "@/lib/tickerTags";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { Input } from "@/components/ui/input";
import { SaveGroupAsBasket } from "@/components/SaveGroupAsBasket";
import { hasScopeFilters, LARGE_RUN_NAMES, levelOptions, regionsIn, scopeLabel, scopeSize, type ScopeRow } from "@/lib/groupScope";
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
  showStart = true,
  showBookPlaceholder = true,
}: {
  scope: GroupScope;
  /** The analysis works on every pair, so size grows with the square. */
  pairs?: boolean;
  /** Bars are daily, so sessions that don't overlap understate co-movement. */
  dailySessions?: boolean;
  /** Offer "Save as basket" once a group is chosen. */
  saveBasket?: boolean;
  /** Show "Start from Blank | All names" (walls hide it: a wall is always built up from blank). */
  showStart?: boolean;
  /** Show the "Book: empty" placeholder when the Book filter can't apply (off on the Book page). */
  showBookPlaceholder?: boolean;
}) {
  const p = scope.testIdPrefix;
  const [typed, setTyped] = useState("");
  const levels = useMemo(
    () => scope.taxonomy.keys.map((k) => ({ key: k, label: scope.taxonomy.label(k), counts: levelOptions(scope.pool, scope.selection, k) })),
    [scope.taxonomy, scope.pool, scope.selection],
  );
  const nations = useMemo(() => geoOptions(scope, "nation"), [scope.pool]);
  const exchanges = useMemo(() => geoOptions(scope, "exchange"), [scope.pool]);
  const active = hasScopeFilters(scope.selection) || scope.manual.size > 0 || scope.limit != null;
  const n = scope.members.length;
  const size = scopeSize(n);
  const regions = useMemo(() => regionsIn(scope.members), [scope.members]);
  const noMatch = active && n === 0;
  const groupName = useMemo(() => {
    const picked = [
      ...scope.taxonomy.keys.flatMap((k) => [...(scope.filters[k] ?? [])]),
      // Custom tag picks name the group too ("AI"), after any classification pick.
      ...Object.keys(scope.filters).filter((k) => tagKeyLabel(k)).flatMap((k) => [...((scope.filters as any)[k] ?? [])] as string[]),
    ];
    if (picked.length) return picked.length > 1 ? `${picked[0]} +${picked.length - 1}` : picked[0];
    return [...scope.nations, ...scope.exchanges][0] ?? "Group";
  }, [scope.taxonomy, scope.filters, scope.nations, scope.exchanges]);

  // Name search over the source's pool: ticker, listing or company name.
  const [hi, setHi] = useState(0);
  const [focused, setFocused] = useState(false);
  const searchIndex = useMemo(
    () => scope.pool.map((r) => ({ r, key: `${String(r.ticker)} ${r.fdsTicker ?? ""} ${scopeLabel(r)} ${r.name ?? ""}`.toUpperCase() })),
    [scope.pool],
  );
  const suggestions = useMemo(() => {
    const q = typed.trim().toUpperCase();
    if (q.length < 1) return [];
    const out: ScopeRow[] = [];
    // Ticker / listing prefix matches first, then anything containing the text.
    for (const { r } of searchIndex) {
      if (out.length >= 12) break;
      if (String(r.ticker).toUpperCase().startsWith(q) || scopeLabel(r).toUpperCase().startsWith(q)) out.push(r);
    }
    for (const { r, key } of searchIndex) {
      if (out.length >= 12) break;
      if (!out.includes(r) && key.includes(q)) out.push(r);
    }
    return out.filter((r) => !scope.manual.has(String(r.ticker).toUpperCase()));
  }, [typed, searchIndex, scope.manual]);

  const startBtn = (s: "blank" | "all", label: string, hint: string) => (
    <Hinted id={hint}>
      <button
        type="button"
        onClick={() => scope.start !== s && scope.setStart(s)}
        className={`px-2 py-0.5 rounded border text-[10px] font-mono transition-colors ${
          scope.start === s ? "bg-primary text-primary-foreground border-primary" : "border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
        data-testid={`${p}-start-${s}`}
      >
        {label}
      </button>
    </Hinted>
  );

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
        <TagFilterDropdowns pool={scope.pool} filters={scope.filters} onChange={(k, next) => scope.setLevel(k, next)} testIdPrefix={p} showBookPlaceholder={showBookPlaceholder} />
        <FilterDropdown label="Country" options={nations} selected={scope.nations} onChange={scope.setNations} testId={`${p}-filter-nation`} hintId="shared-geo-nation" />
        <FilterDropdown label="Exchange" options={exchanges} selected={scope.exchanges} onChange={scope.setExchanges} testId={`${p}-filter-exchange`} hintId="shared-geo-exchange" />
      </div>

      {showStart && (
        <div className="flex items-center gap-1">
          <span className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Start from</span>
          <HintExplainer id="shared-scope-start" />
          {startBtn("blank", "Blank", "shared-scope-start-blank")}
          {startBtn("all", scope.source === "global" ? "All names" : "All", "shared-scope-start-all")}
        </div>
      )}

      <div className="flex items-center gap-1">
        <Hinted id="shared-scope-add-ticker" className="flex-1">
          <div className="relative">
            <Input
              value={typed}
              onChange={(e) => { setTyped(e.target.value); setHi(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" && suggestions.length) { e.preventDefault(); setHi((h) => Math.min(suggestions.length - 1, h + 1)); }
                else if (e.key === "ArrowUp" && suggestions.length) { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
                else if (e.key === "Escape") setTyped("");
                else if (e.key === "Enter" && typed.trim()) {
                  // A highlighted match wins; otherwise the raw symbol (XLK, HSBA-GB…).
                  const pick = suggestions[hi];
                  scope.addManual(pick ? String(pick.ticker) : typed);
                  setTyped("");
                }
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setTimeout(() => setFocused(false), 150)}
              placeholder={scope.source === "global" ? "Add a name: company or ticker…" : "Add ticker or name…"}
              className="h-6 text-[11px] font-mono px-1.5"
              data-testid={`${p}-add-ticker`}
            />
            {focused && suggestions.length > 0 && (
              <div className="absolute z-50 left-0 right-0 top-full mt-0.5 max-h-56 overflow-y-auto rounded border border-border bg-popover shadow-lg" data-testid={`${p}-add-suggestions`}>
                {suggestions.map((r, i) => (
                  <button
                    key={`${r.ticker}-${i}`}
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); scope.addManual(String(r.ticker)); setTyped(""); }}
                    onMouseEnter={() => setHi(i)}
                    className={`flex items-center gap-2 w-full px-1.5 py-0.5 text-left text-[11px] ${i === hi ? "bg-accent" : "hover:bg-accent/60"}`}
                    data-testid={`${p}-add-suggestion-${i}`}
                  >
                    <span className="font-mono font-semibold shrink-0">{scopeLabel(r)}</span>
                    <span className="text-muted-foreground truncate">{r.name}</span>
                    {r.nation && <span className="ml-auto text-[9px] text-muted-foreground shrink-0">{r.nation}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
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
            className="h-6 w-20 shrink-0 text-[11px] font-mono px-1.5"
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
        ) : scope.isBlank ? (
          <div className="text-amber-400" data-testid={`${p}-blank`}>
            No names yet: pick a group, country or exchange above, add names, or choose a basket. Nothing runs until you do.
          </div>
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
        {scope.priceOnlyCount > 0 && <div>Price-only names have the alert price store's price and volume in their local currency, with no fundamentals.</div>}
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
