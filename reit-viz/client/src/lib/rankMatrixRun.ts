// Rank Matrix runner: loads each name's prices ONCE, then runs the seven rankings at
// their defaults in their own workers, in parallel. Each adapter returns an RMColumn
// (oriented value per name + the ranking's own Validate t where it comes for free).
// Main-thread orchestration only; the heavy work stays in the existing workers.
import { createSweepPool, type SweepPool } from "@/lib/sweepPool";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import type { RMColKey, RMColumn, RMCell } from "@/lib/rankMatrix";
import { computeStrength, scoreGroup, validateStrength, COMPONENTS, type StrTicker, type StrBars } from "@/lib/strengthRank";
import { computeLevelTicker, type LRBars } from "@/lib/levelRankRun";
import { LR_DEFAULTS, scoreOf as levelScore, validateLevels, type LRTicker } from "@/lib/levelRank";
import { PR_DEFAULTS, validatePcaResid, type PRDate } from "@/lib/pcaResidRank";
import { loadPrintEvents } from "@/lib/earningsReaction";
import { fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { EM_COMPONENTS, EM_DEFAULTS, computeEarningsMomentum, scoreEM, validateEM, type EMTicker } from "@/lib/earningsMomentum";
import { buildSingleBundle } from "@/lib/universalSweep";
import { computeTicker, srSignalIds } from "@/lib/signalRankRun";
import { SR_DEFAULTS, srScore, validateSignalRank, type SRTicker } from "@/lib/signalRank";
import { rankSeasonal, rankSeasonalMany, packBars, type SRInput } from "@/lib/seasonalRankRun";
import { SR_DEFAULTS as SEASONAL_DEFAULTS } from "@shared/seasonalRank";
import { rankName, rankableConditions, scoreOf as analogScore, type AnalogRankRow, type RankName } from "@/lib/analogRank";
import { monthEndIdx } from "@/lib/signalRank";
import { THIN_N, type AnalogCondition } from "@/lib/analogEngine";
import { MEASURE_BY_ID, defaultParams } from "@/lib/analogMeasures";
import type { OhlcBar } from "@/lib/indicators";

export interface RMName { ticker: string; inWorkbook: boolean; group: string }
export interface RMOhlc { dates: string[]; opens: number[]; highs: number[]; lows: number[]; closes: number[]; adj: number[] }
export type RMProgress = (k: RMColKey | "prices", done: number, total: number) => void;

const H = 21, YEARS = 5;
const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
const POOL = Math.max(2, Math.floor(cores / 3));
const ok = (a: number[] | undefined, n: number) => !!a && a.length === n && a.some((x) => Number.isFinite(x) && x > 0);

/** One price load per name, shared by every price-based column. */
export async function loadOhlc(names: RMName[], onProgress: RMProgress, cancelled: () => boolean): Promise<Map<string, RMOhlc>> {
  const out = new Map<string, RMOhlc>(); let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(6, names.length) }, async () => {
    while (next < names.length && !cancelled()) {
      const t = names[next++].ticker;
      try {
        const r = await fetchTickerOHLCV(t); const n = r.dates.length;
        if (n >= 300) {
          const closes = ok(r.closes, n) ? r.closes : r.adjCloses, adj = ok(r.adjCloses, n) ? r.adjCloses : closes;
          out.set(t, { dates: r.dates, closes, adj, opens: ok(r.opens, n) ? r.opens : closes, highs: ok(r.highs, n) ? r.highs : closes, lows: ok(r.lows, n) ? r.lows : closes });
        }
      } catch { /* missing */ }
      onProgress("prices", ++done, names.length);
    }
  }));
  return out;
}

const fmt = (v: number | null | undefined, d = 1, pct = false) => (v == null || !Number.isFinite(v) ? "—" : `${pct && v >= 0 ? "+" : ""}${v.toFixed(d)}${pct ? "%" : ""}`);

