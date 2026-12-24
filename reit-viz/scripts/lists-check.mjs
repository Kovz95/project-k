// Saved lists on prod (docs/valuation-alerts-and-lists-plan.md, L1). Counts only, never a name (the workflow log is
// public): what /api/baskets answers (a hash of it, to compare before and after a deploy: it must not change) and
// what /api/lists adds (pairs, Discord on/off, kinds, members with an alert symbol), and (L2) the alert app's copy from
// /api/lists/copy: lists, members and pairs on each side, how many differ, webhooks set. Reads only.
// Run: VIZ_PASSWORD=… node reit-viz/scripts/lists-check.mjs [base]
import crypto from "crypto";

const BASE = (process.argv[2] || process.env.VIZ_BASE || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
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

const b = await fetch(`${BASE}/api/baskets`, { headers });
const bText = await b.text();
let baskets = [];
try { baskets = JSON.parse(bText).baskets ?? []; } catch { /* not JSON */ }
if (b.ok && Array.isArray(baskets)) ok("/api/baskets answers", `${baskets.length} baskets, ${baskets.reduce((a, x) => a + (x.tickers?.length ?? 0), 0)} tickers`);
else bad("/api/baskets answers", `HTTP ${b.status}`);
// The hash of the answer: the same before and after a deploy that changes nothing for basket readers.
console.log(`  /api/baskets answer: ${bText.length} bytes, sha256 ${crypto.createHash("sha256").update(bText).digest("hex").slice(0, 12)}`);
const withListFields = baskets.filter((x) => "pairs" in x || "alerts" in x || "kind" in x).length;
console.log(`  baskets carrying list fields: ${withListFields}`);

const l = await fetch(`${BASE}/api/lists`, { headers });
if (l.status === 404) { console.log("  /api/lists: not deployed yet"); console.log(fail ? `FAILED (${fail})` : "all passed"); process.exit(fail ? 1 : 0); }
let body = null;
try { body = await l.json(); } catch { /* not JSON */ }
const lists = body?.lists ?? [];
if (l.ok && Array.isArray(lists)) ok("/api/lists answers", `${lists.length} lists`);
else bad("/api/lists answers", `HTTP ${l.status}`);
if (lists.length === baskets.length) ok("every basket is a list", `${lists.length}`);
else bad("every basket is a list", `${lists.length} of ${baskets.length}`);
const pairs = lists.reduce((a, x) => a + (x.pairs?.length ?? 0), 0);
const on = lists.filter((x) => x.alerts?.enabled).length;
const kinds = lists.reduce((m, x) => ((m[x.kind] = (m[x.kind] ?? 0) + 1), m), {});
console.log(`  pairs ${pairs}, Discord on ${on}, kinds ${JSON.stringify(kinds)}`);
if (body?.symbolsError) bad("members' alert symbols", "the alert app didn't answer");
else {
  const have = lists.reduce((a, x) => a + (x.symbols?.inAlertApp ?? 0), 0);
  const of = lists.reduce((a, x) => a + (x.symbols?.of ?? 0), 0);
  ok("members' alert symbols", `${have} of ${of} names in the alert app`);
}

// The alert app's copy (L2): lists, members and pairs on each side, how many differ, webhooks set. Counts only.
const c = await fetch(`${BASE}/api/lists/copy`, { headers });
if (c.status === 404) console.log("  /api/lists/copy: not deployed yet");
else {
  let s = null;
  try { s = await c.json(); } catch { /* not JSON */ }
  if (!c.ok || !s) bad("/api/lists/copy answers", `HTTP ${c.status}`);
  else {
    const n = (x) => (typeof x === "number" ? x : "?");
    console.log(`  copy job ${s.on ? "on" : "off"}`);
    if (s.viz) console.log(`  viz:   ${n(s.viz.lists)} lists, ${n(s.viz.members)} members, ${n(s.viz.pairs)} pairs (left out, no listing: ${n(s.viz.leftOut?.members)} members, ${n(s.viz.leftOut?.pairs)} pairs)`);
    if (s.alert) {
      console.log(`  alert: ${n(s.alert.lists)} lists, ${n(s.alert.members)} members, ${n(s.alert.pairs)} pairs, webhooks set ${n(s.alert.webhooksSet)}, kept for undo ${n(s.alert.webhooksKept)}`);
      console.log(`  alert app's own portfolios: ${n(s.alert.portfolios)} (webhooks set ${n(s.alert.portfolioWebhooksSet)}), old writes ${s.alert.portfolioWritesRefused ? "refused" : "allowed"}`);
    }
    const w = s.lastWrite;
    if (w) console.log(`  last write ${w.at}: ${w.ok ? `ok, sent ${n(w.sent)}, written ${n(w.written)}, deleted ${n(w.deleted)}, refused ${n(w.refused)}` : "failed"}`);
    if (s.error || !s.viz || !s.alert) bad("the copy reads on both sides", "the alert app or the lists didn't answer");
    else if (!s.on) ok("the copy reads on both sides", "the copy job is off here");
    else if (s.differing === 0 && s.viz.lists === s.alert.lists && s.viz.members === s.alert.members && s.viz.pairs === s.alert.pairs) ok("the copy is in step", `${s.viz.lists} lists`);
    else bad("the copy is in step", `${n(s.differing)} lists differ`);
    if (s.clashes) bad("no list shares an id with an alert-app portfolio", `${s.clashes}`);
  }
}
console.log(fail ? `FAILED (${fail})` : "all passed");
process.exitCode = fail ? 1 : 0;
