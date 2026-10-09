// Screen adapters for nightly alerts: spec → hits. Each adapter calls the
// same engine module its screen page calls (imported from the client via
// "@/lib/…"), fed by the client's own loaders (see worker.ts). Runs only
// inside the alert worker thread.
import type { AlertHit, AlertUniverse } from "@shared/alerts";

export type Adapter = (spec: any) => Promise<AlertHit[]>;

/** The spec's frozen name list, or a basket's live membership. */
async function resolveTargets(targets: string[] | undefined, universe: AlertUniverse | undefined): Promise<string[]> {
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

const arrow = (d: "up" | "down") => (d === "up" ? "▲" : "▼");
const fmt = (v: number | null | undefined, digits = 2) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(digits));

// ── MA Slope Inflections (/ma-slope) — page: pages/MaSlope.tsx runScan ──
// A hit = a FRESH inflection (within freshBars) on the scan's best config.
// Identity ignores which config won (auto mode can switch configs between
// runs): ticker + event kind + direction + event date.
const maSlope: Adapter = async (spec) => {
  const { runUniverseScan } = await import("@/lib/maSlopeSweep");
  const tickers = await resolveTargets(spec.targets, spec.universe);
  const rows = await runUniverseScan({
    tickers,
    freq: spec.freq,
    mode: spec.mode,
    freshBars: spec.freshBars,
    primaryHorizonBars: spec.primaryHorizonBars,
    minEvents: spec.minEvents,
    holdoutFrac: spec.holdoutFrac,
  });
  const hits: AlertHit[] = [];
  for (const r of rows) {
    const b = r.status === "ok" ? r.best : null;
    if (!r.fresh || !b?.lastEvent) continue;
    const ev = b.lastEvent;
    if (!(await isRecent(ev.dailyDate, spec.freq, spec.freshBars))) continue;
    hits.push({
      key: `${r.ticker}|${ev.kind}|${ev.direction}|${ev.dailyDate}`,
      subject: r.ticker,
      label: `${arrow(ev.direction)} ${ev.kind === "slope" ? "slope flip" : "curvature flip"} · ${b.maType.toUpperCase()} ${b.period}`,
      direction: ev.direction === "up" ? 1 : -1,
      date: ev.dailyDate,
      detail: `${b.side} edge ${fmt(b.edge)}pp · t ${fmt(b.tStat, 1)} · ${b.side === "up" ? b.nUp : b.nDown} events`,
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
  const metas = await ds.getTickers();
  const tickers = walls.resolveWallTickers(wall, baskets, metas, new Set(excluded.map((t: string) => t.toUpperCase())));
  const pairOpt = walls.wallPairOpt(wall, baskets);
  const kinds: Record<string, boolean> = spec.kinds ?? {};
  const dir: "all" | "bull" | "bear" = spec.dir ?? "all";
  const hits: AlertHit[] = [];
  for (const tk of tickers) {
    const metric = spec.seriesMode === "close" ? "close" : walls.effectiveTileTemplate(wall, tk).metrics[0];
    let pts: { time: string; value: number }[];
    try { pts = await loadWallSeries(tk, metric, pairOpt); } catch { continue; }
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
  }
  return hits;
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
  const hits: AlertHit[] = [];
  for (const item of spec.items as { key: string; label: string; source: any }[]) {
    let source = item.source;
    if (source?.kind === "basket" && source.basket?.id) {
      const live = baskets.find((b: any) => b.id === source.basket.id);
      if (live) source = { kind: "basket", basket: { ...source.basket, tickers: live.tickers ?? [], weighting: live.weighting, rebalance: live.rebalance } };
    }
    let loaded;
    try { loaded = await eng.loadPatternItem(source); } catch { continue; }
    const res = eng.scanPatternItem(item.key, item.label, loaded, config, patternOpts, channelOpts);
    if (res.status !== "ok") continue;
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
        detail: `conf ${Math.round(h.confidence * 100)}% · R² ${h.r2.toFixed(2)}${h.touches ? ` · ${h.touches} touches` : ""} · since ${h.startTime}`,
      });
    }
  }
  return hits;
};

// ── Attribution Screener (/attribution-screener) — the page's own loader
// (lib/attribution loadBasisAligned) + engine (createAttrEngine().screen).
// The screen is a STATE per name, not an event: a hit = a name that ENTERED
// a state within `enterDays` bars (optionally only the condition's states /
// matching its value clauses). Identity = ticker + state + entry date.
const attributionScreener: Adapter = async (spec) => {
  const [{ loadBasisAligned }, { createAttrEngine }, ds, { ATTR_STATE_LABELS }] = await Promise.all([
    import("@/lib/attribution"), import("@/lib/attributionScreen"), import("@/lib/dataService"), import("@/lib/attributionBacktest"),
  ]);
  const tickers = await resolveTargets(spec.targets, spec.universe);
  const metas = await ds.getTickers();
  const groupOf = new Map(metas.map((m: any) => [m.ticker, (m?.[spec.groupField] as string) || "—"]));
  const inputs: any[] = [];
  for (const t of tickers) {
    try {
      const res = await loadBasisAligned(t, spec.basisMode, spec.basisPeriod);
      if (res && res.aligned.dates.length > spec.windowDays + 20) inputs.push({ ticker: t, group: groupOf.get(t) ?? "—", basis: `${res.basis} ${spec.basisPeriod}`, ...res.aligned });
    } catch { /* skipped, as on the page */ }
  }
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
  const hits: AlertHit[] = [];
  for (const item of spec.items as { ticker: string; name?: string; pairA?: string; pairB?: string }[]) {
    const r = await scanLevelsItem(item, { ...p, includeCurrent: false, dateRange }, { globalDates, baskets });
    for (const x of r.crossRows) {
      if (x.status !== "broke" && x.status !== "failed") continue;
      if (!x.crossDate || !(await isRecent(x.crossDate, p.timeframe === "weekly" ? "weekly" : p.timeframe === "monthly" ? "monthly" : "daily", p.lookback))) continue;
      const dir = x.direction === "up" ? 1 : x.direction === "down" ? -1 : 0;
      hits.push({
        key: `${item.ticker}|${x.kind}|${x.subtype}|${x.direction}|${x.crossDate}`,
        subject: item.pairA && item.pairB ? `${item.pairA}/${item.pairB}` : item.ticker,
        label: `${dir > 0 ? "▲" : dir < 0 ? "▼" : "•"} ${x.status === "failed" ? "failed " : ""}${x.subtype}${x.kind === "breakout" || x.kind === "pattern" ? "" : " break"}`,
        direction: dir as 1 | -1 | 0,
        date: x.crossDate,
        detail: `level ${Number.isFinite(x.levelValueAtCross) ? x.levelValueAtCross.toFixed(2) : "–"} · now ${(x.distancePct * 100).toFixed(1)}% away · score ${x.score.toFixed(2)}${x.volRatio != null ? ` · vol ${x.volRatio.toFixed(1)}×` : ""}`,
      });
    }
  }
  return hits;
};

