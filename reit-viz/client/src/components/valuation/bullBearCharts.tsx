// Bull / Bear charts (docs/bull-bear-layout-plan.md §2.1), shared by the lens's One name and
// All names views. Each chart draws at the pixel size of its box (ChartBox measures it), so a
// chart fills whatever space the layout gives it while its text stays 10–12 px; a stretched
// fixed viewBox would scale the text with the width instead.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ANCHOR_KEYS, ANCHOR_LABELS, type AnchorKey, type BBRow, type BBTickerInput } from "@/lib/bullBearMultiple";
import { fin, fusd } from "@/components/valuation/bullBearControls";

/** A box that measures itself and renders `children(width, height)` in an absolute layer
 *  (so the chart inside can never feed back into the box's own size). */
export function ChartBox({ className = "", testId, children }: { className?: string; testId?: string; children: (w: number, h: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      const w = Math.floor(r.width), h = Math.floor(r.height);
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={`relative min-w-0 min-h-0 ${className}`} data-testid={testId}>
      {size.w > 40 && size.h > 40 && <div className="absolute inset-0">{children(size.w, size.h)}</div>}
    </div>
  );
}

const FONT = 11;
const SMALL = 10;

// ── Football field: one bar per anchor, bear → bull, mid tick, today + your line ──
export function FootballField({ row, target, axis, selected, onSelect, width, height, compact = false }: {
  row: BBRow; target: number; axis: "mult" | "price"; selected?: AnchorKey; onSelect?: (k: AnchorKey) => void;
  width: number; height: number; compact?: boolean;
}) {
  const k = axis === "price" ? row.est : 1;
  const bars = [
    { key: "blend" as const, label: "Blend", bear: row.bear, mid: row.mid, bull: row.bull, ok: row.nOk > 0 },
    ...ANCHOR_KEYS.map((a) => ({ key: a, label: ANCHOR_LABELS[a], bear: row.anchors[a].bear, mid: row.anchors[a].mid, bull: row.anchors[a].bull, ok: row.anchors[a].ok })),
  ];
  const vals = [row.m0, ...(fin(target) ? [target] : []), ...bars.flatMap((b) => [b.bear, b.bull])].filter(fin);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad; hi += pad;
  const W = width, H = height;
  // Label column: "Growth-justified ✗" at 11 px mono needs ~120 px before the bars start.
  const L = compact ? 128 : 140, R = 52, top = 22, bottom = 24;
  const rowH = (H - top - bottom) / bars.length;
  const barH = Math.max(8, Math.min(30, rowH * 0.58));
  const x = (v: number) => L + ((v - lo) / (hi - lo)) * (W - L - R);
  const nTicks = Math.max(3, Math.min(10, Math.floor((W - L - R) / 90)));
  const ticks = Array.from({ length: nTicks + 1 }, (_, i) => lo + ((hi - lo) * i) / nTicks);
  const fmt = (v: number) => (axis === "price" ? fusd(v * k) : v.toFixed(1));
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block select-none" data-testid="bb-field">
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={x(t)} x2={x(t)} y1={top - 4} y2={H - bottom + 2} className="stroke-border" strokeWidth={0.5} />
          <text x={x(t)} y={H - 7} textAnchor="middle" className="fill-muted-foreground" fontSize={SMALL}>{axis === "price" ? `$${fusd(t * k)}` : `${t.toFixed(1)}×`}</text>
        </g>
      ))}
      {bars.map((b, i) => {
        const yc = top + i * rowH + rowH / 2;
        const has = fin(b.bear) && fin(b.bull);
        const isSel = b.key === selected;
        const clickable = !!onSelect && b.key !== "blend";
        return (
          <g key={b.key} onClick={() => clickable && onSelect!(b.key as AnchorKey)} style={{ cursor: clickable ? "pointer" : "default" }} data-testid={`bb-field-row-${b.key}`}>
            {isSel && <rect x={0} y={yc - rowH / 2 + 1} width={W} height={rowH - 2} className="fill-primary/10" />}
            <text x={L - 10} y={yc + 4} textAnchor="end" fontSize={FONT} className={b.ok ? (isSel ? "fill-primary" : "fill-foreground") : "fill-muted-foreground"} fontWeight={b.key === "blend" ? 700 : 400}>{b.label}{b.key !== "blend" && !b.ok ? " ✗" : ""}</text>
            {has && <rect x={x(b.bear)} y={yc - barH / 2} width={Math.max(1, x(b.bull) - x(b.bear))} height={barH} rx={3}
              className={b.key === "blend" ? "fill-primary/70" : b.ok ? "fill-primary/35" : "fill-muted-foreground/20"} />}
            {has && fin(b.mid) && <line x1={x(b.mid)} x2={x(b.mid)} y1={yc - barH / 2 - 3} y2={yc + barH / 2 + 3} className="stroke-foreground" strokeWidth={2} />}
            {has && <>
              <text x={x(b.bear) - 5} y={yc + 4} textAnchor="end" fontSize={SMALL} className="fill-rose-400">{fmt(b.bear)}</text>
              <text x={x(b.bull) + 5} y={yc + 4} fontSize={SMALL} className="fill-emerald-400">{fmt(b.bull)}</text>
              {!compact && fin(b.mid) && rowH >= 34 && <text x={x(b.mid)} y={yc + barH / 2 + 13} textAnchor="middle" fontSize={SMALL - 1} className="fill-muted-foreground">mid {fmt(b.mid)}</text>}
            </>}
            {!has && <text x={L + 4} y={yc + 4} fontSize={SMALL} className="fill-muted-foreground">not available</text>}
          </g>
        );
      })}
      <line x1={x(row.m0)} x2={x(row.m0)} y1={top - 6} y2={H - bottom + 2} className="stroke-amber-400" strokeWidth={1.5} />
      <text x={x(row.m0)} y={top - 9} textAnchor="middle" fontSize={SMALL} className="fill-amber-400">today {axis === "price" ? `$${fusd(row.close)}` : `${row.m0.toFixed(1)}×`}</text>
      {fin(target) && <>
        <line x1={x(target)} x2={x(target)} y1={top - 6} y2={H - bottom + 2} className="stroke-sky-400" strokeWidth={1.5} strokeDasharray="4 3" />
        <text x={x(target)} y={H - bottom + 13} textAnchor="middle" fontSize={SMALL} className="fill-sky-400">yours</text>
      </>}
    </svg>
  );
}

