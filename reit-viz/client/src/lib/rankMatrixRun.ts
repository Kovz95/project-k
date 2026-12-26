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
import { PR_DEFAULTS, validatePcaResid, buildPRInput, computePcaResid, type PRDate } from "@/lib/pcaResidRank";
import { loadPrintEvents } from "@/lib/earningsReaction";
import { fetchGuidanceIssuePts } from "@/lib/guidanceMetrics";
import { EM_COMPONENTS, EM_DEFAULTS, computeEarningsMomentum, scoreEM, validateEM, type EMTicker } from "@/lib/earningsMomentum";
import { buildSingleBundle } from "@/lib/universalSweep";
import { computeTicker, srSignalIds } from "@/lib/signalRankRun";
import { SR_DEFAULTS, srScore, validateSignalRank, type SRTicker } from "@/lib/signalRank";
import { rankSeasonal, rankSeasonalMany, packBars, type SRInput } from "@/lib/seasonalRankRun";
import { SR_DEFAULTS as SEASONAL_DEFAULTS } from "@shared/seasonalRank";
import { analogScorePanels, rankName, rankableConditions, scoreOf as analogScore, type AnalogRankRow, type RankName } from "@/lib/analogRank";
import { monthEndIdx } from "@/lib/signalRank";
import { THIN_N, type AnalogCondition } from "@/lib/analogEngine";
import { MEASURE_BY_ID, defaultParams } from "@/lib/analogMeasures";
import { readRankSettings } from "@/lib/rankSettings";
import { DEFAULT_SURPRISE, type SurpriseConfig } from "@/lib/earningsReaction";
import { srHorizon } from "@shared/seasonalRank";
import { DEFAULT_REGIME_SPEC, normalizeSpec as normalizeRegimeSpec, specLabel as regimeSpecLabel, type RegimeSpec } from "@shared/macroRegimes";
import type { CompKey } from "@/lib/strengthRank";
import type { EMKey } from "@/lib/earningsMomentum";
import type { PRCfg } from "@/lib/pcaResidRank";
import type { LRCfg } from "@/lib/levelRank";
import type { SRCfg, SRRankBy } from "@/lib/signalRank";
import type { RankBy } from "@/lib/analogRank";
import type { OhlcBar } from "@/lib/indicators";
import { fetchHarsi } from "@/lib/harsiSetupClient";
import { HARSI_HIST_YEARS, harsiCells, histHarsi } from "@/lib/harsiColumn";
import { HARSI_RECORD } from "@/lib/harsiSetupRecord";

export interface RMName { ticker: string; inWorkbook: boolean; group: string; /** Classification by level (subindustry, industry, …) for the seasonal peer level. */ levels?: Record<string, string> }

