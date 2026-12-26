// Background prewarm of the full-universe scan caches.
//
// The batch endpoints (Heatmap, Div Spread, Ranking, Performance …) parse every
// ticker file on their first call after the data changes — ~8 s per pass on
// prod, ~20 s when two run at once. Results are cached until the next upload,
// so only that first visit is slow. This module remembers the scan requests the
// app actually makes (path + body/query, the 20 most recent within 14 days,
// persisted in data/audit/ — NOT top-level data/, whose mtimes are part of the
// cache signature) and replays them in the background after a server start and
// after each data write, so the first visit after an upload is already warm.
// Replays are ordinary HTTP requests to this server, so they take the same data
// read lock and fill the same cache as a user request.
import fs from "fs";
import path from "path";
import { internalHeaders } from "./auth";
import { classifyPriceSeries } from "@shared/valuationRules";

interface Entry {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  query?: string;
  /** Last date index when recorded: a body dateIdx equal to it means "latest". */
  lastIdx: number | null;
  usedAt: number;
  /** A single-metric scan of a price multiple or yield (kept apart from the price scans). */
  valuation?: true;
}

const MAX_ENTRIES = 20;
/** Single-metric valuation scans (P/FFO, P/E, a yield …) remembered on top of the
 *  price scans: their values change with every night's prices
 *  (docs/live-valuation-plan.md P1), so they are re-warmed after data writes. */
const MAX_VALUATION_ENTRIES = 6;
const isValuationMetric = (m: string) => { const k = classifyPriceSeries(m); return k === "price-earnings" || k === "price-other" || k === "yield"; };
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;
const PREWARM_HEADER = "x-prewarm";

let file = "";
let entries = new Map<string, Entry>();
/** Scans replayed on every warm-up whether or not they were used lately (pinScans). */
let pinned: Entry[] = [];
let persistTimer: NodeJS.Timeout | null = null;
let warmTimer: NodeJS.Timeout | null = null;
let running = false;
let lastWarmSig = "";
let lastRun: { reason: string; at: string; ms: number; ok: number; total: number; items: { path: string; status: number; ms: number }[] } | null = null;

/** For GET /api/prewarm-status: what is remembered and how the last warm-up went. */
export function getPrewarmStatus() {
  return {
    remembered: [...entries.values()].map((e) => ({ method: e.method, path: e.path, usedAt: new Date(e.usedAt).toISOString(), ...(e.valuation ? { valuation: true } : {}) })),
    pinned: pinned.map((e) => ({ method: e.method, path: e.path })),
    pending: !!warmTimer, running, lastRun,
  };
}

/** Scans to warm every time, before the remembered ones: a page whose first
 *  visit after a data write must not wait for cold scans even when it isn't
 *  among the 20 most recent (Short Interest, docs/finra-si-check-plan.md).
 *  A body dateIdx of -1 means the latest date. */
export function pinScans(list: { method: "GET" | "POST"; path: string; body?: unknown; query?: string }[]): void {
  for (const x of list) {
    const e: Entry = { method: x.method, path: x.path, body: x.body, query: x.query, lastIdx: -1, usedAt: Date.now() };
    if (!pinned.some((p) => keyOf(p) === keyOf(e))) pinned.push(e);
  }
}

/** Also called on a data-mode switch: each mode remembers its own scans. */
export function initScanPrewarm(dataDir: string): void {
  file = path.join(dataDir, "audit", "scan-warm.json");
  entries = new Map();
  lastWarmSig = "";
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(raw)) for (const e of raw as Entry[]) if (e?.path) entries.set(keyOf(e), e);
  } catch { /* first run */ }
}

function keyOf(e: Pick<Entry, "method" | "path" | "body" | "query">): string {
  return `${e.method} ${e.path} ${e.query ?? ""} ${JSON.stringify(e.body ?? null)}`;
}

function persistSoon(): void {
  if (persistTimer || !file) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify([...entries.values()], null, 1));
    } catch (e: any) {
      console.warn(`[prewarm] could not save ${file}: ${e.message}`);
    }
  }, 5000);
}

