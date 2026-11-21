// Result view for a group correlation run (docs/group-scope-plan.md §2.6). Any
// size: the heatmap is one canvas, one pixel per cell before zoom, because a DOM
// table of 346×346 cells locks the tab. The sorted pair lists carry the reading
// once labels can't fit.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Hinted } from "@/components/Hinted";
import { VirtualRows } from "@/components/VirtualRows";
import type { GroupMatrixData } from "@/lib/correlationEngine";
import { matrixEmptyRgb, matrixLightRgb, matrixFocusStroke } from "@/components/CanvasMatrix";
import { useResolvedTheme } from "@/lib/theme";

const short = (spec: string) => (spec.startsWith("MACRO:") ? spec.slice(6) : spec.replace(/:close$/, ""));

// Light theme: neutral middle = the page background (shared matrix scale); dark = the original.
function rhoColor(v: number, light: boolean): [number, number, number] {
  if (light) return v !== v ? matrixEmptyRgb("light") : matrixLightRgb(v);
  if (v !== v) return [38, 38, 44];
  const a = Math.min(1, Math.abs(v));
  return v >= 0 ? [Math.round(24 + 10 * a), Math.round(30 + 170 * a), Math.round(40 + 40 * a)] : [Math.round(30 + 200 * a), Math.round(30 + 20 * a), Math.round(40 + 20 * a)];
}

/** Measured: 1,000 names 7 s, 1,500 24 s, 2,000 69 s on a worker. */
const CLUSTER_NAMES = 2_000;

function Heat({ data, onPair, focus }: { data: GroupMatrixData; onPair: (a: number, b: number) => void; focus: number | null }) {
  const N = data.labels.length;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ x: 0, y: 0, span: N });
  const [hover, setHover] = useState<{ i: number; j: number } | null>(null);
  const SIZE = 720;
  const theme = useResolvedTheme();

  useEffect(() => { setView({ x: 0, y: 0, span: N }); }, [data, N]);

  // Each screen pixel reads its own cell, so the cost doesn't grow with N. A whole
  // picture of the matrix at 9,414 names would be 354 MB and seconds of main thread.
  useEffect(() => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const img = ctx.createImageData(SIZE, SIZE);
    const light = theme === "light";
    const cols = new Int32Array(SIZE);
    for (let px = 0; px < SIZE; px++) cols[px] = Math.min(N - 1, Math.floor(view.x + ((px + 0.5) / SIZE) * view.span));
    for (let py = 0; py < SIZE; py++) {
      const row = Math.min(N - 1, Math.floor(view.y + ((py + 0.5) / SIZE) * view.span)) * N;
      for (let px = 0; px < SIZE; px++) {
        const [r, g, b] = rhoColor(data.flat[row + cols[px]], light);
        const o = (py * SIZE + px) * 4;
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (focus != null) {
      const px = ((focus + 0.5 - view.x) / view.span) * SIZE;
      const py = ((focus + 0.5 - view.y) / view.span) * SIZE;
      ctx.strokeStyle = matrixFocusStroke(theme);
      ctx.beginPath();
      ctx.moveTo(px, 0); ctx.lineTo(px, SIZE);
      ctx.moveTo(0, py); ctx.lineTo(SIZE, py);
      ctx.stroke();
    }
  }, [view, data, focus, theme]);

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
  const v = hover ? data.flat[hover.i * N + hover.j] : NaN;

  return (
    <div className="space-y-1">
      <canvas
        ref={canvasRef}
        width={SIZE}
        height={SIZE}
        onMouseMove={(e) => setHover(cellAt(e))}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => { const c = cellAt(e); if (c && c.i !== c.j) onPair(c.i, c.j); }}
        onWheel={zoom}
        style={{ width: "100%", maxWidth: SIZE, aspectRatio: "1", imageRendering: "pixelated", cursor: "crosshair" }}
        className="border border-border/30 rounded"
        data-testid="group-matrix-canvas"
      />
      <div className="text-[11px] font-mono min-h-[16px] text-muted-foreground" data-testid="group-matrix-hover">
        {hover
          ? `${short(data.labels[hover.i])} × ${short(data.labels[hover.j])}: ${v === v ? `ρ ${v.toFixed(3)}, ${data.nFlat[hover.i * N + hover.j]} obs` : "not enough overlap"}`
          : "Scroll to zoom. Click a cell to open that pair."}
      </div>
    </div>
  );
}

