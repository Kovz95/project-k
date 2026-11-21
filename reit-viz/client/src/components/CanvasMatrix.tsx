// An N×N grid of any size on one canvas: one pixel per cell before zoom. A DOM
// table of that many cells locks the tab. Scroll zooms, a click picks a cell.
import { useEffect, useRef, useState } from "react";
import { Hinted } from "@/components/Hinted";
import { Input } from "@/components/ui/input";
import { useResolvedTheme, type ResolvedTheme } from "@/lib/theme";
import "@/lib/hints/sharedPickers";

const SIZE = 720;

type RGB = [number, number, number];

// Light theme: the scale's neutral middle is the page background (a dark "0" cell
// would read as a hole on white), running out to green-600 / red-600.
const LIGHT_MID: RGB = [246, 247, 249];
const LIGHT_POS: RGB = [22, 163, 74];
const LIGHT_NEG: RGB = [220, 38, 38];
const lerpRgb = (a: RGB, b: RGB, t: number): RGB =>
  [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];

/** A cell with nothing to show (diagonal, no data). Dark is the original grey. */
export function matrixEmptyRgb(theme: ResolvedTheme): RGB {
  return theme === "dark" ? [38, 38, 44] : [229, 231, 235];
}

/** Light-theme diverging cell colour for `s` in −1..1 (clamped): background → green (s ≥ 0) / red. */
export function matrixLightRgb(s: number): RGB {
  const a = Math.min(1, Math.abs(s));
  return lerpRgb(LIGHT_MID, s >= 0 ? LIGHT_POS : LIGHT_NEG, a);
}

/** Diverging green/red cell colour for `s` in −1..1 (clamped) — the Heatmap / Pair
 *  Rank matrix scale. Dark returns the original values exactly. */
export function matrixCellRgb(s: number, theme: ResolvedTheme): RGB {
  if (theme !== "dark") return matrixLightRgb(s);
  const a = Math.min(1, Math.abs(s));
  return s >= 0 ? [24, Math.round(40 + 170 * a), Math.round(44 + 50 * a)] : [Math.round(44 + 190 * a), 36, 44];
}

/** The search-focus crosshair over a matrix canvas. */
export const matrixFocusStroke = (theme: ResolvedTheme) => (theme === "dark" ? "rgba(250,204,21,0.8)" : "rgba(217,119,6,0.9)");

/** Search box that marks a name on the matrix. */
export function MatrixFind({ value, onChange, testId }: { value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <Hinted id="shared-matrix-find">
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Find a name" className="h-6 w-40 text-[11px] font-mono px-1.5" data-testid={testId} />
    </Hinted>
  );
}

export function CanvasMatrix({
  size: N,
  colorAt,
  textAt,
  onCell,
  focus,
  testId,
}: {
  size: number;
  /** RGB for row i, column j. */
  colorAt: (i: number, j: number) => [number, number, number];
  textAt: (i: number, j: number) => string;
  onCell: (i: number, j: number) => void;
  /** Row and column to mark, from a search. */
  focus: number | null;
  testId: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, span: N });
  const [hover, setHover] = useState<{ i: number; j: number } | null>(null);
  const theme = useResolvedTheme();
  const builtTheme = useRef(theme);

  useEffect(() => {
    const off = document.createElement("canvas");
    off.width = N;
    off.height = N;
    const ctx = off.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(N, N);
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const [r, g, b] = colorAt(i, j);
        const k = (i * N + j) * 4;
        img.data[k] = r;
        img.data[k + 1] = g;
        img.data[k + 2] = b;
        img.data[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    sourceRef.current = off;
    // New data resets the zoom; a theme switch (colorAt re-themed) keeps it.
    if (builtTheme.current === theme) setView({ x: 0, y: 0, span: N });
    builtTheme.current = theme;
  }, [colorAt, N, theme]);

  useEffect(() => {
    const c = canvasRef.current;
    const off = sourceRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !off || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(off, view.x, view.y, view.span, view.span, 0, 0, SIZE, SIZE);
    if (focus != null) {
      const px = ((focus + 0.5 - view.x) / view.span) * SIZE;
      const py = ((focus + 0.5 - view.y) / view.span) * SIZE;
      ctx.strokeStyle = matrixFocusStroke(theme);
      ctx.beginPath();
      ctx.moveTo(px, 0); ctx.lineTo(px, SIZE);
      ctx.moveTo(0, py); ctx.lineTo(SIZE, py);
      ctx.stroke();
    }
  }, [view, colorAt, focus, theme]);

  const cellAt = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const j = Math.floor(view.x + ((e.clientX - r.left) / r.width) * view.span);
    const i = Math.floor(view.y + ((e.clientY - r.top) / r.height) * view.span);
    return i >= 0 && j >= 0 && i < N && j < N ? { i, j } : null;
  };
  const zoom = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    setView((v) => {
      const span = Math.max(8, Math.min(N, v.span * (e.deltaY > 0 ? 1.25 : 0.8)));
      const clamp = (p: number) => Math.max(0, Math.min(N - span, p));
      return { span, x: clamp(v.x + (v.span - span) * fx), y: clamp(v.y + (v.span - span) * fy) };
    });
  };

  return (
    <div className="space-y-1">
      <canvas
        ref={canvasRef}
        width={SIZE}
        height={SIZE}
        onMouseMove={(e) => setHover(cellAt(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => { const c = cellAt(e); if (c && c.i !== c.j) onCell(c.i, c.j); }}
        onWheel={zoom}
        style={{ width: "100%", maxWidth: SIZE, aspectRatio: "1", imageRendering: "pixelated", cursor: "crosshair" }}
        className="border border-border/30 rounded"
        data-testid={testId}
      />
      <div className="text-[11px] font-mono min-h-[16px] text-muted-foreground" data-testid={`${testId}-hover`}>
        {hover ? textAt(hover.i, hover.j) : "Scroll to zoom. Click a cell to open that pair."}
      </div>
    </div>
  );
}
