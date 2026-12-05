// Breadth › drill-down › "What happened next" (docs/breadth-universe-plan.md §6):
// how members did over the next 1W / 1M / 3M after being this far from their
// average, pooled over the group (by distance decile and by raw distance band),
// the group's own breadth by quintile, and one member's own history and tables.
// The numbers come from breadth.Study (stockalert/indicator/breadth/study.go).

import * as React from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceDot, ReferenceLine, XAxis, YAxis } from "recharts";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/stock-alerts/components/ui/button";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/stock-alerts/components/ui/chart";
import type {
  BreadthBucketData,
  BreadthCellData,
  BreadthGroupStudyData,
  BreadthMemberData,
  BreadthMemberStudyData,
} from "./breadth-actions";

export const HORIZON_LABEL: Record<number, string> = { 5: "1W", 21: "1M", 63: "3M" };
const hLabel = (h: number) => HORIZON_LABEL[h] ?? `${h}d`;

/** "+1.8%", "−0.4%", "—". */
export function signedPct(v: number | null | undefined, digits = 1): string {
  if (v == null) return "—";
  const r = +v.toFixed(digits);
  if (r === 0) return `${(0).toFixed(digits)}%`;
  return `${r > 0 ? "+" : "−"}${Math.abs(r).toFixed(digits)}%`;
}

function Signed({ v, t }: { v: number | null | undefined; t?: number | null }) {
  if (v == null) return <span className="text-muted-foreground">—</span>;
  // Under |t| = 2 the difference is within what chance gives: shown muted.
  const weak = t == null || Math.abs(t) < 2;
  return (
    <span
      className={cn(
        "tabular-nums",
        weak ? "text-muted-foreground" : v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"
      )}
    >
      {signedPct(v)}
    </span>
  );
}

function cellTitle(c: BreadthCellData | undefined, raw = false): string | undefined {
  if (!c || !c.n) return undefined;
  const parts = raw
    ? [`average ${signedPct(c.meanRaw, 2)}`, `${c.hit == null ? "—" : c.hit.toFixed(0)}% up`]
    : [`vs group ${signedPct(c.meanExcess, 2)}`, `raw ${signedPct(c.meanRaw, 2)}`, `${c.hit == null ? "—" : c.hit.toFixed(0)}% beat the group`];
  parts.push(`t ${c.tStat == null ? "—" : c.tStat.toFixed(1)}`, `${c.n.toLocaleString()} readings`);
  if (c.days !== c.n) parts.push(`${c.days.toLocaleString()} days`);
  return parts.join(" · ");
}

/** A bucket's range: signed distances ("−4.9% to −3.3%"), or plain shares for the group's % above ("45% to 62%"). */
function rangeText(b: BreadthBucketData, plain = false): string {
  const f = (v: number | null) =>
    v == null ? "" : plain ? `${Math.round(v)}%` : signedPct(v, Math.abs(v) < 10 ? 1 : 0);
  if (plain && b.lo != null && b.hi != null && Math.round(b.lo) === Math.round(b.hi)) return f(b.lo);
  if (b.lo == null && b.hi == null) return "—";
  if (b.lo == null) return `≤ ${f(b.hi)}`;
  if (b.hi == null) return `≥ ${f(b.lo)}`;
  return `${f(b.lo)} to ${f(b.hi)}`;
}

/**
 * Buckets × horizons. `mode`: "excess" (members vs the group) or "raw" (the
 * group's own breadth: its equal-weight return). `rangeLabel` names the range
 * column ("Middle half", "Range", "Its range").
 */
