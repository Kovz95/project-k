// Pair Rank — N×N verdict matrix on a canvas. Rows/cols in rank order, so a
// consistent judge paints a clean green upper triangle; cycles and overruled
// pairs show as off-colour cells. Cell = s(row, col): green = row beats col.
import { useEffect, useRef, useState } from "react";
import type { VerdictMatrix } from "@/lib/pairRank";
import { useResolvedTheme } from "@/lib/theme";

export function PairRankMatrix({
  m, order, legs, tau, confMin, overrideKeys, onCell, blocks,
}: {
  m: VerdictMatrix;
  order: number[];
  legs: string[];
  tau: number;
  confMin: number;
  /** "i:j" keys (both orientations) of overridden pairs. */
  overrideKeys: Set<string>;
  onCell: (i: number, j: number) => void;
  /** Within-group run: group sizes in `order` sequence — draws block separators;
   *  cells outside the diagonal blocks (conf 0 = never scored) render empty. */
  blocks?: number[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ i: number; j: number; x: number; y: number } | null>(null);
  const n = m.n;
  const LABEL = 58;
  const cell = Math.max(6, Math.min(22, Math.floor(820 / Math.max(1, n))));
  const W = LABEL + n * cell, H = LABEL + n * cell;
  const theme = useResolvedTheme();

  useEffect(() => {
    const cv = canvasRef.current; if (!cv) return;
    const dark = theme === "dark";
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const ctx = cv.getContext("2d"); if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    ctx.font = `${Math.min(10, Math.max(7, cell - 2))}px ui-monospace, monospace`;
    ctx.textBaseline = "middle";
    for (let r = 0; r < n; r++) {
      const i = order[r];
      for (let c = 0; c < n; c++) {
        const j = order[c];
        const x = LABEL + c * cell, y = LABEL + r * cell;
        if (i === j) { ctx.fillStyle = "rgba(148,163,184,0.15)"; ctx.fillRect(x, y, cell, cell); continue; }
        const k = i * n + j; const s = m.s[k]; const conf = m.conf[k];
        if (blocks && conf === 0) continue; // not a scored pair (different group)
        const decided = conf >= confMin && Math.abs(s) >= tau;
        if (!decided) ctx.fillStyle = "rgba(148,163,184,0.10)";
        else if (s > 0) ctx.fillStyle = `rgba(16,185,129,${0.25 + 0.75 * Math.min(1, Math.abs(s))})`;
        else ctx.fillStyle = `rgba(244,63,94,${0.25 + 0.75 * Math.min(1, Math.abs(s))})`;
        ctx.fillRect(x, y, cell - 1, cell - 1);
        if (overrideKeys.has(`${i}:${j}`)) { ctx.strokeStyle = dark ? "#fbbf24" : "#d97706"; ctx.lineWidth = 1.5; ctx.strokeRect(x + 1, y + 1, cell - 3, cell - 3); }
      }
    }
    // Block separators (within-group runs).
    if (blocks && blocks.length > 1) {
      ctx.strokeStyle = "rgba(148,163,184,0.55)"; ctx.lineWidth = 1;
      let acc = 0;
      for (let b = 0; b < blocks.length - 1; b++) {
        acc += blocks[b];
        const p = LABEL + acc * cell - 0.5;
        ctx.beginPath(); ctx.moveTo(LABEL, p); ctx.lineTo(W, p); ctx.moveTo(p, LABEL); ctx.lineTo(p, H); ctx.stroke();
      }
    }
    // Labels (slate-400 on dark, slate-600 on light)
    ctx.fillStyle = dark ? "#94a3b8" : "#475569";
    if (cell >= 7) {
      for (let r = 0; r < n; r++) {
        ctx.textAlign = "right";
        ctx.fillText(legs[order[r]], LABEL - 3, LABEL + r * cell + cell / 2, LABEL - 4);
      }
      for (let c = 0; c < n; c++) {
        ctx.save();
        ctx.translate(LABEL + c * cell + cell / 2, LABEL - 3);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "left";
        ctx.fillText(legs[order[c]], 0, 0, LABEL - 4);
        ctx.restore();
      }
    }
  }, [m, order, legs, tau, confMin, overrideKeys, n, cell, W, H, blocks, theme]);

  const locate = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - LABEL, y = e.clientY - rect.top - LABEL;
    if (x < 0 || y < 0) return null;
    const c = Math.floor(x / cell), r = Math.floor(y / cell);
    if (c < 0 || r < 0 || c >= n || r >= n) return null;
    return { i: order[r], j: order[c], x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const hv = hover && hover.i !== hover.j && !(blocks && m.conf[hover.i * n + hover.j] === 0) ? hover : null;
  return (
    <div className="relative inline-block" data-testid="prk-matrix">
      <canvas
        ref={canvasRef}
        className="cursor-crosshair"
        onMouseMove={(e) => setHover(locate(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => { const p = locate(e); if (p && p.i !== p.j && !(blocks && m.conf[p.i * n + p.j] === 0)) onCell(p.i, p.j); }}
        data-testid="prk-matrix-canvas"
      />
      {hv && (
        <div className="absolute pointer-events-none bg-card border border-border rounded px-2 py-1 text-[11px] shadow-lg z-10"
          style={{ left: hv.x + 12, top: hv.y + 12 }}>
          <div className="font-mono font-semibold">{legs[hv.i]} ▸ {legs[hv.j]}</div>
          <div>
            s <b className={m.s[hv.i * n + hv.j] >= 0 ? "text-emerald-400" : "text-rose-400"}>{m.s[hv.i * n + hv.j] >= 0 ? "+" : ""}{m.s[hv.i * n + hv.j].toFixed(2)}</b>
            <span className="text-muted-foreground"> · conf {Math.round(m.conf[hv.i * n + hv.j] * 100)}%</span>
            {overrideKeys.has(`${hv.i}:${hv.j}`) && <span className="text-amber-400"> · override</span>}
          </div>
        </div>
      )}
    </div>
  );
}
