// viz's copy of the alert price database on prod (docs/one-price-source-plan.md step 4; server/bars): what
// it holds, its last sync and its last check against the store.
//   node scripts/bars-mirror-check.mjs [vizBase]
// With the site login on, set VIZ_PASSWORD. CI runs it as verify-prod.yml what=bars.
// BARS_ACTION=check runs a full check first and waits for it (it writes only the copy: a ticker that
// differs is read again whole); BARS_ACTION=sync runs a sync first. BARS_ACTION=source asks the hub's route for a
// sample of listed Global Universe names and counts how many the store answered and whether its bars are the copy's,
// asks it for the series that aren't listings (step 5 part 3: Sigma's indices and crypto, the FX rates ADV converts
// by) under Charts' spellings, and counts search's hits and the live quotes by source (part 4).
// BARS_ACTION=workbook (step 6) reads the daily price update's last check of the workbook names against the store
// (/api/workbook-prices); workbook-on / workbook-off set the workbook switch and wait for the run it starts. Held
// names are counted by reason, never named. BARS_ACTION=periods (step 7) runs the one period rule
// (shared/periodBars.ts) on every ticker's daily bars in the copy against its stored weekly and monthly bars
// (/api/bars/periods): how many agree, which fields differ, and which old rule a differing low matches.
// BARS_ACTION=hourly (step 7 part 3a) asks the hourly store (PriceService.GetHourlyBars through /api/bars/hourly)
// for four public series and a sample of listed names, which fills those from FMP the first time: candles in order,
// each with its session day, none on a weekend but crypto's, the forming one apart and newer, no second FMP fetch
// on a second ask, ?fresh= fetching again, and ^GSPC's candles against /api/intraday's on the times both hold; then
// /api/intraday for the same names: every answer from the store, each bar with its session day (part 3b).
// BARS_ACTION=keep (step 8 part 2) asks for an index the store didn't keep before (KEEP_NAME, default ^FTSE) and a name
// nobody lists, as a reader would on a miss (/api/bars/kept/ask): the index is kept (the worker fills its whole history),
// the hub answers it from the copy, and its hourly candles and live quote come from the store and FMP; the other is none.
// BARS_ACTION=noyahoo (step 8 part 3; `yahoo` still works) checks that nothing asks Yahoo: a listed name is answered from
// the store, a name nobody lists has no prices ("no prices: FMP has none") daily, hourly and as a quote, search offers
// the store's and FMP's hits only, the universe leaves the names without prices out of its lists, and Yahoo's old files
// were deleted (part 3b). The store, hourly and Yahoo switches, the comparisons with Yahoo (compare, reference) and the
// ledger (yahoo-left) went in part 3b.
// Counts only: the repository is public, so no listing's ticker is printed; the series that aren't listings are
// fixed public symbols (indices, FX rates, crypto) and are named. /api/kv and /api/workspaces are
// compared before and after.
import { scrub } from "./ci-redact.ts";

