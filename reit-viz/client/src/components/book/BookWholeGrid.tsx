// Long/Short Book › Matrix › Charts › Whole book (docs/long-short-candidates-plan.md §12): every book name ÷ every
// other as a small ratio chart, in the order Daily Ranks gives a "My Book" list, with each name's place, wins, whether
// the order sides with its position, its place on the nightly Daily Ranks list, and the size Daily Ranks' rule gives
// its place next to the Book's. Rows can be cut to one side, or to the names out of line. Computed by
// lib/bookRatiosRun's runWholeBook.
import { useMemo } from "react";
import { Hinted } from "@/components/Hinted";
import { SPARK_BARS, outOfLine, type WholeCell, type WholeRank } from "@/lib/bookRatios";
import type { WholeResult } from "@/lib/bookRatiosRun";
import { sidesWith, type PlaceList } from "@/lib/dailyPlaces";
import { DEFAULT_SIZES, type SizeLine } from "@/lib/dailySizing";
import { CALL_CELL, CALL_MARK, CALL_WORD, SideTag, Spark, openBookRatio, shapeText } from "./ratioParts";

export type WholeOrder = "rank" | "sides";
export type WholeRows = "all" | "long" | "short" | "off";

const SIDE_CALL_WORD = { with: "with you", against: "against you", close: "too close" } as const;
const ACT_WORD: Record<SizeLine["act"], string> = { hold: "hold", add: "add", trim: "trim", close: "close", open: "open", unsized: "—" };
const sideWord = (s: "long" | "short", cap = false) => (s === "long" ? (cap ? "Long" : "long") : cap ? "Short" : "short");
const pp = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}`;

interface RowInfo {
  t: string;
  side: "long" | "short";
  rank?: WholeRank;
  nightly: { place: number; of: number; call: "with" | "against" | "close" } | null;
  size?: SizeLine;
  now: number | null;
  wins: { up: number; n: number };
  out: boolean;
}

export function WholeTiles({ whole, info }: { whole: WholeResult; info: Map<string, RowInfo> }) {
  const rows = [...info.values()];
  const L = rows.filter((r) => r.side === "long" && r.rank), S = rows.filter((r) => r.side === "short" && r.rank);
  const againstL = L.filter((r) => r.rank!.call === "against").length, againstS = S.filter((r) => r.rank!.call === "against").length;
  const sized = whole.sizes ? rows.filter((r) => r.size && (r.size.act === "add" || r.size.act === "trim" || r.size.act === "close")).length : null;
  return (
    <div className="flex flex-col gap-1.5 min-w-[160px]">
      <Hinted id="book-whole-tile-longs">
        <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-whole-tile-longs" data-value={againstL} data-of={L.length}>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Longs against you</div>
          <div className="text-sm font-mono font-semibold">{againstL} of {L.length}</div>
        </div>
      </Hinted>
      <Hinted id="book-whole-tile-shorts">
        <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-whole-tile-shorts" data-value={againstS} data-of={S.length}>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Shorts against you</div>
          <div className="text-sm font-mono font-semibold">{againstS} of {S.length}</div>
        </div>
      </Hinted>
      <Hinted id="book-whole-tile-sizes">
        <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-whole-tile-sizes" data-value={sized ?? ""} data-of={whole.rank.length}>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Sizes the ranking would change</div>
          <div className="text-sm font-mono font-semibold">
            {sized == null ? <span className="text-[11px] font-sans font-normal text-muted-foreground">your Book has no sizes</span> : `${sized} of ${whole.rank.length}`}
          </div>
        </div>
      </Hinted>
    </div>
  );
}

/** Row facts for every priced name: place, nightly place, size line, wins, and whether it is out of line. */
export function wholeRowInfo(whole: WholeResult, dailyList: PlaceList | null): Map<string, RowInfo> {
  const n = whole.members.length;
  const rankOf = new Map(whole.rank.map((r) => [r.t, r] as const));
  const out = new Map<string, RowInfo>();
  whole.members.forEach((m, i) => {
    let up = 0, judged = 0;
    for (let j = 0; j < n; j++) {
      const c = whole.cells[i * n + j];
      if (!c) continue;
      judged++;
      if (c.call === "up") up++;
    }
    const x = dailyList?.names[m.label];
    const nightly = dailyList && x ? { place: x[0], of: dailyList.n, call: sidesWith(x[1], m.side === "long" ? 1 : -1, dailyList.tau) } : null;
    const rank = rankOf.get(m.label);
    const size = whole.sizes?.lines.get(m.label);
    out.set(m.label, { t: m.label, side: m.side, rank, nightly, size, now: m.size, wins: { up, n: judged }, out: outOfLine(rank, nightly?.call ?? null, size) });
  });
  return out;
}

export function WholeTable({ whole, info, order, rowFilter, nameOf, dailyList }: {
  whole: WholeResult;
  info: Map<string, RowInfo>;
  order: WholeOrder;
  rowFilter: WholeRows;
  nameOf: Map<string, string>;
  dailyList: PlaceList | null;
}) {
  const n = whole.members.length;
  const at = useMemo(() => new Map(whole.members.map((m, i) => [m.label, i] as const)), [whole]);
  const sideOf = (t: string) => whole.members[at.get(t)!].side;
  // Daily Ranks' order, unranked names last in book order; or longs then shorts, each in that order.
  const ranked = useMemo(() => [...whole.rank.map((r) => r.t), ...whole.members.map((m) => m.label).filter((t) => !whole.rank.some((r) => r.t === t))], [whole]);
  const cols = order === "rank" ? ranked : [...ranked.filter((t) => sideOf(t) === "long"), ...ranked.filter((t) => sideOf(t) === "short")];
  const rows = cols.filter((t) => rowFilter === "all" || (rowFilter === "off" ? info.get(t)!.out : sideOf(t) === rowFilter));
  const firstShort = order === "sides" ? cols.findIndex((t) => sideOf(t) === "short") : -1;
  const split = (j: number) => (j === firstShort && j > 0 ? "border-l-2 border-l-foreground/40" : "");
  const sizes = !!whole.sizes;
  const sparkMonths = `${Math.round(SPARK_BARS / 21)} months`;

  const head = (t: string) => {
    const r = info.get(t)!;
    return (
      <span title={nameOf.get(t) ?? t}>
        {t}<SideTag side={r.side} />
      </span>
    );
  };
  const cellTitle = (c: WholeCell) => {
    const sh = whole.shapes[at.get(c.a)! * n + at.get(c.b)!];
    const sa = sideOf(c.a), sb = sideOf(c.b);
    const words = c.call === "up" ? `going up: ${c.a} is beating ${c.b}` : c.call === "down" ? `going down: ${c.b} is beating ${c.a}` : c.thin ? "unclear: too little shared history to judge" : "unclear: no decided trend either way";
    return [
      `${sideWord(sa, true)} ${c.a} ÷ ${sideWord(sb)} ${c.b}: ${words}.`,
      c.daily && c.weekly ? `Daily ${CALL_WORD[c.daily].toLowerCase()}, weekly ${CALL_WORD[c.weekly].toLowerCase()}.` : "",
      shapeText(sh, `Last ${sparkMonths}`),
      c.kind === "sl" ? `This is ${c.b} ÷ ${c.a} upside down.` : "",
      whole.judge.kind === "harsi"
        ? (c.read !== c.a ? `Read as ${c.b} ÷ ${c.a} and turned over:` : "")
        : `${whole.judge.label} (Pair Rank's judge, score ${c.s >= 0 ? "+" : ""}${c.s.toFixed(2)} for ${c.a}, confidence ${Math.round(c.conf * 100)}%)${c.read !== c.a ? `, which read it as ${c.b} ÷ ${c.a}` : ""}:`,
      c.why,
      "Click to open the ratio in Charts (a new window).",
    ].filter(Boolean).join("\n");
  };

  if (!rows.length) {
    return (
      <div className="px-3 py-4 text-[11px] text-muted-foreground text-center" data-testid="book-whole-empty">
        {rowFilter === "off" ? "Nothing is out of line: the order sides with every position" + (sizes ? " and no size would change." : ".") : "No names on that side."}
      </div>
    );
  }
  return (
    <div className="overflow-auto max-h-[64vh]" data-scroll-table="">
      <table className="text-[11px] font-mono border-collapse" data-testid="book-whole-table" data-order={order} data-rows={rowFilter}>
        <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
          <tr>
            <th className="px-1.5 py-1 border border-border/30 sticky left-0 z-30 text-[10px] font-sans font-normal text-muted-foreground text-left whitespace-nowrap">Place · row ÷ column →</th>
            {cols.map((c, j) => <th key={c} className={`px-1 py-1 border border-border/30 font-normal whitespace-nowrap ${split(j)}`} data-testid={`book-whole-col-${c}`}>{head(c)}</th>)}
            <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap" title="Charts this name's row wins, of the others">Wins</th>
            <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap" title="Daily Ranks' rule: does its average margin over the book side with your position?">Order says</th>
            {dailyList && <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap" title={`Its place on the Daily Ranks list “${dailyList.name}”, closes of ${dailyList.date}`}>Nightly</th>}
            {sizes && <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap" title="Your size → the size Daily Ranks' rule gives this place, % of capital">Size now → by rank</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => {
            const x = info.get(r)!, i = at.get(r)!;
            const sideTop = order === "sides" && ri > 0 && sideOf(rows[ri - 1]) !== sideOf(r);
            return (
              <tr key={r} className={sideTop ? "border-t-2 border-t-foreground/40" : ""} data-testid={`book-whole-row-${r}`}
                data-place={x.rank?.place ?? ""} data-side={x.side} data-call={x.rank?.call ?? ""} data-out={x.out ? "1" : "0"}>
                <th className={`px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 text-left font-normal whitespace-nowrap ${x.out ? "bg-amber-500/15 border-l-2 border-l-amber-500" : "bg-card"}`}
                  title={x.out ? "Out of line with the ranking: see the columns on the right" : undefined}>
                  <span className="text-muted-foreground mr-1">{x.rank ? `#${x.rank.place}` : "—"}</span>{head(r)}
                </th>
                {cols.map((c, j) => {
                  if (c === r) return <td key={c} className={`px-0.5 py-0.5 border border-border/30 bg-muted/30 text-center text-muted-foreground/50 ${split(j)}`}>—</td>;
                  const cell = whole.cells[i * n + at.get(c)!]!;
                  const spark = whole.sparks[i * n + at.get(c)!];
                  return (
                    <td
                      key={c}
                      className={`relative px-0.5 py-0.5 border border-border/30 cursor-pointer hover:outline hover:outline-1 hover:outline-primary/70 ${CALL_CELL[cell.call]} ${cell.kind === "sl" ? "opacity-45" : ""} ${split(j)}`}
                      title={cellTitle(cell)}
                      onClick={() => openBookRatio(r, c, whole.judge)}
                      data-testid={`book-whole-cell-${r}-${c}`}
                      data-call={cell.call}
                      data-kind={cell.kind}
                      data-s={cell.s}
                    >
                      {spark && <Spark values={spark} w={48} h={18} />}
                      <span className="absolute top-0 right-0.5 text-[8px] leading-none" aria-hidden="true">{CALL_MARK[cell.call]}</span>
                    </td>
                  );
                })}
                <td className="px-1.5 py-0.5 border border-border/30 text-right whitespace-nowrap" data-testid={`book-whole-wins-${r}`} data-up={x.wins.up} data-n={x.wins.n}
                  title={x.rank ? `Wins ${x.rank.w}, loses ${x.rank.l}, ${x.rank.c} too close; average margin ${x.rank.margin >= 0 ? "+" : ""}${x.rank.margin} (−100 … +100)` : "No pair with enough shared history"}>
                  {x.wins.up}/{x.wins.n}
                </td>
                <td className={`px-1.5 py-0.5 border border-border/30 whitespace-nowrap font-sans text-[10px] ${x.rank?.call === "against" ? "text-amber-700 dark:text-amber-400 font-semibold" : "text-muted-foreground"}`} data-testid={`book-whole-says-${r}`}>
                  {x.rank ? SIDE_CALL_WORD[x.rank.call] : "unranked"}
                </td>
                {dailyList && (
                  <td className={`px-1.5 py-0.5 border border-border/30 whitespace-nowrap text-right ${x.nightly?.call === "against" ? "text-amber-700 dark:text-amber-400" : ""}`} data-testid={`book-whole-nightly-${r}`}
                    data-place={x.nightly?.place ?? ""} data-call={x.nightly?.call ?? ""}
                    title={x.nightly ? `#${x.nightly.place} of ${x.nightly.of} on “${dailyList.name}”, closes of ${dailyList.date}: ${SIDE_CALL_WORD[x.nightly.call]}` : `Not on “${dailyList.name}”`}>
                    {x.nightly ? <>#{x.nightly.place}{x.nightly.call === "against" && <span className="ml-1 font-sans text-[10px]">against</span>}</> : "—"}
                  </td>
                )}
                {sizes && (
                  <td className="px-1.5 py-0.5 border border-border/30 whitespace-nowrap text-right" data-testid={`book-whole-size-${r}`}
                    data-now={x.now ?? ""} data-size={x.size?.size ?? ""} data-act={x.size?.act ?? ""}
                    title={x.size ? `Your ${x.now}% → ${x.size.size.toFixed(1)}% by Daily Ranks' rule (conviction ${Math.round(100 * x.size.conviction)}% toward your ${x.side}); changes under ${DEFAULT_SIZES.band}% are left alone` : "Not ranked"}>
                    {x.size ? (
                      <>
                        {x.now?.toFixed(1)} → {x.size.size.toFixed(1)}
                        <span className={`ml-1 px-1 rounded font-sans text-[10px] ${x.size.act === "hold" ? "text-muted-foreground" : "bg-amber-500/15 text-amber-800 dark:text-amber-300"}`}>
                          {x.size.act === "add" || x.size.act === "trim" ? `${ACT_WORD[x.size.act]} ${pp(x.size.change ?? 0)}` : ACT_WORD[x.size.act]}
                        </span>
                      </>
                    ) : "—"}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