export function BucketTable({
  buckets,
  all,
  horizons,
  horizon,
  mode,
  rangeLabel,
  todayLabel,
  testId,
}: {
  buckets: BreadthBucketData[];
  all: BreadthCellData[];
  horizons: number[];
  horizon: number;
  mode: "excess" | "raw";
  rangeLabel: string | null;
  todayLabel: string;
  testId: string;
}) {
  const hi = Math.max(0, horizons.indexOf(horizon));
  const val = (c: BreadthCellData | undefined) => (mode === "excess" ? c?.meanExcess : c?.meanRaw);
  const hitLabel = mode === "excess" ? `${hLabel(horizon)} beat` : `${hLabel(horizon)} up`;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs" data-testid={testId}>
        <thead className="whitespace-nowrap border-b bg-muted/40 text-left [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-medium">
          <tr>
            <th>Bucket</th>
            {rangeLabel && <th>{rangeLabel}</th>}
            <th className="text-right">Readings</th>
            {horizons.map((h) => (
              <th key={h} className="text-right">{mode === "excess" ? `${hLabel(h)} vs group` : `${hLabel(h)} return`}</th>
            ))}
            <th className="text-right">{hitLabel}</th>
            <th className="text-right" title="t-statistic: the average over its standard error, counting overlapping windows once">t</th>
            <th className="text-right">{todayLabel}</th>
          </tr>
        </thead>
        <tbody className="[&_td]:px-2.5 [&_td]:py-1.5">
          {buckets.map((b, i) => {
            const c = b.cells[hi];
            return (
              <tr key={i} className={cn("border-b last:border-0", b.membersToday > 0 && "bg-[var(--breadth-1)]/[0.07]")} data-testid={`${testId}-row`}>
                <td className="whitespace-nowrap font-medium">{b.label}</td>
                {rangeLabel && <td className="whitespace-nowrap tabular-nums text-muted-foreground">{rangeText(b, mode === "raw")}</td>}
                <td className="text-right tabular-nums">{b.readings.toLocaleString()}</td>
                {horizons.map((h, k) => (
                  <td key={h} className="text-right" title={cellTitle(b.cells[k], mode === "raw")}>
                    <Signed v={val(b.cells[k])} t={b.cells[k]?.tStat} />
                  </td>
                ))}
                <td className="text-right tabular-nums">{c?.hit == null ? "—" : `${c.hit.toFixed(0)}%`}</td>
                <td className="text-right tabular-nums text-muted-foreground">{c?.tStat == null ? "—" : c.tStat.toFixed(1)}</td>
                <td className="text-right tabular-nums">{b.membersToday || ""}</td>
              </tr>
            );
          })}
          <tr className="border-t bg-muted/20 text-muted-foreground">
            <td className="font-medium">All days</td>
            {rangeLabel && <td />}
            <td className="text-right tabular-nums">{(all[0]?.n ?? 0).toLocaleString()}</td>
            {horizons.map((h, k) => (
              <td key={h} className="text-right tabular-nums" title={cellTitle(all[k], mode === "raw")}>{signedPct(val(all[k]))}</td>
            ))}
            <td className="text-right tabular-nums">{all[hi]?.hit == null ? "—" : `${all[hi].hit!.toFixed(0)}%`}</td>
            <td className="text-right tabular-nums">{all[hi]?.tStat == null ? "—" : all[hi].tStat!.toFixed(1)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Toggle<T extends string | number>({
  options,
  value,
  onChange,
  label,
  testId,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  testId?: string;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <Button
          key={String(o.value)}
          size="sm"
          variant={value === o.value ? "default" : "outline"}
          className="h-7 px-2 text-xs"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

/** Mean excess return by distance decile, one bar per decile; today's members under each. */
function DecileBars({ study, horizon }: { study: BreadthGroupStudyData; horizon: number }) {
  const k = Math.max(0, study.horizons.indexOf(horizon));
  const data = study.deciles.map((b, i) => ({
    i: i + 1,
    label: b.label,
    value: b.cells[k]?.meanExcess ?? null,
    cell: b.cells[k],
    bucket: b,
  }));
  const config = { value: { label: `${hLabel(horizon)} vs group`, color: "var(--breadth-1)" } } satisfies ChartConfig;
  // A symmetric axis on a round step, so 0 sits in the middle and ticks read "0.1%", not "0.105%".
  const m = niceCeil(Math.max(1e-6, ...data.map((d) => Math.abs(d.value ?? 0))));
  const ticks = [-m, -m / 2, 0, m / 2, m];
  return (
    <ChartContainer config={config} className="h-[220px] w-full" data-testid="breadth-study-chart">
      <BarChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }} barCategoryGap={2}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="i"
          tickLine={false}
          interval={0}
          height={34}
          tick={(p: { x: number; y: number; payload: { value: number } }) => {
            const today = data[p.payload.value - 1]?.bucket.membersToday ?? 0;
            return (
              <g transform={`translate(${p.x},${p.y})`}>
                <text dy={10} textAnchor="middle" fontSize={11} className="fill-muted-foreground">{p.payload.value}</text>
                {today > 0 && (
                  <text dy={24} textAnchor="middle" fontSize={10} className="fill-foreground">{today} now</text>
                )}
              </g>
            );
          }}
        />
        <YAxis domain={[-m, m]} ticks={ticks} tickFormatter={(v: number) => signedPct(v, tickDigits(m))} width={60} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
        <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.7} />
        <ChartTooltip
          cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }}
          content={({ active, payload }) => {
            const row = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : undefined;
            if (!row) return null;
            return (
              <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
                <div className="mb-1 font-medium">{row.label}</div>
                <div className="text-muted-foreground">Middle half {rangeText(row.bucket)} from the average</div>
                <div className="mt-1 tabular-nums">{hLabel(horizon)} vs group <strong>{signedPct(row.cell?.meanExcess, 2)}</strong></div>
                <div className="tabular-nums text-muted-foreground">raw {signedPct(row.cell?.meanRaw, 2)} · {row.cell?.hit == null ? "—" : row.cell.hit.toFixed(0)}% beat · t {row.cell?.tStat == null ? "—" : row.cell.tStat.toFixed(1)}</div>
                <div className="tabular-nums text-muted-foreground">{(row.cell?.n ?? 0).toLocaleString()} readings{row.bucket.membersToday ? ` · ${row.bucket.membersToday} members here now` : ""}</div>
              </div>
            );
          }}
        />
        {/* A negative bar is drawn from its value back to zero, so [4, 4, 0, 0]
            rounds the data end of every bar, above or below the line. */}
        <Bar dataKey="value" isAnimationActive={false} maxBarSize={36} radius={[4, 4, 0, 0]}>
          {data.map((d) => (
            <Cell key={d.i} fill="var(--breadth-1)" fillOpacity={d.bucket.membersToday > 0 ? 1 : 0.55} />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}

/** The smallest 1, 2, 2.5 or 5 × 10^k at or above x. */
function niceCeil(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x));
  for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= x - 1e-12) return f * p;
  return 10 * p;
}

