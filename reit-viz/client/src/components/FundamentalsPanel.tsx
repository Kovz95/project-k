/**
 * Data Manager: upload a fundamentals workbook (docs/fundamentals-parser-plan.md).
 *
 * Preview first (the server parses into a temp dir and writes nothing): the
 * company sheets it found with their fiscal year ends (overridable), the
 * category › sub-category › metric tree with units and sources, warnings,
 * skipped sheets. Apply stores the tables in the SHARED store and projects
 * them onto both modes' daily axes — a fundamentals workbook is
 * vendor-neutral, so the upload mode does not matter. Server:
 * server/fundamentals/routes.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileSpreadsheet, Loader2, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUpload } from "@/lib/uploadContext";
import { clearAllCaches } from "@/lib/dataService";
import { DATA_MODES, DATA_MODE_LABEL, type DataMode } from "@/lib/dataMode";
import { useShowTransforms, setShowTransforms, type MetricCatalog } from "@/lib/metricCatalog";

interface PreviewTicker {
  ticker: string; sheet: string; quarters: number; years: number;
  firstPeriod: string | null; lastPeriod: string | null; metrics: number;
  reportDates: "row" | "none"; fiscalYearEndMonth: number; fyeSource: string; layout: string;
}
interface Preview {
  ok: boolean; layout: string; tickers: PreviewTicker[]; catalog: MetricCatalog;
  skippedSheets: { sheet: string; reason: string }[]; conflicts: any[];
  duplicates: { ticker: string; name: string; key: string }[]; warnings: string[];
  dataMode: DataMode; tempPath: string; workbookName: string; fileSize: number; waitingForMarketData: string[];
  waitingByMode?: Record<DataMode, string[]>;
}
interface ModeProjection { projectedTickers: number; projectedAt: string | null; waitingForMarketData: string[] }
interface UploadRecord { workbook: string; uploadedAt: string; mergeMode: string; fileSize: number; tickers: string[]; metrics: number; firstPeriod: string | null; lastPeriod: string | null }
interface CompanyRecord { workbook: string; uploadedAt: string; metrics: number; quarters: number; years: number; firstPeriod: string | null; lastPeriod: string | null; fiscalYearEndMonth: number; fyeSource: string }
interface Status extends ModeProjection {
  dataMode: DataMode; tickers: number; metrics: number; categories: number;
  firstPeriod: string | null; lastPeriod: string | null;
  lastUpload: UploadRecord | null;
  uploads?: UploadRecord[];
  companies?: Record<string, CompanyRecord>;
  modes?: Record<DataMode, ModeProjection>;
}

const fmtWhen = (iso: string) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** What has been uploaded: the upload log and, per company, where it came from. */
function UploadedWorkbooks({ status }: { status: Status }) {
  const [open, setOpen] = useState(false);
  const uploads = status.uploads ?? [];
  const companies = Object.entries(status.companies ?? {}).sort((a, b) => a[0].localeCompare(b[0]));
  if (!uploads.length && !companies.length) return null;
  return (
    <div className="text-[11px]" data-testid="fund-workbooks">
      <button className="flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => setOpen((o) => !o)} data-testid="fund-workbooks-toggle">
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        Uploaded fundamentals workbooks ({new Set(companies.map(([, c]) => c.workbook)).size} in use · {companies.length} companies)
      </button>
      {open && (
        <div className="mt-1 space-y-2">
          <div className="rounded border border-border overflow-auto max-h-48">
            <table className="w-full">
              <thead className="sticky top-0 bg-muted text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1 text-left font-medium">Company</th>
                  <th className="px-1.5 py-1 text-left font-medium">From workbook</th>
                  <th className="px-1.5 py-1 text-left font-medium">Uploaded</th>
                  <th className="px-1.5 py-1 text-right font-medium">Series</th>
                  <th className="px-1.5 py-1 text-left font-medium">Periods</th>
                  <th className="px-1.5 py-1 text-left font-medium">FYE</th>
                </tr>
              </thead>
              <tbody>
                {companies.map(([t, c]) => (
                  <tr key={t} className="border-t border-border/50" data-testid={`fund-company-${t}`}>
                    <td className="px-1.5 py-0.5 font-mono">{t}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{c.workbook}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap text-muted-foreground">{fmtWhen(c.uploadedAt)}</td>
                    <td className="px-1.5 py-0.5 text-right tabular-nums">{c.metrics}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{c.firstPeriod} → {c.lastPeriod} <span className="text-muted-foreground">({c.quarters}Q + {c.years}FY)</span></td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{MONTHS[c.fiscalYearEndMonth - 1]} <span className="text-muted-foreground">({c.fyeSource})</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="text-[11px]">
            <summary className="cursor-pointer text-muted-foreground">Upload history ({uploads.length})</summary>
            <div className="mt-1 rounded border border-border overflow-auto max-h-40">
              <table className="w-full">
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr>
                    <th className="px-1.5 py-1 text-left font-medium">Workbook</th>
                    <th className="px-1.5 py-1 text-left font-medium">Uploaded</th>
                    <th className="px-1.5 py-1 text-left font-medium">Mode</th>
                    <th className="px-1.5 py-1 text-left font-medium">Companies</th>
                    <th className="px-1.5 py-1 text-right font-medium">Series</th>
                    <th className="px-1.5 py-1 text-left font-medium">Periods</th>
                    <th className="px-1.5 py-1 text-right font-medium">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {uploads.map((u, i) => (
                    <tr key={i} className="border-t border-border/50" data-testid={`fund-upload-${i}`}>
                      <td className="px-1.5 py-0.5 whitespace-nowrap">{u.workbook}</td>
                      <td className="px-1.5 py-0.5 whitespace-nowrap text-muted-foreground">{fmtWhen(u.uploadedAt)}</td>
                      <td className="px-1.5 py-0.5">{u.mergeMode}</td>
                      <td className="px-1.5 py-0.5 font-mono">{u.tickers.join(", ")}</td>
                      <td className="px-1.5 py-0.5 text-right tabular-nums">{u.metrics}</td>
                      <td className="px-1.5 py-0.5 whitespace-nowrap">{u.firstPeriod} → {u.lastPeriod}</td>
                      <td className="px-1.5 py-0.5 text-right tabular-nums text-muted-foreground">{fmtBytes(u.fileSize)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

async function readJson(r: Response): Promise<any> {
  const text = await r.text();
  if (/^\s*</.test(text)) throw new Error(`Server answered with a page, not JSON (HTTP ${r.status})`);
  const j = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

function CatalogTree({ catalog }: { catalog: MetricCatalog }) {
  const [open, setOpen] = useState(true);
  // company → category → sub-category → rows (one row per metric; "(Q)" and "(FY)" collapse)
  const tree = useMemo(() => {
    const byTicker = new Map<string, Map<string, Map<string, { name: string; unit: string; source: string; cadences: string[] }[]>>>();
    const entries = Object.entries(catalog.metrics).sort((a, b) => a[1].order - b[1].order);
    for (const [, e] of entries) {
      const ticker = e.ticker ?? "";
      if (!byTicker.has(ticker)) byTicker.set(ticker, new Map());
      const byCat = byTicker.get(ticker)!;
      const cat = e.category || "(top level)";
      if (!byCat.has(cat)) byCat.set(cat, new Map());
      const subs = byCat.get(cat)!;
      if (!subs.has(e.subcategory)) subs.set(e.subcategory, []);
      const rows = subs.get(e.subcategory)!;
      const row = e.row ?? e.base;
      const existing = rows.find((r) => r.name === row);
      if (existing) existing.cadences.push(e.cadence);
      else rows.push({ name: row, unit: e.unitLabel || e.unit, source: e.source, cadences: [e.cadence] });
    }
    return byTicker;
  }, [catalog]);
  return (
    <div className="text-[11px]" data-testid="fund-preview-tree">
      <button className="flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        Companies, categories and metrics ({Object.keys(catalog.metrics).length} series)
      </button>
      {open && (
        <div className="mt-1 max-h-72 overflow-auto rounded border border-border px-2 py-1 space-y-1.5">
          {[...tree.entries()].map(([ticker, byCat]) => (
            <div key={ticker} data-testid={`fund-tree-ticker-${ticker}`}>
              <div className="font-mono font-semibold">{ticker}</div>
              {[...byCat.entries()].map(([cat, subs]) => (
                <div key={cat} className="pl-3" data-testid={`fund-tree-cat-${ticker}-${cat}`}>
                  <div className="font-medium">{cat}</div>
                  {[...subs.entries()].map(([sub, rows]) => (
                    <div key={sub || "_"} className="pl-3">
                      {sub && <div className="italic text-muted-foreground">{sub}</div>}
                      <div className={sub ? "pl-3" : ""}>
                        {rows.map((r) => (
                          <div key={r.name} className="flex gap-2 whitespace-nowrap" data-testid={`fund-tree-metric-${ticker}-${r.name}`}>
                            <span>{r.name}</span>
                            <span className="text-muted-foreground">{r.unit}</span>
                            {r.source && <span className="text-muted-foreground/70">[{r.source}]</span>}
                            <span className="text-muted-foreground/70 ml-auto">{r.cadences.join(" + ")}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function FundamentalsPanel({ onApplied }: { onApplied?: () => void }) {
  const { toast } = useToast();
  const { activeJob } = useUpload();
  const marketBusy = activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error";

  const [status, setStatus] = useState<Status | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mergeMode, setMergeMode] = useState<"merge" | "replace">("merge");
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<"preview" | "apply" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const showTransforms = useShowTransforms();

  const loadStatus = useCallback(async () => {
    try {
      const j = await readJson(await fetch(`${API_BASE || ""}/api/fundamentals/status`));
      setStatus(j);
    } catch { setStatus(null); }
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus, result]);

  const onFile = async (file: File | null) => {
    if (!file) return;
    setError(null); setResult(null); setPreview(null); setOverrides({});
    setBusy("preview");
    try {
      const fd = new FormData();
      fd.append("workbook", file, file.name);
      const j: Preview = await readJson(await fetch(`${API_BASE || ""}/api/data/fundamentals/preview`, { method: "POST", body: fd }));
      setPreview(j);
      if (!j.tickers.length) setError("No company sheets found: the workbook needs one sheet per ticker with period labels (1Q24, FY24) from column D.");
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const doApply = async () => {
    if (!preview) return;
    setBusy("apply"); setError(null);
    try {
      const j = await readJson(await fetch(`${API_BASE || ""}/api/data/fundamentals/apply`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tempPath: preview.tempPath, mergeMode, fyeOverrides: overrides, workbookName: preview.workbookName, fileSize: preview.fileSize }),
      }));
      setResult(j); setPreview(null);
      clearAllCaches();
      queryClient.invalidateQueries();
      onApplied?.();
      toast({
        title: `Fundamentals applied (${j.tickers.length} names, ${j.metrics} series)`,
        description: "Available in both Bloomberg and FactSet; pickers and charts pick them up on the next load.",
      });
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally { setBusy(null); }
  };

  const doRemove = async () => {
    if (!window.confirm("Remove every parsed fundamental (from both Bloomberg and FactSet)? Market data is untouched.")) return;
    setBusy("remove"); setError(null);
    try {
      const j = await readJson(await fetch(`${API_BASE || ""}/api/data/fundamentals`, { method: "DELETE" }));
      setResult(j); setPreview(null);
      clearAllCaches();
      queryClient.invalidateQueries();
      onApplied?.();
      toast({ title: `Removed fundamentals for ${j.removedTickers} names` });
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally { setBusy(null); }
  };

  const cancelPreview = () => { setPreview(null); setOverrides({}); setError(null); };

  return (
    <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="fundamentals-panel">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />
        Fundamentals workbook
        <span className="ml-auto text-[11px] font-normal text-muted-foreground" data-testid="fund-status-line">
          {status
            ? status.tickers
              ? `${status.tickers} names · ${status.metrics} series · ${status.firstPeriod ?? "?"} → ${status.lastPeriod ?? "?"}`
                + (status.modes
                  ? " · " + DATA_MODES.map((m) => `${DATA_MODE_LABEL[m]} ${status.modes![m].projectedTickers}` + (status.modes![m].waitingForMarketData.length ? ` (+${status.modes![m].waitingForMarketData.length} waiting)` : "")).join(", ")
                  : "")
              : "no fundamentals yet"
            : ""}
        </span>
      </div>
      <div className="text-[11px] text-muted-foreground leading-relaxed">
        One sheet per company: metric names in column A (category rows un-indented, sub-category rows indented), units in B,
        source in C, quarters then fiscal years from column D (<code>1Q24 … FY24</code>), a <code>Report date</code> row and a
        <code> Fiscal year end</code> cell. The upload is shared by Bloomberg and FactSet: values land on their report dates
        in both datasets, for every name that has market data there; every series then gets QoQ / YoY / 2Y transforms in
        % / Δpts / Δbps.
      </div>

      {status && status.tickers > 0 && <UploadedWorkbooks status={status} />}

      <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none" title="Pickers on other pages re-group when they next open">
        <input type="checkbox" className="h-3 w-3 accent-primary" checked={showTransforms} onChange={(e) => setShowTransforms(e.target.checked)} data-testid="fund-show-transforms" />
        List QoQ / YoY / 2Y transforms (%, Δpts, Δbps) under every fundamental in all metric pickers
      </label>

      {!preview && (
        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xlsb" className="hidden" data-testid="fund-file-input"
            onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
          <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={busy != null || marketBusy}
            onClick={() => fileRef.current?.click()} data-testid="fund-upload-btn">
            {busy === "preview" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {busy === "preview" ? "Reading workbook…" : "Preview workbook"}
          </Button>
          {status?.tickers ? (
            <Button size="sm" variant="ghost" className="h-7 text-xs gap-1 text-destructive" disabled={busy != null || marketBusy}
              onClick={doRemove} data-testid="fund-remove-btn">
              {busy === "remove" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              Remove fundamentals
            </Button>
          ) : null}
          {marketBusy && <span className="text-[11px] text-muted-foreground">Wait for the market-data upload to finish.</span>}
        </div>
      )}

      {error && <div className="text-[11px] text-destructive" data-testid="fund-error">{error}</div>}

      {preview && preview.tickers.length > 0 && (
        <div className="space-y-2" data-testid="fund-preview">
          <div className="text-[11px]">
            <strong>{preview.workbookName}</strong> — {preview.tickers.length} companies, {Object.keys(preview.catalog.metrics).length} series,
            layout {preview.layout === "QQQQ QQQQ YY" ? "quarters then years" : <span className="text-amber-400">unusual column order</span>}.
            {DATA_MODES.map((m) => {
              const w = preview.waitingByMode?.[m] ?? [];
              return w.length ? (
                <span key={m} className="text-amber-400"> {DATA_MODE_LABEL[m]}: {w.length} name(s) without market data ({w.slice(0, 8).join(", ")}{w.length > 8 ? ", …" : ""}) — stored, charted there once their prices arrive.</span>
              ) : null;
            })}
          </div>
          <div className="max-h-48 overflow-auto rounded border border-border">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 bg-muted text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1 text-left font-medium">Ticker</th>
                  <th className="px-1.5 py-1 text-left font-medium">Sheet</th>
                  <th className="px-1.5 py-1 text-right font-medium">Qtrs</th>
                  <th className="px-1.5 py-1 text-right font-medium">Yrs</th>
                  <th className="px-1.5 py-1 text-left font-medium">Periods</th>
                  <th className="px-1.5 py-1 text-right font-medium">Metrics</th>
                  <th className="px-1.5 py-1 text-left font-medium" title="Where each value is dated from">Report dates</th>
                  <th className="px-1.5 py-1 text-left font-medium" title="Fiscal year end month and how it was found; change it here if wrong">FYE</th>
                </tr>
              </thead>
              <tbody>
                {preview.tickers.map((t) => (
                  <tr key={t.ticker} className="border-t border-border/50" data-testid={`fund-preview-row-${t.ticker}`}>
                    <td className="px-1.5 py-0.5 font-mono">{t.ticker}</td>
                    <td className="px-1.5 py-0.5 text-muted-foreground">{t.sheet}</td>
                    <td className="px-1.5 py-0.5 text-right tabular-nums">{t.quarters}</td>
                    <td className="px-1.5 py-0.5 text-right tabular-nums">{t.years}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{t.firstPeriod} → {t.lastPeriod}</td>
                    <td className="px-1.5 py-0.5 text-right tabular-nums">{t.metrics}</td>
                    <td className={`px-1.5 py-0.5 ${t.reportDates === "row" ? "" : "text-amber-400"}`}>{t.reportDates === "row" ? "sheet row" : "earnings dates / lag"}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">
                      <select
                        className="h-5 rounded border border-border bg-card px-1 text-[10px]"
                        value={overrides[t.ticker] ?? t.fiscalYearEndMonth}
                        onChange={(e) => setOverrides((o) => ({ ...o, [t.ticker]: parseInt(e.target.value, 10) }))}
                        data-testid={`fund-fye-${t.ticker}`}
                      >
                        {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                      </select>
                      <span className={`ml-1 text-[10px] ${overrides[t.ticker] && overrides[t.ticker] !== t.fiscalYearEndMonth ? "text-primary" : "text-muted-foreground"}`}>
                        {overrides[t.ticker] && overrides[t.ticker] !== t.fiscalYearEndMonth ? "override" : t.fyeSource}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.warnings.length > 0 && (
            <details className="text-[11px]" open data-testid="fund-preview-warnings">
              <summary className="cursor-pointer text-amber-400">{preview.warnings.length} warning(s)</summary>
              <ul className="mt-1 pl-4 list-disc text-muted-foreground">{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </details>
          )}
          {(preview.skippedSheets.length > 0 || preview.duplicates.length > 0 || preview.conflicts.length > 0) && (
            <details className="text-[11px]">
              <summary className="cursor-pointer text-muted-foreground">
                {preview.skippedSheets.length} skipped sheet(s), {preview.duplicates.length} duplicate name(s), {preview.conflicts.length} unit conflict(s)
              </summary>
              <ul className="mt-1 pl-4 list-disc text-muted-foreground">
                {preview.skippedSheets.map((s) => <li key={s.sheet}>{s.sheet}: {s.reason}</li>)}
                {preview.duplicates.map((d) => <li key={d.ticker + d.key}>{d.ticker}: "{d.name}" twice → stored as "{d.key}"</li>)}
                {preview.conflicts.map((c, i) => <li key={i}>{c.ticker}: {c.metric} unit {c.unit} vs catalog {c.catalogUnit}</li>)}
              </ul>
            </details>
          )}
          <CatalogTree catalog={preview.catalog} />
          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-border overflow-hidden text-[11px]">
              {(["merge", "replace"] as const).map((m) => (
                <button key={m} className={`px-2 py-1 ${mergeMode === m ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                  onClick={() => setMergeMode(m)} data-testid={`fund-merge-${m}`}
                  title={m === "merge" ? "Overwrite the same periods, add new periods and metrics, keep everything else" : "Drop every stored fundamental first"}>
                  {m === "merge" ? "Merge" : "Replace fundamentals"}
                </button>
              ))}
            </div>
            <Button size="sm" className="h-7 text-xs gap-1" disabled={busy != null || marketBusy} onClick={doApply} data-testid="fund-apply-btn">
              {busy === "apply" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              Apply (both modes)
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy != null} onClick={cancelPreview} data-testid="fund-cancel-btn">Cancel</Button>
          </div>
        </div>
      )}

      {result && (
        <div className="text-[11px] text-muted-foreground" data-testid="fund-result">
          {result.removedTickers != null
            ? `Removed ${result.removedTickers} names / ${result.removedMetrics} series.`
            : <>
                Applied {result.tickers?.length} names ({result.mergeMode}); {result.metrics} series in the catalog.
                {DATA_MODES.map((m) => {
                  const p = result.projectionByMode?.[m] ?? (m === result.dataMode ? result.projection : null);
                  if (!p) return null;
                  return <span key={m}> {DATA_MODE_LABEL[m]}: {p.seriesWritten} series / {p.points} points onto {p.tickersProjected} names
                    (by report date {p.stampedBy.row}, earnings date {p.stampedBy.earnings}, lag {p.stampedBy.lag}
                    {p.skippedPreHistory ? `; ${p.skippedPreHistory} before the axis` : ""}{p.skippedFuture ? `; ${p.skippedFuture} after the last date` : ""})
                    {p.waitingForMarketData?.length ? `, ${p.waitingForMarketData.length} waiting for market data` : ""}.</span>;
                })}
                {result.overridden?.length ? ` FYE overridden for ${result.overridden.join(", ")}.` : ""}
              </>}
        </div>
      )}
    </div>
  );
}
