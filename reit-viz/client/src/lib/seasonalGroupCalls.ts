// Seasonal group calls — the pure engine (docs/seasonal-group-calls-plan.md, phase G0).
//
// Rolls the Seasonal Patterns page's live / upcoming windows up into group-level
// calls at every classification level: "Self-Storage tends to outperform from now
// to Dec 15", "Office tends to lag over the next two weeks".
//
//   votes    a single name's window = an ABSOLUTE vote for that name (+1 bull / −1 bear);
//            a name ÷ equal-weight-rest-of-scope window (lib/excessBars) = an EXCESS vote;
//            a pair A/B window = a RELATIVE vote: A +1 and B −1 (bull), reversed (bear);
//            an auto-basket window = an absolute vote for its group (shown, not tested).
//            Weight = min(|t|, 4) / 2.
//   roll-up  per level and group: weighted bull / bear, distinct voting names, distinct
//            counter-parties (pairs); a pair with both legs in the same group is dropped
//            at that level (it says nothing about the group vs the rest).
//   test     is the group more one-sided than the pool in the same section (live / upcoming)
//            and stream (relative / absolute)? Permutation test — shuffle which group each
//            name belongs to (sizes kept) — so market-wide seasonality (everything up in
//            December) is not a call. Benjamini–Hochberg across every test run.
//   call     breadth gate (≥ minNames voting names, ≥ minShareOfMembers of the group, and
//            ≥ minCounters counter-parties for relative) AND q ≤ qCall; "lean" when p ≤ pLean.
//
// Pure — no DOM, no React — so the worker and scripts/test-seasonal-group-calls.ts share it.
// The page builds the inputs (lib/seasonalGroupInputs.ts) from the same visible rows its
// tables use.

/** rel = pair windows (A vs B); ex = a name vs the equal-weight rest of the scope; abs = plain price windows. */
export type SGStream = "rel" | "ex" | "abs";
export type SGSection = "live" | "upcoming";

/** One relevant window, already placed in time by the caller. */
export interface SGWindowIn {
  /** Row subject ("EXR", "EXR/O", basket display name). */
  subject: string;
  kind: "single" | "pair" | "basket" | "excess" | "within";
  /** single / excess: [name]; pair: [numerator, denominator]; basket: []. */
  legs: string[];
  /** basket: the classification group it stands for; within: the name's own group. */
  basketGroup?: { level: string; value: string } | null;
  bullish: boolean;
  tStat: number;
  /** Days from today (negative = already started). */
  daysUntilStart: number;
  daysUntilEnd: number;
  /** Window label for display ("Nov 15 → Dec 20"). */
  label: string;
  /** Live and moving against its pattern so far. */
  against?: boolean;
}

export interface SGMeta { ticker: string; [level: string]: string | undefined }

export interface SGSettings {
  levels: string[];
  minNames: number;
  minShareOfMembers: number;
  minCounters: number;
  /** Relative stream, leave-one-group-out: with any ONE counter-group's votes removed the
   *  share must stay on the same side of the pool by at least this much ("Office loses
   *  only to Storage" is Storage's call, not Office's). Skipped at two-group levels. */
  robustMargin: number;
  qCall: number;
  pLean: number;
  permutations: number;
  seed: number;
  /** Cap on |t| in the vote weight. */
  tCap: number;
  /** Names in the page's pair set. When given, pair-window (rel) breadth is judged against the
   *  group's names that are actually legs — a 32-leg set spread over 16 groups has ~2 per group,
   *  and "2 of 6 members" would make every pair row thin by construction. */
  pairLegs?: string[];
}

export const SG_DEFAULTS: Omit<SGSettings, "levels"> = {
  minNames: 3,
  minShareOfMembers: 0.4,
  minCounters: 3,
  robustMargin: 0.05,
  qCall: 0.1,
  pLean: 0.1,
  permutations: 2000,
  seed: 7,
  tCap: 4,
};

