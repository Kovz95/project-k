// Relative Earnings Pair Rank — pairs ranked by how differently the two legs reacted
// to the same earnings season, point-in-time. At a date, for a pair (A, B):
//   · both legs need a latest print (reaction bar ≤ date, the later one ≤ maxAgeBars old)
//     and the two reaction bars within maxGapDays of each other (same season);
//   · relReact = A's reaction − B's reaction (pp); the LEAD is the leg that reacted better;
//   · relSurp  = A's surprise − B's surprise, only once both surprise windows have closed;
//   · beat/miss = the lead's surprise > 0 and the lag's < 0 (or the reverse: "against");
//   · drift    = the A ÷ B log move since the LATER reaction close — how the gap has run since.
// Validate (month-ends): does the winner keep beating the loser over the next h bars?
// Outcome = fwd log return of the lead − the lag. Controls: plain 63-bar relative momentum.
// Pure — per-ticker prints come from lib/earningsReaction on the page.
import { spearman, neweyWestT } from "@/lib/pairRank";
import { monthEndIdx } from "@/lib/signalRank";
import type { EMInputs } from "@/lib/earningsMomentum";

export interface PECfg {
  h: number;
  /** The later of the two reaction bars must be at most this many bars old. */ maxAgeBars: number;
  /** The two reaction bars must be within this many calendar days (same season). */ maxGapDays: number;
  /** Surprise window when the print doesn't say. */ surpriseBars: number;
  /** Bars of plain relative momentum for the control. */ momBars: number;
  years: number;
}
export const PE_DEFAULTS: PECfg = { h: 21, maxAgeBars: 63, maxGapDays: 45, surpriseBars: 3, momBars: 63, years: 5 };

/** One leg's state at a date (its own index m). */
interface Leg {
  m: number; reactionIdx: number; reactionDate: string; reportDate: string; reaction: number;
  surprise: number | null; fwd: number | null;
}
export interface PEPair {
  ym: string; date: string;
  lead: string; lag: string;
  leadPrint: string; lagPrint: string; leadReaction: number; lagReaction: number;
  /** lead − lag reaction, pp (≥ 0). */ gap: number;
  leadSurprise: number | null; lagSurprise: number | null;
  /** lead − lag surprise, pp (null until both windows closed). */ relSurp: number | null;
  /** "beat/miss": lead beat and lag missed; "against": lead missed and lag beat; "" otherwise. */ tag: "beat/miss" | "against" | "";
  /** lead ÷ lag log move since the later reaction close, %. */ drift: number | null;
  /** Trading days since the later reaction bar (on the later printer). */ barsSince: number;
  /** lead ÷ lag log return over the last momBars, % (the control). */ mom: number | null;
  /** lead − lag forward log return over h, %. */ fwd: number | null;
}

const dayNum = (d: string) => Date.parse(d + "T00:00:00Z") / 864e5;

/** Index of the last date ≤ d (binary search), −1 if none. */
function idxAtOrBefore(dates: string[], d: string): number {
  let lo = 0, hi = dates.length - 1, r = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (dates[mid] <= d) { r = mid; lo = mid + 1; } else hi = mid - 1; }
  return r;
}

function legAt(x: EMInputs, m: number, cfg: PECfg): Leg | null {
  let e: EMInputs["prints"][number] | null = null;
  for (const p of x.prints) if (p.reactionIdx <= m && (!e || p.reactionIdx > e.reactionIdx)) e = p;
  if (!e || m - e.reactionIdx > cfg.maxAgeBars || !Number.isFinite(e.reactionRet)) return null;
  const sb = e.surpriseBars ?? cfg.surpriseBars;
  const c = x.closes;
  return {
    m, reactionIdx: e.reactionIdx, reactionDate: e.reactionDate, reportDate: e.reportDate, reaction: e.reactionRet,
    surprise: e.surprisePct != null && Number.isFinite(e.surprisePct) && e.reactionIdx + sb <= m ? e.surprisePct : null,
    fwd: m + cfg.h < c.length && c[m] > 0 && c[m + cfg.h] > 0 ? Math.log(c[m + cfg.h] / c[m]) * 100 : null,
  };
}

const lr = (c: number[], i: number, j: number) => (i >= 0 && j >= 0 && c[i] > 0 && c[j] > 0 ? Math.log(c[j] / c[i]) * 100 : null);

