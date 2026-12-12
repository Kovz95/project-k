/**
 * Data Manager › Fundamentals (docs/fundamentals-parser-plan.md): two boxes.
 *
 *  1. Upload — pick one or MORE fundamentals workbooks; they go to a background
 *     job (lib/uploadContext startFundamentalsUpload → server/fundamentals/routes.ts
 *     job routes) that parses + applies each and projects both modes once, so
 *     closing Data Management or navigating does not stop it. "Review first"
 *     keeps the old single-file preview (fiscal year ends, warnings) → apply path.
 *  2. Uploaded workbooks — a dropdown of every workbook in use; pick one to see
 *     the companies that came from it and its upload history.
 *
 * The store is SHARED by Bloomberg and FactSet (a fundamentals workbook is
 * vendor-neutral): one apply projects onto both modes' daily axes.
 */
import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { useExpandedSync } from "@/lib/usePersistedExpanded";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, FileSpreadsheet, Loader2, Trash2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { API_BASE, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUpload, type FundamentalsJob } from "@/lib/uploadContext";
import { clearAllCaches } from "@/lib/dataService";
import { DATA_MODES, DATA_MODE_LABEL, type DataMode } from "@/lib/dataMode";
import { useShowTransforms, setShowTransforms, type MetricCatalog } from "@/lib/metricCatalog";
import FundamentalsConceptEditor from "@/components/FundamentalsConceptEditor";
import FundamentalsCoveragePanel from "@/components/FundamentalsCoveragePanel";
import { ColHead } from "@/components/ColHead";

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

const fmtBytes = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const REVIEW_FIRST_KEY = "reit-viz:fundamentals:review-first";

/** Hover definitions for the three tables' headers (docs/plain-english-headers-plan.md §G10). */
const FH = {
  lineItems: { does: "Number of metric rows (line items) stored for this company from the workbook." },
  lineItemsUpload: { does: "Number of metric rows (line items) the upload stored, across all its companies." },
  periodRange: { does: "First → last fiscal period found, with the count of quarters (Q) and fiscal years (FY)." },
  periodRangeUpload: { does: "First → last fiscal period across all the upload's companies." },
  fyEnd: { does: "Fiscal-year-end month and how it was found: cell (the sheet's Fiscal year end cell), report dates or earnings (inferred), default (Dec, nothing found) or override (set by you)." },
  fyEndPreview: { does: "Fiscal-year-end month and how it was found: cell (the sheet's Fiscal year end cell), report dates or earnings (inferred), or default (Dec). Change it here if it is wrong; the label then says override." },
  mergeMode: { does: "How the upload combined with data already stored: merge (overwrite the same periods, add new ones, keep everything else) or replace (drop stored fundamentals first)." },
  quarters: { does: "Quarterly periods found on the company's sheet." },
  years: { does: "Fiscal-year (annual) periods found on the company's sheet." },
  reportDates: { does: "Where each value is dated from: the sheet's report-date row, or (amber) earnings dates / a reporting lag when the sheet has none." },
  fileSize: { does: "Size of the uploaded workbook file." },
} as const;

