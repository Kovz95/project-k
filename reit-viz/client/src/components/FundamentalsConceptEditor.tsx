/**
 * Data Manager › Fundamentals › "Cross-company concepts" (docs/fundamentals-
 * integration-plan.md, Phase A). For one company at a time: every concept of
 * the vocabulary (shared/fundamentalConcepts) with the row it currently maps
 * to and where that mapping came from (sheet column / heuristic / override),
 * and a dropdown of the company's rows to change it. Saving writes an
 * override on the server (PUT /api/fundamentals/concepts), which rebuilds the
 * catalog; the virtual "Reported · <concept> (Q|FY)" metrics resolve through
 * that map everywhere.
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, Shuffle } from "lucide-react";
import { API_BASE } from "@/lib/queryClient";
import { clearAllCaches } from "@/lib/dataService";
import { useToast } from "@/hooks/use-toast";
import { ColHead } from "@/components/ColHead";
import { loadMetricCatalog, useMetricCatalog } from "@/lib/metricCatalog";
import { CONCEPTS, CONCEPT_GROUPS, type ConceptDef, type ConceptMap } from "@shared/fundamentalConcepts";

interface ConceptsResponse { vocabulary: ConceptDef[]; byTicker: ConceptMap; overrides: Record<string, string | null> }

async function readJson(r: Response): Promise<any> {
  const text = await r.text();
  if (/^\s*</.test(text)) throw new Error(`Server answered with a page, not JSON (HTTP ${r.status})`);
  const j = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

const SOURCE_LABEL: Record<string, string> = { override: "manual", sheet: "sheet", auto: "auto" };
// Survive a remount of the Data Management dialog (a save refreshes the caches
// the dialog reads, which re-renders it): keep the open state and the company.
let lastOpen = false;
let lastTicker = "";
const SOURCE_CLASS: Record<string, string> = {
  override: "bg-amber-500/15 text-amber-300",
  sheet: "bg-sky-500/15 text-sky-300",
  auto: "bg-muted text-muted-foreground",
};

export default function FundamentalsConceptEditor({ companies }: { companies: string[] }) {
  const { toast } = useToast();
  const catalog = useMetricCatalog();
  const [data, setData] = useState<ConceptsResponse | null>(null);
  const [ticker, setTickerState] = useState<string>(lastTicker);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [open, setOpenState] = useState(lastOpen);
  const setTicker = (t: string) => { lastTicker = t; setTickerState(t); };
  const setOpen = (fn: (o: boolean) => boolean) => setOpenState((o) => { const n = fn(o); lastOpen = n; return n; });
  const [onlyMapped, setOnlyMapped] = useState(false);

  const load = async () => {
    try { setData(await readJson(await fetch(`${API_BASE || ""}/api/fundamentals/concepts`))); } catch { setData(null); }
  };
  useEffect(() => { void load(); }, [companies.join(","), catalog?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!ticker || !companies.includes(ticker)) setTicker(companies[0] ?? ""); }, [companies, ticker]);

  // The company's rows in sheet order (from the catalog: one entry per row × cadence).
  const rows = useMemo(() => {
    if (!catalog || !ticker) return [] as { row: string; unit: string; category: string; subcategory: string }[];
    const seen = new Set<string>();
    return Object.values(catalog.metrics)
      .filter((e) => e.ticker === ticker)
      .sort((a, b) => a.order - b.order)
      .filter((e) => (seen.has(e.row) ? false : (seen.add(e.row), true)))
      .map((e) => ({ row: e.row, unit: e.unitLabel || e.unit, category: e.category, subcategory: e.subcategory }));
  }, [catalog, ticker]);

  const map = data?.byTicker?.[ticker] ?? {};
  const mappedCount = Object.keys(map).length;

  const save = async (concept: ConceptDef, row: string | "" | "__none__") => {
    if (!ticker) return;
    setBusyRow(concept.id);
    try {
      let body: { ticker: string; row: string; concept: string | null | "auto" };
      if (row === "") {
        // back to automatic: clear the override of the currently mapped row (if it is manual)
        const cur = map[concept.id];
        if (!cur || cur.source !== "override") { setBusyRow(null); return; }
        body = { ticker, row: cur.row, concept: "auto" };
      } else if (row === "__none__") {
        // exclude the currently mapped row from every concept
        const cur = map[concept.id];
        if (!cur) { setBusyRow(null); return; }
        body = { ticker, row: cur.row, concept: null };
      } else {
        body = { ticker, row, concept: concept.id };
      }
      const j = await readJson(await fetch(`${API_BASE || ""}/api/fundamentals/concepts`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      setData((d) => (d ? { ...d, byTicker: j.byTicker, overrides: j.overrides } : d));
      // The concept map lives in the catalog and the aliased raw records: drop
      // those caches and reload the catalog (ticker lists are unchanged, so no
      // query invalidation — that would re-render the whole dialog).
      clearAllCaches();
      await loadMetricCatalog(true);
      toast({ title: `${ticker}: ${concept.label} → ${body.concept === null ? "no row" : body.concept === "auto" ? "automatic" : row}` });
    } catch (e: any) {
      toast({ title: "Could not save the mapping", description: e?.message ?? String(e), variant: "destructive" });
    } finally { setBusyRow(null); }
  };

  if (!companies.length) return null;

  return (
    <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="fund-concepts">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <Shuffle className="w-3.5 h-3.5 text-muted-foreground" />
        <button type="button" className="hover:underline" onClick={() => setOpen((o) => !o)} data-testid="fund-concepts-toggle">
          Cross-company concepts {open ? "▾" : "▸"}
        </button>
        <span className="ml-auto text-[11px] font-normal text-muted-foreground" data-testid="fund-concepts-summary">
          {ticker ? `${ticker}: ${mappedCount} of ${CONCEPTS.length} concepts mapped` : ""}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground leading-snug">
        Which row of each company is <em>the</em> FFO per share, occupancy, net debt… so one metric — <span className="font-mono">Reported · FFO per share (Q)</span> —
        ranks, screens and charts every covered company on the same thing. Mapped automatically from the row names (or the sheet's Concept column); fix any here.
      </p>
      {open && (
        <>
          <div className="flex items-center gap-2 text-[11px]">
            <label className="text-muted-foreground">Company</label>
            <select className="h-7 rounded border border-border bg-card px-2 text-[11px]" value={ticker} onChange={(e) => setTicker(e.target.value)} data-testid="fund-concept-company">
              {companies.map((t) => <option key={t} value={t}>{t}{data?.byTicker?.[t] ? ` (${Object.keys(data.byTicker[t]).length})` : ""}</option>)}
            </select>
            <label className="ml-auto flex items-center gap-1 text-muted-foreground cursor-pointer select-none">
              <input type="checkbox" className="h-3 w-3 accent-primary" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} data-testid="fund-concepts-only-mapped" />
              mapped only
            </label>
          </div>
          <div className="rounded border border-border overflow-auto max-h-[360px]">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
                <tr>
                  <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Concept" col="concept" hintId="fund-concepts-col-concept"
                    hint={{ does: "Cross-company line (e.g. same-store NOI growth) that peers are compared on; the unit is in brackets. Hover a concept for its definition." }} /></th>
                  <th className="px-1.5 py-1 text-left font-medium"><ColHead label={`Line item of ${ticker}`} col="row" hintId="fund-concepts-col-row"
                    hint={{ does: `The row on ${ticker}'s fundamentals sheet that stands for this concept. Pick one to override; pick automatic to clear your choice.` }} /></th>
                  <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Mapped by" col="source" hintId="fund-concepts-col-source"
                    hint={{ does: "How the row was chosen: manual (your pick), sheet (a concept tag in the workbook) or auto (name match)." }} /></th>
                </tr>
              </thead>
              <tbody>
                {CONCEPT_GROUPS.map((group) => {
                  const defs = CONCEPTS.filter((c) => c.group === group && (!onlyMapped || map[c.id]));
                  if (!defs.length) return null;
                  return [
                    <tr key={`g:${group}`} className="border-t border-border bg-muted/40"><td colSpan={3} className="px-1.5 py-0.5 font-medium">{group}</td></tr>,
                    ...defs.map((c) => {
                      const cur = map[c.id];
                      const unitOk = (u: string) => true || u; // every row is offered; the unit hint is in the label
                      return (
                        <tr key={c.id} className="border-t border-border/40" data-testid={`fund-concept-${c.id}`}>
                          <td className="px-1.5 py-0.5 whitespace-nowrap" title={c.hint ?? ""}>
                            {c.label}
                            <span className="ml-1 text-muted-foreground">({c.units[0] === "usd_m" ? "$m" : c.units[0] === "usd" ? "$" : c.units[0] === "pct" ? "%" : c.units[0] === "mult" ? "x" : c.units[0] === "shares_m" ? "sh (m)" : c.units[0]})</span>
                          </td>
                          <td className="px-1.5 py-0.5">
                            <select
                              className="h-6 w-full max-w-[360px] rounded border border-border bg-card px-1 text-[11px]"
                              value={cur?.row ?? ""}
                              disabled={busyRow === c.id}
                              onChange={(e) => void save(c, e.target.value as any)}
                              data-testid={`fund-concept-select-${c.id}`}
                            >
                              <option value="">{cur ? "— automatic (clear manual pick) —" : "— not mapped —"}</option>
                              {cur && <option value="__none__">— no row (exclude the current one) —</option>}
                              {rows.filter((r) => unitOk(r.unit)).map((r) => (
                                <option key={r.row} value={r.row}>{r.row} · {r.unit}{r.category ? ` · ${r.category}${r.subcategory ? ` › ${r.subcategory}` : ""}` : ""}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1.5 py-0.5 whitespace-nowrap">
                            {busyRow === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : cur ? (
                              <span className={`px-1 rounded ${SOURCE_CLASS[cur.source] ?? ""}`} data-testid={`fund-concept-source-${c.id}`}>{SOURCE_LABEL[cur.source] ?? cur.source}</span>
                            ) : <span className="text-muted-foreground dark:text-muted-foreground/60">—</span>}
                          </td>
                        </tr>
                      );
                    }),
                  ];
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