// ── MA Crossover optimizer "Screen this config" (/ma-crossover) —
// lib/maCrossEngine runMaCrossItem (the page's own per-name run) + runMaSweep,
// then the pinned config's current signal, read exactly as the screen panel
// reads it (direction + "firing now" freshness, its firing filter). Identity =
// name + config + direction: a signal that keeps firing alerts once.
const maCrossSignal: Adapter = async (spec) => {
  const [eng, { runMaSweep }, ds, fr] = await Promise.all([
    import("@/lib/maCrossEngine"), import("@/lib/maSweep"), import("@/lib/dataService"), import("@/lib/forwardReturns"),
  ]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: spec.datePreset && spec.datePreset !== "custom" ? fr.createDateRangeFromPreset(spec.datePreset) : spec.settings.dateRange };
  const { label, side, signalType } = spec.screen;
  const wantDir = side === "long" ? "buy" : "short";
  const freshKnown = eng.hasFreshInfo(signalType);
  const firing: "all" | "fresh" | "state" = spec.firingFilter ?? "fresh";
  const hits: AlertHit[] = [];
  for (const meta of spec.list as any[]) {
    const slot = await eng.runMaCrossItem(meta, settings, { dates, combinedBasket: spec.combinedBasket ?? null, sweep: async (p) => runMaSweep(p) });
    const sig: string | null = slot?.currentSignalByConfig?.[label] ?? null;
    if (!sig) continue;
    const dir = eng.maSignalDirection(sig);
    const fresh = freshKnown ? eng.isFreshSignal(sig) : true;
    if (firing !== "all" && !(dir === wantDir && (firing === "state" || fresh))) continue;
    if (firing === "all" && dir === "neutral") continue;
    hits.push({
      key: `${meta.ticker}|${label}|${dir}`,
      subject: meta.pairA && meta.pairB ? `${meta.pairA}/${meta.pairB}` : meta.ticker,
      label: `${dir === "buy" ? "▲" : "▼"} ${sig}`,
      direction: dir === "buy" ? 1 : -1,
      detail: `${label}${slot?.currentDetailByConfig?.[label] ? ` · ${slot.currentDetailByConfig[label]}` : ""}`,
    });
  }
  return hits;
};

// ── RSI Regime optimizer "Screen this config" (/rsi-regime) — lib/rsiRegimeEngine
// runRsiRegimeItem without a sweep: the page's own series prep + its exact-
// config firing pass, filtered as the page filters ("today" / within N bars).
// Identity = name + config + last-fired date.
const rsiRegimeSignal: Adapter = async (spec) => {
  const [eng, ds, fr] = await Promise.all([import("@/lib/rsiRegimeEngine"), import("@/lib/dataService"), import("@/lib/forwardReturns")]);
  const dates = await ds.getDates();
  const settings = { ...spec.settings, dateRange: spec.datePreset && spec.datePreset !== "custom" ? fr.createDateRangeFromPreset(spec.datePreset) : spec.settings.dateRange };
  const hits: AlertHit[] = [];
  for (const t of spec.tickers as any[]) {
    const r = await eng.runRsiRegimeItem(t, settings, spec.screen, { dates, combinedBasket: spec.combinedBasket ?? null });
    const info = r?.firing ?? undefined;
    if (!info || !eng.firingMatches(info, false, spec.firingFilter, spec.firingBars)) continue;
    const last = info.signals[info.signals.length - 1];
    hits.push({
      key: `${t.ticker}|${spec.screen.label}|${info.lastDate}`,
      subject: t.pairA && t.pairB ? `${t.pairA}/${t.pairB}` : t.ticker,
      label: `${last?.direction === "down" ? "▼" : "▲"} ${spec.screen.label}`,
      direction: last?.direction === "down" ? -1 : 1,
      date: info.lastDate ?? undefined,
      detail: `fired ${info.barsAgo === 0 ? "on the latest bar" : `${info.barsAgo} bar${info.barsAgo === 1 ? "" : "s"} ago`}`,
    });
  }
  return hits;
};

export const ADAPTERS: Record<string, Adapter> = {
  "rsi-regime-signal": rsiRegimeSignal,
  "ma-cross-signal": maCrossSignal,
  "levels-breakouts": levelsBreakouts,
  "attribution-screener": attributionScreener,
  "pattern-screener": patternScreener,
  "ma-slope": maSlope,
  "wall-scan": wallScan,
};