const BASE = (process.argv[2] || "https://45-63-20-126.sslip.io").replace(/\/$/, "");
const ACTION = process.env.BARS_ACTION || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let SESSION = "";
if (process.env.VIZ_PASSWORD) {
  const r = await fetch(`${BASE}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
  SESSION = ((r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session=")) ?? "").slice("viz_session=".length);
  if (!r.ok || !SESSION) { console.error(`sign-in failed: HTTP ${r.status}`); process.exit(2); }
}
const headers = SESSION ? { cookie: `viz_session=${SESSION}` } : {};
const get = async (p) => { const res = await fetch(BASE + p, { headers }); return { status: res.status, body: await res.json().catch(() => null) }; };
const post = async (p) => { const res = await fetch(BASE + p, { method: "POST", headers }); return { status: res.status, body: await res.json().catch(() => null) }; };

async function snapshot() {
  const out = {};
  for (const p of ["/api/kv", "/api/workspaces"]) {
    try {
      const j = (await get(p)).body;
      const rows = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : Object.entries(j ?? {}).map(([key, v]) => ({ key, ...(typeof v === "object" && v ? v : {}) }));
      out[p] = rows.map((x) => `${x.key ?? x.id ?? x.name}@${x.updatedAt ?? x.updated_at ?? ""}`).sort();
    } catch (e) { out[p] = [`unreadable: ${e.message}`]; }
  }
  return out;
}

const results = [];
const check = (name, ok, detail = "") => { results.push(!!ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };
const before = await snapshot();
const age = (iso) => (iso ? ((Date.now() - Date.parse(iso)) / 60_000).toFixed(0) : "?");

let s = await get("/api/bars/status");
check("the status route answers", s.status === 200 && s.body?.held, `HTTP ${s.status}${s.body ? `, scheduled ${s.body.scheduled ? "on" : "off"}` : ""}`);
if (s.status !== 200) await finish();

if (ACTION === "source") {
  const src = await get("/api/bars/source");
  const sw = src.body ?? {};
  check("the source route answers, with the hub's readers installed", src.status === 200 && sw.readers === true, `HTTP ${src.status}, readers ${sw.readers}`);
  console.log(`  copy synced ${sw.synced ? "yes" : "no"}, ${sw.held} tickers held; workbook switch ${sw.workbook ? "on" : "off"}`);
  const a = sw.asks ?? {};
  console.log(`  since the server started (${a.since}): ${a.answered} answered from the copy, ${a.notHeld} not held, ${a.failed} failed, ${a.ms} ms reading it`);
  // A sample through the hub's own route: every 50th listed name with a store listing, at most 40.
  const gu = (await get("/api/global-universe/live")).body;
  const rows = (Array.isArray(gu) ? gu : gu?.records ?? []).filter((r) => r?.ticker && r.alertSymbol && r.listed !== false);
  const sample = rows.filter((_, i) => i % 50 === 0).slice(0, 40);
  let fromStore = 0, sameAsCopy = 0, from2010 = 0, other = 0, failed = 0, held = 0;
  for (const r of sample) {
    const t = encodeURIComponent(String(r.ticker));
    const [hub, copy] = await Promise.all([get(`/api/yahoo-prices/${t}`), get(`/api/bars/prices/${t}`)]);
    if (copy.status === 200) held++;
    if (hub.status !== 200 || !hub.body?.dates?.length) { failed++; continue; }
    if (hub.body.source !== "store") { other++; continue; }
    fromStore++;
    const h = hub.body, c = copy.body;
    if (h.dates[0] >= "2010-01-01") from2010++;
    const n = h.dates.length, m = c?.dates?.length ?? 0;
    if (m && h.dates[n - 1] === c.dates[m - 1] && h.closes[n - 1] === c.closes[m - 1] && h.adjCloses[n - 1] === c.adjCloses[m - 1]) sameAsCopy++;
  }
  console.log(`  sample of ${sample.length} listed names (${held} held by the copy): ${fromStore} from the store, ${other} from elsewhere, ${failed} unanswered`);
  check("the store answers every sampled name the copy holds, and nothing else answers", fromStore === held && other === 0, `${fromStore} of ${held}, ${other} elsewhere`);
  check("the hub's bars are the copy's (newest day, close and adjusted close)", sameAsCopy === fromStore, `${sameAsCopy} of ${fromStore}`);
  check("the hub's bars start in 2010", from2010 === fromStore, `${from2010} of ${fromStore}`);
  // The series that aren't listings, as viz asks for them.
  const SERIES = ["^GSPC", "^TNX", "^VIX", "VXX", "BTC-USD", "ETH-USD",
    ..."AUD BRL CAD CHF CNY DKK EUR GBP HKD INR JPY KRW SEK TRY TWD".split(" ").map((c) => `${c}USD=X`)];
  // Held as asked, or (an FX rate) the other way round: the worker keeps each currency's convention quote.
  const spellings = (y) => {
    const fx = /^([A-Z]{3})USD=X$/.exec(y);
    if (fx) return [`${fx[1]}USD`, `USD${fx[1]}`];
    return [y.replace(/^(BTC|ETH)-USD$/, "$1USD")];
  };
  const sHeld = [], sStore = [], sDollars = [], sOther = [];
  for (const y of SERIES) {
    const [hub, ...names] = await Promise.all([get(`/api/yahoo-prices/${encodeURIComponent(y)}`), ...spellings(y).map((s) => get(`/api/bars/name/${encodeURIComponent(s)}`))]);
    if (names.some((n) => n.status === 200)) sHeld.push(y);
    if (hub.status === 200 && hub.body?.source === "store") { sStore.push(y); if (hub.body.currency === "USD") sDollars.push(y); }
    else sOther.push(y);
  }
  console.log(`  series that aren't listings: ${sHeld.length} of ${SERIES.length} held by the copy, ${sStore.length} answered from the store`);
  console.log(`    held: ${sHeld.join(" ") || "-"}`);
  console.log(`    not answered: ${sOther.join(" ") || "-"}`);
  check("the store answers every series the copy holds, in dollars", sStore.length === sHeld.length && sDollars.length === sStore.length, `${sStore.length} of ${sHeld.length}, ${sDollars.length} in USD`);
  // Part 4: search and live quotes. Public queries and symbols only; counts printed.
  let storeHits = 0, fmpHits = 0, otherHits = 0;
  for (const q of ["apple", "VIX", "JPY", "bitcoin"]) {
    const r = await get(`/api/yahoo-search?q=${encodeURIComponent(q)}`);
    for (const h of r.body?.results ?? []) h.source === "store" ? storeHits++ : h.source === "fmp" ? fmpHits++ : otherHits++;
  }
  console.log(`  search (4 public queries): ${storeHits} hits from the price database, ${fmpHits} from FMP's search, ${otherHits} from elsewhere`);
  const LIVE = ["SPY", "^VIX", "JPYUSD=X", "BTC-USD"];
  const lq = await fetch(`${BASE}/api/quotes/live`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ symbols: LIVE }) });
  const quotes = (await lq.json().catch(() => null))?.quotes ?? [];
  const fmpQ = quotes.filter((x) => x?.source === "fmp" && x.last > 0).length, priced = quotes.filter((x) => x?.last > 0).length;
  console.log(`  live quotes (${LIVE.join(" ")}): ${priced} priced, ${fmpQ} from FMP`);
  check("search answers from the price database and FMP only", storeHits > 0 && otherHits === 0, `${storeHits} store, ${fmpHits} FMP, ${otherHits} elsewhere`);
  check("FMP quotes the held names live", lq.status === 200 && fmpQ === LIVE.length, `${fmpQ} of ${LIVE.length}`);
}

