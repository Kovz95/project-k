// Own-history trail sparkline: the series over the lookback with the mean and
// ±1σ band, the line coloured by where the current value sits (green ≤ −1σ,
// red ≥ +1σ). Moved out of the retired pages/Valuation.tsx (phase X1 of
// docs/valuation-pairs-consolidation-plan.md) for Re-Rate's Level columns.
import { useEffect, useRef } from "react";

export interface HistorySparklineProps {
  values: number[];
  mean: number | null;
  std: number | null;
  current: number | null;
  width?: number;
  height?: number;
}

export function HistorySparkline({ values, mean, std, current, width = 120, height = 32 }: HistorySparklineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || values.length < 2) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.scale(dpr, dpr);

    const allVals = [...values];
    if (mean !== null && std !== null) allVals.push(mean + 2 * std, mean - 2 * std);
    const minVal = Math.min(...allVals);
    const range = Math.max(...allVals) - minVal || 1;
    const pad = 2;
    const drawW = width - 2 * pad;
    const drawH = height - 2 * pad;
    const toY = (v: number) => pad + drawH - ((v - minVal) / range) * drawH;
    const toX = (i: number) => pad + (i / (values.length - 1)) * drawW;

    ctx.clearRect(0, 0, width, height);

    if (mean !== null && std !== null) {
      const bandTop = toY(mean + std);
      const bandBot = toY(mean - std);
      ctx.fillStyle = "rgba(14, 165, 233, 0.07)";
      ctx.fillRect(pad, bandTop, drawW, bandBot - bandTop);
      ctx.beginPath();
      ctx.strokeStyle = "rgba(14, 165, 233, 0.35)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      const meanY = toY(mean);
      ctx.moveTo(pad, meanY);
      ctx.lineTo(pad + drawW, meanY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.strokeStyle = "rgba(14, 165, 233, 0.15)";
      ctx.lineWidth = 0.5;
      ctx.setLineDash([2, 2]);
      const plusSigY = toY(mean + std);
      ctx.moveTo(pad, plusSigY);
      ctx.lineTo(pad + drawW, plusSigY);
      ctx.stroke();
      ctx.beginPath();
      const minusSigY = toY(mean - std);
      ctx.moveTo(pad, minusSigY);
      ctx.lineTo(pad + drawW, minusSigY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    let lineColor = "rgba(14, 165, 233, 0.7)";
    if (mean !== null && std !== null && current !== null && std > 0) {
      const z = (current - mean) / std;
      if (z < -1) lineColor = "rgba(34, 197, 94, 0.75)";
      else if (z > 1) lineColor = "rgba(239, 68, 68, 0.75)";
    }

    ctx.beginPath();
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < values.length; i++) {
      const x = toX(i);
      const y = toY(values[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    if (current !== null) {
      const cx = pad + drawW;
      const cy = toY(current);
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();
    }
  }, [values, mean, std, current, width, height]);

  if (values.length < 2)
    return <span className="text-[10px] text-muted-foreground dark:text-muted-foreground/85">—</span>;

  return <canvas ref={canvasRef} style={{ width, height }} />;
}