/** Box 2: every workbook in use, as a dropdown; the companies from the picked one + its upload history. */
function UploadedWorkbooks({ status }: { status: Status | null }) {
  const tv = useTimeView();
  const uploads = status?.uploads ?? [];
  const companies = useMemo(() => Object.entries(status?.companies ?? {}).sort((a, b) => a[0].localeCompare(b[0])), [status]);
  // Workbooks in use (a company's current source) first, then history-only ones.
  const workbooks = useMemo(() => {
    const inUse = new Map<string, number>();
    for (const [, c] of companies) inUse.set(c.workbook, (inUse.get(c.workbook) ?? 0) + 1);
    const names = [...inUse.keys()].sort((a, b) => a.localeCompare(b));
    for (const u of uploads) if (!inUse.has(u.workbook) && !names.includes(u.workbook)) names.push(u.workbook);
    return names.map((name) => ({ name, companies: inUse.get(name) ?? 0, uploads: uploads.filter((u) => u.workbook === name).length }));
  }, [companies, uploads]);
  const [selected, setSelected] = useState<string>("");
  useEffect(() => { if (selected && !workbooks.some((w) => w.name === selected)) setSelected(""); }, [workbooks, selected]);
  const shownCompanies = selected ? companies.filter(([, c]) => c.workbook === selected) : companies;
  const shownUploads = selected ? uploads.filter((u) => u.workbook === selected) : uploads;
  const [historyOpen, setHistoryOpen] = useState(false);

  return (
    <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="fund-workbooks">
      <div className="flex items-center gap-1.5 text-xs font-medium">
        <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />
        Uploaded fundamentals workbooks
        <span className="ml-auto text-[11px] font-normal text-muted-foreground" data-testid="fund-workbooks-summary">
          {workbooks.filter((w) => w.companies > 0).length} in use · {companies.length} companies
        </span>
      </div>
      {workbooks.length === 0 ? (
        <div className="text-[11px] text-muted-foreground" data-testid="fund-workbooks-empty">Nothing uploaded yet.</div>
      ) : (
        <>
          <select
            className="h-7 w-full rounded border border-border bg-card px-2 text-[11px]"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            data-testid="fund-workbook-select"
          >
            <option value="">All workbooks ({workbooks.length})</option>
            {workbooks.map((w) => (
              <option key={w.name} value={w.name} data-testid={`fund-workbook-option-${w.name}`}>
                {w.name} — {w.companies ? `${w.companies} compan${w.companies === 1 ? "y" : "ies"}` : "no longer in use"}{w.uploads > 1 ? ` · uploaded ${w.uploads}×` : ""}
              </option>
            ))}
          </select>
          <div className="rounded border border-border overflow-auto max-h-48">
            <table className="w-full text-[11px]">
              <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
                <tr>
                  <th className="px-1.5 py-1 text-left font-medium">Company</th>
                  {!selected && <th className="px-1.5 py-1 text-left font-medium">From workbook</th>}
                  <th className="px-1.5 py-1 text-left font-medium">Uploaded</th>
                  <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Line items" col="items" align="right" hintId="fund-company-col-items" hint={FH.lineItems} /></th>
                  <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Period range" col="periods" hintId="fund-company-col-periods" hint={FH.periodRange} /></th>
                  <th className="px-1.5 py-1 text-left font-medium"><ColHead label="FY end" col="fye" hintId="fund-company-col-fye" hint={FH.fyEnd} /></th>
                </tr>
              </thead>
              <tbody>
                {shownCompanies.length === 0 && (
                  <tr><td colSpan={6} className="px-1.5 py-2 text-center text-muted-foreground">No company currently comes from this workbook (a later upload replaced them).</td></tr>
                )}
                {shownCompanies.map(([t, c]) => (
                  <tr key={t} className="border-t border-border/50" data-testid={`fund-company-${t}`}>
                    <td className="px-1.5 py-0.5 font-mono">{t}</td>
                    {!selected && <td className="px-1.5 py-0.5 whitespace-nowrap">{c.workbook}</td>}
                    <td className="px-1.5 py-0.5 whitespace-nowrap text-muted-foreground">{c.uploadedAt ? formatMoment(c.uploadedAt, tv) : ""}</td>
                    <td className="px-1.5 py-0.5 text-right tabular-nums">{c.metrics}</td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{c.firstPeriod} → {c.lastPeriod} <span className="text-muted-foreground">({c.quarters}Q + {c.years}FY)</span></td>
                    <td className="px-1.5 py-0.5 whitespace-nowrap">{MONTHS[c.fiscalYearEndMonth - 1]} <span className="text-muted-foreground">({c.fyeSource})</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setHistoryOpen((o) => !o)} data-testid="fund-workbooks-toggle">
            {historyOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Upload history ({shownUploads.length})
          </button>
          {historyOpen && (
            <div className="rounded border border-border overflow-auto max-h-40">
              <table className="w-full text-[11px]">
                <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
                  <tr>
                    <th className="px-1.5 py-1 text-left font-medium">Workbook</th>
                    <th className="px-1.5 py-1 text-left font-medium">Uploaded</th>
                    <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Merge mode" col="mode" hintId="fund-upload-col-mode" hint={FH.mergeMode} /></th>
                    <th className="px-1.5 py-1 text-left font-medium">Companies</th>
                    <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Line items" col="items" align="right" hintId="fund-upload-col-items" hint={FH.lineItemsUpload} /></th>
                    <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Period range" col="periods" hintId="fund-upload-col-periods" hint={FH.periodRangeUpload} /></th>
                    <th className="px-1.5 py-1 text-right font-medium"><ColHead label="File size" col="size" align="right" hintId="fund-upload-col-size" hint={FH.fileSize} /></th>
                  </tr>
                </thead>
                <tbody>
                  {shownUploads.map((u, i) => (
                    <tr key={i} className="border-t border-border/50" data-testid={`fund-upload-${i}`}>
                      <td className="px-1.5 py-0.5 whitespace-nowrap">{u.workbook}</td>
                      <td className="px-1.5 py-0.5 whitespace-nowrap text-muted-foreground">{u.uploadedAt ? formatMoment(u.uploadedAt, tv) : ""}</td>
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
          )}
        </>
      )}
    </div>
  );
}

async function readJson(r: Response): Promise<any> {
  const text = await r.text();
  if (/^\s*</.test(text)) throw new Error(`Server answered with a page, not JSON (HTTP ${r.status})`);
  const j = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

function CatalogTree({ catalog }: { catalog: MetricCatalog }) {
  const [open, setOpen] = useState(true);
  useExpandedSync("fundamentals-catalog", open, setOpen);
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
                            {r.source && <span className="text-muted-foreground dark:text-muted-foreground/85">[{r.source}]</span>}
                            <span className="text-muted-foreground dark:text-muted-foreground/85 ml-auto">{r.cadences.join(" + ")}</span>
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

/** Progress + per-workbook outcome of the background job (also shown while the dialog was closed). */
function JobStatus({ job, onDismiss }: { job: FundamentalsJob; onDismiss: () => void }) {
  const running = job.status !== "complete" && job.status !== "error";
  const label = job.status === "uploading"
    ? `Sending ${job.batchTotal > 1 ? `${job.current}/${job.batchTotal}: ` : ""}${job.currentWorkbook ?? ""}…`
    : job.status === "parsing"
      ? `Parsing ${job.batchTotal > 1 ? `${job.current}/${job.batchTotal}: ` : ""}${job.currentWorkbook ?? ""}…`
      : job.status === "waiting"
        ? "Waiting for the market-data upload to finish…"
        : job.status === "writing"
          ? (job.currentWorkbook ? `Applying ${job.currentWorkbook}…` : "Projecting onto both modes…")
          : job.status === "complete"
            ? `Applied ${job.tickers.length} name${job.tickers.length === 1 ? "" : "s"} from ${job.results.filter((r) => r.status === "ok").length}/${job.batchTotal} workbook${job.batchTotal === 1 ? "" : "s"}${job.metrics != null ? ` · ${job.metrics} series in the catalog` : ""}.`
            : "Upload failed.";
  const tone = job.status === "complete" ? "text-green-800 dark:text-green-400 bg-green-400/10" : job.status === "error" ? "text-destructive bg-destructive/10" : "text-primary bg-primary/10";
  return (
    <div className={`rounded-md p-2 text-xs space-y-1 ${tone}`} data-testid="fund-job-status" data-status={job.status}>
      <div className="flex items-start gap-2">
        {running ? <Loader2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 animate-spin" /> : job.status === "complete" ? <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />}
        <div className="flex-1 min-w-0">
          <div data-testid="fund-job-label">{label}</div>
          {running && <div className="text-[10px] opacity-70">You can close this panel and keep using the app — progress stays in the nav bar.</div>}
          {job.status === "error" && job.error && <div className="text-[10px] whitespace-pre-wrap break-words opacity-90">{job.error}</div>}
        </div>
        {!running && (
          <button onClick={onDismiss} className="opacity-70 hover:opacity-100 flex-shrink-0" title="Dismiss" data-testid="fund-job-dismiss"><X className="w-3 h-3" /></button>
        )}
      </div>
      {job.results.length > 0 && (
        <ul className="pl-5 space-y-0.5 text-[11px]" data-testid="fund-job-files">
          {job.results.map((r, i) => (
            <li key={i} className={r.status === "ok" ? "" : "text-amber-400"} data-testid={`fund-job-file-${i}`} data-file-status={r.status}>
              <span className="font-medium">{r.workbookName}</span>
              {r.status === "ok"
                ? <> — {r.tickers.join(", ")} ({r.metrics} series{r.fye ? `; FYE ${Object.entries(r.fye).map(([t, f]) => `${t} ${MONTHS[f.month - 1]}`).join(", ")}` : ""}){r.warnings.length ? `; ${r.warnings.length} warning${r.warnings.length === 1 ? "" : "s"}` : ""}</>
                : <> — skipped: {r.error}</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function FundamentalsPanel({ onApplied }: { onApplied?: () => void }) {
  const { toast } = useToast();
  const { activeJob, fundamentalsJob, startFundamentalsUpload, dismissFundamentalsJob } = useUpload();
  const marketBusy = activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error";
  const jobRunning = fundamentalsJob != null && fundamentalsJob.status !== "complete" && fundamentalsJob.status !== "error";

  const [status, setStatus] = useState<Status | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mergeMode, setMergeMode] = useState<"merge" | "replace">("merge");
  const [reviewFirst, setReviewFirst] = useState<boolean>(() => { try { return localStorage.getItem(REVIEW_FIRST_KEY) === "1"; } catch { return false; } });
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
  // Refresh after a preview-apply / remove here, and when the background job ends.
  useEffect(() => { loadStatus(); }, [loadStatus, result, fundamentalsJob?.status]);
  const jobDoneAt = fundamentalsJob?.status === "complete" ? fundamentalsJob.jobId : "";
  useEffect(() => { if (jobDoneAt) onApplied?.(); }, [jobDoneAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const setReview = (on: boolean) => {
    setReviewFirst(on);
    try { localStorage.setItem(REVIEW_FIRST_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  };

  const onFiles = async (list: FileList | null) => {
    const files = list ? Array.from(list) : [];
    if (fileRef.current) fileRef.current.value = "";
    if (!files.length) return;
    setError(null); setResult(null);
    if (!reviewFirst || files.length > 1) {
      // Background job: parse + apply every workbook, project once.
      setPreview(null); setOverrides({});
      await startFundamentalsUpload(files, mergeMode);
      return;
    }
    // Review first: preview the one workbook (fiscal year ends, warnings), then apply.
    setPreview(null); setOverrides({});
    setBusy("preview");
    try {
      const fd = new FormData();
      fd.append("workbook", files[0], files[0].name);
      const j: Preview = await readJson(await fetch(`${API_BASE || ""}/api/data/fundamentals/preview`, { method: "POST", body: fd }));
      setPreview(j);
      if (!j.tickers.length) setError("No company sheets found: the workbook needs one sheet per ticker with period labels (1Q24, FY24) from column D.");
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(null);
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
  const disabled = busy != null || marketBusy || jobRunning;

  return (
    <div className="space-y-2" data-testid="fundamentals-section">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pt-1">
        Fundamentals
        <span className="ml-auto font-normal normal-case tracking-normal" data-testid="fund-status-line">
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

      {/* ── Box 1: upload ── */}
      <div className="rounded-md border border-border p-2.5 space-y-2" data-testid="fundamentals-panel">
        <div className="flex items-center gap-1.5 text-xs font-medium">
          <Upload className="w-3.5 h-3.5 text-muted-foreground" />
          Upload fundamentals workbooks
        </div>
        <div className="text-[11px] text-muted-foreground leading-relaxed">
          One sheet per company: metric names in column A (category rows un-indented, sub-category rows indented), units in B,
          source in C, quarters then fiscal years from column D (<code>1Q24 … FY24</code>), a <code>Report date</code> row and a
          <code> Fiscal year end</code> cell. Select several workbooks at once; they are parsed and applied one after another on the
          server, so you can close this panel. Shared by Bloomberg and FactSet; every series gets QoQ / YoY / 2Y transforms.
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-border overflow-hidden text-[11px]">
            {(["merge", "replace"] as const).map((m) => (
              <button key={m} className={`px-2 py-1 ${mergeMode === m ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => setMergeMode(m)} data-testid={`fund-merge-${m}`} disabled={disabled}
                title={m === "merge" ? "Overwrite the same periods, add new periods and metrics, keep everything else" : "Drop every stored fundamental first (the first workbook replaces, the rest merge)"}>
                {m === "merge" ? "Merge" : "Replace fundamentals"}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none" title="Preview one workbook (fiscal year ends, warnings, metric tree) before applying it. Several files always upload directly.">
            <input type="checkbox" className="h-3 w-3 accent-primary" checked={reviewFirst} onChange={(e) => setReview(e.target.checked)} data-testid="fund-review-first" disabled={disabled} />
            Review one workbook first
          </label>
        </div>

        {!preview && (
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xlsb" multiple className="hidden" data-testid="fund-file-input"
              onChange={(e) => onFiles(e.target.files)} />
            <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={disabled}
              onClick={() => fileRef.current?.click()} data-testid="fund-upload-btn">
              {busy === "preview" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {busy === "preview" ? "Reading workbook…" : reviewFirst ? "Preview workbook" : "Upload workbook(s)"}
            </Button>
            {status?.tickers ? (
              <Button size="sm" variant="ghost" className="h-7 text-xs gap-1 text-destructive" disabled={disabled}
                onClick={doRemove} data-testid="fund-remove-btn">
                {busy === "remove" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Remove fundamentals
              </Button>
            ) : null}
            {marketBusy && <span className="text-[11px] text-muted-foreground">Wait for the market-data upload to finish.</span>}
          </div>
        )}

        {fundamentalsJob && <JobStatus job={fundamentalsJob} onDismiss={dismissFundamentalsJob} />}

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
                <thead className="sticky top-0 z-20 bg-muted text-muted-foreground [&_th]:bg-muted">
                  <tr>
                    <th className="px-1.5 py-1 text-left font-medium">Ticker</th>
                    <th className="px-1.5 py-1 text-left font-medium">Sheet</th>
                    <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Quarters" col="quarters" align="right" hintId="fund-preview-col-quarters" hint={FH.quarters} /></th>
                    <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Fiscal years" col="years" align="right" hintId="fund-preview-col-years" hint={FH.years} /></th>
                    <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Period range" col="periods" hintId="fund-preview-col-periods" hint={{ does: "First → last fiscal period found on the sheet." }} /></th>
                    <th className="px-1.5 py-1 text-right font-medium"><ColHead label="Line items" col="items" align="right" hintId="fund-preview-col-items" hint={{ does: "Number of metric rows (line items) found on the sheet." }} /></th>
                    <th className="px-1.5 py-1 text-left font-medium"><ColHead label="Report dates" col="reportDates" hintId="fund-preview-col-reportDates" hint={FH.reportDates} /></th>
                    <th className="px-1.5 py-1 text-left font-medium"><ColHead label="FY end" col="fye" hintId="fund-preview-col-fye" hint={FH.fyEndPreview} /></th>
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
              <Button size="sm" className="h-7 text-xs gap-1" disabled={busy != null || marketBusy} onClick={doApply} data-testid="fund-apply-btn">
                {busy === "apply" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Apply (both modes, {mergeMode === "merge" ? "merge" : "replace"})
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

        <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none" title="Pickers on other pages re-group when they next open">
          <input type="checkbox" className="h-3 w-3 accent-primary" checked={showTransforms} onChange={(e) => setShowTransforms(e.target.checked)} data-testid="fund-show-transforms" />
          List QoQ / YoY / 2Y transforms (%, Δpts, Δbps) under every fundamental in all metric pickers
        </label>
      </div>

      {/* ── Box 2: what has been uploaded ── */}
      <UploadedWorkbooks status={status} />

      {/* ── Box 3: cross-company concept map (which row is "the" FFO/share, occupancy, …) ── */}
      <FundamentalsConceptEditor companies={Object.keys(status?.companies ?? {}).sort()} />

      {/* ── Box 4: coverage of the universe by classification level (covered / total, last print, missing names) ── */}
      <FundamentalsCoveragePanel companies={status?.companies ?? {}} />
    </div>
  );
}