/** The pair at one date, oriented lead = better reaction. null when it doesn't qualify. */
export function pairAt(xa: EMInputs, a: Leg, xb: EMInputs, b: Leg, ym: string, date: string, cfg: PECfg): PEPair | null {
  if (Math.abs(dayNum(a.reactionDate) - dayNum(b.reactionDate)) > cfg.maxGapDays) return null;
  const aLater = a.reactionDate >= b.reactionDate;
  const later = aLater ? a.reactionDate : b.reactionDate;
  const barsSince = aLater ? a.m - a.reactionIdx : b.m - b.reactionIdx;
  if (barsSince > cfg.maxAgeBars) return null;
  const flip = b.reaction > a.reaction;
  const [L, G, xl, xg] = flip ? [b, a, xb, xa] : [a, b, xa, xb];
  const dl = lr(xl.closes, idxAtOrBefore(xl.dates, later), L.m), dg = lr(xg.closes, idxAtOrBefore(xg.dates, later), G.m);
  const ml = lr(xl.closes, L.m - cfg.momBars, L.m), mg = lr(xg.closes, G.m - cfg.momBars, G.m);
  const relSurp = L.surprise != null && G.surprise != null ? L.surprise - G.surprise : null;
  const tag: PEPair["tag"] = L.surprise == null || G.surprise == null ? "" : L.surprise > 0 && G.surprise < 0 ? "beat/miss" : L.surprise < 0 && G.surprise > 0 ? "against" : "";
  return {
    ym, date, lead: xl.ticker, lag: xg.ticker,
    leadPrint: L.reportDate, lagPrint: G.reportDate, leadReaction: L.reaction, lagReaction: G.reaction,
    gap: L.reaction - G.reaction, leadSurprise: L.surprise, lagSurprise: G.surprise, relSurp, tag,
    drift: dl != null && dg != null ? dl - dg : null, barsSince,
    mom: ml != null && mg != null ? ml - mg : null,
    fwd: L.fwd != null && G.fwd != null ? L.fwd - G.fwd : null,
  };
}

export interface PEResult { now: PEPair[]; months: PEPair[][]; asOf: string }

/** pairs: unordered [A, B] tickers (both must be in xs). */
export function computePairEarnings(xs: EMInputs[], pairs: Array<[string, string]>, cfg: PECfg): PEResult {
  const by = new Map(xs.filter((x) => x.closes.length >= 260).map((x) => [x.ticker, x]));
  // Per ticker: the leg at each month-end (keyed by ym) and now.
  const monthLegs = new Map<string, Map<string, Leg | null>>(), nowLegs = new Map<string, Leg | null>();
  const ymDate = new Map<string, string>();
  let asOf = "";
  for (const x of by.values()) {
    const n = x.closes.length, since = n - 1 - Math.round(cfg.years * 252) - cfg.h;
    const mm = new Map<string, Leg | null>();
    for (const m of monthEndIdx(x.dates)) if (m >= Math.max(252, since) && m < n - 1) {
      const ym = x.dates[m].slice(0, 7); mm.set(ym, legAt(x, m, cfg));
      if (!ymDate.has(ym) || x.dates[m] > ymDate.get(ym)!) ymDate.set(ym, x.dates[m]);
    }
    monthLegs.set(x.ticker, mm); nowLegs.set(x.ticker, legAt(x, n - 1, cfg));
    if (x.dates[n - 1] > asOf) asOf = x.dates[n - 1];
  }
  const live = pairs.filter(([a, b]) => a !== b && by.has(a) && by.has(b));
  const yms = [...ymDate.keys()].sort();
  const months: PEPair[][] = yms.map((ym) => {
    const out: PEPair[] = [];
    for (const [a, b] of live) {
      const la = monthLegs.get(a)!.get(ym), lb = monthLegs.get(b)!.get(ym);
      if (!la || !lb) continue;
      const p = pairAt(by.get(a)!, la, by.get(b)!, lb, ym, ymDate.get(ym)!, cfg);
      if (p) out.push(p);
    }
    return out;
  });
  const now: PEPair[] = [];
  for (const [a, b] of live) {
    const la = nowLegs.get(a), lb = nowLegs.get(b);
    if (!la || !lb) continue;
    const p = pairAt(by.get(a)!, la, by.get(b)!, lb, asOf.slice(0, 7), asOf, cfg);
    if (p) now.push(p);
  }
  now.sort((x, y) => y.gap - x.gap);
  return { now, months, asOf };
}

