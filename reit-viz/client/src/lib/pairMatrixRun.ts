// Rank Matrix › Pairs runner: the four pair rankings at their defaults, one call per
// pair (see lib/pairMatrix). Prices come from lib/rankMatrixRun.loadOhlc (one load per
// leg); Pair Book reads the latest saved Pair Rank snapshot instead of re-running the
// judge pipeline.
import { loadServerPref } from "@/lib/serverPrefs";
import type { BookSnap } from "@/lib/pairBook";
import { DR_DEFAULTS, drScore, pairsHistory, pairsNow, type DRHistoryCall, type DRPairNow, type TickerSeries } from "@/lib/dislocRank";
import { rankSeasonal, rankSeasonalMany, packBars, type SRInput } from "@/lib/seasonalRankRun";
import { SR_DEFAULTS as SEASONAL_DEFAULTS } from "@shared/seasonalRank";
import { loadPrintEvents } from "@/lib/earningsReaction";
import type { EMInputs } from "@/lib/earningsMomentum";
import { PE_DEFAULTS, computePairEarnings, validatePairEarnings } from "@/lib/pairEarnings";
import { pairKey, legsOf, type PMColumn, type PMCall } from "@/lib/pairMatrix";
import type { RMOhlc } from "@/lib/rankMatrixRun";

export type PMProgress = (k: string, done: number, total: number) => void;
const SNAPSHOTS_KEY = "reit-viz:pair-rank:snapshots";

