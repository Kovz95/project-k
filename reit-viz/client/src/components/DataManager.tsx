import { formatMoment } from "@/lib/timeFormat";
import { useTimeView } from "@/lib/timeZone";
import { usePersistedExpanded, useExpandedSync } from "@/lib/usePersistedExpanded";
import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { OPEN_DATA_MANAGER_EVENT } from "@/components/StaleDataBanner";
import { CLOSE_DATA_MANAGER_EVENT } from "@/lib/dataExplorerHandoff";
import { Button } from "@/components/ui/button";
import { Database, Upload, CheckCircle2, AlertCircle, Loader2, GitMerge, Replace, RefreshCw, ArrowRight, Check, X, ChevronDown, ChevronRight, FileSpreadsheet, Search, Clock, Trash2 } from "lucide-react";
import { apiRequest, API_BASE, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { parseExcelClientSide, rleToTuples, type ParseProgress, type ParsedWorkbook } from "@/lib/excelParser";
import { injectTickers, injectDates, injectEvents, injectTickerData, clearTickerDataCache, clearAllCaches, getTickersCacheSync } from "@/lib/dataService";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useUpload } from "@/lib/uploadContext";
import { useTableSort, SortHeader, type TableSort } from "@/lib/useTableSort";
import { useColumnFilters, type FilterColumn } from "@/lib/columnFilters";
import { ColumnFilterBar, ColumnFilterButton } from "@/components/ColumnFilter";
import SeriesHealthPanel from "@/components/SeriesHealthPanel";
import PriceSourcesPanel from "@/components/PriceSourcesPanel";
import WorkbookPricesPanel from "@/components/WorkbookPricesPanel";
import YahooLeftPanel from "@/components/YahooLeftPanel";
import TickerRenamesPanel from "@/components/TickerRenamesPanel";
import DeleteTickerPanel from "@/components/DeleteTickerPanel";
import ExcelFormatGuide from "@/components/ExcelFormatGuide";
import { RatioSourcePanel } from "@/components/RatioSourcePanel";
import { DataModeUploadPicker } from "@/components/DataModeUploadPicker";
import FundamentalsPanel from "@/components/FundamentalsPanel";
import { DataModeSwitch } from "@/components/DataModeSwitch";
import { followServerDataMode, DATA_MODE_LABEL } from "@/lib/dataMode";

interface DataStatus {
  tickers: number;
  dates: number;
  lastDate: string | null;
  lastUpdated: string;
}

interface PreviewResult {
  newTickers: string[];
  conflicts: string[];
  totalNew: number;
  totalExisting: number;
  newEventTickers: number;
  tempDir: string;
  /** fundamentals sheets found in the same workbook (merged on apply) */
  fundamentalsFound?: { tickers: string[]; metrics: number; warnings: string[] } | null;
}

interface SourceInfo {
  workbook: string;
  uploadedAt: string;
  dates: number;
  metrics: number;
  fileSize: number;
}

interface WorkbookSummary {
  name: string;
  uploadedAt: string;
  tickers: string[];
  totalSize: number;
}

interface SourcesData {
  sources: Record<string, SourceInfo>;
  workbooks: WorkbookSummary[];
}

type UploadMode = "replace" | "merge" | "update";
type ConflictStep = "idle" | "uploading" | "preview" | "resolving" | "merging" | "done";

