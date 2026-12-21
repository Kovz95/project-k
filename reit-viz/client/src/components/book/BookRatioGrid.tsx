// Long/Short Book › Matrix › Charts (docs/long-short-candidates-plan.md §3.1): every long ÷ every short as a small ratio
// chart, marked by whether it is going up (the long beating the short), with how many charts each long wins, how many
// longs beat each short, and the whole long leg ÷ the whole short leg. Kernel lib/bookRatios, run by lib/bookRatiosRun
// (Pair Rank's judge, in Pair Rank's worker).
import { useEffect, useMemo, useState } from "react";
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2 } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { useChartTheme } from "@/lib/chartTheme";
import { useChartsEngineRev } from "@/lib/engine/chartsRev";
import { openRatioInChartsWindow } from "@/lib/chartIndicatorHandoff";
import { RATIO_JUDGES, SPARK_BARS, passes, ratioJudge, tallies, type RatioCall, type RatioCell, type RatioLegInput, type RatioTf, type ShapeRead, type Tally } from "@/lib/bookRatios";
import { runRatioGrid, type RatioGridResult } from "@/lib/bookRatiosRun";
import type { BookPosition, BookSide } from "@/lib/bookStore";

export type RatioOrder = "book" | "wins";
export interface RatioView { judge: string; tf: RatioTf; pass: number; ratioOrder: RatioOrder }

const PASS_STEPS = [0.6, 0.7, 0.8, 0.9, 1];
const TF_LABEL: Record<RatioTf, string> = { daily: "daily", weekly: "weekly", both: "daily and weekly" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const CALL_CELL: Record<RatioCall, string> = {
  up: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  down: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  unclear: "text-muted-foreground",
};
const CALL_MARK: Record<RatioCall, string> = { up: "▲", down: "▼", unclear: "–" };
const CALL_WORD: Record<RatioCall, string> = { up: "Up", down: "Down", unclear: "Unclear" };

const pct = (x: number, dp = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(dp)}%` : "—");

function SideTag({ side }: { side: BookSide }) {
  return <span className={`ml-0.5 text-[8px] font-sans font-semibold ${side === "long" ? "text-emerald-400" : "text-rose-400"}`}>{side === "long" ? "L" : "S"}</span>;
}

function Seg<K extends string | number>({ value, options, onChange, testId, hint }: {
  value: K;
  options: { k: K; label: string; title?: string }[];
  onChange: (k: K) => void;
  testId: string;
  hint: string;
}) {
  return (
    <Hinted id={hint}>
      <div className="flex items-center rounded border border-border/50 overflow-hidden" role="radiogroup">
        {options.map((o) => (
          <button
            key={String(o.k)}
            type="button"
            role="radio"
            aria-checked={value === o.k}
            title={o.title}
            onClick={() => onChange(o.k)}
            data-testid={`${testId}-${o.k}`}
            className={`px-2 py-0.5 text-[10px] ${value === o.k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Hinted>
  );
}

/** The ratio's line in a cell, with a dotted line at where it started. */
function Spark({ values, w = 64, h = 22 }: { values: Float64Array; w?: number; h?: number }) {
  if (values.length < 2) return <svg width={w} height={h} aria-hidden="true" />;
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo || 1;
  const y = (v: number) => 2 + (h - 4) * (1 - (v - lo) / span);
  const step = w / (values.length - 1);
  let pts = "";
  for (let k = 0; k < values.length; k++) pts += `${(k * step).toFixed(1)},${y(values[k]).toFixed(1)} `;
  const base = y(values[0]);
  return (
    <svg width={w} height={h} aria-hidden="true" className="block">
      <line x1={0} x2={w} y1={base} y2={base} stroke="currentColor" strokeOpacity={0.35} strokeDasharray="2 2" strokeWidth={1} />
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round" />
    </svg>
  );
}

function shapeText(sh: ShapeRead | undefined, months: string): string {
  if (!sh) return "";
  const bits = [`${months}: ${pct(sh.chg)}`];
  if (Number.isFinite(sh.r2)) bits.push(`R² ${sh.r2.toFixed(2)} (how straight)`);
  if (Number.isFinite(sh.offHigh)) bits.push(sh.offHigh > -0.05 ? "at its high" : `${Math.abs(sh.offHigh).toFixed(1)}% below its high`);
  return bits.join(" · ");
}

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

