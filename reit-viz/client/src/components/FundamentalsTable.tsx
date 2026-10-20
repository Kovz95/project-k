/**
 * Data Explorer: the parsed fundamentals of one ticker as the sheet had them —
 * metrics × periods, category / sub-category section rows, units and source —
 * from GET /api/fundamentals/:ticker (docs/fundamentals-parser-plan.md). This
 * is the "did the parser read my workbook right" view; values are formatted
 * with the same catalog units as everywhere else.
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { API_BASE } from "@/lib/queryClient";
import { formatMetricValue } from "@/lib/dataService";
import { hasFundamentals } from "@/lib/fundamentalPeriods";

interface Period { label: string; end: string; reported: string | null; stamp: string | null }
interface Table {
  ticker: string; sheet: string; fiscalYearEndMonth: number; fyeSource: string;
  periods: { Q: Period[]; FY: Period[] };
  values: Record<string, { Q: (number | null)[]; FY: (number | null)[] }>;
  metricMeta: Record<string, { unit: string; unitLabel: string; source: string; category: string; subcategory: string }>;
  order: string[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function FundamentalsTable({ ticker }: { ticker: string }) {
  const [table, setTable] = useState<Table | null>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setTable(null);
    if (!ticker || ticker.includes("/") || ticker.includes("BASKET:")) return;
    // Only ask for a table the mode actually holds (no 404 round-trip per ticker).
    hasFundamentals(ticker)
      .then((has) => (has && !cancelled ? fetch(`${API_BASE || ""}/api/fundamentals/${encodeURIComponent(ticker)}`) : null))
      .then(async (r) => (r && r.ok ? r.text() : ""))
      .then((text) => {
        if (cancelled || !text || /^\s*</.test(text)) return;
        const j = JSON.parse(text);
        if (j && j.periods && j.values) setTable(j as Table);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ticker]);

  const rows = useMemo(() => {
    if (!table) return [];
    const out: ({ kind: "cat" | "sub"; label: string } | { kind: "metric"; name: string })[] = [];
    let cat = "\u0000", sub = "\u0000";
    for (const name of table.order) {
      const m = table.metricMeta[name];
      if (!m) continue;
      if (m.category !== cat) { cat = m.category; sub = "\u0000"; if (cat) out.push({ kind: "cat", label: cat }); }
      if (m.subcategory !== sub) { sub = m.subcategory; if (sub) out.push({ kind: "sub", label: sub }); }
      out.push({ kind: "metric", name });
    }
    return out;
  }, [table]);

  if (!table) return null;
  const q = table.periods.Q, fy = table.periods.FY;
  const cols = q.length + fy.length;

  const exportCsv = () => {
    const head = ["Metric", "Units", "Source", ...q.map((p) => p.label), ...fy.map((p) => p.label)];
    const lines = [head.join(",")];
    for (const name of table.order) {
      const m = table.metricMeta[name];
      const v = table.values[name];
      if (!m || !v) continue;
      const cell = (x: number | null) => (x == null ? "" : String(x));
      lines.push([JSON.stringify(name), m.unitLabel || m.unit, JSON.stringify(m.source || ""), ...v.Q.map(cell), ...v.FY.map(cell)].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${table.ticker}-fundamentals.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const periodTitle = (p: Period) => `ends ${p.end}${p.reported ? ` · reported ${p.reported}` : " · no report date (earnings date or lag)"}`;

  return (
    <div className="rounded-md border border-border mb-2" data-testid="dx-fundamentals">
      <div className="flex items-center gap-2 px-2 py-1 text-[11px]">
        <button className="flex items-center gap-1 font-medium" onClick={() => setOpen((o) => !o)} data-testid="dx-fundamentals-toggle">
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Fundamentals
        </button>
        <span className="text-muted-foreground">
          {table.order.length} metrics · {q.length} quarters + {fy.length} years
          {(q[0] || fy[0]) ? ` · ${(q[0] ?? fy[0]).label} → ${(fy[fy.length - 1] ?? q[q.length - 1]).label}` : ""}
          {" · FYE "}{MONTHS[table.fiscalYearEndMonth - 1]} ({table.fyeSource})
        </span>
        <button className="ml-auto flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={exportCsv} data-testid="dx-fundamentals-csv">
          <Download className="w-3 h-3" /> CSV
        </button>
      </div>
      {open && (
        <div className="max-h-[420px] overflow-auto border-t border-border">
          <table className="text-[11px] whitespace-nowrap">
            <thead className="sticky top-0 bg-muted text-muted-foreground">
              <tr>
                <th className="sticky left-0 bg-muted px-2 py-1 text-left font-medium">Metric</th>
                <th className="px-1.5 py-1 text-left font-medium">Units</th>
                <th className="px-1.5 py-1 text-left font-medium">Source</th>
                {q.map((p) => <th key={"q" + p.label} className="px-1.5 py-1 text-right font-medium" title={periodTitle(p)}>{p.label}</th>)}
                {fy.length > 0 && q.length > 0 && <th className="w-2 border-l border-border" />}
                {fy.map((p) => <th key={"fy" + p.label} className="px-1.5 py-1 text-right font-medium" title={periodTitle(p)}>{p.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                if (r.kind !== "metric") {
                  return r.kind === "cat"
                    ? <tr key={i} className="border-t border-border bg-muted/40"><td colSpan={cols + 4} className="sticky left-0 px-2 py-0.5 font-medium">{r.label}</td></tr>
                    : <tr key={i} className="border-t border-border/50"><td colSpan={cols + 4} className="sticky left-0 px-2 pl-4 py-0.5 italic text-muted-foreground">{r.label}</td></tr>;
                }
                const name = r.name;
                const m = table.metricMeta[name];
                const v = table.values[name];
                // the stored series is per company: "<TICKER> · <row> (Q)"
                const fmt = (x: number | null, cad: "Q" | "FY") => (x == null ? "" : formatMetricValue(x, `${table.ticker} · ${name} (${cad})`));
                return (
                  <tr key={i} className="border-t border-border/40 hover:bg-accent/40" data-testid={`dx-fund-row-${name}`}>
                    <td className="sticky left-0 bg-card px-2 pl-6 py-0.5">{name}</td>
                    <td className="px-1.5 py-0.5 text-muted-foreground">{m.unitLabel || m.unit}</td>
                    <td className="px-1.5 py-0.5 text-muted-foreground">{m.source}</td>
                    {v.Q.map((x, k) => <td key={"q" + k} className="px-1.5 py-0.5 text-right tabular-nums">{fmt(x, "Q")}</td>)}
                    {fy.length > 0 && q.length > 0 && <td className="border-l border-border" />}
                    {v.FY.map((x, k) => <td key={"fy" + k} className="px-1.5 py-0.5 text-right tabular-nums">{fmt(x, "FY")}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
