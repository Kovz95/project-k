// Long/Short Book › Matrix › Charts (docs/long-short-candidates-plan.md §3.1, §12).
// - Longs × shorts: every long ÷ every short as a small ratio chart, marked by whether it is going up (the long beating
//   the short), with how many charts each long wins and how many longs beat each short.
// - Whole book (components/book/BookWholeGrid): every name ÷ every other, in Daily Ranks' order, with what is out of
//   line with your sides and sizes.
// Both show the whole long leg ÷ the whole short leg: the Book's two baskets (docs/book-baskets-plan.md B2), each leg's
// own index under the Book's weighting choice, as Charts draws them. Kernel lib/bookRatios, run by lib/bookRatiosRun
// (Pair Rank's judge, in Pair Rank's worker).
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { useChartsEngineRev } from "@/lib/engine/chartsRev";
import { RATIO_JUDGES, SPARK_BARS, passes, ratioJudge, tallies, type RatioCell, type RatioLegInput, type RatioTf, type ShapeRead, type Tally, type WholeMember } from "@/lib/bookRatios";
import { runLegRatio, runRatioGrid, runWholeBook, type LegRatio, type RatioGridResult, type WholeResult } from "@/lib/bookRatiosRun";
import type { LegIndexes } from "@/lib/bookLegs";
import type { PlaceList } from "@/lib/dailyPlaces";
import type { BookPosition, BookSide } from "@/lib/bookStore";
import { CALL_CELL, CALL_MARK, CALL_WORD, LegCard, LegCardNote, Seg, SideTag, Spark, openBookRatio, shapeText } from "./ratioParts";
import { WholeTable, WholeTiles, wholeRowInfo, type WholeOrder, type WholeRows } from "./BookWholeGrid";
import { harsiJudgeRecordText } from "@/lib/harsiSetupRecord";

export type RatioOrder = "book" | "wins";
export interface RatioView { judge: string; tf: RatioTf; pass: number; ratioOrder: RatioOrder; wholeOrder: WholeOrder; wholeRows: WholeRows }

const PASS_STEPS = [0.6, 0.7, 0.8, 0.9, 1];
const TF_LABEL: Record<RatioTf, string> = { daily: "daily", weekly: "weekly", both: "daily and weekly" };

function callWords(c: RatioCell): string {
  if (c.call === "up") return "going up: the long is beating the short";
  if (c.call === "down") return "going down: the short is beating the long";
  if (c.thin) return "unclear: too little shared history to judge";
  return "unclear: no decided trend either way";
}