export interface PETest { k: string; label: string; hint: string; mean: number | null; t: number | null; hit: number | null; months: number; perMonth: number; kind: "ic" | "spread" }
/** Month-end tests on the pairs live at each month-end. */
export function validatePairEarnings(months: PEPair[][], h: number): { tests: PETest[]; decisions: number; months: number } {
  const lag = Math.max(0, Math.ceil(h / 21) - 1);
  const acc: Record<string, { v: number[]; n: number }> = {};
  const push = (k: string, v: number | null, n: number) => { if (v == null || !Number.isFinite(v)) return; (acc[k] ??= { v: [], n: 0 }).v.push(v); acc[k].n += n; };
  let decisions = 0, used = 0;
  // Symmetric IC: each pair enters in both orientations, so the pair's arbitrary order can't matter.
  const symIC = (c: Array<{ x: number; y: number }>) => (c.length >= 8 ? spearman([...c.map((q) => q.x), ...c.map((q) => -q.x)], [...c.map((q) => q.y), ...c.map((q) => -q.y)]) : null);
  for (const ps of months) {
    const c = ps.filter((p) => p.fwd != null);
    decisions += c.length; if (c.length) used++;
    const mean = (v: number[]) => (v.length ? v.reduce((a, x) => a + x, 0) / v.length : null);
    push("react", symIC(c.map((p) => ({ x: p.gap, y: p.fwd! }))), c.length);
    if (c.length) push("spread", mean(c.map((p) => p.fwd!)), c.length);
    const srt = [...c].sort((a, b) => b.gap - a.gap), top = srt.slice(0, Math.max(1, Math.floor(srt.length / 3)));
    if (c.length >= 3) push("top", mean(top.map((p) => p.fwd!)), top.length);
    const bm = c.filter((p) => p.tag !== "");
    // Beat − miss leg, whichever reacted better.
    if (bm.length) push("beatmiss", mean(bm.map((p) => (p.tag === "beat/miss" ? p.fwd! : -p.fwd!))), bm.length);
    push("surp", symIC(c.filter((p) => p.relSurp != null).map((p) => ({ x: p.relSurp!, y: p.fwd! }))), c.filter((p) => p.relSurp != null).length);
    push("drift", symIC(c.filter((p) => p.drift != null).map((p) => ({ x: p.drift!, y: p.fwd! }))), c.filter((p) => p.drift != null).length);
    push("mom", symIC(c.filter((p) => p.mom != null).map((p) => ({ x: p.mom!, y: p.fwd! }))), c.filter((p) => p.mom != null).length);
  }
  const DEF: Array<Omit<PETest, "mean" | "t" | "hit" | "months" | "perMonth">> = [
    { k: "react", label: "Relative reaction (IC)", hint: "lead − lag reaction vs the pair's next-h-bar relative return", kind: "ic" },
    { k: "spread", label: "Long lead / short lag", hint: "mean forward return of the better reactor minus the worse, all live pairs", kind: "spread" },
    { k: "top", label: "… widest third of gaps", hint: "the same, only the third of pairs with the biggest reaction gap that month", kind: "spread" },
    { k: "beatmiss", label: "Long beat / short miss", hint: "pairs where one leg beat and the other missed (surprise sign): beat leg − miss leg", kind: "spread" },
    { k: "surp", label: "Relative surprise (IC)", hint: "lead − lag surprise vs forward relative return", kind: "ic" },
    { k: "drift", label: "Drift since later print (IC)", hint: "the A ÷ B move since the later reaction close vs forward relative return", kind: "ic" },
    { k: "mom", label: "63-bar relative momentum (control)", hint: "no earnings at all — the plain trailing ratio return", kind: "ic" },
  ];
  const tests = DEF.map((d) => {
    const a = acc[d.k] ?? { v: [], n: 0 };
    return { ...d, mean: a.v.length ? a.v.reduce((x, y) => x + y, 0) / a.v.length : null, t: a.v.length >= 3 ? neweyWestT(a.v, lag) : null, hit: a.v.length ? (a.v.filter((x) => x > 0).length / a.v.length) * 100 : null, months: a.v.length, perMonth: a.v.length ? a.n / a.v.length : 0 };
  });
  return { tests, decisions, months: used };
}

/** All unordered pairs of the legs, optionally only within the same group. */
export function scopePairs(legs: string[], groupOf?: (t: string) => string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
    if (groupOf) { const g = groupOf(legs[i]); if (!g || g !== groupOf(legs[j])) continue; }
    out.push([legs[i], legs[j]]);
  }
  return out;
}
