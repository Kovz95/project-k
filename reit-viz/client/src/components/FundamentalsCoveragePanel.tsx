// Data Management › Fundamentals box 4: coverage of the workbook universe by
// classification level — covered / total per group, each covered name with
// its last print and age (click → tear sheet), the names still missing (copy
// → the batch workbook pipeline, scripts/fundamentals-batch). Counts come from
// the same /api/fundamentals/status companies the status line shows; the
// classification join is client-side (docs/fundamentals-integration-plan.md P9).
import { useMemo, useState } from "react";
import { Copy, FileSpreadsheet } from "lucide-react";
import { useUniverse } from "@/lib/universeContext";
import { useClassTaxonomy, PEER_GROUP_KEYS, type PeerGroupKey } from "@/lib/classLevels";
import { useFundamentalPeriods, latestPrint } from "@/lib/fundamentalPeriods";
import { openTearSheet } from "@/lib/dataExplorerHandoff";

const slug = (s: string) => s.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
const ageDays = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso.slice(0, 10) + "T00:00:00Z");
  return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 86_400_000)) : null;
};
const ageText = (d: number | null): string => (d == null ? "" : d < 45 ? `${d}d ago` : d < 400 ? `${Math.round(d / 30)}mo ago` : `${(d / 365).toFixed(1)}y ago`);

export default function FundamentalsCoveragePanel({ companies }: { companies: Record<string, { lastPeriod: string | null }> }) {
  const { allTickers } = useUniverse();
  const tax = useClassTaxonomy();
  const periods = useFundamentalPeriods();
  const levels = useMemo(() => (PEER_GROUP_KEYS as readonly PeerGroupKey[]).filter((k) => tax.isVisible(k)), [tax]);
  const [level, setLevel] = useState<PeerGroupKey>("subindustry");
  const key: PeerGroupKey = levels.includes(level) ? level : (levels[0] ?? "subindustry");
  const [copied, setCopied] = useState<string | null>(null);

  const covered = useMemo(() => new Set(Object.keys(companies).map((t) => t.toUpperCase())), [companies]);
  const groups = useMemo(() => {
    const by = new Map<string, { name: string; tickers: string[] }>();
    for (const t of allTickers) {
      const g = (t as any)[key] || "(unclassified)";
      const e = by.get(g) ?? { name: g, tickers: [] as string[] };
      e.tickers.push(t.ticker.toUpperCase());
      by.set(g, e);
    }
    return [...by.values()]
      .map((g) => {
        const have = g.tickers.filter((t) => covered.has(t)).sort();
        const missing = g.tickers.filter((t) => !covered.has(t)).sort();
        return { ...g, have, missing, pct: g.tickers.length ? have.length / g.tickers.length : 0 };
      })
      .sort((a, b) => b.pct - a.pct || b.have.length - a.have.length || a.name.localeCompare(b.name));
  }, [allTickers, key, covered]);
  const universeCovered = useMemo(() => allTickers.filter((t) => covered.has(t.ticker.toUpperCase())).length, [allTickers, covered]);
  const offUniverse = useMemo(() => [...covered].filter((t) => !allTickers.some((x) => x.ticker.toUpperCase() === t)).sort(), [allTickers, covered]);
  const complete = groups.filter((g) => g.tickers.length && g.missing.length === 0).length;

  const copy = async (g: { name: string; missing: string[] }) => {
    try { await navigator.clipboard.writeText(g.missing.join(" ")); setCopied(g.name); setTimeout(() => setCopied(null), 1500); } catch { /* no clipboard (headless) */ }
  };

  return (
    <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="fund-coverage">
      <div className="flex items-center gap-1.5 text-xs font-medium flex-wrap">
        <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />
        Coverage of the universe
        <select
          className="ml-1 h-6 text-[11px] bg-background border border-border rounded px-1"
          value={key}
          onChange={(e) => setLevel(e.target.value as PeerGroupKey)}
          data-testid="fund-coverage-level"
          title="Classification level the counts are grouped by"
        >
          {levels.map((k) => <option key={k} value={k}>{tax.label(k)}</option>)}
        </select>
        <span className="ml-auto text-[11px] font-normal text-muted-foreground" data-testid="fund-coverage-summary">
          {universeCovered} of {allTickers.length} names · {complete} of {groups.length} groups complete
          {offUniverse.length ? ` · ${offUniverse.length} uploaded off-universe (${offUniverse.join(", ")})` : ""}
        </span>
      </div>
      {groups.length === 0 ? (
        <div className="text-[11px] text-muted-foreground">No universe loaded.</div>
      ) : (
        <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
          {groups.map((g) => (
            <div key={g.name} className="text-[11px] grid grid-cols-[minmax(0,180px)_56px_1fr] gap-2 items-start" data-testid={`fund-coverage-group-${slug(g.name)}`} data-covered={g.have.length} data-total={g.tickers.length}>
              <div className="truncate" title={g.name}>{g.name}</div>
              <div className="font-mono tabular-nums text-right">
                <span className={g.missing.length === 0 ? "text-emerald-600 dark:text-emerald-400" : g.have.length ? "text-foreground" : "text-muted-foreground"}>{g.have.length}</span>
                <span className="text-muted-foreground"> / {g.tickers.length}</span>
              </div>
              <div className="min-w-0">
                <div className="h-1 rounded bg-muted overflow-hidden mb-0.5"><div className="h-full bg-primary/70" style={{ width: `${Math.round(g.pct * 100)}%` }} /></div>
                <div className="flex flex-wrap gap-1 items-center">
                  {g.have.map((t) => {
                    const lp = latestPrint(periods, t);
                    const age = ageDays(lp?.print);
                    return (
                      <button
                        key={t}
                        type="button"
                        className="px-1 rounded bg-primary/10 text-primary hover:bg-primary/20 font-mono"
                        title={`${t}: last print ${lp?.label ?? companies[t]?.lastPeriod ?? "?"}${lp?.print ? ` on ${lp.print.slice(0, 10)} (${ageText(age)})` : ""} — open the tear sheet`}
                        onClick={() => openTearSheet(t)}
                        data-testid={`fund-coverage-covered-${t}`}
                      >
                        {t}<span className="text-muted-foreground"> {lp?.label ?? companies[t]?.lastPeriod ?? ""}{age != null && age > 120 ? " ⚠" : ""}</span>
                      </button>
                    );
                  })}
                  {g.missing.length > 0 && (
                    <span className="text-muted-foreground font-mono" data-testid={`fund-coverage-missing-${slug(g.name)}`}>
                      {g.missing.join(" ")}
                      <button type="button" className="ml-1 opacity-60 hover:opacity-100 align-middle" onClick={() => copy(g)} title={`Copy the ${g.missing.length} missing ticker(s) — paste into the batch workbook pipeline`} data-testid={`fund-coverage-copy-${slug(g.name)}`}>
                        {copied === g.name ? <span className="text-[10px]">copied</span> : <Copy className="w-3 h-3 inline" />}
                      </button>
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="text-[10px] text-muted-foreground">
        ⚠ = last print older than 120 days. Missing names: build their workbooks with <span className="font-mono">scripts/fundamentals-batch</span> (one manifest per sub-industry, Daloopa values) and upload them above.
      </div>
    </div>
  );
}
