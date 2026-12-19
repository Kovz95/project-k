// One-off prod probe (throwaway branch, never merged): which of viz's non-listing price symbols (Event Lab Sigma's
// index universe and the FX rates ADV converts by, all constants in viz's source) the copy of the store holds, and
// from when. Read-only GETs; prints the public symbols and counts only.
const BASE = (process.argv[2] || "").replace(/\/$/, "");
const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
const cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
if (!r.ok || !cookie) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
const get = (p) => fetch(BASE + p, { headers: { cookie } });
const SIGMA = "SPY QQQ DIA IWM MDY VTI VTV VUG XLK XLF XLE XLV XLI XLY XLP XLU XLB XLC XLRE VNQ IYR SCHH RWR REM MORT SMH SOXX KRE KBE ITB XHB EFA EEM TLT IEF SHY TIP LQD HYG ^TNX GLD SLV USO UNG DBA ^VIX VXX BTC-USD ETH-USD".split(" ");
const FX = "AUD BRL CAD CHF CNY DKK EUR GBP HKD INR JPY KRW SEK TRY TWD".split(" ").map((c) => `${c}USD=X`);
const ALT = ["BTCUSD", "ETHUSD", "^GSPC", ...FX.map((s) => s.replace("=X", ""))];
for (const [label, list] of [["Sigma", SIGMA], ["FX as viz spells them", FX], ["FMP spellings", ALT]]) {
  const held = [], missing = [];
  for (const s of list) {
    const res = await get(`/api/bars/prices/${encodeURIComponent(s)}`);
    if (res.ok) { const d = await res.json(); held.push(`${s}(${d.dates?.[0]?.slice(0, 4)}-${d.dates?.at(-1)})`); } else missing.push(s);
  }
  console.log(`${label}: ${held.length} of ${list.length} held`);
  console.log(`  held: ${held.join(" ")}`);
  console.log(`  not held: ${missing.join(" ")}`);
}
