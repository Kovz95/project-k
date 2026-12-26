// Price Attribution's view of one symbol (Δln(P) = Δln(M) + Δln(E)): the cumulative and rolling paths on a frequency,
// the summary over the window, the shares and the one-line takeaway. Moved out of
// components/valuation/AttributionLens.tsx as they stood (it re-exports them), so the connector's run reads the lens's
// own view without its charts.
import { WINDOW_OPTIONS, getStartIndex, resampleAlignedWeekly, buildRollingPath, type AlignedData, type RollingPoint } from "@/lib/attribution";
import { richCheap, ordinal, fmtX, lookbackLabel, type AttrFreq, type MultipleContext } from "@/lib/attributionContext";

export interface CumPoint { date: string; total: number; mult: number; est: number }

export interface AttributionSummary {
  total: number;
  mult: number;
  est: number;
  multShare: number;
  estShare: number;
  totalSimple: number;
  startDate: string;
  endDate: string;
}

function buildCumulativePath(data: AlignedData, startIdx: number): CumPoint[] {
  const result: CumPoint[] = [];
  const c0 = data.close[startIdx], m0 = data.multiple[startIdx], e0 = data.estimate[startIdx];
  if (!Number.isFinite(c0) || !Number.isFinite(m0) || !Number.isFinite(e0)) return result;
  for (let i = startIdx; i < data.dates.length; i++) {
    result.push({
      date: data.dates[i],
      total: Math.log(data.close[i] / c0) * 100,
      mult: Math.log(data.multiple[i] / m0) * 100,
      est: Math.log(data.estimate[i] / e0) * 100,
    });
  }
  return result;
}

export const fmtPct = (v: number, dp = 2) => Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(dp)}%` : "—";
export const fmtShare = (v: number) => Number.isFinite(v) ? `${(v * 100).toFixed(0)}%` : "—";

export function deriveAttributionView(aligned: AlignedData | null, freq: AttrFreq, windowDays: number, rollingDays: number) {
  const alignedView = aligned && freq !== "daily" ? resampleAlignedWeekly(aligned, freq) : aligned;
  const effWindowDays = freq !== "daily" && windowDays > 0
    ? Math.max(2, Math.round(windowDays / (freq === "monthly" ? 21 : 5)))
    : windowDays;
  if (!alignedView) return { alignedView, effWindowDays, start: 0, multPath: [] as { date: string; value: number }[], cumPath: [] as CumPoint[], rollingPath: [] as RollingPoint[], summary: null as AttributionSummary | null };
  const start = getStartIndex(alignedView.dates, effWindowDays);
  const multPath = alignedView.dates.slice(start).map((date, i) => ({ date, value: alignedView.multiple[start + i] }));
  const cumPath = buildCumulativePath(alignedView, start);
  const rollingPath = buildRollingPath(alignedView, start, rollingDays);
  let summary: AttributionSummary | null = null;
  if (cumPath.length) {
    const last = cumPath[cumPath.length - 1];
    const sumAbs = Math.abs(last.mult) + Math.abs(last.est);
    summary = {
      total: last.total, mult: last.mult, est: last.est,
      multShare: sumAbs > 0 ? Math.abs(last.mult) / sumAbs : 0,
      estShare: sumAbs > 0 ? Math.abs(last.est) / sumAbs : 0,
      totalSimple: (alignedView.close[alignedView.close.length - 1] / alignedView.close[start] - 1) * 100,
      startDate: cumPath[0].date,
      endDate: last.date,
    };
  }
  return { alignedView, effWindowDays, start, multPath, cumPath, rollingPath, summary };
}

// ── One-line takeaway ─────────────────────────────────────────────────────────
// Plain-English read of a decomposition: direction, which leg drove it (or
// that they offset), and the calendar month where the dominant leg moved
// most. Values are the page's own numbers (price = simple %, legs = ln %).
export function windowPhrase(days: number): string {
  if (days === 0) return "the year to date";
  const lbl = WINDOW_OPTIONS.find(o => o.days === days)?.label;
  const m = lbl ? /^(\d+)([MY])$/.exec(lbl) : null;
  if (m) { const n = Number(m[1]); return `${n} ${m[2] === "M" ? "month" : "year"}${n === 1 ? "" : "s"}`; }
  return `${days} trading days`;
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function attributionTakeaway(label: string, windowLbl: string, cumPath: CumPoint[], s: AttributionSummary, ctx?: MultipleContext | null): string {
  const p = (v: number) => fmtPct(v, 1);
  const multWord = s.mult >= 0 ? "multiple expansion" : "multiple compression";
  const estWord = s.est >= 0 ? "upward estimate revisions" : "estimate cuts";
  const head = `${label} ${s.totalSimple >= 0 ? "rose" : "fell"} ${p(s.totalSimple)} over ${windowLbl}`;
  let body: string;
  const offset = Math.sign(s.mult) !== Math.sign(s.est) && Math.abs(s.mult) > 0.5 && Math.abs(s.est) > 0.5;
  if (offset) {
    const [win, lose] = Math.abs(s.mult) >= Math.abs(s.est)
      ? [`${multWord} (${p(s.mult)})`, `${estWord} (${p(s.est)})`]
      : [`${estWord} (${p(s.est)})`, `${multWord} (${p(s.mult)})`];
    body = `${win} outweighed ${lose}`;
  } else if (s.multShare >= 0.6) {
    body = `mostly ${multWord} (${p(s.mult)}, ${fmtShare(s.multShare)} of the move); estimates ${p(s.est)}`;
  } else if (s.estShare >= 0.6) {
    body = `mostly ${estWord} (${p(s.est)}, ${fmtShare(s.estShare)} of the move); multiple ${p(s.mult)}`;
  } else {
    body = `a roughly even mix of ${multWord} (${p(s.mult)}) and ${estWord} (${p(s.est)})`;
  }
  // Month where the dominant leg moved most (month-end to month-end).
  const leg: "mult" | "est" = Math.abs(s.mult) >= Math.abs(s.est) ? "mult" : "est";
  let best: { key: string; d: number } | null = null;
  let prevVal = 0, curKey = "", curEnd = 0;
  const flush = () => { if (curKey) { const d = curEnd - prevVal; if (!best || Math.abs(d) > Math.abs(best.d)) best = { key: curKey, d }; prevVal = curEnd; } };
  for (const pt of cumPath) {
    const key = pt.date.slice(0, 7);
    if (key !== curKey) { flush(); curKey = key; }
    curEnd = pt[leg];
  }
  flush();
  const b = best as { key: string; d: number } | null;
  const month = b && Math.abs(b.d) >= 0.5 ? `; largest monthly ${leg === "mult" ? "multiple" : "estimate"} swing: ${MONTHS[Number(b.key.slice(5, 7)) - 1]} ${b.key.slice(0, 4)} (${p(b.d)})` : "";
  const val = ctx
    ? ` ${ctx.name} now ${fmtX(ctx, ctx.now)}, ${Math.abs(ctx.z) < 1 ? "in line with" : `${richCheap(ctx.z).label} vs`} its ${lookbackLabel(ctx)} avg ${fmtX(ctx, ctx.mean)} (${ordinal(ctx.pct)} pct).`
    : "";
  return `${head}: ${body}${month}.${val}`;
}