if (ACTION === "workbook" || ACTION === "workbook-on" || ACTION === "workbook-off") {
  if (ACTION !== "workbook") {
    const since = (await get("/api/workbook-prices")).body?.workbook?.checkedAt ?? "";
    const on = ACTION === "workbook-on";
    const r = await post(`/api/bars/source?workbook=${on ? 1 : 0}`);
    check(`the workbook switch is set ${on ? "on" : "off"}`, r.status === 200 && r.body?.workbook === on, `HTTP ${r.status}`);
    const t0 = Date.now();
    for (;;) {
      await sleep(15_000);
      if (((await get("/api/workbook-prices")).body?.workbook?.checkedAt ?? "") > since) break;
      if (Date.now() - t0 > 15 * 60_000) { check("the daily price update ran within 15 minutes", false); await finish(); }
    }
    console.log(`  the daily price update ran in about ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  const a = await get("/api/workbook-prices");
  const w = a.body?.workbook;
  check("the workbook prices route answers with a check", a.status === 200 && !!w, `HTTP ${a.status}`);
  if (w) {
    const all = Object.values(w.names ?? {});
    const pass = all.filter((c) => c.use === "store"), held = all.filter((c) => c.use === "workbook");
    const cat = (x) => (/over 1%/.test(x) ? "days over 1%" : /another scale/.test(x) ? "another scale" : /steps from/.test(x) ? "a step" : /bars end/.test(x) ? "the store's bars end"
      : /doesn't hold/.test(x) ? "not in the store" : /report lists/.test(x) ? "listed by Price sources" : /no workbook day/.test(x) ? "no shared day" : "other");
    const tally = {};
    for (const c of held) for (const k of new Set((c.why ?? []).map(cat))) tally[k] = (tally[k] ?? 0) + 1;
    const buckets = { "1 day": 0, "2-5 days": 0, "6-20 days": 0, "over 20": 0 };
    let before2021 = 0;
    for (const c of held) {
      if (!c.over1) continue;
      buckets[c.over1 === 1 ? "1 day" : c.over1 <= 5 ? "2-5 days" : c.over1 <= 20 ? "6-20 days" : "over 20"]++;
      if (c.worst?.date && c.worst.date < "2021-03-01") before2021++;
    }
    const rebuilt = all.filter((c) => c.rebuilt).length;
    console.log(`  switch ${a.body.on ? "on" : "off"}; checked ${age(w.checkedAt)} min ago; ${all.length} workbook names: ${pass.length} pass (${pass.filter((c) => c.factor !== 1).length} at ×100 or ÷100), ${held.length} held; ${Object.keys(a.body.decisions ?? {}).length} decided`);
    console.log(`  held because (a name can have several): ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(" · ") || "none"}`);
    console.log(`  held names' days over 1%: ${Object.entries(buckets).map(([k, v]) => `${k} ${v}`).join(" · ")}; ${before2021} with their largest before 2021-03 (the report's start)`);
    console.log(`  days compared on the names that pass: ${pass.reduce((s, c) => s + (c.shared ?? 0), 0)}; rebuilt ${rebuilt}: ${w.days} workbook days set to the store's bar, ${w.kept} kept (the store lacks them)`);
    if (a.body.lastRun) console.log(`  the price update's last run: ${a.body.lastRun.ok ? "ok" : "FAILED"}, ${age(a.body.lastRun.at)} min ago`);
    check("the copy had synced for the check", w.synced === true);
    check("the price update's last run didn't fail", a.body.lastRun?.ok !== false);
    if (a.body.on) {
      check("with the switch on, names that pass are rebuilt", rebuilt > 0 && rebuilt <= pass.length, `${rebuilt} of ${pass.length}`);
      check("…and no held name is", !all.some((c) => c.rebuilt && c.use === "workbook"));
    } else {
      check("with the switch off, no name is rebuilt", rebuilt === 0, `${rebuilt}`);
    }
  }
}