export interface SGVote {
  /** The name the vote is about (absent for basket votes). */
  name?: string;
  /** Basket votes: the group directly. */
  group?: { level: string; value: string };
  /** Pairs: the other leg. */
  counter?: string;
  stream: SGStream;
  section: SGSection;
  sign: 1 | -1;
  weight: number;
  start: number;
  end: number;
  subject: string;
  label: string;
  against: boolean;
}

export type SGStatus = "call" | "lean" | "none" | "thin";

export interface SGGroupRow {
  section: SGSection;
  stream: SGStream;
  level: string;
  group: string;
  /** Weighted share of bullish votes in this group, and the pool's. */
  share: number;
  poolShare: number;
  direction: "out" | "under" | "flat";
  wBull: number;
  wBear: number;
  nVotes: number;
  names: string[];
  /** Group size the breadth gate used: scope members, or (pair windows with a pair set) its legs. */
  members: number;
  counters: string[];
  p: number;
  q: number;
  status: SGStatus;
  /** Why it is thin (breadth gate), when status = "thin". */
  thinWhy?: string;
  /** Days from today where most of the group's windows overlap. */
  period: { start: number; end: number; depth: number; n: number } | null;
  /** Basket windows for this exact group (absolute, shown only). */
  basketVotes: { bull: number; bear: number };
  votes: SGVote[];
}

export interface SGLevelInfo { level: string; groups: number; contrast: boolean }

export interface SGResult {
  levels: SGLevelInfo[];
  rows: SGGroupRow[];
  counts: Record<SGSection, Record<SGStream, number>>;
  tests: number;
}

// ── Votes ────────────────────────────────────────────────────────────────────

export function windowVotes(windows: SGWindowIn[], tCap = SG_DEFAULTS.tCap): SGVote[] {
  const out: SGVote[] = [];
  for (const w of windows) {
    if (w.daysUntilEnd < 0) continue; // ended (the Upcoming pool keeps a week of these)
    const section: SGSection = w.daysUntilStart <= 0 ? "live" : "upcoming";
    const weight = Math.min(Math.abs(w.tStat) || 0, tCap) / 2;
    if (!(weight > 0)) continue;
    const s: 1 | -1 = w.bullish ? 1 : -1;
    const base = { section, weight, start: w.daysUntilStart, end: w.daysUntilEnd, subject: w.subject, label: w.label, against: !!w.against };
    if (w.kind === "single" && w.legs[0]) out.push({ ...base, name: w.legs[0], stream: "abs", sign: s });
    else if (w.kind === "excess" && w.legs[0]) out.push({ ...base, name: w.legs[0], stream: "ex", sign: s });
    else if (w.kind === "pair" && w.legs.length === 2 && w.legs[0] !== w.legs[1]) {
      out.push({ ...base, name: w.legs[0], counter: w.legs[1], stream: "rel", sign: s });
      out.push({ ...base, name: w.legs[1], counter: w.legs[0], stream: "rel", sign: (-s) as 1 | -1 });
    } else if (w.kind === "basket" && w.basketGroup) out.push({ ...base, group: w.basketGroup, stream: "abs", sign: s });
  }
  return out;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Benjamini–Hochberg q-values (same order as `p`). */
export function bhAdjust(p: number[]): number[] {
  const n = p.length;
  const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b]);
  const q = new Array<number>(n);
  let min = 1;
  for (let r = n - 1; r >= 0; r--) {
    const i = idx[r];
    min = Math.min(min, (p[i] * n) / (r + 1));
    q[i] = Math.min(1, min);
  }
  return q;
}