/** Fan a per-name task over a worker pool. */
async function perName<T>(pool: SweepPool, items: string[], task: (t: string) => { msg: any; inline: () => Promise<T | null> } | null, k: RMColKey, onProgress: RMProgress, cancelled: () => boolean): Promise<Map<string, T>> {
  const out = new Map<string, T>(); let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 2), items.length) }, async () => {
    while (next < items.length && !cancelled()) {
      const t = items[next++];
      try { const x = task(t); const r = x ? await pool.run<T>(x.msg, x.inline) : null; if (r) out.set(t, r); } catch { /* missing */ }
      onProgress(k, ++done, items.length);
    }
  }));
  return out;
}

export async function colStrength(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/strengthRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  try {
    const bars = (t: string): StrBars => { const o = px.get(t)!; const k = (i: number) => (o.closes[i] > 0 ? o.adj[i] / o.closes[i] : 1); return { ticker: t, dates: o.dates, closes: o.adj, highs: o.highs.map((v, i) => v * k(i)), lows: o.lows.map((v, i) => v * k(i)) }; };
    const res = await perName<StrTicker>(pool, [...px.keys()], (t) => { const b = bars(t); return { msg: { type: "run", payload: { bars: b, h: H, years: YEARS } }, inline: async () => computeStrength(b, H, YEARS) }; }, "strength", onProgress, cancelled);
    const rows = [...res.values()], all = COMPONENTS.map((c) => c.k);
    const sc = scoreGroup(rows.map((r) => r.now), all);
    const cells = new Map<string, RMCell>();
    sc.forEach((s, i) => { if (s.score != null) cells.set(rows[i].ticker, { v: s.score, text: `score ${s.score.toFixed(0)} · TT ${rows[i].now.ttD ?? "—"}/7 · ${rows[i].now.mtf ?? "—"}/3 timeframes up` }); });
    const t = validateStrength(rows, all, H).tests.find((x) => x.k === "score")?.t ?? null;
    const byYm = new Map<string, Array<{ name: string; p: StrTicker["now"] }>>();
    for (const r of rows) for (const p of r.months) (byYm.get(p.ym) ?? byYm.set(p.ym, []).get(p.ym)!).push({ name: r.ticker, p });
    const hist = new Map<string, Map<string, number>>();
    for (const [ym, list] of byYm) { const g = scoreGroup(list.map((x) => x.p), all); const m = new Map<string, number>(); g.forEach((x, i) => { if (x.score != null) m.set(list[i].name, x.score); }); hist.set(ym, m); }
    return { k: "strength", cells, t, tNote: `composite IC @${H}d, ${YEARS}y`, missing: px.size - cells.size, hist };
  } finally { pool.terminate(); }
}

export async function colLevel(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/levelRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  try {
    const bars = (t: string): LRBars => { const o = px.get(t)!; return { ticker: t, dates: o.dates, opens: o.opens, highs: o.highs, lows: o.lows, closes: o.closes, adj: o.adj }; };
    const res = await perName<LRTicker>(pool, [...px.keys()], (t) => { const b = bars(t); return { msg: { type: "run", payload: { bars: b, cfg: LR_DEFAULTS } }, inline: async () => computeLevelTicker(b, LR_DEFAULTS) }; }, "level", onProgress, cancelled);
    const cells = new Map<string, RMCell>();
    for (const r of res.values()) {
      const v = levelScore(r.now, "supProx"); const s = r.now.sup;
      if (v != null && s) cells.set(r.ticker, { v, text: `support ${s.distAtr.toFixed(2)} ATR below (${s.distPct.toFixed(1)}%)${r.now.res ? ` · resistance ${r.now.res.distAtr.toFixed(2)} ATR above` : ""}` });
    }
    const t = validateLevels([...res.values()], LR_DEFAULTS.h, LR_DEFAULTS.confluenceAtr).tests.find((x) => x.k === "supProx")?.t ?? null;
    const hist = new Map<string, Map<string, number>>();
    for (const r of res.values()) for (const p of r.months) { const v = levelScore(p, "supProx"); if (v != null) (hist.get(p.ym) ?? hist.set(p.ym, new Map()).get(p.ym)!).set(r.ticker, v); }
    return { k: "level", cells, t, tNote: `near-support IC @${LR_DEFAULTS.h}d`, missing: px.size - cells.size, hist };
  } finally { pool.terminate(); }
}

