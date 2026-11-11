// Tiny inline path chart for table rows (Event Lab › Performance, docs/perf-path-charts-plan.md).
// SVG only; hover shows the point's label and value.
import { useState } from "react";

export interface SparkMark { frac: number; label: string }

export function Sparkline({
  values, width = 84, height = 18, marks, zeroFrac, highlight, labelAt, invert = false, onClick, testId, title,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
  /** Vertical ticks at fractions of the width (period starts). */
  marks?: SparkMark[];
  /** A reference vertical line (event day 0). */
  zeroFrac?: number;
  /** A shaded span [from, to] (the current quarter / month). */
  highlight?: [number, number];
  /** Hover label for point i. */
  labelAt?: (i: number) => string;
  /** Bearish windows: down is good (colour the end green when negative). */
  invert?: boolean;
  onClick?: () => void;
  testId?: string;
  title?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const vals = values.filter((v) => Number.isFinite(v));
  if (vals.length < 2) return <span className="inline-block text-[9px] text-muted-foreground" style={{ width }} data-testid={testId}>—</span>;
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  const n = values.length;
  const x = (i: number) => (i / (n - 1)) * (width - 2) + 1;
  const y = (v: number) => height - 1 - ((v - lo) / (hi - lo)) * (height - 2);
  let d = ""; let pen = false;
  values.forEach((v, i) => { if (!Number.isFinite(v)) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
  const last = [...values].reverse().find((v) => Number.isFinite(v)) ?? 0;
  const good = invert ? last < 0 : last > 0;
  const stroke = last === 0 ? "#a1a1aa" : good ? "#34d399" : "#f87171";
  const hv = hover !== null ? values[hover] : null;
  return (
    <span
      className={`relative inline-block align-middle ${onClick ? "cursor-pointer" : ""}`}
      style={{ width, height }}
      onClick={(e) => { if (onClick) { e.stopPropagation(); onClick(); } }}
      onMouseMove={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1))))); }}
      onMouseLeave={() => setHover(null)}
      title={title}
      data-testid={testId}
    >
      <svg width={width} height={height} className="block">
        {highlight && <rect x={highlight[0] * width} y={0} width={Math.max(1, (highlight[1] - highlight[0]) * width)} height={height} fill="currentColor" opacity={0.08} />}
        <line x1={0} x2={width} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 2" />
        {marks?.map((m, i) => <line key={i} x1={m.frac * (width - 2) + 1} x2={m.frac * (width - 2) + 1} y1={0} y2={height} stroke="currentColor" strokeOpacity={0.25} />)}
        {zeroFrac !== undefined && <line x1={zeroFrac * (width - 2) + 1} x2={zeroFrac * (width - 2) + 1} y1={0} y2={height} stroke="#fbbf24" strokeOpacity={0.6} />}
        <path d={d} fill="none" stroke={stroke} strokeWidth={1.2} />
        {hover !== null && hv !== null && Number.isFinite(hv) && <circle cx={x(hover)} cy={y(hv)} r={1.8} fill={stroke} />}
      </svg>
      {hover !== null && hv !== null && Number.isFinite(hv) && (
        <span className="absolute left-1/2 -translate-x-1/2 -top-5 z-30 whitespace-nowrap rounded bg-zinc-900 border border-zinc-700 px-1 text-[9px] font-mono text-zinc-200 pointer-events-none">
          {labelAt ? `${labelAt(hover)} · ` : ""}{hv >= 0 ? "+" : ""}{hv.toFixed(1)}%
        </span>
      )}
    </span>
  );
}
