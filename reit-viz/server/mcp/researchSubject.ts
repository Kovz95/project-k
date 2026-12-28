// What a Research run is asked about (the plan's B5): names each on its own, pairs, or the names as one basket.
// The optimizer pages call them Pair Combo (a list of pairs, each the ratio of two prices read as one series) and
// Basket › combined (the names as one index). One reading of the arguments for research_optimize, research_screen,
// save_research_screen and research_evaluate; a page takes pairs or a basket where its entry says so.
import { z } from "zod";
import type { Kit } from "./siteTools";

type Row = Record<string, any>;
type Meta = { ticker: string; name: string } & Record<string, unknown>;

export interface Pair { a: string; b: string; label: string }
/** A combined basket as the pages hand one to their runs (lib/basketOhlc buildBasketOhlc with no weighting given:
 *  equal weights). */
export interface BasketDef { name: string; tickers: string[] }
export type Subject = { kind: "names" } | { kind: "pairs"; pairs: Pair[] } | { kind: "basket"; def: BasketDef };

/** One of them on a page: what it runs on there, in a line for research_pages (`limits`), and what a call asks for
 *  that doesn't go with it (bars, a setting): a reason, or nothing. `noPeriod`: the page doesn't apply its date
 *  range to the subject, and why; a period asked for is then refused, and the answer says there is none. */
export interface SubjectRule<C> {
  limits: string;
  /** What doesn't go with the subject: `raw` is the settings as they were given, where a page's rule turns on
   *  whether a setting was named at all. */
  refuse(c: C, s: Row, raw?: Row): string | undefined;
  noPeriod?: string;
  /** The settings the page reads for the subject, where they aren't the ones given (a page that z-scores a pair's
   *  own ratio whatever metric is picked). */
  settle?(s: Row): Row;
}
/** Which of them a page's entry takes beside names each on their own. */
export interface SubjectsTaken<C> { pairs?: SubjectRule<C>; basket?: SubjectRule<C> }

/** The two arguments, for a tool's input. */
export const SUBJECT_IN = {
  pairs: z.array(z.string().min(3).max(90)).max(4000).optional().describe('In place of tickers or a list, on a page that takes them (research_pages says which): pairs, each written "A/B" and read as one series, the price of A over the price of B.'),
  as_basket: z.boolean().optional().describe("With tickers or a list, on a page that takes it: the names as one equal-weighted basket, read as one series, in place of each name on its own."),
};
export interface SubjectArgs { tickers?: string[]; list?: string; pairs?: string[]; as_basket?: boolean }

type Lends = Pick<Kit, "api" | "upper" | "okTicker" | "tickersOf" | "basket">;

/** The names of a combined basket in one call: one run, so more than a list of names read one by one. */
const BASKET_NAMES = 300;

/** What was asked about, read once: the names (none for pairs) and the subject. `takers` are the pages of this
 *  tool that take each, for the refusal of a page that doesn't. */
export async function readSubject<C>(k: Lends, a: SubjectArgs, page: string, taken: SubjectsTaken<C> | undefined, takers: { pairs: string[]; basket: string[] }, max: number, ctx?: any): Promise<{ subject: Subject; names: string[] }> {
  if (a.pairs?.length) {
    if (a.list || a.tickers?.length) throw new Error("pairs go alone: no tickers or list with them");
    if (a.as_basket) throw new Error("as_basket goes with tickers or a list: a pair is one series already");
    if (!taken?.pairs) throw new Error(`${page} doesn't take pairs here: names each on their own${taken?.basket ? ", or the names as one basket" : ""} (pairs run on ${takers.pairs.join(", ") || "no page yet"})`);
    const seen = new Set<string>(), pairs: Pair[] = [];
    for (const text of a.pairs) {
      // Each leg is a ticker as any other argument takes one; a pair is two different ones.
      const legs = text.split("/").map(k.upper);
      if (legs.length !== 2 || !legs.every(k.okTicker) || legs[0] === legs[1]) throw new Error(`pairs: "${text}" isn't a pair: write it A/B, two different tickers`);
      const label = `${legs[0]}/${legs[1]}`;
      if (!seen.has(label)) { seen.add(label); pairs.push({ a: legs[0], b: legs[1], label }); }
    }
    const cap = ctx?.big ? max * 10 : max;
    if (pairs.length > cap) throw new Error(ctx?.big ? `at most ${cap} pairs a job (got ${pairs.length})` : `at most ${max} pairs a call (got ${pairs.length}): use start_job for up to ${max * 10}`);
    return { subject: { kind: "pairs", pairs }, names: [] };
  }
  if (!!a.list === !!a.tickers?.length) throw new Error("give tickers or a saved list, one of the two");
  const given = a.list ? (await k.basket(k.api, a.list)).tickers : a.tickers!;
  if (!a.as_basket) return { subject: { kind: "names" }, names: k.tickersOf(given, max, ctx) };
  if (!taken?.basket) throw new Error(`${page} doesn't take the names as one basket here: names each on their own${taken?.pairs ? ", or pairs" : ""} (a basket runs on ${takers.basket.join(", ") || "no page yet"})`);
  const names = k.tickersOf(given, BASKET_NAMES);
  if (names.length < 2) throw new Error("a basket needs two names at least");
  return { subject: { kind: "basket", def: { name: names.join("+"), tickers: names } }, names };
}

