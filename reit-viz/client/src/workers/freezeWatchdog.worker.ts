// Freeze watchdog (see lib/freezeRecorder.ts, docs/app-freeze-plan.md §2).
//
// A dedicated worker keeps running while the page's main thread is blocked, so
// it can notice a freeze and report it to the server ITSELF — even if the user
// then clicks Chrome's "Exit page". The main thread answers pings and keeps the
// worker supplied with its latest context (route, breadcrumbs, long frames).
//
// Protocol (main → worker): {type:"pong", t}, {type:"ctx", ctx}, {type:"hidden", hidden}
//          (worker → main): {type:"ping"}, {type:"recovered", id, stallMs}

const PING_MS = 500;
const FREEZE_MS = 2500;   // no pong for this long while visible = frozen
const MAX_REPORTS = 10;   // per page session

let lastPong = Date.now();
let lastTick = Date.now();
let hidden = false;
let ctx: Record<string, unknown> = {};
let frozenSince = 0;
let reportId = "";
let reports = 0;

const endpoint = `${self.location.origin}/api/stalls`;

function send(body: Record<string, unknown>) {
  if (reports >= MAX_REPORTS) return;
  reports++;
  try {
    fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
  } catch { /* offline / blocked — nothing to do */ }
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data || {};
  if (m.type === "pong") {
    const now = Date.now();
    if (frozenSince) {
      const stallMs = now - frozenSince + FREEZE_MS;
      // Main thread is back: tell it so it can attach the long-animation-frame
      // entry for the frozen frame (only delivered once the frame ends).
      (self as unknown as Worker).postMessage({ type: "recovered", id: reportId, stallMs });
      frozenSince = 0;
    }
    lastPong = now;
  } else if (m.type === "ctx") {
    ctx = m.ctx || {};
  } else if (m.type === "hidden") {
    hidden = !!m.hidden;
    lastPong = Date.now();
  }
};

setInterval(() => {
  const now = Date.now();
  // The worker itself was suspended (background-tab freezing, sleep, debugger):
  // a gap in our own ticks says nothing about the main thread — start over.
  if (now - lastTick > PING_MS * 4) lastPong = now;
  lastTick = now;
  (self as unknown as Worker).postMessage({ type: "ping" });
  if (!hidden && !frozenSince && now - lastPong >= FREEZE_MS) {
    frozenSince = now;
    reportId = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    send({ id: reportId, stage: "frozen", noPongMs: now - lastPong, at: new Date(now).toISOString(), ...ctx });
  }
}, PING_MS);