/** The day interval covered by the most windows (ties → earliest), with depth / n. */
export function overlapPeriod(spans: { start: number; end: number }[]): { start: number; end: number; depth: number; n: number } | null {
  if (!spans.length) return null;
  const ev: [number, number][] = [];
  for (const s of spans) { ev.push([s.start, 1]); ev.push([s.end + 1, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let depth = 0, best = 0, bestStart = spans[0].start, bestEnd = spans[0].end;
  for (let i = 0; i < ev.length; i++) {
    depth += ev[i][1];
    const nextAt = i + 1 < ev.length ? ev[i + 1][0] : ev[i][0];
    if (depth > best && nextAt > ev[i][0]) { best = depth; bestStart = ev[i][0]; bestEnd = nextAt - 1; }
  }
  return { start: bestStart, end: bestEnd, depth: best, n: spans.length };
}

interface Agg { wBull: number; wTot: number; names: Set<string>; counters: Set<string> }

/** Per-group weighted bull / total under an assignment name → group (pairs inside one group dropped). */
function aggregate(votes: SGVote[], assign: Map<string, string>): Map<string, Agg> {
  const out = new Map<string, Agg>();
  for (const v of votes) {
    if (!v.name) continue;
    const g = assign.get(v.name);
    if (!g) continue;
    if (v.counter !== undefined) { const gc = assign.get(v.counter); if (gc === g) continue; }
    let a = out.get(g);
    if (!a) { a = { wBull: 0, wTot: 0, names: new Set(), counters: new Set() }; out.set(g, a); }
    a.wTot += v.weight;
    if (v.sign > 0) a.wBull += v.weight;
    a.names.add(v.name);
    if (v.counter) a.counters.add(v.counter);
  }
  return out;
}

// ── Roll-up + test ───────────────────────────────────────────────────────────

/**
 * Group rows for every (section, stream, level, group) with votes. `scope` = the
 * names the page is looking at (group sizes and the permutation universe).
 */
export function groupCalls(windows: SGWindowIn[], metas: SGMeta[], scope: string[], settingsIn: Partial<SGSettings> & { levels: string[] }): SGResult {
  const s: SGSettings = { ...SG_DEFAULTS, ...settingsIn };
  const votes = windowVotes(windows, s.tCap);
  const metaBy = new Map(metas.map((m) => [m.ticker, m]));
  const scopeSet = new Set(scope);
  const pairLegSet = s.pairLegs && s.pairLegs.length ? new Set(s.pairLegs) : null;
  const counts: SGResult["counts"] = { live: { rel: 0, ex: 0, abs: 0 }, upcoming: { rel: 0, ex: 0, abs: 0 } };
  for (const v of votes) counts[v.section][v.stream]++;
  const rows: SGGroupRow[] = [];
  const levels: SGLevelInfo[] = [];
  const rand = rng(s.seed);

  for (const level of s.levels) {
    // Assignment over the scope (names without a value at this level drop out).
    const assign = new Map<string, string>();
    for (const t of scopeSet) { const g = metaBy.get(t)?.[level]; if (g) assign.set(t, g); }
    const members = new Map<string, number>();
    for (const g of assign.values()) members.set(g, (members.get(g) ?? 0) + 1);
    const contrast = members.size > 1;
    levels.push({ level, groups: members.size, contrast });
    if (!contrast) continue;
    const names = [...assign.keys()];
    const groupsArr = names.map((n) => assign.get(n)!);

    for (const section of ["live", "upcoming"] as SGSection[]) {
      for (const stream of ["ex", "rel", "abs"] as SGStream[]) {
        const vs = votes.filter((v) => v.section === section && v.stream === stream && v.name && assign.has(v.name));
        const basket = votes.filter((v) => v.section === section && v.stream === "abs" && v.group?.level === level);
        if (!vs.length) continue;
        const obs = aggregate(vs, assign);
        let pBull = 0, pTot = 0;
        for (const a of obs.values()) { pBull += a.wBull; pTot += a.wTot; }
        const poolShare = pTot > 0 ? pBull / pTot : NaN;
        // Permutation null: shuffle the group labels across the scope names (sizes kept).
        const ge = new Map<string, number>(), le = new Map<string, number>();
        const shareOf = (a: Agg) => (a.wTot > 0 ? a.wBull / a.wTot : NaN);
        const perm = groupsArr.slice();
        const pa = new Map<string, string>();
        for (let k = 0; k < s.permutations; k++) {
          for (let i = perm.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const tmp = perm[i]; perm[i] = perm[j]; perm[j] = tmp; }
          pa.clear();
          for (let i = 0; i < names.length; i++) pa.set(names[i], perm[i]);
          const agg = aggregate(vs, pa);
          for (const [g, a0] of obs) {
            const o = shareOf(a0), a = agg.get(g);
            if (!a) continue;
            const x = shareOf(a);
            if (x >= o - 1e-12) ge.set(g, (ge.get(g) ?? 0) + 1);
            if (x <= o + 1e-12) le.set(g, (le.get(g) ?? 0) + 1);
          }
        }
        for (const [g, a] of obs) {
          const share = shareOf(a);
          const direction: SGGroupRow["direction"] = share > poolShare + 1e-9 ? "out" : share < poolShare - 1e-9 ? "under" : "flat";
          const tail = direction === "under" ? le.get(g) ?? 0 : ge.get(g) ?? 0;
          // Two-sided: the direction is read off the data, so the one-sided tail is doubled.
          const p = direction === "flat" ? 1 : Math.min(1, (2 * (1 + tail)) / (1 + s.permutations));
          const mem = members.get(g) ?? 0;
          // Pair windows: breadth against the group's names that are legs in the pair set
          // (min names scales down for small groups, never below 2 — one name is not a group).
          const legsIn = stream === "rel" && pairLegSet ? names.filter((t) => pairLegSet.has(t) && assign.get(t) === g).length : mem;
          const needNames = stream === "rel" && pairLegSet ? Math.max(2, Math.min(s.minNames, legsIn)) : s.minNames;
          const unit = stream === "rel" && pairLegSet ? "legs" : "members";
          const thin: string[] = [];
          if (stream === "rel" && pairLegSet && legsIn < 2) thin.push(`${legsIn} leg${legsIn === 1 ? "" : "s"} in the pair set (< 2)`);
          else if (a.names.size < needNames) thin.push(`${a.names.size} voting name${a.names.size === 1 ? "" : "s"} (< ${needNames})`);
          if (legsIn > 0 && a.names.size / legsIn < s.minShareOfMembers) thin.push(`${a.names.size} of ${legsIn} ${unit} (< ${Math.round(s.minShareOfMembers * 100)}%)`);
          if (stream === "rel" && a.counters.size < s.minCounters) thin.push(`${a.counters.size} counter-part${a.counters.size === 1 ? "y" : "ies"} (< ${s.minCounters})`);
          if (stream === "rel" && members.size > 2 && direction !== "flat") {
            // Leave-one-counter-group-out: the call must not rest on one other group.
            const mine = vs.filter((v) => assign.get(v.name!) === g && v.counter !== undefined && assign.get(v.counter) !== g);
            const cgs = [...new Set(mine.map((v) => assign.get(v.counter!)!))];
            for (const cg of cgs) {
              let wb = 0, wt = 0;
              for (const v of mine) if (assign.get(v.counter!) !== cg) { wt += v.weight; if (v.sign > 0) wb += v.weight; }
              const sh = wt > 0 ? wb / wt : NaN;
              const holds = direction === "out" ? sh >= poolShare + s.robustMargin : sh <= poolShare - s.robustMargin;
              if (!holds) { thin.push(`rests on ${cg} (without it: ${Number.isFinite(sh) ? Math.round(sh * 100) + "%" : "no votes"} vs pool ${Math.round(poolShare * 100)}%)`); break; }
            }
          }
          const gv = vs.filter((v) => assign.get(v.name!) === g && !(v.counter !== undefined && assign.get(v.counter) === g));
          const bv = basket.filter((v) => v.group!.value === g);
          rows.push({
            section, stream, level, group: g, share, poolShare, direction,
            wBull: a.wBull, wBear: a.wTot - a.wBull, nVotes: gv.length,
            names: [...a.names].sort(), members: legsIn, counters: [...a.counters].sort(),
            p, q: NaN, status: thin.length ? "thin" : "none", thinWhy: thin.length ? thin.join("; ") : undefined,
            period: overlapPeriod(gv.map((v) => ({ start: v.start, end: v.end }))),
            basketVotes: { bull: bv.filter((v) => v.sign > 0).length, bear: bv.filter((v) => v.sign < 0).length },
            votes: gv,
          });
        }
      }
    }
  }

  // BH across every test that passed the breadth gate.
  const tested = rows.filter((r) => r.status !== "thin" && r.direction !== "flat");
  const q = bhAdjust(tested.map((r) => r.p));
  tested.forEach((r, i) => {
    r.q = q[i];
    r.status = r.q <= s.qCall ? "call" : r.p <= s.pLean ? "lean" : "none";
  });
  const rank = (r: SGGroupRow) => (r.status === "call" ? 0 : r.status === "lean" ? 1 : r.status === "none" ? 2 : 3);
  rows.sort((a, b) => rank(a) - rank(b) || (a.q || 1) - (b.q || 1) || a.p - b.p || Math.abs(b.share - b.poolShare) - Math.abs(a.share - a.poolShare));
  return { levels, rows, counts, tests: tested.length };
}

// ── Pairs from scope (G2) ────────────────────────────────────────────────────

/** Up to `cap` legs from `scope`, round-robin across the groups at `level` (page order
 *  inside a group) so every group is represented when the scope is bigger than the cap. */
export function spreadLegs(scope: string[], metas: SGMeta[], level: string, cap = 32): string[] {
  if (scope.length <= cap) return scope.slice();
  const by = new Map(metas.map((m) => [m.ticker, m]));
  const groups = new Map<string, string[]>();
  for (const t of scope) { const g = by.get(t)?.[level] ?? "—"; const a = groups.get(g) ?? []; a.push(t); groups.set(g, a); }
  const queues = [...groups.values()].sort((a, b) => b.length - a.length);
  const out: string[] = [];
  for (let round = 0; out.length < cap; round++) {
    let added = false;
    for (const q of queues) { if (round < q.length && out.length < cap) { out.push(q[round]); added = true; } }
    if (!added) break;
  }
  return out;
}

// ── Inside each group: who leads / lags its own peers ─────────────────────────

/** A name's window on name ÷ its own group's other members (kind "within"). */
export interface SGWithinEntry { name: string; bullish: boolean; tStat: number; section: SGSection; label: string; start: number; end: number; against: boolean }
export interface SGWithinGroup { level: string; group: string; leaders: SGWithinEntry[]; laggards: SGWithinEntry[] }

/** Leaders (bullish vs peers) and laggards (bearish) per group and section, strongest first.
 *  Descriptive only: a name beating its own group says nothing about the group vs the rest. */
export function withinGroupLeaders(windows: SGWindowIn[]): Record<SGSection, SGWithinGroup[]> {
  const out: Record<SGSection, Map<string, SGWithinGroup>> = { live: new Map(), upcoming: new Map() };
  for (const w of windows) {
    if (w.kind !== "within" || !w.legs[0] || !w.basketGroup || w.daysUntilEnd < 0) continue;
    const section: SGSection = w.daysUntilStart <= 0 ? "live" : "upcoming";
    const key = `${w.basketGroup.level}|${w.basketGroup.value}`;
    let g = out[section].get(key);
    if (!g) { g = { level: w.basketGroup.level, group: w.basketGroup.value, leaders: [], laggards: [] }; out[section].set(key, g); }
    const e: SGWithinEntry = { name: w.legs[0], bullish: w.bullish, tStat: w.tStat, section, label: w.label, start: w.daysUntilStart, end: w.daysUntilEnd, against: !!w.against };
    (w.bullish ? g.leaders : g.laggards).push(e);
  }
  const finish = (m: Map<string, SGWithinGroup>) => [...m.values()].map((g) => {
    // One entry per name (its strongest window), strongest first.
    const best = (arr: SGWithinEntry[]) => [...arr.reduce((mp, e) => { const p = mp.get(e.name); if (!p || Math.abs(e.tStat) > Math.abs(p.tStat)) mp.set(e.name, e); return mp; }, new Map<string, SGWithinEntry>()).values()].sort((a, b) => Math.abs(b.tStat) - Math.abs(a.tStat));
    return { ...g, leaders: best(g.leaders), laggards: best(g.laggards) };
  }).sort((a, b) => (b.leaders.length + b.laggards.length) - (a.leaders.length + a.laggards.length) || a.group.localeCompare(b.group));
  return { live: finish(out.live), upcoming: finish(out.upcoming) };
}
