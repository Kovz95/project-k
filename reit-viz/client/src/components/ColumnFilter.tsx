// Column-filter UI (logic + expression syntax: lib/columnFilters.ts).
//   <ColumnFilterButton cf={cf} columnKey="sector" rows={baseRows} />  — funnel in a <th>
//   <ColumnFilterBar cf={cf} shown={rows.length} total={baseRows.length} /> — chips strip
// `rows` passed to the button are the table's rows BEFORE column filters (after
// page-level filters), so categorical checklists list what's actually there.

import { useEffect, useMemo, useRef, useState } from "react";
import { Filter, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BLANK, describeFilter, type ColumnFilters, type ColumnType } from "@/lib/columnFilters";
import { cn } from "@/lib/utils";
import { Hinted, HintExplainer } from "@/components/Hinted";
import { SHARED_WIDGET_HINTS } from "@/lib/hints/sharedWidgets";

const HELP: Record<Exclude<ColumnType, "cat" | "bool">, { placeholder: string; hint: string }> = {
  num: { placeholder: ">5   1-3   <=0.5", hint: ">5 · >=5 · <0.5 · =0 · 1-3 (range) · blank · !blank" },
  text: { placeholder: "contains…", hint: "a|b = either · !x = exclude · =X = exact · blank" },
  date: { placeholder: ">2026-06-01", hint: ">2026-06-01 · 2026-01-01..2026-03-31 · last 30d · next 14d · blank" },
};

const fmtCompact = (n: number) => {
  const a = Math.abs(n);
  return a >= 1e12 ? `${(n / 1e12).toFixed(2)}T` : a >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(0);
};
const fmtRange = (n: number) => (Math.abs(n) >= 1e6 ? n.toExponential(2) : Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 1 ? n.toFixed(2) : n.toPrecision(3));