if (ACTION === "periods") {
  const t0 = Date.now();
  let r;
  for (;;) {
    r = await get("/api/bars/periods");
    if (r.status !== 202) break;
    if (Date.now() - t0 > 20 * 60_000) { check("the period check finishes within 20 minutes", false); await finish(); }
    await sleep(10_000);
  }
  check("the period check answers", r.status === 200 && r.body?.weekly, `HTTP ${r.status}${r.body?.error ? `: ${scrub(r.body.error, 160)}` : ""}`);
  if (r.status === 200) {
    const a = r.body;
    const pct = (x, n) => (n ? `${((100 * x) / n).toFixed(2)}%` : "-");
    console.log(`  ${(a.ms / 1000).toFixed(0)} s: ${a.tickers} tickers, ${a.noDaily} without daily bars`);
    for (const kind of ["weekly", "monthly"]) {
      const c = a[kind];
      console.log(`  ${kind}: ${c.compared} stored bars compared, ${c.equal} equal (${pct(c.equal, c.compared)}), ${c.differ} differ in ${a.tickersDiffer[kind]} tickers`);
      console.log(`    fields off: open ${c.fields.open}, high ${c.fields.high}, low ${c.fields.low}, close ${c.fields.close}, volume ${c.fields.volume}`);
      console.log(`    a low the rule doesn't give: the plain minimum ${c.lowOld.plainMin}, the worker's old rule ${c.lowOld.workerRule}, neither ${c.lowOld.neither}`);
      if (c.openOld) console.log(`    an open the rule doesn't give: the first day's, missing (the old rule) ${c.openOld.firstDay}, neither ${c.openOld.neither}`);
      console.log(`    differing since 2021-03-01 ${c.differSince2021}, in the last 62 days ${c.differRecent}; stamped another day ${c.stampDiffer}`);
      console.log(`    stored with no daily bar ${c.storeOnly}${c.storeBefore === undefined ? "" : ` (and ${c.storeBefore} before the first daily bar)`}; rule periods not stored: inside the span ${c.ruleOnlyInside}, after the newest ${c.ruleOnlyAfter}${c.forming === undefined ? "" : ` (and ${c.forming} forming)`} (${c.behind} tickers more than one behind)`);
      if (c.byYear) {
        const years = (m) => Object.entries(m).sort().map(([y, n]) => `${y} ${n}`).join(", ") || "none";
        console.log(`    by year: differ ${years(c.byYear.differ)}`);
        console.log(`             stored with no daily bar ${years(c.byYear.storeOnly)}`);
        console.log(`             gaps inside ${years(c.byYear.ruleOnlyInside)}`);
        console.log(`    fields off together: ${Object.entries(c.fieldSets).sort((p, q) => q[1] - p[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(", ")}`);
      }
      // Ticker groups (counts; the months and suffixes are calendar facts and public exchange codes, never a name).
      const top = (m, n = 10) => Object.entries(m).sort((p, q) => q[1] - p[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(", ");
      for (const [g, label] of [["differ", "with differing bars"], ["storeOnly", "with stored bars that have no daily bar"], ["afterOne", "one period after the newest stored"], ["behind", "more than one behind"]]) {
        const x = a.groups?.[kind]?.[g];
        if (!x?.tickers) continue;
        console.log(`    tickers ${label}: ${x.tickers} (${x.listed} listed${a.listingsRead ? "" : ", listings unread"}, ${x.noneStored} with no ${kind} bars)`);
        console.log(`      newest stored: ${top(x.newestStored)}; last daily: ${top(x.lastDaily)}; exchanges: ${top(x.exchanges, 12)}`);
      }
    }
    const ex = Object.entries(a.byExchange).filter(([, x]) => x.weeklyDiffer || x.monthlyDiffer).sort((p, q) => q[1].weeklyDiffer + q[1].monthlyDiffer - p[1].weeklyDiffer - p[1].monthlyDiffer);
    console.log(`  exchanges with differing bars (suffix: tickers, weekly, monthly): ${ex.slice(0, 20).map(([k, x]) => `${k} ${x.tickers}/${x.weeklyDiffer}/${x.monthlyDiffer}`).join(", ") || "none"}`);
    check("it compared every ticker the copy holds", a.tickers >= 11_000 && a.weekly.compared > 1e6 && a.monthly.compared > 2e5, `${a.weekly.compared} weeks, ${a.monthly.compared} months`);
  }
  await finish();
}

if (ACTION === "noyahoo" || ACTION === "yahoo") {
  const UNKNOWN = "ZZQXNOSUCHNAME";
  const src = (await get("/api/bars/source")).body ?? {};
  const rt = src.yahooRetired;
  console.log(`  copy ${src.synced ? "synced" : "not synced"}; Yahoo's old files: ${rt ? `deleted ${rt.at}: ${rt.files} file(s), ${Math.round(rt.bytes / 1e6)} MB (${Object.entries(rt.folders ?? {}).map(([k, v]) => `${k} ${v.files}`).join(", ")}), ${rt.errors} error(s)` : "not retired since the server started"}`);
  check("Yahoo's old files were deleted after start-up, without errors", !!rt && rt.errors === 0, rt ? `${rt.files} file(s), ${rt.errors} error(s)` : "not yet (a minute after start-up)");
  const gu = (await get("/api/global-universe/live")).body ?? {};
  const recs = Array.isArray(gu) ? gu : gu.records ?? [];
  const noPrices = recs.filter((x) => x?.prices === false);
  console.log(`  universe: ${recs.length} rows, ${recs.filter((x) => x?.listed !== false).length} in the lists, ${noPrices.length} without prices (stats: ${gu.stats?.noPrices ?? "none"})`);
  const sample = recs.filter((x) => x?.ticker && x.alertSymbol && x.listed !== false).filter((_, i) => i % 500 === 0).slice(0, 5).map((x) => String(x.ticker));
  let fromStore = 0;
  for (const t of sample) { const p = await get(`/api/yahoo-prices/${encodeURIComponent(t)}`); if (p.status === 200 && p.body?.source === "store") fromStore++; }
  const u = await get(`/api/yahoo-prices/${UNKNOWN}`);
  const ui = await get(`/api/intraday/${UNKNOWN}?interval=60m&days=30`);
  const uq = (await fetch(BASE + "/api/quotes/live", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ symbols: [UNKNOWN] }) }).then((x) => x.json()).catch(() => null))?.quotes?.[0];
  const sr = (await get("/api/yahoo-search?q=gold")).body?.results ?? [];
  const bySource = {};
  for (const h of sr) bySource[h.source ?? "untagged"] = (bySource[h.source ?? "untagged"] ?? 0) + 1;
  console.log(`  search "gold": ${Object.entries(bySource).map(([k, n]) => `${k} ${n}`).join(", ") || "no hits"}`);
  console.log(`  ${sample.length} listed name(s) asked: ${fromStore} from the store; ${UNKNOWN}: daily HTTP ${u.status} "${u.body?.detail ?? ""}", hourly HTTP ${ui.status} "${ui.body?.detail ?? ""}", quote "${uq?.error ?? (uq?.last != null ? "priced" : "none")}"`);
  check("listed names are answered from the store", sample.length > 0 && fromStore === sample.length, `${fromStore} of ${sample.length}`);
  check("a name nobody lists has no daily prices, and says so", u.status === 404 && u.body?.detail === "no prices: FMP has none", `HTTP ${u.status}`);
  check("…no hourly prices", ui.status === 502 && ui.body?.detail === "no hourly prices: FMP has none", `HTTP ${ui.status}`);
  check("…and no quote", uq?.error === "no quote: FMP has none", uq?.error ?? "priced");
  check("search offers the store's and FMP's hits only", Object.keys(bySource).every((k) => k === "store" || k === "fmp") && (bySource.fmp ?? 0) + (bySource.store ?? 0) > 0, JSON.stringify(bySource));
  check("the universe leaves the names without prices out of its lists", noPrices.length > 0 && noPrices.every((x) => x.listed === false) && gu.stats?.noPrices === noPrices.length, `${noPrices.length} rows, stats ${gu.stats?.noPrices}`);
  for (const gone of ["store", "hourly", "yahoo"]) {
    const r = await post(`/api/bars/source?${gone}=1`);
    check(`the ${gone} switch is gone (the route refuses it, and changes nothing)`, r.status === 400, `HTTP ${r.status}`);
  }
}