/** Decimals that show ±m and ±m/2 exactly (at most 3): 2.5 → 1, 0.125 → 3. */
function tickDigits(m: number): number {
  for (let d = 0; d < 3; d++) {
    const x = (m / 2) * 10 ** d;
    if (Math.abs(x - Math.round(x)) < 1e-9) return d;
  }
  return 3;
}

const LIMITS = [
  "The price database starts in March 2021: one market, mostly one regime.",
  "No delisted names. Stocks that fell far below their average and then disappeared are missing, so readings far below the average look better than they were.",
  "Windows overlap (a 3-month return is read every day), and t counts them once per horizon; under |t| = 2 a number is shown muted.",
  "Many buckets × horizons means some cells look good by chance.",
];

/** The pooled study for the drill-down's group. */
export function GroupStudySection({
  study,
  loading,
  error,
  periods,
  periodIndex,
  onPeriodIndex,
  groupName,
}: {
  study: BreadthGroupStudyData | null;
  loading: boolean;
  error: string | null;
  periods: number[];
  periodIndex: number;
  onPeriodIndex: (i: number) => void;
  groupName: string;
}) {
  const [horizon, setHorizon] = React.useState(21);
  const [view, setView] = React.useState<"deciles" | "bands">("deciles");
  return (
    <section className="space-y-3" data-testid="breadth-study">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">What happened next</h3>
          <p className="text-xs text-muted-foreground">
            Every member on every past day, by how far it was from its {study ? `${study.period}-day` : ""} average: its return over the next
            week, month and quarter against the group&apos;s equal-weight average.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {periods.length === 2 && (
            <Toggle
              label="Average the study reads"
              value={periodIndex}
              onChange={onPeriodIndex}
              options={periods.map((p, i) => ({ value: i, label: `${p}-day` }))}
              testId="breadth-study-period"
            />
          )}
          <Toggle
            label="Horizon"
            value={horizon}
            onChange={setHorizon}
            options={(study?.horizons ?? [5, 21, 63]).map((h) => ({ value: h, label: hLabel(h) }))}
            testId="breadth-study-horizon"
          />
        </div>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !study ? (
        <p className="text-sm text-muted-foreground">{loading ? "Working through every member's history…" : "No study for this group."}</p>
      ) : (study.allDays[0]?.n ?? 0) === 0 ? (
        <p className="text-sm text-muted-foreground">Not enough history yet: a member needs a year of readings before its distances rank.</p>
      ) : (
        <>
          <div className="space-y-1">
            <p className="text-xs">
              <span className="font-medium">{hLabel(horizon)} return vs the group, by distance decile</span>
              <span className="text-muted-foreground"> (1 = furthest below its own usual range, 10 = furthest above; readings since {study.from})</span>
            </p>
            <DecileBars study={study} horizon={horizon} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <Toggle
              label="Table"
              value={view}
              onChange={setView}
              options={[
                { value: "deciles", label: "By decile" },
                { value: "bands", label: "By % from the average" },
              ]}
              testId="breadth-study-view"
            />
          </div>
          {view === "deciles" ? (
            <BucketTable
              buckets={study.deciles}
              all={study.allDays}
              horizons={study.horizons}
              horizon={horizon}
              mode="excess"
              rangeLabel="Middle half"
              todayLabel="Now"
              testId="breadth-study-deciles"
            />
          ) : (
            <BucketTable
              buckets={study.bands}
              all={study.allDays}
              horizons={study.horizons}
              horizon={horizon}
              mode="excess"
              rangeLabel={null}
              todayLabel="Now"
              testId="breadth-study-bands"
            />
          )}
          <p className="text-[11px] text-muted-foreground">
            A decile is the name&apos;s own: where that day&apos;s distance ranked among the name&apos;s earlier distances (after a year of
            them), so &quot;10th&quot; for a calm REIT and for a volatile miner are different distances. The range is the middle half of the
            readings in it.
          </p>

          <div className="space-y-1 pt-2">
            <h4 className="text-xs font-semibold">The group&apos;s own breadth</h4>
            <p className="text-xs text-muted-foreground">
              Days by where {groupName}&apos;s % above stood in its own history, and the group&apos;s equal-weight return after them.
              {study.breadthPctileToday != null && ` Today: ${Math.round(study.breadthPctileToday)}th percentile.`} Few independent
              windows: weak evidence.
            </p>
            <BucketTable
              buckets={study.breadthQuintiles}
              all={study.breadthAllDays}
              horizons={study.horizons}
              horizon={horizon}
              mode="raw"
              rangeLabel="% above"
              todayLabel="Today"
              testId="breadth-study-breadth"
            />
          </div>
        </>
      )}
      <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted-foreground" data-testid="breadth-study-limits">
        {LIMITS.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  );
}

