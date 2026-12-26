// Fiscal-year roll adjustment, shared by the client (lib/attribution and the pages
// built on it) and the server (Ranking's estimate revisions, shared/revisionMomentum).
// Moved here unchanged from client/src/lib/attribution.ts.
//
// FY1 / FY2 consensus series step forward a year at the Q4 report (mostly in
// February): FY1 takes over the old FY2 year and FY2 the year after. The step
// is the FY1→FY2 growth spread, not a revision, but a raw decomposition books
// it as an estimate "raise" (and the stored multiple drops by the same amount).
//
// Roll day t: the new FY1 is the old FY2 re-labelled (same fiscal year), so
// it matches the old FY2 better than an ordinary revision (FY1 and FY2 moving
// together) explains the day; rolls are also kept to the name's yearly roll
// season (see detectFyRolls). The genuine revision
// that day is ln(FY1[t] / FY2[t-1]) — that year re-estimated; the rest is the
// roll. Bloomberg uploads record the exact roll days ("fy_roll" events, from
// the FY1 period-end date); older data falls back to detection.
// Roll artifact:
//   FY1 basis artifact = FY2[t-1] / FY1[t-1]   (old spread)
//   FY2 basis artifact = FY2[t] / FY1[t]       (new spread)
// The adjustment chain-links the estimate across each roll (history rescaled,
// latest values untouched) and divides the multiple by the same factor, so
// P = M × E still holds on every date and the artifact moves out of Est.

export interface FyPoint { time: string; value: number }

export interface RollInfo {
  /** Roll dates (the first date carrying the new vintages). */
  dates: string[];
  /** Cumulative estimate factor per FY-series date: E_adj = E × factor. */
  factor: Map<string, number>;
}

/** Detect roll days from a family's FY1 + FY2 series and build the
 *  chain-link factors for `period` (FY1 or FY2). Pure — exported for tests. */
type FyRow = { time: string; f1: number; f2: number };

function fyRows(fy1: FyPoint[], fy2: FyPoint[]): FyRow[] {
  const m2 = new Map<string, number>();
  for (const p of fy2) if (Number.isFinite(p.value) && p.value > 0) m2.set(p.time, p.value);
  const rows: FyRow[] = [];
  for (const p of fy1) {
    const f2 = m2.get(p.time);
    if (f2 !== undefined && Number.isFinite(p.value) && p.value > 0) rows.push({ time: p.time, f1: p.value, f2 });
  }
  return rows;
}

/** Between uploads the price update moves the labels on at a company's Q4 report
 *  (shared/fyLabels.ts): FY1 takes the workbook's FY2 estimate and FY2, with no year above it
 *  in the workbook, keeps its own. Index of the first day of that closing stretch, where FY1 and
 *  FY2 are the same year and so exactly equal; −1 without one. Non-positive or missing
 *  values end the search. */
export function sameYearFrom(fy1: ArrayLike<number | null>, fy2: ArrayLike<number | null>): number {
  let i = Math.min(fy1.length, fy2.length) - 1;
  if (i < 1 || !(fy1[i]! > 0) || fy1[i] !== fy2[i]) return -1;
  while (i > 0 && fy1[i - 1] === fy2[i - 1]) i--;
  // It must start with FY1 stepping up (or down) to an FY2 that didn't move that day.
  return i > 0 && fy1[i - 1]! > 0 && fy2[i - 1] === fy2[i] ? i : -1;
}
const heldRoll = (rows: FyRow[]) => sameYearFrom(rows.map((r) => r.f1), rows.map((r) => r.f2));

/** Roll artifact on row i (see the section comment). */
function rollFactor(rows: FyRow[], i: number, period: "FY1" | "FY2"): number {
  return period === "FY1" ? rows[i - 1].f2 / rows[i - 1].f1 : rows[i].f2 / rows[i].f1;
}

function buildRollInfo(rows: FyRow[], rollAt: Map<number, number>): RollInfo {
  const factor = new Map<string, number>();
  let cum = 1;
  for (let i = rows.length - 1; i >= 0; i--) {
    factor.set(rows[i].time, cum);
    const k = rollAt.get(i);
    if (k !== undefined) cum *= k; // dates before the roll get the new vintage's scale
  }
  return { dates: [...rollAt.keys()].sort((a, b) => a - b).map((i) => rows[i].time), factor };
}

/** Roll factors at KNOWN roll dates (Bloomberg workbooks record the day FY1's
 *  fiscal-year end changes as the "fy_roll" event). Each date maps to the
 *  first FY row on or after it. */