export function ColumnFilterButton<T>({ cf, columnKey, rows, className }: { cf: ColumnFilters<T>; columnKey: string; rows: T[]; className?: string }) {
  const col = cf.columns.find((c) => c.key === columnKey);
  const [open, setOpen] = useState(false);
  if (!col) return null;
  const active = cf.isFiltered(columnKey);
  const tid = `colfilter-${cf.persistKey ?? "t"}-${columnKey}`;
  const label = col.label ?? columnKey;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hinted id="shared-colfilter-button" hint={{ ...SHARED_WIDGET_HINTS["shared-colfilter-button"], read: active ? `${label}: filtered to ${describeFilter(col.type, cf.filters[columnKey])}.` : `${label}: no filter. ${SHARED_WIDGET_HINTS["shared-colfilter-button"].read ?? ""}` }}><PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          className={cn(
            "inline-flex items-center justify-center w-4 h-4 rounded-sm align-middle shrink-0 transition-colors",
            active ? "text-primary bg-primary/15" : "text-muted-foreground dark:text-muted-foreground/85 hover:text-foreground hover:bg-muted/60",
            className,
          )}
          data-testid={tid}
          aria-label={`Filter ${label}`}
        >
          <Filter className="w-2.5 h-2.5" fill={active ? "currentColor" : "none"} />
        </button>
      </PopoverTrigger></Hinted>
      <PopoverContent
        align="start"
        className="w-64 p-2 text-xs normal-case font-normal tracking-normal"
        onClick={(e) => e.stopPropagation()}
        data-testid={`${tid}-pop`}
      >
        <div className="flex items-center justify-between mb-1.5">
          <span className="inline-flex items-center gap-1 font-semibold text-foreground">
            {label}
            {col.type !== "cat" && col.type !== "bool" && <HintExplainer id="shared-colfilter-input" side="right" />}
          </span>
          {active && (
            <Hinted id="shared-colfilter-clear"><button type="button" className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => cf.setFilter(columnKey, undefined)} data-testid={`${tid}-clear`}>
              Clear
            </button></Hinted>
          )}
        </div>
        {col.type === "cat" ? <CatBody cf={cf} columnKey={columnKey} rows={rows} tid={tid} />
          : col.type === "bool" ? <BoolBody cf={cf} columnKey={columnKey} tid={tid} />
          : <ExprBody cf={cf} columnKey={columnKey} type={col.type} rows={rows} tid={tid} onDone={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

function ExprBody<T>({ cf, columnKey, type, rows, tid, onDone }: { cf: ColumnFilters<T>; columnKey: string; type: "num" | "text" | "date"; rows: T[]; tid: string; onDone: () => void }) {
  const current = (cf.filters[columnKey] as string | undefined) ?? "";
  const [draft, setDraft] = useState(current);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const commit = (v: string) => { clearTimeout(timer.current); cf.setFilter(columnKey, v); };
  const range = type === "num" ? cf.range(columnKey, rows) : null;
  const scale = cf.columns.find((c) => c.key === columnKey)?.scale;
  return (
    <div className="space-y-1.5">
      <Hinted id={`shared-colfilter-input-${type}`}><input
        autoFocus
        value={draft}
        onChange={(e) => { const v = e.target.value; setDraft(v); clearTimeout(timer.current); timer.current = setTimeout(() => cf.setFilter(columnKey, v), 250); }}
        onKeyDown={(e) => { if (e.key === "Enter") { commit(draft); onDone(); } if (e.key === "Escape") onDone(); }}
        placeholder={HELP[type].placeholder}
        className={cn("w-full h-7 px-2 rounded border border-border bg-background font-mono text-xs outline-none focus:ring-1 focus:ring-primary", type === "num" && "text-right")}
        data-testid={`${tid}-input`}
      /></Hinted>
      <p className="text-[10px] text-muted-foreground leading-snug">{HELP[type].hint}{type === "num" && " · suffixes: 500M, 2B · |>2| = absolute value"}</p>
      {range && (
        <p className="text-[10px] text-muted-foreground font-mono">
          range {scale ? `${fmtCompact(range.min * scale)} … ${fmtCompact(range.max * scale)}` : `${fmtRange(range.min)} … ${fmtRange(range.max)}`}
        </p>
      )}
    </div>
  );
}

function BoolBody<T>({ cf, columnKey, tid }: { cf: ColumnFilters<T>; columnKey: string; tid: string }) {
  const v = (cf.filters[columnKey] as string | undefined) ?? "";
  const opts: [string, string][] = [["", "All"], ["yes", "Yes"], ["no", "No"]];
  return (
    <div className="flex gap-1">
      {opts.map(([val, label]) => (
        <Hinted key={label} id={`shared-colfilter-bool-${label.toLowerCase()}`}><button type="button" onClick={() => cf.setFilter(columnKey, val || undefined)} data-testid={`${tid}-${label.toLowerCase()}`}
          className={cn("flex-1 h-7 rounded border text-xs", v === val ? "border-primary bg-primary/15 text-primary" : "border-border hover:bg-muted/50")}>
          {label}
        </button></Hinted>
      ))}
    </div>
  );
}

function CatBody<T>({ cf, columnKey, rows, tid }: { cf: ColumnFilters<T>; columnKey: string; rows: T[]; tid: string }) {
  const [q, setQ] = useState("");
  const facets = useMemo(() => cf.facets(columnKey, rows), [cf, columnKey, rows]);
  const selected = new Set((cf.filters[columnKey] as string[] | undefined) ?? []);
  const shown = q ? facets.filter((f) => f.value.toLowerCase().includes(q.toLowerCase())) : facets;
  const set = (vals: Set<string>) => cf.setFilter(columnKey, [...vals]);
  const toggle = (v: string) => { const n = new Set(selected); n.has(v) ? n.delete(v) : n.add(v); set(n); };
  return (
    <div className="space-y-1.5">
      {facets.length > 8 && (
        <Hinted id="shared-colfilter-search"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search values…"
          className="w-full h-7 px-2 rounded border border-border bg-background text-xs outline-none focus:ring-1 focus:ring-primary" data-testid={`${tid}-search`} /></Hinted>
      )}
      <div className="flex gap-2 text-[10px]">
        <Hinted id="shared-colfilter-all"><button type="button" className="text-primary hover:underline" onClick={() => set(new Set([...selected, ...shown.map((f) => f.value)]))} data-testid={`${tid}-all`}>Select {q ? "matches" : "all"}</button></Hinted>
        <Hinted id="shared-colfilter-none"><button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => set(new Set())}>None</button></Hinted>
        <span className="ml-auto text-muted-foreground">{selected.size ? `${selected.size} selected` : `${facets.length} values`}</span>
      </div>
      <div className="max-h-56 overflow-y-auto -mx-1 px-1 space-y-px">
        {shown.map((f) => (
          <Hinted key={f.value} id="shared-colfilter-opt" hint={{ ...SHARED_WIDGET_HINTS["shared-colfilter-opt"], read: `${f.value} · ${f.count} ${f.count === 1 ? "row" : "rows"}. ${SHARED_WIDGET_HINTS["shared-colfilter-opt"].read ?? ""}` }} side="right"><label className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-muted/50 cursor-pointer" data-testid={`${tid}-opt`}>
            <input type="checkbox" className="accent-[hsl(var(--primary))]" checked={selected.has(f.value)} onChange={() => toggle(f.value)} />
            <span className={cn("flex-1 min-w-0 [overflow-wrap:anywhere]", f.value === BLANK && "italic text-muted-foreground")}>{f.value}</span>
            <span className="text-[10px] text-muted-foreground tabular-nums">{f.count}</span>
          </label></Hinted>
        ))}
        {shown.length === 0 && <p className="text-[10px] text-muted-foreground px-1 py-2">No values</p>}
      </div>
    </div>
  );
}

/** "Showing N of M" + one removable chip per active column filter + Clear all. Renders nothing when no filter is active. */
export function ColumnFilterBar<T>({ cf, shown, total, className }: { cf: ColumnFilters<T>; shown: number; total: number; className?: string }) {
  if (cf.active.length === 0) return null;
  const tid = `colfilter-${cf.persistKey ?? "t"}`;
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5 text-[10px]", className)} data-testid={`${tid}-bar`}>
      <span className="text-muted-foreground font-mono" data-testid={`${tid}-count`}>
        Showing <span className="text-foreground font-semibold">{shown.toLocaleString()}</span> of {total.toLocaleString()}
      </span>
      {cf.active.map((a) => (
        <span key={a.key} className="inline-flex items-center gap-1 pl-1.5 pr-0.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20" data-testid={`${tid}-chip-${a.key}`}>
          <span className="font-semibold">{a.label}:</span>
          <span className="font-mono max-w-[180px] truncate">{describeFilter(a.type, a.value)}</span>
          <Hinted id="shared-colfilter-chip-remove" hint={{ ...SHARED_WIDGET_HINTS["shared-colfilter-chip-remove"], read: `Removes the ${a.label} filter.` }}><button type="button" onClick={() => cf.setFilter(a.key, undefined)} className="hover:bg-primary/20 rounded p-0.5" aria-label={`Remove ${a.label} filter`}>
            <X className="w-2.5 h-2.5" />
          </button></Hinted>
        </span>
      ))}
      <Hinted id="shared-colfilter-clear-all"><button type="button" onClick={cf.clearAll} className="text-muted-foreground hover:text-foreground underline-offset-2 hover:underline" data-testid={`${tid}-clear-all`}>
        Clear all
      </button></Hinted>
    </div>
  );
}
