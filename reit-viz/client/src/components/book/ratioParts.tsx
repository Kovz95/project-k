// What the Book's two ratio-chart grids share (components/book/BookRatioGrid, BookWholeGrid): the marks, the small
// chart in a cell, the shape words, and the long leg ÷ short leg chart.
import { useMemo } from "react";
import { LineChart as ChartIcon, Loader2 } from "lucide-react";
import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Hinted } from "@/components/Hinted";
import { useChartTheme } from "@/lib/chartTheme";
import type { RatioCall, ShapeRead } from "@/lib/bookRatios";
import type { LegRatio } from "@/lib/bookRatiosRun";
import type { BookSide } from "@/lib/bookStore";
import { openRatioInChartsWindow } from "@/lib/chartIndicatorHandoff";
import { openHarsiOnCharts } from "@/lib/harsiSetupClient";
import { BOOK_BASKET_IDS } from "@shared/bookBaskets";
import { openBookBasket } from "./BookBaskets";

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const CALL_CELL: Record<RatioCall, string> = {
  up: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  down: "bg-rose-500/15 text-rose-800 dark:text-rose-300",
  unclear: "text-muted-foreground",
};
export const CALL_MARK: Record<RatioCall, string> = { up: "▲", down: "▼", unclear: "–" };
export const CALL_WORD: Record<RatioCall, string> = { up: "Up", down: "Down", unclear: "Unclear" };

export const pct = (x: number, dp = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(dp)}%` : "—");

export function SideTag({ side }: { side: BookSide }) {
  return <span className={`ml-0.5 text-[8px] font-sans font-semibold ${side === "long" ? "text-emerald-400" : "text-rose-400"}`}>{side === "long" ? "L" : "S"}</span>;
}

/** A row of radio buttons. */
export function Seg<K extends string | number>({ value, options, onChange, testId, hint }: {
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
export function Spark({ values, w = 64, h = 22 }: { values: Float64Array; w?: number; h?: number }) {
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

export function shapeText(sh: ShapeRead | null | undefined, months: string): string {
  if (!sh) return "";
  const bits = [`${months}: ${pct(sh.chg)}`];
  if (Number.isFinite(sh.r2)) bits.push(`R² ${sh.r2.toFixed(2)} (how straight)`);
  if (Number.isFinite(sh.offHigh)) bits.push(sh.offHigh > -0.05 ? "at its high" : `${Math.abs(sh.offHigh).toFixed(1)}% below its high`);
  return bits.join(" · ");
}

/** The whole long side ÷ the whole short side over the last year, rebased to 100, with its call: the Book's two
 *  baskets (docs/book-baskets-plan.md B2), so it opens on Charts as "Book: longs ÷ Book: shorts". */
export function LegCard({ leg, scheme, asOf, busy }: { leg: LegRatio; scheme: string; asOf: string; busy?: boolean }) {
  const ct = useChartTheme();
  const data = useMemo(() => leg.dates.map((d, k) => ({ date: d, v: leg.values[k] * 100 })), [leg]);
  const ticks = useMemo(() => {
    const firsts: string[] = [];
    let last = "";
    for (const p of data) { const m = p.date.slice(0, 7); if (m !== last) { if (last) firsts.push(p.date); last = m; } }
    const step = Math.max(1, Math.ceil(firsts.length / 8));
    return firsts.filter((_, i) => i % step === 0);
  }, [data]);
  return (
    <Hinted id="book-ratio-leg">
      <div className={`flex-1 min-w-[300px] rounded border border-border/40 bg-card/40 px-1 pt-1 ${busy ? "opacity-60 transition-opacity" : ""}`} data-testid="book-ratio-leg"
        data-call={leg.call} data-chg={leg.shape.chg} data-points={data.length} data-scheme={scheme} data-busy={busy ? "1" : "0"}>
        <div className="flex items-center gap-2 px-1.5 text-[10px] text-muted-foreground flex-wrap" title={leg.why}>
          <span className="uppercase tracking-wide">Long leg ÷ short leg ({scheme})</span>
          <span className={`px-1 rounded font-semibold ${CALL_CELL[leg.call]}`} data-testid="book-ratio-leg-call">
            {CALL_MARK[leg.call]} {CALL_WORD[leg.call]}
            {leg.daily && leg.weekly ? ` (daily ${CALL_WORD[leg.daily].toLowerCase()}, weekly ${CALL_WORD[leg.weekly].toLowerCase()})` : ""}
          </span>
          <span>{shapeText(leg.shape, "Last year")}</span>
          <Hinted id="book-ratio-leg-chart"><button type="button" className="ml-auto inline-flex items-center gap-1 rounded border border-border/50 px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
            onClick={() => openBookBasket(BOOK_BASKET_IDS.long, BOOK_BASKET_IDS.short, `Book: longs ÷ shorts (${scheme})`)}
            title={asOf ? `Opens Book: longs ÷ Book: shorts on Charts: the Book as it is now, not as on ${asOf}.` : "Opens Book: longs ÷ Book: shorts on Charts, the same two baskets."}
            data-testid="book-ratio-leg-chart">
            <ChartIcon className="w-3 h-3" />Open in Charts
          </button></Hinted>
        </div>
        <div className="h-[96px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -18 }}>
              <XAxis dataKey="date" ticks={ticks} interval={0} tick={{ fontSize: 9, fill: ct.text }} tickFormatter={(d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`} />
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
  );
}

/** Where the leg chart goes while the two baskets are read, or when they have nothing to chart. */
export function LegCardNote({ text, loading }: { text: string; loading: boolean }) {
  return (
    <div className="flex-1 min-w-[300px] rounded border border-border/40 bg-card/40 px-2 py-3 text-[11px] text-muted-foreground flex items-center gap-1.5"
      data-testid={loading ? "book-ratio-leg-loading" : "book-ratio-leg-none"}>
      {loading && <Loader2 className="w-3 h-3 animate-spin" />}{text}
    </div>
  );
}

/** Opens a ratio on Charts (a new window): with your HARSI pullback's indicators when that is the judge. */
export function openBookRatio(a: string, b: string, judge: { kind?: "harsi" }): void {
  if (judge.kind === "harsi") openHarsiOnCharts([a, b]);
  else openRatioInChartsWindow(a, b, "close", "Long/Short Book");
}
