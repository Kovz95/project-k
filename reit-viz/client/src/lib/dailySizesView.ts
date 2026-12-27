// Daily Ranks › Sizes: what the tab shows, moved as it stood from components/dailyRanks/SizesTab.tsx (the Book's sides,
// the sizing input, the lines with their tier, the totals, where it leans and why a side stops short), and the Today
// rows it reads (components/dailyRanks/TodayTab.tsx), so the tab and the connector's daily_ranks share one definition.
import { aloneRanks, type DailyRow } from "@/lib/dailyRank";
import { expectedMove } from "@/lib/dailyRankRecord";
import type { DailyLatest } from "@/lib/dailyRanksApi";
import { planSizes, type Side, type SizeLine, type SizePlan, type SizeSettings } from "@/lib/dailySizing";
import { basisValue, effectiveAdvMM, maxPositionPct, type CapacityConfig, type SizingTier } from "@/lib/liquidityCapacity";
import type { AdvMap } from "@/lib/workbookAdv";

export const ADV_WINDOW = 63;
export const p2 = (x: number | null | undefined) => (x == null ? "—" : `${x.toFixed(2)}%`);
export const p1 = (x: number) => `${x.toFixed(1)}%`;
export const plus = (x: number, dp = 2) => { const s = Math.abs(x).toFixed(dp); return `${Number(s) === 0 ? "" : x > 0 ? "+" : "−"}${s}%`; };
export const sideWord = (s: Side) => (s > 0 ? "Long" : "Short");
export const ACT: Record<SizeLine["act"], string> = { hold: "Hold", add: "Add", trim: "Trim", close: "Take to zero", open: "New", unsized: "No size in Book" };

export interface TodayRow extends DailyRow {
  name: string; kind: string; side: "Long" | "Short" | ""; d1: number | null; w1: number | null; own: number | null; exp: number | null;
}
type BookSides = { longs: Array<{ t: string; w: number | null }>; shorts: Array<{ t: string; w: number | null }> };

/** The Today tab's rows: the newest list with each name's label, group, Book side, moves and place on its own reading. */
export function todayRowsOf(d: DailyLatest, book: BookSides): TodayRow[] {
  const own = aloneRanks(d.run?.names ?? []), L = new Set(book.longs.map((p) => p.t.toUpperCase())), S = new Set(book.shorts.map((p) => p.t.toUpperCase()));
  const model = d.test?.h21.model ?? null;
  return (d.run?.names ?? []).map((r) => ({
    ...r, name: d.labels[r.t] ?? r.t, kind: r.g ?? d.kinds[r.t] ?? "", side: L.has(r.t) ? "Long" as const : S.has(r.t) ? "Short" as const : "" as const,
    d1: d.prev?.places[r.t] === undefined ? null : d.prev.places[r.t] - r.r, w1: d.week?.places[r.t] === undefined ? null : d.week.places[r.t] - r.r,
    own: own.get(r.t) ?? null, exp: model && model.per100 > 0 && r.a != null ? expectedMove(model, r.a) : null,
  }));
}

export type Held = Map<string, { side: Side; w: number | null }>;
/** The Book's names, its side and size for each (a name the Book holds long and short is long). */
export const heldOf = (book: BookSides): Held => new Map<string, { side: Side; w: number | null }>([...book.shorts.map((p) => [p.t, { side: -1 as Side, w: p.w }] as const), ...book.longs.map((p) => [p.t, { side: 1 as Side, w: p.w }] as const)]);

/** The sizing plan of the newest list: each name's place within its group (else the list), its own reading and
 *  volatility, the Book's side and size, and the largest size its trading volume supports. */
export function sizePlanOf(run: NonNullable<DailyLatest["run"]>, held: Held, adv: AdvMap | null, cfg: CapacityConfig, o: SizeSettings, tau: number): SizePlan {
  return planSizes(run.names.map((x) => ({
    t: x.t, s: x.s, place: x.gr ?? x.r, of: x.gn ?? run.names.length, a: x.a, v: x.v,
    held: held.get(x.t)?.side ?? null, now: held.get(x.t)?.w ?? null,
    capPct: adv ? maxPositionPct(cfg, effectiveAdvMM(cfg, basisValue(adv.get(x.t), cfg.advBasis))) : null,
  })), o, tau);
}

export interface SizeRowView extends SizeLine { rank: number; name: string; kind: string; s: number; a: number | null; v: number | null; against: boolean; tier: string }
/** The tab's table: each sized line with its row, whether the Book's side is against the list, and its tier. */
export function sizeLinesOf(plan: SizePlan, info: Map<string, Pick<TodayRow, "r" | "name" | "kind" | "s" | "a" | "v">>, tiers: SizingTier[], tau: number): SizeRowView[] {
  return plan.lines.map((l) => {
    const r = info.get(l.t)!;
    return { ...l, rank: r.r, name: r.name, kind: r.kind, s: r.s, a: r.a, v: r.v, against: l.held != null && r.s * l.side < -100 * tau, tier: tiers.find((t) => l.size >= t.pct - 1e-9)?.label ?? (l.size > 0 ? "below" : "") };
  });
}

/** The totals the tab reads: the Book's sizes now on each side, what part of the target goes to names not held, Book
 *  positions not on the list, names with no volume figure, and the changes "Copy to my Book" would make. */
