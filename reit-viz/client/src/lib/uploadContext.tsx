import { createContext, useContext, useState, useCallback, useRef, useEffect } from "react";
import { toast } from "@/hooks/use-toast";
import { API_BASE, queryClient } from "@/lib/queryClient";
import { clearAllCaches } from "@/lib/dataService";
import { fetchDataModeStatus, followServerDataMode, setUploadBusy, DATA_MODE_LABEL, type DataMode } from "@/lib/dataMode";

/** Bloomberg valuation ratios on an upload: the workbook's ratio columns, or
 *  computed by the parser from price / EV and the inputs (server/ratioCompare.ts). */
export type RatioSource = "workbook" | "computed";
/** Per ratio, per ticker: dates compared, median |a ÷ b − 1|, share within 0.5%. */
export type RatioAgreement = Record<string, Record<string, { n: number; median: number; within: number }>>;
export interface RatioReport {
  mode: RatioSource;
  tickers: Record<string, { fallback: string[] }>;
  compare: RatioAgreement;
  vsLive?: RatioAgreement;
}
const RATIO_SOURCE_KEY = "reit-viz:upload-ratio-source";

export interface UploadJob {
  jobId: string;
  workbookName: string;
  status: "uploading" | "parsing" | "writing" | "complete" | "error";
  progress: { current: number; total: number; ticker: string } | null;
  result: {
    tickers: number; dates: number; events: number; workbookName: string; ratioReport?: RatioReport; compareOnly?: boolean;
    /** fundamentals sheets found in the same workbook and merged into the shared store */
    fundamentals?: FundamentalsIngested | FundamentalsIngested[] | null;
  } | null;
  error: string | null;
  /** Batch upload fields */
  batchTotal?: number | null;
  batchCurrent?: number | null;
  batchWorkbooks?: string[] | null;
  batchResults?: { workbookName: string; tickers: number; status: string }[] | null;
}

/** Plain-English reason for a failed upload response. nginx/Node error pages
 *  (408, 413, 502…) are HTML, not JSON, so map the status when there's no
 *  `error` field to show. */
function httpUploadError(status: number, body: any, fileName?: string): string {
  if (body && typeof body.error === "string" && body.error) return body.error;
  const what = fileName ? `${fileName}: ` : "";
  switch (status) {
    case 408: return `${what}the server timed out receiving the file (HTTP 408). A slow connection on a large workbook can hit this — try again on a faster connection.`;
    case 413: return `${what}the file is larger than the server accepts (500 MB limit, HTTP 413).`;
    case 499: return `${what}the upload was cut off before the server received the whole file.`;
    case 502: case 503: case 504:
      return `${what}the server is unavailable (HTTP ${status}) — it may be restarting after a deploy. Try again in a minute.`;
    default: return `${what}the server returned HTTP ${status}.`;
  }
}

/** Reason for a fetch that threw (no HTTP response at all). */
function networkUploadError(e: any, fileName?: string): string {
  const what = fileName ? `${fileName}: ` : "";
  const msg = String(e?.message || "");
  if (e?.name === "AbortError") return `${what}the upload timed out.`;
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) {
    return `${what}the connection to the server dropped during the upload (${msg || "network error"}). Check your connection, or whether a deploy restarted the server, and try again.`;
  }
  return what + (msg || "unknown error");
}

/** Read a JSON body without throwing on HTML error pages. */
async function readJsonSafe(resp: Response): Promise<any> {
  try { return await resp.json(); } catch { return null; }
}

export interface FundamentalsIngested { tickers: string[]; metrics: number; warnings: string[] }

/** One workbook's outcome inside a background fundamentals upload. */
export interface FundamentalsFileResult {
  workbookName: string;
  status: "ok" | "empty" | "error";
  tickers: string[];
  metrics: number;
  warnings: string[];
  error?: string;
  fye?: Record<string, { month: number; source: string }>;
}
/** A background fundamentals upload (server/fundamentals/routes.ts job routes):
 *  the browser posts the files, the server parses + applies them one by one
 *  and projects both modes once — closing Data Management does not stop it. */