/** What doesn't go with the subject on this page (bars, a setting): a reason, or nothing. */
export const subjectRefusal = <C>(taken: SubjectsTaken<C> | undefined, subject: Subject, c: C, s: Row, raw?: Row): string | undefined =>
  (subject.kind === "names" ? undefined : taken?.[subject.kind]?.refuse(c, s, raw));
/** The settings the page reads for the subject, to lay over the ones given: nothing for names, or where the rule settles none. */
export const subjectSettled = <C>(taken: SubjectsTaken<C> | undefined, subject: Subject, s: Row): Row =>
  (subject.kind === "names" ? {} : taken?.[subject.kind]?.settle?.(s) ?? {});

const ruleOf = <C>(taken: SubjectsTaken<C> | undefined, subject: Subject) => (subject.kind === "names" ? undefined : taken?.[subject.kind]);
/** A period asked for where the page applies none to the subject: a reason, or nothing. */
export const subjectPeriodRefusal = <C>(taken: SubjectsTaken<C> | undefined, subject: Subject, period: string | undefined): string | undefined => {
  const why = ruleOf(taken, subject)?.noPeriod;
  return why && period ? `no period with ${subject.kind === "pairs" ? "pairs" : "a basket"}: ${why}` : undefined;
};
/** The answer's `period` there: none, and why. Nothing where the page's date range applies. */
export const subjectPeriod = <C>(taken: SubjectsTaken<C> | undefined, subject: Subject): Row => {
  const why = ruleOf(taken, subject)?.noPeriod;
  return why ? { period: `none: ${why}` } : {};
};

/** The page's run list for pairs or a basket, as its own buildRunList makes it (pages/MACrossoverOptimizer.tsx): a
 *  pair by its label with its legs, a basket as one row. Nothing for names: the tool builds those itself. */
export const subjectMetas = (subject: Subject): Meta[] | null => (subject.kind === "pairs"
  ? subject.pairs.map((p) => ({ ticker: p.label, name: p.label, pairA: p.a, pairB: p.b }))
  : subject.kind === "basket" ? [{ ticker: `BASKET:${subject.def.name}`, name: `BASKET:${subject.def.name}` }] : null);

/** What was asked about, as the answer says it back. */
export const subjectAsked = (subject: Subject, names: string[]): Row => (subject.kind === "pairs" ? { pairs: subject.pairs.length }
  : subject.kind === "basket" ? { names: names.length, as_basket: true } : { names: names.length });

/** How many rows a run of the subject reads: the names, the pairs, or the one basket. */
export const subjectCount = (subject: Subject, names: string[]): number => (subject.kind === "pairs" ? subject.pairs.length : subject.kind === "basket" ? 1 : names.length);

/** What the series is, said with an answer on pairs or a basket: the figures are a ratio's or an index's, not a
 *  share price. The basket is the site's own index (server/basketIndex.ts) with no scheme named: equal weights at
 *  its start, then held. */
export const subjectNote = (subject: Subject): Row => (subject.kind === "pairs" ? { read_on: "each pair as one series: the price of A over the price of B, on the days both have one; a level or an entry is that ratio, also where a row writes it with a $" }
  : subject.kind === "basket" ? { read_on: "the names as one index (the page's combined basket): equal weights at its start, then held, a later listing bought in at its weight; a level or an entry is the index's (from 100), also where a row writes it with a $" } : {});

/** The pages of a registry that take each subject. */
export const subjectTakers = (pages: readonly { key: string; subjects?: SubjectsTaken<any> }[]) => ({
  pairs: pages.filter((p) => p.subjects?.pairs).map((p) => p.key), basket: pages.filter((p) => p.subjects?.basket).map((p) => p.key),
});

/** For research_pages: what a page's run takes beside names each on their own, each with what it runs on there. */
export const subjectsOffered = (taken: SubjectsTaken<any> | undefined): Row => (taken?.pairs || taken?.basket ? { also_takes: {
  ...(taken.pairs ? { pairs: `in place of tickers or a list: pairs written "A/B", each read as one series, the price of A over the price of B; ${taken.pairs.limits}` } : {}),
  ...(taken.basket ? { as_basket: `true, with tickers or a list: the names as one basket, read as one series (equal weights at its start, then held); ${taken.basket.limits}` } : {}),
} } : {});
