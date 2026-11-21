// Inline path chart for table rows (Event Lab › Performance, docs/perf-path-charts-plan.md;
// bigger + preview + click: docs/eventlab-path-sparklines-plan.md S2–S4). SVG only.
// Hover shows a large preview in a portal (never clipped by the table's scroller); click opens
// the caller's full chart.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { guardLine } from "@/lib/chartTheme";
import { useResolvedTheme } from "@/lib/theme";
import { usePathSize } from "@/components/perf/pathSize";

export interface SparkMark { frac: number; label: string }

const pctFmt = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

/** Path as an SVG `d` over [lo, hi] (gaps at non-finite values), inside x0..x0+w / y0..y0+h. */
function pathD(values: readonly number[], w: number, h: number, lo: number, hi: number, x0 = 0, y0 = 0): string {
  const n = values.length;
  let d = ""; let pen = false;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) { pen = false; return; }
    d += `${pen ? "L" : "M"}${(x0 + (i / (n - 1)) * (w - 2) + 1).toFixed(1)},${(y0 + h - 1 - ((v - lo) / (hi - lo)) * (h - 2)).toFixed(1)}`;
    pen = true;
  });
  return d;
}

const PREVIEW_W = 440;
const PREVIEW_PLOT_H = 170;
const PREVIEW_OPEN_MS = 150;

export function Sparkline({
  values, width, height, marks, zeroFrac, highlight, labelAt, invert = false, onClick, testId, title, overlay, fmt = pctFmt, caption,
}: {
  /** A second path drawn in amber over the first (this year's live path, C3); NaN = not yet. */
  overlay?: readonly number[] | null;
  /** Ignored (the preview is always on); kept so older call sites still type-check. */
  zoom?: boolean;
  values: readonly number[];
  /** Default: the page's Path size (S / M / L). */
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
  /** Opens the full chart. */
  onClick?: () => void;
  testId?: string;
  /** One line on the preview saying what the path is. */
  title?: string;
  /** Legend under the preview (default: average path / this year). */
  caption?: string;
  /** Value text (default "+1.2%"); metric runs pass their unit. */
  fmt?: (v: number) => string;
}) {
  const size = usePathSize();
  const W = width ?? size.w, H = height ?? size.h;
  const [hover, setHover] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const elRef = useRef<HTMLSpanElement | null>(null);
  // Line colours are authored for dark; guardLine darkens them to 3:1 on the light page.
  const theme = useResolvedTheme();
  const g = (c: string) => guardLine(c, theme);
  // Keep the preview on its sparkline when anything scrolls — the user's wheel, or the browser's
  // scroll anchoring when content above changes height as data loads (that used to close it
  // ~150 ms after it opened). Close only once the sparkline has left the window.
  const anchorOpen = !!anchor;
  useEffect(() => {
    if (!anchorOpen) return;
    let raf = 0;
    const follow = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = elRef.current;
        const r = el?.getBoundingClientRect();
        if (!el || !el.isConnected || !r || r.bottom < 0 || r.top > window.innerHeight || r.width === 0) { setAnchor(null); setHover(null); return; }
        setAnchor(r);
      });
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", follow, true); window.removeEventListener("resize", follow); };
  }, [anchorOpen]);
  useEffect(() => () => window.clearTimeout(openTimer.current), []);

  const vals = values.filter((v) => Number.isFinite(v));
  if (vals.length < 2) return <span className="inline-block text-[9px] text-muted-foreground" style={{ width: W }} data-testid={testId} data-spark-state="short" title="Not enough points to draw a path">—</span>;
  const ov = overlay && overlay.length === values.length ? overlay : null;
  const ovVals = ov ? ov.filter((v) => Number.isFinite(v)) : [];
  let lo = Math.min(0, ...vals, ...ovVals), hi = Math.max(0, ...vals, ...ovVals);
  if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
  let ovLast = -1;
  if (ov) for (let i = ov.length - 1; i >= 0; i--) if (Number.isFinite(ov[i])) { ovLast = i; break; }
  const n = values.length;
  const x = (i: number) => (i / (n - 1)) * (W - 2) + 1;
  const y = (v: number) => H - 1 - ((v - lo) / (hi - lo)) * (H - 2);
  const last = [...values].reverse().find((v) => Number.isFinite(v)) ?? 0;
  const good = invert ? last < 0 : last > 0;
  const stroke = g(last === 0 ? "#a1a1aa" : good ? "#34d399" : "#f87171");
  const hv = hover !== null ? values[hover] : null;
  const idxAt = (clientX: number, r: DOMRect) => Math.max(0, Math.min(n - 1, Math.round(((clientX - r.left) / r.width) * (n - 1))));

  return (
    <span
      ref={elRef}
      className={`relative inline-block align-middle rounded ${onClick ? "cursor-pointer hover:ring-1 hover:ring-primary/50" : ""}`}
      style={{ width: W, height: H }}
      onClick={(e) => { if (onClick) { e.stopPropagation(); setAnchor(null); onClick(); } }}
      onMouseEnter={(e) => {
        setHover(idxAt(e.clientX, (e.currentTarget as HTMLElement).getBoundingClientRect()));
        window.clearTimeout(openTimer.current);
        openTimer.current = window.setTimeout(() => { if (elRef.current) setAnchor(elRef.current.getBoundingClientRect()); }, PREVIEW_OPEN_MS);
      }}
      onMouseMove={(e) => setHover(idxAt(e.clientX, (e.currentTarget as HTMLElement).getBoundingClientRect()))}
      onMouseLeave={() => { window.clearTimeout(openTimer.current); setHover(null); setAnchor(null); }}
      aria-label={title ?? "Path chart"}
      data-testid={testId}
      data-spark-state="ready"
    >
      <svg width={W} height={H} className="block">
        {highlight && <rect x={highlight[0] * W} y={0} width={Math.max(1, (highlight[1] - highlight[0]) * W)} height={H} fill="currentColor" opacity={0.08} />}
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="2 2" />
        {marks?.map((m, i) => <line key={i} x1={m.frac * (W - 2) + 1} x2={m.frac * (W - 2) + 1} y1={0} y2={H} stroke="currentColor" strokeOpacity={0.25} />)}
        {zeroFrac !== undefined && <line x1={zeroFrac * (W - 2) + 1} x2={zeroFrac * (W - 2) + 1} y1={0} y2={H} stroke={g("#fbbf24")} strokeOpacity={0.6} />}
        <path d={pathD(values, W, H, lo, hi)} fill="none" stroke={ov ? g("#a1a1aa") : stroke} strokeWidth={H >= 30 ? 1.5 : 1.2} />
        {ov && <path d={pathD(ov, W, H, lo, hi)} fill="none" stroke={g("#fbbf24")} strokeWidth={H >= 30 ? 1.6 : 1.3} data-testid={testId ? `${testId}-live` : undefined} />}
        {ov && ovLast >= 0 && <circle cx={x(ovLast)} cy={y(ov[ovLast])} r={1.7} fill={g("#fbbf24")} />}
        {hover !== null && hv !== null && Number.isFinite(hv) && <circle cx={x(hover)} cy={y(hv)} r={1.8} fill={stroke} />}
      </svg>
      {anchor && hover !== null && typeof document !== "undefined" && createPortal(
        <SparkPreview
          anchor={anchor} values={values} overlay={ov} ovLast={ovLast} lo={lo} hi={hi} hover={hover} marks={marks} zeroFrac={zeroFrac} highlight={highlight}
          labelAt={labelAt} stroke={ov ? g("#d4d4d8") : stroke} g={g} fmt={fmt} title={title} caption={caption} clickable={!!onClick} testId={testId ? `${testId}-preview` : undefined}
        />,
        document.body,
      )}
    </span>
  );
}