/** The settings every column runs with — each ranking's defaults, or what its page last published. */
export interface RMSettings {
  strength: { enabled: CompKey[] };
  earnings: { enabled: EMKey[]; surprise: SurpriseConfig };
  pca: { cfg: PRCfg; onlyFast: boolean };
  level: { cfg: LRCfg };
  signal: { cfg: SRCfg; by: SRRankBy; minRec: number; ids: string[] };
  seasonal: { horizonDays: number; horizonKey: string; peers: boolean; peerLevel: string; calendarOnly: boolean; lookback: number; minYears: number; shrinkK: number };
  analogs: { conditions: AnalogCondition[]; h: number; by: RankBy; minN: number };
  regime: { spec: RegimeSpec; spec2: RegimeSpec | null; basis: "rel" | "abs" };
  /** Per column: "defaults" or "<page>, <date>". */
  source: Record<RMColKey, string>;
}
export function resolveSettings(usePage: boolean): RMSettings {
  const S: RMSettings = {
    strength: { enabled: COMPONENTS.map((c) => c.k) },
    earnings: { enabled: EM_COMPONENTS.map((c) => c.k), surprise: DEFAULT_SURPRISE },
    pca: { cfg: PR_DEFAULTS, onlyFast: true },
    level: { cfg: LR_DEFAULTS },
    signal: { cfg: SR_DEFAULTS, by: "expected", minRec: 6, ids: srSignalIds(true) },
    seasonal: { horizonDays: 30, horizonKey: "1M", peers: true, peerLevel: "subindustry", calendarOnly: true, lookback: 0, minYears: SEASONAL_DEFAULTS.minYears, shrinkK: SEASONAL_DEFAULTS.shrinkK },
    analogs: { conditions: defaultAnalogConditions(), h: H, by: "vsNormal", minN: THIN_N },
    regime: { spec: DEFAULT_REGIME_SPEC, spec2: null, basis: "rel" },
    source: { strength: "defaults", earnings: "defaults", pca: "defaults", level: "defaults", signal: "defaults", seasonal: "defaults", analogs: "defaults", regime: "defaults", harsi: "fixed: the Book's HARSI pullback judge" },
  };
  if (!usePage) return S;
  const src = (k: RMColKey, p: { at: string; from: string } | null) => { if (p) S.source[k] = `${p.from}, ${p.at}`; };
  const st = readRankSettings("strength"); if (st?.v.enabled?.length) { S.strength = { enabled: st.v.enabled }; src("strength", st); }
  const em = readRankSettings("earnings"); if (em?.v.enabled?.length) { S.earnings = { enabled: em.v.enabled, surprise: { ...DEFAULT_SURPRISE, ...(em.v.surprise ?? {}) } }; src("earnings", em); }
  const pc = readRankSettings("pca"); if (pc?.v.cfg) { S.pca = { cfg: { ...PR_DEFAULTS, ...pc.v.cfg }, onlyFast: pc.v.onlyFast !== false }; src("pca", pc); }
  const lv = readRankSettings("level"); if (lv?.v.cfg) { S.level = { cfg: { ...LR_DEFAULTS, ...lv.v.cfg } }; src("level", lv); }
  const sg = readRankSettings("signal"); if (sg?.v.cfg) { S.signal = { cfg: { ...SR_DEFAULTS, ...sg.v.cfg }, by: sg.v.by ?? "expected", minRec: sg.v.minRec ?? 6, ids: sg.v.ids?.length ? sg.v.ids : S.signal.ids }; src("signal", sg); }
  const se = readRankSettings("seasonal"); if (se?.v.horizon) { const hz = srHorizon(se.v.horizon); S.seasonal = { horizonDays: hz.days, horizonKey: hz.key, peers: se.v.peers, peerLevel: se.v.peerLevel, calendarOnly: se.v.calendarOnly, lookback: se.v.lookback ?? 0, minYears: se.v.minYears ?? SEASONAL_DEFAULTS.minYears, shrinkK: se.v.shrinkK ?? SEASONAL_DEFAULTS.shrinkK }; src("seasonal", se); }
  const rg = readRankSettings("regime"); if (rg?.v?.spec) { S.regime = { spec: normalizeRegimeSpec(rg.v.spec), spec2: rg.v.spec2 ? normalizeRegimeSpec(rg.v.spec2) : null, basis: rg.v.basis === "abs" ? "abs" : "rel" }; src("regime", rg); }
  const an = readRankSettings("analogs");
  if (an?.v) {
    const conds = an.v.conditions?.length ? rankableConditions(an.v.conditions) : null;
    S.analogs = { conditions: conds?.length ? conds : S.analogs.conditions, h: an.v.h ?? H, by: an.v.by ?? "vsNormal", minN: an.v.minN ?? THIN_N };
    src("analogs", an);
  }
  return S;
}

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

