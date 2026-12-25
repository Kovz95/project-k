// Do portfolios reach the browser without their Discord webhooks? (docs/valuation-alerts-and-lists-plan.md, L0)
// Signs in like prod-read.mjs, reads the bridge's listPortfolios as the Portfolios page does, and prints counts
// only: never a portfolio's name, a ticker or a webhook (the workflow log is public).
// Run: VIZ_PASSWORD=… node reit-viz/scripts/portfolio-webhook-check.mjs [base]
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

const r = await fetch(`${BASE}/api/sa/portfolio-actions/listPortfolios`, { method: "POST", headers, body: JSON.stringify({ args: [] }) });
const text = (await r.text()).trim();
if (!r.ok) { bad("listPortfolios answers", `HTTP ${r.status}`); process.exit(1); }
let list = [];
try {
  const body = JSON.parse(text);
  list = Array.isArray(body) ? body : Array.isArray(body?.result) ? body.result : [];
} catch {
  bad("listPortfolios answers JSON");
  process.exit(1);
}
ok("listPortfolios answers", `HTTP ${r.status}, ${list.length} portfolios`);

const webhookUrls = (text.match(/discord(app)?\.com\/api\/(v\d+\/)?webhooks\//gi) ?? []).length;
const withField = list.filter((p) => p && Object.prototype.hasOwnProperty.call(p, "discordWebhook")).length;
const withSet = list.filter((p) => p && typeof p.webhookSet === "boolean").length;
const setTrue = list.filter((p) => p?.webhookSet === true).length;

if (webhookUrls === 0) ok("no webhook URL in the answer"); else bad("no webhook URL in the answer", `${webhookUrls} found`);
if (withField === 0) ok("no portfolio carries a discordWebhook field"); else bad("no portfolio carries a discordWebhook field", `${withField} of ${list.length}`);
if (withSet === list.length) ok("every portfolio says whether a webhook is set", `${setTrue} of ${list.length} set`);
else bad("every portfolio says whether a webhook is set", `${withSet} of ${list.length}`);
const keys = [...new Set(list.flatMap((p) => Object.keys(p ?? {})))].sort();
console.log(`  fields: ${keys.join(", ")}`);
console.log(`${fail ? "FAILED" : "all passed"}`);
process.exitCode = fail ? 1 : 0;
