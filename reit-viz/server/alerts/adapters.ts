// Screen adapters for nightly alerts: spec → hits. Each adapter calls the
// same engine module its screen page calls (imported from the client via
// "@/lib/…"), fed by the client's own loaders (see worker.ts). Runs only
// inside the alert worker thread.
import type { AlertHit, AlertUniverse } from "@shared/alerts";
import { allPairs, boundedMap, budgetLeftMs, noteRun, noteSkipped, pairTotal, pool } from "./runBudget";

export type Adapter = (spec: any) => Promise<AlertHit[]>;

/** Sweeps are CPU work per name, so more lanes only add memory. */
const SWEEP_LANES = 3;

/** Reclassifications from Universe › Workbook / Global (docs/global-classification-edit-plan.md
 *  §2.5): the same override store the pages read, fetched once per alert run. */
let overridesP: Promise<Record<string, Record<string, string>>> | null = null;
function classOverrides(): Promise<Record<string, Record<string, string>>> {
  overridesP ??= fetch("/api/classification-overrides").then((r) => r.json()).then((j: any) => (j?.overrides && typeof j.overrides === "object" ? j.overrides : {})).catch(() => ({}));
  return overridesP;
}
/** Workbook metas with reclassifications applied — explicitly, from this run's server copy
 *  (getTickers() applies the worker's hydrated localStorage copy too; same map, same result). */
export async function classifiedMetas(): Promise<any[]> {
  const [ds, { applyClassOverrides }] = await Promise.all([import("@/lib/dataService"), import("@/lib/classOverrideApply")]);
  return applyClassOverrides((await ds.getTickersRaw()) as any[], await classOverrides());
}

/** The spec's frozen name list, or a basket's or group's live membership. */
async function resolveTargets(targets: string[] | undefined, universe: AlertUniverse | undefined): Promise<string[]> {
  if (universe?.kind === "class") {
    const baskets = (await fetch("/api/baskets").then((r) => r.json()).catch(() => null))?.baskets ?? [];
    return (await resolveClassRows(universe, baskets)).map((r) => r.ticker);
  }
  if (universe?.kind === "basket") {
    const res = await fetch("/api/baskets");
    const body = await res.json().catch(() => null);
    const b = (body?.baskets ?? []).find((x: any) => x?.id === universe.id);
    if (!b) throw new Error(`basket "${universe.id}" no longer exists`);
    return (b.tickers as string[]).map((t) => String(t).toUpperCase());
  }
  if (!Array.isArray(targets) || !targets.length) throw new Error("the alert has no names to scan");
  return targets;
}

let dataLastDate: string | null = null;
/** Last date of the app's date axis (prices, incl. the Yahoo extension). */
async function lastDataDate(): Promise<string | null> {
  if (dataLastDate) return dataLastDate;
  const r = await fetch("/api/data/status").then((x) => x.json()).catch(() => null);
  dataLastDate = typeof r?.lastDate === "string" ? r.lastDate : null;
  return dataLastDate;
}
const CAL_DAYS_PER_BAR: Record<string, number> = { hourly: 0.25, daily: 1.5, weekly: 7, monthly: 31 };
/** An event is news only if it falls within the screen's own freshness
 *  window measured from TODAY's data date — a series that stopped updating
 *  (delisted, stale feed) keeps a "fresh" last event relative to its own last
 *  bar forever, which the page shows but an alert must not report. */
async function isRecent(date: string | undefined, freq: string, windowBars: number): Promise<boolean> {
  if (!date) return true;
  const last = await lastDataDate();
  if (!last) return true;
  const days = (Date.parse(last) - Date.parse(date.slice(0, 10))) / 86_400_000;
  return days <= Math.max(4, (windowBars + 2) * (CAL_DAYS_PER_BAR[freq] ?? 1.5));
}

/** The date range to re-screen with, from client lib/alerts alertRange(): a
 *  real preset rolls forward; otherwise the stored range, its end rolled to
 *  today when it was "today" at creation. Alerts made before alertRange carry
 *  only datePreset and resolve as the preset, as they always did. */
const rangeOf = (spec: any, stored: any, preset: (p: string) => any) =>
  spec.datePreset && spec.datePreset !== "custom" ? preset(spec.datePreset)
    : spec.rollingEnd && stored ? { ...stored, end: new Date().toISOString().slice(0, 10) }
    : stored;

const arrow = (d: "up" | "down") => (d === "up" ? "▲" : "▼");
const fmt = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(digits));

// ── MA Slope Inflections (/ma-slope) — page: pages/MaSlope.tsx runScan ──
// A hit = a FRESH inflection (within freshBars) on the scan's best config.
// Identity ignores which config won (auto mode can switch configs between
// runs): ticker + event kind + direction + event date.
// ── Analogs (/analogs) — a saved setup's fixed ranges, checked on the last bar.
// Fires when the stock is back in the setup; lib/analogPool does the matching.
const analogSetup: Adapter = async (spec) => {
  const { setupToday } = await import("@/lib/analogPool");
  const { loadExternal } = await import("@/lib/analogExternal");
  const { fetchTickerOHLCV } = await import("@/lib/fetchTickerOHLCV");
  const { MEASURE_BY_ID, formatReading, measureName } = await import("@/lib/analogMeasures");
  const { downsampleOhlc, finishedPeriods } = await import("@/lib/chartFrequency");
  const { ratioOhlcv } = await import("@/lib/analogPair");
  // The page's bar size (absent = daily, every alert saved before 2026-11-20): the bands were
  // read on these bars, so check them on the same bars, resampled exactly as the page does.
  const freq: "weekly" | "monthly" | null = spec.freq === "weekly" || spec.freq === "monthly" ? spec.freq : null;
  // A pair setup (absent = single stock, every alert saved before 2026-11-24): the bands were
  // read on the ticker ÷ pairB ratio, built the page's way (lib/analogPair).
  const pairB = typeof spec.pairB === "string" && spec.pairB.trim() ? spec.pairB.trim().toUpperCase() : null;
  const legB = pairB ? await fetchTickerOHLCV(pairB) : null;
  if (pairB && !legB?.dates.length) { noteSkipped(pairB); return []; }
  const hits: AlertHit[] = [];
  for (const ticker of await resolveTargets(spec.tickers, spec.universe)) {
    const raw = await fetchTickerOHLCV(ticker);
    const o = legB ? ratioOhlcv(raw, legB) : raw;
    if (!o.dates.length) { noteSkipped(ticker); continue; }
    const daily = o.dates.map((time, i) => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] }));
    // Finished weeks or months only (F1), as the page reads them now.
    const bars = freq ? finishedPeriods(downsampleOhlc(daily, freq), freq, o.dates) : daily;
    const times = bars.map((b) => String(b.time));
    const bands = [];
    for (const b of spec.bands) bands.push({ ...b, extra: await loadExternal(b.measure, b.params, ticker, times) });
    const now = setupToday(bars, bands);
    if (!now.inNow) continue;
    const parts = bands.map((b, i) => { const m = MEASURE_BY_ID.get(b.measure)!; return `${measureName(m, b.params)} ${formatReading(m, now.readings[i])}`; });
    const subject = pairB ? `${ticker}/${pairB}` : ticker;
    hits.push({ key: `${subject}|${spec.setup ?? "setup"}`, subject, label: `Back in setup · ${spec.setup ?? "Analogs"}${freq ? ` (${freq})` : ""}`, date: now.date, detail: parts.join(" · ") });
  }
  return hits;
};

const maSlope: Adapter = async (spec) => {
  const { runUniverseScan } = await import("@/lib/maSlopeSweep");
  const tickers = await resolveTargets(spec.targets, spec.universe);
  const rows = (await boundedMap(tickers, (t) => runUniverseScan({
    tickers: [t],
    freq: spec.freq,
    mode: spec.mode,
    freshBars: spec.freshBars,
    primaryHorizonBars: spec.primaryHorizonBars,
    minEvents: spec.minEvents,
    holdoutFrac: spec.holdoutFrac,
    ...(typeof spec.metric === "string" && spec.metric && spec.metric !== "close" ? { metric: spec.metric } : {}),
  }), { concurrency: SWEEP_LANES })).flat();
  const hits: AlertHit[] = [];
  for (const r of rows) {
    const b = r.status === "ok" ? r.best : null;
    if (!r.fresh || !b?.lastEvent) continue;
    const ev = b.lastEvent;
    if (!(await isRecent(ev.dailyDate, spec.freq, spec.freshBars))) continue;
    hits.push({
      key: `${b.metric ? `${b.metric}|` : ""}${r.ticker}|${ev.kind}|${ev.direction}|${ev.dailyDate}`,
      subject: r.ticker,
      label: `${arrow(ev.direction)} ${ev.kind === "slope" ? "slope flip" : "curvature flip"}${b.metric ? ` on ${b.metric}` : ""} · ${b.maType.toUpperCase()} ${b.period}`,
      direction: ev.direction === "up" ? 1 : -1,
      date: ev.dailyDate,
      detail: `${b.side} edge ${fmt(b.edge)}pp · t ${fmt(b.tStat, 1)} · ${b.rankN ?? (b.side === "up" ? b.nUp : b.nDown)} events${b.rankWindow === "train" ? " (train window)" : ""}${b.metric ? ` · slope turns on ${b.metric}, returns on price` : ""}`,
    });
  }
  return hits;
};

// ── Wall scan (/wall/:id, scan panel) — components/wall/WallScanPanel.tsx run ──
// The wall definition is re-read every night (source, tile metric, per-tile
// overrides, pairs), so the alert follows the wall as it is edited. Same
// detectors + same series loader as the panel; the panel's kind/direction
// filters apply; "intact" listings are status, not events — never alerted.
const wallScan: Adapter = async (spec) => {
  const [{ scanSeries }, walls, { loadWallSeries }, ds] = await Promise.all([
    import("@/lib/wallScan"), import("@/lib/walls"), import("@/lib/wallData"), import("@/lib/dataService"),
  ]);
  const pref = await fetch(`/api/prefs/${encodeURIComponent("walls:v1")}`).then((r) => r.json()).catch(() => null);
  const wall = (pref?.value?.walls ?? []).find((w: any) => w?.id === spec.wallId);
  if (!wall) throw new Error(`wall "${spec.wallId}" no longer exists`);
  const baskets = (await fetch("/api/baskets").then((r) => r.json()).catch(() => null))?.baskets ?? [];
  const excluded = (await fetch("/api/excluded-tickers/workbook").then((r) => r.json()).catch(() => null))?.tickers ?? [];
  const metas = await classifiedMetas();
  const globalRows = wall.source?.kind === "class" && wall.source.scope?.source === "global" ? await globalUniverseMetas() : [];
  const tickers = walls.resolveWallTickers(wall, baskets, metas, new Set(excluded.map((t: string) => t.toUpperCase())), globalRows);
  const pairOpt = walls.wallPairOpt(wall, baskets);
  const kinds: Record<string, boolean> = spec.kinds ?? {};
  const dir: "all" | "bull" | "bear" = spec.dir ?? "all";
  const perTile = await boundedMap(tickers as string[], async (tk) => {
    const hits: AlertHit[] = [];
    const metric = spec.seriesMode === "close" ? "close" : walls.effectiveTileTemplate(wall, tk).metrics[0];
    let pts: { time: string; value: number }[];
    try { pts = await loadWallSeries(tk, metric, pairOpt); } catch { return hits; }
    for (const h of scanSeries(tk, pts, spec.opts)) {
      if (h.kind === "tl-intact" || h.kind === "sr-intact") continue;
      if (kinds[h.kind] === false) continue;
      if (dir !== "all" && (dir === "bull" ? h.direction <= 0 : h.direction >= 0)) continue;
      if (!(await isRecent(h.date, "daily", spec.opts?.recentBars ?? 10))) continue;
      hits.push({
        key: `${h.ticker}|${h.kind}|${h.label}|${h.date}`,
        subject: h.ticker,
        label: `${h.direction > 0 ? "▲" : h.direction < 0 ? "▼" : "•"} ${h.label}`,
        direction: h.direction > 0 ? 1 : h.direction < 0 ? -1 : 0,
        date: h.date,
        detail: `${metric === "close" ? "price" : metric} · ${h.detail}`,
      });
    }
    return hits;
  }, { unit: "tiles" });
  return perTile.flat();
};

// ── Pattern Screener (/pattern-screener) — lib/patternScreenEngine (the page's
// own engine). Same items, detectors and table filters (incl. "latest per
// ticker" = only the best hit). A basket item follows the basket's current
// members. Identity: a pattern by its START (a forming pattern's end moves
// every bar); a channel by its label (rolling windows move both ends daily).
const patternScreener: Adapter = async (spec) => {
  const eng = await import("@/lib/patternScreenEngine");
  const config = spec.config;
  const baskets = (await fetch("/api/baskets").then((r) => r.json()).catch(() => null))?.baskets ?? [];
  const patternOpts = eng.buildPatternOptions(config), channelOpts = eng.buildChannelOptions(config);
  const tf = config.timeframe ?? "daily";
  const perItem = await boundedMap(spec.items as { key: string; label: string; source: any }[], async (item) => {
    const hits: AlertHit[] = [];
    let source = item.source;
    if (source?.kind === "basket" && source.basket?.id) {
      const live = baskets.find((b: any) => b.id === source.basket.id);
      if (live) source = { kind: "basket", basket: { ...source.basket, tickers: live.tickers ?? [], weighting: live.weighting, rebalance: live.rebalance } };
    }
    let loaded;
    try { loaded = await eng.loadPatternItem(source); } catch { return hits; }
    const res = eng.scanPatternItem(item.key, item.label, loaded, config, patternOpts, channelOpts);
    if (res.status !== "ok") return hits;
    const candidates = spec.displayMode === "all" ? res.hits : res.hits.slice(0, 1);
    for (const h of candidates) {
      if (!eng.passesHitFilters(h, config)) continue;
      if (!(await isRecent(h.endTime, tf, config.maxAgeBars > 0 ? config.maxAgeBars : 20))) continue;
      hits.push({
        key: h.kind === "pattern" ? `${item.key}|pattern|${h.type}|${h.startTime}` : `${item.key}|channel|${h.label}`,
        subject: item.key.startsWith("BASKET:") ? item.label : item.key,
        label: `${h.direction > 0 ? "▲" : h.direction < 0 ? "▼" : "•"} ${h.label}${h.kind === "channel" ? " channel" : ""}`,
        direction: h.direction,
        date: h.endTime,
        detail: `conf ${Math.round(h.confidence * 100)}% ${h.r2 != null ? ` · R² ${h.r2.toFixed(2)}` : ""}${h.touches ? ` · ${h.touches} touches` : ""} · since ${h.startTime}`,
      });
    }
    return hits;
  });
  return perItem.flat();
};

// ── Attribution Screener (/attribution-screener) — the page's own loader
// (lib/attribution loadBasisAligned) + engine (createAttrEngine().screen).
// The screen is a STATE per name, not an event: a hit = a name that ENTERED
// a state within `enterDays` bars (optionally only the condition's states /
// matching its value clauses). Identity = ticker + state + entry date.
/** The Attribution tab's Load (components/valuation/AttributionScreenerTab.tsx loadData and pushToEngine): each
 *  name's close, multiple and estimate on the basis asked for, tagged with its group, and the names left out
 *  (no data for the basis, or a history no longer than the window and 20 bars). The nightly screen and the
 *  connector's study (./research.ts) both load through it. */