/** The large hover preview: axes, zero line, cursor readout. Fixed-position in a portal. */
function SparkPreview({
  anchor, values, overlay: ov, ovLast, lo, hi, hover, marks, zeroFrac, highlight, labelAt, stroke, g, fmt, title, caption, clickable, testId,
}: {
  anchor: DOMRect; values: readonly number[]; overlay: readonly number[] | null; ovLast: number; lo: number; hi: number; hover: number;
  marks?: SparkMark[]; zeroFrac?: number; highlight?: [number, number]; labelAt?: (i: number) => string;
  stroke: string; g: (c: string) => string; fmt: (v: number) => string; title?: string; caption?: string; clickable: boolean; testId?: string;
}) {
  const n = values.length;
  const PADL = 48, PADR = 10, PADT = marks?.length || zeroFrac !== undefined ? 14 : 6, PADB = 18;
  const PW = PREVIEW_W - PADL - PADR, PH = PREVIEW_PLOT_H;
  const SVG_H = PADT + PH + PADB;
  const zx = (i: number) => PADL + (i / (n - 1)) * (PW - 2) + 1;
  const zy = (v: number) => PADT + PH - 1 - ((v - lo) / (hi - lo)) * (PH - 2);
  const fx = (f: number) => PADL + f * (PW - 2) + 1;
  const hv = values[hover];
  const ovv = ov ? ov[hover] : NaN;
  // Box: above the sparkline when there's room, else below; kept inside the window.
  const boxW = PREVIEW_W + 16, boxH = SVG_H + 64;
  const vw = window.innerWidth, vh = window.innerHeight;
  const left = Math.max(8, Math.min(vw - boxW - 8, anchor.left + anchor.width / 2 - boxW / 2));
  const top = anchor.top - boxH - 8 >= 8 ? anchor.top - boxH - 8 : Math.min(vh - boxH - 8, anchor.bottom + 8);
  const yTicks = [...new Set([hi, 0, lo])];
  const xTicks = [0, Math.round((n - 1) / 2), n - 1];
  return (
    <div
      className="fixed z-[200] rounded-md border border-border bg-popover text-popover-foreground shadow-xl p-2 pointer-events-none dark:border-zinc-700 dark:bg-zinc-900"
      style={{ left, top, width: boxW }}
      data-testid={testId}
    >
      {title && <div className="text-[10px] text-muted-foreground mb-0.5 truncate">{title}</div>}
      <div className="text-[11px] font-mono mb-1 whitespace-nowrap">
        {labelAt ? <span className="text-muted-foreground">{labelAt(hover)} · </span> : null}
        <span style={{ color: stroke }}>{ov ? "avg " : ""}{Number.isFinite(hv) ? fmt(hv) : "—"}</span>
        {ov ? <span style={{ color: g("#fbbf24") }}> · this year {Number.isFinite(ovv) ? fmt(ovv) : "—"}</span> : null}
      </div>
      <svg width={PREVIEW_W} height={SVG_H} className="block">
        {highlight && <rect x={fx(highlight[0])} y={PADT} width={Math.max(1, (highlight[1] - highlight[0]) * (PW - 2))} height={PH} fill="currentColor" opacity={0.08} />}
        {yTicks.map((t) => (
          <g key={t}>
            <line x1={PADL} x2={PADL + PW} y1={zy(t)} y2={zy(t)} stroke="currentColor" strokeOpacity={t === 0 ? 0.35 : 0.12} strokeDasharray={t === 0 ? "3 3" : undefined} />
            <text x={PADL - 4} y={zy(t) + 3} fontSize={9} textAnchor="end" fill="currentColor" opacity={0.7} fontFamily="monospace">{fmt(t)}</text>
          </g>
        ))}
        {marks?.map((m, i) => (
          <g key={i}>
            <line x1={fx(m.frac)} x2={fx(m.frac)} y1={PADT} y2={PADT + PH} stroke="currentColor" strokeOpacity={0.22} />
            <text x={fx(m.frac) + 2} y={PADT - 3} fontSize={9} fill="currentColor" opacity={0.6}>{m.label}</text>
          </g>
        ))}
        {zeroFrac !== undefined && (
          <g>
            <line x1={fx(zeroFrac)} x2={fx(zeroFrac)} y1={PADT} y2={PADT + PH} stroke={g("#fbbf24")} strokeOpacity={0.7} strokeDasharray="3 3" />
            <text x={fx(zeroFrac) + 2} y={PADT - 3} fontSize={9} fill={g("#fbbf24")}>event</text>
          </g>
        )}
        <path d={pathD(values, PW, PH, lo, hi, PADL, PADT)} fill="none" stroke={stroke} strokeWidth={1.8} />
        {ov && <path d={pathD(ov, PW, PH, lo, hi, PADL, PADT)} fill="none" stroke={g("#fbbf24")} strokeWidth={2} />}
        {ov && ovLast >= 0 && <circle cx={zx(ovLast)} cy={zy(ov[ovLast])} r={2.6} fill={g("#fbbf24")} />}
        <line x1={zx(hover)} x2={zx(hover)} y1={PADT} y2={PADT + PH} stroke="currentColor" strokeOpacity={0.35} />
        {Number.isFinite(hv) && <circle cx={zx(hover)} cy={zy(hv)} r={3} fill={stroke} />}
        {ov && Number.isFinite(ovv) && <circle cx={zx(hover)} cy={zy(ovv)} r={3} fill={g("#fbbf24")} />}
        {xTicks.map((i, k) => (
          <text key={k} x={zx(i)} y={PADT + PH + 13} fontSize={9} fill="currentColor" opacity={0.7} textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}>
            {labelAt ? labelAt(i) : k === 0 ? "start" : k === 2 ? "end" : ""}
          </text>
        ))}
      </svg>
      <div className="flex items-center justify-between text-[10px] text-muted-foreground mt-0.5">
        <span>{caption ?? (ov ? "grey = average year · amber = this year so far" : "average path")}</span>
        {clickable && <span className="text-primary">click for the full chart</span>}
      </div>
    </div>
  );
}
