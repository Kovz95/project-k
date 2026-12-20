// Charts' daily view (docs/one-price-source-plan.md step 8 part 4): each name on its own bars over its whole history
// (lib/chartBars.ts), as weekly and monthly already are. The axis is the date axis plus the days the active name traded
// that it lacks (its years before 2009-12-31, a foreign session on a day the axis skips). Every pane shares it, so a
// logical index is one day in all of them: another name's candles and close line keep the days on it.
// ChartArea rebuilds the view whenever any name's bars load. What it derives (the axis, another name's candles on it, a
// series snapped onto it) is kept by identity in a DailyViewMemo, so a pane whose inputs didn't change gets the same
// arrays and doesn't re-run its indicators.
import type { PlottedSeries } from "@/pages/Dashboard";
import { ownDailyAxis } from "@/lib/chartBars";
import { isMacroSeries, snapMacroOntoAxis } from "@/lib/macroOverlay";
import { snapSeriesToAxisDates } from "@/lib/chartFrequency";

export interface DailyViewMemo {
  axis: null | { base: string[]; own: unknown; out: string[] };
  byAxis: WeakMap<string[], WeakMap<object, unknown>>;
}
export const newDailyViewMemo = (): DailyViewMemo => ({ axis: null, byAxis: new WeakMap() });

export interface DailyView {
  intraday: false;
  /** The axis changes with the name: panes keep their view when it does (ChartPane's keepViewOnAxisChange). */
  keepView: true;
  spacerTimes: (string | number)[];
  seriesByPane: Record<number, PlottedSeries[]>;
  ohlcFor: (ohlc: any[], paneTicker?: string) => any[];
  earnings: (dates: string[]) => string[];
  lineEntries: (entries: { time: string; color: string; label: string }[]) => { time: string; color: string; label: string }[];
}

/** The daily view, or null before the date axis has loaded. `ohlcCache` holds each name's daily bars by key. */
export function buildDailyView(
  dailyAxis: string[],
  activeTicker: string | null | undefined,
  ohlcCache: Record<string, any[] | undefined>,
  seriesByPane: Record<number, PlottedSeries[]>,
  memo: DailyViewMemo,
): DailyView | null {
  if (!dailyAxis.length) return null;
  const own = activeTicker ? ohlcCache[activeTicker] : undefined;
  if (!memo.axis || memo.axis.base !== dailyAxis || memo.axis.own !== own) {
    memo.axis = { base: dailyAxis, own, out: ownDailyAxis(dailyAxis, own) ?? dailyAxis };
  }
  const axisDates = memo.axis.out;
  let kept = memo.byAxis.get(axisDates);
  if (!kept) { kept = new WeakMap(); memo.byAxis.set(axisDates, kept); }
  const cache = kept;
  let onSet: Set<string> | null = null;
  const on = () => (onSet ??= new Set(axisDates));
  /** Another name's bars on the axis (the same array when all of them are on it). */
  const onAxisBars = (bars: any[]): any[] => {
    const hit = cache.get(bars) as any[] | undefined;
    if (hit) return hit;
    const out = bars.filter((b: any) => on().has(b.time));
    const res = out.length === bars.length ? bars : out;
    cache.set(bars, res);
    return res;
  };
  /** A series as drawn: a stock's close line from the bars its candles are (a basket's and a pair's are built
   *  elsewhere, and a compared stock's is indexed to 100: it keeps its own), a macro series snapped onto the axis, any
   *  other series' days snapped onto it. */
  const drawn = (s: PlottedSeries): PlottedSeries => {
    const tk = s.ticker;
    const ownBars = s.metric === "close" && tk && !tk.startsWith("BASKET:") && !tk.includes("/") && !s.id.startsWith("compare-");
    const bars = ownBars ? ohlcCache[tk] : undefined;
    const src = Array.isArray(bars) && bars.length ? bars : null;
    const active = tk === activeTicker;
    const hit = cache.get(s) as { src: unknown; active: boolean; out: PlottedSeries } | undefined;
    if (hit && hit.src === src && hit.active === active) return hit.out;
    let out: PlottedSeries;
    if (src) out = { ...s, data: (active ? src : onAxisBars(src)).map((b: any) => ({ time: b.time, value: b.close })) };
    else if (isMacroSeries(s)) out = { ...s, data: snapMacroOntoAxis(s.data as any, axisDates) as any };
    else if (axisDates === dailyAxis) out = s;
    else {
      const data = snapSeriesToAxisDates(s.data as any, axisDates);
      out = data === s.data ? s : { ...s, data: data as any };
    }
    cache.set(s, { src, active, out });
    return out;
  };
  const sbp: Record<number, PlottedSeries[]> = {};
  for (const [pid, list] of Object.entries(seriesByPane)) sbp[Number(pid)] = (list as PlottedSeries[]).map(drawn);
  return {
    intraday: false,
    keepView: true,
    spacerTimes: axisDates,
    seriesByPane: sbp,
    ohlcFor: (ohlc, paneTicker) => (paneTicker === activeTicker || !Array.isArray(ohlc) ? ohlc || [] : onAxisBars(ohlc)),
    earnings: (dates) => dates,
    lineEntries: (entries) => entries,
  };
}