export interface FundamentalsJob {
  jobId: string;
  status: "uploading" | "parsing" | "waiting" | "writing" | "complete" | "error";
  mergeMode: "merge" | "replace";
  workbooks: string[];
  batchTotal: number;
  /** 1-based index of the workbook being sent / parsed */
  current: number;
  currentWorkbook: string | null;
  results: FundamentalsFileResult[];
  /** every company applied (union) */
  tickers: string[];
  /** catalog size after the job */
  metrics: number | null;
  error: string | null;
  startedAt: number;
}

export interface MergePreviewResult {
  newTickers: string[];
  conflicts: string[];
  totalNew: number;
  totalExisting: number;
  tempPath: string;
  workbookName: string;
  fileSize: number;
  /** fundamentals sheets in the same workbook (merged when the preview is applied) */
  fundamentalsFound?: FundamentalsIngested | null;
}

interface UploadContextType {
  /** Current active upload job, if any */
  activeJob: UploadJob | null;
  /** Start a background upload. Returns immediately after file is sent.
   *  "compare" = dry run: parse with computed ratios, report agreement, write nothing. */
  startBackgroundUpload: (file: File, mergeMode: "replace" | "merge" | "merge-preview" | "compare") => Promise<void>;
  /** Bloomberg valuation ratios for the next upload (remembered per browser). */
  ratioSource: RatioSource;
  setRatioSource: (s: RatioSource) => void;
  /** Data mode the next upload writes into (defaults to the active mode). The
   *  server parses only that vendor's sheets and switches to it when it writes. */
  uploadDataMode: DataMode | null;
  setUploadDataMode: (m: DataMode) => void;
  /** Start a batch background upload of multiple files. */
  startBatchUpload: (files: File[], mergeMode: "replace" | "merge" | "update") => Promise<void>;
  /** Dismiss the completed/errored job notification */
  dismissJob: () => void;
  /** Merge preview result from a completed merge-preview job */
  mergePreviewResult: MergePreviewResult | null;
  /** Clear the merge preview result (after user applies or cancels) */
  clearMergePreview: () => void;
  /** The running / last background fundamentals upload, if any */
  fundamentalsJob: FundamentalsJob | null;
  /** Upload one or more fundamentals workbooks in the background (parse + apply each, project once). */
  startFundamentalsUpload: (files: File[], mergeMode: "merge" | "replace") => Promise<void>;
  /** Dismiss the finished fundamentals job notification */
  dismissFundamentalsJob: () => void;
}

const UploadContext = createContext<UploadContextType>({
  activeJob: null,
  startBackgroundUpload: async () => {},
  ratioSource: "workbook",
  setRatioSource: () => {},
  uploadDataMode: null,
  setUploadDataMode: () => {},
  startBatchUpload: async () => {},
  dismissJob: () => {},
  mergePreviewResult: null,
  clearMergePreview: () => {},
  fundamentalsJob: null,
  startFundamentalsUpload: async () => {},
  dismissFundamentalsJob: () => {},
});

export function useUpload() {
  return useContext(UploadContext);
}