export async function attributionInputs(tickers: string[], spec: { groupField: string; basisMode: any; basisPeriod: any; windowDays: number }): Promise<{ inputs: any[]; skipped: string[] }> {
  const { loadBasisAligned } = await import("@/lib/attribution");
  const metas = await classifiedMetas();
  const groupOf = new Map(metas.map((m: any) => [m.ticker, (m?.[spec.groupField] as string) || "—"]));
  const inputs: any[] = [], skipped: string[] = [];
  for (const t of tickers) {
    try {
      const res = await loadBasisAligned(t, spec.basisMode, spec.basisPeriod);
      if (res && res.aligned.dates.length > spec.windowDays + 20) inputs.push({ ticker: t, group: groupOf.get(t) ?? "—", basis: `${res.basis} ${spec.basisPeriod}`, ...res.aligned });
      else skipped.push(t);
    } catch { skipped.push(t); /* skipped, as on the page */ }
  }
  return { inputs, skipped };
}

const attributionScreener: Adapter = async (spec) => {
  const [{ createAttrEngine }, { ATTR_STATE_LABELS }] = await Promise.all([import("@/lib/attributionScreen"), import("@/lib/attributionBacktest")]);
  const tickers = await resolveTargets(spec.targets, spec.universe);
  const { inputs } = await attributionInputs(tickers, spec);
  if (!inputs.length) throw new Error("no name in scope has both price and estimate data for this basis");
  let startDate = "";
  if (Number.isFinite(spec.lookbackYears)) {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - spec.lookbackYears);
    startDate = d.toISOString().slice(0, 10);
  }
  const eng = createAttrEngine();
  eng.load(inputs);
  const { rows } = eng.screen({ window: spec.windowDays, shareThreshold: spec.threshold, horizon: spec.horizon, measure: spec.measure, startDate });
  const cond = spec.cond ?? { clauses: [], states: [] };
  const enterDays = Number.isFinite(spec.enterDays) ? spec.enterDays : 5;
  const datesOf = new Map(inputs.map((x) => [x.ticker, x.dates as string[]]));
  const hits: AlertHit[] = [];
  for (const r of rows) {
    if (!r.state || r.stateDays > enterDays) continue;
    if (cond.states?.length && !cond.states.includes(r.state)) continue;
    if (!(cond.clauses ?? []).every((c: any) => { const v = r.values[c.field as keyof typeof r.values]; return v != null && (c.op === "gte" ? v >= c.value : v <= c.value); })) continue;
    if (!(await isRecent(r.date, "daily", enterDays))) continue;
    const ds_ = datesOf.get(r.ticker) ?? [];
    const since = ds_[ds_.length - r.stateDays] ?? r.date;
    const m = r.values.mult, e = r.values.est;
    hits.push({
      key: `${r.ticker}|${r.state}|${since}`,
      subject: r.ticker,
      label: `entered ${ATTR_STATE_LABELS[r.state]?.label ?? r.state}`,
      direction: 0,
      date: since,
      detail: `${r.basis} · mult ${m == null ? "–" : `${m.toFixed(1)}%`} · est ${e == null ? "–" : `${e.toFixed(1)}%`}${r.own ? ` · own hist ${r.own.n}× median ${r.own.median.toFixed(1)}%` : ""}`,
    });
  }
  return hits;
};

// ── Levels & Trendlines breakouts (/levels) — lib/levelsScreenEngine (the
// page's own per-ticker scan). Only EVENTS alert: a level / trendline /
// pattern that broke (or a pattern that failed), Donchian and squeeze
// breakouts — never "intact" or "forming" rows. Identity = name + what broke
// + direction + cross date.
const levelsBreakouts: Adapter = async (spec) => {
  const [{ scanLevelsItem }, { getDateRangeFromPreset }, { fetchGlobalDates }] = await Promise.all([
    import("@/lib/levelsScreenEngine"), import("@/lib/datePresets"), import("@/lib/fetchGlobalDates"),
  ]);
  const p = spec.params;
  const dateRange = spec.dateRange ?? getDateRangeFromPreset(spec.datePreset ?? "3y");
  const baskets = (await fetch("/api/baskets").then((r) => r.json()).catch(() => null))?.baskets ?? [];
  let globalDates: string[] = [];
  if (p.source === "pair" || p.source === "pairCombo") { try { globalDates = await fetchGlobalDates(); } catch { /* as the page */ } }
  const { items, total } = await resolveLevelsItems(spec, baskets);
  const perItem = await boundedMap(items, async (item) => {
    const hits: AlertHit[] = [];
    const r = await scanLevelsItem(item, { ...p, includeCurrent: false, dateRange }, { globalDates, baskets });
    for (const x of r.crossRows) {
      if (x.status !== "broke" && x.status !== "failed") continue;
      if (!x.crossDate || !(await isRecent(x.crossDate, p.timeframe === "weekly" ? "weekly" : p.timeframe === "monthly" ? "monthly" : "daily", p.lookback))) continue;
      const dir = x.direction === "up" ? 1 : x.direction === "down" ? -1 : 0;
      const tl = x.trendline as { date1?: string; date2?: string } | undefined;
      const lineBits = x.kind === "trendline" && tl?.date1 && tl?.date2 ? ` · pivots ${tl.date1} → ${tl.date2}` : "";
      hits.push({
        key: `${item.ticker}|${x.kind}|${x.subtype}|${x.direction}|${x.crossDate}`,
        subject: item.pairA && item.pairB ? `${item.pairA}/${item.pairB}` : item.ticker,
        label: `${dir > 0 ? "▲" : dir < 0 ? "▼" : "•"} ${x.status === "failed" ? "failed " : ""}${x.subtype}${x.kind === "breakout" || x.kind === "pattern" ? "" : " break"}`,
        direction: dir as 1 | -1 | 0,
        date: x.crossDate,
        detail: `${x.kind === "trendline" ? "line" : "level"} ${Number.isFinite(x.levelValueAtCross) ? x.levelValueAtCross.toFixed(2) : "–"} · close ${Number.isFinite(x.closeAtCross) ? x.closeAtCross.toFixed(2) : "–"}${lineBits} · now ${(x.distancePct * 100).toFixed(1)}% away · score ${x.score.toFixed(2)}${x.volRatio != null ? ` · vol ${x.volRatio.toFixed(1)}×` : ""}`,
      });
    }
    return hits;
  }, { total, unit: p.source === "pairCombo" ? "pairs" : "names" });
  return perItem.flat();
};

/** Hidden names of an exclusions namespace ("workbook" | "global"), upper-cased. */
async function hiddenTickers(namespace: string): Promise<Set<string>> {
  return fetch(`/api/excluded-tickers/${namespace}`).then((r) => r.json()).then((j: any) => new Set<string>((j?.tickers ?? []).map((t: string) => String(t).toUpperCase()))).catch(() => new Set<string>());
}

/** The global universe as the client reads it (lib/globalUniverse
 *  loadGlobalRecords): the active data mode's static file, else the API route,
 *  minus the names hidden in the Global Universe explorer. */
async function globalUniverseMetas(): Promise<any[]> {
  const mode = await fetch("/api/data-mode").then((r) => r.json()).then((j: any) => j?.active).catch(() => null);
  const tryFetch = async (url: string): Promise<any[] | null> => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const text = await res.text();
      if (!text || text.trimStart().startsWith("<")) return null;
      const data = JSON.parse(text);
      return Array.isArray(data) ? data : (data.records ?? data.tickers ?? []);
    } catch { return null; }
  };
  // Joined with the alert app's listings first (server/universeSync.ts), less the rows it dropped.
  const live = await tryFetch(`/api/global-universe/live${mode ? `?mode=${mode}` : ""}`);
  const recs = (live ? live.filter((r: any) => r?.listed !== false) : null)
    ?? (await tryFetch(`/data/${mode === "factset" ? "global-universe.factset.json" : "global-universe.json"}`))
    ?? (await tryFetch("/api/global-universe"))
    ?? [];
  const hidden = await hiddenTickers("global");
  // Reclassified as the Global tab shows them: workbook names take the workbook's effective
  // classification, global-only names their own override by row id.
  const [ds, { effectiveGlobalRows }] = await Promise.all([import("@/lib/dataService"), import("@/lib/classOverrideApply")]);
  const eff = effectiveGlobalRows(recs, (await ds.getTickersRaw().catch(() => [])) as any[], await classOverrides());
  return hidden.size ? eff.filter((r: any) => !hidden.has(String(r?.ticker ?? "").toUpperCase())) : eff;
}

type LevelsItem = { ticker: string; name?: string; pairA?: string; pairB?: string };

/** A "class" universe's live rows: the Universe tab's own filter over the workbook
 *  tickers (minus hidden names), or over the global pool when the page ran on Global.
 *  Global names go out as price symbols; the nightly loaders reach Yahoo through the
 *  server. Saved geography and Top N apply on top, as they do on the page. */
async function resolveClassRows(u: Extract<AlertUniverse, { kind: "class" }>, baskets: any[]): Promise<{ ticker: string; name?: string }[]> {
  const metas: any[] = await classifiedMetas();
  const { applyClassFilters, deserializeClassFilters } = await import("@/lib/classFilterCore");
  const global = u.source === "global";
  const { applyScope, mergeScopePool } = await import("@/lib/groupScope");
  const { scopeSymbolOf } = await import("@/lib/scopeResolve");
  const symbolOf = (m: any): string => (global ? scopeSymbolOf(m) ?? m.ticker : m.ticker);
  let pool: any[] = global ? mergeScopePool("global", metas, await globalUniverseMetas()) : metas;
  if (u.basketId) {
    const b = baskets.find((x: any) => x?.id === u.basketId) ?? baskets.find((x: any) => x?.name === u.basketId);
    if (!b) throw new Error(`universe basket "${u.basketId}" no longer exists`);
    const set = new Set((b.tickers as string[]).map((t) => String(t).toUpperCase()));
    pool = pool.filter((m) => set.has(String(symbolOf(m)).toUpperCase()) || set.has(String(m.ticker).toUpperCase()));
  }
  const filters = deserializeClassFilters(u.filters);
  // An unfinished Global scope must not become all 9,414 names.
  const narrowed = Object.values(filters as Record<string, Set<string>>).some((v) => v.size > 0) || !!u.search || !!u.manualTickers?.length || !!u.nations?.length || !!u.exchanges?.length || !!u.basketId;
  if (global && !narrowed) throw new Error("the alert's universe resolves to no names");
  let rows = applyClassFilters(pool, filters, u.search ?? "", new Set(u.manualTickers ?? []));
  if (u.nations?.length || u.exchanges?.length || u.limit) {
    rows = applyScope(rows, { filters: {}, nations: new Set(u.nations ?? []), exchanges: new Set(u.exchanges ?? []), manual: new Set(), limit: u.limit ?? null }) as typeof rows;
  }
  const hidden = await hiddenTickers("workbook");
  if (hidden.size) rows = rows.filter((m) => !hidden.has(String(m.ticker).toUpperCase()));
  if (!rows.length) throw new Error("the alert's universe resolves to no names");
  return rows.map((m) => ({ ticker: symbolOf(m), name: m.name }));
}

/** The Levels alert's names: a basket's or a classification universe's LIVE
 *  membership (spec.universe), the Pair-combo legs re-filtered and re-paired,
 *  else the list frozen when the alert was made. Pairs stay a generator: a large
 *  group's list would not fit in memory. */
export async function resolveLevelsItems(spec: any, baskets: any[]): Promise<{ items: Iterable<LevelsItem>; total: number }> {
  const u = spec.universe as AlertUniverse | undefined;
  const whole = (items: LevelsItem[]) => ({ items, total: items.length });
  const frozen = (spec.items ?? []) as LevelsItem[];
  if (!u || u.kind === "list") return whole(frozen);
  if (u.kind === "pairCombo") {
    // Exactly the page's pcLegs → tickerList: filterTickersByClassification over
    // the workbook tickers (minus hidden) or the global universe, unordered A/B
    // pairs in leg order, capped like the page. Global legs read as listings, never
    // row ids like 054052.
    const [{ filterTickersByClassification }, { deserializeClassFilters }, { displaySymbolOf }] = await Promise.all([import("@/lib/filterTickersByClassification"), import("@/lib/classFilterCore"), import("@shared/priceSymbol")]);
    const global = u.source === "global";
    const pool: any[] = global ? await globalUniverseMetas() : await (await import("@/lib/fetchWorkbookTickers")).fetchWorkbookTickers();
    const legs: string[] = filterTickersByClassification(pool, deserializeClassFilters(u.filters), u.search ?? "", new Set(u.manualTickers ?? []))
      .map((t: any) => String(global ? displaySymbolOf(t) : t.ticker).toUpperCase())
      .filter((t: string, i: number, arr: string[]) => arr.indexOf(t) === i);
    if (legs.length < 2) throw new Error(`the alert's pair-combo legs resolve to ${legs.length} name${legs.length === 1 ? "" : "s"} (need 2+)`);
    const cap = Math.max(1, Math.floor(u.maxPairs ?? 500));
    const pairs = function* () {
      for (const [a, b] of allPairs(legs, cap)) {
        const label = `${a}/${b}`;
        yield { ticker: label, name: label, pairA: a, pairB: b };
      }
    };
    return { items: pairs(), total: pairTotal(legs.length, cap) };
  }
  if (u.kind === "class") return whole(await resolveClassRows(u, baskets));
  const ds = await import("@/lib/dataService");
  const metas: any[] = await ds.getTickers();
  const nameOf = new Map(metas.map((m) => [String(m.ticker).toUpperCase(), m.name as string]));
  const tickers = await resolveTargets(undefined, u);
  return whole(tickers.map((t) => ({ ticker: t, name: nameOf.get(t) ?? t })));
}

// Optional signal metric on an optimizer alert spec (docs/metric-expansion-plan.md M5):
// absent / price = price. A spec metric overrides the saved Input Series selection.
function metricOfSpec(spec: any): string | null {
  const m = typeof spec?.metric === "string" ? spec.metric.trim() : "";
  return m && m.toLowerCase() !== "close" && m.toLowerCase() !== "price" ? m : null;
}
function withSpecMetric(sel: any, metric: string): any {
  return sel && sel.kind === "workbook" && sel.metric === metric ? sel : { kind: "workbook", metric };
}

