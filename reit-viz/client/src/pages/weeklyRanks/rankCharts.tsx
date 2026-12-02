// Line chart over dates for Weekly Ranks › Over time and › Groups
// (docs/weekly-ranks-rebuild-plan.md §2.2, §3.2). Plain SVG: a few dozen points per
// line at most. Strong lines are coloured and labelled at their right end; faint ones
// draw the rest of the field. Hover any line to highlight it.
import { useEffect, useMemo, useRef, useState } from "react";

/** Categorical colours readable on both the light and the dark theme. */
export const RANK_PALETTE = ["#3b82f6", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#14b8a6", "#a855f7", "#eab308"];

export interface ChartSeries {
  key: string;
  label: string;
  values: Array<number | null>;
  color?: string;
  /** Coloured + labelled; otherwise a faint context line. */
  strong: boolean;
}

const DAY = 86400000;
const dayNum = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
const shortDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((es) => { const cw = Math.round(es[0].contentRect.width); if (cw > 0) setW(cw); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function RankLineChart({
  dates,
  series,
  yMin,
  yMax,
  invert,
  yTicks,
  fmtY,
  height = 340,
  markers = [],
  tooltip,
  testId,
}: {
  dates: string[];
  series: ChartSeries[];
  yMin: number;
  yMax: number;
  /** true: yMin is drawn at the TOP (rank 1 at the top). */
  invert: boolean;
  yTicks: number[];
  fmtY: (v: number) => string;
  height?: number;
  /** Labelled vertical ticks (snapshots, today). */
  markers?: Array<{ date: string; label: string }>;
  /** Hover text for a series at a point index. */
  tooltip?: (s: ChartSeries, i: number) => string;
  testId: string;
}) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<{ key: string; i: number } | null>(null);
  // Right margin fits the longest end label (≈5.8px a character at 10px), capped; longer
  // labels are cut with "…" (hover shows the full name).
  const LABEL_MAX = 26;
  const longest = Math.min(LABEL_MAX, Math.max(4, ...series.filter((s) => s.strong).map((s) => s.label.length)));
  const PAD = { l: 34, r: Math.round(longest * 5.8 + 14), t: 10, b: 24 };
  const cut = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);
  const iw = Math.max(40, width - PAD.l - PAD.r);
  const ih = Math.max(40, height - PAD.t - PAD.b);
  const d0 = dates.length ? dayNum(dates[0]) : 0;
  const d1 = dates.length ? dayNum(dates[dates.length - 1]) : 1;
  const x = (iso: string) => (d1 === d0 ? PAD.l + iw / 2 : PAD.l + ((dayNum(iso) - d0) / (d1 - d0)) * iw);
  const span = yMax - yMin || 1;
  const y = (v: number) => {
    const f = (v - yMin) / span;
    return PAD.t + (invert ? f : 1 - f) * ih;
  };
  const xs = useMemo(() => dates.map((d) => x(d)), [dates, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const pathOf = (vals: Array<number | null>) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${xs[i].toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  // End labels for strong lines, nudged apart vertically.
  const labels = useMemo(() => {
    const out: Array<{ key: string; label: string; color: string; y: number }> = [];
    for (const s of series) {
      if (!s.strong) continue;
      let last = -1;
      for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] != null) { last = i; break; }
      if (last < 0) continue;
      out.push({ key: s.key, label: s.label, color: s.color ?? "currentColor", y: y(s.values[last]!) });
    }
    out.sort((a, b) => a.y - b.y);
    for (let i = 1; i < out.length; i++) if (out[i].y - out[i - 1].y < 11) out[i].y = out[i - 1].y + 11;
    return out;
  }, [series, width, height, yMin, yMax, invert]); // eslint-disable-line react-hooks/exhaustive-deps

  const hovered = hover ? series.find((s) => s.key === hover.key) : null;
  const xTickIdx = useMemo(() => {
    if (dates.length <= 6) return dates.map((_, i) => i);
    const step = Math.ceil(dates.length / 6);
    const idx = dates.map((_, i) => i).filter((i) => i % step === 0);
    if (idx[idx.length - 1] !== dates.length - 1) idx.push(dates.length - 1);
    return idx;
  }, [dates]);

  // Nearest point of the hovered line to the pointer (for the tooltip).
  const onMove = (e: React.MouseEvent<SVGSVGElement>, key: string) => {
    const rect = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect();
    const px = e.clientX - rect.left;
    let best = 0;
    xs.forEach((xx, i) => { if (Math.abs(xx - px) < Math.abs(xs[best] - px)) best = i; });
    setHover({ key, i: best });
  };

  return (
    <div ref={wrapRef} className="relative w-full" data-testid={testId}>
      <svg width={width} height={height} className="block text-muted-foreground" onMouseLeave={() => setHover(null)}>
        {/* grid + y ticks */}
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD.l} x2={PAD.l + iw} y1={y(v)} y2={y(v)} stroke="currentColor" strokeOpacity={0.12} />
            <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fontSize={9.5} fill="currentColor">{fmtY(v)}</text>
          </g>
        ))}
        {/* x ticks */}
        {xTickIdx.map((i) => (
          <text key={`x${i}`} x={xs[i]} y={height - 6} textAnchor="middle" fontSize={9.5} fill="currentColor">{shortDate(dates[i])}</text>
        ))}
        {markers.map((m) => (
          <g key={`m${m.date}${m.label}`}>
            <line x1={x(m.date)} x2={x(m.date)} y1={PAD.t} y2={PAD.t + ih} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 3" />
            <title>{m.label}</title>
          </g>
        ))}
        {/* faint field first, strong lines on top, the hovered one last */}
        {[...series.filter((s) => !s.strong), ...series.filter((s) => s.strong)].map((s) => {
          const isHover = hover?.key === s.key;
          const d = pathOf(s.values);
          if (!d) return null;
          return (
            <g key={s.key} data-testid={`${testId}-line`} data-key={s.key}>
              <path d={d} fill="none" stroke={s.strong ? s.color : "currentColor"} strokeOpacity={s.strong ? (hover && !isHover ? 0.35 : 1) : isHover ? 0.9 : 0.1}
                strokeWidth={isHover ? 3 : s.strong ? 1.8 : 1} strokeLinejoin="round" strokeLinecap="round" />
              {s.strong && s.values.map((v, i) => v == null ? null : <circle key={i} cx={xs[i]} cy={y(v)} r={isHover ? 3 : 2} fill={s.color} fillOpacity={hover && !isHover ? 0.35 : 1} />)}
              {/* wide invisible hit area */}
              <path d={d} fill="none" stroke="transparent" strokeWidth={10} style={{ cursor: "pointer" }}
                onMouseMove={(e) => onMove(e as unknown as React.MouseEvent<SVGSVGElement>, s.key)} />
            </g>
          );
        })}
        {labels.map((l) => (
          <text key={`l${l.key}`} x={PAD.l + iw + 6} y={l.y + 3} fontSize={10} fontWeight={hover?.key === l.key ? 700 : 500} fill={l.color}
            onMouseEnter={() => setHover({ key: l.key, i: dates.length - 1 })} style={{ cursor: "default" }}>{cut(l.label)}<title>{l.label}</title></text>
        ))}
      </svg>
      {hovered && hover && tooltip && (
        <div className="pointer-events-none absolute z-10 rounded border border-border bg-popover px-2 py-1 text-[11px] shadow"
          style={{ left: Math.min(xs[hover.i] + 8, width - 220), top: 4 }} data-testid={`${testId}-tip`}>
          {tooltip(hovered, hover.i)}
        </div>
      )}
    </div>
  );
}

/** Tiny inline sparkline of ranks (rank 1 at the top), for the rank table's Trend column. */
export function RankSpark({ values, n, testId }: { values: Array<number | null>; n: number; testId?: string }) {
  const W = 56, H = 16;
  const pts = values.map((v, i) => (v == null ? null : { x: values.length < 2 ? W / 2 : (i / (values.length - 1)) * (W - 2) + 1, y: 1 + ((v - 1) / Math.max(1, n - 1)) * (H - 2) }));
  const real = pts.filter((p): p is { x: number; y: number } => p != null);
  if (real.length < 2) return <span className="text-muted-foreground dark:text-muted-foreground/85" data-testid={testId}>—</span>;
  let d = "";
  let pen = false;
  for (const p of pts) { if (!p) { pen = false; continue; } d += `${pen ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`; pen = true; }
  const first = real[0], last = real[real.length - 1];
  const color = last.y < first.y - 0.5 ? "#10b981" : last.y > first.y + 0.5 ? "#ef4444" : "currentColor";
  return (
    <svg width={W} height={H} className="inline-block align-middle text-muted-foreground" data-testid={testId}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} strokeLinejoin="round" />
      <circle cx={last.x} cy={last.y} r={1.8} fill={color} />
    </svg>
  );
}