export function UploadProvider({ children }: { children: React.ReactNode }) {
  const [activeJob, setActiveJob] = useState<UploadJob | null>(null);
  const [mergePreviewResult, setMergePreviewResult] = useState<MergePreviewResult | null>(null);
  const [ratioSource, setRatioSourceState] = useState<RatioSource>(() => {
    try { return localStorage.getItem(RATIO_SOURCE_KEY) === "computed" ? "computed" : "workbook"; } catch { return "workbook"; }
  });
  const setRatioSource = useCallback((s: RatioSource) => {
    setRatioSourceState(s);
    try { localStorage.setItem(RATIO_SOURCE_KEY, s); } catch { /* private window */ }
  }, []);
  const [uploadDataMode, setUploadDataMode] = useState<DataMode | null>(null);
  useEffect(() => {
    fetchDataModeStatus().then((s) => { if (s) setUploadDataMode((m) => m ?? s.active); });
  }, []);
  // The mode watcher must not reload this tab mid-upload.
  useEffect(() => { setUploadBusy(activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error"); }, [activeJob?.status]);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Track file metadata for merge-preview jobs */
  const mergePreviewMetaRef = useRef<{ workbookName: string; fileSize: number } | null>(null);

  // Stop polling when component unmounts
  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, []);

  // Poll job status
  const notFoundCountRef = useRef(0);
  const startPolling = useCallback((jobId: string) => {
    if (pollingRef.current) clearInterval(pollingRef.current);
    notFoundCountRef.current = 0;

    const baseUrl = API_BASE || "";
    pollingRef.current = setInterval(async () => {
      try {
        const resp = await fetch(`${baseUrl}/api/data/job/${jobId}`);
        if (!resp.ok) {
          // If server returns 404 repeatedly, the server likely restarted
          // and the job was lost from memory. Show error after 10 consecutive 404s.
          if (resp.status === 404) {
            notFoundCountRef.current++;
            if (notFoundCountRef.current >= 10) {
              if (pollingRef.current) clearInterval(pollingRef.current);
              pollingRef.current = null;
              setActiveJob((prev) =>
                prev && prev.jobId === jobId
                  ? { ...prev, status: "error", error: "Server restarted and lost the upload job. Please try uploading again." }
                  : prev
              );
            }
          }
          return;
        }
        notFoundCountRef.current = 0;
        const data = await resp.json();

        setActiveJob((prev) => {
          if (!prev || prev.jobId !== jobId) return prev;
          return {
            ...prev,
            status: data.status,
            progress: data.progress,
            result: data.result,
            error: data.error,
            batchTotal: data.batchTotal ?? prev.batchTotal,
            batchCurrent: data.batchCurrent ?? prev.batchCurrent,
            batchWorkbooks: data.batchWorkbooks ?? prev.batchWorkbooks,
            batchResults: data.batchResults ?? prev.batchResults,
          };
        });

        // Stop polling when done
        if (data.status === "complete" || data.status === "error") {
          if (pollingRef.current) clearInterval(pollingRef.current);
          pollingRef.current = null;

          // Bloomberg sheets whose BQL query errored parse to nothing — say so
          // (a Replace keeps those names' previous data; nothing new was read).
          const failed: { ticker: string; error?: string }[] = data.status === "complete" ? (data.result?.failedSheets ?? []) : [];
          if (failed.length) {
            toast({
              title: `Bloomberg query failed for ${failed.map((f) => f.ticker).join(", ")}`,
              description: `No new data was read for ${failed.length === 1 ? "this name" : "these names"} — their existing data was kept. Re-run the query in Bloomberg (re-enter cell B14 on the sheet) and upload again. ${failed[0].error ? `Bloomberg said: ${String(failed[0].error).slice(0, 140)}` : ""}`,
              variant: "destructive",
              duration: 30000,
            });
          }

          // If complete, check for merge preview data
          if (data.status === "complete" && data.mergePreview) {
            const meta = mergePreviewMetaRef.current;
            setMergePreviewResult({
              ...data.mergePreview,
              workbookName: meta?.workbookName || data.result?.workbookName || "",
              fileSize: meta?.fileSize || 0,
            });
            mergePreviewMetaRef.current = null;
          } else if (data.status === "complete" && !data.result?.compareOnly) {
            // Non-preview job completed — invalidate caches (a Compare-only
            // dry run wrote nothing)
            clearAllCaches();
            queryClient.invalidateQueries();
            // Fundamentals sheets found next to the market sheets were merged too.
            const fund = data.result?.fundamentals;
            const fundList: FundamentalsIngested[] = Array.isArray(fund) ? fund : fund ? [fund] : [];
            if (fundList.length) {
              const names = Array.from(new Set(fundList.flatMap((f) => f.tickers)));
              const series = fundList.reduce((s, f) => s + f.metrics, 0);
              toast({ title: `Fundamentals sheets merged for ${names.join(", ")}`, description: `${series} series now in the fundamentals store (both modes).`, duration: 12000 });
            }
            // An upload into the other data mode switched the server to it.
            followServerDataMode().then((s) => {
              if (s) toast({ title: `Now in ${DATA_MODE_LABEL[s.active]} mode`, description: `${s.modes[s.active].tickers} names — reloading…` });
            });
            // Computed ratios whose inputs weren't in the workbook kept the
            // workbook's own column — say which, so the BQL query can be fixed.
            const rr: RatioReport | undefined = data.result?.ratioReport;
            const fb = rr?.mode === "computed" ? Object.entries(rr.tickers ?? {}) : [];
            if (fb.length) {
              const names = Array.from(new Set(fb.flatMap(([, v]) => v.fallback))).sort();
              toast({
                title: `Some ratios came from the workbook for ${fb.length} name${fb.length === 1 ? "" : "s"}`,
                description: `Their inputs weren't in the sheet, so the workbook's column was kept: ${names.slice(0, 12).join(", ")}${names.length > 12 ? ` +${names.length - 12} more` : ""}.`,
                duration: 20000,
              });
            }
          }
        }
      } catch {
        // Network error — keep polling
      }
    }, 1000);
  }, []);

  const startBackgroundUpload = useCallback(
    async (file: File, mergeMode: "replace" | "merge" | "merge-preview" | "compare") => {
      // Upload the file to the async endpoint
      const formData = new FormData();
      formData.append("mergeMode", mergeMode);
      formData.append("ratioSource", ratioSource);
      if (uploadDataMode) formData.append("dataMode", uploadDataMode);
      formData.append("workbook", file);

      // Track metadata for merge-preview jobs
      if (mergeMode === "merge-preview") {
        mergePreviewMetaRef.current = { workbookName: file.name, fileSize: file.size };
      }

      const job: UploadJob = {
        jobId: "",
        workbookName: file.name,
        status: "uploading",
        progress: null,
        result: null,
        error: null,
      };
      setActiveJob(job);

      try {
        const baseUrl = API_BASE || "";
        const resp = await fetch(`${baseUrl}/api/data/server-parse-async`, {
          method: "POST",
          body: formData,
        });
        const data = await readJsonSafe(resp);

        if (!resp.ok || !data?.ok) {
          setActiveJob((prev) =>
            prev
              ? { ...prev, status: "error", error: httpUploadError(resp.status, data) }
              : null
          );
          return;
        }

        // File is uploaded, server is parsing in background
        setActiveJob((prev) =>
          prev
            ? { ...prev, jobId: data.jobId, status: "parsing" }
            : null
        );

        // Start polling for progress
        startPolling(data.jobId);
      } catch (e: any) {
        setActiveJob((prev) =>
          prev
            ? { ...prev, status: "error", error: networkUploadError(e) }
            : null
        );
      }
    },
    [startPolling, ratioSource, uploadDataMode]
  );

  const startBatchUpload = useCallback(
    async (files: File[], mergeMode: "replace" | "merge" | "update") => {
      const names = files.map(f => f.name);
      const job: UploadJob = {
        jobId: "",
        workbookName: names.join(", "),
        status: "uploading",
        progress: null,
        result: null,
        error: null,
        batchTotal: files.length,
        batchCurrent: 0,
        batchWorkbooks: names,
        batchResults: [],
      };
      setActiveJob(job);

      try {
        const baseUrl = API_BASE || "";

        // Step 1: Create the batch job (lightweight JSON, no files)
        const createResp = await fetch(`${baseUrl}/api/data/batch-job`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workbookNames: names, mergeMode, ratioSource, dataMode: uploadDataMode, batchTotal: files.length }),
        });
        const createData = await readJsonSafe(createResp);
        if (!createResp.ok || !createData?.ok) {
          setActiveJob((prev) => prev ? { ...prev, status: "error", error: `Couldn't start the upload: ${httpUploadError(createResp.status, createData)}` } : null);
          return;
        }

        const jobId = createData.jobId;
        setActiveJob((prev) => prev ? { ...prev, jobId } : null);

        // Step 2: Upload each file one at a time (sequential to avoid browser OOM)
        for (let i = 0; i < files.length; i++) {
          setActiveJob((prev) => prev ? {
            ...prev,
            batchCurrent: i + 1,
            progress: { current: i + 1, total: files.length, ticker: `Uploading ${files[i].name}...` },
          } : null);

          const formData = new FormData();
          formData.append("workbook", files[i]);

          let fileResp: Response;
          try {
            fileResp = await fetch(`${baseUrl}/api/data/batch-job/${jobId}/file`, {
              method: "POST",
              body: formData,
            });
          } catch (e: any) {
            setActiveJob((prev) => prev ? { ...prev, status: "error", error: networkUploadError(e, files[i].name) } : null);
            return;
          }

          const fileData = await readJsonSafe(fileResp);
          if (!fileResp.ok || !fileData?.ok) {
            setActiveJob((prev) => prev ? {
              ...prev,
              status: "error",
              error: httpUploadError(fileResp.status, fileData, files[i].name),
            } : null);
            return;
          }
        }

        // Step 3: All files uploaded — server auto-starts processing.
        // Switch to parsing state and start polling.
        setActiveJob((prev) => prev ? { ...prev, status: "parsing" } : null);
        startPolling(jobId);
      } catch (e: any) {
        setActiveJob((prev) => prev ? { ...prev, status: "error", error: networkUploadError(e) } : null);
      }
    },
    [startPolling, ratioSource, uploadDataMode]
  );

  const dismissJob = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    setActiveJob(null);
  }, []);

  const clearMergePreview = useCallback(() => {
    setMergePreviewResult(null);
  }, []);

  // ── Background fundamentals upload (separate job + poll from the market one) ──
  const [fundamentalsJob, setFundamentalsJob] = useState<FundamentalsJob | null>(null);
  const fundPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { if (fundPollRef.current) clearInterval(fundPollRef.current); }, []);

  const pollFundamentalsJob = useCallback((jobId: string) => {
    if (fundPollRef.current) clearInterval(fundPollRef.current);
    let notFound = 0;
    const baseUrl = API_BASE || "";
    fundPollRef.current = setInterval(async () => {
      try {
        const resp = await fetch(`${baseUrl}/api/data/fundamentals/job/${jobId}`);
        if (!resp.ok) {
          if (resp.status === 404 && ++notFound >= 10) {
            if (fundPollRef.current) clearInterval(fundPollRef.current);
            fundPollRef.current = null;
            setFundamentalsJob((prev) => prev && prev.jobId === jobId
              ? { ...prev, status: "error", error: "Server restarted and lost the fundamentals upload. Please upload again." } : prev);
          }
          return;
        }
        notFound = 0;
        const data = await resp.json();
        setFundamentalsJob((prev) => prev && prev.jobId === jobId
          ? { ...prev, status: data.status, current: data.current ?? prev.current, currentWorkbook: data.currentWorkbook ?? null,
              results: data.results ?? prev.results, tickers: data.tickers ?? prev.tickers, metrics: data.metrics ?? prev.metrics, error: data.error ?? null }
          : prev);
        if (data.status === "complete" || data.status === "error") {
          if (fundPollRef.current) clearInterval(fundPollRef.current);
          fundPollRef.current = null;
          if (data.status === "complete") {
            clearAllCaches();
            queryClient.invalidateQueries();
            const ok = (data.results ?? []).filter((r: FundamentalsFileResult) => r.status === "ok");
            const bad = (data.results ?? []).filter((r: FundamentalsFileResult) => r.status !== "ok");
            toast({
              title: `Fundamentals applied: ${(data.tickers ?? []).length} names from ${ok.length} workbook${ok.length === 1 ? "" : "s"}`,
              description: `${data.metrics ?? "?"} series in the catalog, projected into both modes.` + (bad.length ? ` ${bad.length} workbook${bad.length === 1 ? "" : "s"} skipped — see Data Management.` : ""),
              duration: 12000,
            });
          } else {
            toast({ title: "Fundamentals upload failed", description: String(data.error ?? "").split("\n")[0], variant: "destructive", duration: 20000 });
          }
        }
      } catch { /* network blip — keep polling */ }
    }, 1000);
  }, []);

  const startFundamentalsUpload = useCallback(async (files: File[], mergeMode: "merge" | "replace") => {
    if (!files.length) return;
    const names = files.map((f) => f.name);
    setFundamentalsJob({
      jobId: "", status: "uploading", mergeMode, workbooks: names, batchTotal: files.length, current: 0, currentWorkbook: names[0] ?? null,
      results: [], tickers: [], metrics: null, error: null, startedAt: Date.now(),
    });
    const baseUrl = API_BASE || "";
    try {
      const createResp = await fetch(`${baseUrl}/api/data/fundamentals/job`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workbookNames: names, mergeMode, batchTotal: files.length }),
      });
      const created = await readJsonSafe(createResp);
      if (!createResp.ok || !created?.ok) {
        setFundamentalsJob((prev) => prev ? { ...prev, status: "error", error: `Couldn't start the upload: ${httpUploadError(createResp.status, created)}` } : null);
        return;
      }
      const jobId: string = created.jobId;
      setFundamentalsJob((prev) => prev ? { ...prev, jobId } : null);
      for (let i = 0; i < files.length; i++) {
        setFundamentalsJob((prev) => prev ? { ...prev, current: i + 1, currentWorkbook: files[i].name } : null);
        const fd = new FormData();
        fd.append("workbook", files[i], files[i].name);
        let resp: Response;
        try {
          resp = await fetch(`${baseUrl}/api/data/fundamentals/job/${jobId}/file`, { method: "POST", body: fd });
        } catch (e: any) {
          setFundamentalsJob((prev) => prev ? { ...prev, status: "error", error: networkUploadError(e, files[i].name) } : null);
          return;
        }
        const body = await readJsonSafe(resp);
        if (!resp.ok || !body?.ok) {
          setFundamentalsJob((prev) => prev ? { ...prev, status: "error", error: httpUploadError(resp.status, body, files[i].name) } : null);
          return;
        }
      }
      setFundamentalsJob((prev) => prev ? { ...prev, status: "parsing", current: 1, currentWorkbook: names[0] ?? null } : null);
      pollFundamentalsJob(jobId);
    } catch (e: any) {
      setFundamentalsJob((prev) => prev ? { ...prev, status: "error", error: networkUploadError(e) } : null);
    }
  }, [pollFundamentalsJob]);

  const dismissFundamentalsJob = useCallback(() => {
    if (fundPollRef.current) { clearInterval(fundPollRef.current); fundPollRef.current = null; }
    setFundamentalsJob(null);
  }, []);

  return (
    <UploadContext.Provider value={{
      activeJob, startBackgroundUpload, startBatchUpload, dismissJob, mergePreviewResult, clearMergePreview,
      ratioSource, setRatioSource, uploadDataMode, setUploadDataMode,
      fundamentalsJob, startFundamentalsUpload, dismissFundamentalsJob,
    }}>
      {children}
    </UploadContext.Provider>
  );
}