// ── MA Crossover optimizer "Screen this config" (/ma-crossover) —
// lib/maCrossEngine runMaCrossItem (the page's own per-name run) + runMaSweep,
// then the pinned config's current signal, read exactly as the screen panel
// reads it (direction + "firing now" freshness, its firing filter). Identity =
// name + config + direction: a signal that keeps firing alerts once.
const maCrossSignal: Adapter = async (spec) => {
  const [eng, { runMaSweep }, ds, fr, { maSignalDetailText }] = await Promise.all([
    import("@/lib/maCrossEngine"), import("@/lib/maSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/maCrossDefaults"),
  ]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset) };
  // Optional `metric` (docs/metric-expansion-plan.md M5): the signal on the metric, outcomes on
  // price. Absent = price (every alert saved before M5); price keys / details are unchanged.
  const metric = metricOfSpec(spec);
  if (metric) settings.inputSelection = withSpecMetric(settings.inputSelection, metric);
  const { label, side, signalType } = spec.screen;
  const wantDir = side === "long" ? "buy" : "short";
  const freshKnown = eng.hasFreshInfo(signalType);
  const firing: "all" | "fresh" | "state" = spec.firingFilter ?? "fresh";
  return boundedMap(spec.list as any[], async (meta) => {
    const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => runMaSweep(p) });
    const sig: string | null = slot?.currentSignalByConfig?.[label] ?? null;
    if (!sig) return undefined;
    const dir = eng.maSignalDirection(sig);
    const fresh = freshKnown ? eng.isFreshSignal(sig) : true;
    if (firing !== "all" && !(dir === wantDir && (firing === "state" || fresh))) return undefined;
    if (firing === "all" && dir === "neutral") return undefined;
    return {
      key: `${metric ? `${metric}|` : ""}${meta.ticker}|${label}|${dir}`,
      subject: meta.pairA && meta.pairB ? `${meta.pairA}/${meta.pairB}` : meta.ticker,
      label: `${dir === "buy" ? "▲" : "▼"} ${sig}`,
      direction: dir === "buy" ? 1 : -1,
      // The signal's own figures, worded as the page's table words them (they are an object: until 2026-12-26 the
      // card read "[object Object]" here).
      detail: `${label}${metric ? ` on ${metric}` : ""}${(() => { const d = maSignalDetailText(slot?.currentDetailByConfig?.[label], !metric); return d ? ` · ${d}` : ""; })()}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── RSI Regime optimizer "Screen this config" (/rsi-regime) — lib/rsiRegimeEngine
// runRsiRegimeItem without a sweep: the page's own series prep + its exact-
// config firing pass, filtered as the page filters ("today" / within N bars).
// Identity = name + config + last-fired date.
const rsiRegimeSignal: Adapter = async (spec) => {
  const [eng, ds, fr] = await Promise.all([import("@/lib/rsiRegimeEngine"), import("@/lib/dataService"), import("@/lib/forwardReturns")]);
  const dates = await ds.getDates();
  // Optional `metric` (docs/metric-expansion-plan.md M5): the RSI runs on the metric, outcomes on
  // price. Absent = price (every alert saved before M5), byte-identical keys and text.
  const metric = metricOfSpec(spec);
  const settings = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset), ...(metric ? { inputSelection: withSpecMetric(spec.settings.inputSelection, metric) } : {}) };
  return boundedMap(spec.tickers as any[], async (t) => {
    const r = await eng.runRsiRegimeItem(t, settings, spec.screen, { dates, combinedBasket: spec.combinedBasket ?? null });
    const info = r?.firing ?? undefined;
    if (!info || !eng.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const last = info.signals[info.signals.length - 1];
    return {
      key: `${metric ? `${metric}|` : ""}${t.ticker}|${spec.screen.label}|${info.lastDate}`,
      subject: t.pairA && t.pairB ? `${t.pairA}/${t.pairB}` : t.ticker,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}${metric ? ` on ${metric}` : ""}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}${metric ? ` · signal on ${metric}, returns on price` : ""}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── Oscillators optimizer (Stoch / EWO) "Screen this config" (/oscillators) —
// lib/oscillatorsEngine: the page's per-ticker fetch + oscScreenFiring (the
// exact-config pass each run branch performs), filtered as the page filters.
// Identity = name + config + last-fired date.
const oscillatorsSignal: Adapter = async (spec) => {
  const [eng, ds, fr, { getBasketOhlc }] = await Promise.all([
    import("@/lib/oscillatorsEngine"), import("@/lib/dataService"), import("@/lib/forwardReturns"), import("@/lib/basketOhlc"),
  ]);
  const allDates = await ds.getDates();
  const dateRange = rangeOf(spec, spec.dateRange, fr.createDateRangeFromPreset);
  // Optional `metric` (docs/metric-expansion-partial-plan.md P4): the oscillator on the metric
  // (close-only), outcomes on price; pairs / combined baskets stay on price. Optional
  // `closeOnly`: Stochastic (close-only) on price. Absent = price, byte-identical keys and text.
  const metric = spec.combinedBasket ? null : metricOfSpec(spec);
  const closeOnly = spec.closeOnly === true;
  if (metric) {
    const { primeSignalMetric } = await import("@/lib/signalSeries");
    await primeSignalMetric((spec.tickerList as any[]).map((t) => t.ticker).filter((s: string) => !s.startsWith("__PAIR__")), metric);
  }
  return boundedMap(spec.tickerList as any[], async (t) => {
    const priceData = spec.combinedBasket
      ? await (getBasketOhlc as any)(spec.combinedBasket, dateRange).then((d: any) => (d ? { closes: d.closes, highs: d.highs, lows: d.lows, volumes: d.volumes, priceDates: d.priceDates, globalIndices: [] } : null))
      : await eng.fetchOscTickerData(t.ticker, allDates, { pairTickerA: spec.pairTickerA, pairTickerB: spec.pairTickerB, dateRange, ...(metric ? { metric } : {}) });
    if (!priceData) return undefined;
    const info = eng.oscScreenFiring(spec.screen, priceData, { frequency: spec.frequency, stochSignalMode: spec.stochSignalMode, ...(closeOnly ? { closeOnly } : {}) });
    if (!info || !eng.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const subject = t.ticker === "__PAIR__" ? `${spec.pairTickerA}/${spec.pairTickerB}` : t.pairA && t.pairB ? `${t.pairA}/${t.pairB}` : t.ticker;
    const last = info.signals[info.signals.length - 1];
    const onMetric = metric && priceData.priceCloses ? metric : null;
    return {
      key: `${onMetric ? `${onMetric}|` : ""}${subject}|${spec.screen.label}|${info.lastDate}`,
      subject,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}${onMetric ? ` on ${onMetric}` : ""}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}${onMetric ? ` · signal on ${onMetric}, returns on price` : ""}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── Slow Stoch optimizer "Screen this config" (/slow-stoch-optimizer) —
// lib/slowStochEngine: the page's series prep, its grid-of-one sweep (the page
// records firing only where that returns a row) and the exact-config firing,
// filtered as the page filters. Identity = name + config + last-fired date.
const slowStochSignal: Adapter = async (spec) => {
  const [eng, sw, sf, ds, fr] = await Promise.all([
    import("@/lib/slowStochEngine"), import("@/lib/slowStochSweep"), import("@/lib/screenFiring"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const globalDates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset) };
  // Optional `metric` (docs/metric-expansion-partial-plan.md P5): the close-only stochastic on the
  // metric, outcomes on price. Absent = price (every alert saved before), byte-identical keys / text.
  const specMetric = metricOfSpec(spec);
  if (specMetric) settings.inputSelection = withSpecMetric(settings.inputSelection, specMetric);
  const metric = specMetric ? eng.slowStochRunMetric(settings, !!(spec.basketObj && settings.mode === "basket")) : null;
  if (metric) {
    const { primeSignalMetric } = await import("@/lib/signalSeries");
    await primeSignalMetric((spec.tickerList as any[]).map((t) => t.ticker), metric);
  }
  return boundedMap(spec.tickerList as any[], async (item) => {
    const s = await eng.loadSlowStochSeries(item, settings, { globalDates, basketObj: spec.basketObj ?? null });
    if (!s) return undefined;
    const opts = s.priceCloses ? { ...spec.opts, priceCloses: s.priceCloses } : spec.opts;
    const res = await sw.runStochOptimizer(item.ticker, item.name ?? item.ticker, s.closes, s.highs, s.lows, opts, () => {});
    if (!res) return undefined;
    const info = eng.slowStochFiring(s, spec.screen);
    if (!sf.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const subject = item.pairA && item.pairB ? `${item.pairA}/${item.pairB}` : item.ticker;
    const last = info.signals[info.signals.length - 1];
    const onMetric = metric && s.priceCloses ? metric : null;
    return {
      key: `${onMetric ? `${onMetric}|` : ""}${subject}|${spec.screen.label}|${info.lastDate}`,
      subject,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}${onMetric ? ` on ${onMetric}` : ""}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}${onMetric ? ` · signal on ${onMetric}, returns on price` : ""}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── HARSI optimizer "Screen this config" (/harsi-optimizer) — lib/harsiEngine:
// the page's per-ticker data load + its exact-config firing pass (recorded
// right after the load, as the page does), filtered as the page filters.
const harsiSignal: Adapter = async (spec) => {
  const [eng, sf, ds, fr] = await Promise.all([
    import("@/lib/harsiEngine"), import("@/lib/screenFiring"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset) };
  // Optional `metric` (docs/metric-expansion-partial-plan.md P6): HA-RSI on the metric, outcomes on
  // price. Absent = price (every alert saved before), byte-identical keys and text.
  const specMetric = metricOfSpec(spec);
  if (specMetric) settings.inputSelection = withSpecMetric(settings.inputSelection, specMetric);
  const metric = specMetric ? eng.harsiRunMetric(settings, !!(spec.combinedBasket && settings.runMode === "basket")) : null;
  if (metric) {
    const { primeSignalMetric } = await import("@/lib/signalSeries");
    await primeSignalMetric((spec.tickerList as any[]).map((t) => t.ticker), metric);
  }
  return boundedMap(spec.tickerList as any[], async (t) => {
    const data = await eng.loadHarsiItemData(t, settings, { dates, combinedBasket: spec.combinedBasket ?? null });
    if (!data) return undefined;
    let info = null;
    try { info = await eng.harsiScreenFiring(spec.screen, data, spec.firing); } catch { /* as the page */ }
    if (!info || !sf.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const subject = t.pairA && t.pairB ? `${t.pairA}/${t.pairB}` : t.ticker;
    const last = info.signals[info.signals.length - 1];
    const onMetric = metric && data.priceCloses ? metric : null;
    return {
      key: `${onMetric ? `${onMetric}|` : ""}${subject}|${spec.screen.label}|${info.lastDate}`,
      subject,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}${onMetric ? ` on ${onMetric}` : ""}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}${onMetric ? ` · signal on ${onMetric}, returns on price` : ""}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── TVA optimizer "Screen this config" (/tva-optimizer) — lib/tvaEngine: the
// page's working series, its sweep over the config's signal type (the page
// records firing only when that returns a result), then the exact-config
// firing, filtered as the page filters.
const tvaSignal: Adapter = async (spec) => {
  const [eng, sw, sf, ds, fr] = await Promise.all([
    import("@/lib/tvaEngine"), import("@/lib/tvaSweep"), import("@/lib/screenFiring"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const st = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset) };
  const globalDates: string[] = st.runMode === "pair" || st.runMode === "pairCombo" ? await ds.getDates() : [];
  return boundedMap(spec.tickerEntries as any[], async (entry) => {
    const w = await eng.loadTvaWork(entry, st, { globalDates, combinedBasketDef: spec.combinedBasketDef ?? null });
    if ("skip" in w) return undefined;
    const sweep = await sw.runTvaSweep({
      workPrices: w.workPrices, workVolumes: w.workVolumes, dailyPrices: w.dailyPrices, weeklyResult: w.weeklyResult, weeklyResampled: w.weeklyResampled,
      frequency: st.frequency, freq: w.freq, enabledSignalTypes: [spec.screen.params.signalType], targetReturn: spec.targetReturn,
    } as any);
    if (!sweep) return undefined;
    const info = eng.tvaScreenFiring(w, spec.screen.params);
    if (!sf.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const subject = entry.pairA && entry.pairB ? `${entry.pairA}/${entry.pairB}` : entry.ticker;
    const last = info.signals[info.signals.length - 1];
    return {
      key: `${subject}|${spec.screen.label}|${info.lastDate}`,
      subject,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── ROC optimizer "Screen this config" (/roc-optimizer) — lib/rocEngine: the
// page's Grid Search working series, the grid-of-one sweep, and its firing
// from the combo's dated entries, filtered as the page filters.
const rocSignal: Adapter = async (spec) => {
  const [eng, sw, ds, fr] = await Promise.all([
    import("@/lib/rocEngine"), import("@/lib/rocSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: rangeOf(spec, spec.settings.dateRange, fr.createDateRangeFromPreset) };
  const metric = metricOfSpec(spec); // optional (M5); absent = price
  if (metric) settings.inputSelection = withSpecMetric(settings.inputSelection, metric);
  return boundedMap(spec.tickersToRun as any[], async (t) => {
    const w = await eng.loadRocWork(t, settings, { dates, combinedBasket: spec.combinedBasket ?? null });
    if (!w) return undefined;
    const top = (await (sw as any).runRocGridSweep({
      ...w, frequency: settings.frequency, gridConfigs: [spec.screen.config], ...spec.sweep,
    }, () => {})) ?? [];
    const info = eng.rocScreenFiring(top, w.workingDates);
    if (!eng.firingMatches(info, false, spec.firingFilter, spec.firingBars)) return undefined;
    const subject = t.pairA && t.pairB ? `${t.pairA}/${t.pairB}` : t.ticker;
    const last = info.signals[info.signals.length - 1];
    return {
      key: `${metric ? `${metric}|` : ""}${subject}|${spec.screen.label}|${info.lastDate}`,
      subject,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `${metric ? `on ${metric} · ` : ""}fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}`,
    } as AlertHit;
  }, { concurrency: SWEEP_LANES });
};

// ── Evaluate-tab "Screen" (Momentum /momentum, Combo /combo-optimizer,
// Z-Score /z-optimizer) — each page's per-ticker evaluator from its lib engine;
// a row fires when its last signal is within the page's firing window
// (firingPass on bars since the last signal), exactly as the screen table filters.
type EvalScreenEngine = {
  evalTicker: (t: string, globalDates: string[], cfg: any, st: any) => Promise<{ dates: string[]; signalIndices: number[] } | null>;
  firingPass: (barsSince: number | null, mode: any, n: number) => boolean;
  rangeFor: (preset: string) => any;
};
// `metricInput` (Momentum, docs/metric-expansion-plan.md M5): an optional spec.metric runs the
// signal on that metric (outcomes on price); absent = price, keys / details unchanged.
const evalScreenAdapter = (load: () => Promise<EvalScreenEngine>, opts?: { metricInput?: boolean }): Adapter => async (spec) => {
  const [eng, ds] = await Promise.all([load(), import("@/lib/dataService")]);
  const globalDates = await ds.getDates();
  const esMetric: string | null = opts?.metricInput && typeof spec.metric === "string" && spec.metric && spec.metric !== "close" ? spec.metric : null;
  const esSettings = esMetric && !(spec.settings?.inputSelection?.kind === "workbook" && spec.settings.inputSelection.metric === esMetric)
    ? { ...spec.settings, inputSelection: { kind: "workbook", metric: esMetric } } : spec.settings;
  const st = { ...esSettings, dateRange: rangeOf(spec, spec.settings.dateRange, eng.rangeFor) };
  const side: string = spec.cfg.side ?? spec.cfg.direction;
  const dir = side === "short" ? -1 : 1;
  return boundedMap(spec.tickers as string[], async (t) => {
    let r = null;
    try { r = await eng.evalTicker(t, globalDates, spec.cfg, st); } catch { /* as the page */ }
    if (!r || r.signalIndices.length === 0) return undefined;
    const lastIdx = r.signalIndices[r.signalIndices.length - 1];
    const barsSince = r.dates.length - 1 - lastIdx;
    if (!eng.firingPass(barsSince, spec.firingMode, spec.firingN)) return undefined;
    const date = r.dates[lastIdx] ?? "";
    return {
      key: `${esMetric ? `${esMetric}|` : ""}${t}|${spec.label}|${date}`,
      subject: t,
      label: `${arrow(dir > 0 ? "up" : "down")} ${spec.label}`,
      direction: dir,
      date: date || undefined,
      detail: `${esMetric ? `on ${esMetric} · ` : ""}fired ${barsSince === 0 ? "on the latest bar" : `${barsSince} bar${barsSince === 1 ? "" : "s"} ago`}`,
    } as AlertHit;
  });
};
const momentumSignal = evalScreenAdapter(async () => {
  const [e, fr] = await Promise.all([import("@/lib/momentumEngine"), import("@/lib/forwardReturns")]);
  return { evalTicker: e.evalMomScreenTicker, firingPass: e.firingPass, rangeFor: (p) => fr.createDateRangeFromPreset(p as any) };
}, { metricInput: true });
const comboSignal = evalScreenAdapter(async () => {
  const [e, fr] = await Promise.all([import("@/lib/comboEngine"), import("@/lib/forwardReturns")]);
  return { evalTicker: e.evalComboScreenTicker, firingPass: e.firingPass, rangeFor: (p) => fr.createDateRangeFromPreset(p as any) };
});
const zscoreSignal = evalScreenAdapter(async () => {
  const e = await import("@/lib/zscoreEngine");
  return { evalTicker: e.evalZScreenTicker, firingPass: e.firingPass, rangeFor: (p) => e.createDateRangeFromPreset(p) };
});

// ── Dual MA optimizer Evaluate "Screen" (/dual-ma-optimizer) — lib/dualMaEngine:
// the page's series + config backtest; a row fires when its last entry is
// within the page's firing window. The page's date range is always its
// default (createDateRange), recomputed here per run.
const dualMaSignal: Adapter = async (spec) => {
  const [eng, sw, ois] = await Promise.all([import("@/lib/dualMaEngine"), import("@/lib/dualMaSweep"), import("@/lib/optimizerInputSeries")]);
  // Optional signal metric (docs/metric-expansion-plan.md M5): signal on the metric, trades on
  // price. Absent = price (every alert saved before M5), keys and details unchanged.
  const dmMetric: string | null = typeof spec.metric === "string" && spec.metric && spec.metric !== "close" ? spec.metric : null;
  const dmSettings = dmMetric && !(spec.settings?.inputSelection?.kind === "workbook" && spec.settings.inputSelection.metric === dmMetric)
    ? { ...spec.settings, inputSelection: { kind: "workbook", metric: dmMetric } } : spec.settings;
  const st = { ...dmSettings, dateRange: (ois as any).createDateRange() };
  const bpy = sw.barsPerYearFor(st.frequency);
  return boundedMap(spec.list as { ticker: string; name: string }[], async (item) => {
    let row = null;
    try {
      const s = await eng.loadDualMaSeries(item.ticker, st);
      if (s) row = eng.dualMaScreenRow(s, spec.params, bpy);
    } catch { /* as the page */ }
    const e = row?.lastEntry;
    if (!e) return undefined;
    if (spec.firingFilter === "today" ? e.barsAgo !== 0 : e.barsAgo > spec.firingBars) return undefined;
    return {
      key: `${dmMetric ? `${dmMetric}|` : ""}${item.ticker}|${spec.label}|${e.date}`,
      subject: item.ticker,
      label: `${arrow(e.side === "short" ? "down" : "up")} ${e.side} entry · ${spec.label}`,
      direction: e.side === "short" ? -1 : 1,
      date: e.date || undefined,
      detail: `${dmMetric ? `on ${dmMetric} · ` : ""}${e.barsAgo === 0 ? "on the latest bar" : `${e.barsAgo} bar${e.barsAgo === 1 ? "" : "s"} ago`}${row!.inPosition ? ` · in ${row!.inPosition}` : " · already exited"}`,
    } as AlertHit;
  });
};

// ── Macro Sensitivity (/macro-sensitivity) — lib/macroSensEngine: the page's
// factor + market-control inputs and per-ticker regression. A name fires when
// its rolling β (the headline model: controlled when a market control is set)
// sits in the top/bottom band of its own history; key = name + band, so it
// stays quiet while the name stays there.
const macroSensitivity: Adapter = async (spec) => {
  const eng = await import("@/lib/macroSensEngine");
  const inp = await eng.loadMacroSensInputs(spec.settings);
  if ("error" in inp) throw new Error(inp.error);
  return boundedMap(spec.targets as string[], async (t) => {
    let r: any = null;
    try { r = await eng.macroSensRow(t, inp); } catch { /* as the page: skipped */ }
    if (!r || "skip" in r || r.rollPctile == null) return undefined;
    const band = r.rollPctile >= spec.hiPctile ? "hi" : r.rollPctile <= spec.loPctile ? "lo" : null;
    if (!band) return undefined;
    return {
      key: `${t}|${band}`,
      subject: t,
      label: `${arrow(band === "hi" ? "up" : "down")} rolling β to ${spec.factorName} at ${band === "hi" ? "a high" : "a low"} (${fmt(r.rollPctile, 0)}th pctile)`,
      direction: band === "hi" ? 1 : -1,
      date: r.end,
      detail: `rolling β ${fmt(r.rollNow)} (range ${fmt(r.rollMin)} … ${fmt(r.rollMax)}, median ${fmt(r.rollMed)})${inp.meta.market ? ` · ctrl ${inp.meta.market}` : ""}`,
    } as AlertHit;
  });
};

// ── Fibonacci (/fib-analysis) — lib/fibScreenEngine: the page's per-name scan
// and its table filter (nearest level of the chosen kind within the distance,
// touches, recent-bounce). Key = name + level, so a name posts when it newly
// comes near a level.
const fibLevels: Adapter = async (spec) => {
  const [eng, dp, gd] = await Promise.all([import("@/lib/fibScreenEngine"), import("@/lib/datePresets"), import("@/lib/fetchGlobalDates")]);
  const dateRange = dp.getDateRangeFromPreset(spec.datePreset);
  const pairs = (spec.targets as any[]).some((t) => t.pairA && t.pairB);
  const globalDates: string[] = pairs ? await gd.fetchGlobalDates().catch(() => []) : [];
  // Fib on a metric (P12): single names read the metric close-only; batch-load it first.
  const metric: string | null = typeof spec.metric === "string" && spec.metric ? spec.metric : null;
  if (metric) {
    const ss = await import("@/lib/signalSeries");
    await ss.primeSignalMetric((spec.targets as any[]).filter((t) => !(t.pairA && t.pairB) && !String(t.ticker).toUpperCase().startsWith("BASKET:")).map((t) => t.ticker), metric);
  }
  return boundedMap(spec.targets as any[], async (item) => {
    let r: any;
    try { r = await eng.fibScanItem(item, { dateRange, freq: spec.freq, fibCfg: spec.fibCfg, metric }, { globalDates }); } catch { return undefined; }
    if ("skip" in r) return undefined;
    const d = eng.fibDisplayRow(r.row, spec.filters);
    if (!d) return undefined;
    const l = d.nearest;
    const pct = `${(l.ratio * 100).toFixed(1)}%`;
    return {
      key: `${item.key}|${l.kind}|${l.ratio}`,
      subject: item.key,
      label: `${l.distancePct >= 0 ? "above" : "below"} ${pct} ${l.kind} (${fmt(Math.abs(l.distancePct))}% away)`,
      direction: l.distancePct >= 0 ? 1 : -1,
      date: l.recentBounceDate ?? l.lastTouchDate ?? undefined,
      detail: `level ${fmt(l.price)} · ${l.touchCount} touch${l.touchCount === 1 ? "" : "es"}${l.recentBounce ? ` · bounced ${l.recentBounceDate}` : ""} · swing ${d.swingDirection} ${fmt(d.swingLow)}–${fmt(d.swingHigh)}`,
    } as AlertHit;
  });
};

// ── Trend Template (/trend-template) — lib/trendTemplateScan: the page's per-name
// grade (bars → frame → C1–C7) + C8 from the global nightly RS (scope RS as the
// fallback). Fires for names that pass all 8 (mode "all") or at least 7 (mode
// "near"); key = name + mode, so a name posts the night it newly qualifies.
const trendTemplate: Adapter = async (spec) => {
  const eng = await import("@/lib/trendTemplateScan");
  const params = spec.params;
  const rows = (await boundedMap(spec.targets as any[], async (t) => {
    try {
      const r = await eng.loadTrendBars(t.ticker);
      if ("skip" in r) { noteSkipped(t.ticker); return undefined; }
      return eng.gradeName(t.ticker, t.ticker, t.name || t.ticker, r.bars, spec.frame, params);
    } catch { noteSkipped(t.ticker); return undefined; }
  })) as any[];
  // Read the nightly table from disk: the client's fetchGlobalRs uses a relative
  // URL, which fails under Node and would silently fall back to RS vs the targets.
  const { readRsRatings } = await import("../rsNightly");
  const frame: "daily" | "weekly" | "monthly" = spec.frame === "weekly" || spec.frame === "monthly" ? spec.frame : "daily";
  const ranked = eng.rankScopeRs(rows.filter(Boolean), params, readRsRatings()?.ratings?.[frame] ?? null);
  const near = spec.mode === "near";
  const hits: AlertHit[] = [];
  for (const r of ranked) {
    const gr = r.grade;
    const ok = near ? gr.passCount >= 7 && gr.graded === 8 : gr.allPass;
    if (!ok) continue;
    const missing = gr.criteria.filter((c: any) => c.pass === false).map((c: any) => c.id.toUpperCase());
    hits.push({
      key: `${r.key}|${near ? "near" : "all"}`,
      subject: r.key,
      label: gr.allPass ? "passes all 8 Trend Template criteria" : `passes 7 of 8 (misses ${missing.join(", ")})`,
      direction: 1,
      date: gr.asOf ?? undefined,
      detail: `RS ${gr.values.rs ?? "—"}${r.rsSource === "scope" ? " (scope)" : ""} · ${fmt(gr.values.pctAboveLow ?? NaN)}% above 52w low · ${fmt(gr.values.pctBelowHigh ?? NaN)}% from high${gr.since ? ` · C1–C7 since ${gr.since}` : ""}`,
    });
  }
  return hits;
};

// ── Pair Rank (/pair-rank) — lib/pairRankAlert: the page's run (closes → panel
// → pairwise verdicts → saved overrides → aggregate → order). A name fires
// when it sits in the top / bottom `edge` of the ranking; key = name + end.
// A within-classification spec (spec.pairing + spec.groups resolved at creation)
// ranks each group on its own and fires per-group edges (edge_g = min(edge,
// floor(n_g/3)), at least 1); key = name + end + group.
const pairRank: Adapter = async (spec) => {
  const eng = await import("@/lib/pairRankAlert");
  const r = await eng.runPairRankOrder(spec.legs, spec.cfg, spec.specs, spec.pairing, spec.groups);
  const hits: AlertHit[] = [];
  const rankings = r.groups ?? [{ label: "", order: r.order, scores: r.scores }];
  for (const g of rankings) {
    const n = g.order.length;
    const edge = g.label ? Math.max(1, Math.min(spec.edge as number, Math.floor(n / 3))) : (spec.edge as number);
    g.order.forEach((t, i) => {
      const end = i < edge ? "top" : i >= n - edge ? "bottom" : null;
      if (!end) return;
      hits.push({
        key: g.label ? `${t}|${end}|${g.label}` : `${t}|${end}`,
        subject: t,
        label: `${arrow(end === "top" ? "up" : "down")} #${i + 1} of ${n}${g.label ? ` in ${g.label}` : ""} (${end} ${edge}) · ${spec.presetLabel}`,
        direction: end === "top" ? 1 : -1,
        date: r.lastDate || undefined,
        detail: `score ${fmt(g.scores[i])}${r.aligned && r.aligned[t] !== undefined ? ` · aligned ${r.aligned[t].toFixed(1)}/${r.rungCount}` : ""}`,
      });
    });
  }
  return hits;
};

