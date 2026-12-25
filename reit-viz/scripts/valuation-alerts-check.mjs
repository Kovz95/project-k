// Do valuation alerts read viz's numbers? (docs/valuation-alerts-and-lists-plan.md, V2.) Counts only: the workflow
// log is public, so no name, series value or ticker is printed.
//   1. viz's sender: names and series sent, the last run, refusals (GET /api/valuation-inputs);
//   2. with action "send" it sends what changed first (POST /api/valuation-inputs/run: writes the alert database's
//      valuation tables, nothing else);
//   3. the check (GET /api/valuation-inputs/check): for every name and series, the engine's daily reading on the
//      store's bars against viz's own series on every day viz has (relative 1e-9), holes kept, and the bars after
//      viz's last day against the held figure;
//   4. the check on pairs (GET /api/valuation-inputs/check-pairs, V4): for a fixed sample of 40 workbook pairs and
//      every series both legs send, the engine's ratio (leg A's ÷ leg B's) against viz's pair ratio of the two series
//      on every day both legs have, and the bars after a leg's last day against the held figures.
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
if (lr) console.log(`  last run ${lr.at}: ok ${lr.ok}, ${lr.names} names, ${lr.keys} series, sent ${lr.sent}, removed ${lr.removed}, refused ${lr.refused ?? 0}, a roll's day sent ahead for ${lr.ahead ?? 0}, ${Math.round(lr.tookMs / 1000)} s`);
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

// Pairs (V4). Counts only: which pairs are sampled is the server's (pairSample), and neither leg is named here.
const t1 = Date.now();
const pc = await get("/api/valuation-inputs/check-pairs");
if (pc.status !== 200 || !pc.body) bad("the pairs check answers", `HTTP ${pc.status} ${pc.body ? safeJson(pc.body) : ""}`);
else {
  const p = pc.body;
  console.log(`  pairs: sampled ${p.sampled}, read ${p.names}, not started in time ${p.outOfTime}, ${p.series} series, ${p.days} days with a ratio in viz, in ${Math.round((Date.now() - t1) / 1000)} s`);
  const perrs = Object.entries(p.errors ?? {});
  for (const [why, n] of perrs) console.log(`  engine refused ${n} pair series: ${why}`);
  if (p.names > 0 && p.outOfTime === 0) ok("every sampled pair was read", `${p.names} of ${p.sampled}`);
  else bad("every sampled pair was read", `${p.names} of ${p.sampled}, ${p.outOfTime} not started in time`);
  if (p.series > 0 && perrs.length === 0) ok("the engine reads every pair's shared series", `${p.series}`);
  else bad("the engine reads every pair's shared series", `${perrs.reduce((a, [, n]) => a + n, 0)} of ${p.series} refused`);
  if (p.days > 0 && p.equal === p.days - p.noBar) ok("the engine's ratio is viz's pair ratio on every day", `${p.equal} of ${p.days - p.noBar}, worst relative ${Number(p.worstRel).toExponential(1)}`);
  else bad("the engine's ratio is viz's pair ratio on every day", `equal ${p.equal}, differ ${p.differ}, missing in the engine ${p.engineMissing} of ${p.days - p.noBar}; worst relative ${Number(p.worstRel).toExponential(1)}`);
  // A day the ratio has no bar on (a leg's store price of 0 or less): no alert reads it, and the count says how often.
  console.log(`  days with no ratio bar (a leg's price 0 or less): ${p.noBar}`);
  if (p.engineFilled === 0) ok("no day without viz's ratio has a reading in the engine");
  else bad("no day without viz's ratio has a reading in the engine", `${p.engineFilled}`);
  if (p.heldEqual === p.heldBars) ok("pair bars after a leg's last day read the held figures", `${p.heldEqual} of ${p.heldBars}`);
  else bad("pair bars after a leg's last day read the held figures", `${p.heldEqual} of ${p.heldBars}`);
}
console.log(fail ? `FAILED (${fail})` : "all passed");
process.exitCode = fail ? 1 : 0;