// ── P/FFO history over the lookback with the blended range and the static extremes ──
export function HistoryChart({ input, row, lookback, target, width, height }: {
  input: BBTickerInput; row: BBRow; lookback: number; target: number; width: number; height: number;
}) {
  const n = input.dates.length;
  const start = Math.max(0, n - 1 - lookback);
  const W = width, H = height, L = 42, R = 70, T = 10, B = 22;
  const maxPts = Math.max(100, Math.floor((W - L - R) / 1.5));
  const step = Math.max(1, Math.floor((n - start) / maxPts));
  const pts: { d: string; v: number }[] = [];
  for (let i = start; i < n; i += step) if (fin(input.raw[i])) pts.push({ d: input.dates[i], v: input.raw[i] });
  if (pts[pts.length - 1]?.d !== input.dates[n - 1] && fin(input.raw[n - 1])) pts.push({ d: input.dates[n - 1], v: input.raw[n - 1] });
  if (pts.length < 2) return <div className="text-[10px] text-muted-foreground p-2" data-testid="bb-history">Not enough P/FFO history to draw.</div>;
  const own = row.anchors.own.extra;
  const p10 = fin(own?.p10 as number) ? (own!.p10 as number) : NaN, p90 = fin(own?.p90 as number) ? (own!.p90 as number) : NaN;
  const vals = [...pts.map((p) => p.v), row.bear, row.bull, p10, p90, target].filter(fin);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.05 || 1; lo -= pad; hi += pad;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const nY = Math.max(3, Math.min(8, Math.floor((H - T - B) / 40)));
  const yt = Array.from({ length: nY + 1 }, (_, i) => lo + ((hi - lo) * i) / nY);
  const years = pts.map((p, i) => ({ i, y: p.d.slice(0, 4) })).filter((p, i, a) => i === 0 || p.y !== a[i - 1].y);
  const everyYear = Math.max(1, Math.ceil(years.length / Math.max(2, Math.floor((W - L - R) / 60))));
  // Year labels at least 34 px apart. A series that starts late in a year opens with a
  // partial year whose label would sit on the next one's ("2016" over "2017"): drop that one.
  const shownYears = years.filter((_, k) => k % everyYear === 0);
  const yearLabels: typeof years = [];
  shownYears.forEach((p, k) => {
    if (k === 0 && shownYears.length > 1 && x(shownYears[1].i) - x(p.i) < 34) return;
    const prev = yearLabels[yearLabels.length - 1];
    if (!prev || x(p.i) - x(prev.i) >= 34) yearLabels.push(p);
  });
  const last = pts[pts.length - 1];
  // Right-edge labels, nudged apart so they never sit on top of each other.
  const tags = [
    fin(row.bull) ? { v: row.bull, t: `bull ${row.bull.toFixed(1)}×`, cls: "fill-emerald-400" } : null,
    { v: last.v, t: `now ${last.v.toFixed(1)}×`, cls: "fill-amber-400" },
    fin(row.bear) ? { v: row.bear, t: `bear ${row.bear.toFixed(1)}×`, cls: "fill-rose-400" } : null,
  ].filter(Boolean) as { v: number; t: string; cls: string }[];
  const placed: number[] = [];
  const tagY = tags.map((g) => {
    let yy = y(g.v) + 3.5;
    for (const p of placed) if (Math.abs(yy - p) < 12) yy = p + 12;
    placed.push(yy);
    return yy;
  });
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" data-testid="bb-history">
      {yt.map((v, i) => <g key={i}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} /><text x={L - 5} y={y(v) + 3.5} textAnchor="end" fontSize={SMALL} className="fill-muted-foreground">{v.toFixed(hi - lo < 8 ? 1 : 0)}×</text></g>)}
      {yearLabels.map((p) => <text key={p.i} x={x(p.i)} y={H - 6} fontSize={SMALL} className="fill-muted-foreground">{p.y}</text>)}
      {fin(row.bear) && fin(row.bull) && <rect x={L} width={W - L - R} y={y(row.bull)} height={Math.max(1, y(row.bear) - y(row.bull))} className="fill-primary/15" />}
      {fin(row.bear) && <line x1={L} x2={W - R} y1={y(row.bear)} y2={y(row.bear)} className="stroke-rose-400" strokeWidth={1} strokeDasharray="5 3" />}
      {fin(row.bull) && <line x1={L} x2={W - R} y1={y(row.bull)} y2={y(row.bull)} className="stroke-emerald-400" strokeWidth={1} strokeDasharray="5 3" />}
      {fin(p10) && <line x1={L} x2={W - R} y1={y(p10)} y2={y(p10)} className="stroke-muted-foreground/50" strokeWidth={0.75} />}
      {fin(p90) && <line x1={L} x2={W - R} y1={y(p90)} y2={y(p90)} className="stroke-muted-foreground/50" strokeWidth={0.75} />}
      {fin(target) && <line x1={L} x2={W - R} y1={y(target)} y2={y(target)} className="stroke-sky-400" strokeWidth={1} strokeDasharray="2 3" />}
      <path d={path} fill="none" className="stroke-foreground" strokeWidth={1.3} />
      <circle cx={x(pts.length - 1)} cy={y(last.v)} r={3.5} className="fill-amber-400" />
      {tags.map((g, i) => <text key={i} x={W - R + 6} y={tagY[i]} fontSize={SMALL} className={g.cls}>{g.t}</text>)}
    </svg>
  );
}