// ── Correlation dislocations (/correlation, Disloc tab) — the page calls
// lib/correlationDislocationScan.runDislocationScan directly; so does this.
// Pair rows key a|b|kind; idio rows (mode "idio") key name|side. Only the
// top `top` by rank (the page's default "top 50" view) — a universe crossTF
// scan returns hundreds of dislocations.
const corrDislocation: Adapter = async (spec) => {
  const eng = await import("@/lib/correlationDislocationScan");
  const { top = 50, ...opts } = spec;
  const res: any = spec.names ? await groupDislocationScan(spec) : await eng.runDislocationScan(opts as any);
  res.rows = [...res.rows].sort((x: any, y: any) => x.rank - y.rank).slice(0, top);
  res.idioRows = [...(res.idioRows ?? [])].sort((x: any, y: any) => x.rank - y.rank).slice(0, top);
  const hits: AlertHit[] = [];
  if (spec.mode === "idio") {
    for (const r of res.idioRows ?? []) {
      const long = r.side.startsWith("LONG");
      hits.push({
        key: `${r.ticker}|${r.side}`,
        subject: r.ticker,
        label: `${arrow(long ? "up" : "down")} ${r.side} · peer ρ ${fmt(r.histAvgCorr)} → ${fmt(r.curAvgCorr)}`,
        direction: long ? 1 : -1,
        detail: `${r.group} · ${r.peers} peers · z ${fmt(r.z, 1)} · rel ret ${fmt(r.relRet * 100, 1)}%`,
      });
    }
  } else {
    for (const r of res.rows) {
      hits.push({
        key: `${r.a}|${r.b}|${r.kind}`,
        subject: `${r.a}/${r.b}`,
        label: `${r.kind} (${r.worstTF} vs ${r.anchorTF}) · zGap ${fmt(r.zGap, 1)}`,
        direction: 0,
        detail: r.suggestion,
      });
    }
  }
  return hits;
};

/** The page's group run (lib/dislocGroupScan) without Web Workers, walked a row of
 *  pairs at a time so it stops on the alert's budget. Past the budget it ranks what
 *  it scanned, and the next run covers the rest. */
