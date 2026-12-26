// Daily Ranks' words (moved from lib/dailyRanksClient.ts as they stood, which re-exports them): pure, so the
// connector's daily_ranks says what the page says.
import { LARGE_NAMES } from "@/lib/dailyRankReading";
import { MIN_SIZED, type DailyTest, type PairRecord } from "@/lib/dailyRankRecord";
import { DEFAULT_SIZES } from "@/lib/dailySizing";

const DAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
/** "Fri, Dec 4" for a close's date. */
export const closeDay = (iso: string): string => DAY.format(new Date(`${iso}T12:00:00Z`));
export const pct = (x: number | null | undefined, dp = 1): string => (x == null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${(100 * x).toFixed(dp)}%`);
export const signed = (x: number | null | undefined, dp = 0): string => (x == null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(dp)}`);
export const monthYear = (iso: string | null): string => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "");

/** What a t of this size is worth. Nothing under 2 separates the list from chance. */
export type Proof = "none" | "some";
export const proofOf = (t: number | null | undefined): Proof => (t != null && t >= 2 ? "some" : "none");

/** A t in running text, with a real minus sign. */
export const t1 = (x: number | null): string => (x == null ? "—" : x.toFixed(1).replace("-", "−"));

/** The whole order has to match what followed (t of 2 or more), and the top has to have beaten the bottom. */
export const listProof = (p: PairRecord): Proof => (proofOf(p.ic.t) === "some" && (p.fifths.v == null || p.fifths.v > 0) ? "some" : "none");

/** One plain sentence on whether this list has worked, from its own 10-year test. Every t in it belongs to the number beside it. */
export function testSentence(t: DailyTest | null): { text: string; proof: Proof } {
  if (!t) return { text: "Not tested yet on this group.", proof: "none" };
  const f = t.h21.pair.fifths, ic = t.h21.pair.ic, proof = listProof(t.h21.pair), n1 = t1;
  if (ic.n === 0 && t.names > LARGE_NAMES) return { text: `Unproven: ${t.names.toLocaleString("en-US")} names make too many pairs to test on ten years of history.`, proof: "none" };
  if (f.v == null && ic.v == null) return { text: "This group is too small, or its history too short, to test the list on the past. Treat it as unproven.", proof: "none" };
  const span = `${f.n || ic.n} month-ends since ${monthYear(t.from)}`, caution = "Promising, but several ways of judging were tried, and one can look good by luck.";
  if (f.v == null) return { text: proof === "some" ? `Over ${span}, higher places did better the next month (t = ${n1(ic.t)}). ${caution}` : `Unproven: over ${span}, higher places did no better the next month than luck explains (t = ${n1(ic.t)}; 2 or more would mean something).`, proof };
  const gap = `the top fifth ${f.v >= 0 ? "beat" : "lagged"} the bottom fifth by ${Math.abs(100 * f.v).toFixed(2)}% a month`;
  if (proof === "some") return { text: `Over ${span}, ${gap}, and the order as a whole matched what came next better than chance (t = ${n1(ic.t)}). ${caution}`, proof };
  if (f.t != null && f.t <= -2) return { text: `Unproven: over ${span}, ${gap} (t = ${n1(f.t)}). On this group it has worked backwards.`, proof };
  if (f.t != null && f.t >= 2) return { text: `Unproven: over ${span}, ${gap} (t = ${n1(f.t)}), but the order as a whole didn't hold up (t = ${n1(ic.t)}; 2 or more would mean something).`, proof };
  return { text: `Unproven: over ${span}, ${gap}, which could easily be luck (t = ${n1(f.t)}; 2 or more would mean something).`, proof };
}

/** The same for sizing by the list, against equal sizes in the same names. */
export function sizingSentence(t: DailyTest | null, names: number): { text: string; proof: Proof } {
  const s = t?.sizing;
  if (!s) return { text: names < MIN_SIZED ? `Sizing by this list is untested: it takes ${MIN_SIZED} names to fill both sides at ${DEFAULT_SIZES.maxPct}% each.` : "Sizing by this list is untested on this group.", proof: "none" };
  const yr = (x: number | null) => `${x != null && x < 0 ? "lost" : "made"} ${Math.abs(100 * (x ?? 0)).toFixed(1)}%`, n1 = t1;
  const proof = proofOf(s.ranked.t) === "some" && proofOf(s.diff.t) === "some" ? "some" : "none";
  const head = `over ${s.ranked.n} months, half long and half short, sizing by this list ${yr(s.ranked.v)} a year after costs (t = ${n1(s.ranked.t)}). Equal sizes in the same names ${yr(s.equal.v)} (t = ${n1(s.equal.t)}).`;
  return proof === "some"
    ? { text: `O${head.slice(1)} Promising, but one test can look good by luck.`, proof }
    : { text: `Unproven: ${head} ${s.diff.t != null && s.diff.t >= 2 ? `Sizing by rank did better than that (t = ${n1(s.diff.t)}), but it hasn't been shown to make money` : s.diff.t != null && s.diff.t <= -2 ? `Sizing by rank did worse than that (t = ${n1(s.diff.t)})` : `The difference could easily be luck (t = ${n1(s.diff.t)}; 2 or more would mean something)`}.`, proof };
}
