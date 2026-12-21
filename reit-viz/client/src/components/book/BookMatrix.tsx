// Long/Short Book › Matrix (docs/book-corr-matrix-plan.md): longs down the side,
// shorts across the top, each cell the ρ between that long and that short over the
// Book's window, with each row's / column's average (the corner = the Hedged tile).
// "Whole book" shows every position against every other in four blocks. Above the
// grid: the long leg vs the short leg (ρ, β and a rolling ρ line).
//
// Everything comes from the result the page already computed (lib/bookCorr:
// focusRho / focusN for the cells, focusReturns for the legs): no extra loading.
//
// The Charts view (docs/long-short-candidates-plan.md §3.1, components/book/BookRatioGrid)
// puts each long ÷ short ratio chart in the cell instead, judged up or down.
import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Hinted } from "@/components/Hinted";
import { usePersistedState } from "@/lib/persistedState";
import { useChartTheme } from "@/lib/chartTheme";
import { heatCellStyle } from "@/lib/corrHeat";
import { navigateToPairs } from "@/lib/navigateToPairs";
import { dayToIso, focusPairRho, legReturns, legStats, type BookCorrResult } from "@/lib/bookCorr";
import type { BookFreq, BookPosition, BookSide } from "@/lib/bookStore";
import { DEFAULT_PASS, DEFAULT_RATIO_JUDGE, type RatioLegInput } from "@/lib/bookRatios";
import { BookRatioGrid, type RatioView } from "@/components/book/BookRatioGrid";
import type { PlaceList } from "@/lib/dailyPlaces";