export async function groupDislocationScan(spec: any): Promise<{ rows: any[]; idioRows: any[] }> {
  const eng = await import("@/lib/dislocAlertScan");
  const { legs, missing, tooShort } = await eng.loadDislocLegs(spec.names, spec.window);
  for (const m of [...missing, ...tooShort]) noteSkipped(m);
  if (legs.length < 2) throw new Error(`only ${legs.length} of ${spec.names.length} names have enough history to scan`);
  const params = { mode: spec.mode, window: spec.window, zThreshold: spec.zThreshold, anchorThreshold: spec.anchorThreshold, minBaselineCorr: spec.minBaselineCorr, slopeBars: spec.slopeBars ?? 20, ...(spec.baseTf === "weekly" ? { baseTf: "weekly" as const } : {}) };
  noteRun(`scanned the ${eng.groupHistoryLabel}`);
  const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;
  const ranked = <T extends { score: number; rank: number }>(rows: T[]) => { rows.sort(byScore).forEach((r, i) => { r.rank = i + 1; }); return rows; };
  if (spec.mode === "idio") {
    const groups = eng.idioWork(legs, spec.names);
    const idioRows = await boundedMap(groups, async (g) => eng.scanIdioGroup(g, legs, params), { concurrency: 1, unit: "groups" });
    return { rows: [], idioRows: ranked(idioRows.flat()) };
  }
  const skipped = { noHourly: 0, shortHistory: 0 };
  const rows = await boundedMap(legs.map((_, i) => i), async (i) => eng.scanLegRow(legs, i, params, skipped), { concurrency: 1, unit: "legs" });
  return { rows: ranked(rows.flat()), idioRows: [] };
}

// ── Seasonality "Upcoming Windows" (/performance, Seasonal Patterns view) —
// lib/seasonalWindows: the panel's window pool over the same pattern feed.
// Fires for windows that are live or start within the lookahead (the panel's
// "ended in the last week" rows are left out); key = name + dir + window, so
// each window posts once a year.
const seasonalUpcoming: Adapter = async (spec) => {
  const [eng, pf, pg] = await Promise.all([import("@/lib/seasonalWindows"), import("@/lib/fetchPerfData"), import("@/lib/perfGroupRows")]);
  const want = new Set(spec.tickers as string[]);
  // Scan grid + pool as on the page (alerts saved before these existed omit them
  // → the old 1st/15th × 3-length top-5 scan).
  // Metric runs (docs/metric-expansion-plan.md M1): optional `metric` / `change` / `unit` /
  // `words`; alerts saved without them (all of them before M1) stay on price.
  const isMetric = typeof spec.metric === "string" && spec.metric && spec.metric !== "close";
  // `bar`: the page's weekly / monthly bars (absent = daily, every alert saved before 2026-11-20).
  const bar = spec.bar === "weekly" || spec.bar === "monthly" ? spec.bar : undefined;
  const extra = { steps: spec.steps, grid: spec.grid, top: spec.top, distinct: spec.distinct, ...(isMetric ? { metric: spec.metric, change: spec.change } : {}), ...(bar ? { bar } : {}) };
  const data: any[] = (await pf.fetchSeasonalPatterns(spec.minYears, spec.minDays, spec.maxDays, extra)).filter((r: any) => want.has(r.ticker));
  // Names outside the workbook aren't in that scan: their rows come as on the page.
  const have = new Set(data.map((r) => r.ticker));
  const outside = (spec.tickers as string[]).filter((t) => !have.has(t));
  if (outside.length) {
    const g = await pg.loadPerfGroupRows("seasonal", outside.map((ticker) => ({ ticker })), { minDays: spec.minDays, maxDays: spec.maxDays, minYears: spec.minYears, ...extra });
    data.push(...g.rows);
    g.missing.forEach(noteSkipped);
  }
  // The page's window filters / rank / show-N, when the alert carries them.
  const rows = spec.view ? eng.visibleSeasonalRows(data, spec.view) : data;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const hits: AlertHit[] = [];
  for (const r of eng.seasonalWindowPool(rows, today, spec.lookaheadDays, spec.dirFilter)) {
    if (r.daysUntilEnd < 0) continue;
    const w = r.window, bull = r.direction === "bullish";
    const dirWord = isMetric ? `${String((bull ? spec.words?.up : spec.words?.down) ?? (bull ? "rising" : "falling")).toLowerCase()} ${spec.metric}` : r.direction;
    const unit = isMetric ? (typeof spec.unit === "string" ? spec.unit : "%") : "%";
    hits.push({
      key: `${isMetric ? `${spec.metric}|` : ""}${r.ticker}|${r.direction}|${w.startMMDD}|${w.endMMDD}`,
      subject: r.ticker,
      label: `${arrow(bull ? "up" : "down")} ${dirWord} window ${w.startLabel} → ${w.endLabel} ${r.isActive ? "is live" : `starts in ${r.daysUntilStart}d`}`,
      direction: bull ? 1 : -1,
      detail: `avg ${fmt(w.avgReturn)}${unit} · win ${fmt(w.winRate, 0)}% · ${w.years} yrs · t ${fmt(w.tStat, 1)}`,
    });
  }
  return hits;
};