/** Express middleware for the scan routes: remember the request (not replays). */
export function recordScanRequests(paths: string[], lastIdx: () => number | null) {
  const set = new Set(paths);
  return (req: any, _res: any, next: () => void) => {
    if (set.has(req.path) && !req.headers[PREWARM_HEADER] && (req.method === "GET" || req.method === "POST")) {
      // A tab still showing the previous data mode keeps sending its requests
      // for ~1.5 s after a switch; a dateIdx past this mode's axis is one of
      // those and would only replay as a 400.
      const last = lastIdx();
      const idx = req.method === "POST" ? req.body?.dateIdx : undefined;
      if (typeof idx === "number" && last != null && idx > last) return next();
      // PRICE runs are pre-warmed (docs/metric-expansion-plan.md §5). Of the
      // metric runs (?metric=… or body.metric), only price multiples and yields,
      // in their own short list (so they can't push the price requests out),
      // replayed after data writes but not at every start.
      const m = req.method === "POST" ? req.body?.metric : req.query?.metric;
      const valuation = typeof m === "string" && m !== "" && m !== "close";
      if (valuation && !isValuationMetric(m)) return next();
      const qs = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
      const e: Entry = {
        method: req.method,
        path: req.path,
        body: req.method === "POST" ? req.body ?? null : undefined,
        query: qs || undefined,
        lastIdx: lastIdx(),
        usedAt: Date.now(),
        ...(valuation ? { valuation: true as const } : {}),
      };
      entries.delete(keyOf(e));
      entries.set(keyOf(e), e);
      // Oldest first (Map order = least recently used first), each list to its own cap.
      for (const [cap, mine] of [[MAX_ENTRIES, false], [MAX_VALUATION_ENTRIES, true]] as const) {
        const keys = [...entries].filter(([, x]) => !!x.valuation === mine).map(([k]) => k);
        for (const k of keys.slice(0, Math.max(0, keys.length - cap))) entries.delete(k);
      }
      persistSoon();
    }
    next();
  };
}

/** Replay the remembered scans in the background after `delayMs` (debounced). */
export function schedulePrewarm(reason: string, delayMs: number, opts: { port: number; signature: () => string; lastIdx: () => number | null }): void {
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = setTimeout(() => { warmTimer = null; void runPrewarm(reason, opts); }, delayMs);
}

async function runPrewarm(reason: string, opts: { port: number; signature: () => string; lastIdx: () => number | null }): Promise<void> {
  if (running) { schedulePrewarm(reason, 30_000, opts); return; }
  const sig = opts.signature();
  if (sig === lastWarmSig) return; // data unchanged since the last warm-up
  running = true;
  const t0 = Date.now();
  const now = Date.now();
  const latest = opts.lastIdx();
  // Pinned first, then the remembered ones, each request once (a remembered copy
  // of a pinned scan is the same request once its dateIdx means "latest").
  const seen = new Set<string>();
  // Valuation scans only after a data write (the nightly price extension rewrites their values).
  const withValuation = !reason.startsWith("server start");
  const recent = [...entries.values()].filter((e) => now - e.usedAt <= MAX_AGE_MS && (withValuation || !e.valuation)).sort((a, b) => Number(!!a.valuation) - Number(!!b.valuation) || b.usedAt - a.usedAt);
  const list = [...pinned, ...recent].filter((e) => {
    const b = e.body && typeof e.body === "object" && e.lastIdx != null && (e.body as any).dateIdx === e.lastIdx ? { ...(e.body as object), dateIdx: "latest" } : e.body;
    const k = keyOf({ ...e, body: b });
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  let ok = 0;
  const items: { path: string; status: number; ms: number }[] = [];
  try {
    for (const e of list) {
      let body = e.body;
      // A request for "the latest date" was recorded with that day's index;
      // replay it against today's latest index (what the page will ask for).
      if (body && typeof body === "object" && latest != null && e.lastIdx != null && (body as any).dateIdx === e.lastIdx) {
        body = { ...(body as object), dateIdx: latest };
      }
      try {
        const t = Date.now();
        const resp = await fetch(`http://127.0.0.1:${opts.port}${e.path}${e.query ?? ""}`, {
          method: e.method,
          headers: { "content-type": "application/json", [PREWARM_HEADER]: "1", ...internalHeaders() },
          body: e.method === "POST" ? JSON.stringify(body ?? {}) : undefined,
        });
        await resp.arrayBuffer();
        if (resp.ok) ok++;
        items.push({ path: e.path, status: resp.status, ms: Date.now() - t });
        console.log(`[prewarm] ${e.method} ${e.path} → ${resp.status} in ${((Date.now() - t) / 1000).toFixed(1)}s`);
      } catch (err: any) {
        console.warn(`[prewarm] ${e.path} failed: ${err.message}`);
      }
    }
    lastWarmSig = sig;
    lastRun = { reason, at: new Date().toISOString(), ms: Date.now() - t0, ok, total: list.length, items };
    if (list.length) console.log(`[prewarm] ${reason}: warmed ${ok}/${list.length} scans in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    running = false;
  }
}