export function fyRollsFromDates(
  fy1: FyPoint[],
  fy2: FyPoint[],
  period: "FY1" | "FY2",
  rollDates: string[],
): RollInfo {
  const rows = fyRows(fy1, fy2);
  const rollAt = new Map<number, number>();
  let i = 1;
  for (const d of [...rollDates].sort()) {
    while (i < rows.length && rows[i].time < d) i++;
    if (i >= rows.length) break;
    const k = rollFactor(rows, i, period);
    if (Number.isFinite(k) && Math.abs(Math.log(k)) <= 0.5) rollAt.set(i, k);
  }
  // The price update's own roll is after the workbook's last recorded one.
  const h = heldRoll(rows);
  if (h > 0) rollAt.set(h, rollFactor(rows, h, period));
  return buildRollInfo(rows, rollAt);
}

export function detectFyRolls(
  fy1: FyPoint[],
  fy2: FyPoint[],
  period: "FY1" | "FY2",
): RollInfo {
  const rows = fyRows(fy1, fy2);
  // Roll residual = |ln(FY1[t] / FY2[t-1])| (the new FY1 is the old FY2 re-labelled).
  // A candidate is a day that residual is small next to FY1's own move or next
  // to the parallel-revision residual |j2 − j1| (strength = the margin).
  type Cand = { i: number; strength: number; k: number; doy: number; year: string };
  const doyOf = (t: string) => {
    const d = new Date(`${t.slice(0, 10)}T00:00:00Z`);
    return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5);
  };
  const cands: Cand[] = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const j1 = Math.log(b.f1 / a.f1);
    const j2 = Math.log(b.f2 / a.f2);
    const cross = Math.log(b.f1 / a.f2);
    const oldSpread = Math.log(a.f2 / a.f1), newSpread = Math.log(b.f2 / b.f1);
    if (Math.max(Math.abs(j1), Math.abs(j2)) < 0.005) continue;           // nothing moved
    if (Math.abs(oldSpread) > 0.5 || Math.abs(newSpread) > 0.5) continue; // garbage guard
    // Either signature: the new FY1 ≈ old FY2 relative to FY1's own move (wide
    // spreads, both vintages stepping by the spread), or the roll explaining the
    // day better than a parallel revision (narrow old spread, FY2 jumping alone).
    const strength = Math.max(Math.abs(j1) - Math.abs(cross) / 0.6, Math.abs(j2 - j1) - Math.abs(cross));
    if (strength <= 0.002) continue;
    cands.push({ i, strength, k: rollFactor(rows, i, period), doy: doyOf(b.time), year: b.time.slice(0, 4) });
  }
  // Rolls recur once a year at about the same calendar date (the Q4 report).
  // Learn the name's roll season from its clearest yearly candidates and keep
  // only candidates near it — a one-off big FY2-only revision elsewhere in the
  // year is left alone.
  const bestByYear = new Map<string, Cand>();
  for (const c of cands) {
    const b = bestByYear.get(c.year);
    if (!b || c.strength > b.strength) bestByYear.set(c.year, c);
  }
  const strong = [...bestByYear.values()].filter((c) => c.strength >= 0.01);
  let season: number | null = null;
  if (strong.length >= 2) {
    // Circular median on the day-of-year: the candidate whose summed distance
    // to the others is smallest.
    const circ = (x: number, y: number) => { const d = Math.abs(x - y) % 365; return Math.min(d, 365 - d); };
    let best = Infinity;
    for (const c of strong) {
      const tot = strong.reduce((acc, o) => acc + circ(c.doy, o.doy), 0);
      if (tot < best) { best = tot; season = c.doy; }
    }
  }
  const inSeason = (c: Cand) => {
    if (season == null) return c.strength >= 0.01;
    const d = Math.abs(c.doy - season) % 365;
    return Math.min(d, 365 - d) <= 40;
  };
  // At most one roll per ~9 months: keep the clearest in-season candidate.
  const picked: Cand[] = [];
  for (const c of cands) {
    if (!inSeason(c)) continue;
    const last = picked[picked.length - 1];
    if (last && c.i - last.i < 190) {
      if (c.strength > last.strength) picked[picked.length - 1] = c;
      continue;
    }
    picked.push(c);
  }
  const rollAt = new Map(picked.map((c) => [c.i, c.k]));
  const h = heldRoll(rows); // exact, so it needs no season
  if (h > 0) rollAt.set(h, rollFactor(rows, h, period));
  return buildRollInfo(rows, rollAt);
}

/** Factor lookup forward-filled onto ascending dates. */
export function rollFactorsOn(dates: string[], info: RollInfo): number[] {
  const keys = [...info.factor.keys()].sort();
  const out: number[] = [];
  let k = 0, cur = keys.length ? info.factor.get(keys[0])! : 1;
  for (const d of dates) {
    while (k < keys.length && keys[k] <= d) { cur = info.factor.get(keys[k])!; k++; }
    out.push(cur);
  }
  return out;
}