if (ACTION === "keep") {
  // Public names only: an index (KEEP_NAME, default ^FTSE) and a name nobody lists. Everything else is counts.
  const KEEP = process.env.KEEP_NAME || "^FTSE";
  const UNKNOWN = "ZZQXNOSUCHNAME";
  const k0 = (await get("/api/bars/kept")).body ?? {};
  const counts = (k) => Object.entries(k ?? {}).map(([s, n]) => `${s} ${n}`).join(", ");
  console.log(`  since start-up: ${k0.asked ?? 0} name(s) asked about in ${k0.calls ?? 0} call(s) (${k0.failedCalls ?? 0} failed); answers: ${counts(k0.answers)}; remembered now: ${counts(k0.remembered)}`);
  const r = await post(`/api/bars/kept/ask?name=${encodeURIComponent(KEEP)}`);
  const a = r.body ?? {};
  console.log(`  ${KEEP}: ${a.remembered?.status ?? "no answer"}${a.remembered?.reason ? ` (${a.remembered.reason})` : ""} in ${a.ms} ms; the hub answers ${a.days} day(s), ${a.first} to ${a.last}`);
  check("the copy has synced (the keeper asks only then)", a.on === true);
  check(`${KEEP} is held by the store after the ask, and the hub answers it from the copy`, r.status === 200 && a.held === true && a.answers === true, `${a.remembered?.status}, HTTP ${r.status}`);
  check("…with its daily history from 2010", a.days > 3000 && a.first <= "2010-01-31", `${a.days} days from ${a.first}`);
  const u = await post(`/api/bars/kept/ask?name=${UNKNOWN}`);
  check("a name FMP doesn't know is none, and not answered", u.status === 200 && u.body?.held === false && u.body?.remembered?.status === "none" && !u.body?.answers, `${u.body?.remembered?.status}: ${u.body?.remembered?.reason ?? ""}`);
  let hr = null;
  for (let i = 0; i < 4 && hr?.body?.source !== "store"; i++) {
    if (i) await sleep(20_000);
    hr = await get(`/api/intraday/${encodeURIComponent(KEEP)}?interval=60m&days=60`);
  }
  console.log(`  ${KEEP} hourly: HTTP ${hr.status}, ${hr.body?.timestamps?.length ?? 0} candle(s) from ${hr.body?.source ?? "?"}`);
  check(`${KEEP}'s hourly candles come from the store`, hr.status === 200 && hr.body?.source === "store" && hr.body.timestamps?.length > 100, `${hr.body?.source}, ${hr.body?.timestamps?.length ?? 0}`);
  const lq = await fetch(`${BASE}/api/quotes/live`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ symbols: [KEEP] }) });
  const q = ((await lq.json().catch(() => null))?.quotes ?? [])[0];
  console.log(`  ${KEEP} live quote: ${q?.last > 0 ? "priced" : "not priced"} by ${q?.source ?? "?"}`);
  check(`${KEEP}'s live quote is FMP's`, q?.source === "fmp" && q.last > 0, q?.source ?? "none");
  const k1 = (await get("/api/bars/kept")).body ?? {};
  check("the asks were counted", (k1.asked ?? 0) >= (k0.asked ?? 0) + 2, `${k0.asked ?? 0} → ${k1.asked ?? 0}`);
  await finish();
}