export interface BookSnapRef { id: string; date: string; presetLabel: string; book: BookSnap; legs: number }
/** Saved Pair Rank snapshots that carry a Pair Book list, newest first. */
export async function listBookSnaps(): Promise<BookSnapRef[]> {
  const v = await loadServerPref<any[]>(SNAPSHOTS_KEY).catch(() => null);
  if (!Array.isArray(v)) return [];
  return v.filter((s) => s?.book?.d?.length).map((s) => ({ id: s.id, date: s.date, presetLabel: s.presetLabel ?? "", book: s.book as BookSnap, legs: (s.order ?? []).length }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export function colBook(snap: BookSnapRef | null, inScope: Set<string>): PMColumn {
  const calls = new Map<string, PMCall>();
  if (snap) snap.book.d.forEach((k, i) => {
    const [long, short] = k.split(">");
    if (!long || !short || !inScope.has(long.toUpperCase()) || !inScope.has(short.toUpperCase())) return;
    calls.set(pairKey(long, short), { long, s: snap.book.d.length - i, text: `#${i + 1} of ${snap.book.d.length} in the Pair Book (Direct): long ${long} / short ${short}` });
  });
  return { k: "book", calls, t: null, tNote: "the Pair Book has no walk-forward test of its own", note: snap ? `snapshot ${snap.date}${snap.presetLabel ? ` · ${snap.presetLabel}` : ""} · ${snap.legs} legs` : "no saved Pair Book — run Pair Rank first" };
}

const series = (px: Map<string, RMOhlc>): TickerSeries[] => [...px].map(([ticker, o]) => ({ ticker, dates: o.dates, closes: Float64Array.from(o.adj) }));

export async function colDisloc(px: Map<string, RMOhlc>, pairs: Array<[string, string]>, onProgress: PMProgress, cancelled: () => boolean): Promise<PMColumn> {
  const res = await new Promise<Array<DRPairNow | null>>((resolve, reject) => {
    let w: Worker;
    // No Web Workers (a server job runs this in a Node worker thread): the worker's own code inline.
    try { w = new Worker(new URL("../workers/dislocRank.worker.ts", import.meta.url), { type: "module" }); } catch {
      try { resolve(pairsNow(series(px), pairs, DR_DEFAULTS, (d, t) => onProgress("disloc", d, t))); } catch (e: any) { reject(e); }
      return;
    }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("disloc", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rank", series: series(px), pairs, cfg: DR_DEFAULTS });
  });
  const calls = new Map<string, PMCall>();
  for (const p of res) {
    if (!p || !p.stretched || p.z == null) continue;
    const s = drScore(p, "expected", DR_DEFAULTS.minEpisodes); if (s == null) continue;
    // A fade with a losing record is a call the other way.
    const long = s >= 0 ? p.long : p.short, short = s >= 0 ? p.short : p.long;
    calls.set(pairKey(p.a, p.b), { long, s: Math.abs(s), text: `z ${p.z.toFixed(2)} · fade = long ${p.long} / short ${p.short}; past fades ${s >= 0 ? "+" : ""}${s.toFixed(2)}% expected over ${p.stats.n} episodes${s < 0 ? " (lost → favours " + long + " over " + short + ")" : ""}` });
  }
  return { k: "disloc", calls, t: null, tNote: "run Validate on Correlation › Disloc" };
}

/** A ÷ B ratio bars per pair (A = the alphabetically first leg), as Seasonal Rank's pairs input. */
function ratioInput(px: Map<string, RMOhlc>, pairs: Array<[string, string]>): SRInput {
  const names: string[] = [], bars: Array<Array<{ date: string; close: number }>> = [];
  for (const [x, y] of pairs) {
    const [a, b] = legsOf(pairKey(x, y)); const A = px.get(a), B = px.get(b); if (!A || !B) continue;
    const bi = new Map(B.dates.map((d, i) => [d, B.adj[i]] as [string, number]));
    const out: Array<{ date: string; close: number }> = [];
    A.dates.forEach((d, i) => { const vb = bi.get(d); if (vb && vb > 0 && A.adj[i] > 0) out.push({ date: d, close: A.adj[i] / vb }); });
    if (out.length > 300) { names.push(`${a}|${b}`); bars.push(out); }
  }
  return { names, bars, groups: names.map(() => -1), opts: { ...SEASONAL_DEFAULTS, horizonDays: 30 }, peers: false, minPeers: 3, calendarOnly: true };
}

export async function colSeasonalPairs(px: Map<string, RMOhlc>, pairs: Array<[string, string]>, onProgress: PMProgress, cancelled: () => boolean): Promise<PMColumn> {
  const input = ratioInput(px, pairs), names = input.names;
  onProgress("seasonal", 0, 1);
  const res = await new Promise<ReturnType<typeof rankSeasonal>>((resolve, reject) => {
    if (cancelled() || !names.length) { resolve({ asOf: "", rows: [], firstYear: 0, lastYear: 0, horizonDays: 30, peers: false, calendarOnly: true }); return; }
    let w: Worker;
    try { w = new Worker(new URL("../workers/seasonalRank.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(rankSeasonal(input)); return; }
    w.onmessage = (e) => { const m = e.data; if (m.type === "stage") return; w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rank", payload: { input: { ...input, bars: input.bars.map(packBars) } } });
  });
  onProgress("seasonal", 1, 1);
  const calls = new Map<string, PMCall>();
  for (const r of res.rows) {
    if (r.score == null || r.score === 0) continue;
    const [a, b] = legsOf(r.name);
    const long = r.score > 0 ? a : b;
    calls.set(r.name, { long, s: Math.abs(r.score), text: `${a} ÷ ${b} seasonal score ${r.score.toFixed(2)} for the month ahead (calendar only) → favours ${long}` });
  }
  return { k: "seasonal", calls, t: null, tNote: "run Validate on Seasonality › Seasonal Rank (pairs)" };
}

export async function colEarningsPairs(names: Array<{ ticker: string; inWorkbook: boolean }>, pairs: Array<[string, string]>, onProgress: PMProgress, cancelled: () => boolean): Promise<PMColumn> {
  const legs = [...new Set(pairs.flat())].filter((t) => names.find((n) => n.ticker === t)?.inWorkbook);
  const xs: EMInputs[] = []; let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(6, legs.length) }, async () => {
    while (next < legs.length && !cancelled()) {
      const t = legs[next++];
      try {
        const lp = await loadPrintEvents(t);
        if (lp && lp.events.length) xs.push({ ticker: t, dates: lp.dates, closes: lp.closes, guidance: [], prints: lp.events.map((e) => ({ reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reactionRet: e.reactionRet, surprisePct: e.surprisePct, surpriseBars: e.surpriseBars })) });
      } catch { /* missing */ }
      onProgress("earnings", ++done, legs.length);
    }
  }));
  const out = computePairEarnings(xs, pairs, PE_DEFAULTS);
  const calls = new Map<string, PMCall>();
  for (const p of out.now) calls.set(pairKey(p.lead, p.lag), { long: p.lead, s: p.gap, text: `${p.lead} reacted ${p.leadReaction.toFixed(1)}% vs ${p.lag} ${p.lagReaction.toFixed(1)}% (gap ${p.gap.toFixed(1)} pp)${p.tag ? ` · ${p.tag}` : ""} · ${p.barsSince}d since the later print` });
  const v = validatePairEarnings(out.months, PE_DEFAULTS.h).tests.find((x) => x.k === "spread");
  const hist = new Map<string, Map<string, PMCall>>();
  for (const ps of out.months) for (const p of ps) (hist.get(p.ym) ?? hist.set(p.ym, new Map()).get(p.ym)!).set(pairKey(p.lead, p.lag), { long: p.lead, s: p.gap, text: "" });
  return { k: "earnings", calls, t: v?.t ?? null, hist, tNote: `long lead / short lag @${PE_DEFAULTS.h}d, ${PE_DEFAULTS.years}y (workbook names)` };
}

// ── Validate-only histories ────────────────────────────────────────────────

export async function histDisloc(px: Map<string, RMOhlc>, pairs: Array<[string, string]>, asOfs: string[], onProgress: PMProgress, cancelled: () => boolean): Promise<Map<string, Map<string, PMCall>>> {
  const res = await new Promise<Array<Array<DRHistoryCall | null> | null>>((resolve, reject) => {
    let w: Worker;
    try { w = new Worker(new URL("../workers/dislocRank.worker.ts", import.meta.url), { type: "module" }); } catch {
      try { resolve(pairsHistory(series(px), pairs, asOfs, DR_DEFAULTS, (d, t) => onProgress("disloc", d, t))); } catch (e: any) { reject(e); }
      return;
    }
    const stop = setInterval(() => { if (cancelled()) { clearInterval(stop); w.terminate(); reject(new Error("cancelled")); } }, 500);
    w.onmessage = (e) => { const m = e.data; if (m.type === "progress") onProgress("disloc", m.done, m.total); else { clearInterval(stop); w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); } };
    w.onerror = (e) => { clearInterval(stop); w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "history", series: series(px), pairs, asOfs, cfg: DR_DEFAULTS });
  });
  const hist = new Map<string, Map<string, PMCall>>();
  res.forEach((row, i) => {
    if (!row) return;
    const [a, b] = pairs[i];
    row.forEach((p, k) => {
      if (!p || p.n < DR_DEFAULTS.minEpisodes || p.expected == null || !Number.isFinite(p.expected)) return;
      const long = p.expected >= 0 ? p.long : p.short;
      (hist.get(asOfs[k].slice(0, 7)) ?? hist.set(asOfs[k].slice(0, 7), new Map()).get(asOfs[k].slice(0, 7))!).set(pairKey(a, b), { long, s: Math.abs(p.expected), text: "" });
    });
  });
  return hist;
}

export async function histSeasonalPairs(px: Map<string, RMOhlc>, pairs: Array<[string, string]>, asOfs: string[], onProgress: PMProgress): Promise<Map<string, Map<string, PMCall>>> {
  const input = ratioInput(px, pairs);
  onProgress("seasonal", 0, 1);
  const res = await new Promise<Array<{ asOf: string; scores: Array<number | null> }>>((resolve, reject) => {
    if (!input.names.length) { resolve([]); return; }
    let w: Worker;
    try { w = new Worker(new URL("../workers/seasonalRank.worker.ts", import.meta.url), { type: "module" }); } catch { resolve(rankSeasonalMany(input, asOfs)); return; }
    w.onmessage = (e) => { const m = e.data; if (m.type === "stage") return; w.terminate(); if (m.type === "result") resolve(m.result); else reject(new Error(m.error)); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || "worker failed")); };
    w.postMessage({ type: "rankMany", payload: { input: { ...input, bars: input.bars.map(packBars) }, asOfs } });
  });
  onProgress("seasonal", 1, 1);
  const hist = new Map<string, Map<string, PMCall>>();
  for (const r of res) {
    const m = new Map<string, PMCall>();
    r.scores.forEach((v, i) => { if (v == null || v === 0) return; const [a, b] = legsOf(input.names[i]); m.set(input.names[i], { long: v > 0 ? a : b, s: Math.abs(v), text: "" }); });
    hist.set(r.asOf.slice(0, 7), m);
  }
  return hist;
}