export function sizeSummaryOf(lines: SizeRowView[], run: NonNullable<DailyLatest["run"]>, held: Held, info: Map<string, unknown>, o: SizeSettings, adv: AdvMap | null) {
  type Row = SizeRowView;
  const sum = (side: Side, of: (l: Row) => number | null) => lines.filter((l) => l.side === side).reduce((a, l) => a + (of(l) ?? 0), 0);
  const now = { long: sum(1, (l) => l.now), short: sum(-1, (l) => l.now) };
  const sized = lines.some((l) => l.now != null), inBook = run.names.filter((x) => held.has(x.t)).length, anyHeld = inBook > 0;
  // With names you don't hold on the list, part of the target goes to them.
  const elsewhere = lines.filter((l) => l.held == null).reduce((a, l) => a + l.size, 0);
  const off = [...held].filter(([t]) => !info.has(t)), offPct = off.reduce((a, [, p]) => a + (p.w ?? 0), 0);
  const noVol = o.useCap && adv ? lines.filter((l) => l.capPct == null).length : 0;
  const changes = lines.filter((l) => l.held != null && l.act !== "hold" && l.act !== "open");
  return { now, sized, inBook, anyHeld, elsewhere, off, offPct, noVol, changes };
}

/** Where the suggested book leans: long, short and net by group, the most leaning first. */
export function sizeTiltsOf(lines: SizeRowView[]) {
  const m = new Map<string, { long: number; short: number; n: number }>();
  for (const l of lines) { const k = l.kind || "Not classified", x = m.get(k) ?? { long: 0, short: 0, n: 0 }; if (l.side > 0) x.long += l.size; else x.short += l.size; if (l.size > 0) x.n++; m.set(k, x); }
  return [...m].map(([k, x]) => ({ k, ...x, net: x.long - x.short })).filter((x) => x.n).sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.long + b.short - a.long - a.short);
}

/** The totals table (in the Book now, suggested, target), the Book's own totals, and the targets that would bring the
 *  net back when one side can't fill. */
export function sizeBalanceOf(plan: SizePlan, o: SizeSettings, now: { long: number; short: number }, sized: boolean) {
  const totals: Array<[string, number, number, number]> = [["Long", now.long, plan.longPct, o.longPct], ["Short", now.short, plan.shortPct, o.shortPct], ["Gross", now.long + now.short, plan.longPct + plan.shortPct, o.longPct + o.shortPct], ["Net", now.long - now.short, plan.longPct - plan.shortPct, o.longPct - o.shortPct]];
  const match = { longPct: Math.round(10 * now.long) / 10, shortPct: Math.round(10 * now.short) / 10 };
  // A side that can't fill leaves the book leaning. The other side, shrunk to keep the net you asked for:
  const netAsked = o.longPct - o.shortPct, down1 = (x: number) => Math.floor(10 * x) / 10;
  const bothFit = Math.min(plan.longPct, plan.shortPct + netAsked), evened = plan.short.length && bothFit > 0.1 && bothFit - netAsked > 0.1 && Math.abs(plan.longPct - plan.shortPct - netAsked) > 0.5 ? { longPct: down1(bothFit), shortPct: down1(bothFit - netAsked) } : null;
  const canMatch = sized && match.longPct + match.shortPct >= 5 && (Math.abs(match.longPct - o.longPct) >= 1 || Math.abs(match.shortPct - o.shortPct) >= 1);
  return { totals, match, evened, canMatch };
}

/** Why a side stops short of its target or no longer follows the ranking; null when it doesn't. */
export function sideLimitText(plan: SizePlan, lines: SizeRowView[], side: Side): string | null {
  const by = plan.short.find((x) => x.side === side)?.by ?? 0, full = plan.full.includes(side);
  if (!by && !full) return null;
  const on = lines.filter((l) => l.side === side && l.cappedBy), vol = on.filter((l) => l.cappedBy === "volume").length, word = side > 0 ? "long" : "short";
  const why = !lines.some((l) => l.side === side) ? `No name is on the ${word} side` : full ? `Every ${word} is at its limit (${[vol ? `${vol} by trading volume` : "", on.length - vol ? `${on.length - vol} by the largest size allowed` : ""].filter(Boolean).join(", ")}), so the ranking isn't deciding sizes there` : "";
  return `${why}${by ? `${why ? ", and the" : `The ${word}`} side stops ${p1(by)} short of its target` : ""}.`;
}

/** The notes under the totals, as the tab writes them. */
export const offText = (n: number, offPct: number) => `${n} Book position${n === 1 ? " isn't" : "s aren't"} on this list${offPct > 0 ? ` (${p1(offPct)} of the book)` : ""} and ${n === 1 ? "isn't" : "aren't"} counted here.`;
export const UNSIZED_TEXT = "Your Book has no sizes yet, so there is nothing to compare with.";
export const skippedText = (skipped: string[]) => `${skipped.length} name${skipped.length === 1 ? " is" : "s are"} too close to call, so ${skipped.length === 1 ? "it gets" : "they get"} no size: ${skipped.slice(0, 12).join(", ")}${skipped.length > 12 ? ` and ${skipped.length - 12} more` : ""}.`;
export const VOLUME_FAILED_TEXT = "Some trading volumes couldn't be read, so those sizes aren't limited by volume.";
export const noVolText = (n: number) => `${n} name${n === 1 ? " has" : "s have"} no volume figure, so volume doesn't limit ${n === 1 ? "it" : "them"}.`;

/** Daily dollar volume by name: the nightly figures, then a direct read for what they lack. */
export async function sizesAdv(want: string[], bulkOf: () => Promise<AdvMap>, read: (missing: string[]) => Promise<AdvMap>): Promise<{ map: AdvMap; failed: boolean }> {
  const bulk = await bulkOf(), missing = want.filter((t) => !bulk.has(t));
  const more = missing.length ? await read(missing).catch(() => null) : new Map();
  return { map: new Map([...bulk, ...(more ?? [])]), failed: !more };
}
