// Freeze flight recorder (docs/app-freeze-plan.md §2).
//
// Chrome's "Page Unresponsive" dialog means the main thread was blocked for
// seconds. This records what the page was doing so a real freeze on the user's
// machine can be traced to a route, an action and a function:
//   - breadcrumbs: route changes + clicks (ring buffer)
//   - long animation frames (LoAF, Chrome 123+) WITH script attribution
//   - a watchdog worker (workers/freezeWatchdog.worker.ts) that reports a
//     freeze to POST /api/stalls while the main thread is still blocked, and
//     a follow-up "recovered" report carrying the frozen frame's attribution.
// Everything is best-effort and cheap: no work on the hot path beyond pushing
// small objects into ring buffers.

type Crumb = { t: number; k: string; v: string };
type LoafScript = { fn: string; src: string; inv: string; dur: number; ch: number };
type Loaf = { t: number; dur: number; block: number; scripts: LoafScript[] };

const T0 = performance.now();
const MAX_CRUMBS = 40;
const LONG_FRAME_REPORT_MS = 2000; // frames this long are reported even if the watchdog didn't fire
const crumbs: Crumb[] = [];
const recentLoafs: Loaf[] = [];
const worstLoafs: Loaf[] = [];
let worker: Worker | null = null;
let ctxTimer = 0;
let mainReports = 0;
let installed = false;
let pendingRecovery = false; // a "recovered" report is about to carry the frozen frame

const secs = () => Math.round((performance.now() - T0) / 100) / 10;

export function recordBreadcrumb(kind: string, value: string) {
  crumbs.push({ t: secs(), k: kind, v: value.slice(0, 80) });
  if (crumbs.length > MAX_CRUMBS) crumbs.shift();
  scheduleCtx();
}

function describeTarget(el: Element | null): string {
  if (!el) return "?";
  const tid = el.closest("[data-testid]")?.getAttribute("data-testid");
  const btn = el.closest("button,a,[role=button],[role=tab],[role=option],[role=menuitem],input,select,label");
  const text = (btn as HTMLElement | null)?.innerText?.trim().replace(/\s+/g, " ").slice(0, 40);
  const tag = (btn || el).tagName.toLowerCase();
  return [tid, text && `"${text}"`, tag].filter(Boolean).join(" ");
}

function slimLoaf(e: any): Loaf {
  return {
    t: Math.round((e.startTime - T0) / 100) / 10,
    dur: Math.round(e.duration),
    block: Math.round(e.blockingDuration ?? 0),
    scripts: (e.scripts || []).slice(0, 5).map((s: any) => ({
      fn: String(s.sourceFunctionName || ""),
      src: String(s.sourceURL || "").split("/").pop() || "",
      inv: String(s.invoker || "").slice(0, 80),
      dur: Math.round(s.duration),
      ch: s.sourceCharPosition ?? -1,
    })),
  };
}

function env() {
  const mem = (performance as any).memory;
  const nav = navigator as any;
  return {
    route: location.hash || "#/",
    uptimeS: secs(),
    hidden: document.hidden,
    heapMB: mem ? Math.round(mem.usedJSHeapSize / 1048576) : null,
    heapLimitMB: mem ? Math.round(mem.jsHeapSizeLimit / 1048576) : null,
    cores: nav.hardwareConcurrency ?? null,
    deviceMemGB: nav.deviceMemory ?? null,
    viewport: `${innerWidth}x${innerHeight}`,
    ua: navigator.userAgent,
    build: (document.querySelector('script[type="module"][src*="index-"]') as HTMLScriptElement | null)?.src.split("/").pop() ?? "",
    domNodes: document.getElementsByTagName("*").length,
    canvases: document.getElementsByTagName("canvas").length,
  };
}

function context() {
  return { ...env(), crumbs: crumbs.slice(-25), recentLoafs: recentLoafs.slice(-6), worstLoafs: worstLoafs.slice(0, 4) };
}

// Keep the worker's copy fresh, but at most every 300 ms.
function scheduleCtx() {
  if (!worker || ctxTimer) return;
  ctxTimer = window.setTimeout(() => {
    ctxTimer = 0;
    try { worker?.postMessage({ type: "ctx", ctx: context() }); } catch { /* worker gone */ }
  }, 300);
}

function post(body: Record<string, unknown>) {
  if (mainReports >= 10) return;
  mainReports++;
  try {
    fetch("/api/stalls", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  } catch { /* ignore */ }
}

export function installFreezeRecorder() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Automated browsers (headless verify / soak / sweep probes) set
  // navigator.webdriver. Their reports would mix test runs — often under 4x CPU
  // throttling — into the real-user flight recorder, and the watchdog posts from
  // a worker, which page-level request blocking in the probes doesn't cover.
  if (navigator.webdriver) return;

  recordBreadcrumb("route", location.hash || "#/");
  window.addEventListener("hashchange", () => recordBreadcrumb("route", location.hash));
  // Capture phase: recorded before the handler that might freeze runs.
  document.addEventListener("pointerdown", (e) => recordBreadcrumb("click", describeTarget(e.target as Element)), true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Escape" || e.ctrlKey || e.metaKey) recordBreadcrumb("key", `${e.ctrlKey ? "Ctrl+" : ""}${e.key} @ ${describeTarget(e.target as Element)}`);
  }, true);
  document.addEventListener("change", (e) => {
    const el = e.target as HTMLInputElement;
    recordBreadcrumb("change", `${describeTarget(el)} = ${String(el.type === "checkbox" ? el.checked : el.value).slice(0, 30)}`);
  }, true);

  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.duration < 150) continue;
        const l = slimLoaf(e);
        recentLoafs.push(l);
        if (recentLoafs.length > 12) recentLoafs.shift();
        worstLoafs.push(l);
        worstLoafs.sort((a, b) => b.dur - a.dur);
        if (worstLoafs.length > 6) worstLoafs.pop();
        if (l.dur >= LONG_FRAME_REPORT_MS && !pendingRecovery) post({ stage: "long-frame", at: new Date().toISOString(), frame: l, ...context() });
      }
      scheduleCtx();
    }).observe({ type: "long-animation-frame", buffered: true } as PerformanceObserverInit);
  } catch { /* LoAF unsupported (non-Chromium) — watchdog still works */ }

  try {
    worker = new Worker(new URL("../workers/freezeWatchdog.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return;
  }
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data || {};
    if (m.type === "ping") {
      worker?.postMessage({ type: "pong" });
    } else if (m.type === "recovered") {
      // The frozen frame's LoAF entry is delivered only after it ends — give
      // the observer a moment, then send the attribution under the same id.
      pendingRecovery = true;
      const stallMs = Number(m.stallMs) || 0;
      window.setTimeout(() => {
        pendingRecovery = false;
        const frame = [...recentLoafs].sort((a, b) => b.dur - a.dur)[0] ?? null;
        post({ id: m.id, stage: "recovered", stallMs, at: new Date().toISOString(), frame, ...context() });
      }, 1500);
    }
  };
  document.addEventListener("visibilitychange", () => {
    recordBreadcrumb("visibility", document.hidden ? "hidden" : "visible");
    worker?.postMessage({ type: "hidden", hidden: document.hidden });
  });
  worker.postMessage({ type: "hidden", hidden: document.hidden });
  scheduleCtx();
}