// ── MTF Setups (/mtf-setups) — lib/mtfScanAlert: the page's scan loop.
// Fires for qualified setups that FIRED ON THE LATEST BAR (a single name can
// have thousands of overlapping setups "on", so per-setup "active" hits would
// flood the inbox). One hit per symbol + direction + day: the count, and the
// best setup by hit rate.
const mtfSetups: Adapter = async (spec) => {
  const eng = await import("@/lib/mtfScanAlert");
  const multi = spec.targets.length > 1;
  // Conditions on a metric (P15): batch-load it for the single names first.
  if (spec.settings?.condMetric && multi) {
    const md = await import("@/lib/mtfData");
    await md.primeDailyMetrics((spec.targets as any[]).filter((t) => t.kind === "ticker").map((t) => t.ticker), spec.settings.condMetric);
  }
  const parts = await boundedMap(spec.targets as any[], (t) => eng.runMtfScanTarget(t, spec.settings, multi), { concurrency: SWEEP_LANES });
  const rows = parts.flatMap((p) => p.rows);
  const baseBars = new Map(parts.flatMap((p) => [...p.baseBars]));
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    if (r.lastFiredIdx !== (baseBars.get(r.symbol) ?? 0) - 1) continue;
    const k = `${r.symbol}|${r.direction}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  }
  const hits: AlertHit[] = [];
  for (const [k, rs] of groups) {
    rs.sort((x, y) => y.hitRate - x.hitRate);
    const best = rs[0], long = best.direction === "long";
    hits.push({
      key: `${k}|${best.lastFiredLabel}`,
      subject: best.symbol,
      label: `${arrow(long ? "up" : "down")} ${rs.length} ${best.direction} setup${rs.length === 1 ? "" : "s"} switched on · best ${best.legs.map((l: any) => l.label ?? l.key).join(" + ")}`,
      direction: long ? 1 : -1,
      date: best.lastFiredLabel || undefined,
      detail: `best: hit ${fmt(best.hitRate * 100, 0)}% · win ${fmt(best.winRate * 100, 0)}% · avg ${fmt(best.avgReturn)}% · ${best.occurrences} times · t ${fmt(best.tStat, 1)}`,
    });
  }
  return hits;
};

// ── Stock Screener (/screener, single-name mode) — lib/stockScreenerEngine:
// the page's AND-of-conditions per name, then (optionally) the page's RV
// verdict filter via lib/rvVerdict. Key = name: posts when it newly matches.
const stockScreener: Adapter = async (spec) => {
  const eng = await import("@/lib/stockScreenerEngine");
  const alertScan = await import("@/lib/screenerAlertScan");
  type Match = { ticker: string; meta: any; values: Record<string, number | null>; matchDates: Record<string, string | null>; alertValues?: Record<string, string> };
  const conds = alertScan.splitConditions(spec.conditions);
  let matched = await boundedMap(spec.tickers as any[], async (t): Promise<Match | undefined> => {
    const r = await eng.screenTicker(t.ticker, conds.own);
    return r.allPass ? { ticker: t.ticker, meta: t, values: r.values, matchDates: r.matchDates } : undefined;
  }, { concurrency: 20 });
  // Alert conditions: the alert engine's answer about the names still left. An
  // engine that's down fails the run, so the last good one stands.
  if (conds.alert.length && matched.length) {
    const { passed, report } = await alertScan.screenAlertConditions(matched.map((m) => m.ticker), conds.alert, { isCancelled: () => budgetLeftMs() <= 0 });
    const note = alertScan.alertScanNote(report, eng.ALERT_TIMEFRAME_LABELS);
    if (note) noteRun(note);
    matched = matched.flatMap((m) => {
      const p = passed.get(m.ticker);
      return p ? [{ ...m, matchDates: { ...m.matchDates, ...p.dates }, alertValues: p.values }] : [];
    });
  }
  let rows: (Match & { rv?: any })[] = matched;
  if (spec.rv && matched.length) {
    const rvm = await import("@/lib/rvVerdict");
    // The verdict is a workbook read. Price-only names pass through unjudged.
    const rvRows = await rvm.computeRvVerdictBatch(
      matched.filter((m) => !m.meta?.priceOnly).map((m) => ({ ticker: m.ticker, peerClass: String(m.meta?.[spec.rv.dimension] ?? "") })),
      spec.rv.dimension, spec.rv.valMetric, spec.rv.growthMetric, spec.rv.band, { concurrency: 4 } as any,
    );
    const byT = new Map(rvRows.map((v: any) => [v.ticker, v]));
    const want = spec.rv.filter === "attractive" ? "Attractive" : spec.rv.filter === "expensive" ? "Expensive" : "Neutral";
    rows = matched.map((m) => ({ ...m, rv: byT.get(m.ticker) })).filter((m) => m.meta?.priceOnly || (m.rv && m.rv.label === want));
  }
  return rows.map((m) => {
    const dates = Object.values(m.matchDates).filter(Boolean).sort() as string[];
    return {
      key: m.ticker,
      subject: m.ticker,
      label: `matches ${(spec.labels as string[]).length === 1 ? spec.labels[0] : `all ${spec.labels.length} conditions`}${m.rv ? ` · RV ${m.rv.label}` : ""}`,
      date: dates[dates.length - 1],
      detail: (spec.conditions as any[]).map((c, i) => `${spec.labels[i]}: ${eng.isAlertCondition(c) ? m.alertValues?.[c.id] || "yes" : fmt(m.values[c.id])}`).join(" · "),
    } as AlertHit;
  });
};

// ── Earnings Reaction (/earnings-reaction, Screen view) — lib/earningsReaction:
// for each name that reported in the last `lastDays` trading days, match past
// prints within ±band pp of the reaction (peer-pooled when thin) and post the
// ones whose primary-horizon history says Follow or Fade. Key = name + print +
// verdict, so a verdict change on the same print posts again. With spec.pairs the
// tickers are "A/B" keys: A's prints, reactions measured on the A ÷ B ratio.
const earningsReaction: Adapter = async (spec) => {
  const er = await import("@/lib/earningsReaction");
  const tickers = (spec.tickers as string[]).map((t) => String(t).toUpperCase());
  const groups: Record<string, string> = spec.groups ?? {};
  const loaded = new Map<string, any>(await boundedMap(tickers, async (t) => {
    const L = await er.loadPrintEvents(spec.pairs ? t.slice(0, t.indexOf("/")) : t, { surprise: spec.surpriseCfg ?? null, relativeTo: spec.pairs ? t.slice(t.indexOf("/") + 1) : null }).catch(() => null);
    return L && L.events.length ? ([t, L] as [string, any]) : undefined;
  }));
  const sLabel = er.surpriseLabel(spec.surpriseCfg ?? null);
  const pool = spec.pool ?? "off";
  const byGroup = new Map<string, any[]>();
  if (pool !== "off") for (const [t, L] of loaded) { const g = pool === "scope" ? "*" : String(groups[t] ?? ""); byGroup.set(g, [...(byGroup.get(g) ?? []), ...L.events]); }
  const hits: AlertHit[] = [];
  for (const [t, L] of loaded) {
    const e = L.events[L.events.length - 1];
    const barsSince = L.closes.length - 1 - e.reactionIdx;
    if (barsSince > (spec.lastDays ?? 5)) continue;
    const f = { reaction: er.reactionBand(e.reactionRet, spec.band ?? 2), runUp: spec.runUp ?? null, surprise: spec.surprise ?? "any", surpriseMin: spec.surpriseMin ?? 0, years: spec.years ?? 0, excludeDate: e.reportDate, requireHorizon: spec.primaryH ?? 14 };
    const own = er.matchPrints(L.events, f);
    const g = pool === "scope" ? "*" : String(groups[t] ?? "");
    const extra = pool !== "off" && own.length < (spec.minN ?? 10) ? er.matchPrints((byGroup.get(g) ?? []).filter((x: any) => x.ticker !== t), f) : [];
    const s = er.summarizePrints([...own, ...extra], L.events, er.EARNINGS_HORIZONS).stats.find((x: any) => x.horizon === (spec.primaryH ?? 14));
    const v = er.verdictFor(e.reactionRet, s, spec.minN ?? 10);
    if (v === "noise" || !s) continue;
    hits.push({
      key: `${t}|${e.reportDate}|${v}`,
      subject: t,
      label: `${arrow(e.reactionRet >= 0 ? "up" : "down")} print ${fmt(e.reactionRet, 1)}% · ${v === "follow" ? "FOLLOW" : "FADE"} at ${spec.primaryH ?? 14}d`,
      direction: (v === "follow") === (e.reactionRet >= 0) ? 1 : -1,
      date: e.reactionDate,
      detail: `reported ${e.reportDate} (${e.timing}) · ${spec.primaryH ?? 14}d median ${fmt(s.median)}% · hit ${fmt(s.pUp * 100, 0)}% · n ${s.count}${extra.length ? " (pooled)" : ""} · run-up 10d ${fmt(e.runUp[10], 1)}%${e.surprisePct != null ? ` · ${sLabel} ${fmt(e.surprisePct, 1)}%` : ""}`,
    });
  }
  return hits;
};

// ── Reversion Scanner (/scanner) — lib/scannerEngine: the page's price load and
// per-name / per-pair best-signal row. A row fires when its current best
// bucket is directional with n ≥ minN (the table's "hide small" view); key =
// subject + signal + bucket + direction. `spec.metric` (optional, singles only; absent =
// price): the signals read that metric, forward stats stay on price (§3.11).
const signalScanner: Adapter = async (spec) => {
  const eng = await import("@/lib/scannerEngine");
  const names = await resolveTargets(spec.tickers, spec.universe);
  const inBook = new Set((await (await import("@/lib/dataService")).getTickers()).map((m: any) => String(m.ticker).toUpperCase()));
  const pairRule = { ...eng.SCANNER_PAIR_ALERT, ...(spec.pairRule ?? {}) };
  const mopts = spec.mode === "pairs" ? null : eng.scannerMetricOpts(spec.metric);
  const scores = new Map<string, number>();
  const hit = (subject: string, r: any): AlertHit | undefined => {
    // Single rows say long / short; pair rows say long_ratio / short_ratio (A over B).
    const long = r.direction === "long" || r.direction === "long_ratio";
    const short = r.direction === "short" || r.direction === "short_ratio";
    if (!eng.scannerRowShown(r, true, spec.minN) || (!long && !short)) return undefined;
    if (spec.mode === "pairs") {
      const score = eng.scannerPairAlertScore(r, pairRule);
      if (score == null) return undefined;
      scores.set(subject, score);
    }
    const side = String(r.direction).endsWith("_ratio") ? (long ? "LONG A / SHORT B" : "SHORT A / LONG B") : long ? "LONG" : "SHORT";
    return {
      key: `${mopts ? `${mopts.metric}|` : ""}${subject}|${r.bestSignal}|${r.bestBucketLabel}|${r.direction}`,
      subject,
      label: mopts
        ? `${arrow(long ? "up" : "down")} ${side} · ${eng.signalLabelOn(r.bestSignal, mopts.metric)} in ${r.bestBucketLabel}${(() => { const w = eng.signalSideWord(mopts, r.bestSignal, r.bestSignalValue); return w ? ` (${w})` : ""; })()}`
        : `${arrow(long ? "up" : "down")} ${side} · ${r.bestSignal} in ${r.bestBucketLabel}`,
      direction: long ? 1 : -1,
      detail: `exp 20d ${fmt(r.expectedMove20dPct)}% · worked ${fmt(r.tradeHit20d ?? r.hit20d, 0)}% of the time · n ${r.n} · quality ${fmt(r.quality)}${mopts ? ` · signal on ${mopts.metric}, returns on price` : ""}`,
    };
  };
  type Points = Array<{ time: string; value: number }>;
  /** Workbook names read the workbook; the rest read bulk Yahoo bars on their own
   *  dates (adjusted, as on the page), so foreign sessions aren't dropped. */
  const loadChunk = async (chunk: string[]): Promise<Map<string, Points>> => {
    const got = new Map<string, Points>();
    const book = chunk.filter((t) => inBook.has(t.toUpperCase()));
    const outside = chunk.filter((t) => !inBook.has(t.toUpperCase()));
    await pool(book, 6, async (t) => {
      try { const p = await eng.loadScannerPrices(t); if (p) got.set(t, p); } catch { /* as the page */ }
    });
    if (outside.length) {
      const { loadBars } = await import("@/lib/yahooBars");
      const byId = new Map(outside.map((t) => [t.toUpperCase(), t]));
      await loadBars(outside, {
        fields: ["adjCloses"], origin: self.location.origin,
        onChunk: (rows) => {
          for (const [sym, row] of Object.entries(rows)) {
            const name = byId.get(sym.toUpperCase());
            if (!name || !row.adjCloses) continue;
            const pts = row.dates.map((time, k) => ({ time, value: row.adjCloses![k] })).filter((p) => p.value > 0 && isFinite(p.value));
            if (pts.length >= 250) got.set(name, pts);
          }
        },
      });
    }
    for (const t of chunk) if (!got.has(t)) noteSkipped(t);
    return got;
  };
  const size = 50;
  const chunks: string[][] = [];
  for (let i = 0; i < names.length; i += size) chunks.push(names.slice(i, i + size));
  if (spec.mode === "pairs") {
    const prices = new Map<string, Points>();
    await boundedMap(chunks, async (c) => { for (const [t, p] of await loadChunk(c)) prices.set(t, p); return undefined; }, { concurrency: 2, resumable: false, size, units: names.length });
    const legs = names.filter((t) => prices.has(t));
    const found = await boundedMap(allPairs(legs), async ([a, b]) => hit(`${a}/${b}`, eng.scannerPairRow(a, b, "—", "—", prices.get(a)!, prices.get(b)!)), { concurrency: 1, total: pairTotal(legs.length), unit: "pairs" });
    // The strongest that clear the bar, so a broad group stays a short list.
    return found.sort((x, y) => (scores.get(y.subject) ?? 0) - (scores.get(x.subject) ?? 0)).slice(0, pairRule.top);
  }
  if (mopts) {
    // Signal on a metric: workbook names only (names outside it have no metric), same
    // loader + gates as the page (lib/scannerEngine loadScannerSignal).
    const perChunk = await boundedMap(chunks, async (c) => {
      const out: AlertHit[] = [];
      await pool(c, 6, async (t) => {
        if (!inBook.has(t.toUpperCase())) { noteSkipped(t); return; }
        try {
          const s = await eng.loadScannerSignal(t, mopts.metric);
          if (!s.ok) { noteSkipped(t); return; }
          const h = hit(t, eng.scannerSingleRow(t, "—", s.prices, { signal: s.signal, metric: mopts.metric, highMeansCheap: mopts.highMeansCheap }, spec.bars === "weekly" ? "weekly" : "daily"));
          if (h) out.push(h);
        } catch { noteSkipped(t); }
      });
      return out;
    }, { concurrency: 2, size, units: names.length });
    return perChunk.flat();
  }
  const perChunk = await boundedMap(chunks, async (c) => {
    const got = await loadChunk(c);
    return c.flatMap((t) => { const p = got.get(t); const h = p ? hit(t, eng.scannerSingleRow(t, "—", p, undefined, spec.bars === "weekly" ? "weekly" : "daily")) : undefined; return h ? [h] : []; });
  }, { concurrency: 2, size, units: names.length });
  return perChunk.flat();
};

// ── Pair Screener (/pair-screener) — lib/pairsScreenerEngine: the page's per-
// pair cointegration row + its composite filters. Key = pair + spread side.
const pairScreener: Adapter = async (spec) => {
  const eng = await import("@/lib/pairsScreenerEngine");
  // Every pair, bounded by time rather than a pair count. An older alert's stored
  // maxPairs is ignored: the budget and the resume point do that job now.
  const t = spec.tickers as string[];
  return boundedMap(allPairs(t), async ([A, B]) => {
    let r = null;
    try { r = await eng.screenPair(A, B, spec.settings); } catch { /* as the page */ }
    if (!r || !eng.pairPassesFilters(r, spec.filters)) return undefined;
    const rich = r.currentZ > 0; // spread above its mean → short A / long B
    return {
      key: `${r.tickerA}/${r.tickerB}|${rich ? "rich" : "cheap"}`,
      subject: `${r.tickerA}/${r.tickerB}`,
      label: `${rich ? "short A / long B" : "long A / short B"} · z ${fmt(r.currentZ)}`,
      direction: rich ? -1 : 1,
      detail: `p ${fmt(r.pValue, 3)} · half-life ${fmt(r.halfLife, 0)}d · β ${fmt(r.hedgeRatio)} · backtest ${r.backtestN} trades, win ${fmt(r.backtestWinRate * 100, 0)}%`,
    } as AlertHit;
  }, { concurrency: 8, total: pairTotal(t.length), unit: "pairs" });
};

// ── Gap Fill (/gap-fill) — lib/gapFillEngine: the page's per-name gap scan,
// open gaps only. Key = name + direction + gap date, so each new gap posts once.
const gapFill: Adapter = async (spec) => {
  const [eng, dp] = await Promise.all([import("@/lib/gapFillEngine"), import("@/lib/datePresets")]);
  const dateRange = dp.getDateRangeFromPreset(spec.datePreset);
  const perItem = await boundedMap(spec.items as any[], async (item) => {
    const hits: AlertHit[] = [];
    let r: any;
    try { r = await eng.scanGapsItem(item, { dateRange, minGapPct: spec.minGapPct, dirFilter: spec.dirFilter, includeFilled: false, bars: spec.bars === "weekly" ? "weekly" : undefined }); } catch { return hits; }
    if ("skip" in r) return hits;
    for (const g of r.rows) {
      hits.push({
        key: `${g.ticker}|${g.direction}|${g.gapDate}`,
        subject: g.ticker,
        label: `open ${spec.bars === "weekly" ? "weekly " : ""}gap ${g.direction} ${fmt(g.gapSizePct, 1)}% on ${g.gapDate} · ${fmt(g.pctToFill, 1)}% to fill`,
        direction: g.direction === "up" ? -1 : 1,
        date: g.gapDate,
        detail: `fill level ${fmt(g.fillLevel)} · current ${fmt(g.currentPrice)} · open ${g.daysOpen} ${spec.bars === "weekly" ? "weeks" : "bars"}`,
      });
    }
    return hits;
  });
  return perItem.flat();
};

/** The workbook exclusion list (upper-cased) — hidden names aren't peers. */
async function excludedWorkbookSet(): Promise<Set<string>> {
  const list = (await fetch("/api/excluded-tickers/workbook").then((r) => r.json()).catch(() => null))?.tickers ?? [];
  return new Set(list.map((t: string) => String(t).toUpperCase()));
}

// ── Macro regime flip (Event Lab › Performance › Regimes) — shared/macroRegimes via
// the server route: one hit per spell of the regime, keyed by state + start date,
// so a "new" alert fires when the regime enters a new state. The detail lists the
// names that ranked best in that state before (Regime Rank, R4).
const macroRegimeFlip: Adapter = async (spec) => {
  const mr = await import("@shared/macroRegimes");
  const s1 = mr.normalizeSpec(spec?.spec);
  const s2 = spec?.spec2 ? mr.normalizeSpec(spec.spec2) : null;
  // Optional outcome metric (docs/metric-expansion-plan.md M2): the flip is the driver's, the
  // "best before" ranking is on the metric. Absent = price (every alert saved before M2).
  const isMetric = typeof spec?.metric === "string" && spec.metric && spec.metric !== "close";
  const mq = isMetric ? `&metric=${encodeURIComponent(spec.metric)}${spec.change === "pct" || spec.change === "level" ? `&change=${spec.change}` : ""}` : "";
  // The page's bars (absent = daily, alerts saved before 2026-11-20): the "best before" ranking runs on them.
  const bq = spec?.bar === "weekly" || spec?.bar === "monthly" ? `&bar=${spec.bar}` : "";
  const res = await fetch(`/api/performance/regimes?spec=${encodeURIComponent(JSON.stringify(s1))}${s2 ? `&spec2=${encodeURIComponent(JSON.stringify(s2))}` : ""}${mq}${bq}`);
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.summary) throw new Error(j?.error ?? `regimes ${res.status}`);
  const today = j.summary.today as number;
  if (today < 0) return [];
  const name = (j.names as string[])[today];
  const label = `${mr.specLabel(j.spec ?? s1)}${s2 ? ` × ${mr.specLabel(j.spec2 ?? s2)}` : ""}`;
  const f = spec?.basis === "abs" ? "" : "Rel";
  const best = ((j.rows ?? []) as any[]).filter((r) => r[`rankScore${f}`] != null).sort((a, b) => b[`rankScore${f}`] - a[`rankScore${f}`]).slice(0, 5);
  const worst = ((j.rows ?? []) as any[]).filter((r) => r[`rankScore${f}`] != null).sort((a, b) => a[`rankScore${f}`] - b[`rankScore${f}`]).slice(0, 3);
  return [{
    key: `${label}|${today}|${j.summary.since}`,
    subject: name,
    label: `${label} → ${name} since ${j.summary.since}`,
    date: j.summary.since,
    detail: best.length ? `Best in this state before${isMetric ? ` on ${spec.metric}` : ""}${f ? " (vs Subind)" : ""}:${best.map((r) => `${r.ticker} ${fmt(r[`rankScore${f}`], 1)}`).join(", ")} · weakest: ${worst.map((r) => r.ticker).join(", ")}` : undefined,
  }];
};

// ── Short Interest (/short-interest, table view) — lib/shortInterestEngine:
// the page's rows over the full roster (peer medians), restricted to the
// alert's names, through the saved column filters. Key = name.
const shortInterest: Adapter = async (spec) => {
  const [eng, ds, cfm] = await Promise.all([import("@/lib/shortInterestEngine"), import("@/lib/dataService"), import("@/lib/columnFilters")]);
  const roster = await ds.getTickers();
  // spec.source: "finra" for FINRA alerts; missing = the workbook (every alert made before the switch).
  const source = eng.isSiSource(spec.source) ? spec.source : "workbook";
  const finra = source === "finra";
  const [metrics, history] = await Promise.all([eng.fetchSiMetrics(source), eng.fetchSiHistory(roster as any[], undefined, source)]);
  const want = new Set(spec.tickers as string[]);
  const rows = eng.buildSiRows(roster as any[], metrics, history, await excludedWorkbookSet()).filter((r) => want.has(r.ticker));
  const passing = cfm.applyColumnFilterState(rows, eng.SI_COLUMNS, spec.colFilters);
  const desc = cfm.describeFilterState(eng.SI_COLUMNS, spec.colFilters).join(" · ");
  return passing.map((r) => ({
    key: r.ticker,
    subject: r.ticker,
    label: `SI${finra ? " (FINRA)" : ""} ${fmt(r.siPct, 1)}% · ${desc}`,
    detail: `%ile 3Y ${fmt(r.pctile3Y, 0)} · z ${fmt(r.z3Y, 1)} · vs sub ${fmt(r.exSub, 1)}pp · Δ1M ${fmt(r.delta1M, 2)} · Δ3M ${fmt(r.delta3M, 2)}`
      + (finra ? ` · days to cover ${fmt(r.dtc, 1)}` : ""),
  }));
};

// ── Ratings (/ratings) — lib/ratingsEngine: the page's rows (peer medians over
// the full roster) for the alert's names, through the saved column filters.
const ratings: Adapter = async (spec) => {
  const [eng, cfm] = await Promise.all([import("@/lib/ratingsEngine"), import("@/lib/columnFilters")]);
  const raw = await eng.fetchRatingsRaw();
  const history = await eng.fetchRatingsHistory(raw.map((t: any) => t.ticker));
  const want = new Set(spec.tickers as string[]);
  const rows = eng.buildRatingsRows(raw, raw.filter((t: any) => want.has(t.ticker)), history, await excludedWorkbookSet());
  const cols = eng.ratingsFilterColumns(spec.groupBy ?? "none");
  const desc = cfm.describeFilterState(cols, spec.colFilters).join(" · ");
  return cfm.applyColumnFilterState(rows, cols, spec.colFilters).map((r) => ({
    key: r.ticker,
    subject: r.ticker,
    label: `Buy ${fmt(r.buyPct, 0)}% · ${desc}`,
    detail: `Δ1M ${fmt(r.buyD1M, 1)}pp · Δ3M ${fmt(r.buyD3M, 1)}pp · %ile 2Y ${fmt(r.pctile2Y, 0)} · vs sub ${fmt(r.exSub, 1)}pp · ${r.totalCount} analysts`,
  }));
};

// ── P/D Screener (/pd-screener) — lib/pdScreenEngine: the page's per-name
// premium-vs-growth verdict row; fires for the chosen verdict(s) that also
// pass the saved column filters. Key = name + verdict.
const pdScreener: Adapter = async (spec) => {
  const [eng, cfm] = await Promise.all([import("@/lib/pdScreenEngine"), import("@/lib/columnFilters")]);
  const rows: any[] = [];
  for (const it of spec.items as any[]) {
    try { rows.push(await eng.pdScreenRow(it.ticker, it, spec.settings)); } catch { /* the page records an error row */ }
  }
  const want = new Set(spec.verdicts as string[]);
  const passing = cfm.applyColumnFilterState(rows.filter((r) => want.has(r.verdict)), eng.PD_COLUMNS, spec.colFilters);
  return passing.map((r) => ({
    key: `${r.ticker}|${r.verdict}`,
    subject: r.ticker,
    label: `${r.verdict} vs ${r.peerClass} (${spec.settings.valuationMetricSel} vs ${spec.settings.growthMetricSel})`,
    direction: r.verdict === "Attractive" ? 1 : r.verdict === "Expensive" ? -1 : 0,
    detail: `premium gap ${fmt(r.premGap, 1)} · growth gap ${fmt(r.growthGap, 1)} · score ${fmt(r.score, 2)} · ${r.rationale ?? ""}`,
  }));
};

// ── Setups Screener (/setups-screener) — lib/setupsScreenEngine: the page's
// analog run (SPY bench, single feature set or preset consensus) + composite.
// Fires for rows passing the saved column filters, or (none saved) the top N
// by composite. Key = name + band.
const setupsScreener: Adapter = async (spec) => {
  const [eng, fo, cfm] = await Promise.all([import("@/lib/setupsScreenEngine"), import("@/lib/fetchOhlcSeries"), import("@/lib/columnFilters")]);
  let benchDates: string[] = [], benchCloses: number[] = [];
  try { const spy = await fo.fetchOhlcSeries("SPY"); benchDates = spy.dates; benchCloses = spy.closes; } catch { /* as the page */ }
  const rows: any[] = await boundedMap(spec.tickers as string[], (ticker) => (spec.consensusMode
    ? eng.analyzeConsensus({ ticker, benchDates, benchClosesArr: benchCloses, algo: spec.algo, algoParams: spec.algoParams, exclusion: spec.exclusion, presets: spec.presets, bars: spec.bars === "weekly" ? "weekly" : "daily" } as any)
    : eng.analyzeOneTicker({ ticker, benchDates, benchClosesArr: benchCloses, enabled: new Set(spec.enabled), algo: spec.algo, algoParams: spec.algoParams, exclusion: spec.exclusion, bars: spec.bars === "weekly" ? "weekly" : "daily" } as any)) as Promise<any>, { concurrency: spec.consensusMode ? 4 : 6 });
  const ok = rows.filter((r) => r.status === "ok").map((r) => ({ ...r, composite: eng.compositeScore(r, spec.horizon, spec.consensusMode) }));
  let picked: any[]; let band: string;
  if (spec.colFilters) {
    picked = cfm.applyColumnFilterState(ok, eng.setupsColumns(spec.horizon, spec.consensusMode), spec.colFilters);
    band = "filter";
  } else {
    picked = ok.filter((r) => Number.isFinite(r.composite)).sort((a, b) => b.composite - a.composite).slice(0, spec.topN);
    band = `top${spec.topN}`;
  }
  return picked.map((r, i) => {
    const h = eng.getHorizonStats(r, spec.horizon);
    return {
      key: `${r.ticker}|${band}`,
      subject: r.ticker,
      label: `${band === "filter" ? "passes the filters" : `#${i + 1} by ${spec.horizon} composite`} · median ${fmt(h.med, 1)}%`,
      direction: (h.med ?? 0) >= 0 ? 1 : -1,
      detail: `composite ${fmt(r.composite)} · L hit ${fmt(h.hL, 0)}% (base ${fmt(h.bL, 0)}) · ${r.matchN ?? 0} matches${r.consensus_verdict ? ` · ${r.consensus_verdict}` : ""}`,
    } as AlertHit;
  });
};

// ── Universal Hit-Rate Screener (/universal-screener) — lib/universalSweep
// refreshFiringStatus, the page's own "Refresh firing status", over the
// library the alert was made from (the browser keeps libraries in IndexedDB,
// so the spec carries a slim copy). Key = setup + signal date: each new
// firing posts once.
const universalScreener: Adapter = async (spec) => {
  const [eng, mc, cat, fs] = await Promise.all([import("@/lib/universalSweep"), import("@/lib/metricCatalog"), import("@/lib/universalSignalCatalog"), import("@/lib/fundamentalSignals")]);
  // Reported-print signals read "Reported · …" names that resolve per company
  // through the catalog's concept map — the worker must hold the catalog.
  await mc.loadMetricCatalog().catch(() => null);
  const bySubject = new Map<string, any[]>();
  for (const r of spec.rows as any[]) bySubject.set(r.subject, [...(bySubject.get(r.subject) ?? []), r]);
  const refreshed = (await boundedMap([...bySubject.values()], (rows) => eng.refreshFiringStatus(rows, spec.settings), { concurrency: SWEEP_LANES })).flat();
  const hits: AlertHit[] = [];
  for (const r of refreshed.filter((x) => x.firingNow)) {
    let detail = `${r.horizon} hit ${fmt(r.hitRate * 100, 0)}% · avg ${fmt(r.avgReturn)}% · t ${fmt(r.tStat, 1)} · ${r.occurrences} times · ${r.lastSignalBarsAgo ?? "?"} bars ago`;
    if (fs.isFundSignalId(r.signalId)) {
      // "printed 2Q26 · NOI margin YoY Δbps −120" ahead of the hit-rate stats
      const preset = cat.getCatalogSignal(r.signalId)?.paramPresets.find((p) => p.id === r.presetId);
      const t = await fundamentalFiringText(r.subject, r.signalId, preset?.params ?? {}, r.lastSignalDate ?? null).catch(() => null);
      if (t) detail = `${t} · ${detail}`;
    }
    hits.push({
      key: `${r.key}|${r.lastSignalDate}`,
      subject: r.subject,
      label: `${arrow(r.direction === "short" ? "down" : "up")} ${r.signalLabel} ${r.paramsLabel} (${r.direction})`,
      direction: r.direction === "short" ? -1 : 1,
      date: r.lastSignalDate ?? undefined,
      detail,
    });
  }
  return hits;
};

/** Short display name of a virtual reported metric: "Reported · FFO per share (Q) YoY %" → "FFO per share YoY %". */
const reportedShort = (m: string) => m.replace(/^Reported · /, "").replace(/ \((Q|FY)\)/, "");

/** "printed 2Q26 · FFO per share YoY % 4.10%" for a reported-print firing: the
 *  fiscal period stamped on the signal bar (lib/fundamentalPeriods) and the
 *  value(s) the detector read there. */
async function fundamentalFiringText(ticker: string, signalId: string, params: Record<string, number | string>, date: string | null): Promise<string | null> {
  const [fs, ds, fp] = await Promise.all([import("@/lib/fundamentalSignals"), import("@/lib/dataService"), import("@/lib/fundamentalPeriods")]);
  const parts: string[] = [];
  if (date) {
    const all = await fp.loadFundamentalPeriods().catch(() => null);
    const p = fp.periodOfPrint(all, ticker, signalId === "fund.vs_guidance_mid" ? "FY" : "Q", date);
    if (p) parts.push(`printed ${p.label}`);
  }
  const metrics = fs.fundSignalMetrics(signalId, params);
  for (const m of metrics.slice(0, signalId === "fund.print_today" ? 3 : signalId === "fund.vs_guidance_mid" ? 2 : 1)) {
    const pts = await ds.getMetricSeries(ticker, m).catch(() => []);
    const at = (date ? pts.filter((x) => x.time <= date) : pts).pop();
    if (at) parts.push(`${reportedShort(m)} ${ds.formatMetricDisplay(at.value, m)}`);
  }
  return parts.length ? parts.join(" · ") : null;
}

// ── Fundamental prints (Data Explorer → tear sheet "Alert me") — a hit the
// night a company's uploaded fundamentals gain a new quarter / fiscal year
// (lib/fundamentalPeriods: the latest print within the window of today's data
// date), with the headline reported numbers and their YoY in the detail.
// scope "all" follows EVERY covered company, new uploads included; "list"
// freezes the names. Key = company + period.
const fundamentalsPrint: Adapter = async (spec) => {
  const [fp, mc, ds, fs, fc] = await Promise.all([import("@/lib/fundamentalPeriods"), import("@/lib/metricCatalog"), import("@/lib/dataService"), import("@/lib/fundamentalSignals"), import("@shared/fundamentalConcepts")]);
  await mc.loadMetricCatalog(true).catch(() => null);
  fp.clearFundamentalPeriodCache();
  const all = await fp.loadFundamentalPeriods();
  const tickers: string[] = spec.scope === "list" ? (spec.targets ?? []).map((t: string) => String(t).toUpperCase()) : Object.keys(all);
  const windowDays = Number(spec.windowDays) > 0 ? Number(spec.windowDays) : 7;
  const last = await lastDataDate();
  const fresh = (print: string) => !last || (Date.parse(last) - Date.parse(print)) / 86_400_000 <= windowDays;
  const headline = async (t: string, cadence: "Q" | "FY", print: string): Promise<string> => {
    const parts: string[] = [];
    for (const c of ["revenue", "noi", "ffo_ps", "affo_ps", "eps", "dps", "noi_margin", "occupancy"]) {
      if (!mc.conceptRowFor(t, c)) continue;
      const lvl = fs.conceptSignalMetric(c, "level", cadence);
      const at = (await ds.getMetricSeries(t, lvl).catch(() => [])).filter((x) => x.time <= print).pop();
      if (!at) continue;
      const yoyM = fs.conceptSignalMetric(c, "yoy", cadence);
      const yoy = (await ds.getMetricSeries(t, yoyM).catch(() => [])).filter((x) => x.time <= print).pop();
      parts.push(`${fc.CONCEPT_BY_ID[c]?.label ?? c} ${ds.formatMetricDisplay(at.value, lvl)}${yoy ? ` (${ds.formatMetricDisplay(yoy.value, yoyM)} YoY)` : ""}`);
      if (parts.length >= 5) break;
    }
    return parts.join(" · ");
  };
  const hits: AlertHit[] = [];
  for (const t of tickers) {
    const q = fp.periodAsOf(all, t, "Q"), fy = fp.periodAsOf(all, t, "FY");
    const reported = (p: { full: string }) => { const r = /reported (\S+)/.exec(p.full); return r ? ` · reported ${r[1]}` : ""; };
    if (q && fresh(q.print)) {
      // the Q4 and FY prints usually share a date — one hit, both periods named
      const sameDay = fy && fy.print === q.print;
      hits.push({ key: `${t}|Q|${q.label}`, subject: t, label: `printed ${q.label}${sameDay ? ` · ${fy.label}` : ""}${reported(q)}`, direction: 0, date: q.print, detail: (await headline(t, "Q", q.print)) || undefined });
      if (sameDay) continue;
    }
    if (fy && fresh(fy.print)) {
      hits.push({ key: `${t}|FY|${fy.label}`, subject: t, label: `printed ${fy.label}${reported(fy)}`, direction: 0, date: fy.print, detail: (await headline(t, "FY", fy.print)) || undefined });
    }
  }
  return hits;
};

// ── Range Optimizer (/range-optimizer, pool / basket stock-by-stock) —
// lib/rangeEngine (the page's per-name feature datasets) + lib/rangeSearch
// (the worker's kernel, inline). Fires for names sitting NOW in one of the
// top `topBands` long / short bands; key = name + side + band.
const rangeBands: Adapter = async (spec) => {
  const [eng, ks] = await Promise.all([import("@/lib/rangeEngine"), import("@/lib/rangeSearch")]);
  // Optional `metric` (M5): features on the metric, forward returns on price. Absent = price.
  const metric = metricOfSpec(spec);
  // A spec saved before M5 with a workbook selection ran on price (rangePoolItem ignored it): keep that.
  const inputSelection = metric ? withSpecMetric(spec.inputSelection, metric)
    : spec.inputSelection?.kind === "workbook" ? { kind: "close", series: "close" } : spec.inputSelection;
  // The search reads the whole pool at once, so a cut load searches what arrived.
  const items: any[] = await boundedMap(spec.tickers as string[], async (t) => {
    try { return (await eng.rangePoolItem(t, { inputSelection, freqMode: spec.freqMode, activeIndicators: spec.activeIndicators })) ?? undefined; } catch { return undefined; /* skip, as the page */ }
  }, { resumable: false });
  if (items.length === 0) throw new Error("No tickers had sufficient history.");
  const res = ks.runRangeSearch({ mode: "pool", ...spec.payload, warmupBars: eng.rangeWarmup(spec.freqMode), pool: items });
  const hits: AlertHit[] = [];
  const side = (bands: any[], byTicker: [number, string[]][] | undefined, long: boolean) => {
    const now = new Map(byTicker ?? []);
    bands.slice(0, spec.topBands).forEach((b, i) => {
      const desc = b.parts.map((p: any) => p.display).join(" ∧ ");
      for (const t of now.get(i) ?? []) {
        hits.push({
          key: `${metric ? `${metric}|` : ""}${t}|${long ? "long" : "short"}|${desc}`,
          subject: t,
          label: `${arrow(long ? "up" : "down")} in ${long ? "long" : "short"} band #${i + 1}: ${desc}${metric ? ` on ${metric}` : ""}`,
          direction: long ? 1 : -1,
          detail: `${spec.payload.horizonDays}d mean ${fmt(b.meanReturn * 100)}% (lift ${fmt(b.lift * 100)}pp) · win ${fmt(b.winRate * 100, 0)}% · ${b.hits} hits · t ${fmt(b.tStat, 1)}`,
        });
      }
    });
  };
  side(res.longs, res.longsByTicker, true);
  side(res.shorts, res.shortsByTicker, false);
  return hits;
};