// ── One anchor's outcome distribution (its samples are ≤101 evenly spaced quantiles) ──
export function Distribution({ row, k, target, width, height }: { row: BBRow; k: AnchorKey; target: number; width: number; height: number }) {
  const a = row.anchors[k];
  const s = a.samples ?? [];
  if (s.length < 5) return <div className="text-[10px] text-muted-foreground px-1" data-testid="bb-dist">No distribution for {ANCHOR_LABELS[k]}.</div>;
  const lo = Math.min(s[0], row.m0, fin(target) ? target : s[0]), hi = Math.max(s[s.length - 1], row.m0, fin(target) ? target : s[0]);
  const W = width, H = height, L = 36, R = 12, T = 8, B = 20;
  const nb = Math.max(16, Math.min(40, Math.round((W - L - R) / 26)));
  const w = (hi - lo) / nb || 1;
  const bins = new Array(nb).fill(0);
  for (const v of s) bins[Math.min(nb - 1, Math.max(0, Math.floor((v - lo) / w)))]++;
  const mx = Math.max(...bins);
  const x = (v: number) => L + ((v - lo) / (hi - lo || 1)) * (W - L - R);
  const bh = (c: number) => (c / mx) * (H - T - B);
  const nX = Math.max(3, Math.min(9, Math.floor((W - L - R) / 90)));
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block" data-testid="bb-dist">
      {bins.map((c, i) => {
        const v0 = lo + i * w;
        const tone = v0 + w <= a.bear ? "fill-rose-400/60" : v0 >= a.bull ? "fill-emerald-400/60" : "fill-primary/40";
        return <rect key={i} x={x(v0) + 0.5} width={Math.max(1, x(v0 + w) - x(v0) - 1)} y={H - B - bh(c)} height={bh(c)} className={tone} />;
      })}
      <line x1={x(row.m0)} x2={x(row.m0)} y1={T} y2={H - B} className="stroke-amber-400" strokeWidth={1.5} />
      {fin(target) && <line x1={x(target)} x2={x(target)} y1={T} y2={H - B} className="stroke-sky-400" strokeWidth={1.5} strokeDasharray="4 3" />}
      {Array.from({ length: nX + 1 }, (_, i) => lo + ((hi - lo) * i) / nX).map((v, i) => <text key={i} x={x(v)} y={H - 5} textAnchor={i === 0 ? "start" : i === nX ? "end" : "middle"} fontSize={SMALL} className="fill-muted-foreground">{v.toFixed(1)}×</text>)}
    </svg>
  );
}

