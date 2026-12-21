import "./lib/noNegativeZero"; // first: no "-0.00" anywhere (see file)
// second, before any module can make a request: an expired login sends the page
// to /login (server/auth.ts). Imports run in order; a call here would run last.
import "./lib/loginRedirect";
// a bare "/" on the alert app's old domain opens the Stock Alerts dashboard (see file)
import "./stock-alerts/shell/alertSiteHome";
// next: the data mode, before anything reads browser storage (see file)
import { checkBootDataMode } from "./lib/dataModeBoot";
import { startDataModeWatch } from "./lib/dataMode";
import { recomputeOpenPage, startDataRefreshWatch } from "./lib/dataRefresh";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./lib/theme"; // keeps the <html> dark/light class in sync after the index.html boot script
import { installFreezeRecorder } from "./lib/freezeRecorder";
import { API_BASE } from "./lib/queryClient";
import { installClassOverrideSync } from "./lib/classOverrideSync";
import { chartsEngineState, startChartsEngine } from "./lib/engine/chartsBoot";
import { isPhoneApp } from "./lib/phoneApp";
import { isInboxPopout } from "./lib/popout";

// Auto-recover tabs left open across a deploy: each deploy replaces the
// hashed asset chunks, so a stale tab's next lazy import 404s (and the SPA
// fallback answers with text/html, which the module loader rejects). When
// that signature appears, reload once — the fresh index.html points at the
// new chunk graph. A 30s sessionStorage stamp prevents reload loops when
// the failure is something else (server truly down, adblock, etc.).
const CHUNK_RELOAD_KEY = "reit-viz:chunk-reload-at";
function isStaleChunkError(msg: string): boolean {
  return /dynamically imported module|Importing a module script failed|Loading chunk \d+ failed|Expected a JavaScript.* module script/i.test(msg);
}
function reloadOnceForStaleChunk(): void {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    return; // no storage → can't guard against loops → don't auto-reload
  }
  window.location.reload();
}
window.addEventListener("unhandledrejection", (e) => {
  const msg = String((e.reason as { message?: unknown })?.message ?? e.reason ?? "");
  if (isStaleChunkError(msg)) {
    e.preventDefault();
    reloadOnceForStaleChunk();
  }
});
window.addEventListener("error", (e) => {
  if (isStaleChunkError(String(e.message ?? ""))) reloadOnceForStaleChunk();
}, true);

// lightweight-charts schedules internal repaints on its own rAF; removing a
// chart (React effect cleanup — every indicator toggle recreates charts) can
// leave one pending paint that then throws "Object is disposed" from deep
// inside the library. The chart is already gone, nothing is broken, and the
// race is upstream — swallow EXACTLY that error so it doesn't spam the
// console. Anything else propagates untouched.
const isDisposedNoise = (v: unknown): boolean =>
  ((v as { message?: unknown })?.message ?? v) === "Object is disposed";
window.addEventListener("error", (e) => {
  if (isDisposedNoise(e.error) || e.message === "Object is disposed") {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
window.addEventListener("unhandledrejection", (e) => {
  if (isDisposedNoise(e.reason)) e.preventDefault();
});

if (!window.location.hash) {
  window.location.hash = "#/";
}

// Records route/click breadcrumbs + long frames and runs a watchdog worker
// that reports main-thread freezes to /api/stalls (docs/app-freeze-plan.md).
installFreezeRecorder();

// Reload once if the server is in the other data mode than this page booted in.
checkBootDataMode(API_BASE || "");
// …and keep following it while this tab stays open (switches made elsewhere).
startDataModeWatch();
// New prices reach tabs left open across the nightly update (lib/dataRefresh).
startDataRefreshWatch();
// Reclassifications refresh pages already built (lib/classOverrideSync).
installClassOverrideSync();

// Every indicator is the alert engine's (lib/engine/charts, docs/one-indicator-library-plan.md steps 3 and 8), with no
// TypeScript behind it. It loads while the page starts (about 50 ms once downloaded), and the first render waits until
// it has started or failed, at most ENGINE_WAIT_MS on a slow network. A chart drawn before it arrived draws again
// (useChartsEngineRev), and the page computes again (recomputeOpenPage), as what computed before it had no
// indicators. The phone app and the Inbox pop-out draw no indicators and don't load it.
const ENGINE_WAIT_MS = 4000;
let rendered = false;
const engine = isPhoneApp || isInboxPopout ? Promise.resolve() : startChartsEngine();
void engine.then(() => {
  if (rendered && chartsEngineState() === "on") recomputeOpenPage();
});
void Promise.race([engine, new Promise((r) => setTimeout(r, ENGINE_WAIT_MS))]).then(() => {
  rendered = true;
  createRoot(document.getElementById("root")!).render(<App />);
});
