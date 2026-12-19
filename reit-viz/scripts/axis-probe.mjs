// One-off prod probe (throwaway branch, never merged): one price source step 6 part 2. How far is the date axis
// (/api/dates: the workbook's days, then the price update's) from the days the workbook names traded according to
// FMP (their store bars through the hub, the price update's 25% rule)? Prints counts and calendar dates, never a name.
const BASE = (process.argv[2] || "").replace(/\/$/, "");
const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
const cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session="));
if (!r.ok || !cookie) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
const getJson = async (p) => (await fetch(BASE + p, { headers: { cookie } })).json();

const axisRaw = await getJson("/api/dates");
const axis = Array.isArray(axisRaw) ? axisRaw : axisRaw?.dates ?? [];
const status = await getJson("/api/data/status");
const wbLast = status?.workbookLastDate;
const wp = await getJson("/api/workbook-prices");
const names = Object.keys(wp?.workbook?.names ?? {});
console.log(`axis ${axis.length} days ${axis[0]} → ${axis[axis.length - 1]}; workbook ends ${wbLast}; ${names.length} workbook names`);

const byName = [];
let fromStore = 0;
for (const t of names) {
  const d = await getJson(`/api/yahoo-prices/${encodeURIComponent(t)}`).catch(() => null);
  if (!d?.dates?.length) continue;
  if (d.source === "store") fromStore++;
  const days = d.dates.map((x) => String(x).slice(0, 10)).filter((x, i) => d.closes?.[i] > 0);
  byName.push({ store: d.source === "store", days: new Set(days), first: days[0], last: days[days.length - 1] });
}
console.log(`${byName.length} names with daily bars, ${fromStore} answered from the store`);
const src = byName.filter((x) => x.store);
const count = new Map();
for (const x of src) for (const d of x.days) count.set(d, (count.get(d) ?? 0) + 1);
const start = axis[0], end = axis[axis.length - 1];
const inRange = (d) => d >= start && d <= end;
const live = (d) => src.filter((x) => x.first <= d && x.last >= d).length;
const rules = {
  "25% of all names": (d, c) => c >= Math.ceil(src.length * 0.25),
  "25% of names listed that day": (d, c) => c >= Math.max(1, Math.ceil(live(d) * 0.25)),
  "50% of names listed that day": (d, c) => c >= Math.max(1, Math.ceil(live(d) * 0.5)),
};
const axisSet = new Set(axis);
const yr = (ds) => { const m = {}; for (const d of ds) m[d.slice(0, 4)] = (m[d.slice(0, 4)] ?? 0) + 1; return Object.entries(m).map(([y, n]) => `${y}:${n}`).join(" "); };
const wd = (d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${d}T00:00:00Z`).getUTCDay()];
for (const [label, rule] of Object.entries(rules)) {
  const fmp = [...count.entries()].filter(([d, c]) => inRange(d) && rule(d, c)).map(([d]) => d).sort();
  const fmpSet = new Set(fmp);
  const onlyAxis = axis.filter((d) => !fmpSet.has(d));
  const onlyFmp = fmp.filter((d) => !axisSet.has(d));
  console.log(`\n== ${label}: ${fmp.length} FMP days in the axis's range; the axis ${axis.length}`);
  console.log(`  on the axis, not FMP days: ${onlyAxis.length} (by year ${yr(onlyAxis)})`);
  console.log(`    ${onlyAxis.slice(0, 60).map((d) => `${d} ${wd(d)} (${count.get(d) ?? 0}/${live(d)})`).join(", ")}${onlyAxis.length > 60 ? " …" : ""}`);
  console.log(`  FMP days not on the axis: ${onlyFmp.length} (by year ${yr(onlyFmp)})`);
  console.log(`    ${onlyFmp.slice(0, 60).map((d) => `${d} ${wd(d)} (${count.get(d)}/${live(d)})`).join(", ")}${onlyFmp.length > 60 ? " …" : ""}`);
  const wbPart = onlyAxis.filter((d) => !wbLast || d <= wbLast).length;
  console.log(`  of the axis-only days, ${wbPart} inside the workbook's range`);
}
// How many names have a bar on each axis day, as a spread.
const cov = axis.map((d) => (live(d) ? (count.get(d) ?? 0) / live(d) : 1));
const bucket = { "100%": 0, "90-99%": 0, "50-89%": 0, "1-49%": 0, "0%": 0 };
for (const c of cov) bucket[c >= 1 ? "100%" : c >= 0.9 ? "90-99%" : c >= 0.5 ? "50-89%" : c > 0 ? "1-49%" : "0%"]++;
console.log(`\naxis days by the share of listed names with an FMP bar: ${Object.entries(bucket).map(([k, v]) => `${k} ${v}`).join(" · ")}`);
