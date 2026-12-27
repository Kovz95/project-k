/**
 * Last reported earnings for every universe name — the Reported column on
 * Universe › Workbook and › Global. Source: GET /api/earnings-last (FMP's
 * calendar actuals, kept current by the server every 6h; server/earningsLast.ts).
 * Uploaded fundamentals stay in the tooltip (and supply the fiscal label when
 * the upload already has that print).
 *
 * Loaded once per session, then re-asked when the tab returns after 30 min
 * and hourly while visible, so an open tab rolls over to the morning's prints.
 */
import { useSyncExternalStore } from "react";
import { API_BASE } from "@/lib/queryClient";
import type { PeriodLabel } from "@/lib/fundamentalPeriods";

export interface LastReportedRow {
  symbol: string;
  date: string;
  time: "bmo" | "amc" | "";
  epsActual: number | null;
  epsEstimated: number | null;
  revenueActual: number | null;
  revenueEstimated: number | null;
  tickers?: string[];
}
export interface LastReportedData {
  updatedAt: number | null;
  stale: boolean;
  /** internal ticker (upper-case) → latest print */
  byTicker: Map<string, LastReportedRow>;
}

let loaded: LastReportedData | null = null;
let inflight: Promise<void> | null = null;
let loadedAt = 0;
let lastBody = "";
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };
const STALE_MS = 30 * 60 * 1000;

function load(force = false): Promise<void> {
  if (inflight) return inflight;
  if (loaded && !force) return Promise.resolve();
  inflight = (async () => {
    try {
      const r = await fetch(`${API_BASE || ""}/api/earnings-last`, { cache: "no-store" });
      const text = r.ok ? await r.text() : "";
      if (!text || /^\s*</.test(text)) { if (!loaded) loaded = { updatedAt: null, stale: true, byTicker: new Map() }; return; }
      loadedAt = Date.now();
      if (text === lastBody && loaded) return;
      lastBody = text;
      const j = JSON.parse(text);
      const byTicker = new Map<string, LastReportedRow>();
      for (const row of Array.isArray(j?.rows) ? j.rows : []) {
        for (const t of [...(row.tickers ?? []), row.symbol]) {
          const k = String(t ?? "").toUpperCase();
          if (!k) continue;
          const prev = byTicker.get(k);
          if (!prev || row.date > prev.date) byTicker.set(k, row);
        }
      }
      loaded = { updatedAt: j?.updatedAt ?? null, stale: !!j?.stale, byTicker };
    } catch {
      if (!loaded) loaded = { updatedAt: null, stale: true, byTicker: new Map() };
    }
  })().finally(() => { inflight = null; notify(); });
  return inflight;
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && loaded && Date.now() - loadedAt > STALE_MS) void load(true);
  });
  setInterval(() => { if (document.visibilityState === "visible" && loaded && listeners.size) void load(true); }, 60 * 60 * 1000);
}

/** The latest prints, loaded once (outside React: the MCP connector's page run reads what the column shows). */
export async function loadLastReported(): Promise<LastReportedData | null> {
  await load();
  return loaded;
}

export function useLastReported(): LastReportedData | null {
  const v = useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => loaded,
    () => loaded,
  );
  if (!v && !inflight) void load();
  return v;
}

/** Latest print for any of a row's identifiers (workbook ticker, Global id, FactSet ticker). */
export function lastReportedFor(data: LastReportedData | null, ...keys: Array<string | null | undefined>): LastReportedRow | null {
  if (!data) return null;
  for (const k of keys) {
    const hit = k ? data.byTicker.get(String(k).toUpperCase()) : undefined;
    if (hit) return hit;
  }
  return null;
}

/** Calendar quarter a report on `date` most likely covers: the last quarter end ≥ 7 days earlier ("3Q26"). */
export function calendarQuarterReported(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7);
  let y = d.getUTCFullYear();
  let q = Math.floor(d.getUTCMonth() / 3); // the quarter still in progress → the one before it ended
  if (q === 0) { q = 4; y -= 1; }
  return `${q}Q${String(y).slice(2)}`;
}

const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const fmtNum = (v: number | null) => (v == null ? "—" : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v.toFixed(2));

export interface ReportedCell {
  /** "3Q26" (fiscal label from the upload when it has this print, else calendar quarter) */
  label: string | null;
  /** report date YYYY-MM-DD (sort / filter key) */
  date: string | null;
  title: string;
  /** uploaded fundamentals lag the latest FMP print */
  uploadBehind: boolean;
}

/** One cell's content from the FMP print and the uploaded fundamentals' last print. */
export function reportedCell(fmp: LastReportedRow | null, upload: PeriodLabel | null): ReportedCell {
  const uploadDate = upload?.print?.slice(0, 10) ?? null;
  // The upload "has" the FMP print when its last print sits within a few days of it (or later).
  const uploadCurrent = !!(upload && uploadDate && (!fmp || uploadDate >= addDaysIso(fmp.date, -5)));
  const uploadLine = upload
    ? `Uploaded fundamentals: last print ${upload.full}${fmp && !uploadCurrent ? " — behind the latest report" : ""}`
    : "No uploaded fundamentals";
  if (!fmp) {
    if (upload && uploadDate) return { label: upload.label, date: uploadDate, title: `${uploadLine}\n(no FMP report date for this name)`, uploadBehind: false };
    return { label: null, date: null, title: "No report on FMP's earnings calendar in the last ~6 months\nNo uploaded fundamentals", uploadBehind: false };
  }
  const label = uploadCurrent ? upload!.label : calendarQuarterReported(fmp.date);
  const lines = [
    `Reported ${fmtDay(fmp.date)}${fmp.time === "amc" ? " after the close" : fmp.time === "bmo" ? " before the open" : ""} (FMP)`,
    fmp.epsActual != null ? `EPS ${fmtNum(fmp.epsActual)} vs ${fmtNum(fmp.epsEstimated)} est` : "",
    fmp.revenueActual != null ? `Revenue ${fmtNum(fmp.revenueActual)} vs ${fmtNum(fmp.revenueEstimated)} est` : "",
    uploadCurrent ? `${label} = fiscal period from the uploaded fundamentals` : `${label} = calendar quarter (fiscal quarter may differ)`,
    uploadLine,
  ].filter(Boolean);
  return { label, date: fmp.date, title: lines.join("\n"), uploadBehind: !!upload && !uploadCurrent };
}

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Oct 23" for the cell's second line. */
export const shortDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
