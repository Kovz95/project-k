// Do valuation alerts read viz's numbers? (docs/valuation-alerts-and-lists-plan.md, V2.) Counts only: the workflow
// log is public, so no name, series value or ticker is printed.
//   1. viz's sender: names and series sent, the last run, refusals (GET /api/valuation-inputs);
//   2. with action "send" it sends what changed first (POST /api/valuation-inputs/run: writes the alert database's
//      valuation tables, nothing else);
//   3. the check (GET /api/valuation-inputs/check): for every name and series, the engine's daily reading on the
//      store's bars against viz's own series on every day viz has (relative 1e-9), holes kept, and the bars after
//      viz's last day against the held figure.
// Run: VIZ_PASSWORD=… [VALUATION_ACTION=send] node reit-viz/scripts/valuation-alerts-check.mjs [base]
import { numbersOf, safeJson } from "./ci-redact.ts";

const BASE = (process.argv[2] || process.env.VIZ_BASE || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const ACTION = process.env.VALUATION_ACTION || "";

let fail = 0;
const ok = (name, detail = "") => console.log(`PASS  ${name}${detail ? `  — ${detail}` : ""}`);
const bad = (name, detail = "") => { fail++; console.log(`FAIL  ${name}${detail ? `  — ${detail}` : ""}`); };

const headers = { "content-type": "application/json" };
const st = await fetch(`${BASE}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null);
if (st?.enabled) {
  if (!process.env.VIZ_PASSWORD) { console.error(`${BASE} has the login on: set VIZ_PASSWORD`); process.exit(2); }
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { ...headers, accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
  if (!r.ok || !c) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
  headers.cookie = c;
}
const get = async (p, init = {}) => {
  const r = await fetch(`${BASE}${p}`, { headers, signal: AbortSignal.timeout(15 * 60_000), ...init });
  let body = null;
  try { body = await r.json(); } catch { /* not JSON */ }
  return { status: r.status, body };
};

if (ACTION === "send") {
  const s = await get("/api/valuation-inputs/run", { method: "POST" });
  // The message is counts and reasons ("72 names, 2100 series: sent 72, removed 0").
  if (s.status === 200) ok("send", numbersOf(String(s.body?.message ?? "")));
  else bad("send", `HTTP ${s.status}`);
}

const status = await get("/api/valuation-inputs");
if (status.status !== 200 || !status.body) { bad("the sender answers", `HTTP ${status.status}`); process.exit(1); }
const s = status.body;
const lr = s.lastRun;
console.log(`  mode ${s.mode}, scheduled ${s.scheduled}, names the alert app has ${s.sentNames}, workbook names the store lacks ${s.noStore}`);
if (lr) console.log(`  last run ${lr.at}: ok ${lr.ok}, ${lr.names} names, ${lr.keys} series, sent ${lr.sent}, removed ${lr.removed}, refused ${lr.refused ?? 0}, ${Math.round(lr.tookMs / 1000)} s`);
if (lr?.ok) ok("the last send went through"); else bad("the last send went through", lr ? numbersOf(String(lr.message)) : "no run yet");
if ((lr?.refused ?? 0) === 0) ok("the alert app refused no name"); else bad("the alert app refused no name", `${lr.refused}`);
if (s.sentNames > 0 && s.sentNames === lr?.names) ok("every name with valuations is at the alert app", `${s.sentNames}`);
else bad("every name with valuations is at the alert app", `${s.sentNames} of ${lr?.names ?? "?"}`);

const t0 = Date.now();
const chk = await get("/api/valuation-inputs/check");
if (chk.status !== 200 || !chk.body) { bad("the check answers", `HTTP ${chk.status} ${chk.body ? safeJson(chk.body) : ""}`); process.exit(1); }
const c = chk.body;
console.log(`  checked ${c.names} names, ${c.series} series, ${c.days} days with a value in viz, in ${Math.round((Date.now() - t0) / 1000)} s`);
const errs = Object.entries(c.errors ?? {});
for (const [why, n] of errs) console.log(`  engine refused ${n} series: ${why}`);
if (c.synced) ok("the copy of the store has synced"); else bad("the copy of the store has synced");
if (c.series > 0 && errs.length === 0) ok("the engine reads every series sent", `${c.series}`);
else bad("the engine reads every series sent", `${errs.reduce((a, [, n]) => a + n, 0)} of ${c.series} refused`);
if (c.days > 0 && c.equal === c.days) ok("the engine's value is viz's on every day", `${c.equal} of ${c.days}, worst relative ${Number(c.worstRel).toExponential(1)}`);
else bad("the engine's value is viz's on every day", `equal ${c.equal}, differ ${c.differ}, missing in the engine ${c.engineMissing} of ${c.days}; worst relative ${Number(c.worstRel).toExponential(1)}`);
if (c.engineFilled === 0) ok("no hole in viz's series has a reading in the engine");
else bad("no hole in viz's series has a reading in the engine", `${c.engineFilled}`);
if (c.heldEqual === c.heldBars) ok("bars after viz's last day read the held figure on their own close", `${c.heldEqual} of ${c.heldBars}`);
else bad("bars after viz's last day read the held figure on their own close", `${c.heldEqual} of ${c.heldBars}`);
console.log(fail ? `FAILED (${fail})` : "all passed");
process.exitCode = fail ? 1 : 0;