export async function colPca(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const series = [...px].filter(([, o]) => o.dates.length > PR_DEFAULTS.W + PR_DEFAULTS.L).map(([ticker, o]) => ({ ticker, dates: o.dates, closes: o.adj }));
  const out = await new Promise<{ now: PRDate | null; months: PRDate[] }>((resolve, reject) => {
    const w = new Worker(new URL("../workers/pcaResidRank.worker.ts", import.meta.url), { type: "module" });
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("pca", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "run", series, cfg: PR_DEFAULTS });
  });
  const cells = new Map<string, RMCell>();
  for (const r of out.now?.rows ?? []) {
    if (r.s == null || r.halfLife == null || r.halfLife > PR_DEFAULTS.maxHalfLife) continue;
    cells.set(r.ticker, { v: -r.s, text: `s ${r.s.toFixed(2)} (${r.s >= PR_DEFAULTS.sEntry ? "rich" : r.s <= -PR_DEFAULTS.sEntry ? "cheap" : "inside ±" + PR_DEFAULTS.sEntry}) · half-life ${r.halfLife.toFixed(1)}d · idio ${fmt(r.resid, 1, true)}` });
  }
  const v = validatePcaResid(out.months, PR_DEFAULTS);
  const hist = new Map<string, Map<string, number>>();
  for (const d of out.months) { const m = new Map<string, number>(); for (const r of d.rows) if (r.s != null && r.halfLife != null && r.halfLife <= PR_DEFAULTS.maxHalfLife) m.set(r.ticker, -r.s); hist.set(d.ym, m); }
  return { k: "pca", cells, t: v.icRes.t, tNote: `residual IC @${PR_DEFAULTS.h}d, ${PR_DEFAULTS.years}y`, missing: px.size - cells.size, hist };
}