function PairList({ title, pairs, labels, onPair, testId }: { title: string; pairs: GroupMatrixData["topPositive"]; labels: string[]; onPair: (a: number, b: number) => void; testId: string }) {
  return (
    <div className="border border-border/30 rounded p-2">
      <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{title}</div>
      <VirtualRows
        items={pairs}
        rowHeight={18}
        height={320}
        testId={testId}
        renderRow={(p) => (
          <button onClick={() => onPair(p.a, p.b)} className="flex items-center gap-2 w-full text-[11px] font-mono hover:bg-accent/40 px-1">
            <span className={`font-bold w-12 text-right ${p.rho >= 0 ? "text-green-400" : "text-red-400"}`}>{p.rho.toFixed(3)}</span>
            <span className="text-muted-foreground truncate">{short(labels[p.a])} / {short(labels[p.b])}</span>
          </button>
        )}
      />
    </div>
  );
}

function NameList({ title, rows, testId }: { title: string; rows: { label: string; avg: number }[]; testId: string }) {
  return (
    <div className="border border-border/30 rounded p-2">
      <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{title}</div>
      <VirtualRows
        items={rows}
        rowHeight={18}
        height={320}
        testId={testId}
        renderRow={(r) => (
          <div className="flex items-center gap-2 text-[11px] font-mono px-1">
            <span className="font-bold w-12 text-right">{r.avg.toFixed(3)}</span>
            <span className="text-muted-foreground truncate">{short(r.label)}</span>
          </div>
        )}
      />
    </div>
  );
}