if (ACTION === "tail") {
  // The bulk routes send a store series to its newest bar (server/bars/bulkRows.ts): an index has no volume, and from the
  // store switch until 2026-12-20 (PR #126) its newest 15 days were cut from /bars and /closes. Public series and one US
  // listing only.
  const NAMES = ["^VIX", "^TNX", "GBPUSD=X", "AAPL"];
  const postJson = async (p, body) => {
    const res = await fetch(BASE + p, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const closes = (await postJson("/api/yahoo-prices/closes", { tickers: NAMES, days: 30 })).body?.results ?? {};
  const bars = (await postJson("/api/yahoo-prices/bars", { tickers: NAMES, fields: ["closes"] })).body ?? {};
  for (const t of NAMES) {
    const one = await get(`/api/yahoo-prices/${encodeURIComponent(t)}`);
    const last = one.body?.dates?.at(-1);
    const c = closes[t]?.dates?.at(-1);
    const b = bars.lastBar?.[t] ?? bars.results?.[t]?.dates?.at(-1);
    check(`${t}: /closes and /bars end on the name's last bar`, !!last && c === last && b === last, `${one.body?.source ?? "?"}: last ${last}, closes ${c}, bars ${b}`);
  }
  await finish();
}

if (ACTION === "hourly") {
  const src = (await get("/api/bars/source")).body ?? {};
  const a = src.hourlyAsks ?? {};
  console.log(`  /api/intraday since ${a.since}: ${a.store} from the store, ${a.notKept} not kept (no hourly prices), ${a.failed} alert stack didn't answer`);
  const SAMPLE_SERIES = ["^GSPC", "BTC-USD", "GBPUSD=X"];
  const gu = (await get("/api/global-universe/live")).body;
  const listed = (Array.isArray(gu) ? gu : gu?.records ?? []).filter((r) => r?.ticker && r.alertSymbol && r.listed !== false);
  const names = [...SAMPLE_SERIES, ...listed.filter((_, i) => i % 400 === 0).slice(0, 8).map((r) => String(r.ticker))];
  const by = {}, missingDays = [], keptNotStore = [];
  let kept = 0, same = 0, compared = 0;
  for (const t of names) {
    const enc = encodeURIComponent(t);
    const [i, s] = await Promise.all([get(`/api/intraday/${enc}?interval=60m&days=60`), get(`/api/bars/hourly/${enc}?since=${Date.now() - 60 * 86400_000}`)]);
    const d = i.body ?? {};
    const who = i.status === 200 ? d.source ?? "untagged" : `HTTP ${i.status}`;
    by[who] = (by[who] ?? 0) + 1;
    if (i.status === 200 && !(Array.isArray(d.days) && d.days.length === d.timestamps?.length && d.days.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)))) missingDays.push(SAMPLE_SERIES.includes(t) ? t : "a listing");
    const isKept = s.status === 200 && s.body?.bars?.length > 0;
    if (isKept) kept++;
    if (isKept) {
      if (d.source !== "store") keptNotStore.push(SAMPLE_SERIES.includes(t) ? t : "a listing");
      else {
        const at = new Map(s.body.bars.map((b) => [Math.round(b.t / 1000), b.c]));
        for (let k = 0; k < d.timestamps.length; k++) if (at.has(d.timestamps[k])) { compared++; if (at.get(d.timestamps[k]) === d.closes[k]) same++; }
      }
    }
  }
  console.log(`  /api/intraday for ${names.length} names (${kept} kept by the store): ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  check("every /api/intraday answer carries a session day for each bar", missingDays.length === 0, missingDays.join(", ") || `${names.length} names`);
  check("every name the store keeps is answered from it", keptNotStore.length === 0, keptNotStore.join(", ") || `${kept} of ${kept}`);
  check("…with the store's own candles", compared > 0 && same === compared, `${same} of ${compared}`);
  check("nothing else answers /api/intraday", Object.keys(by).every((k) => k === "store" || k.startsWith("HTTP ")), JSON.stringify(by));
}

if (ACTION === "hourly") {
  const SERIES = ["^GSPC", "BTC-USD", "GBPUSD=X", "JPYUSD=X"];
  const gu = (await get("/api/global-universe/live")).body;
  const listed = (Array.isArray(gu) ? gu : gu?.records ?? []).filter((r) => r?.ticker && r.alertSymbol && r.listed !== false);
  const sample = listed.filter((_, i) => i % 400 === 0).slice(0, 8).map((r) => String(r.ticker));
  const ask = async (t, q = "") => {
    const t0 = Date.now();
    const r = await get(`/api/bars/hourly/${encodeURIComponent(t)}?forming=1${q}`);
    return { ...r, ms: Date.now() - t0 };
  };
  const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();
  const problems = (a) => {
    const b = a.bars ?? [], out = [];
    for (let i = 1; i < b.length; i++) {
      if (!(b[i].t > b[i - 1].t)) { out.push("times out of order"); break; }
    }
    for (let i = 1; i < b.length; i++) {
      if (b[i].day < b[i - 1].day) { out.push("days out of order"); break; }
    }
    if (b.some((x) => !/^\d{4}-\d{2}-\d{2}$/.test(x.day))) out.push("a candle without its day");
    if (b.length && b[b.length - 1].t > Date.now()) out.push("a candle opening in the future");
    if (a.forming && b.length && !(a.forming.t > b[b.length - 1].t)) out.push("the forming candle isn't the newest");
    const weekendOk = /crypto|india|nse|bse/i.test(a.exchange ?? "");
    const wk = b.filter((x) => [0, 6].includes(weekday(x.day))).length;
    if (wk && !weekendOk) out.push(`${wk} candles on a weekend day`);
    return out;
  };
  const first = new Map();
  for (const t of [...SERIES, ...sample]) first.set(t, await ask(t));
  for (const t of SERIES) {
    const r = first.get(t), a = r.body ?? {}, b = a.bars ?? [];
    console.log(`  ${t}: HTTP ${r.status}, ${a.exchange ?? "-"}, ${b.length} candles ${b[0]?.day ?? "-"}..${b[b.length - 1]?.day ?? "-"}, forming ${a.forming ? "yes" : "no"}, ${r.ms} ms${a.fetchError ? `, fetch error: ${a.fetchError}` : ""}`);
    check(`${t}: held, with candles, in order, each with its day`, r.status === 200 && b.length > 0 && !problems(a).length, problems(a).join("; ") || `${b.length} candles`);
  }
  let kept = 0, none = 0, noHistory = 0, bad = 0, errs = 0, ms = 0;
  const spans = [], exchanges = {};
  for (const t of sample) {
    const r = first.get(t), a = r.body ?? {};
    ms += r.ms;
    if (r.status === 404) { none++; continue; }
    if (r.status !== 200) { errs++; continue; }
    kept++;
    if (a.noHistory) { noHistory++; continue; }
    if (a.fetchError) errs++;
    if (problems(a).length) bad++;
    exchanges[a.exchange] = (exchanges[a.exchange] ?? 0) + 1;
    if (a.bars?.length) spans.push(a.bars[0].day);
  }
  spans.sort();
  console.log(`  sample of ${sample.length} listed names: ${kept} kept by the store (${noHistory} with no FMP hourly history), ${none} not kept, ${errs} errors; ${ms} ms in all`);
  console.log(`  exchanges: ${Object.entries(exchanges).map(([k, n]) => `${k} ${n}`).join(", ") || "-"}; first days ${spans[0] ?? "-"}..${spans[spans.length - 1] ?? "-"}`);
  check("every sampled name the store keeps answers in order, each candle with its day, no weekend day but crypto's or India's", kept > 0 && bad === 0 && errs === 0, `${bad} with problems, ${errs} errors`);
  // ^GSPC: New York candles at :30, each the New York day it opened on.
  const g = first.get("^GSPC").body?.bars ?? [];
  const ny = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const parts = (t) => Object.fromEntries(ny.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  const offDay = g.filter((x) => { const p = parts(x.t); return `${p.year}-${p.month}-${p.day}` !== x.day; }).length;
  const offSlot = g.filter((x) => { const p = parts(x.t); return p.minute !== "30" || p.hour < "09" || p.hour > "15"; }).length;
  check("^GSPC: every candle opens at :30 between 09:30 and 15:30 New York, on its own New York day", g.length && !offDay && !offSlot, `${offDay} off their day, ${offSlot} off the slots`);
  // Against /api/intraday's (the store's, read through viz), on the times both hold.
  const own = (await get(`/api/intraday/${encodeURIComponent("^GSPC")}`)).body;
  if (own?.timestamps?.length) {
    const at = new Map(own.timestamps.map((s, i) => [s * 1000, own.closes[i]]));
    const shared = g.filter((x) => at.has(x.t));
    const same = shared.filter((x) => Math.abs(x.c / at.get(x.t) - 1) < 0.0005).length;
    console.log(`  ^GSPC against /api/intraday's (${own.source ?? "?"}): ${shared.length} times both hold, ${same} closes within 0.05%`);
    check("^GSPC's closes are /api/intraday's on at least 99% of the times both hold", shared.length > 100 && same / shared.length >= 0.99, `${same} of ${shared.length}`);
  } else console.log("  /api/intraday had no ^GSPC answer: not compared");
  // A second ask fetches nothing new; ?fresh= after a minute fetches again.
  const again = [];
  for (const t of [...SERIES, ...sample]) if (first.get(t).status === 200 && first.get(t).body?.fetchedAt) again.push([t, (await get(`/api/bars/hourly/${encodeURIComponent(t)}`)).body]);
  const refetched = again.filter(([t, a]) => a?.fetchedAt !== first.get(t).body.fetchedAt).length;
  check("a second ask straight after makes no FMP fetch (the same fetch time)", again.length && refetched === 0, `${refetched} of ${again.length} fetched again`);
  await sleep(61_000);
  const btc0 = first.get("BTC-USD").body?.fetchedAt;
  const btc = await ask("BTC-USD", `&fresh=${Date.now()}`);
  check("?fresh= after the last fetch fetches again", btc.status === 200 && btc.body?.fetchedAt && btc.body.fetchedAt !== btc0, `${btc0} → ${btc.body?.fetchedAt}`);
  await finish();
}