export async function colStrength(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const pool = createSweepPool(() => new Worker(new URL("../workers/strengthRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  try {
    const bars = (t: string): StrBars => { const o = px.get(t)!; const k = (i: number) => (o.closes[i] > 0 ? o.adj[i] / o.closes[i] : 1); return { ticker: t, dates: o.dates, closes: o.adj, highs: o.highs.map((v, i) => v * k(i)), lows: o.lows.map((v, i) => v * k(i)) }; };
    const res = await perName<StrTicker>(pool, [...px.keys()], (t) => { const b = bars(t); return { msg: { type: "run", payload: { bars: b, h: H, years: YEARS } }, inline: async () => computeStrength(b, H, YEARS) }; }, "strength", onProgress, cancelled);
    const rows = [...res.values()], all = S.strength.enabled;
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

export async function colLevel(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const LRC = S.level.cfg;
  const pool = createSweepPool(() => new Worker(new URL("../workers/levelRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  try {
    const bars = (t: string): LRBars => { const o = px.get(t)!; return { ticker: t, dates: o.dates, opens: o.opens, highs: o.highs, lows: o.lows, closes: o.closes, adj: o.adj }; };
    const res = await perName<LRTicker>(pool, [...px.keys()], (t) => { const b = bars(t); return { msg: { type: "run", payload: { bars: b, cfg: LRC } }, inline: async () => computeLevelTicker(b, LRC) }; }, "level", onProgress, cancelled);
    const cells = new Map<string, RMCell>();
    for (const r of res.values()) {
      const v = levelScore(r.now, "supProx"); const s = r.now.sup;
      if (v != null && s) cells.set(r.ticker, { v, text: `support ${s.distAtr.toFixed(2)} ATR below (${s.distPct.toFixed(1)}%)${r.now.res ? ` · resistance ${r.now.res.distAtr.toFixed(2)} ATR above` : ""}` });
    }
    const t = validateLevels([...res.values()], LRC.h, LRC.confluenceAtr).tests.find((x) => x.k === "supProx")?.t ?? null;
    const hist = new Map<string, Map<string, number>>();
    for (const r of res.values()) for (const p of r.months) { const v = levelScore(p, "supProx"); if (v != null) (hist.get(p.ym) ?? hist.set(p.ym, new Map()).get(p.ym)!).set(r.ticker, v); }
    return { k: "level", cells, t, tNote: `near-support IC @${LRC.h}d`, missing: px.size - cells.size, hist };
  } finally { pool.terminate(); }
}

export async function colPca(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const PRC = S.pca.cfg, fast = S.pca.onlyFast;
  const series = [...px].filter(([, o]) => o.dates.length > PRC.W + PRC.L).map(([ticker, o]) => ({ ticker, dates: o.dates, closes: o.adj }));
  const out = await new Promise<{ now: PRDate | null; months: PRDate[] }>((resolve, reject) => {
    let w: Worker;
    // No Web Workers (the nightly job runs this in a Node worker thread): the same kernel inline.
    try { w = new Worker(new URL("../workers/pcaResidRank.worker.ts", import.meta.url), { type: "module" }); } catch {
      try { resolve(computePcaResid(buildPRInput(series, Math.round(PRC.years * 252) + PRC.W + PRC.h + 30), PRC, (d, t) => onProgress("pca", d, t))); } catch (e: any) { reject(e); }
      return;
    }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("pca", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "run", series, cfg: PRC });
  });
  const cells = new Map<string, RMCell>();
  for (const r of out.now?.rows ?? []) {
    if (r.s == null || (fast && (r.halfLife == null || r.halfLife > PRC.maxHalfLife))) continue;
    cells.set(r.ticker, { v: -r.s, text: `s ${r.s.toFixed(2)} (${r.s >= PRC.sEntry ? "rich" : r.s <= -PRC.sEntry ? "cheap" : "inside ±" + PRC.sEntry}) · half-life ${r.halfLife == null ? "—" : r.halfLife.toFixed(1) + "d"} · idio ${fmt(r.resid, 1, true)}` });
  }
  const v = validatePcaResid(out.months, PRC);
  const hist = new Map<string, Map<string, number>>();
  for (const d of out.months) { const m = new Map<string, number>(); for (const r of d.rows) if (r.s != null && (!fast || (r.halfLife != null && r.halfLife <= PRC.maxHalfLife))) m.set(r.ticker, -r.s); hist.set(d.ym, m); }
  return { k: "pca", cells, t: v.icRes.t, tNote: `residual IC @${PRC.h}d, ${PRC.years}y`, missing: px.size - cells.size, hist };
}

export async function colSeasonal(px: Map<string, RMOhlc>, groupOf: Map<string, string>, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const names = [...px.keys()];
  const ids = new Map<string, number>();
  const groups = names.map((t) => { const g = groupOf.get(t) ?? ""; if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
  const input: SRInput = {
    names, bars: names.map((t) => { const o = px.get(t)!; return o.dates.map((date, i) => ({ date, close: o.adj[i] })).filter((b) => b.close > 0); }),
    groups, opts: { horizonDays: S.seasonal.horizonDays, minYears: S.seasonal.minYears, lookback: S.seasonal.lookback, shrinkK: S.seasonal.shrinkK }, peers: S.seasonal.peers, minPeers: 3, calendarOnly: S.seasonal.calendarOnly,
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
  for (const r of res.rows) if (r.score != null) cells.set(r.name, { v: r.score, text: `score ${r.score.toFixed(2)} · next ${S.seasonal.horizonKey} ${fmt(r.raw.mean, 2, true)} own, ${fmt(r.adj.mean, 2, true)} adjusted` });
  return { k: "seasonal", cells, t: null, tNote: "run Validate on the Seasonality page", missing: px.size - cells.size };
}

/** Macro regime (Regimes › Rank for today, docs/macro-regimes-plan.md R4): one server call
 *  scores every workbook name on its past 21-day blocks in today's regime state. */
export async function colRegime(names: RMName[], onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  onProgress("regime", 0, 1);
  const { spec, spec2, basis } = S.regime;
  const res = await fetch(`/api/performance/regimes?spec=${encodeURIComponent(JSON.stringify(spec))}${spec2 ? `&spec2=${encodeURIComponent(JSON.stringify(spec2))}` : ""}`);
  const txt = await res.text();
  if (txt.trimStart().startsWith("<")) throw new Error("the server has no regimes route yet");
  const j = JSON.parse(txt);
  if (!res.ok) throw new Error(j?.error ?? `regimes ${res.status}`);
  if (cancelled()) throw new Error("cancelled");
  const state = j.summary?.today >= 0 ? (j.names as string[])[j.summary.today] : "no reading";
  const f = basis === "abs" ? "" : "Rel";
  const byT = new Map<string, any>(((j.rows ?? []) as any[]).map((r) => [String(r.ticker).toUpperCase(), r]));
  const cells = new Map<string, RMCell>();
  for (const n of names) {
    const t = n.ticker;
    const r = byT.get(String(t).toUpperCase());
    const v = r?.[`rankScore${f}`];
    if (v != null && Number.isFinite(v)) cells.set(t, { v, text: `score ${v.toFixed(2)} in ${state} · avg 21-day block ${fmt(r[`rankAvg${f}`], 2, true)}${f ? " vs subindustry" : ""} over ${r[`rankBlocks${f}`]} blocks` });
  }
  onProgress("regime", 1, 1);
  const label = `${regimeSpecLabel(spec)}${spec2 ? ` × ${regimeSpecLabel(spec2)}` : ""}`;
  return { k: "regime", cells, t: null, tNote: `run Validate on Performance › Regimes (${label})`, missing: names.length - cells.size };
}

const defaultAnalogConditions = (): AnalogCondition[] => ["rsi", "madist"].map((id, i) => {
  const m = MEASURE_BY_ID.get(id)!;
  return { id: `${id}-rm-${i}`, measure: m.id, params: defaultParams(m), mode: m.mode, width: m.width, lo: null, hi: null, direction: "any" as const };
});

export async function colAnalogs(px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const conditions = S.analogs.conditions, AH = S.analogs.h;
  const names: RankName[] = [...px].map(([t, o]) => ({ id: t, label: t, bars: o.dates.map((time, i): OhlcBar => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] })), prices: o.adj }));
  const out = await new Promise<{ rows: AnalogRankRow[] }>((resolve, reject) => {
    let w: Worker;
    const inline = () => ({ rows: names.map((n) => rankName(n, conditions, [AH], 3)).filter((r): r is AnalogRankRow => !!r) });
    try { w = new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(inline()); return; }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("analogs", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rank", names, missing: [], conditions, horizons: [AH], gap: 3 });
  });
  const cells = new Map<string, RMCell>();
  for (const r of out.rows) {
    const v = analogScore(r, 0, S.analogs.by, S.analogs.minN), h = r.horizons[0];
    if (v != null && h) cells.set(r.label, { v, text: `${fmt(h.vsNormal, 2, true)} vs normal over ${AH}d after ${h.n} past matches (median ${fmt(h.median, 2, true)}, hit ${fmt(h.hit, 0)}%)` });
  }
  return { k: "analogs", cells, t: null, tNote: `${conditions.length} conditions, ${AH}d, by ${S.analogs.by}; run Validate on the Analogs page`, missing: px.size - cells.size };
}

export async function colEarnings(names: RMName[], onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const emCfg = { ...EM_DEFAULTS, surpriseBars: S.earnings.surprise.bars ?? EM_DEFAULTS.surpriseBars };
  const wb = names.filter((n) => n.inWorkbook).map((n) => n.ticker);
  const rows: EMTicker[] = []; let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(6, wb.length) }, async () => {
    while (next < wb.length && !cancelled()) {
      const t = wb[next++];
      try {
        const [lp, gd] = await Promise.all([loadPrintEvents(t, { surprise: S.earnings.surprise }), fetchGuidanceIssuePts(t).catch(() => null)]);
        const r = lp && lp.events.length ? computeEarningsMomentum({
          ticker: t, dates: lp.dates, closes: lp.closes, guidance: gd ?? [],
          prints: lp.events.map((e) => ({ reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reactionRet: e.reactionRet, surprisePct: e.surprisePct, surpriseBars: e.surpriseBars })),
        }, emCfg) : null;
        if (r) rows.push(r);
      } catch { /* missing */ }
      onProgress("earnings", ++done, wb.length);
    }
  }));
  const all = S.earnings.enabled;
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

export async function colSignal(names: RMName[], onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<RMColumn> {
  const SRC = S.signal.cfg, BY = S.signal.by, MR = S.signal.minRec;
  const pool = createSweepPool(() => new Worker(new URL("../workers/signalRank.worker.ts", import.meta.url), { type: "module" }), POOL);
  const ids = S.signal.ids;
  try {
    const rows: SRTicker[] = []; let next = 0, done = 0; const list = names.map((n) => n.ticker);
    await Promise.all(Array.from({ length: Math.min(Math.max(pool.size, 2), list.length) }, async () => {
      while (next < list.length && !cancelled()) {
        const t = list[next++];
        try {
          const b = await buildSingleBundle(t, 504, []);
          if (b && !cancelled()) { const r = await pool.run<SRTicker>({ type: "run", payload: { bundle: b, cfg: SRC, signalIds: ids } }, async () => computeTicker(b, SRC, ids)); if (r) rows.push(r); }
        } catch { /* missing */ }
        onProgress("signal", ++done, list.length);
      }
    }));
    const cells = new Map<string, RMCell>();
    for (const r of rows) {
      const p = r.now.pick; if (!p) continue;
      const s = srScore(r.now.rec, p, BY, MR); if (s == null) continue;
      cells.set(r.ticker, { v: p.dir * s, text: `${p.dir > 0 ? "LONG" : "SHORT"} ${p.label} · record ${fmt(r.now.rec.mean, 2, true)} per pick over ${r.now.rec.n} past picks` });
    }
    const t = validateSignalRank(rows, { by: BY, minRec: MR, years: YEARS, h: SRC.h }).ic.t;
    const hist = new Map<string, Map<string, number>>();
    for (const r of rows) for (const mo of r.months) { if (!mo.pick) continue; const v = srScore(mo.rec, mo.pick, BY, MR); if (v != null) (hist.get(mo.ym) ?? hist.set(mo.ym, new Map()).get(mo.ym)!).set(r.ticker, mo.pick.dir * v); }
    return { k: "signal", cells, t, hist, tNote: `record IC @${SRC.h}d, ${YEARS}y`, missing: names.length - cells.size };
  } finally { pool.terminate(); }
}

// ── Your HARSI pullback (docs/long-short-candidates-plan.md §14.5, F4c) ──────

/** Your HARSI pullback on each name's own chart: + the long setup's parts in quarters, − the short's (lib/harsiSetup's
 *  score). Today's is the Book's judge's (POST /api/harsi-setup, the candles Charts draws), so it equals Find's Own
 *  HARSI. With `hist` it carries its month-end history too (lib/harsiColumn; Vs models' rebuilt month-ends read it);
 *  the Rank Matrix asks for that only when you Validate, as for Seasonal and Analogs. Shown beside the other rankings,
 *  never counted in Agreement or the consensus (rankMatrix NOT_COUNTED): it has no walk-forward t, and its own test
 *  found no record (plan §14.3). */
export async function colHarsi(names: RMName[], px: Map<string, RMOhlc>, onProgress: RMProgress, cancelled: () => boolean, opts: { hist?: boolean } = {}): Promise<RMColumn> {
  const tickers = names.map((n) => n.ticker);
  onProgress("harsi", 0, tickers.length);
  const answers = await fetchHarsi(tickers.map((t) => [t]), undefined, { isCancelled: cancelled, onProgress: (d, t) => onProgress("harsi", d, t) });
  const cells = harsiCells(tickers, answers);
  return {
    k: "harsi", cells, t: null, tNote: `no walk-forward t; its own test on names: ${HARSI_RECORD.namesLong.verdict} (shown, not counted in Agreement)`,
    missing: tickers.length - cells.size,
    ...(opts.hist ? { hist: await histHarsi(px, HARSI_HIST_YEARS, cancelled) } : {}),
  };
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

export async function histSeasonal(px: Map<string, RMOhlc>, groupOf: Map<string, string>, asOfs: string[], onProgress: RMProgress, S: RMSettings = resolveSettings(false)): Promise<Map<string, Map<string, number>>> {
  const names = [...px.keys()];
  const ids = new Map<string, number>();
  const groups = names.map((t) => { const g = groupOf.get(t) ?? ""; if (!g) return -1; if (!ids.has(g)) ids.set(g, ids.size); return ids.get(g)!; });
  const input: SRInput = {
    names, bars: names.map((t) => { const o = px.get(t)!; return o.dates.map((date, i) => ({ date, close: o.adj[i] })).filter((b) => b.close > 0); }),
    groups, opts: { horizonDays: S.seasonal.horizonDays, minYears: S.seasonal.minYears, lookback: S.seasonal.lookback, shrinkK: S.seasonal.shrinkK }, peers: S.seasonal.peers, minPeers: 3, calendarOnly: S.seasonal.calendarOnly,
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

export async function histAnalogs(px: Map<string, RMOhlc>, years: number, onProgress: RMProgress, cancelled: () => boolean, S: RMSettings = resolveSettings(false)): Promise<Map<string, Map<string, number>>> {
  const conditions = S.analogs.conditions;
  const names: RankName[] = [...px].map(([t, o]) => ({ id: t, label: t, bars: o.dates.map((time, i): OhlcBar => ({ time, open: o.opens[i], high: o.highs[i], low: o.lows[i], close: o.closes[i] })), prices: o.adj }));
  const cfg = { h: S.analogs.h, years, every: 1, by: S.analogs.by, minN: S.analogs.minN, gap: 3 };
  const out = await new Promise<{ dates: string[]; ends: number[]; real: Float64Array[] }>((resolve, reject) => {
    let w: Worker;
    // No Web Workers (a server job runs this in a Node worker thread): the worker's own kernel inline.
    try { w = new Worker(new URL("../workers/analogs.worker.ts", import.meta.url), { type: "module" }); } catch {
      try { const p = analogScorePanels(names, conditions, cfg, (d, t) => onProgress("analogs", d, t)); resolve({ dates: p.dates, ends: p.ends, real: p.real }); } catch (e: any) { reject(e); }
      return;
    }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("analogs", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rankPanels", names, conditions, cfg });
  });
  const hist = new Map<string, Map<string, number>>();
  for (const e of out.ends) {
    const m = new Map<string, number>();
    out.real.forEach((row, i) => { const v = row[e]; if (Number.isFinite(v)) m.set(names[i].label, v); });
    hist.set(out.dates[e].slice(0, 7), m);
  }
  return hist;
}
