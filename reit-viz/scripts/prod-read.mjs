// One read through viz's Stock Alerts bridge, signed in when the site login is on.
//
//   VIZ_PASSWORD=… node scripts/prod-read.mjs <module>.<fn> ['[json args]']
//   e.g.  node scripts/prod-read.mjs scheduler-actions.getSchedulerStatus
//         node scripts/prod-read.mjs scheduler-actions.listQueueTasks '[""]'
//
// Reads only: the function must start with get, list or search (writes are named
// create/update/delete/run/start/stop/test/evaluate…), or be one of the reads
// named otherwise in OTHER_READS (stored price bars). VIZ_BASE picks the site
// (default prod); MAX caps the printed characters (default 20000). CI runs it from
// .github/workflows/verify-prod.yml, which holds the password as a secret.

const BASE = (process.env.VIZ_BASE || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const [action = "", rawArgs = "[]"] = process.argv.slice(2);
const OTHER_READS = new Set(["price-database-actions.loadPriceData"]);
const m = /^([a-z0-9-]+)\.((?:get|list|search)[A-Za-z0-9]*)$/.exec(action)
  ?? (OTHER_READS.has(action) ? /^([a-z0-9-]+)\.([A-Za-z0-9]+)$/.exec(action) : null);
if (!m) {
  console.error(`not a read action: "${action}" (want <module>.<get|list|search…>)`);
  process.exit(2);
}
let args;
try {
  args = JSON.parse(rawArgs);
  if (!Array.isArray(args)) throw new Error("args must be a JSON array");
} catch (e) {
  console.error(`bad args: ${e.message}`);
  process.exit(2);
}

const headers = { "content-type": "application/json" };
const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
if (st?.enabled) {
  if (!process.env.VIZ_PASSWORD) {
    console.error(`${BASE} has the login on: set VIZ_PASSWORD`);
    process.exit(2);
  }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { ...headers, accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) {
    console.error(`sign-in failed: HTTP ${r.status}`);
    process.exit(2);
  }
  headers.cookie = c;
}

const r = await fetch(`${BASE}/api/sa/${m[1]}/${m[2]}`, { method: "POST", headers, body: JSON.stringify({ args }) });
const text = (await r.text()).trim(); // a long call starts with heartbeat spaces
let out = text;
try {
  out = JSON.stringify(JSON.parse(text), null, 1);
} catch {}
console.log(`${action} -> HTTP ${r.status}`);
console.log(out.slice(0, Number(process.env.MAX || 20000)));
// exitCode, not exit(): exiting with fetch sockets open can crash Node on Windows.
process.exitCode = r.ok ? 0 : 1;