export function BookRatioGrid({ legs, longs, shorts, weightOf, wLabel, endDay, asOf, nameOf, view, set }: {
  /** Each book name's price closes (from the Book's loaded series). */
  legs: RatioLegInput[];
  longs: BookPosition[];
  shorts: BookPosition[];
  weightOf: (t: string) => number;
  wLabel: string;
  endDay?: number;
  asOf: string;
  nameOf: Map<string, string>;
  view: RatioView;
  set: (patch: Partial<RatioView>) => void;
}) {
  const ct = useChartTheme();
  const engineRev = useChartsEngineRev();
  const [res, setRes] = useState<RatioGridResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const today = asOf || new Date().toISOString().slice(0, 10);
  const L = longs.map((p) => ({ label: p.t, weight: weightOf(p.t) }));
  const S = shorts.map((p) => ({ label: p.t, weight: weightOf(p.t) }));
  const sideKey = JSON.stringify([L, S]);
  useEffect(() => {
    let live = true;
    if (!L.length || !S.length || !legs.length) { setRes(null); setBusy(false); return; }
    setBusy(true);
    setErr(null);
    const t = setTimeout(() => {
      runRatioGrid({ legs, longs: L, shorts: S, endDay, judgeId: view.judge, tf: view.tf, today })
        .then((r) => { if (live) setRes(r); })
        .catch((e) => { if (live) setErr(e?.message ?? String(e)); })
        .finally(() => { if (live) setBusy(false); });
    }, 30);
    return () => { live = false; clearTimeout(t); };
    // L / S are rebuilt each render: sideKey stands for them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legs, sideKey, endDay, view.judge, view.tf, today, engineRev]);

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

  const legData = useMemo(() => {
    if (!res?.leg) return [];
    const out: { date: string; v: number }[] = [];
    res.leg.dates.forEach((d, k) => out.push({ date: d, v: res.leg!.values[k] * 100 }));
    return out;
  }, [res]);
  const legTicks = useMemo(() => {
    const firsts: string[] = [];
    let last = "";
    for (const p of legData) { const m = p.date.slice(0, 7); if (m !== last) { if (last) firsts.push(p.date); last = m; } }
    const step = Math.max(1, Math.ceil(firsts.length / 8));
    return firsts.filter((_, i) => i % step === 0);
  }, [legData]);

  const judge = res?.judge ?? ratioJudge(view.judge);
  const threshold = view.pass;
  const tfText = TF_LABEL[view.tf];
  const sparkMonths = `${Math.round(SPARK_BARS / 21)} months`;
  const passWord = `at least ${Math.round(threshold * 100)}%`;

  const head = (t: string) => (
    <span title={nameOf.get(t) ?? t}>{t}<SideTag side={side.get(t) ?? "long"} /></span>
  );

  const cellTitle = (c: RatioCell, sh: ShapeRead) => [
    `Long ${c.long} ÷ short ${c.short}: ${callWords(c)}.`,
    c.daily && c.weekly ? `Daily ${CALL_WORD[c.daily].toLowerCase()}, weekly ${CALL_WORD[c.weekly].toLowerCase()}.` : "",
    shapeText(sh, `Last ${sparkMonths}`),
    `${judge.label} (Pair Rank's judge, ${tfText}, score ${c.s >= 0 ? "+" : ""}${c.s.toFixed(2)}, confidence ${Math.round(c.conf * 100)}%):`,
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
        <Seg value={view.tf} onChange={(k) => set({ tf: k })} testId="book-ratio-tf" hint="book-ratio-tf"
          options={[{ k: "daily", label: "Daily" }, { k: "weekly", label: "Weekly" }, { k: "both", label: "Daily + weekly", title: "Up only when the daily and the weekly chart both go up" }]} />
        <span className="text-[10px] text-muted-foreground ml-1">Pass at</span>
        <Seg value={threshold} onChange={(k) => set({ pass: k })} testId="book-ratio-pass" hint="book-ratio-pass"
          options={PASS_STEPS.map((x) => ({ k: x, label: `${Math.round(x * 100)}%` }))} />
        <Seg value={view.ratioOrder} onChange={(k) => set({ ratioOrder: k })} testId="book-ratio-order" hint="book-ratio-order"
          options={[{ k: "book", label: "Book order" }, { k: "wins", label: "Most wins first" }]} />
        {busy && <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" data-testid="book-ratio-busy" />}
      </div>
      <div className="px-2 pb-1.5 text-[10px] text-muted-foreground space-y-0.5">
        <div>
          Each cell is the long ÷ the short over the last {sparkMonths}: a line going up means the long is beating the short.
          ▲ up · ▼ down · – unclear (counts as not up). A long passes when {passWord} of its charts go up; a short passes when {passWord} of
          the longs beat it. Judge: {judge.label}, {tfText}. {judge.question}
        </div>
        <div data-testid="book-ratio-caveat">
          A rising chart shows the long has been winning, not that it will: on the workbook REITs, Pair Rank's Validate found no judge that
          predicted the next month's ratio move.
        </div>
      </div>

      {err ? (
        <div className="px-3 py-4 text-[11px] text-rose-700 dark:text-rose-300" data-testid="book-ratio-error">The charts could not be scored: {err}</div>
      ) : !longs.length || !shorts.length ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-ratio-need-sides">The charts need at least one long and one short.</div>
      ) : !res ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Scoring the charts…</div>
      ) : (
        <div className={busy ? "opacity-60 transition-opacity" : ""}>
          {/* Long leg ÷ short leg, and the three counts */}
          <div className="flex items-stretch gap-2 px-2 pb-2 flex-wrap">
            {res.leg ? (
              <Hinted id="book-ratio-leg">
                <div className="flex-1 min-w-[300px] rounded border border-border/40 bg-card/40 px-1 pt-1" data-testid="book-ratio-leg" data-call={res.leg.call} data-chg={res.leg.shape.chg} data-points={legData.length}>
                  <div className="flex items-center gap-2 px-1.5 text-[10px] text-muted-foreground flex-wrap" title={res.leg.why}>
                    <span className="uppercase tracking-wide">Long leg ÷ short leg{wLabel}</span>
                    <span className={`px-1 rounded font-semibold ${CALL_CELL[res.leg.call]}`} data-testid="book-ratio-leg-call">
                      {CALL_MARK[res.leg.call]} {CALL_WORD[res.leg.call]}
                      {res.leg.daily && res.leg.weekly ? ` (daily ${CALL_WORD[res.leg.daily].toLowerCase()}, weekly ${CALL_WORD[res.leg.weekly].toLowerCase()})` : ""}
                    </span>
                    <span>{shapeText(res.leg.shape, "Last year")}</span>
                  </div>
                  <div className="h-[96px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={legData} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
                        <XAxis dataKey="date" ticks={legTicks} interval={0} tick={{ fontSize: 9, fill: ct.text }} tickFormatter={(d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`} />
                        <YAxis domain={["auto", "auto"]} tick={{ fontSize: 9, fill: ct.text }} tickFormatter={(x: number) => x.toFixed(0)} width={44} />
                        <ReferenceLine y={100} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} strokeDasharray="3 3" />
                        <Tooltip
                          cursor={{ stroke: "hsl(var(--muted-foreground))", strokeDasharray: "3 3" }}
                          content={({ payload }) => {
                            const p = payload?.[0]?.payload as { date: string; v: number } | undefined;
                            if (!p) return null;
                            return (
                              <div className="rounded border border-border bg-popover px-2 py-1 text-[11px]">
                                <div className="font-semibold">{p.date}</div>
                                <div>{p.v.toFixed(1)} (100 = a year ago): the longs {p.v >= 100 ? "ahead of" : "behind"} the shorts by {Math.abs(p.v - 100).toFixed(1)}%</div>
                              </div>
                            );
                          }}
                        />
                        <Line type="monotone" dataKey="v" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </Hinted>
            ) : null}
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
                            onClick={() => openRatioInChartsWindow(l, s, "close", "Long/Short Book")}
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