// ── All names: one row's range as % price moves on an axis shared by every row ──
/** `lo` / `hi` = the shared axis in % moves; bars past it are clipped with an arrow. */
export function RangeBar({ down, toMid, up, yours, lo, hi, testId }: { down: number; toMid: number; up: number; yours: number; lo: number; hi: number; testId?: string }) {
  if (!fin(down) || !fin(up)) return <div className="text-[10px] text-muted-foreground" data-testid={testId}>—</div>;
  const span = hi - lo || 1;
  const pc = (v: number) => Math.max(0, Math.min(100, ((v - lo) / span) * 100));
  const z = pc(0);
  const a = pc(down), b = pc(up);
  return (
    <div className="relative h-4 w-full min-w-[200px]" data-testid={testId} title={`bear ${down.toFixed(1)}% · mid ${fin(toMid) ? toMid.toFixed(1) : "—"}% · bull ${up >= 0 ? "+" : ""}${up.toFixed(1)}%`}>
      <div className="absolute inset-y-[7px] left-0 right-0 bg-muted/40 rounded" />
      {/* The part of the range below today is red (downside), above today green (upside). */}
      {a < z && <div className="absolute inset-y-[3px] bg-rose-400/60 rounded-l" style={{ left: `${a}%`, width: `${Math.max(0.5, Math.min(b, z) - a)}%` }} />}
      {b > z && <div className="absolute inset-y-[3px] bg-emerald-400/60 rounded-r" style={{ left: `${Math.max(a, z)}%`, width: `${Math.max(0.5, b - Math.max(a, z))}%` }} />}
      {fin(toMid) && <div className="absolute top-0 bottom-0 w-[2px] -ml-px bg-foreground" style={{ left: `${pc(toMid)}%` }} />}
      <div className="absolute -top-0.5 -bottom-0.5 w-px bg-amber-400" style={{ left: `${z}%` }} />
      {fin(yours) && <div className="absolute top-0 bottom-0 w-0 border-l border-dashed border-sky-400" style={{ left: `${pc(yours)}%` }} />}
      {down < lo && <span className="absolute left-0 -top-[3px] text-[10px] leading-none text-rose-400">◂</span>}
      {up > hi && <span className="absolute right-0 -top-[3px] text-[10px] leading-none text-emerald-400">▸</span>}
    </div>
  );
}