export function GroupMatrixView({
  data,
  loading,
  progress,
  error,
  ready,
  count,
  weekly,
  monthly = false,
  onPair,
  clusters,
  table,
}: {
  data: GroupMatrixData | undefined;
  loading: boolean;
  progress: { phase: string; done: number; total: number } | null;
  error: string | null;
  /** The current selection has been run. False = results, if any, are for an earlier one. */
  ready: boolean;
  count: number;
  weekly: boolean;
  monthly?: boolean;
  onPair: (a: string, b: string) => void;
  /** Cluster panel, rendered on request. */
  clusters: (rows: number[][]) => ReactNode;
  /** The labelled table, for groups small enough to read as one. */
  table: (rows: number[][], pRows: number[][]) => ReactNode;
}) {
  const [find, setFind] = useState("");
  const [showClusters, setShowClusters] = useState(false);
  const N = data?.labels.length ?? 0;
  const focus = useMemo(() => {
    if (!data || !find.trim()) return null;
    const q = find.trim().toUpperCase();
    const i = data.labels.findIndex((l) => short(l).toUpperCase().startsWith(q));
    return i >= 0 ? i : null;
  }, [data, find]);
  const ranked = useMemo(() => {
    if (!data) return [];
    return data.labels.map((label, i) => ({ label, avg: data.avg[i] })).filter((r) => r.avg === r.avg).sort((a, b) => b.avg - a.avg);
  }, [data]);
  const toRows = (flat: Float32Array): number[][] =>
    Array.from({ length: N }, (_, i) => Array.from(flat.subarray(i * N, (i + 1) * N), (v) => (v === v ? v : 0)));
  const open = (a: number, b: number) => data && onPair(data.labels[a], data.labels[b]);

  if (error) return <div className="flex items-center justify-center h-full text-sm text-rose-400 p-6 text-center" data-testid="group-matrix-error">{error}</div>;
  if (loading) {
    const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2 text-muted-foreground text-sm" data-testid="group-matrix-loading">
        <Loader2 className="w-5 h-5 animate-spin" />
        {progress?.phase === "compute" ? `Correlating ${count.toLocaleString()} names… ${pct}%` : `Loading prices for ${count.toLocaleString()} names… ${pct}%`}
      </div>
    );
  }
  if (!data || !ready) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground text-sm" data-testid="group-matrix-idle">
        {count < 2 ? "Need at least 2 names in scope." : `Press Run to correlate these ${count.toLocaleString()} names.`}
      </div>
    );
  }

  const skipped = [...data.missing, ...data.tooShort];
  return (
    <div className="flex-1 overflow-auto p-3 space-y-3" data-testid="group-matrix-view">
      <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
        <span className="font-semibold text-foreground" data-testid="group-matrix-size">{N.toLocaleString()}×{N.toLocaleString()} matrix</span>
        <span>·</span><span>{data.observations} {monthly ? "months" : weekly ? "weeks" : "bars"}</span>
        <span>·</span><span>{data.dateRange.from} to {data.dateRange.to}</span>
        <span>·</span><span data-testid="uni-avg-corr">avg pairwise ρ <b className="text-foreground">{data.avgAll === data.avgAll ? data.avgAll.toFixed(3) : "n/a"}</b></span>
        <span>·</span><span>Local-currency returns, each pair on its overlapping dates</span>
      </div>

      {(skipped.length > 0 || data.stale.length > 0) && (
        <div className="text-[11px] text-yellow-400 space-y-0.5" data-testid="group-matrix-report">
          {data.missing.length > 0 && <div>No prices for {data.missing.length}: {data.missing.slice(0, 12).map(short).join(", ")}{data.missing.length > 12 ? "…" : ""}</div>}
          {data.tooShort.length > 0 && <div>Too little history in this window for {data.tooShort.length}: {data.tooShort.slice(0, 12).map(short).join(", ")}{data.tooShort.length > 12 ? "…" : ""}</div>}
          {data.stale.length > 0 && <div>Stopped trading or stale, so older bars only: {data.stale.slice(0, 12).map(short).join(", ")}{data.stale.length > 12 ? "…" : ""}</div>}
        </div>
      )}

      {N <= 80 ? table(toRows(data.flat), toRows(data.pFlat)) : (
        <div className="space-y-1 max-w-[720px]">
          <div className="flex items-center gap-1">
            <Search className="w-3 h-3 text-muted-foreground" />
            <Hinted id="group-matrix-find"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a name" className="h-6 w-40 text-[11px] font-mono px-1.5" data-testid="group-matrix-find" /></Hinted>
            {find && focus == null && <span className="text-[10px] text-muted-foreground">Not in this run</span>}
            {focus != null && <span className="text-[10px] text-muted-foreground">avg ρ {data.avg[focus].toFixed(3)}</span>}
          </div>
          <Heat data={data} onPair={open} focus={focus} />
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <PairList title="Highest correlation" pairs={data.topPositive} labels={data.labels} onPair={open} testId="group-matrix-top-pos" />
        <PairList title="Lowest correlation" pairs={data.topNegative} labels={data.labels} onPair={open} testId="group-matrix-top-neg" />
        <NameList title="Most correlated w/ group (avg ρ)" rows={ranked} testId="group-matrix-most" />
        <NameList title="Best diversifiers (lowest avg ρ)" rows={[...ranked].reverse()} testId="group-matrix-least" />
      </div>

      {N > CLUSTER_NAMES ? (
        <div className="text-[11px] text-muted-foreground" data-testid="group-matrix-clusters-note">
          Clusters and HRP weights work up to {CLUSTER_NAMES.toLocaleString()} names, which takes about a minute. The time grows with the cube, so narrow the group to use them. The matrix and lists above cover all {N.toLocaleString()}.
        </div>
      ) : showClusters ? clusters(toRows(data.flat)) : (
        <Hinted id="group-matrix-clusters">
          <button onClick={() => setShowClusters(true)} className="text-[11px] px-2 py-1 rounded border border-border/40 text-muted-foreground hover:text-foreground" data-testid="group-matrix-clusters">
            Open clusters and HRP weights
          </button>
        </Hinted>
      )}
    </div>
  );
}