type Shape = "ls" | "all";
type Order = "book" | "hedged";
type Weighting = "equal" | "size";
type Metric = "corr" | "charts";
interface MatrixView extends RatioView { metric: Metric; shape: Shape; order: Order; weighting: Weighting }
const VIEW_DEFAULT: MatrixView = { metric: "charts", shape: "ls", order: "book", weighting: "size", judge: DEFAULT_RATIO_JUDGE, tf: "daily", pass: DEFAULT_PASS, ratioOrder: "book", wholeOrder: "rank", wholeRows: "all" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtRho = (r: number) => (Number.isFinite(r) ? r.toFixed(2).replace(/^(-?)0\./, "$1.") : "—");
const rhoText = (r: number) =>
  !Number.isFinite(r) ? "text-muted-foreground" : r >= 0.6 ? "text-emerald-400" : r >= 0.3 ? "text-foreground" : r >= 0 ? "text-muted-foreground" : "text-rose-400";

/** Plain words for a pair's ρ: cover for long vs short, overlap for the same side. */
function pairWords(rho: number, hedge: boolean): string {
  if (!Number.isFinite(rho)) return "";
  if (hedge) {
    if (rho >= 0.6) return "a good hedge";
    if (rho >= 0.3) return "a partial hedge";
    if (rho >= 0) return "little hedge";
    return "moves against it: adds to the risk";
  }
  if (rho >= 0.6) return "largely the same bet";
  if (rho >= 0.3) return "partly the same bet";
  return "different bets";
}

function SideTag({ side }: { side: BookSide }) {
  return (
    <span className={`ml-0.5 text-[8px] font-sans font-semibold ${side === "long" ? "text-emerald-400" : "text-rose-400"}`}>{side === "long" ? "L" : "S"}</span>
  );
}

function Seg<K extends string>({ value, options, onChange, testId, hint }: {
  value: K;
  options: { k: K; label: string; disabled?: boolean; title?: string }[];
  onChange: (k: K) => void;
  testId: string;
  hint: string;
}) {
  return (
    <Hinted id={hint}>
      <div className="flex items-center rounded border border-border/50 overflow-hidden" role="radiogroup">
        {options.map((o) => (
          <button
            key={o.k}
            type="button"
            role="radio"
            aria-checked={value === o.k}
            disabled={o.disabled}
            title={o.title}
            onClick={() => onChange(o.k)}
            data-testid={`${testId}-${o.k}`}
            className={`px-2 py-0.5 text-[10px] ${value === o.k ? "bg-primary text-primary-foreground" : o.disabled ? "text-muted-foreground/40 cursor-not-allowed" : "text-muted-foreground hover:bg-accent"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Hinted>
  );
}

export function BookMatrixPanel({ result, longs, shorts, nameOf, freq, hasResult, ratioLegs, asOf, endDay, dailyList }: {
  result: BookCorrResult | null;
  longs: BookPosition[];
  shorts: BookPosition[];
  nameOf: Map<string, string>;
  freq: BookFreq;
  hasResult: boolean;
  /** Each book name's price closes, for the Charts view. */
  ratioLegs: RatioLegInput[];
  /** The as-of date on screen ("" = live), and its epoch day. */
  asOf: string;
  endDay?: number;
  /** The Daily Ranks list the Book reads its places from (null on a past date or when none holds the book). */
  dailyList: PlaceList | null;
}) {
  const [view, setView] = usePersistedState<MatrixView>("reit-viz:book:matrix-view", VIEW_DEFAULT);
  const v: MatrixView = { ...VIEW_DEFAULT, ...view };
  const set = (patch: Partial<MatrixView>) => setView({ ...v, ...patch });
  const ct = useChartTheme();

  const all = useMemo(() => [...longs, ...shorts], [longs, shorts]);
  const allSized = all.length > 0 && all.every((p) => p.w != null && p.w > 0);
  const bySize = allSized && v.weighting === "size";
  const weightOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of all) m.set(p.t, bySize ? Math.abs(p.w as number) : 1);
    return (t: string) => m.get(t) ?? 1;
  }, [all, bySize]);
  const have = useMemo(() => new Set(result?.focusLabels ?? []), [result]);
  const side = useMemo(() => {
    const m = new Map<string, BookSide>();
    for (const p of longs) m.set(p.t, "long");
    for (const p of shorts) m.set(p.t, "short");
    return m;
  }, [longs, shorts]);

  const rho = (a: string, b: string): { rho: number; n: number } =>
    !result ? { rho: NaN, n: 0 } : a === b ? { rho: 1, n: result.observations } : focusPairRho(result, a, b);
  /** Weighted average ρ of `t` against `others` (itself left out; pairs without a ρ skipped). */
  const avgOf = (t: string, others: string[]): number => {
    let s = 0, w = 0;
    for (const o of others) {
      if (o === t) continue;
      const r = rho(t, o).rho;
      if (!Number.isFinite(r)) continue;
      s += weightOf(o) * r; w += weightOf(o);
    }
    return w > 0 ? s / w : NaN;
  };

  const L = longs.map((p) => p.t), S = shorts.map((p) => p.t);
  const sortBy = (xs: string[], others: string[]) =>
    v.order === "book" ? xs : [...xs].sort((a, b) => {
      const x = avgOf(a, others), y = avgOf(b, others);
      if (!Number.isFinite(x)) return Number.isFinite(y) ? 1 : 0;
      if (!Number.isFinite(y)) return -1;
      return y - x;
    });
  const rowsL = sortBy(L, S), colsS = sortBy(S, L);

  // Overall long-vs-short average: each pair counts by the two sizes multiplied
  // (equal weights → the plain mean, the same number as the Hedged tile).
  const overall = (() => {
    let s = 0, w = 0;
    for (const a of L) for (const b of S) {
      const r = rho(a, b).rho;
      if (!Number.isFinite(r)) continue;
      const ww = weightOf(a) * weightOf(b);
      s += ww * r; w += ww;
    }
    return w > 0 ? s / w : NaN;
  })();

  // Long leg vs short leg.
  const legs = useMemo(() => {
    if (!result || !result.focusReturns?.length || !longs.length || !shorts.length) return null;
    const ll = legReturns(result, longs.map((p) => ({ label: p.t, weight: weightOf(p.t) })));
    const sl = legReturns(result, shorts.map((p) => ({ label: p.t, weight: weightOf(p.t) })));
    return legStats(result.axisDays, ll, sl, result.freq === "weekly" ? 13 : 63);
  }, [result, longs, shorts, weightOf]);
  const rollData = useMemo(
    () => (legs ? legs.rolling.map((p) => ({ date: dayToIso(p.day), rho: Number.isFinite(p.rho) ? p.rho : null })) : []),
    [legs],
  );
  // One tick at each month's first point (every 2nd or 3rd month on long windows).
  const rollTicks = useMemo(() => {
    const firsts: string[] = [];
    let last = "";
    for (const p of rollData) { const m = p.date.slice(0, 7); if (m !== last) { if (last) firsts.push(p.date); last = m; } }
    const step = Math.max(1, Math.ceil(firsts.length / 10));
    return firsts.filter((_, i) => i % step === 0);
  }, [rollData]);

  const fq = result?.freq ?? freq;
  const range = result?.dateRange?.from ? `${result.dateRange.from} → ${result.dateRange.to}` : "";
  const cellTitle = (a: string, b: string) => {
    const { rho: r, n } = rho(a, b);
    const sa = side.get(a)!, sb = side.get(b)!;
    const hedge = sa !== sb;
    const [x, y] = hedge && sa === "short" ? [b, a] : [a, b];
    const sx = side.get(x)!, sy = side.get(y)!;
    if (!Number.isFinite(r)) return `${sx === "long" ? "Long" : "Short"} ${x} vs ${sy === "long" ? "long" : "short"} ${y}: too little shared history (${n} ${fq} returns)`;
    return `${sx === "long" ? "Long" : "Short"} ${x} vs ${sy === "long" ? "long" : "short"} ${y}: ρ ${r.toFixed(2)} over ${n} ${fq} returns${range ? ` (${range})` : ""}, ${pairWords(r, hedge)}. Click to open the pair in Pairs.`;
  };
  const head = (t: string, cls = "") => (
    <span className={`${have.has(t) ? "" : "text-muted-foreground/50 line-through"} ${cls}`} title={`${nameOf.get(t) ?? t}${have.has(t) ? "" : " — no prices in this window"}`}>
      {t}<SideTag side={side.get(t)!} />
    </span>
  );
  const cell = (a: string, b: string, extra = "") => {
    if (a === b) return <td key={`${a}-${b}`} className={`px-1 py-0.5 border border-border/30 text-center text-muted-foreground/40 ${extra}`}>1.00</td>;
    const { rho: r } = rho(a, b);
    const ok = Number.isFinite(r);
    const st = ok ? heatCellStyle(r) : null;
    return (
      <td
        key={`${a}-${b}`}
        className={`px-1 py-0.5 border border-border/30 text-center ${ok ? "cursor-pointer hover:outline hover:outline-1 hover:outline-primary/70" : "text-muted-foreground"} ${extra}`}
        style={st ? { backgroundColor: st.backgroundColor } : undefined}
        title={cellTitle(a, b)}
        onClick={ok ? () => navigateToPairs(a, b) : undefined}
        data-testid={`book-matrix-cell-${a}-${b}`}
        data-rho={ok ? r : ""}
      >
        <span style={st ? { color: st.color, fontWeight: st.fontWeight } : undefined}>{fmtRho(r)}</span>
      </td>
    );
  };

  const wLabel = bySize ? " (by size)" : "";
  const noSides = !longs.length || !shorts.length;
  const charts = v.metric === "charts";

  return (
    <div data-testid="book-matrix-card">
      <div className="flex items-center gap-2 px-2 py-1.5 flex-wrap">
        <Seg value={v.metric} onChange={(k) => set({ metric: k })} testId="book-matrix-metric" hint="book-matrix-metric"
          options={[{ k: "charts", label: "Charts" }, { k: "corr", label: "Correlation" }]} />
        <span className="text-[11px] text-muted-foreground">
          {charts
            ? v.shape === "ls"
              ? "Is each long beating each short? Every cell is the long ÷ the short as a chart."
              : "Every name against every other as a chart, in rank order, with what is out of line with your sides and sizes."
            : v.shape === "ls"
            ? "How closely each long and each short move together. Higher = the short moves with the long = a better hedge."
            : "Every position against every other. Long × short blocks are hedges (higher = better cover); long × long and short × short blocks are the same bet held twice (higher = more concentrated)."}
        </span>
        <div className="flex items-center gap-1.5 ml-auto flex-wrap">
          <Seg value={v.shape} onChange={(k) => set({ shape: k })} testId="book-matrix-shape" hint="book-matrix-shape"
            options={[{ k: "ls", label: "Longs × shorts" }, { k: "all", label: "Whole book" }]} />
          {!charts && <Seg value={v.order} onChange={(k) => set({ order: k })} testId="book-matrix-order" hint="book-matrix-order"
            options={[{ k: "book", label: "Book order" }, { k: "hedged", label: "Most hedged first" }]} />}
          <Seg value={bySize ? "size" : "equal"} onChange={(k) => set({ weighting: k })} testId="book-matrix-weights" hint="book-matrix-weights"
            options={[
              { k: "equal", label: "Equal" },
              { k: "size", label: "By size", disabled: !allSized, title: allSized ? undefined : "Give every position a size to weight by size" },
            ]} />
        </div>
      </div>

      {charts ? (
        !hasResult ? (
          <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">…</div>
        ) : (
          <BookRatioGrid shape={v.shape} dailyList={dailyList} legs={ratioLegs} longs={longs} shorts={shorts} weightOf={weightOf} wLabel={wLabel} endDay={endDay} asOf={asOf} nameOf={nameOf}
            view={v} set={(patch) => set(patch)} />
        )
      ) : !hasResult || !result ? (
        <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">…</div>
      ) : (
        <>
          {/* Long leg vs short leg */}
          {legs ? (
            <div className="flex items-stretch gap-2 px-2 pb-2 flex-wrap" data-testid="book-matrix-legs">
              <Hinted id="book-matrix-leg-rho">
                <div className="min-w-[110px] px-2.5 py-1.5 rounded border border-border/40 bg-card/40" data-testid="book-matrix-leg-rho" data-value={legs.rho}>
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Long leg vs short leg</div>
                  <div className={`text-sm font-mono font-semibold ${rhoText(legs.rho)}`}>ρ {fmtRho(legs.rho)}</div>
                  <div className="text-[10px] text-muted-foreground">{legs.n} {fq} returns{wLabel}</div>
                </div>
              </Hinted>
              <Hinted id="book-matrix-leg-beta">
                <div className="min-w-[110px] px-2.5 py-1.5 rounded border border-border/40 bg-card/40" data-testid="book-matrix-leg-beta" data-value={legs.beta}>
                  <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Beta, longs on shorts</div>
                  <div className="text-sm font-mono font-semibold">{Number.isFinite(legs.beta) ? legs.beta.toFixed(2) : "—"}</div>
                  <div className="text-[10px] text-muted-foreground">{Number.isFinite(legs.beta) ? `longs move ${legs.beta.toFixed(2)}× the shorts` : ""}</div>
                </div>
              </Hinted>
              <Hinted id="book-matrix-roll">
                <div className="flex-1 min-w-[260px] rounded border border-border/40 bg-card/40 px-1 pt-1" data-testid="book-matrix-roll" data-points={rollData.length}>
                  <div className="text-[10px] text-muted-foreground px-1.5">
                    Rolling ρ, long leg vs short leg ({legs.rollWindow} {fq === "weekly" ? "weeks" : "days"})
                  </div>
                  <div className="h-[92px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={rollData} margin={{ top: 4, right: 8, bottom: 0, left: -22 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" strokeOpacity={0.5} vertical={false} />
                        <XAxis dataKey="date" ticks={rollTicks} interval={0} tick={{ fontSize: 9, fill: ct.text }} tickFormatter={(d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`} />
                        <YAxis domain={[-1, 1]} ticks={[-1, -0.5, 0, 0.5, 1]} tick={{ fontSize: 9, fill: ct.text }} tickFormatter={(x: number) => fmtRho(x)} />
                        <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} />
                        <Tooltip
                          cursor={{ stroke: "hsl(var(--muted-foreground))", strokeDasharray: "3 3" }}
                          content={({ payload }) => {
                            const p = payload?.[0]?.payload as { date: string; rho: number | null } | undefined;
                            if (!p) return null;
                            return (
                              <div className="rounded border border-border bg-popover px-2 py-1 text-[11px]">
                                <div className="font-semibold">{p.date}</div>
                                <div>ρ {p.rho == null ? "—" : fmtRho(p.rho)} over the {legs.rollWindow} {fq === "weekly" ? "weeks" : "days"} to here</div>
                              </div>
                            );
                          }}
                        />
                        <Line type="monotone" dataKey="rho" stroke="hsl(var(--primary))" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </Hinted>
            </div>
          ) : null}

          {/* Legend */}
          <div className="flex items-center gap-1.5 px-2 pb-1.5 text-[10px] text-muted-foreground" data-testid="book-matrix-legend">
            <span>ρ</span>
            {[-1, -0.6, -0.3, 0, 0.3, 0.6, 1].map((x) => (
              <span key={x} className="inline-flex items-center justify-center w-7 h-4 rounded-sm font-mono text-[9px]" style={{ backgroundColor: heatCellStyle(x).backgroundColor, color: heatCellStyle(x).color }}>
                {fmtRho(x)}
              </span>
            ))}
            <span className="ml-1">{fq} returns{range ? `, ${range}` : ""} · "—" = too little shared history</span>
          </div>

          {v.shape === "ls" && noSides ? (
            <div className="px-3 py-6 text-[11px] text-muted-foreground text-center" data-testid="book-matrix-need-sides">
              The matrix needs at least one long and one short.{" "}
              {all.length >= 2 && (
                <Hinted id="book-matrix-to-whole"><button type="button" className="underline hover:text-foreground" onClick={() => set({ shape: "all" })} data-testid="book-matrix-to-whole">Show the whole book</button></Hinted>
              )}
            </div>
          ) : v.shape === "all" && all.length < 2 ? (
            <div className="px-3 py-6 text-[11px] text-muted-foreground text-center">Add at least two names to see how they move together.</div>
          ) : v.shape === "ls" ? (
            <div className="overflow-auto max-h-[60vh]" data-scroll-table="">
              <table className="text-[11px] font-mono border-collapse" data-testid="book-matrix-table" data-shape="ls">
                <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                  <tr>
                    <th className="px-1.5 py-1 border border-border/30 sticky left-0 z-30 text-[10px] font-sans font-normal text-muted-foreground text-left whitespace-nowrap">Longs ↓ · Shorts →</th>
                    {colsS.map((c) => <th key={c} className="px-1 py-1 border border-border/30 font-normal whitespace-nowrap" data-testid={`book-matrix-col-${c}`}>{head(c)}</th>)}
                    <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Avg vs shorts{wLabel}</th>
                    <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Best hedge</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsL.map((r) => {
                    let best = "", bestRho = -Infinity;
                    for (const c of S) { const x = rho(r, c).rho; if (Number.isFinite(x) && x > bestRho) { bestRho = x; best = c; } }
                    const a = avgOf(r, S);
                    return (
                      <tr key={r} data-testid={`book-matrix-row-${r}`}>
                        <th className="px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 bg-card text-left font-normal whitespace-nowrap">{head(r)}</th>
                        {colsS.map((c) => cell(r, c))}
                        <td className={`px-1.5 py-0.5 border border-border/30 text-right font-semibold ${rhoText(a)}`} data-testid={`book-matrix-rowavg-${r}`} data-value={a}>{fmtRho(a)}</td>
                        <td className="px-1.5 py-0.5 border border-border/30 whitespace-nowrap text-muted-foreground" data-testid={`book-matrix-best-${r}`}>
                          {best ? <>{best} <span className={rhoText(bestRho)}>{fmtRho(bestRho)}</span></> : "—"}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 border-border">
                    <th className="px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 bg-card text-left font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Avg vs longs{wLabel}</th>
                    {colsS.map((c) => {
                      const a = avgOf(c, L);
                      return <td key={c} className={`px-1 py-0.5 border border-border/30 text-center font-semibold ${rhoText(a)}`} data-testid={`book-matrix-colavg-${c}`} data-value={a}>{fmtRho(a)}</td>;
                    })}
                    <td className={`px-1.5 py-0.5 border border-border/30 text-right font-bold ${rhoText(overall)}`} title={`Average ρ over every long × short pair${wLabel}`} data-testid="book-matrix-overall" data-value={overall}>{fmtRho(overall)}</td>
                    <td className="border border-border/30" />
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            (() => {
              const list = [...rowsL, ...colsS];
              const nL = rowsL.length;
              return (
                <div className="overflow-auto max-h-[60vh]" data-scroll-table="">
                  <table className="text-[11px] font-mono border-collapse" data-testid="book-matrix-table" data-shape="all">
                    <thead className="sticky top-0 z-20 bg-card [&_th]:bg-card">
                      <tr>
                        <th className="px-1.5 py-1 border border-border/30 sticky left-0 z-30" />
                        {list.map((c, j) => <th key={c} className={`px-1 py-1 border border-border/30 font-normal whitespace-nowrap ${j === nL && nL > 0 ? "border-l-2 border-l-foreground/40" : ""}`} data-testid={`book-matrix-col-${c}`}>{head(c)}</th>)}
                        <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Avg vs other side{wLabel}</th>
                        <th className="px-1.5 py-1 border border-border/30 font-sans font-normal text-[10px] text-muted-foreground whitespace-nowrap">Avg vs same side{wLabel}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((r, i) => {
                        const mine = side.get(r) === "long" ? L : S, theirs = side.get(r) === "long" ? S : L;
                        const other = avgOf(r, theirs), same = avgOf(r, mine);
                        return (
                          <tr key={r} className={i === nL && nL > 0 ? "border-t-2 border-t-foreground/40" : ""} data-testid={`book-matrix-row-${r}`}>
                            <th className="px-1.5 py-0.5 border border-border/30 sticky left-0 z-10 bg-card text-left font-normal whitespace-nowrap">{head(r)}</th>
                            {list.map((c, j) => cell(r, c, j === nL && nL > 0 ? "border-l-2 border-l-foreground/40" : ""))}
                            <td className={`px-1.5 py-0.5 border border-border/30 text-right font-semibold ${rhoText(other)}`} data-testid={`book-matrix-other-${r}`} data-value={other}>{fmtRho(other)}</td>
                            <td className={`px-1.5 py-0.5 border border-border/30 text-right font-semibold ${same >= 0.6 ? "text-amber-400" : "text-muted-foreground"}`} data-testid={`book-matrix-same-${r}`} data-value={same}>{fmtRho(same)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              );
            })()
          )}
          {result.tooShort.some((t) => side.has(t)) && (
            <div className="px-2 py-1 text-[10px] text-muted-foreground" data-testid="book-matrix-noprices">
              No prices in this window (left out of the averages): {result.tooShort.filter((t) => side.has(t)).join(", ")}
            </div>
          )}
        </>
      )}
    </div>
  );
}
