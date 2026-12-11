// The two charts of a signal's record: the average path beside what was to be expected
// (the group's, plus the stock's usual lead over it), and how spread out the results were.
import * as React from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/stock-alerts/components/ui/chart";
import type { SignalDetail, SignalSource } from "./signal-actions";
import { share, signed, SOURCE_NAME } from "./signal-bits";

const PATH = { stock: { label: "The stock", color: "var(--sig-1)" }, expected: { label: "Its group, plus its usual lead", color: "var(--sig-2)" } } satisfies ChartConfig;
const LINES = ["stock", "expected"] as const;

interface PathPoint { days: number; n: number; stock: number; expected: number }

export function PathChart({ d, source }: { d: SignalDetail; source: SignalSource }) {
  const data: PathPoint[] = d.path.filter((p) => p.stock != null && p.expected != null).map((p) => ({ days: p.days, n: p.n, stock: p.stock! * 100, expected: p.expected! * 100 }));
  const end = data[data.length - 1];
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">Average move after it fired</h3>
      {data.length < 2 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No fire in {SOURCE_NAME[source]} is old enough yet.</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-x-4 text-xs" aria-label="Legend">
            {LINES.map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 rounded" style={{ background: PATH[k].color }} aria-hidden />
                <span className="text-muted-foreground">{PATH[k].label}</span>
                <span className="font-medium tabular-nums">{signed(end[k] / 100)}</span>
              </li>
            ))}
            <li className="text-muted-foreground">after {end.days} day{end.days === 1 ? "" : "s"}</li>
          </ul>
          <ChartContainer config={PATH} className="aspect-auto h-[220px] w-full" data-testid="signal-path-chart">
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="days" type="number" domain={[0, "dataMax"]} ticks={[0, 10, 20, 40, 60].filter((x) => x <= end.days)} tick={{ fontSize: 11 }} tickLine={false} />
              <YAxis tickFormatter={(v: number) => `${+v.toFixed(1)}%`} width={44} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.5} />
              <ChartTooltip content={<PathTip />} />
              {LINES.map((k) => (
                <Line key={k} dataKey={k} type="linear" stroke={PATH[k].color} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }} isAnimationActive={false} />
              ))}
            </LineChart>
          </ChartContainer>
        </>
      )}
      <p className="text-[11px] text-muted-foreground">Trading days after getting in. Later days hold fewer fires, so the line can shift for that alone.</p>
    </section>
  );
}

function PathTip({ active, payload }: { active?: boolean; payload?: { payload?: PathPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p || p.days === 0) return null;
  return (
    <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{p.days} trading day{p.days === 1 ? "" : "s"} after</div>
      {LINES.map((k) => (
        <div key={k} className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-3 rounded" style={{ background: PATH[k].color }} aria-hidden />
          <span className="text-muted-foreground">{PATH[k].label}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{signed(p[k] / 100, 2)}</span>
        </div>
      ))}
      <div className="mt-1 text-muted-foreground">{p.n.toLocaleString("en-US")} fires</div>
    </div>
  );
}

const SPREAD = { n: { label: "Fires" } } satisfies ChartConfig;

export function SpreadChart({ d }: { d: SignalDetail }) {
  const total = d.spread.reduce((a, b) => a + b.n, 0);
  const digits = d.spread.length && d.spread[0].to - d.spread[0].from < 0.0099 ? 1 : 0;
  const edge = (v: number) => {
    const s = Math.abs(v * 100).toFixed(digits);
    return `${Number(s) === 0 ? "" : v > 0 ? "+" : "−"}${s}%`;
  };
  const data = d.spread.map((b, i) => ({
    i,
    n: b.n,
    from: b.from,
    good: (b.from + b.to) / 2 > 0,
    label: i === 0 ? `${edge(b.to)} or worse` : i === d.spread.length - 1 ? `${edge(b.from)} or better` : `${edge(b.from)} to ${edge(b.to)}`,
  }));
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-semibold">How spread out the results were, after {d.horizon} days</h3>
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No fire is {d.horizon} trading days old yet, or there is no group to compare with.</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-x-4 text-xs text-muted-foreground" aria-label="Legend">
            <li className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-sm" style={{ background: "var(--sig-1)" }} aria-hidden />In its favour</li>
            <li className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-sm" style={{ background: "var(--sig-2)" }} aria-hidden />Against</li>
          </ul>
          <ChartContainer config={SPREAD} className="aspect-auto h-[220px] w-full" data-testid="signal-spread-chart">
            <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} barCategoryGap={1}>
              <CartesianGrid vertical={false} />
              {/* Each bar's label is its left edge; every fifth is written, so the middle one is zero. */}
              <XAxis dataKey="i" interval={0} tickFormatter={(i: number) => (i % 5 === 0 && i > 0 ? edge(data[i].from) : "")} tick={{ fontSize: 11 }} tickLine={false} />
              <YAxis width={36} allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <ChartTooltip
                cursor={{ fillOpacity: 0.3 }}
                content={({ active, payload }) => {
                  const p = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
                  if (!p) return null;
                  return (
                    <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
                      <div className="font-medium">{p.label}</div>
                      <div className="text-muted-foreground">{p.n.toLocaleString("en-US")} fires, {share(p.n / total)}</div>
                    </div>
                  );
                }}
              />
              <Bar dataKey="n" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {data.map((b) => <Cell key={b.i} fill={b.good ? "var(--sig-1)" : "var(--sig-2)"} />)}
              </Bar>
            </BarChart>
          </ChartContainer>
        </>
      )}
      <p className="text-[11px] text-muted-foreground">
        How far the stock beat its group, less its usual lead{d.signal.read === "down" ? ", turned round because this one is read Down" : ""}. The end bars hold everything beyond.
      </p>
    </section>
  );
}