export default function DataManager() {
  const tv = useTimeView();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<DataStatus | null>(null);
  const [loading, setLoading] = useState(false);

  // Replace mode
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Merge mode
  const [mergeStep, setMergeStep] = useState<ConflictStep>("idle");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, "overwrite" | "keep">>({});
  const [mergeResult, setMergeResult] = useState<string | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const [uploadMode, setUploadMode] = useState<UploadMode>("merge");

  // Sources audit
  const [sourcesOpen, setSourcesOpen] = useState(false);
  useExpandedSync("data-manager-sources", sourcesOpen, setSourcesOpen);
  const [sourcesData, setSourcesData] = useState<SourcesData | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesFilter, setSourcesFilter] = useState("");
  const [expandedWorkbooks, setExpandedWorkbooks] = usePersistedExpanded<Set<string>>("data-manager-workbooks", new Set<string>());
  // Ticker table sort (shared across workbook tables) — default alphabetical.
  const tickerSort = useTableSort<string>("ticker", "asc", "desc", "datamanager-sources");

  // Parsing progress (client-side or server-side)
  const [parseProgress, setParseProgress] = useState<ParseProgress | null>(null);

  // Wipe state
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [wiping, setWiping] = useState(false);

  // Per-workbook wipe state
  const [wipeWorkbookName, setWipeWorkbookName] = useState<string | null>(null);
  const [wipingWorkbook, setWipingWorkbook] = useState(false);
  // Single-ticker delete: a workbook-table row icon opens DeleteTickerPanel pre-filled.
  const [deleteTickerReq, setDeleteTickerReq] = useState<{ ticker: string; nonce: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const updateFileInputRef = useRef<HTMLInputElement>(null);
  const mergeFileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { startBackgroundUpload, startBatchUpload, activeJob, mergePreviewResult, clearMergePreview, ratioSource, uploadDataMode } = useUpload();

  // Check if backend API is reachable (vs static-only deployment)
  const backendAvailable = useRef<boolean | null>(null);
  const checkBackend = useCallback(async (): Promise<boolean> => {
    if (backendAvailable.current !== null) return backendAvailable.current;
    try {
      const resp = await apiRequest("GET", "/api/data/status");
      const data = await resp.json();
      // Verify it's actually a valid API response (not an HTML error page)
      if (data && typeof data.tickers === "number") {
        backendAvailable.current = true;
        return true;
      }
    } catch {}
    backendAvailable.current = false;
    return false;
  }, []);

  // Helper: try server-side parse first (for large files), fall back to client-side
  const parseWorkbook = useCallback(async (
    file: File,
    onProgress: (p: ParseProgress) => void,
  ): Promise<ParsedWorkbook> => {
    const hasBackend = await checkBackend();
    if (hasBackend) {
      try {
        onProgress({ phase: "reading", current: 0, total: 1, message: `Uploading ${file.name} to server for parsing...` });
        const formData = new FormData();
        if (uploadDataMode) formData.append("dataMode", uploadDataMode);
        formData.append("workbook", file);
        const baseUrl = API_BASE || "";
        const resp = await fetch(`${baseUrl}/api/data/server-parse`, {
          method: "POST",
          body: formData,
        });
        if (resp.ok) {
          onProgress({ phase: "done", current: 1, total: 1, message: "Server parsing complete, loading results..." });
          const data = await resp.json();
          if (data.ok && data.tickers && data.dates) {
            console.log(`[server-parse] Received ${data.tickers.length} tickers, ${data.dates.length} dates`);
            return {
              tickers: data.tickers,
              dates: data.dates,
              events: data.events || {},
              tickerData: data.tickerData || {},
              workbookName: data.workbookName || file.name,
            };
          }
        }
        console.warn("Server-side parse returned non-ok, falling back to client-side");
      } catch (serverErr) {
        console.warn("Server-side parse failed, falling back to client-side:", serverErr);
      }
    }
    // The in-browser parser reads FactSet _mktdata sheets only — never use it
    // for a Bloomberg-mode upload (it would put FactSet-layout data there).
    if (uploadDataMode === "bloomberg") {
      throw new Error("Bloomberg workbooks are parsed on the server, which couldn't be reached. Nothing was changed — try again in a minute.");
    }
    return parseExcelClientSide(file, onProgress);
  }, [checkBackend, uploadDataMode]);

  const fetchStatus = useCallback(async () => {
    try {
      setLoading(true);
      const hasBackend = await checkBackend();
      if (hasBackend) {
        const resp = await apiRequest("GET", "/api/data/status");
        const data = await resp.json();
        setStatus(data);
      } else {
        // Static mode: derive status from static data files
        const [tickersResp, datesResp] = await Promise.all([
          fetch("data/tickers.json"),
          fetch("data/dates.json"),
        ]);
        const tickers = await tickersResp.json();
        const dates = await datesResp.json();
        setStatus({
          tickers: tickers.length,
          dates: dates.length,
          lastDate: dates.length > 0 ? dates[dates.length - 1] : null,
          lastUpdated: new Date().toISOString(),
        });
      }
    } catch (e: any) {
      console.error("Failed to fetch data status", e);
    } finally {
      setLoading(false);
    }
  }, [checkBackend]);

  const fetchSources = useCallback(async () => {
    try {
      setSourcesLoading(true);
      const hasBackend = await checkBackend();
      if (hasBackend) {
        const resp = await apiRequest("GET", "/api/data/sources");
        const data = await resp.json();
        setSourcesData(data);
      } else {
        // Static mode: try to load sources.json from static data
        const resp = await fetch("data/sources.json");
        if (resp.ok) {
          const sources = await resp.json();
          // Aggregate by workbook (same logic as server)
          const wbMap: Record<string, { name: string; uploadedAt: string; tickers: string[]; totalSize: number }> = {};
          for (const [ticker, info] of Object.entries(sources) as [string, any][]) {
            const wb = info.workbook || "unknown";
            if (!wbMap[wb]) {
              wbMap[wb] = { name: wb, uploadedAt: info.uploadedAt, tickers: [], totalSize: 0 };
            }
            wbMap[wb].tickers.push(ticker);
            wbMap[wb].totalSize += info.fileSize || 0;
            if (info.uploadedAt < wbMap[wb].uploadedAt) {
              wbMap[wb].uploadedAt = info.uploadedAt;
            }
          }
          const workbooks = Object.values(wbMap).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
          setSourcesData({ sources, workbooks });
        } else {
          setSourcesData({ sources: {}, workbooks: [] });
        }
      }
    } catch (e: any) {
      console.error("Failed to fetch sources", e);
    } finally {
      setSourcesLoading(false);
    }
  }, [checkBackend]);

  const toggleWorkbook = (name: string) => {
    setExpandedWorkbooks(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const STALE_DAYS = 10;

  const isStale = (iso: string) => {
    try {
      const uploaded = new Date(iso).getTime();
      const now = Date.now();
      return (now - uploaded) / (1000 * 60 * 60 * 24) > STALE_DAYS;
    } catch { return false; }
  };

  const daysAgo = (iso: string) => {
    try {
      const uploaded = new Date(iso).getTime();
      return Math.floor((Date.now() - uploaded) / (1000 * 60 * 60 * 24));
    } catch { return 0; }
  };

  const resetState = () => {
    setUploadResult(null);
    setUploadError(null);
    setMergeStep("idle");
    setPreview(null);
    setResolutions({});
    setMergeResult(null);
    setMergeError(null);
    setWipeConfirm(false);
    setWipeWorkbookName(null);
    serverTempPathRef.current = null;
    parsedWorkbookRef.current = null;
    mergeFileRef.current = null;
  };
  const handleWipe = useCallback(async () => {
    setWiping(true);
    try {
      const hasBackend = await checkBackend();
      if (!hasBackend) {
        toast({ title: "Wipe unavailable", description: "Data wipe requires a live backend server. Upload a new workbook to replace data.", variant: "destructive" });
        setWipeConfirm(false);
        return;
      }
      const resp = await apiRequest("POST", "/api/data/wipe");
      const data = await resp.json();
      if (!resp.ok) {
        toast({ title: "Wipe failed", description: data.error || "Unknown error", variant: "destructive" });
      } else {
        toast({ title: "Data wiped", description: "All ticker data has been removed." });
        fetchStatus();
        setSourcesData(null);
        setWipeConfirm(false);
      }
    } catch (err: any) {
      toast({ title: "Wipe failed", description: err.message || "Network error", variant: "destructive" });
    } finally {
      setWiping(false);
    }
  }, [fetchStatus, toast, checkBackend]);

  const handleWipeWorkbook = useCallback(async (workbookName: string) => {
    setWipingWorkbook(true);
    try {
      const hasBackend = await checkBackend();
      if (!hasBackend) {
        toast({ title: "Remove unavailable", description: "Removing a workbook requires a live backend server.", variant: "destructive" });
        setWipeWorkbookName(null);
        return;
      }
      const resp = await apiRequest("POST", "/api/data/wipe-workbook", { workbookName });
      const data = await resp.json();
      if (!resp.ok) {
        toast({ title: "Remove failed", description: data.error || "Unknown error", variant: "destructive" });
      } else {
        toast({ title: "Workbook removed", description: `Removed ${data.removed} ticker${data.removed !== 1 ? "s" : ""} from "${workbookName}". ${data.remaining} ticker${data.remaining !== 1 ? "s" : ""} remaining.` });
        fetchStatus();
        // Refresh sources data
        fetchSources();
        clearAllCaches();
        queryClient.invalidateQueries();
        setWipeWorkbookName(null);
      }
    } catch (err: any) {
      toast({ title: "Remove failed", description: err.message || "Network error", variant: "destructive" });
    } finally {
      setWipingWorkbook(false);
    }
  }, [fetchStatus, fetchSources, toast, checkBackend]);

  const handleOpen = (isOpen: boolean) => {
    // Don't allow closing if a merge apply is in progress
    if (!isOpen && mergeStep === "merging") {
      toast({ title: "Please wait", description: "Merge is being applied — this will only take a moment." });
      return;
    }
    setOpen(isOpen);
    if (isOpen) {
      fetchStatus();
      // If a background merge-preview completed, populate the preview UI
      if (mergePreviewResult) {
        setUploadMode("merge");
        setPreview({
          newTickers: mergePreviewResult.newTickers,
          conflicts: mergePreviewResult.conflicts,
          totalNew: mergePreviewResult.totalNew,
          totalExisting: mergePreviewResult.totalExisting,
          newEventTickers: 0,
          tempDir: "__server_parsed__",
          fundamentalsFound: mergePreviewResult.fundamentalsFound ?? null,
        });
        serverTempPathRef.current = mergePreviewResult.tempPath;
        mergeWorkbookNameRef.current = mergePreviewResult.workbookName;
        mergeFileSizeRef.current = mergePreviewResult.fileSize;
        const defaultRes: Record<string, "overwrite" | "keep"> = {};
        for (const ticker of mergePreviewResult.conflicts) {
          defaultRes[ticker] = "keep";
        }
        setResolutions(defaultRes);
        setMergeStep(mergePreviewResult.conflicts.length > 0 ? "resolving" : "preview");
        setMergeResult(null);
        setMergeError(null);
        clearMergePreview();
      } else {
        resetState();
      }
    }
  };

  // The stale-data banner's "Upload workbook…" button opens this dialog.
  const handleOpenRef = useRef(handleOpen);
  handleOpenRef.current = handleOpen;
  useEffect(() => {
    const onOpen = () => handleOpenRef.current(true);
    const onClose = () => handleOpenRef.current(false);
    window.addEventListener(OPEN_DATA_MANAGER_EVENT, onOpen);
    window.addEventListener(CLOSE_DATA_MANAGER_EVENT, onClose);
    return () => { window.removeEventListener(OPEN_DATA_MANAGER_EVENT, onOpen); window.removeEventListener(CLOSE_DATA_MANAGER_EVENT, onClose); };
  }, []);

  // Helper: inject parsed data directly into client caches (static mode fallback)
  const injectParsedIntoClientCache = useCallback((
    parsed: ParsedWorkbook,
    mode: "replace" | "merge",
  ) => {
    if (mode === "replace") {
      clearTickerDataCache();
    }

    // Inject ticker data (convert RLE → tuple format)
    for (const [ticker, rleData] of Object.entries(parsed.tickerData)) {
      const tuples = rleToTuples(rleData);
      injectTickerData(ticker, tuples);
    }

    // Inject metadata (pass mode so merge properly unions)
    injectDates(parsed.dates, mode);
    injectEvents(parsed.events, mode);
    injectTickers(parsed.tickers, mode);

    // Invalidate ALL React Query caches so every component re-fetches from
    // the now-updated dataService caches instead of showing stale data.
    queryClient.invalidateQueries();
  }, []);

  // Helper: send parsed data to backend using chunked protocol
  const sendParsedToBackend = useCallback(async (
    parsed: import("@/lib/excelParser").ParsedWorkbook,
    mode: "replace" | "merge",
  ): Promise<{ ok: boolean; tickers: number; dates: number; events: number; error?: string }> => {
    // Step 1: Start ingest session
    const startResp = await apiRequest("POST", "/api/data/ingest/start", {
      mode,
      dataMode: uploadDataMode,
      workbookName: parsed.workbookName,
      dates: parsed.dates,
      events: parsed.events,
    });
    if (!startResp.ok) {
      const err = await startResp.json();
      throw new Error(err.error || "Failed to start ingest");
    }

    // Step 2: Send ticker data in chunks of ~20 tickers each
    const CHUNK_SIZE = 20;
    const tickerKeys = Object.keys(parsed.tickerData);
    for (let i = 0; i < tickerKeys.length; i += CHUNK_SIZE) {
      const chunkKeys = tickerKeys.slice(i, i + CHUNK_SIZE);
      const chunkData: Record<string, Record<string, (number | string)[]>> = {};
      const chunkTickers: typeof parsed.tickers = [];

      for (const key of chunkKeys) {
        chunkData[key] = parsed.tickerData[key];
        const meta = parsed.tickers.find(t => t.ticker === key);
        if (meta) chunkTickers.push(meta);
      }

      setParseProgress({
        phase: "done",
        current: Math.min(i + CHUNK_SIZE, tickerKeys.length),
        total: tickerKeys.length,
        message: `Sending ${Math.min(i + CHUNK_SIZE, tickerKeys.length)}/${tickerKeys.length} tickers...`,
      });

      const chunkResp = await apiRequest("POST", "/api/data/ingest/chunk", {
        tickers: chunkTickers,
        tickerData: chunkData,
      });
      if (!chunkResp.ok) {
        const err = await chunkResp.json();
        throw new Error(err.error || `Failed at chunk ${i}`);
      }
    }

    // Step 3: Finish
    setParseProgress({ phase: "done", current: 0, total: 0, message: "Finalizing..." });
    const finishResp = await apiRequest("POST", "/api/data/ingest/finish");
    const result = await finishResp.json();
    if (!finishResp.ok) {
      throw new Error(result.error || "Failed to finalize ingest");
    }
    // An upload into the other data mode switched the server to it.
    followServerDataMode().then((st) => {
      if (st) toast({ title: `Now in ${DATA_MODE_LABEL[st.active]} mode`, description: `${st.modes[st.active].tickers} names — reloading…` });
    });
    return result;
  }, [uploadDataMode, toast]);

  // Helper: upload file to server-parse endpoint with form data
  const serverParseUpload = useCallback(async (
    file: File,
    mode: string,
    mergeMode?: string,
    resolutions?: Record<string, string>,
  ): Promise<Response> => {
    const formData = new FormData();
    formData.append("workbook", file);
    formData.append("mode", mode);
    if (mergeMode) formData.append("mergeMode", mergeMode);
    formData.append("ratioSource", ratioSource);
    if (uploadDataMode) formData.append("dataMode", uploadDataMode);
    if (resolutions) formData.append("resolutions", JSON.stringify(resolutions));
    const baseUrl = API_BASE || "";
    return fetch(`${baseUrl}/api/data/server-parse`, {
      method: "POST",
      body: formData,
    });
  }, [ratioSource, uploadDataMode]);

  // Helper: poll parse progress from server while upload/parse is running
  const startProgressPolling = useCallback((abortSignal: AbortSignal) => {
    const baseUrl = API_BASE || "";
    const poll = () => {
      if (abortSignal.aborted) return;
      fetch(`${baseUrl}/api/data/parse-progress`)
        .then(r => r.json())
        .then(data => {
          if (abortSignal.aborted) return;
          if (data.active && data.total > 0) {
            setParseProgress({
              phase: "reading",
              current: data.current,
              total: data.total,
              message: `Parsing ticker ${data.current}/${data.total}: ${data.ticker || "..."}`,
            });
          }
          if (!abortSignal.aborted) {
            setTimeout(poll, 1000);
          }
        })
        .catch(() => {
          if (!abortSignal.aborted) setTimeout(poll, 2000);
        });
    };
    // Delay first poll to give server time to start Python
    setTimeout(poll, 2000);
  }, []);

  // ── Replace upload (supports multiple files) ──
  const handleReplaceUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    setUploading(true);
    setUploadResult(null);
    setUploadError(null);
    setParseProgress(null);

    try {
      const names = files.map(f => f.name).join(", ");
      const totalMB = (files.reduce((s, f) => s + f.size, 0) / (1024 * 1024)).toFixed(1);
      console.log(`Uploading ${files.length} file(s): ${names} (${totalMB} MB total)...`);

      const hasBackend = await checkBackend();
      if (hasBackend) {
        try {
          if (files.length > 1) {
            // Batch upload — all files in one request
            await startBatchUpload(files, "replace");
          } else {
            await startBackgroundUpload(files[0], "replace");
          }
          toast({
            title: `Upload started (${files.length} file${files.length > 1 ? "s" : ""})`,
            description: "Processing in the background — you can close this panel and keep using the app.",
          });
          setUploading(false);
          setParseProgress(null);
          if (fileInputRef.current) fileInputRef.current.value = "";
          return;
        } catch (serverErr: any) {
          console.warn("Background upload failed, trying client-side parse:", serverErr);
        }
      }

      // Fallback: client-side parse (single file only)
      const file = files[0];
      setParseProgress({ phase: "reading", current: 0, total: 1, message: `Parsing ${file.name} locally...` });
      const parsed = await parseWorkbook(file, (p) => setParseProgress(p));
      console.log(`Parsed: ${parsed.tickers.length} tickers, ${parsed.dates.length} dates`);

      if (hasBackend) {
        try {
          const data = await sendParsedToBackend(parsed, "replace");
          setUploadResult(`Successfully loaded ${data.tickers} tickers with ${data.dates} dates.`);
          toast({ title: "Data replaced", description: `${data.tickers} tickers, ${data.dates} dates loaded.` });
          fetchStatus();
          clearAllCaches();
          queryClient.invalidateQueries();
          return;
        } catch (_) {}
      }

      // Last resort: client-side injection
      injectParsedIntoClientCache(parsed, "replace");
      setUploadResult(
        `Loaded ${parsed.tickers.length} tickers with ${parsed.dates.length} dates. Session-only — will reset on page refresh.`
      );
      toast({ title: "Data loaded (session-only)", description: `${parsed.tickers.length} tickers loaded.` });
      fetchStatus();
    } catch (err: any) {
      setUploadError(`Error: ${err.message}`);
      console.error("Upload error:", err);
    } finally {
      setUploading(false);
      setParseProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [fetchStatus, toast, sendParsedToBackend, checkBackend, injectParsedIntoClientCache, parseWorkbook, serverParseUpload, startProgressPolling, startBackgroundUpload, startBatchUpload]);

  // ── Update upload: merge BY DATE (server batch job, mode "update") ──
  // The workbook's dates overwrite; every older date is kept — for daily
  // short-window refreshes (e.g. a Bloomberg workbook pulling the last 2 weeks).
  const handleUpdateUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadError(null);
    try {
      if (!(await checkBackend())) {
        setUploadError("Update uploads need the backend server.");
        return;
      }
      await startBatchUpload(files, "update");
      toast({
        title: `Updating from ${files.length} workbook${files.length > 1 ? "s" : ""}`,
        description: "Only the dates in the file are refreshed — older history is kept.",
      });
    } catch (err: any) {
      setUploadError(`Error: ${err.message}`);
    } finally {
      if (updateFileInputRef.current) updateFileInputRef.current.value = "";
    }
  }, [checkBackend, startBatchUpload, toast]);

  // Store the parsed workbook data for merge flow
  const parsedWorkbookRef = useRef<import("@/lib/excelParser").ParsedWorkbook | null>(null);
  // Store server-side preview data for merge apply
  const serverTempPathRef = useRef<string | null>(null);
  const mergeFileRef = useRef<File | null>(null);
  const mergeWorkbookNameRef = useRef<string>("");
  const mergeFileSizeRef = useRef<number>(0);

  // ── Merge upload phase 1: Preview (server-side or client-side) ──
  // Now supports multiple files — if >1 file, use batch endpoint directly (skip preview)
  const handleMergeUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    setMergeStep("uploading");
    setMergeResult(null);
    setMergeError(null);
    setPreview(null);
    setParseProgress(null);
    parsedWorkbookRef.current = null;
    serverTempPathRef.current = null;

    // Multi-file: batch upload in merge mode (no preview, just merge all)
    if (files.length > 1) {
      try {
        const hasBackend = await checkBackend();
        if (hasBackend) {
          await startBatchUpload(files, "merge");
          toast({
            title: `Merging ${files.length} workbooks`,
            description: "Processing in the background — you can close this panel and keep using the app.",
          });
          setMergeStep("idle");
          setParseProgress(null);
          if (mergeFileInputRef.current) mergeFileInputRef.current.value = "";
          return;
        } else {
          setMergeError("Multi-file upload requires a backend server.");
          setMergeStep("idle");
          return;
        }
      } catch (err: any) {
        setMergeError(err.message || "Batch upload error");
        setMergeStep("idle");
        if (mergeFileInputRef.current) mergeFileInputRef.current.value = "";
        return;
      }
    }

    // Single file: existing preview flow
    const file = files[0];
    mergeFileRef.current = file;
    mergeWorkbookNameRef.current = file.name;
    mergeFileSizeRef.current = file.size;

    try {
      const hasBackend = await checkBackend();

      if (hasBackend) {
        try {
          await startBackgroundUpload(file, "merge-preview");
          toast({
            title: "Analyzing workbook",
            description: "Parsing in the background — you can close this panel and keep using the app. Re-open to see the merge preview.",
          });
          setMergeStep("idle");
          setParseProgress(null);
          if (mergeFileInputRef.current) mergeFileInputRef.current.value = "";
          return;
        } catch (serverErr: any) {
          console.warn("Background merge-preview failed, falling back to client-side:", serverErr);
        }
      }

      // Fallback: client-side parse (blocking — stays in dialog)
      const parsed = await parseWorkbook(file, (p) => setParseProgress(p));
      parsedWorkbookRef.current = parsed;

      // Determine conflicts
      let existingTickers: string[] = [];
      const cachedTickers = getTickersCacheSync();
      if (cachedTickers && cachedTickers.length > 0) {
        existingTickers = cachedTickers.map(t => t.ticker);
      } else {
        try {
          if (hasBackend) {
            const resp = await apiRequest("GET", "/api/tickers");
            const tickers = await resp.json();
            existingTickers = tickers.map((t: any) => t.ticker);
          } else {
            const resp = await fetch("data/tickers.json");
            if (resp.ok) {
              const tickers = await resp.json();
              existingTickers = tickers.map((t: any) => t.ticker);
            }
          }
        } catch (_) {}
      }

      const existingSet = new Set(existingTickers);
      const conflicts = parsed.tickers.filter(t => existingSet.has(t.ticker)).map(t => t.ticker);
      const newOnly = parsed.tickers.filter(t => !existingSet.has(t.ticker)).map(t => t.ticker);

      setPreview({
        newTickers: newOnly,
        conflicts,
        totalNew: newOnly.length,
        totalExisting: existingTickers.length,
        newEventTickers: Object.keys(parsed.events).filter(t => new Set(parsed.tickers.map(t => t.ticker)).has(t)).length,
        tempDir: "__client_parsed__",
      });

      const defaultRes: Record<string, "overwrite" | "keep"> = {};
      for (const ticker of conflicts) {
        defaultRes[ticker] = "keep";
      }
      setResolutions(defaultRes);
      setMergeStep(conflicts.length > 0 ? "resolving" : "preview");
    } catch (err: any) {
      setMergeError(err.message || "Parse error");
      setMergeStep("idle");
    } finally {
      setParseProgress(null);
      if (mergeFileInputRef.current) mergeFileInputRef.current.value = "";
    }
  }, [toast, checkBackend, parseWorkbook, startBackgroundUpload, startBatchUpload]);

  // ── Merge upload phase 2: Apply ──
  const handleMergeApply = useCallback(async () => {
    if (!preview) return;

    setMergeStep("merging");
    setMergeError(null);

    try {
      const added = preview.newTickers.length;
      const overwritten = Object.values(resolutions).filter(v => v === "overwrite").length;
      const kept = Object.values(resolutions).filter(v => v === "keep").length;

      const hasBackend = await checkBackend();

      // Path A: Server-side merge (data already parsed on server)
      if (serverTempPathRef.current && hasBackend) {
        try {
          setParseProgress({ phase: "done", current: 0, total: 0, message: "Applying merge on server..." });
          const resp = await apiRequest("POST", "/api/data/server-merge-apply", {
            tempPath: serverTempPathRef.current,
            mergeMode: "merge",
            dataMode: uploadDataMode,
            resolutions: JSON.stringify(resolutions),
            workbookName: mergeWorkbookNameRef.current,
            fileSize: mergeFileSizeRef.current,
          });
          const data = await resp.json();
          if (resp.ok && data.ok) {
            const parts = [];
            if (data.added > 0) parts.push(`${data.added} new`);
            if (data.overwritten > 0) parts.push(`${data.overwritten} overwritten`);
            if (data.kept > 0) parts.push(`${data.kept} kept`);
            const summary = `Merged: ${parts.join(", ")}. Total: ${data.tickers} tickers, ${data.dates} dates.`;
            setMergeResult(summary);
            setMergeStep("done");
            toast({ title: "Workbooks merged", description: summary });
            fetchStatus();
            clearAllCaches();
            queryClient.invalidateQueries();
            followServerDataMode().then((st) => {
              if (st) toast({ title: `Now in ${DATA_MODE_LABEL[st.active]} mode`, description: `${st.modes[st.active].tickers} names — reloading…` });
            });
            serverTempPathRef.current = null;
            parsedWorkbookRef.current = null;
            return;
          }
          throw new Error(data.error || "Server merge failed");
        } catch (serverErr: any) {
          console.warn("Server merge-apply failed:", serverErr);
          setMergeError(serverErr.message);
          setMergeStep("resolving");
          return;
        } finally {
          setParseProgress(null);
        }
      }

      // Path B: Client-side parsed data
      if (!parsedWorkbookRef.current) {
        setMergeError("No parsed data available. Please re-upload the workbook.");
        setMergeStep("idle");
        return;
      }

      const parsed = parsedWorkbookRef.current;

      // Filter tickerData based on resolutions
      const conflictSet = new Set(preview.conflicts);
      const filteredTickerData: Record<string, Record<string, (number | string)[]>> = {};
      const filteredTickers: typeof parsed.tickers = [];

      for (const t of parsed.tickers) {
        if (conflictSet.has(t.ticker)) {
          if (resolutions[t.ticker] === "overwrite") {
            filteredTickerData[t.ticker] = parsed.tickerData[t.ticker];
            filteredTickers.push(t);
          }
        } else {
          filteredTickerData[t.ticker] = parsed.tickerData[t.ticker];
          filteredTickers.push(t);
        }
      }

      const filteredParsed: import("@/lib/excelParser").ParsedWorkbook = {
        tickers: filteredTickers,
        dates: parsed.dates,
        events: parsed.events,
        tickerData: filteredTickerData,
        workbookName: parsed.workbookName,
      };

      if (hasBackend) {
        try {
          const data = await sendParsedToBackend(filteredParsed, "merge");
          const parts = [];
          if (added > 0) parts.push(`${added} new`);
          if (overwritten > 0) parts.push(`${overwritten} overwritten`);
          if (kept > 0) parts.push(`${kept} kept`);
          const summary = `Merged: ${parts.join(", ")}. Total: ${data.tickers} tickers, ${data.dates} dates.`;
          setMergeResult(summary);
          setMergeStep("done");
          toast({ title: "Workbooks merged", description: summary });
          fetchStatus();
          clearAllCaches();
          queryClient.invalidateQueries();
          parsedWorkbookRef.current = null;
          return;
        } catch (backendErr: any) {
          console.warn("Backend merge failed, falling back to client injection:", backendErr);
        }
      }

      // Last resort: client-side injection
      injectParsedIntoClientCache(filteredParsed, "merge");
      const parts = [];
      if (added > 0) parts.push(`${added} new`);
      if (overwritten > 0) parts.push(`${overwritten} overwritten`);
      if (kept > 0) parts.push(`${kept} kept`);
      const summary = `Merged: ${parts.join(", ")}. ${filteredTickers.length} tickers. Session-only.`;
      setMergeResult(summary);
      setMergeStep("done");
      toast({ title: "Merged (session-only)", description: `${parts.join(", ")}` });
      fetchStatus();
      parsedWorkbookRef.current = null;
    } catch (err: any) {
      setMergeError(err.message || "Merge error");
      setMergeStep("resolving");
    }
  }, [preview, resolutions, fetchStatus, toast, sendParsedToBackend, checkBackend, injectParsedIntoClientCache]);

  const toggleResolution = (ticker: string) => {
    setResolutions(prev => ({
      ...prev,
      [ticker]: prev[ticker] === "overwrite" ? "keep" : "overwrite",
    }));
  };

  const setAllResolutions = (value: "overwrite" | "keep") => {
    if (!preview) return;
    const updated: Record<string, "overwrite" | "keep"> = {};
    for (const ticker of preview.conflicts) {
      updated[ticker] = value;
    }
    setResolutions(updated);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogTrigger asChild>
        <button
          className="flex items-center gap-1.5 px-2 py-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
          title="Manage data"
          data-testid="data-manager-btn"
        >
          <Database className="w-3 h-3" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base">Data Management</DialogTitle>
        </DialogHeader>

        {/* First-time users: what each upload expects, cell by cell */}
        <div className="flex items-center gap-2 -mt-1">
          <ExcelFormatGuide />
          <span className="text-[11px] text-muted-foreground">New here? Start with the layout guide for FactSet, Bloomberg and fundamentals workbooks.</span>
        </div>

        {/* ═══ MARKET DATA (prices, estimates, multiples — per vendor mode) ═══ */}
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" data-testid="dm-section-market">
          <Database className="w-3 h-3" />
          Market data
        </div>

        {/* Current data status */}
        <div className="rounded-md border border-border bg-muted/30 p-3 space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
            <Database className="w-3 h-3" />
            Current Data
            {loading && <Loader2 className="w-3 h-3 animate-spin" />}
          </div>
          <DataModeSwitch variant="inline" />
          {status ? (
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
              <div>
                <span className="text-muted-foreground">Tickers:</span>{" "}
                <span className="font-medium">{status.tickers}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Dates:</span>{" "}
                <span className="font-medium">{status.dates}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Latest date:</span>{" "}
                <span className="font-medium">{status.lastDate || "N/A"}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Last updated:</span>{" "}
                <span className="font-medium">
                  {status.lastUpdated ? formatMoment(status.lastUpdated, tv) : "never (no upload in this mode)"}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">Loading...</div>
          )}
        </div>

        {/* Which vendor's dataset the upload goes into (Bloomberg / FactSet) */}
        <DataModeUploadPicker />

        {/* Upload mode selector */}
        <div className="flex gap-2">
          <button
            className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
              uploadMode === "merge"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            onClick={() => { setUploadMode("merge"); resetState(); }}
          >
            <GitMerge className="w-3.5 h-3.5" />
            Merge Workbook
          </button>
          <button
            className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
              uploadMode === "replace"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            onClick={() => { setUploadMode("replace"); resetState(); }}
          >
            <Replace className="w-3.5 h-3.5" />
            Replace All
          </button>
          <button
            className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
              uploadMode === "update"
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
            onClick={() => { setUploadMode("update"); resetState(); }}
            data-testid="upload-mode-update"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Update Dates
          </button>
        </div>

        {uploadDataMode !== "factset" && <RatioSourcePanel />}

        {/* Market-data upload mode */}

        {/* ═══ UPDATE MODE (merge by date) ═══ */}
        {uploadMode === "update" && (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground leading-relaxed">
              Upload one or more workbooks to <strong>refresh only the dates they contain</strong>. Values on those dates are
              overwritten; all older history, other metrics and other tickers are kept. Use this for daily refreshes with a short
              date window (e.g. the Bloomberg workbook with Settings → Start date set to <code>=TODAY()-14</code>). New tickers are added.
            </div>
            <input
              ref={updateFileInputRef}
              type="file"
              accept=".xlsb,.xlsx,.xlsm"
              multiple
              className="hidden"
              onChange={handleUpdateUpload}
              data-testid="update-file-input"
            />
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => updateFileInputRef.current?.click()}
              disabled={activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error"}
              data-testid="update-workbook-btn"
            >
              <Upload className="w-3.5 h-3.5 mr-1.5" />
              Upload &amp; Update Dates
            </Button>
            {activeJob && (activeJob.status === "uploading" || activeJob.status === "parsing" || activeJob.status === "writing") && (
              <div className="flex items-start gap-2 text-xs text-primary bg-primary/10 rounded-md p-2" data-testid="update-status">
                <Loader2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 animate-spin" />
                <div>
                  {activeJob.status === "uploading" ? `Uploading ${activeJob.workbookName}...` : `Processing ${activeJob.workbookName}...`}
                  <br />
                  <span className="text-primary dark:text-primary/75 text-[10px]">You can close this panel and keep using the app.</span>
                </div>
              </div>
            )}
            {activeJob && activeJob.status === "complete" && !activeJob.result?.compareOnly && (
              <div className="flex items-start gap-2 text-xs text-green-800 dark:text-green-400 bg-green-400/10 rounded-md p-2" data-testid="update-status">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>Updated. {activeJob.result?.tickers} tickers, {activeJob.result?.dates} dates on file.</div>
              </div>
            )}
            {(uploadError || (activeJob && activeJob.status === "error")) && (
              <div className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 rounded-md p-2" data-testid="update-status">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>{uploadError || activeJob?.error}</div>
              </div>
            )}
          </div>
        )}

        {/* ═══ MERGE MODE ═══ */}
        {uploadMode === "merge" && (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground leading-relaxed">
              Upload one or more workbooks to <strong>add their tickers</strong> to the existing data. Select multiple files at once to batch-merge them all. Single-file uploads show a conflict preview first.
            </div>

            {/* Step 1: Upload */}
            {(mergeStep === "idle" || mergeStep === "uploading") && (
              <>
                <input
                  ref={mergeFileInputRef}
                  type="file"
                  accept=".xlsb,.xlsx,.xlsm,.xls"
                  multiple
                  className="hidden"
                  onChange={handleMergeUpload}
                  data-testid="merge-file-input"
                />
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => mergeFileInputRef.current?.click()}
                  disabled={mergeStep === "uploading"}
                  data-testid="merge-upload-btn"
                >
                  {mergeStep === "uploading" ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      {parseProgress ? parseProgress.message : "Parsing workbook(s)..."}
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5 mr-1.5" />
                      Select Workbook(s) to Merge
                    </>
                  )}
                </Button>
              </>
            )}

            {/* Step 2: Preview (no conflicts) */}
            {mergeStep === "preview" && preview && (
              <div className="space-y-3">
                <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2">
                  <div className="text-xs font-medium flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-green-400" />
                    No conflicts found
                  </div>
                  <div className="text-xs text-muted-foreground">
                    <strong>{preview.newTickers.length}</strong> new ticker{preview.newTickers.length !== 1 ? "s" : ""} will be added.
                  </div>
                  {preview.fundamentalsFound && (
                    <div className="text-xs text-muted-foreground" data-testid="merge-fundamentals-found">
                      Also found <strong>fundamentals sheets</strong> for {preview.fundamentalsFound.tickers.join(", ")} ({preview.fundamentalsFound.metrics} series) — merged into the shared fundamentals store on apply.
                    </div>
                  )}
                  {preview.newTickers.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {preview.newTickers.map(t => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-green-400/10 text-green-800 dark:text-green-400 text-[10px] font-mono">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="flex-1" onClick={() => { setMergeStep("idle"); setPreview(null); }}>
                    Cancel
                  </Button>
                  <Button size="sm" className="flex-1" onClick={handleMergeApply}>
                    <GitMerge className="w-3.5 h-3.5 mr-1.5" />
                    Merge {preview.newTickers.length} Ticker{preview.newTickers.length !== 1 ? "s" : ""}
                  </Button>
                </div>
              </div>
            )}

            {/* Step 3: Conflict resolution */}
            {mergeStep === "resolving" && preview && (
              <div className="space-y-3">
                {/* New tickers summary */}
                {preview.newTickers.length > 0 && (
                  <div className="rounded-md border border-border bg-muted/30 p-2.5">
                    <div className="text-xs text-muted-foreground mb-1">
                      <strong className="text-green-400">{preview.newTickers.length}</strong> new ticker{preview.newTickers.length !== 1 ? "s" : ""} will be added:
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {preview.newTickers.map(t => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-green-400/10 text-green-800 dark:text-green-400 text-[10px] font-mono">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Conflicts */}
                <div className="rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5 space-y-2">
                  <div className="text-xs font-medium text-orange-400 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {preview.conflicts.length} ticker{preview.conflicts.length !== 1 ? "s" : ""} already exist{preview.conflicts.length === 1 ? "s" : ""}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    For each conflict, choose whether to <strong>overwrite</strong> with new data or <strong>keep</strong> the existing data.
                  </div>

                  {/* Bulk actions */}
                  <div className="flex gap-2 pb-1 border-b border-border">
                    <button
                      className="text-[10px] text-muted-foreground hover:text-foreground underline"
                      onClick={() => setAllResolutions("overwrite")}
                    >
                      Overwrite all
                    </button>
                    <button
                      className="text-[10px] text-muted-foreground hover:text-foreground underline"
                      onClick={() => setAllResolutions("keep")}
                    >
                      Keep all
                    </button>
                  </div>

                  {/* Conflict list */}
                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {preview.conflicts.map(ticker => {
                      const isOverwrite = resolutions[ticker] === "overwrite";
                      return (
                        <div
                          key={ticker}
                          className={`flex items-center justify-between px-2 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                            isOverwrite
                              ? "bg-orange-500/10 hover:bg-orange-500/15"
                              : "bg-muted/40 hover:bg-muted/60"
                          }`}
                          onClick={() => toggleResolution(ticker)}
                        >
                          <div className="flex items-center gap-2">
                            <Checkbox
                              checked={isOverwrite}
                              onCheckedChange={() => toggleResolution(ticker)}
                              className="h-3.5 w-3.5"
                            />
                            <span className="font-mono font-medium">{ticker}</span>
                          </div>
                          <span className={`text-[10px] font-medium ${isOverwrite ? "text-orange-400" : "text-muted-foreground"}`}>
                            {isOverwrite ? "overwrite" : "keep existing"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="flex-1" onClick={() => { setMergeStep("idle"); setPreview(null); }}>
                    Cancel
                  </Button>
                  <Button size="sm" className="flex-1" onClick={handleMergeApply}>
                    <GitMerge className="w-3.5 h-3.5 mr-1.5" />
                    Apply Merge
                  </Button>
                </div>
              </div>
            )}

            {/* Step 4: Merging */}
            {mergeStep === "merging" && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground p-3">
                <Loader2 className="w-4 h-4 animate-spin" />
                Merging workbooks...
              </div>
            )}

            {/* Step 5: Done */}
            {mergeStep === "done" && mergeResult && (
              <div className="flex items-start gap-2 text-xs text-green-800 dark:text-green-400 bg-green-400/10 rounded-md p-2.5">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>
                  {mergeResult}
                  <br />
                  <span className="text-green-400 dark:text-green-400/70 text-[10px]">Close this dialog to see the updated data across all tabs.</span>
                </div>
              </div>
            )}

            {mergeError && (
              <div className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 rounded-md p-2">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>{mergeError}</div>
              </div>
            )}

            {/* Batch job progress (shown when multi-file merge is running) */}
            {activeJob && activeJob.batchTotal && activeJob.batchTotal > 1 && (activeJob.status === "uploading" || activeJob.status === "parsing" || activeJob.status === "writing") && (
              <div className="flex items-start gap-2 text-xs text-primary bg-primary/10 rounded-md p-2">
                <Loader2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 animate-spin" />
                <div>
                  Processing workbook {activeJob.batchCurrent || 1}/{activeJob.batchTotal}: {activeJob.batchWorkbooks?.[Math.max(0, (activeJob.batchCurrent || 1) - 1)] || "..."}
                  <br />
                  <span className="text-primary dark:text-primary/75 text-[10px]">You can close this panel and keep using the app.</span>
                </div>
              </div>
            )}

            {activeJob && activeJob.batchTotal && activeJob.batchTotal > 1 && activeJob.status === "complete" && (
              <div className="flex items-start gap-2 text-xs text-green-800 dark:text-green-400 bg-green-400/10 rounded-md p-2.5">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>
                  Merged {activeJob.result?.tickers} tickers with {activeJob.result?.dates} dates.
                  {activeJob.batchResults && (
                    <>
                      <br />
                      <span className="text-green-400 dark:text-green-400/80 text-[10px]">
                        {activeJob.batchResults.filter(r => r.status === "ok").length}/{activeJob.batchTotal} workbooks processed successfully.
                      </span>
                    </>
                  )}
                  <br />
                  <span className="text-green-400 dark:text-green-400/70 text-[10px]">Close this dialog to see the updated data across all tabs.</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ═══ REPLACE MODE ═══ */}
        {uploadMode === "replace" && (
          <div className="space-y-3">
            <div className="text-xs text-muted-foreground leading-relaxed">
              Upload one or more workbooks to <strong>replace all</strong> existing ticker data. The first file wipes existing data; additional files are merged in.
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsb,.xlsx,.xlsm,.xls"
              multiple
              className="hidden"
              onChange={handleReplaceUpload}
              data-testid="workbook-file-input"
            />
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || (activeJob != null && activeJob.status !== "complete" && activeJob.status !== "error")}
              data-testid="upload-workbook-btn"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                  {parseProgress ? parseProgress.message : "Processing workbook(s)..."}
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5 mr-1.5" />
                  Upload &amp; Replace All Data
                </>
              )}
            </Button>

            {/* Show background job status */}
            {activeJob && (activeJob.status === "uploading" || activeJob.status === "parsing" || activeJob.status === "writing") && (
              <div className="flex items-start gap-2 text-xs text-primary bg-primary/10 rounded-md p-2">
                <Loader2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 animate-spin" />
                <div>
                  {activeJob.status === "uploading" && `Uploading ${activeJob.batchTotal && activeJob.batchTotal > 1 ? `${activeJob.batchTotal} workbooks` : activeJob.workbookName}...`}
                  {activeJob.status === "parsing" && activeJob.batchTotal && activeJob.batchTotal > 1
                    ? `Processing workbook ${activeJob.batchCurrent || 1}/${activeJob.batchTotal}: ${activeJob.batchWorkbooks?.[Math.max(0, (activeJob.batchCurrent || 1) - 1)] || "..."}`
                    : activeJob.status === "parsing" && activeJob.progress && activeJob.progress.total > 0
                      ? `Parsing ${activeJob.progress.current}/${activeJob.progress.total}: ${activeJob.progress.ticker}`
                      : activeJob.status === "parsing" && `Parsing ${activeJob.workbookName}...`}
                  {activeJob.status === "writing" && "Finalizing..."}
                  <br />
                  <span className="text-primary dark:text-primary/75 text-[10px]">You can close this panel and keep using the app. Progress is shown in the nav bar.</span>
                </div>
              </div>
            )}

            {activeJob && activeJob.status === "complete" && !activeJob.result?.compareOnly && (
              <div className="flex items-start gap-2 text-xs text-green-800 dark:text-green-400 bg-green-400/10 rounded-md p-2">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>
                  Successfully loaded {activeJob.result?.tickers} tickers with {activeJob.result?.dates} dates.
                  {activeJob.batchTotal && activeJob.batchTotal > 1 && activeJob.batchResults && (
                    <>
                      <br />
                      <span className="text-green-400 dark:text-green-400/80 text-[10px]">
                        {activeJob.batchResults.filter(r => r.status === "ok").length}/{activeJob.batchTotal} workbooks processed successfully.
                        {activeJob.batchResults.some(r => r.status !== "ok") && (
                          <> {activeJob.batchResults.filter(r => r.status !== "ok").length} had errors.</>
                        )}
                      </span>
                    </>
                  )}
                  <br />
                  <span className="text-green-400 dark:text-green-400/70 text-[10px]">Close this dialog to see the updated data across all tabs.</span>
                </div>
              </div>
            )}

            {activeJob && activeJob.status === "error" && (
              <div className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 rounded-md p-2">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>Background upload failed: {activeJob.error}</div>
              </div>
            )}

            {uploadResult && !activeJob && (
              <div className="flex items-start gap-2 text-xs text-green-800 dark:text-green-400 bg-green-400/10 rounded-md p-2">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>
                  {uploadResult}
                  <br />
                  <span className="text-green-400 dark:text-green-400/70 text-[10px]">Close this dialog to see the updated data across all tabs.</span>
                </div>
              </div>
            )}

            {uploadError && !activeJob && (
              <div className="flex items-start gap-2 text-xs text-destructive bg-destructive/10 rounded-md p-2">
                <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                <div>{uploadError}</div>
              </div>
            )}
          </div>
        )}

        {/* Data Sources audit panel */}
        <div className="rounded-md border border-border">
          <button
            className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
            onClick={() => {
              const next = !sourcesOpen;
              setSourcesOpen(next);
              if (next && !sourcesData) fetchSources();
            }}
            data-testid="sources-toggle"
          >
            <div className="flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Uploaded market-data workbooks (this mode) — which upload each ticker's prices and estimates came from
            </div>
            {sourcesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>

          {sourcesOpen && (
            <div className="border-t border-border px-3 pb-3 pt-2 space-y-2">
              {sourcesLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Loading sources...
                </div>
              ) : sourcesData ? (
                <>
                  {/* Workbook summary cards */}
                  {sourcesData.workbooks.length === 0 ? (
                    <div className="text-xs text-muted-foreground py-1">No source data available yet. Upload a workbook to start tracking.</div>
                  ) : (
                    <>
                      {/* Stale-data summary banner */}
                      {(() => {
                        const staleTickers = Object.entries(sourcesData.sources).filter(([, info]) => isStale(info.uploadedAt));
                        if (staleTickers.length === 0) return null;
                        return (
                          <div className="flex items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-400">
                            <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                            <span>
                              <strong>{staleTickers.length}</strong> ticker{staleTickers.length !== 1 ? "s" : ""} uploaded more than {STALE_DAYS} days ago
                            </span>
                          </div>
                        );
                      })()}

                      {sourcesData.workbooks.map(wb => {
                        const isExpanded = expandedWorkbooks.has(wb.name);
                        const wbStale = isStale(wb.uploadedAt);
                        const filteredTickers = sourcesFilter
                          ? wb.tickers.filter(t => t.toLowerCase().includes(sourcesFilter.toLowerCase()))
                          : wb.tickers;
                        return (
                          <div key={wb.name} className={`rounded border ${wbStale ? "border-red-500/40 bg-red-500/5" : "border-border bg-muted/20"}`}>
                            <div className="flex items-center gap-2 px-2.5 py-2">
                              <button
                                className="flex items-center gap-2 flex-1 min-w-0 text-left"
                                onClick={() => toggleWorkbook(wb.name)}
                              >
                                {isExpanded ? <ChevronDown className="w-3 h-3 text-muted-foreground flex-shrink-0" /> : <ChevronRight className="w-3 h-3 text-muted-foreground flex-shrink-0" />}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-medium truncate" title={wb.name}>{wb.name}</span>
                                    {wbStale && (
                                      <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 text-[9px] font-semibold uppercase tracking-wide flex-shrink-0">
                                        <Clock className="w-2.5 h-2.5" />
                                        {daysAgo(wb.uploadedAt)}d old
                                      </span>
                                    )}
                                  </div>
                                  <div className={`text-[10px] flex gap-3 mt-0.5 ${wbStale ? "text-red-400 dark:text-red-400/85" : "text-muted-foreground"}`}>
                                    <span>{wb.tickers.length} ticker{wb.tickers.length !== 1 ? "s" : ""}</span>
                                    <span>{formatBytes(wb.totalSize)}</span>
                                    <span>{formatMoment(wb.uploadedAt, tv)}</span>
                                  </div>
                                </div>
                              </button>
                              <button
                                className="p-1 rounded hover:bg-red-500/15 text-muted-foreground hover:text-red-400 transition-colors flex-shrink-0"
                                onClick={(e) => { e.stopPropagation(); setWipeWorkbookName(wipeWorkbookName === wb.name ? null : wb.name); }}
                                title={`Remove ${wb.name}`}
                                data-testid={`remove-workbook-${wb.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* Per-workbook wipe confirmation */}
                            {wipeWorkbookName === wb.name && (
                              <div className="border-t border-red-500/30 bg-red-500/10 px-2.5 py-2 space-y-2">
                                <div className="text-[11px] text-red-400">
                                  Remove <strong>{wb.tickers.length}</strong> ticker{wb.tickers.length !== 1 ? "s" : ""} from <strong>{wb.name}</strong>? This cannot be undone.
                                </div>
                                <div className="flex gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="flex-1 h-6 text-[11px]"
                                    onClick={() => setWipeWorkbookName(null)}
                                    disabled={wipingWorkbook}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    variant="destructive"
                                    size="sm"
                                    className="flex-1 h-6 text-[11px]"
                                    onClick={() => handleWipeWorkbook(wb.name)}
                                    disabled={wipingWorkbook}
                                    data-testid={`confirm-remove-workbook-${wb.name}`}
                                  >
                                    {wipingWorkbook ? (
                                      <><Loader2 className="w-3 h-3 mr-1 animate-spin" />Removing...</>
                                    ) : (
                                      <><Trash2 className="w-3 h-3 mr-1" />Remove</>
                                    )}
                                  </Button>
                                </div>
                              </div>
                            )}

                            {isExpanded && (
                              <div className="border-t border-border px-2.5 py-2 space-y-1.5">
                                {/* Search filter */}
                                <div className="relative">
                                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
                                  <Input
                                    placeholder="Filter tickers..."
                                    className="h-6 text-[10px] pl-6"
                                    value={sourcesFilter}
                                    onChange={e => setSourcesFilter(e.target.value)}
                                  />
                                </div>

                                {/* Ticker table */}
                                <WorkbookTickerTable
                                  workbookName={wb.name}
                                  tickers={filteredTickers}
                                  sources={sourcesData.sources}
                                  tickerSort={tickerSort}
                                  isStale={isStale}
                                  daysAgo={daysAgo}
                                  formatBytes={formatBytes}
                                  onRequestDelete={(t) => setDeleteTickerReq({ ticker: t, nonce: Date.now() })}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </>
                  )}
                </>
              ) : (
                <div className="text-xs text-muted-foreground py-1">Failed to load sources.</div>
              )}
            </div>
          )}
        </div>

        {/* Wipe Data */}
        <div className="pt-1 border-t border-border">
          {!wipeConfirm ? (
            <button
              className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-red-400 transition-colors"
              onClick={() => setWipeConfirm(true)}
              data-testid="wipe-data-btn"
            >
              <Trash2 className="w-3 h-3" />
              Wipe All Data
            </button>
          ) : (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 p-2.5 space-y-2">
              <div className="text-xs text-red-400 font-medium">Are you sure?</div>
              <div className="text-[11px] text-red-400 dark:text-red-400/85">
                This will permanently delete all ticker data, dates, events, and source tracking. Saved workspaces will remain but have no data to display.
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={() => setWipeConfirm(false)}
                  disabled={wiping}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="flex-1 h-7 text-xs"
                  onClick={handleWipe}
                  disabled={wiping}
                  data-testid="wipe-confirm-btn"
                >
                  {wiping ? (
                    <><Loader2 className="w-3 h-3 mr-1.5 animate-spin" />Wiping...</>
                  ) : (
                    <><Trash2 className="w-3 h-3 mr-1.5" />Wipe Everything</>
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* ═══ TOOLS (series health, ticker renames) ═══ */}
        <div className="pt-1 border-t border-border" />

        {/* Series health — stale tickers/series, re-checked after each upload */}
        <SeriesHealthPanel refreshKey={uploadResult} />

        {/* Workbook names' prices — the workbook's, or the price database's with valuations rebuilt on them (step 6) */}
        <WorkbookPricesPanel />

        {/* Price sources — Charts' daily bars against the alert price database's, compared nightly */}
        <PriceSourcesPanel />

        {/* Names still on Yahoo — what Yahoo's removal would cost (one price source step 8) */}
        <YahooLeftPanel />

        {/* Ticker renames — carry a symbol change through every saved item */}
        <TickerRenamesPanel refreshKey={uploadResult} />

        {/* Delete one ticker (restorable) — same refresh as a workbook removal */}
        <DeleteTickerPanel
          refreshKey={uploadResult}
          request={deleteTickerReq}
          onChanged={() => {
            fetchStatus();
            if (sourcesData) fetchSources();
            clearAllCaches();
            queryClient.invalidateQueries();
          }}
        />

        {/* ═══ FUNDAMENTALS (shared by both modes): upload box + uploaded-workbooks box ═══ */}
        <div className="pt-1 border-t border-border" />
        <FundamentalsPanel onApplied={() => setUploadResult((r: any) => ({ ...(r ?? {}), fundamentalsAt: Date.now() }))} />

        {/* Tips */}
        <div className="text-[11px] text-muted-foreground space-y-1 pt-1 border-t border-border">
          <div className="font-medium">Tips:</div>
          <ul className="list-disc pl-4 space-y-0.5">
            <li><strong>Merge</strong> adds new tickers from a second workbook alongside existing data.</li>
            <li><strong>Replace</strong> wipes everything and loads fresh from one workbook.</li>
            <li>
              Market workbooks should have <code className="bg-muted px-0.5 rounded">_mktdata</code> sheets per ticker and a <code className="bg-muted px-0.5 rounded">Tickerlist</code> sheet (FactSet), or one BQL sheet per ticker (Bloomberg) —{" "}
              <ExcelFormatGuide trigger={<button className="underline hover:text-foreground" data-testid="excel-guide-tips-link">see the layout guide</button>} />.
            </li>
            <li>Fundamentals workbooks (one sheet per company) upload in the background — several at once — and show up in both modes.</li>
            <li>After upload, data is immediately available across all tabs.</li>
            <li>Your saved workspaces are not affected — they reference tickers by name.</li>
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Per-workbook ticker table in the Data Sources audit. Module-level so each
// expanded workbook gets its own column-filter state (several can be open).
const WB_TICKER_COLUMNS: FilterColumn<{ ticker: string; info: SourceInfo }>[] = [
  { key: "ticker", type: "text", label: "Ticker", get: (r) => r.ticker },
  { key: "dates", type: "num", label: "# dates", get: (r) => r.info.dates },
  { key: "metrics", type: "num", label: "# metrics", get: (r) => r.info.metrics },
  // Size cell shows B/KB/MB; filter in bytes so "> 500K" / "< 2M" read naturally.
  { key: "size", type: "num", label: "File size (bytes)", get: (r) => r.info.fileSize },
];

function WorkbookTickerTable({
  workbookName, tickers, sources, tickerSort, isStale, daysAgo, formatBytes, onRequestDelete,
}: {
  workbookName: string;
  tickers: string[];
  sources: Record<string, SourceInfo>;
  tickerSort: TableSort<string>;
  isStale: (iso: string) => boolean;
  daysAgo: (iso: string) => number;
  formatBytes: (bytes: number) => string;
  /** Row trash icon → the Delete-a-ticker panel, pre-filled. */
  onRequestDelete?: (ticker: string) => void;
}) {
  const slug = workbookName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "wb";
  const cf = useColumnFilters(WB_TICKER_COLUMNS, { persistKey: `datamanager-sources-${slug}` });
  const baseRows = useMemo(
    () => tickers.filter((t) => sources[t]).map((ticker) => ({ ticker, info: sources[ticker] })),
    [tickers, sources],
  );
  const filtered = useMemo(() => cf.apply(baseRows), [cf.apply, baseRows]);
  const shown = tickerSort.apply(filtered.map((r) => r.ticker), (ticker, key) => {
    const info = sources[ticker];
    switch (key) {
      case "ticker": return ticker;
      case "dates": return info?.dates ?? null;
      case "metrics": return info?.metrics ?? null;
      case "size": return info?.fileSize ?? null;
      default: return null;
    }
  }).map((ticker) => ({ ticker, info: sources[ticker] }));
  const btn = (key: string) => <ColumnFilterButton cf={cf} columnKey={key} rows={baseRows} />;
  return (
    <div className="max-h-48 overflow-y-auto">
      <ColumnFilterBar cf={cf} shown={filtered.length} total={baseRows.length} className="py-1" />
      <table className="w-full text-[10px]">
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr className="text-muted-foreground border-b border-border">
            <th className="text-left py-1 pr-2 font-medium"><SortHeader label="Ticker" columnKey="ticker" sort={tickerSort} filter={btn("ticker")} /></th>
            <th className="text-right py-1 px-2 font-medium"><SortHeader label="# dates" columnKey="dates" sort={tickerSort} align="right" hintId="datamanager-sources-col-dates" hint={{ does: "Dated rows stored for this ticker in this workbook." }} filter={btn("dates")} /></th>
            <th className="text-right py-1 px-2 font-medium"><SortHeader label="# metrics" columnKey="metrics" sort={tickerSort} align="right" hintId="datamanager-sources-col-metrics" hint={{ does: "Metric series stored for this ticker in this workbook." }} filter={btn("metrics")} /></th>
            <th className="text-right py-1 pl-2 font-medium"><SortHeader label="File size" columnKey="size" sort={tickerSort} align="right" hintId="datamanager-sources-col-size" hint={{ does: "Stored size of this ticker's data, shown as B / KB / MB.", read: "The column filter takes bytes." }} filter={btn("size")} /></th>
            {onRequestDelete && <th className="w-5" aria-label="Delete" />}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && baseRows.length > 0 && (
            <tr><td colSpan={onRequestDelete ? 5 : 4} className="py-2 text-center text-muted-foreground" data-testid={`datamanager-sources-${slug}-cf-empty`}>No rows match the column filters.</td></tr>
          )}
          {shown.map(({ ticker, info }) => {
            const tickerStale = isStale(info.uploadedAt);
            return (
              <tr key={ticker} className={`border-b border-border/50 ${tickerStale ? "bg-red-500/8 hover:bg-red-500/12" : "hover:bg-muted/40"}`}>
                <td className={`py-1 pr-2 font-mono font-medium ${tickerStale ? "text-red-400" : ""}`}>
                  {ticker}
                  {tickerStale && (
                    <span className="ml-1.5 inline-flex items-center gap-0.5 px-1 py-px rounded bg-red-500/15 text-red-400 text-[8px] font-semibold uppercase tracking-wide">
                      <Clock className="w-2 h-2" />
                      {daysAgo(info.uploadedAt)}d
                    </span>
                  )}
                </td>
                <td className={`py-1 px-2 text-right tabular-nums ${tickerStale ? "text-red-400 dark:text-red-400/85" : "text-muted-foreground"}`}>{info.dates.toLocaleString()}</td>
                <td className={`py-1 px-2 text-right tabular-nums ${tickerStale ? "text-red-400 dark:text-red-400/85" : "text-muted-foreground"}`}>{info.metrics}</td>
                <td className={`py-1 pl-2 text-right tabular-nums ${tickerStale ? "text-red-400 dark:text-red-400/85" : "text-muted-foreground"}`}>{formatBytes(info.fileSize)}</td>
                {onRequestDelete && (
                  <td className="py-1 pl-1 text-right">
                    <button
                      className="p-0.5 rounded text-muted-foreground hover:text-red-400 hover:bg-red-500/15 transition-colors"
                      onClick={() => onRequestDelete(ticker)}
                      title={`Delete ${ticker} from this data mode (restorable)`}
                      data-testid={`delete-ticker-row-${ticker}`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {tickers.length === 0 && (
        <div className="text-[10px] text-muted-foreground py-2 text-center">No matching tickers</div>
      )}
    </div>
  );
}
