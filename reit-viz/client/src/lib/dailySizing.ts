// Daily Ranks — ranks to suggested sizes (docs/daily-ranks-plan.md §5.4).
//
// Per name: conviction (its place in the pair list, toward its own side) × the absolute check
// (agrees / flat / disagrees) × volatility (group median ÷ own, held in a band), then each side is
// scaled to its target and capped, and what a cap cuts off is spread over the rest of that side.
// Sizes are % of the gross book (long + short = the gross target). The multipliers are fixed up
// front, not fitted. Pure: no imports, no fetch — the nightly job, the page and the tests share it.

export type Side = 1 | -1;

export const ABS_MULT = { agrees: 1, flat: 0.75, disagrees: 0.5 } as const;
export type AbsCheck = keyof typeof ABS_MULT;
export const VOL_BAND: readonly [number, number] = [0.5, 2];

export interface SizeInput {
  t: string;
  side: Side;
  /** Percentile in the pair list, 100 = ranked first. */
  pct: number;
  /** How its own (absolute) reading sits with its side; undefined = no reading (no change). */
  abs?: AbsCheck;
  /** Annualised volatility; null = unknown (no change). */
  vol: number | null;
  /** The largest position its trading volume supports, % of the book; null = no limit known. */
  capPct?: number | null;
}

export interface SizeOptions {
  /** Target for each side, % of the book. */
  longPct: number;
  shortPct: number;
  /** Largest position allowed, % of the book. */
  maxPct: number;
  useAbs?: boolean;
  useVol?: boolean;
}

export interface SizeRow {
  t: string;
  side: Side;
  /** Suggested size, % of the book, unsigned. */
  size: number;
  conviction: number;
  absMult: number;
  volMult: number;
  /** What held the size down, when something did. */
  cappedBy: "max" | "volume" | null;
}

export interface SizeResult {
  rows: SizeRow[];
  longPct: number;
  shortPct: number;
  /** A side that can't reach its target because every name on it is capped. */
  short: Array<{ side: Side; by: number }>;
}

/** Conviction 0..1: a long's percentile, or 100 minus it for a short. */
export function convictionOf(side: Side, pct: number): number {
  const p = Math.min(100, Math.max(0, pct)) / 100;
  return side > 0 ? p : 1 - p;
}

export function absCheck(side: Side, score: number, flat = 20): AbsCheck {
  if (Math.abs(score) < flat) return "flat";
  return Math.sign(score) === side ? "agrees" : "disagrees";
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Split `target` over `raw` in proportion, no share above its cap; what a cap cuts off goes to
 *  the names still under theirs. Returns the shares and whatever could not be placed. */
export function fillWithCaps(raw: number[], caps: number[], target: number): { out: number[]; left: number } {
  const n = raw.length, out = new Array<number>(n).fill(0);
  const open = new Set<number>();
  raw.forEach((r, i) => { if (r > 0 && caps[i] > 0) open.add(i); });
  let left = target;
  while (open.size && left > 1e-12) {
    let sum = 0;
    for (const i of open) sum += raw[i];
    const over = [...open].filter((i) => (raw[i] / sum) * left > caps[i] + 1e-12);
    if (!over.length) { for (const i of open) out[i] = (raw[i] / sum) * left; left = 0; break; }
    for (const i of over) { out[i] = caps[i]; left -= caps[i]; open.delete(i); }
  }
  return { out, left: Math.max(0, left) };
}

export function suggestSizes(names: SizeInput[], o: SizeOptions): SizeResult {
  const med = median(names.map((x) => x.vol).filter((v): v is number => v != null && v > 0));
  const rows: SizeRow[] = names.map((x) => ({
    t: x.t, side: x.side, size: 0,
    conviction: convictionOf(x.side, x.pct),
    absMult: o.useAbs === false || !x.abs ? 1 : ABS_MULT[x.abs],
    volMult: o.useVol === false || med == null || !(x.vol != null && x.vol > 0) ? 1 : Math.min(VOL_BAND[1], Math.max(VOL_BAND[0], med / x.vol)),
    cappedBy: null,
  }));
  const short: SizeResult["short"] = [];
  const totals = { long: 0, short: 0 };
  for (const side of [1, -1] as const) {
    const idx = rows.map((_, i) => i).filter((i) => rows[i].side === side);
    const target = side > 0 ? o.longPct : o.shortPct;
    const volCap = idx.map((i) => names[i].capPct ?? Infinity);
    const caps = volCap.map((c) => Math.min(c, o.maxPct));
    const { out, left } = fillWithCaps(idx.map((i) => rows[i].conviction * rows[i].absMult * rows[i].volMult), caps, target);
    idx.forEach((i, k) => {
      rows[i].size = out[k];
      if (out[k] > 0 && out[k] >= caps[k] - 1e-9) rows[i].cappedBy = volCap[k] < o.maxPct ? "volume" : "max";
    });
    const placed = out.reduce((a, b) => a + b, 0);
    if (side > 0) totals.long = placed; else totals.short = placed;
    if (left > 1e-6 && target > 0) short.push({ side, by: left });
  }
  return { rows, longPct: totals.long, shortPct: totals.short, short };
}

// ── A day's list → sizes against what you hold ──────────────────────────────

/** How a setup sizes its names. Kept with the setup; changing it doesn't touch the ranking or its history. */
export interface SizeSettings {
  /** Targets, % of the gross book. */
  longPct: number;
  shortPct: number;
  maxPct: number;
  /** × 0.75 when the stock's own reading is flat, × 0.5 when it points against the position. */
  useAbs: boolean;
  /** Smaller for jumpy stocks, larger for calm ones. */
  useVol: boolean;
  /** No larger than its trading volume supports. */
  useCap: boolean;
  /** Size only the names your Book holds; their places still come from the whole list. */
  heldOnly: boolean;
  /** Changes smaller than this are left alone, % of the book. */
  band: number;
}
export const DEFAULT_SIZES: SizeSettings = { longPct: 50, shortPct: 50, maxPct: 5, useAbs: true, useVol: true, useCap: true, heldOnly: false, band: 0.25 };

/** Anything stored or typed → usable settings. */
export function normalizeSizes(v: any): SizeSettings {
  const d = DEFAULT_SIZES, num = (x: any, lo: number, hi: number, or: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x * 100) / 100)) : or), on = (x: any, or: boolean) => (typeof x === "boolean" ? x : or);
  return { longPct: num(v?.longPct, 0, 500, d.longPct), shortPct: num(v?.shortPct, 0, 500, d.shortPct), maxPct: num(v?.maxPct, 0.1, 100, d.maxPct), useAbs: on(v?.useAbs, d.useAbs), useVol: on(v?.useVol, d.useVol), useCap: on(v?.useCap, d.useCap), heldOnly: on(v?.heldOnly, d.heldOnly), band: num(v?.band, 0, 10, d.band) };
}