// ── HARSI MTF Deciles (/harsi-optimizer › MTF Deciles) — lib/harsiDeciles
// harsiCellSeries on the view's own input (fetchTickerOHLCV, adjusted closes,
// highs / lows scaled by adjClose / close, ≥ 300 bars) + the pure evaluator in
// lib/harsiDecilesAlert. Fires where the last bar's weekly × daily cell (own
// history or fixed RSI levels) is a chosen cell — "in", or "entered" (the bar
// before sat in a different / no cell). Key: "entered" = name + cell + date (an
// event); "in" = name + mode + cell (a state, posts when newly in that cell).
const harsiDeciles: Adapter = async (spec) => {
  const [hd, al, oh] = await Promise.all([import("@/lib/harsiDeciles"), import("@/lib/harsiDecilesAlert"), import("@/lib/fetchTickerOHLCV")]);
  const cfg = al.normalizeHarsiDecilesAlert(spec);
  if ("error" in cfg) throw new Error(cfg.error);
  // Optional `metric` (docs/metric-expansion-partial-plan.md P6): the cell series on the metric
  // (carried onto price dates, no lookahead), loaded for every name in ONE batch request.
  // Absent = price, byte-identical keys and text.
  const metric = cfg.metric ?? null;
  let metricAll: Record<string, Record<string, { time: string; value: number }[]>> | null = null;
  let split: typeof import("@/lib/signalSeries").splitOntoPrice | null = null;
  if (metric) {
    const [ds, ss] = await Promise.all([import("@/lib/dataService"), import("@/lib/signalSeries")]);
    metricAll = await ds.getMetricSeriesForTickers(cfg.tickers, [metric]);
    split = ss.splitOntoPrice;
  }
  const fires = await boundedMap(cfg.tickers, async (t) => {
    try {
      const raw = await oh.fetchTickerOHLCV(t);
      const n = raw.adjCloses.length;
      if (n < 300) { noteSkipped(t); return undefined; }
      if (metric && split) {
        const pts = (Object.values(metricAll?.[t] ?? {})[0] ?? []).filter((p) => p.time.slice(0, 10) <= raw.dates[n - 1]);
        const ss = pts.length ? split(pts, raw.dates, raw.adjCloses, { metric }) : null;
        if (!ss || ss.dates.length < 300) { noteSkipped(t); return undefined; }
        const s = hd.harsiCellSeries({ ticker: t, dates: ss.dates, closes: ss.signal, highs: ss.signal, lows: ss.signal }, { minHistory: cfg.minHistory, weeklyMode: cfg.weeklyMode, axes: cfg.axes });
        const f = al.evaluateHarsiDecilesAlert(t, s, cfg);
        if (!f || !(await isRecent(f.date, "daily", 1))) return undefined;
        return f;
      }
      const highs = new Array<number>(n), lows = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        const c = raw.closes[i], ac = raw.adjCloses[i];
        const ratio = Number.isFinite(c) && c > 0 && Number.isFinite(ac) ? ac / c : 1;
        highs[i] = raw.highs[i] * ratio; lows[i] = raw.lows[i] * ratio;
      }
      const s = hd.harsiCellSeries({ ticker: t, dates: raw.dates, closes: raw.adjCloses, highs, lows }, { minHistory: cfg.minHistory, weeklyMode: cfg.weeklyMode, axes: cfg.axes });
      const f = al.evaluateHarsiDecilesAlert(t, s, cfg);
      // A series that stopped updating keeps its last cell forever: skip it.
      if (!f || !(await isRecent(f.date, "daily", 1))) return undefined;
      return f;
    } catch { noteSkipped(t); return undefined; }
  }, { concurrency: SWEEP_LANES });
  const modeTxt = cfg.mode === "own" ? "own-history" : "RSI levels";
  const mk = metric ? `${metric}|` : "";
  return fires.map((f) => ({
    key: cfg.fireOn === "entered" ? `${mk}${f.ticker}|${cfg.mode}|${f.cellLabel}|${f.date}` : `${mk}${f.ticker}|${cfg.mode}|${f.cellLabel}`,
    subject: f.ticker,
    label: `HARSI ${al.harsiAlertAxesLabel(cfg)} ${f.cellLabel} (${modeTxt})${cfg.fireOn === "entered" ? " · entered" : ""}${metric ? ` on ${metric}` : ""}`,
    direction: 0,
    date: f.date,
    detail: `${cfg.axes ? "monthly" : "weekly"} RSI ${fmt(f.wRsi, 1)} · ${cfg.axes === "mw" ? "weekly" : "daily"} RSI ${fmt(f.dRsi, 1)} · ${f.reason}${cfg.weeklyMode === "live" ? " · live week" : ""}${metric ? ` · RSIs on ${metric}` : ""}`,
  } as AlertHit));
};