export async function colSeasonal(px: Map<string, RMOhlc>, groupOf: Map<string, string>, onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const names = [...px.keys()];
  const ids = new Map<string, number>();
  const groups = names.map((t) => { const g = groupOf.get(t) ?? ""; if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
  const input: SRInput = {
    names, bars: names.map((t) => { const o = px.get(t)!; return o.dates.map((date, i) => ({ date, close: o.adj[i] })).filter((b) => b.close > 0); }),
    groups, opts: { ...SEASONAL_DEFAULTS, horizonDays: 30 }, peers: true, minPeers: 3, calendarOnly: true,
  };
  onProgress("seasonal", 0, 1);
  const res = await new Promise<ReturnType<typeof rankSeasonal>>((resolve, reject) => {
    if (cancelled()) { reject(new Error("cancelled")); return; }
    let w: Worker;
    try { w = new Worker(new URL("../workers/seasonalRank.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(rankSeasonal(input)); return; }
    w.onmessage = (e) => { const m = e.data; if (m.type === "stage") return; w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rank", payload: { input: { ...input, bars: input.bars.map(packBars) } } });
  });
  onProgress("seasonal", 1, 1);
  const cells = new Map<string, RMCell>();
  for (const r of res.rows) if (r.score != null) cells.set(r.name, { v: r.score, text: `score ${r.score.toFixed(2)} · next month ${fmt(r.raw.mean, 2, true)} own, ${fmt(r.adj.mean, 2, true)} vs peers/calendar` });
  return { k: "seasonal", cells, t: null, tNote: "run Validate on the Seasonality page", missing: px.size - cells.size };
}

const defaultAnalogConditions = (): AnalogCondition[] => ["rsi", "madist"].map((id, i) => {
  const m = MEASURE_BY_ID.get(id)!;
  return { id: `${id}-rm-${i}`, measure: m.id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any" as const };
});

export async function colAnalogs(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const conditions = rankableConditions(defaultAnalogConditions());
  const names: RankName[] = [...px].map(([t, o]) => ({ id: t, label: t, bars: o.dates.map((time, i): OhlcBar => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] })), prices: o.adj }));
  const out = await new Promise<{ rows: AnalogRankRow[] }>((resolve, reject) => {
    let w: Worker;
    const inline = () => ({ rows: names.map((n) => rankName(n, conditions, [H], 3)).filter((r): r is AnalogRankRow => !!r) });
    try { w = new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(inline()); return; }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("analogs", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rank", names, missing: [], conditions, horizons: [H], gap: 3 });
  });
  const cells = new Map<string, RMCell>();
  for (const r of out.rows) {
    const v = analogScore(r, 0, "vsNormal", THIN_N), h = r.horizons[0];
    if (v != null && h) cells.set(r.label, { v, text: `${fmt(h.vsNormal, 2, true)} vs normal over ${H}d after ${h.n} past matches (median ${fmt(h.median, 2, true)}, hit ${fmt(h.hit, 0)}%)` });
  }
  return { k: "analogs", cells, t: null, tNote: "RSI + MA-distance analogs; run Validate on the Analogs page", missing: px.size - cells.size };
}

export async function colEarnings(names: RMName[], onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const wb = names.filter((n) => n.inWorkbook).map((n) => n.ticker);
  const rows: EMTicker[] = []; let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(6, wb.length) }, async () => {
    while (next < wb.length && !cancelled()) {
      const t = wb[next++];
      try {
        const [lp, gd] = await Promise.all([loadPrintEvents(t), fetchGuidanceIssuePts(t).catch(() => null)]);
        const r = lp && lp.events.length ? computeEarningsMomentum({
          ticker: t, dates: lp.dates, closes: lp.closes, guidance: gd ?? [],
          prints: lp.events.map((e) => ({ reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reactionRet: e.reactionRet, surprisePct: e.surprisePct, surpriseBars: e.surpriseBars })),
        }, EM_DEFAULTS) : null;
        if (r) rows.push(r);
      } catch { /* missing */ }
      onProgress("earnings", ++done, wb.length);
    }
  }));
  const all = EM_COMPONENTS.map((c) => c.k);
  const sc = scoreEM(rows.map((r) => r.now), all);
  const cells = new Map<string, RMCell>();
  sc.forEach((s, i) => { if (s.score != null) cells.set(rows[i].ticker, { v: s.score, text: `score ${s.score.toFixed(0)} · print ${s.p.printDate} · reaction ${fmt(s.p.reaction, 1, true)} · surprise ${fmt(s.p.surprise, 2, true)} · drift ${fmt(s.p.drift, 1, true)}` }); });
  const t = validateEM(rows, all, EM_DEFAULTS.h).tests.find((x) => x.k === "score")?.t ?? null;
  const byYm = new Map<string, Array<{ name: string; p: EMTicker["now"] }>>();
  for (const r of rows) for (const p of r.months) (byYm.get(p.ym) ?? byYm.set(p.ym, []).get(p.ym)!).push({ name: r.ticker, p });
  const hist = new Map<string, Map<string, number>>();
  for (const [ym, list] of byYm) { const g = scoreEM(list.map((x) => x.p), all); const m = new Map<string, number>(); g.forEach((x, i) => { if (x.score != null) m.set(list[i].name, x.score); }); hist.set(ym, m); }
  return { k: "earnings", cells, t, hist, tNote: `composite IC @${EM_DEFAULTS.h}d, ${EM_DEFAULTS.years}y (workbook names only)`, missing: names.length - cells.size };
}

export async function colSignal(names: RMName[], onProgress: RMProgress, cancelled: () => boolean): Promise<RMColumn> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/signalRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  const ids = srSignalIds(true);
  try {
    const rows: SRTicker[] = []; let next = 0, done = 0; const list = names.map((n) => n.ticker);
    await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 2), list.length) }, async () => {
      while (next < list.length && !cancelled()) {
        const t = list[next++];
        try {
          const b = await buildSingleBundle(t, 504, []);
          if (b && !cancelled()) { const r = await pool.run<SRTicker>({ type: "run", payload: { bundle: b, cfg: SR_DEFAULTS, signalIds: ids } }, async () => computeTicker(b, SR_DEFAULTS, ids)); if (r) rows.push(r); }
        } catch { /* missing */ }
        onProgress("signal", ++done, list.length);
      }
    }));
    const cells = new Map<string, RMCell>();
    for (const r of rows) {
      const p = r.now.pick; if (!p) continue;
      const s = srScore(r.now.rec, p, "expected", 6); if (s == null) continue;
      cells.set(r.ticker, { v: p.dir * s, text: `${p.dir > 0 ? "LONG" : "SHORT"} ${p.label} · record ${fmt(r.now.rec.mean, 2, true)} per pick over ${r.now.rec.n} past picks` });
    }
    const t = validateSignalRank(rows, { by: "expected", minRec: 6, years: YEARS, h: SR_DEFAULTS.h }).ic.t;
    const hist = new Map<string, Map<string, number>>();
    for (const r of rows) for (const mo of r.months) { if (!mo.pick) continue; const v = srScore(mo.rec, mo.pick, "expected", 6); if (v != null) (hist.get(mo.ym) ?? hist.set(mo.ym, new Map()).get(mo.ym)!).set(r.ticker, mo.pick.dir * v); }
    return { k: "signal", cells, t, hist, tNote: `record IC @${SR_DEFAULTS.h}d, ${YEARS}y`, missing: names.length - cells.size };
  } finally { pool.terminate(); }
}

