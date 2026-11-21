// Tiny inline path chart for table rows (Event Lab › Performance, docs/perf-path-charts-plan.md).
// SVG only; hover shows the point's label and value.
import { useState } from "react";
import { guardLine } from "@/lib/chartTheme";
import { useResolvedTheme } from "@/lib/theme";

export interface SparkMark { frac: number; label: string }

/** Path as an SVG `d` over [lo, hi] (gaps at non-finite values). */
function pathD(values: readonly number[], w: number, h: number, lo: number, hi: number): string {
  const n = values.length;
  let d = ""; let pen = false;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) { pen = false; return; }
    d += `${pen ? "L" : "M"}${((i / (n - 1)) * (w - 2) + 1).toFixed(1)},${(h - 1 - ((v - lo) / (hi - lo)) * (h - 2)).toFixed(1)}`;
    pen = true;
  });
  return d;
}

export function Sparkline({
  values, width = 84, height = 18, marks, zeroFrac, highlight, labelAt, invert = false, onClick, testId, title, overlay, zoom = false,
}: {
  /** A second path drawn in amber over the first (this year's live path, C3); NaN = not yet. */
  overlay?: readonly number[] | null;
  /** Show a larger chart above the sparkline while hovering. */
  zoom?: boolean;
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
  // Line colours are authored for dark; guardLine darkens them to 3:1 on the light page.
  const theme = useResolvedTheme();
  const g = (c: string) => guardLine(c, theme);
  const vals = values.filter((v) => Number.isFinite(v));
  if (vals.length < 2) return <span className="inline-block text-[9px] text-muted-foreground" style={{ width }} data-testid={testId}>—</span>;
  const ov = overlay && overlay.length === values.length ? overlay : null;
  const ovVals = ov ? ov.filter((v) => Number.isFinite(v)) : [];
  let lo = Math.min(0, ...vals, ...ovVals), hi = Math.max(0, ...vals, ...ovVals);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  let ovLast = -1;
  if (ov) for (let i = ov.length - 1; i >= 0; i--) if (Number.isFinite(ov[i])) { ovLast = i; break; }
  const n = values.length;
  const x = (i: number) => (i / (n - 1)) * (width - 2) + 1;
  const y = (v: number) => height - 1 - ((v - lo) / (hi - lo)) * (height - 2);
  let d = ""; let pen = false;
  values.forEach((v, i) => { if (!Number.isFinite(v)) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
  const last = [...values].reverse().find((v) => Number.isFinite(v)) ?? 0;
  const good = invert ? last < 0 : last > 0;
  const stroke = g(last === 0 ? "#a1a1aa" : good ? "#34d399" : "#f87171");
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
        {zeroFrac !== undefined && <line x1={zeroFrac * (width - 2) + 1} x2={zeroFrac * (width - 2) + 1} y1={0} y2={height} stroke={g("#fbbf24")} strokeOpacity={0.6} />}
        <path d={d} fill="none" stroke={ov ? g("#a1a1aa") : stroke} strokeWidth={1.2} />
        {ov && <path d={pathD(ov, width, height, lo, hi)} fill="none" stroke={g("#fbbf24")} strokeWidth={1.3} data-testid={testId ? `${testId}-live` : undefined} />}
        {ov && ovLast >= 0 && <circle cx={x(ovLast)} cy={y(ov[ovLast])} r={1.7} fill={g("#fbbf24")} />}
        {hover !== null && hv !== null && Number.isFinite(hv) && <circle cx={x(hover)} cy={y(hv)} r={1.8} fill={stroke} />}
      </svg>
      {hover !== null && hv !== null && Number.isFinite(hv) && !zoom && (
        <span className="absolute left-1/2 -translate-x-1/2 -top-5 z-30 whitespace-nowrap rounded bg-popover border border-border text-popover-foreground dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-200 px-1 text-[9px] font-mono pointer-events-none">
          {labelAt ? `${labelAt(hover)} · ` : ""}{hv >= 0 ? "+" : ""}{hv.toFixed(1)}%{ov && Number.isFinite(ov[hover]) ? ` · this year ${ov[hover] >= 0 ? "+" : ""}${ov[hover].toFixed(1)}%` : ""}
        </span>
      )}
      {zoom && hover !== null && (() => {
        const W = 260, H = 96;
        const zx = (i: number) => (i / (n - 1)) * (W - 2) + 1;
        const zy = (v: number) => H - 1 - ((v - lo) / (hi - lo)) * (H - 2);
        return (
          <span className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 z-40 rounded border border-border bg-popover/95 dark:border-zinc-700 dark:bg-zinc-900/95 p-1.5 pointer-events-none shadow-lg" style={{ width: W + 12 }} data-testid={testId ? `${testId}-zoom` : undefined}>
            <span className="block text-[9px] font-mono text-zinc-300 mb-0.5 whitespace-nowrap">
              {labelAt ? `${labelAt(hover)} · ` : ""}avg {hv != null && Number.isFinite(hv) ? `${hv >= 0 ? "+" : ""}${hv.toFixed(1)}%` : "—"}
              {ov ? ` · this year ${Number.isFinite(ov[hover]) ? `${ov[hover] >= 0 ? "+" : ""}${ov[hover].toFixed(1)}%` : "—"}` : ""}
            </span>
            <svg width={W} height={H} className="block">
              <line x1={0} x2={W} y1={zy(0)} y2={zy(0)} stroke={g("#71717a")} strokeDasharray="2 2" />
              <path d={pathD(values, W, H, lo, hi)} fill="none" stroke={ov ? g("#d4d4d8") : stroke} strokeWidth={1.6} />
              {ov && <path d={pathD(ov, W, H, lo, hi)} fill="none" stroke={g("#fbbf24")} strokeWidth={1.8} />}
              {ov && ovLast >= 0 && <circle cx={zx(ovLast)} cy={zy(ov[ovLast])} r={2.5} fill={g("#fbbf24")} />}
              <line x1={zx(hover)} x2={zx(hover)} y1={0} y2={H} stroke={g("#a1a1aa")} strokeOpacity={0.4} />
            </svg>
            <span className="block text-[9px] text-zinc-400 mt-0.5">{ov ? "grey = average year · amber = this year so far" : "average path"}</span>
          </span>
        );
      })()}
    </span>
  );
}