// ── Auto-Trendline backtest (/auto-trendline-backtest) — lib/autoTrendlineEngine:
// the page's per-name scan; rows passing the saved column filters (if any)
// whose last cross is within `firingBars`. Key = subject + n + kind + date.
const autoTrendline: Adapter = async (spec) => {
  const [eng, gd, cfm] = await Promise.all([import("@/lib/autoTrendlineEngine"), import("@/lib/fetchGlobalDates"), import("@/lib/columnFilters")]);
  const items = spec.tickers as any[];
  const globalDates: string[] = items.some((t) => t.pairA && t.pairB) ? await gd.fetchGlobalDates().catch(() => []) : [];
  // Optional `metric` (M5): trendlines on the metric, forward returns on price. Absent = price.
  const metric = metricOfSpec(spec);
  const settings = metric ? { ...spec.settings, inputSelection: withSpecMetric(spec.settings?.inputSelection, metric) } : spec.settings;
  // A universe run on a metric (P7) batch-loads it once, like the page.
  if (metric && settings?.scopeMode === "universe") {
    const ss = await import("@/lib/signalSeries");
    await ss.primeSignalMetric(items.filter((t) => !(t.pairA && t.pairB) && !String(t.ticker).toUpperCase().startsWith("BASKET:")).map((t) => t.ticker), metric);
  }
  let rows: any[] = (await boundedMap(items, async (t) => {
    const r = await eng.atlScanItem(t, settings, { globalDates, baskets: spec.baskets ?? [] }).catch(() => null);
    return r && "rows" in r ? (r.rows as any[]) : undefined;
  })).flat();
  if (spec.colFilters) rows = cfm.applyColumnFilterState(rows, eng.atlColumns(spec.primaryHorizon), spec.colFilters);
  const h = spec.primaryHorizon as string;
  return rows.filter((r) => r.barsSinceLast <= spec.firingBars).map((r) => {
    const subject = r.pairA && r.pairB ? `${r.pairA}/${r.pairB}` : r.ticker;
    return {
      key: `${metric ? `${metric}|` : ""}${subject}|${r.n}|${r.kind}|${r.lastSignalDate}`,
      subject,
      label: `${arrow(r.direction === "short" ? "down" : "up")} ${String(r.kind).replace(/_/g, " ")} (n=${r.n})${metric ? ` on ${metric}` : ""}`,
      direction: r.direction === "short" ? -1 : 1,
      date: r.lastSignalDate || undefined,
      detail: `${r.barsSinceLast === 0 ? "on the latest bar" : `${r.barsSinceLast} bars ago`} · ${h} hit ${fmt(r.hitRate[h] * 100, 0)}% · avg ${fmt(r.avgReturn[h] * 100)}% · ${r.count} crosses`,
    } as AlertHit;
  });
};

// ── Ranking (/ranking, tickers mode) — lib/rankingEngine: the page's composite
// (direction/weight-adjusted mean of cross-sectional z over the FULL roster),
// ranked within the alert's names. Key = name + top/bottom.
const ranking: Adapter = async (spec) => {
  const [eng, ds] = await Promise.all([import("@/lib/rankingEngine"), import("@/lib/dataService")]);
  const raw = await ds.getMultiMetricForAllTickers(spec.metrics, undefined, spec.avgDays);
  const z = eng.crossSectionalZ(raw as any[], spec.metrics);
  const want = new Set(spec.tickers as string[]);
  const scored = (raw as any[])
    .map((r, i) => ({ ticker: r.ticker, values: r.values, c: eng.compositeZAt(z, i, spec.metrics, spec.weights ?? {}, spec.dirs ?? {}) }))
    .filter((r) => want.has(r.ticker) && (spec.metrics as string[]).some((m) => r.values[m] !== null) && r.c !== null)
    .sort((a, b) => (b.c as number) - (a.c as number));
  const n = scored.length, k = spec.topN as number;
  const hits: AlertHit[] = [];
  scored.forEach((r, i) => {
    const end = i < k ? "top" : i >= n - k ? "bottom" : null;
    if (!end) return;
    hits.push({
      key: `${r.ticker}|${end}`,
      subject: r.ticker,
      label: `${arrow(end === "top" ? "up" : "down")} #${i + 1} of ${n} on the composite (${end} ${k})`,
      direction: end === "top" ? 1 : -1,
      detail: `composite z ${fmt(r.c)} · ${(spec.metrics as string[]).map((m) => `${m} ${fmt(r.values[m])}`).join(" · ")}`,
    });
  });
  return hits;
};

// ── Heatmap Conviction (/heatmap, metrics view) — lib/heatmapEngine: the page's
// rows + enrichment over the full roster (peer groups / history), ranked by
// Conviction (+ = cheap) within the alert's names. Key = name + cheap/rich.
const heatmapConviction: Adapter = async (spec) => {
  const eng = await import("@/lib/heatmapEngine");
  const mc = await import("@/lib/metricCategories");
  const [snapshot, trailing] = await Promise.all([eng.fetchHeatmapSnapshot(), eng.fetchHeatmapTrailing(spec.trailingDays)]);
  const columns = eng.ALL_COLUMNS.filter((c) => !mc.isMetricUnavailable(c.metric));
  const rows = eng.enrichHeatmapRows(eng.buildHeatmapRows(snapshot as any[]), {
    columns, reference: spec.reference, trailingMap: eng.buildTrailingMap(trailing), groupBy: spec.groupBy, peerScope: spec.peerScope, asOfIdx: null,
  });
  const want = new Set(spec.tickers as string[]);
  const ranked = rows.filter((r) => want.has(r.ticker) && r.conviction != null).sort((a, b) => (b.conviction as number) - (a.conviction as number));
  const n = ranked.length, k = spec.topN as number;
  const hits: AlertHit[] = [];
  ranked.forEach((r, i) => {
    const end = i < k ? "cheap" : i >= n - k ? "rich" : null;
    if (!end) return;
    hits.push({
      key: `${r.ticker}|${end}`,
      subject: r.ticker,
      label: `${arrow(end === "cheap" ? "up" : "down")} ${end === "cheap" ? `#${i + 1} cheapest` : `#${n - i} richest`} of ${n} on Conviction`,
      direction: end === "cheap" ? 1 : -1,
      detail: `conviction ${fmt(r.conviction)} · strongest |z| ${fmt(r.maxAbsZ, 1)} · ${r.subindustry}`,
    });
  });
  return hits;
};

// ── Re-Rate + Residence (/val-rerate, single mode) — lib/rerateEngine: the
// page's cell per name × metric; fires when richness (100 = expensive vs own
// history) reaches the rich / cheap tail. Key = name + metric + band.
const valRerate: Adapter = async (spec) => {
  const [eng, vr, ds] = await Promise.all([import("@/lib/rerateEngine"), import("@/lib/valuationRerate"), import("@/lib/dataService")]);
  const axis = await ds.getDates().catch(() => [] as string[]);
  const hits: AlertHit[] = [];
  for (const meta of spec.names as any[]) {
    const close = await ds.getMetricSeries(meta.ticker, "close").catch(() => []);
    for (const mk of spec.metricKeys as string[]) {
      const m = vr.getRerateMetric(mk);
      const series = await ds.getMetricSeries(meta.ticker, mk).catch(() => []);
      const cell = eng.computeRerateCell(meta, series as any, close as any, m, axis, spec.settings);
      const rich = eng.rerateCellRich(cell ?? undefined, m);
      if (!Number.isFinite(rich)) continue;
      const band = rich >= spec.hi ? "rich" : rich <= spec.lo ? "cheap" : null;
      if (!band) continue;
      hits.push({
        key: `${meta.ticker}|${mk}|${band}`,
        subject: meta.ticker,
        label: `${arrow(band === "cheap" ? "up" : "down")} ${mk} ${band} vs own history (rich ${fmt(rich, 0)})`,
        direction: band === "cheap" ? 1 : -1,
        detail: cell?.rr ? `now ${fmt(cell.rr.m0)} · z ${fmt(cell.rr.nowZ)} · ${fmt(cell.rr.toMedian, 0)}% move to median` : undefined,
      });
    }
  }
  return hits;
};

// ── The alert Scanner (/stock-alerts/scanner) — viz/scan-alerts runSavedScan: the page's own RunScan batches
// against the alert price database (docs/scan-to-alerts-plan.md). A hit = a stock or pair that passes; key =
// the name, so it posts when it newly passes. Filters & portfolio and a portfolio's pairs are read again here.
const alertScanner: Adapter = async (spec) => {
  const sa = await import("@/stock-alerts/viz/scan-alerts");
  const { runScan } = await import("@/stock-alerts/actions/scanner-actions");
  let portfolios: Promise<any[]> | null = null;
  const portfolio = async (id: string) => {
    portfolios ??= import("@/stock-alerts/actions/portfolio-actions").then((m) => m.listPortfolios() as Promise<any[]>);
    const p = (await portfolios).find((x) => x?.portfolioId === id);
    if (!p) throw new Error(`the list this scan used no longer exists`);
    return p;
  };
  const { hits, scanned, stopped } = await sa.runSavedScan(spec, {
    runScan: runScan as any,
    filteredSymbols: async (filters, portfolioId) => {
      const [{ getFullStockMetadata }, { applyStockDatabaseFilters }] = await Promise.all([
        import("@/stock-alerts/actions/stock-database-actions"),
        import("@/stock-alerts/app/database/stock/_components/types"),
      ]);
      const meta = await getFullStockMetadata();
      if ("error" in meta) throw new Error(`the stock list couldn't be read: ${meta.error}`);
      let rows = applyStockDatabaseFilters(meta.data, filters as any);
      if (portfolioId && portfolioId !== "All") {
        const set = new Set<string>((await portfolio(portfolioId)).tickers ?? []);
        rows = rows.filter((r) => set.has(r.symbol));
      }
      return rows.map((r) => r.symbol);
    },
    portfolioPairs: async (id) => ((await portfolio(id)).pairs ?? []).map((x: any) => ({ ticker1: x.ticker1, ticker2: x.ticker2 })),
    isCancelled: () => budgetLeftMs() <= 0,
  });
  if (stopped) noteRun(`ran out of time after ${scanned.toLocaleString()} names; the rest weren't scanned`);
  return hits.map((h) => ({
    key: sa.hitSubject(h),
    subject: sa.hitSubject(h),
    label: "passes the scan",
    direction: 0 as const,
    date: h.matchDate ? h.matchDate.slice(0, 10) : undefined,
    detail: h.conditionValues || undefined,
  }));
};

export const ADAPTERS: Record<string, Adapter> = {
  "alert-scanner": alertScanner,
  "val-rerate": valRerate,
  "heatmap-conviction": heatmapConviction,
  "ranking": ranking,
  "auto-trendline": autoTrendline,
  "range-bands": rangeBands,
  "harsi-deciles": harsiDeciles,
  "universal-screener": universalScreener,
  "fundamentals-print": fundamentalsPrint,
  "setups-screener": setupsScreener,
  "pd-screener": pdScreener,
  "ratings": ratings,
  "short-interest": shortInterest,
  "gap-fill": gapFill,
  "pair-screener": pairScreener,
  "signal-scanner": signalScanner,
  "analogs": analogSetup,
  "stock-screener": stockScreener,
  "mtf-setups": mtfSetups,
  "seasonal-upcoming": seasonalUpcoming,
  "corr-dislocation": corrDislocation,
  "pair-rank": pairRank,
  "fib-levels": fibLevels,
  "trend-template": trendTemplate,
  "macro-sensitivity": macroSensitivity,
  "dual-ma-signal": dualMaSignal,
  "momentum-signal": momentumSignal,
  "combo-signal": comboSignal,
  "zscore-signal": zscoreSignal,
  "roc-signal": rocSignal,
  "tva-signal": tvaSignal,
  "harsi-signal": harsiSignal,
  "slow-stoch-signal": slowStochSignal,
  "oscillators-signal": oscillatorsSignal,
  "rsi-regime-signal": rsiRegimeSignal,
  "ma-cross-signal": maCrossSignal,
  "levels-breakouts": levelsBreakouts,
  "attribution-screener": attributionScreener,
  "pattern-screener": patternScreener,
  "ma-slope": maSlope,
  "wall-scan": wallScan,
  "earnings-reaction": earningsReaction,
  "macro-regime-flip": macroRegimeFlip,
};

// Runner robustness tests only (never in a normal deploy): ALERTS_TEST_ADAPTERS=1.
if (typeof process !== "undefined" && process.env?.ALERTS_TEST_ADAPTERS === "1") {
  ADAPTERS["test-ok"] = async () => [{ key: "ok", subject: "TEST", label: "ok" }];
  ADAPTERS["test-throw"] = async () => { throw new Error("test adapter threw"); };
  ADAPTERS["test-hang"] = () => new Promise<AlertHit[]>(() => {});
  ADAPTERS["test-busy-hang"] = () => new Promise<AlertHit[]>(() => { setInterval(() => {}, 1000); });
  ADAPTERS["test-oom"] = async () => { const hog: number[][] = []; for (;;) hog.push(new Array(1e6).fill(Math.random())); };
}