// ── Validate-only histories (the expensive two) ────────────────────────────

/** One month-end date per month (the latest any name printed) over the validate window,
 *  leaving the current month out (no forward return yet). */
export function monthEndDates(px: Map<string, RMOhlc>, years: number): string[] {
  const byYm = new Map<string, string>();
  for (const o of px.values()) for (const m of monthEndIdx(o.dates)) { const d = o.dates[m], ym = d.slice(0, 7); if (!byYm.has(ym) || d > byYm.get(ym)!) byYm.set(ym, d); }
  const out = [...byYm.values()].sort();
  return out.slice(-Math.round(years * 12) - 1, -1);
}

export async function histSeasonal(px: Map<string, RMOhlc>, groupOf: Map<string, string>, asOfs: string[], onProgress: RMProgress): Promise<Map<string, Map<string, number>>> {
  const names = [...px.keys()];
  const ids = new Map<string, number>();
  const groups = names.map((t) => { const g = groupOf.get(t) ?? ""; if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
  const input: SRInput = {
    names, bars: names.map((t) => { const o = px.get(t)!; return o.dates.map((date, i) => ({ date, close: o.adj[i] })).filter((b) => b.close > 0); }),
    groups, opts: { ...SEASONAL_DEFAULTS, horizonDays: 30 }, peers: true, minPeers: 3, calendarOnly: true,
  };
  onProgress("seasonal", 0, 1);
  const res = await new Promise<Array<{ asOf: string; scores: Array<number | null> }>>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../workers/seasonalRank.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(rankSeasonalMany(input, asOfs)); return; }
    w.onmessage = (e) => { const m = e.data; if (m.type === "stage") return; w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rankMany", payload: { input: { ...input, bars: input.bars.map(packBars) }, asOfs } });
  });
  onProgress("seasonal", 1, 1);
  const hist = new Map<string, Map<string, number>>();
  for (const r of res) { const m = new Map<string, number>(); r.scores.forEach((v, i) => { if (v != null) m.set(names[i], v); }); hist.set(r.asOf.slice(0, 7), m); }
  return hist;
}

export async function histAnalogs(px: Map<string, RMOhlc>, years: number, onProgress: RMProgress, cancelled: () => boolean): Promise<Map<string, Map<string, number>>> {
  const conditions = rankableConditions(defaultAnalogConditions());
  const names: RankName[] = [...px].map(([t, o]) => ({ id: t, label: t, bars: o.dates.map((time, i): OhlcBar => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] })), prices: o.adj }));
  const out = await new Promise<{ dates: string[]; ends: number[]; real: Float64Array[] }>((resolve, reject) => {
    const w = new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" });
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("analogs", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rankPanels", names, conditions, cfg: { h: H, years, every: 1, by: "vsNormal", minN: THIN_N, gap: 3 } });
  });
  const hist = new Map<string, Map<string, number>>();
  for (const e of out.ends) {
    const m = new Map<string, number>();
    out.real.forEach((row, i) => { const v = row[e]; if (Number.isFinite(v)) m.set(names[i].label, v); });
    hist.set(out.dates[e].slice(0, 7), m);
  }
  return hist;
}