function TallyText({ t, threshold, testId, title }: { t: Tally; threshold: number; testId: string; title: string }) {
  const ok = passes(t, threshold);
  return (
    <span
      className={`font-mono font-semibold ${t.n === 0 ? "text-muted-foreground" : ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}
      data-testid={testId}
      data-up={t.up}
      data-n={t.n}
      data-pass={ok ? "1" : "0"}
      title={title}
    >
      {t.n ? `${t.up}/${t.n}` : "—"} <span aria-hidden="true">{t.n ? (ok ? "✓" : "✗") : ""}</span>
    </span>
  );
}

export function BookRatioGrid({ shape, legs, longs, shorts, legIndex, scheme, endDay, asOf, nameOf, dailyList, view, set }: {
  /** Longs × shorts, or the whole book against itself. */
  shape: "ls" | "all";
  /** Each book name's price closes (from the Book's loaded series). */
  legs: RatioLegInput[];
  longs: BookPosition[];
  shorts: BookPosition[];
  /** The two legs' indexes (lib/bookLegs): the long leg ÷ short leg chart. */
  legIndex: LegIndexes;
  /** The weighting scheme in words ("your sizes"), for the leg chart's title. */
  scheme: string;
  endDay?: number;
  asOf: string;
  nameOf: Map<string, string>;
  /** The Daily Ranks list the Book reads its places from (live book only). */
  dailyList: PlaceList | null;
  view: RatioView;
  set: (patch: Partial<RatioView>) => void;
}) {
  const engineRev = useChartsEngineRev();
  const [res, setRes] = useState<RatioGridResult | null>(null);
  const [whole, setWhole] = useState<WholeResult | null>(null);
  /** The leg chart, and whether its latest run has answered (the last one stays on screen meanwhile). */
  const [leg, setLeg] = useState<{ r: LegRatio | null; done: boolean }>({ r: null, done: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const today = asOf || new Date().toISOString().slice(0, 10);
  const L = longs.map((p) => p.t);
  const S = shorts.map((p) => p.t);
  const members: WholeMember[] = [
    ...longs.map((p): WholeMember => ({ label: p.t, side: "long", size: p.w == null ? null : Math.abs(p.w) })),
    ...shorts.map((p): WholeMember => ({ label: p.t, side: "short", size: p.w == null ? null : Math.abs(p.w) })),
  ];
  const sideKey = JSON.stringify([L, S, members]);
  const ready = shape === "all" ? members.length >= 2 : L.length > 0 && S.length > 0;
  useEffect(() => {
    let live = true;
    if (!ready || !legs.length) { setRes(null); setWhole(null); setBusy(false); return; }
    setBusy(true);
    setErr(null);
    const t = setTimeout(() => {
      const job = shape === "all"
        ? runWholeBook({ legs, members, endDay, judgeId: view.judge, tf: view.tf, today }).then((r) => { if (live) setWhole(r); })
        : runRatioGrid({ legs, longs: L, shorts: S, endDay, judgeId: view.judge, tf: view.tf, today }).then((r) => { if (live) setRes(r); });
      job
        .catch((e) => { if (live) setErr(e?.message ?? String(e)); })
        .finally(() => { if (live) setBusy(false); });
    }, 30);
    return () => { live = false; clearTimeout(t); };
    // L / S / members are rebuilt each render: sideKey stands for them (sizes included).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legs, sideKey, endDay, view.judge, view.tf, today, engineRev, shape]);
  // The long leg ÷ short leg: the two baskets' own indexes, judged like a cell.
  useEffect(() => {
    let live = true;
    if (!legIndex.long || !legIndex.short) { setLeg({ r: null, done: legIndex.ready }); return; }
    setLeg((x) => ({ r: x.r, done: false }));
    void runLegRatio({ long: legIndex.long, short: legIndex.short, endDay, judgeId: view.judge, tf: view.tf, today })
      .then((r) => { if (live) setLeg({ r, done: true }); })
      .catch(() => { if (live) setLeg({ r: null, done: true }); });
    return () => { live = false; };
  }, [legIndex.long, legIndex.short, legIndex.ready, endDay, view.judge, view.tf, today, engineRev]);
  const legCard = leg.r
    ? <LegCard leg={leg.r} scheme={scheme} asOf={asOf} busy={!leg.done} />
    : longs.length && shorts.length
    ? <LegCardNote loading={!leg.done} text={!leg.done ? "Reading the two legs' baskets…" : "The legs' baskets have no prices in common to chart."} />
    : null;
  const info = useMemo(() => (whole ? wholeRowInfo(whole, dailyList) : null), [whole, dailyList]);

  const side = useMemo(() => {
    const m = new Map<string, BookSide>();
    for (const p of longs) m.set(p.t, "long");
    for (const p of shorts) m.set(p.t, "short");
    return m;
  }, [longs, shorts]);

  const grid = useMemo(() => {
    if (!res || !res.cells.length) return null;
    const S0 = res.shorts.length;
    const cellAt = new Map<string, { c: RatioCell; spark: Float64Array; shape: ShapeRead }>();
    res.cells.forEach((c, p) => cellAt.set(`${c.long}\u0001${c.short}`, { c, spark: res.sparks[p], shape: res.shapes[p] }));
    const t = tallies(res.cells, res.longs, res.shorts);
    const rowT = new Map(res.longs.map((l, i) => [l, t.rows[i]] as const));
    const colT = new Map(res.shorts.map((s, j) => [s, t.cols[j]] as const));
    const meanS = (l: string) => {
      let s = 0;
      for (const sh of res.shorts) s += cellAt.get(`${l}\u0001${sh}`)!.c.s;
      return s / Math.max(1, S0);
    };
    const meanCol = (sh: string) => {
      let s = 0;
      for (const l of res.longs) s += cellAt.get(`${l}\u0001${sh}`)!.c.s;
      return s / Math.max(1, res.longs.length);
    };
    const rows = view.ratioOrder === "wins"
      ? [...res.longs].sort((a, b) => rowT.get(b)!.up - rowT.get(a)!.up || meanS(b) - meanS(a))
      : res.longs;
    const cols = view.ratioOrder === "wins"
      ? [...res.shorts].sort((a, b) => colT.get(b)!.up - colT.get(a)!.up || meanCol(b) - meanCol(a))
      : res.shorts;
    return { cellAt, t, rowT, colT, rows, cols };
  }, [res, view.ratioOrder]);

  const judge = (shape === "all" ? whole?.judge : res?.judge) ?? ratioJudge(view.judge);
  const threshold = view.pass;
  const harsi = judge.kind === "harsi";
  const tfText = harsi ? "weekly and daily HARSI" : TF_LABEL[view.tf];
  const sparkMonths = `${Math.round(SPARK_BARS / 21)} months`;
  const passWord = `at least ${Math.round(threshold * 100)}%`;

  const head = (t: string) => (
    <span title={nameOf.get(t) ?? t}>{t}<SideTag side={side.get(t) ?? "long"} /></span>
  );

  const cellTitle = (c: RatioCell, sh: ShapeRead) => [
    `Long ${c.long} ÷ short ${c.short}: ${callWords(c)}.`,
    c.daily && c.weekly ? `Daily ${CALL_WORD[c.daily].toLowerCase()}, weekly ${CALL_WORD[c.weekly].toLowerCase()}.` : "",
    shapeText(sh, `Last ${sparkMonths}`),
    harsi ? "" : `${judge.label} (Pair Rank's judge, ${tfText}, score ${c.s >= 0 ? "+" : ""}${c.s.toFixed(2)}, confidence ${Math.round(c.conf * 100)}%):`,
    c.why,
    "Click to open the ratio in Charts (a new window).",
  ].filter(Boolean).join("\n");

  return (
    <div data-testid="book-ratio-card">
      <div className="flex items-center gap-1.5 px-2 pb-1.5 flex-wrap">
        <Hinted id="book-ratio-judge">
          <select
            value={judge.id}
            onChange={(e) => set({ judge: e.target.value })}
            className="h-6 rounded border border-border/50 bg-background px-1.5 text-[10px]"
            data-testid="book-ratio-judge"
            aria-label="What counts as going up"
          >
            {RATIO_JUDGES.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}
          </select>
        </Hinted>
        {harsi ? (
          <Hinted id="book-harsi-judge"><span className="text-[10px] text-muted-foreground" data-testid="book-ratio-harsi-tf">Weekly + daily HARSI</span></Hinted>
        ) : (
          <Seg value={view.tf} onChange={(k) => set({ tf: k })} testId="book-ratio-tf" hint="book-ratio-tf"
            options={[{ k: "daily", label: "Daily" }, { k: "weekly", label: "Weekly" }, { k: "both", label: "Daily + weekly", title: "Up only when the daily and the weekly chart both go up" }]} />
        )}
        {shape === "ls" ? (
          <>
            <span className="text-[10px] text-muted-foreground ml-1">Pass at</span>
            <Seg value={threshold} onChange={(k) => set({ pass: k })} testId="book-ratio-pass" hint="book-ratio-pass"
              options={PASS_STEPS.map((x) => ({ k: x, label: `${Math.round(x * 100)}%` }))} />
            <Seg value={view.ratioOrder} onChange={(k) => set({ ratioOrder: k })} testId="book-ratio-order" hint="book-ratio-order"
              options={[{ k: "book", label: "Book order" }, { k: "wins", label: "Most wins first" }]} />
          </>
        ) : (
          <>
            <Seg value={view.wholeOrder} onChange={(k) => set({ wholeOrder: k })} testId="book-whole-order" hint="book-whole-order"
              options={[{ k: "rank", label: "Rank order" }, { k: "sides", label: "Longs, then shorts" }]} />
            <span className="text-[10px] text-muted-foreground ml-1">Rows</span>
            <Seg value={view.wholeRows} onChange={(k) => set({ wholeRows: k })} testId="book-whole-rows" hint="book-whole-rows"
              options={[{ k: "all", label: "All" }, { k: "long", label: "Longs" }, { k: "short", label: "Shorts" }, { k: "off", label: "Out of line", title: "Names the order is against, the nightly list is against, or whose size the ranking would change" }]} />
          </>
        )}
        {busy && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" data-testid="book-ratio-busy" />}
      </div>
      <div className="px-2 pb-1.5 text-[10px] text-muted-foreground space-y-0.5">
        {shape === "ls" ? (
          <div>
            Each cell is the long ÷ the short over the last {sparkMonths}: a line going up means the long is beating the short.
            ▲ up · ▼ down · – unclear (counts as not up). A long passes when {passWord} of its charts go up; a short passes when {passWord} of
            the longs beat it. Judge: {judge.label}, {tfText}. {judge.question}
            {harsi && <div data-testid="book-ratio-harsi-record">{harsiJudgeRecordText()}</div>}
          </div>
        ) : (
          <div>
            Every name in your book against every other: each cell is the row ÷ the column over the last {sparkMonths}, ▲ when the row is
            winning. Rows and columns are in the order Daily Ranks gives a “My Book” list (each name's average margin over its pairs), from
            the latest close{harsi ? "" : view.tf === "both" ? ", on the daily charts" : view.tf === "weekly" ? ", on the weekly charts" : ""}. Short ÷ long cells
            are the long ÷ short charts upside down, drawn lighter. Highlighted rows are out of line: the order is against the side you hold
            (a long that loses to the rest of the book on balance, a short that beats it), the nightly list is, or the size Daily Ranks' rule
            gives its place differs from yours. Judge: {judge.label}, {tfText}.
            {harsi && <div data-testid="book-ratio-harsi-record">{harsiJudgeRecordText()}</div>}
          </div>
        )}
        <div data-testid="book-ratio-caveat">
          A rising chart shows the {shape === "ls" ? "long" : "row"} has been winning, not that it will: on the workbook REITs, Pair Rank's
          Validate found no judge that predicted the next month's ratio move, and none of Daily Ranks' ways of ranking has been shown to
          predict returns.
        </div>
      </div>

      {err ? (
        <div className="px-3 py-4 text-[11px] text-rose-700 dark:text-rose-300" data-testid="book-ratio-error">The charts could not be scored: {err}</div>
      ) : !ready ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-ratio-need-sides">
          {shape === "ls" ? "The charts need at least one long and one short." : "The whole book needs at least two names."}
        </div>
      ) : shape === "all" ? (
        !whole || !info ? (
          <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Scoring the charts…</div>
        ) : (
          <div className={busy ? "opacity-60 transition-opacity" : ""}>
            <div className="flex items-stretch gap-2 px-2 pb-2 flex-wrap">
              {legCard}
              <WholeTiles whole={whole} info={info} />
            </div>
            <WholeTable whole={whole} info={info} order={view.wholeOrder} rowFilter={view.wholeRows} nameOf={nameOf} dailyList={dailyList} />
            <div className="px-2 py-1 text-[10px] text-muted-foreground space-y-0.5">
              {whole.unranked.length > 0 && <div data-testid="book-whole-unranked">Not ranked (no pair with enough shared history): {whole.unranked.join(", ")}</div>}
              {whole.missing.length > 0 && <div data-testid="book-ratio-noprices">No prices{asOf ? ` by ${asOf}` : ""} (left out): {whole.missing.join(", ")}</div>}
              {whole.sizes ? (
                <div data-testid="book-whole-sizes-note">
                  Size by rank: Daily Ranks' rule (its Sizes tab) on your book's own totals, long {whole.sizes.longPct.toFixed(1)}% and short{" "}
                  {whole.sizes.shortPct.toFixed(1)}%, so only the split within each side moves. It leaves out what the Book doesn't hold: each
                  stock's own reading, its volatility and the volume limits. A daily list there also averages five sessions; this one reads the
                  latest close alone.
                </div>
              ) : (
                <div data-testid="book-whole-sizes-note">Fill in each position's size % to compare your sizes with the ranking.</div>
              )}
              {!dailyList && <div>No Daily Ranks list holds these names yet: save a “My Book” list on Daily Ranks to see its nightly places here.</div>}
              {whole.lastDate && <div>Price closes to {whole.lastDate}.</div>}
            </div>
          </div>
        )
      ) : !res ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Scoring the charts…</div>
      ) : (
        <div className={busy ? "opacity-60 transition-opacity" : ""}>
          {/* Long leg ÷ short leg, and the three counts */}
          <div className="flex items-stretch gap-2 px-2 pb-2 flex-wrap">
            {legCard}
            {grid && (
              <div className="flex flex-col gap-1.5 min-w-[150px]">
                <Hinted id="book-ratio-tile-longs">
                  <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-ratio-tile-longs"
                    data-value={grid.t.rows.filter((r) => passes(r, threshold)).length} data-of={res.longs.length}>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Longs passing</div>
                    <div className="text-sm font-mono font-semibold">{grid.t.rows.filter((r) => passes(r, threshold)).length} of {res.longs.length}</div>
                  </div>
                </Hinted>
                <Hinted id="book-ratio-tile-shorts">
                  <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-ratio-tile-shorts"
                    data-value={grid.t.cols.filter((c) => passes(c, threshold)).length} data-of={res.shorts.length}>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Shorts the longs beat</div>
                    <div className="text-sm font-mono font-semibold">{grid.t.cols.filter((c) => passes(c, threshold)).length} of {res.shorts.length}</div>
                  </div>
                </Hinted>
                <Hinted id="book-ratio-tile-up">
                  <div className="px-2.5 py-1 rounded border border-border/40 bg-card/40" data-testid="book-ratio-tile-up" data-value={grid.t.all.up} data-of={grid.t.all.n}>
                    <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Charts going up</div>
                    <div className="text-sm font-mono font-semibold">{grid.t.all.up} of {grid.t.all.n} <span className="text-[10px] font-sans font-normal text-muted-foreground">({grid.t.all.down} down)</span></div>
                  </div>
                </Hinted>
              </div>
            )}
          </div>

          {grid && (
            <div className="overflow-auto max-h-[64vh]" data-scroll-table="">
              <table className="text-[11px] font-mono border-collapse" data-testid="book-ratio-table">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="px-1.5 py-1 border border-border/30 sticky left-0 z-30 text-[10px] font-sans font-normal text-muted-foreground text-left whitespace-nowrap">Longs ↓ ÷ shorts →</th>
                    {grid.cols.map((c) => <th key={c} className="px-1 py-1 border border-border/30 font-normal whitespace-nowrap" data-testid={`book-ratio-col-${c}`}>{head(c)}</th>)}
                    <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Beats</th>
                  </tr>
                </thead>
                <tbody>
                  {grid.rows.map((l) => (
                    <tr key={l} data-testid={`book-ratio-row-${l}`}>
                      <th className="px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 bg-card text-left font-normal whitespace-nowrap">{head(l)}</th>
                      {grid.cols.map((s) => {
                        const x = grid.cellAt.get(`${l}\u0001${s}`)!;
                        return (
                          <td
                            key={s}
                            className={`relative px-0.5 py-0.5 border border-border/30 cursor-pointer hover:outline hover:outline-1 hover:outline-primary/70 ${CALL_CELL[x.c.call]}`}
                            title={cellTitle(x.c, x.shape)}
                            onClick={() => openBookRatio(l, s, judge)}
                            data-testid={`book-ratio-cell-${l}-${s}`}
                            data-call={x.c.call}
                            data-s={x.c.s}
                            data-chg={x.shape.chg}
                          >
                            <Spark values={x.spark} />
                            <span className="absolute top-0 right-0.5 text-[8px] leading-none" aria-hidden="true">{CALL_MARK[x.c.call]}</span>
                          </td>
                        );
                      })}
                      <td className="px-1.5 py-0.5 border border-border/30 text-right whitespace-nowrap">
                        <TallyText t={grid.rowT.get(l)!} threshold={threshold} testId={`book-ratio-rowtally-${l}`}
                          title={`${l} beats ${grid.rowT.get(l)!.up} of ${grid.rowT.get(l)!.n} shorts (${grid.rowT.get(l)!.down} go the other way); it passes at ${passWord}.`} />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-border">
                    <th className="px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 bg-card text-left font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Beaten by</th>
                    {grid.cols.map((s) => (
                      <td key={s} className="px-1 py-0.5 border border-border/30 text-center whitespace-nowrap">
                        <TallyText t={grid.colT.get(s)!} threshold={threshold} testId={`book-ratio-coltally-${s}`}
                          title={`${grid.colT.get(s)!.up} of ${grid.colT.get(s)!.n} longs beat ${s} (${grid.colT.get(s)!.down} lose to it); it passes at ${passWord}.`} />
                      </td>
                    ))}
                    <td className="px-1.5 py-0.5 border border-border/30 text-right whitespace-nowrap">
                      <TallyText t={grid.t.all} threshold={threshold} testId="book-ratio-overall" title={`${grid.t.all.up} of ${grid.t.all.n} long ÷ short charts go up.`} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {res.missing.length > 0 && (
            <div className="px-2 py-1 text-[10px] text-muted-foreground" data-testid="book-ratio-noprices">
              No prices{asOf ? ` by ${asOf}` : ""} (left out): {res.missing.join(", ")}
            </div>
          )}
          {res.lastDate && <div className="px-2 py-1 text-[10px] text-muted-foreground">Price closes to {res.lastDate}.</div>}
        </div>
      )}
    </div>
  );
}