/** One member's distance history and its own decile and band tables. */
export function MemberStudyPanel({
  member,
  study,
  loading,
  period,
  onClose,
}: {
  member: BreadthMemberData;
  study: BreadthMemberStudyData | null;
  loading: boolean;
  period: number;
  onClose: () => void;
}) {
  const [horizon, setHorizon] = React.useState(21);
  const [view, setView] = React.useState<"deciles" | "bands">("deciles");
  const history = React.useMemo(
    () => (study?.history ?? []).filter((h) => h.distancePct != null).map((h) => ({ date: h.date, dist: h.distancePct, pctile: h.pctile })),
    [study]
  );
  const last = history[history.length - 1];
  const config = { dist: { label: `% from ${period}-day`, color: "var(--breadth-1)" } } satisfies ChartConfig;
  return (
    <section className="space-y-3 rounded-lg border bg-muted/10 p-3" data-testid="breadth-member-study">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">
            {member.symbol}
            {member.vizTicker && <span className="font-normal text-muted-foreground"> ({member.vizTicker})</span>}
            <span className="font-normal text-muted-foreground"> · % from its {period}-day average</span>
          </h4>
          {member.distancePctile != null && member.distancePct[0] != null && (
            <p className="text-xs text-muted-foreground">
              Now {signedPct(last?.dist ?? null)}, the {Math.round(member.distancePctile)}th percentile of its own distances so far.
            </p>
          )}
        </div>
        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={onClose} aria-label="Close the member's study">
          <X className="h-4 w-4" />
        </Button>
      </div>
      {!study ? (
        <p className="text-sm text-muted-foreground">{loading ? "Reading its history…" : "No history for this name."}</p>
      ) : (
        <>
          {history.length >= 2 && (
            <ChartContainer config={config} className="h-[180px] w-full" data-testid="breadth-member-chart">
              <LineChart data={history} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" })}
                  minTickGap={48}
                  tick={{ fontSize: 11 }}
                  tickLine={false}
                />
                <YAxis tickFormatter={(v) => `${v}%`} width={44} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeOpacity={0.7} />
                <ChartTooltip
                  content={({ active, payload }) => {
                    const row = active ? (payload?.[0]?.payload as (typeof history)[number] | undefined) : undefined;
                    if (!row) return null;
                    return (
                      <div className="rounded-md border bg-background px-3 py-2 text-xs shadow-md">
                        <div className="font-medium">{row.date}</div>
                        <div className="tabular-nums">{signedPct(row.dist)} from its {period}-day</div>
                        <div className="tabular-nums text-muted-foreground">
                          {row.pctile == null ? "not ranked yet (needs a year)" : `${Math.round(row.pctile)}th percentile of its distances so far`}
                        </div>
                      </div>
                    );
                  }}
                />
                <Line dataKey="dist" type="monotone" stroke="var(--breadth-1)" strokeWidth={2} dot={false} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }} />
                {last && <ReferenceDot x={last.date} y={last.dist ?? 0} r={4} fill="var(--breadth-1)" stroke="hsl(var(--card))" strokeWidth={2} />}
              </LineChart>
            </ChartContainer>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Toggle
              label="Table"
              value={view}
              onChange={setView}
              options={[
                { value: "deciles", label: "By its deciles" },
                { value: "bands", label: "By % from the average" },
              ]}
            />
            <Toggle label="Horizon" value={horizon} onChange={setHorizon} options={[5, 21, 63].map((h) => ({ value: h, label: hLabel(h) }))} />
          </div>
          <BucketTable
            buckets={view === "deciles" ? study.deciles : study.bands}
            all={study.allDays}
            horizons={[5, 21, 63]}
            horizon={horizon}
            mode="excess"
            rangeLabel={view === "deciles" ? "Its range" : null}
            todayLabel="Now"
            testId="breadth-member-table"
          />
          <p className="text-[11px] text-muted-foreground">
            One name has few independent windows (five years is about 60 separate months): read this beside the group&apos;s table, not
            on its own.
          </p>
        </>
      )}
    </section>
  );
}