if (ACTION === "check" || ACTION === "sync") {
  const key = ACTION === "check" ? "lastCheck" : "lastSync";
  const was = s.body[key]?.startedAt;
  const t0 = Date.now();
  const r = await post(`/api/bars/${ACTION}`);
  check(`a ${ACTION} is asked for`, r.status === 202, `HTTP ${r.status}${r.body?.running ? `, ${r.body.running} running` : ""}`);
  for (;;) {
    await sleep(15_000);
    s = await get("/api/bars/status");
    if (s.body?.[key]?.startedAt && s.body[key].startedAt !== was && !s.body.running) break;
    if (s.body?.lastError && Date.parse(s.body.lastError.at) > t0) break;
    if (Date.now() - t0 > 25 * 60_000) { check(`the ${ACTION} finishes within 25 minutes`, false); await finish(); }
  }
  console.log(`  the ${ACTION} took ${Math.round((Date.now() - t0) / 1000)} s`);
}

const b = s.body;
const h = b.held;
check("it holds every listing's bars", h.tickers >= 11_000 && h.daily >= 40e6, `${h.tickers} tickers; daily ${(h.daily / 1e6).toFixed(1)}M, weekly ${(h.weekly / 1e6).toFixed(2)}M, monthly ${(h.monthly / 1e6).toFixed(2)}M, dividends ${(h.dividends / 1e3).toFixed(0)}k rows`);
check("it synced in the last hour", b.cursor && Date.now() - Date.parse(b.cursor) < 60 * 60_000, `cursor ${age(b.cursor)} min old`);
const ls = b.lastSync;
if (ls) console.log(`  last sync (${ls.kind}): ${ls.listed} listed, ${ls.whole} read whole, ${ls.changed} changed, ${ls.rowsRead} rows, ${ls.removed} removed, ${(ls.tookMs / 1000).toFixed(1)} s, ${age(ls.startedAt)} min ago`);
const err = b.lastError;
const newest = Math.max(Date.parse(ls?.startedAt ?? 0) || 0, Date.parse(b.lastCheck?.startedAt ?? 0) || 0);
check("no failure since the last sync or check", !err || Date.parse(err.at) < newest, err ? `${err.what}: ${scrub(err.message, 160)}` : "");
const c = b.lastCheck;
check("there has been a check against the store", !!c);
if (c) {
  console.log(`  last check ${age(c.startedAt)} min ago, ${(c.tookMs / 1000).toFixed(0)} s: ${c.tickers} tickers, ${c.compared} ticker × kind compared, ${c.matched} matched to the bit`);
  console.log(`  differed: ${c.missingHere} short here, ${c.extraHere} extra here, ${c.valuesDiffer} values (daily ${c.differ.daily}, weekly ${c.differ.weekly}, monthly ${c.differ.monthly}, dividends ${c.differ.dividends}); ${c.repaired} read again`);
  check("after the check every ticker matches the store", c.stillDiffer === 0, `${c.stillDiffer} still differ`);
  check("the check compared every kind it holds", c.compared >= h.tickers, `${c.compared} compared`);
}
await finish();

async function finish() {
  const after = await snapshot();
  check("saved state (/api/kv, /api/workspaces) unchanged", JSON.stringify(before) === JSON.stringify(after));
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