/** One ranked name, with what your Book says about it. */
export interface SizeName {
  t: string;
  /** Average margin over its pairs, −100…+100; its sign picks the side of a name you don't hold. */
  s: number;
  /** Place among the names it is compared with, and how many they are. */
  place: number;
  of: number;
  /** Own reading and yearly volatility. */
  a: number | null;
  v: number | null;
  /** Your side and size, when the Book holds it. */
  held: Side | null;
  now: number | null;
  /** Largest size its trading volume supports, % of the book; null = not known. */
  capPct: number | null;
}

export interface SizeLine extends SizeRow {
  held: Side | null;
  now: number | null;
  abs: AbsCheck | null;
  capPct: number | null;
  /** Suggested less current; null when the Book gives no size. Within the band it is "hold" and the size stays. */
  change: number | null;
  act: "hold" | "add" | "trim" | "close" | "open" | "unsized";
}
export interface SizePlan { lines: SizeLine[]; skipped: string[]; longPct: number; shortPct: number; short: SizeResult["short"];
  /** Sides where every name is at its limit, so the order no longer sets the sizes. */
  full: Side[] }

/** Your side stays yours; the ranking picks it for names you don't hold, and leaves out ones too close to call. */
export function planSizes(names: SizeName[], o: SizeSettings, tau = 0.1): SizePlan {
  const skipped: string[] = [], input: SizeInput[] = [], from: SizeName[] = [];
  for (const x of names) {
    if (o.heldOnly && x.held == null) continue;
    const side: Side | null = x.held ?? (Math.abs(x.s) < 100 * tau ? null : x.s > 0 ? 1 : -1);
    if (side == null) { skipped.push(x.t); continue; }
    from.push(x);
    input.push({ t: x.t, side, pct: x.of > 1 ? 100 * (1 - (x.place - 1) / (x.of - 1)) : 50, abs: x.a == null ? undefined : absCheck(side, x.a), vol: x.v, capPct: o.useCap ? x.capPct : null });
  }
  const r = suggestSizes(input, o);
  const lines = r.rows.map((row, i): SizeLine => {
    const x = from[i], change = x.held == null ? row.size : x.now == null ? null : row.size - x.now;
    const act = x.held == null ? "open" : change == null ? "unsized" : Math.abs(change) < Math.max(o.band, 0.005) ? "hold" : change > 0 ? "add" : row.size < 0.005 ? "close" : "trim";
    return { ...row, held: x.held, now: x.now, abs: input[i].abs ?? null, capPct: x.capPct, change, act };
  });
  const full = ([1, -1] as const).filter((s) => { const on = lines.filter((l) => l.side === s && l.conviction > 0); return on.length > 1 && on.every((l) => l.cappedBy); });
  return { lines, skipped, longPct: r.longPct, shortPct: r.shortPct, short: r.short, full };
}

/** Names on one side that move together: linked when their correlation is at least `at`. Largest first. */
export function movesTogether(lines: Array<{ t: string; side: Side; size: number }>, near: Record<string, Array<[string, number]>>, at = 0.8): Array<{ side: Side; names: string[]; size: number; lo: number; hi: number }> {
  const by = new Map(lines.filter((l) => l.size > 0).map((l) => [l.t, l])), seen = new Set<string>(), out: Array<{ side: Side; names: string[]; size: number; lo: number; hi: number }> = [];
  const links = new Map<string, Map<string, number>>();
  const link = (a: string, b: string, c: number) => { let m = links.get(a); if (!m) links.set(a, (m = new Map())); m.set(b, c); };
  for (const [a, list] of Object.entries(near)) for (const [b, c] of list) if (c >= at && by.has(a) && by.has(b) && by.get(a)!.side === by.get(b)!.side) { link(a, b, c); link(b, a, c); }
  for (const t of by.keys()) {
    if (seen.has(t)) continue;
    const names = [t]; seen.add(t);
    let lo = 1, hi = 0;
    for (let i = 0; i < names.length; i++) for (const [u, c] of links.get(names[i]) ?? []) { lo = Math.min(lo, c); hi = Math.max(hi, c); if (!seen.has(u)) { seen.add(u); names.push(u); } }
    if (names.length > 1) out.push({ side: by.get(t)!.side, names: names.sort((a, b) => by.get(b)!.size - by.get(a)!.size || a.localeCompare(b)), size: names.reduce((x, n) => x + by.get(n)!.size, 0), lo, hi });
  }
  return out.sort((a, b) => b.size - a.size);
}
