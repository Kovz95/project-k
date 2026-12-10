// Daily Ranks › Today: place against the others (up = better) by each stock's own reading (right =
// rising). What it is for is the names off the diagonal: ranked well only because the rest are worse,
// or falling behind while still rising.
import { useEffect, useRef, useState } from "react";
import { READING_LABEL, readingOf, type DailyRow } from "@/lib/dailyRank";

export function RankScatter({ rows, cash, nameOf, active, onPick, height = 260 }: { rows: DailyRow[]; cash: number | null; nameOf: (t: string) => string; active: string | null; onPick: (t: string) => void; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(420);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current; if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((es) => { const x = Math.round(es[0].contentRect.width); if (x > 0) setW(x); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const pts = rows.filter((r) => r.a != null), N = rows.length;
  if (!pts.length) return null;
  const P = { l: 30, r: 12, t: 16, b: 28 }, iw = Math.max(40, w - P.l - P.r), ih = height - P.t - P.b;
  const x = (a: number) => P.l + ((a + 100) / 200) * iw, y = (r: number) => P.t + ((r - 1) / Math.max(1, N - 1)) * ih;
  const cashY = cash == null ? null : y(Math.min(N, Math.max(1, cash - 0.5)));
  const near = (e: React.MouseEvent<SVGSVGElement>): string | null => {
    const b = e.currentTarget.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top;
    let best: string | null = null, d = 18 ** 2;
    for (const p of pts) { const q = (x(p.a!) - mx) ** 2 + (y(p.r) - my) ** 2; if (q < d) { d = q; best = p.t; } }
    return best;
  };
  const h = pts.find((p) => p.t === hover);
  // Names on the ends and the ones furthest off the diagonal, skipping any that would overlap.
  const off = (p: DailyRow) => Math.abs((p.a! + 100) / 200 - (1 - (p.r - 1) / Math.max(1, N - 1)));
  const label = new Set<string>(), placed: Array<[number, number]> = [];
  const want = [...pts.filter((p) => p.t === hover || p.t === active), pts[0], pts[pts.length - 1], ...[...pts].sort((a, b) => off(b) - off(a)).slice(0, 5), ...pts.slice(1, 3), ...pts.slice(-3)];
  for (const p of want) { const X = x(p.a!), Y = y(p.r); if (!label.has(p.t) && (p.t === hover || p.t === active || !placed.some(([a, b]) => Math.abs(a - X) < 52 && Math.abs(b - Y) < 13))) { label.add(p.t); placed.push([X, Y]); } }
  return (
    <div ref={ref} className="relative w-full" data-testid="dr-scatter">
      <svg width={w} height={height} className="block text-muted-foreground" onMouseMove={(e) => setHover(near(e))} onMouseLeave={() => setHover(null)} onClick={(e) => { const t = near(e); if (t) onPick(t); }} style={{ cursor: hover ? "pointer" : "default" }}
        role="img" aria-label="Place against the others by each stock's own reading; the table lists the same numbers">
        {[-100, -50, 0, 50, 100].map((v) => <g key={v}><line x1={x(v)} x2={x(v)} y1={P.t} y2={P.t + ih} stroke="currentColor" strokeOpacity={v === 0 ? 0.35 : 0.1} /><text x={x(v)} y={height - 14} fontSize={9.5} textAnchor="middle" fill="currentColor">{v > 0 ? `+${v}` : v}</text></g>)}
        {[1, Math.round((N + 1) / 2), N].map((r) => <text key={r} x={P.l - 5} y={y(r) + 3} fontSize={9.5} textAnchor="end" fill="currentColor">{r}</text>)}
        <text x={P.l + iw} y={height - 3} fontSize={9.5} textAnchor="end" fill="currentColor">on its own: rising →</text>
        <text x={P.l} y={9} fontSize={9.5} fill="currentColor">↑ beats the others</text>
        {cashY != null && <g><line x1={P.l} x2={P.l + iw} y1={cashY} y2={cashY} stroke="currentColor" strokeDasharray="4 3" strokeOpacity={0.6} /><text x={P.l + 3} y={cashY - 3} fontSize={9.5} fill="currentColor">cash</text></g>}
        {pts.map((p) => {
          const on = p.t === hover || p.t === active;
          return <circle key={p.t} cx={x(p.a!)} cy={y(p.r)} r={on ? 5.5 : 4} className={p.a! >= 20 ? "fill-emerald-600" : p.a! <= -20 ? "fill-red-600" : "fill-muted-foreground"} fillOpacity={on ? 1 : 0.65} stroke="hsl(var(--card))" strokeWidth={1} />;
        })}
        {/* Names last, each with a rim of the card's colour, so no dot covers one. */}
        {pts.filter((p) => label.has(p.t)).map((p) => (
          <text key={p.t} x={x(p.a!) + (p.a! > 60 ? -8 : 8)} y={y(p.r) + 3} textAnchor={p.a! > 60 ? "end" : "start"} fontSize={10} fontWeight={p.t === hover || p.t === active ? 700 : 500} className="fill-foreground" stroke="hsl(var(--card))" strokeWidth={3} paintOrder="stroke">{p.t}</text>
        ))}
      </svg>
      {h && (
        <div className="pointer-events-none absolute z-10 rounded border border-border bg-popover px-2 py-1 text-[11px] shadow max-w-[220px]" style={{ left: Math.min(Math.max(0, x(h.a!) + 10), Math.max(0, w - 224)), top: Math.max(0, Math.min(height - 58, y(h.r) + 10)) }}>
          <b>{h.t}</b> <span className="text-muted-foreground">{nameOf(h.t)}</span><br />
          #{h.r} of {N} against the others · {READING_LABEL[readingOf(h.a!)]} on its own ({h.a! > 0 ? "+" : ""}{h.a})
        </div>
      )}
    </div>
  );
}
