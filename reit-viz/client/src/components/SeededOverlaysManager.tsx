// Reconstructed from recovered-bundle/index-CsG73Aq_.js on 2026-06-17
// Faithful reconstruction of bundle component `VWe` ({ activeTicker }) plus its
// module-level helpers (P2/Mc/fd/$We/zWe/UWe) and the auto-trendline seed
// compute/clear helpers (DWe/IWe/KW).
//
// The bundle's DWe (multi) / IWe (single) seeding routines are replaced by the
// two kept trendline engines (2026-10-27): single = the Charts "Fractal Trendlines"
// indicator (lib/fractalTrendlines), multi = TradingView "Trend Lines v2"
// (lib/tvTrendlines) + the S/R level engine (lib/srLevels) for horizontals.
// Seeds are written (source `auto-trendline-*`) into the persistent + seed keys;
// clearAutoTrendlines reproduces the bundle's KW logic (strip those entries).

import { useState, useEffect, useCallback } from "react";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Layers, Eye, EyeOff, Trash2, X, Anchor } from "lucide-react";
import { fetchTickerOHLCV } from "@/lib/fetchTickerOHLCV";
import { computeFractalTrendlines } from "@/lib/fractalTrendlines";
import { computeTvTrendlines } from "@/lib/tvTrendlines";
import { detectSRLevels, DEFAULT_SR_CONFIG } from "@/lib/srLevels";
import { peekAutoTrendlinePayload, consumeAutoTrendlinePayload } from "@/lib/sendAutoTrendlineToCharts";

// localStorage keys (bundle: n1 / i1 / AT / TT)
const SR_PERSISTENT_KEY = "reit-viz-srlevel-persistent-v1";
const TL_PERSISTENT_KEY = "reit-viz-trendline-persistent-v1";
const SR_SEEDS_KEY = "reit-viz-srlevel-seeds-v1";
const TL_SEEDS_KEY = "reit-viz-trendline-seeds-v1";

// bundle: BWe = 1440 * 60 * 1e3 (24h)
const STALE_MS = 1440 * 60 * 1000;

interface SeededLevel {
  type?: string;
  price?: number;
  maType?: string;
  maPeriod?: number;
  fibLevel?: number;
  hidden?: boolean;
  createdAt?: number;
  compositeScore?: number;
  source?: string;
  [key: string]: any;
}

interface SeededTrendline {
  kind?: string;
  date1?: string;
  price1?: number;
  date2?: string;
  price2?: number;
  slopePctPerYear?: number;
  broken?: boolean;
  hidden?: boolean;
  createdAt?: number;
  compositeScore?: number;
  source?: string;
  [key: string]: any;
}

// bundle: $We — fresh if no numeric createdAt, else within STALE_MS
function isFresh(entry: { createdAt?: unknown }): boolean {
  return !entry || typeof entry.createdAt !== "number"
    ? true
    : Date.now() - (entry.createdAt as number) <= STALE_MS;
}

// bundle: P2 — read + parse key, take arr[ticker], filter fresh, rewrite if pruned
function loadSeeds<T = any>(key: string, ticker: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const obj = JSON.parse(raw);
    const arr = obj?.[ticker];
    if (!Array.isArray(arr)) return [];
    const fresh = arr.filter(isFresh);
    if (fresh.length !== arr.length) {
      try {
        if (fresh.length === 0) delete obj[ticker];
        else obj[ticker] = fresh;
        localStorage.setItem(key, JSON.stringify(obj));
      } catch {}
    }
    return fresh as T[];
  } catch {
    return [];
  }
}

// bundle: Mc — set/delete obj[ticker] = arr, write
function writeSeeds(key: string, ticker: string, arr: any[]): void {
  try {
    const raw = localStorage.getItem(key);
    const obj = raw ? JSON.parse(raw) : {};
    if (arr.length === 0) delete obj[ticker];
    else obj[ticker] = arr;
    localStorage.setItem(key, JSON.stringify(obj));
  } catch {}
}

// bundle: fd — dispatch window event
function notifySeedsRestored(): void {
  try {
    window.dispatchEvent(new Event("reit-viz-seeds-restored"));
  } catch {}
}

// bundle: zWe
function formatLevel(level: SeededLevel): string {
  if (level.type === "ma") {
    const maType = level.maType ?? "MA";
    const maPeriod = level.maPeriod ?? "";
    return `${maType}${maPeriod} @ $${Number(level.price).toFixed(2)}`;
  }
  return level.type === "fib"
    ? `Fib ${
        level.fibLevel != null
          ? `${(Number(level.fibLevel) * 100).toFixed(1)}%`
          : "Fib"
      } @ $${Number(level.price).toFixed(2)}`
    : `Horizontal @ $${Number(level.price).toFixed(2)}`;
}

// bundle: UWe
function formatTrendline(tl: SeededTrendline): string {
  const kind = tl.kind === "resistance" ? "Resistance" : "Support";
  const slope = Number.isFinite(tl.slopePctPerYear)
    ? ` ${((tl.slopePctPerYear as number) * 100).toFixed(1)}%/yr`
    : "";
  const broken = tl.broken ? " (broken)" : "";
  return `${kind} TL${slope}${broken}`;
}

// ── Auto-trendline compute/clear helpers ──────────────────────────────────────
// bundle: KW — strip entries whose source starts with `auto-trendline-` from all
// four keys (trendline-seeds, trendline-persistent, srlevel-seeds, srlevel-persistent).
function clearAutoTrendlines(ticker?: string): number {
  let removed = 0;
  const keys = [
    TL_SEEDS_KEY,
    TL_PERSISTENT_KEY,
    SR_SEEDS_KEY,
    SR_PERSISTENT_KEY,
  ];
  for (const key of keys) {
    let obj: Record<string, any> = {};
    try {
      obj = JSON.parse(localStorage.getItem(key) || "{}");
    } catch {}
    const tickers = ticker ? [ticker.toUpperCase()] : Object.keys(obj);
    for (const t of tickers) {
      const arr = obj[t];
      if (!Array.isArray(arr)) continue;
      const kept = arr.filter(
        (entry) =>
          !(
            typeof entry?.source === "string" &&
            entry.source.startsWith("auto-trendline-")
          )
      );
      removed += arr.length - kept.length;
      if (kept.length === 0) delete obj[t];
      else obj[t] = kept;
    }
    try {
      localStorage.setItem(key, JSON.stringify(obj));
    } catch {}
  }
  return removed;
}

interface ComputeSingleArgs {
  ticker: string;
  n: number;
  timeframe: string;
  futureBars: number;
  /** As-of replay: seed the lines the indicator drew on this date (pivots confirmed by then). */
  anchorDate?: string;
}

interface ComputeMultiArgs extends ComputeSingleArgs {
  maxDiagonalPerSide: number;
  maxHorizontalPerSide: number;
}

interface ComputeResult {
  success: boolean;
  message: string;
}

// ── Seeding engines ──────────────────────────────────────────────────────────
// Single mode = the Charts "Fractal Trendlines" indicator (lib/fractalTrendlines):
// the two most recent confirmed n-bar fractal pivots per side.
// Multi mode  = TradingView "Trend Lines v2" (lib/tvTrendlines, n = pivot
// period) for the diagonals + the app's S/R level engine (lib/srLevels) for
// the horizontals. No separate seed-only pivot code.

interface SeedBars {
  dates: string[];
  highs: number[];
  lows: number[];
  closes: number[];
}

async function loadSeedBars(ticker: string, timeframe: string): Promise<SeedBars | null> {
  const freq = timeframe === "weekly" || timeframe === "monthly" ? timeframe : "daily";
  const ohlcv = await fetchTickerOHLCV(ticker, { freq: freq as "daily" | "weekly" | "monthly" });
  if (!ohlcv?.dates?.length) return null;
  return { dates: ohlcv.dates, highs: ohlcv.highs, lows: ohlcv.lows, closes: ohlcv.closes };
}

function daysBetween(d1: string, d2: string): number {
  return Math.max(1, Math.round((Date.parse(d2) - Date.parse(d1)) / 86400000));
}

function makeTrendlineSeed(
  kind: "resistance" | "support",
  d1: string, p1: number, d2: string, p2: number,
  futureBars: number,
  source: string,
  compositeScore?: number
): SeededTrendline {
  const slopePctPerYear = (p2 / p1 - 1) * (365 / daysBetween(d1, d2));
  return {
    kind,
    date1: d1,
    price1: p1,
    date2: d2,
    price2: p2,
    slopePctPerYear,
    broken: false,
    futureBars,
    metric: "close",
    createdAt: Date.now(),
    source,
    compositeScore,
  };
}

function writeTrendlineSeeds(key: string, seeds: SeededTrendline[]) {
  writeSeeds(TL_SEEDS_KEY, key, [...loadSeeds<SeededTrendline>(TL_SEEDS_KEY, key), ...seeds]);
  writeSeeds(TL_PERSISTENT_KEY, key, [...loadSeeds<SeededTrendline>(TL_PERSISTENT_KEY, key), ...seeds]);
}

// bundle: IWe — single-mode seeding: the Fractal Trendlines indicator's resistance
// (two most recent confirmed fractal highs) and support (two most recent lows).
async function computeSingle(args: ComputeSingleArgs): Promise<ComputeResult> {
  const bars = await loadSeedBars(args.ticker, args.timeframe);
  if (!bars || bars.dates.length < args.n * 2 + 2) {
    return { success: false, message: "not enough price history" };
  }
  const fr = computeFractalTrendlines(bars.dates.map((time, i) => ({ time, high: bars.highs[i], low: bars.lows[i] })), args.n, args.anchorDate);
  const seeds: SeededTrendline[] = [];
  for (const line of [fr.resistance, fr.support]) {
    if (!line) continue;
    const [a, b] = line.pivots;
    seeds.push(makeTrendlineSeed(line.kind, a.time, a.value, b.time, b.value, args.futureBars, "auto-trendline-single"));
  }
  if (seeds.length === 0) {
    return { success: false, message: "no recent fractal pair found" };
  }
  writeTrendlineSeeds(args.ticker.toUpperCase(), seeds);
  return { success: true, message: `Seeded ${seeds.length} trendline${seeds.length === 1 ? "" : "s"} (n=${args.n})` };
}

// bundle: DWe — multi-mode seeding: the TradingView lines live on the last bar
// (up to maxDiagonalPerSide per side, pivot period = n) plus the S/R engine's
// horizontal levels (top maxHorizontalPerSide per side by touches).
async function computeMulti(args: ComputeMultiArgs): Promise<ComputeResult> {
  const bars = await loadSeedBars(args.ticker, args.timeframe);
  if (!bars || bars.dates.length < args.n * 2 + 2) {
    return { success: false, message: "not enough price history" };
  }
  const key = args.ticker.toUpperCase();

  const tv = computeTvTrendlines({ closes: bars.closes, highs: bars.highs, lows: bars.lows }, { pivotPeriod: args.n, maxLines: args.maxDiagonalPerSide });
  const tlSeeds = tv.lines.map((l) =>
    makeTrendlineSeed(l.kind, bars.dates[l.i1], l.price1, bars.dates[l.i2], l.price2, args.futureBars, "auto-trendline-multi", l.i2 - l.i1)
  );

  const srSeeds: SeededLevel[] = [];
  if (args.maxHorizontalPerSide > 0) {
    const lastClose = bars.closes[bars.closes.length - 1];
    const levels = detectSRLevels(bars, { ...DEFAULT_SR_CONFIG, enableMA: false, enableFib: false, pivotLeft: args.n, pivotRight: args.n });
    for (const role of ["resistance", "support"] as const) {
      const side = levels
        .filter((lv) => lv.type === "horizontal" && (role === "resistance" ? lv.price >= lastClose : lv.price < lastClose))
        .sort((a, b) => b.touchCount - a.touchCount)
        .slice(0, args.maxHorizontalPerSide);
      for (const lv of side) {
        srSeeds.push({ type: "horizontal", price: lv.price, hidden: false, createdAt: Date.now(), source: "auto-trendline-multi", compositeScore: lv.touchCount, role });
      }
    }
  }

  if (tlSeeds.length + srSeeds.length === 0) {
    return { success: false, message: "no live TradingView lines or S/R levels found" };
  }
  if (tlSeeds.length) writeTrendlineSeeds(key, tlSeeds);
  if (srSeeds.length) {
    writeSeeds(SR_SEEDS_KEY, key, [...loadSeeds<SeededLevel>(SR_SEEDS_KEY, key), ...srSeeds]);
    writeSeeds(SR_PERSISTENT_KEY, key, [...loadSeeds<SeededLevel>(SR_PERSISTENT_KEY, key), ...srSeeds]);
  }
  return {
    success: true,
    message: `Seeded ${tlSeeds.length} trendline${tlSeeds.length === 1 ? "" : "s"} + ${srSeeds.length} level${srSeeds.length === 1 ? "" : "s"}`,
  };
}

export function SeededOverlaysManager({
  activeTicker,
}: {
  activeTicker: string;
}) {
  const ticker = (activeTicker || "").toUpperCase();
  const [open, setOpen] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const forceRefresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  // Re-read seeds from localStorage on each render (refreshTick forces re-render).
  void refreshTick;
  const srLevels = ticker
    ? loadSeeds<SeededLevel>(SR_PERSISTENT_KEY, ticker)
    : [];
  const trendlines = ticker
    ? loadSeeds<SeededTrendline>(TL_PERSISTENT_KEY, ticker)
    : [];
  const total = srLevels.length + trendlines.length;
  const visible =
    srLevels.filter((s) => !s.hidden).length +
    trendlines.filter((t) => !t.hidden).length;

  useEffect(() => {
    const handler = () => forceRefresh();
    window.addEventListener("storage", handler);
    window.addEventListener("reit-viz-seeds-restored", handler);
    return () => {
      window.removeEventListener("storage", handler);
      window.removeEventListener("reit-viz-seeds-restored", handler);
    };
  }, [forceRefresh]);

  useEffect(() => {
    if (!open) return;
    const id = setInterval(forceRefresh, 1500);
    return () => clearInterval(id);
  }, [open, forceRefresh]);

  const toggleLevel = (i: number) => {
    const arr = srLevels.slice();
    arr[i] = { ...arr[i], hidden: !arr[i].hidden };
    writeSeeds(SR_PERSISTENT_KEY, ticker, arr);
    notifySeedsRestored();
    forceRefresh();
  };

  const toggleTrendline = (i: number) => {
    const arr = trendlines.slice();
    arr[i] = { ...arr[i], hidden: !arr[i].hidden };
    writeSeeds(TL_PERSISTENT_KEY, ticker, arr);
    notifySeedsRestored();
    forceRefresh();
  };

  const deleteLevel = (i: number) => {
    const arr = srLevels.slice();
    arr.splice(i, 1);
    writeSeeds(SR_PERSISTENT_KEY, ticker, arr);
    const seedArr = loadSeeds<SeededLevel>(SR_SEEDS_KEY, ticker);
    if (seedArr.length > 0) {
      const removed = srLevels[i];
      const kept = seedArr.filter(
        (entry) =>
          !(
            entry.type === removed.type &&
            Math.abs(Number(entry.price) - Number(removed.price)) < 1e-9 &&
            (entry.maType ?? "") === (removed.maType ?? "") &&
            (entry.maPeriod ?? "") === (removed.maPeriod ?? "") &&
            (entry.fibLevel ?? "") === (removed.fibLevel ?? "")
          )
      );
      writeSeeds(SR_SEEDS_KEY, ticker, kept);
    }
    notifySeedsRestored();
    forceRefresh();
  };

  const deleteTrendline = (i: number) => {
    const arr = trendlines.slice();
    arr.splice(i, 1);
    writeSeeds(TL_PERSISTENT_KEY, ticker, arr);
    const seedArr = loadSeeds<SeededTrendline>(TL_SEEDS_KEY, ticker);
    if (seedArr.length > 0) {
      const removed = trendlines[i];
      const kept = seedArr.filter(
        (entry) =>
          !(
            entry.kind === removed.kind &&
            entry.date1 === removed.date1 &&
            Math.abs(Number(entry.price1) - Number(removed.price1)) < 1e-9 &&
            entry.date2 === removed.date2 &&
            Math.abs(Number(entry.price2) - Number(removed.price2)) < 1e-9
          )
      );
      writeSeeds(TL_SEEDS_KEY, ticker, kept);
    }
    notifySeedsRestored();
    forceRefresh();
  };

  const setAllHidden = (hidden: boolean) => {
    writeSeeds(
      SR_PERSISTENT_KEY,
      ticker,
      srLevels.map((s) => ({ ...s, hidden }))
    );
    writeSeeds(
      TL_PERSISTENT_KEY,
      ticker,
      trendlines.map((t) => ({ ...t, hidden }))
    );
    notifySeedsRestored();
    forceRefresh();
  };

  const deleteAll = () => {
    if (window.confirm(`Delete all ${total} seeded overlays for ${ticker}?`)) {
      writeSeeds(SR_PERSISTENT_KEY, ticker, []);
      writeSeeds(TL_PERSISTENT_KEY, ticker, []);
      writeSeeds(SR_SEEDS_KEY, ticker, []);
      writeSeeds(TL_SEEDS_KEY, ticker, []);
      notifySeedsRestored();
      forceRefresh();
    }
  };

  // ── Trendline seed settings (read lazily from localStorage) ──
  const [atlN, setAtlN] = useState<number>(() => {
    const v = Number(localStorage.getItem("reit-viz-atl-n"));
    return Number.isFinite(v) && v >= 2 && v <= 50 ? v : 10;
  });
  const [timeframe, setTimeframe] = useState<string>(() => {
    const v = localStorage.getItem("reit-viz-atl-tf");
    return v === "weekly" || v === "monthly" ? v : "daily";
  });
  const [multi, setMulti] = useState<boolean>(
    () => localStorage.getItem("reit-viz-atl-multi") !== "0"
  );
  const [maxDiag, setMaxDiag] = useState<number>(() => {
    const raw = localStorage.getItem("reit-viz-atl-max-diag");
    if (raw == null || raw === "") return 3;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 1 && v <= 10 ? v : 3;
  });
  const [maxHorz, setMaxHorz] = useState<number>(() => {
    const raw = localStorage.getItem("reit-viz-atl-max-horz");
    if (raw == null || raw === "") return 3;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 10 ? v : 3;
  });
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem("reit-viz-atl-n", String(atlN));
    } catch {}
  }, [atlN]);
  useEffect(() => {
    try {
      localStorage.setItem("reit-viz-atl-tf", timeframe);
    } catch {}
  }, [timeframe]);
  useEffect(() => {
    try {
      localStorage.setItem("reit-viz-atl-multi", multi ? "1" : "0");
    } catch {}
  }, [multi]);
  useEffect(() => {
    try {
      localStorage.setItem("reit-viz-atl-max-diag", String(maxDiag));
    } catch {}
  }, [maxDiag]);
  useEffect(() => {
    try {
      localStorage.setItem("reit-viz-atl-max-horz", String(maxHorz));
    } catch {}
  }, [maxHorz]);

  const handleDraw = useCallback(async () => {
    if (!ticker || running) return;
    setRunning(true);
    setStatus("Computing…");
    try {
      clearAutoTrendlines(ticker);
      let message: string;
      if (multi) {
        message = (
          await computeMulti({
            ticker,
            n: atlN,
            timeframe,
            futureBars: 60,
            maxDiagonalPerSide: maxDiag,
            maxHorizontalPerSide: maxHorz,
          })
        ).message;
      } else {
        message = (
          await computeSingle({
            ticker,
            n: atlN,
            timeframe,
            futureBars: 60,
          })
        ).message;
      }
      setStatus(message);
      notifySeedsRestored();
      forceRefresh();
    } catch (err: any) {
      setStatus(`Error: ${err?.message ?? err}`);
    } finally {
      setRunning(false);
      setTimeout(() => setStatus(""), 4000);
    }
  }, [ticker, atlN, timeframe, multi, maxDiag, maxHorz, running, forceRefresh]);

  // Fractal Trendline Backtest hand-off: a row's "overlay on Charts" writes a
  // pending payload (lib/sendAutoTrendlineToCharts) and navigates here. Once
  // the active ticker matches, consume it and seed that row's Fractal Trendlines
  // (single mode, the backtest's n + timeframe). Peek first: Charts can mount
  // with the previous ticker before `?ticker=` is applied.
  useEffect(() => {
    if (!ticker || running) return;
    const p = peekAutoTrendlinePayload();
    if (!p || String(p.ticker || "").toUpperCase() !== ticker) return;
    consumeAutoTrendlinePayload();
    const n = typeof p.n === "number" && Number.isFinite(p.n) && p.n >= 2 && p.n <= 50 ? Math.round(p.n) : atlN;
    const tf = p.timeframe === "weekly" || p.timeframe === "monthly" ? p.timeframe : "daily";
    const futureBars = typeof p.futureBars === "number" && p.futureBars > 0 ? p.futureBars : 60;
    const anchorDate = typeof p.anchorDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.anchorDate) ? p.anchorDate : undefined;
    setAtlN(n);
    setTimeframe(tf);
    setRunning(true);
    setStatus(anchorDate ? `Drawing backtest trendlines as of ${anchorDate}…` : "Drawing backtest trendlines…");
    (async () => {
      try {
        clearAutoTrendlines(ticker);
        const r = await computeSingle({ ticker, n, timeframe: tf, futureBars, anchorDate });
        setStatus(anchorDate && r.success ? `${r.message} as of ${anchorDate}` : r.message);
        notifySeedsRestored();
        forceRefresh();
      } catch (err: any) {
        setStatus(`Error: ${err?.message ?? err}`);
      } finally {
        setRunning(false);
        setTimeout(() => setStatus(""), 4000);
      }
    })();
  }, [ticker, running, atlN, forceRefresh]);

  const handleClearAtl = useCallback(() => {
    if (!ticker) return;
    const count = clearAutoTrendlines(ticker);
    setStatus(`Cleared ${count} auto-trendline${count === 1 ? "" : "s"}`);
    notifySeedsRestored();
    forceRefresh();
    setTimeout(() => setStatus(""), 3000);
  }, [ticker, forceRefresh]);

  if (!ticker) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 text-[11px] text-muted-foreground hover:text-foreground px-2"
          title={`Manage seeded overlays for ${ticker}`}
          data-testid="seeded-overlays-manager"
        >
          <Layers className="w-3 h-3 mr-1" />
          Seeds ({visible}/{total})
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[420px] max-h-[520px] overflow-hidden flex flex-col p-0"
        data-testid="seeded-overlays-popover"
      >
        <div className="flex items-center justify-between px-3 py-2 border-b border-border">
          <div className="text-xs font-semibold">Seeded Overlays — {ticker}</div>
          <div className="text-[10px] text-muted-foreground">
            {visible} visible / {total} total
          </div>
        </div>
        <div className="px-3 py-2 border-b border-border bg-muted/10">
          <div className="flex items-center gap-1.5 mb-1.5">
            <Anchor className="w-3 h-3 text-cyan-400" />
            <span className="text-[11px] font-semibold">
              Trendline seeds
            </span>
          </div>
          <div className="flex items-end gap-2 flex-wrap">
            <div className="flex flex-col gap-0.5">
              <label
                className="text-[9px] uppercase tracking-wider text-muted-foreground"
                title="n — single mode: Fractal Trendlines period (a pivot needs n bars on each side; default 10). Multi mode: Trendlines v2 pivot period (indicator default 20)."
              >
                n
              </label>
              <input
                type="number"
                min={2}
                max={500}
                value={atlN}
                onChange={(e) =>
                  setAtlN(
                    Math.max(2, Math.min(500, Number(e.target.value) || 10))
                  )
                }
                className="w-14 px-1 py-0.5 text-[11px] bg-background border border-border rounded"
                data-testid="atl-overlay-n"
              />
            </div>
            <div className="flex flex-col gap-0.5">
              <label className="text-[9px] uppercase tracking-wider text-muted-foreground">
                Timeframe
              </label>
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value)}
                className="px-1 py-0.5 text-[11px] bg-background border border-border rounded"
                data-testid="atl-overlay-tf"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <Button
              size="sm"
              variant="default"
              className="h-6 text-[10px] px-2"
              onClick={handleDraw}
              disabled={running}
              data-testid="atl-overlay-run"
            >
              {running ? "…" : "Draw"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-[10px] px-2 text-red-400 hover:text-red-300"
              onClick={handleClearAtl}
              disabled={running}
              title="Clear only the auto-trendline overlays (leaves your manual seeds intact)"
              data-testid="atl-overlay-clear"
            >
              Clear
            </Button>
          </div>
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <label
              className="flex items-center gap-1 text-[10px] cursor-pointer select-none"
              title="Multi: Trendlines v2 (the lines live on the last bar, up to N per side) + horizontal S/R levels from the Levels engine. Off: Fractal Trendlines — one resistance + one support through the two most recent fractal pivots."
            >
              <input
                type="checkbox"
                checked={multi}
                onChange={(e) => setMulti(e.target.checked)}
                className="h-3 w-3 accent-cyan-500"
                data-testid="atl-overlay-multi"
              />
              <span
                className={
                  multi
                    ? "text-cyan-300 font-semibold"
                    : "text-muted-foreground"
                }
              >
                Multi mode
              </span>
            </label>
            {multi && (
              <>
                <div className="flex items-center gap-1">
                  <label
                    className="text-[9px] uppercase tracking-wider text-muted-foreground"
                    title="Max TradingView lines per side (resistance / support)."
                  >
                    Diag/side
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={maxDiag}
                    onChange={(e) =>
                      setMaxDiag(
                        Math.max(1, Math.min(10, Number(e.target.value) || 3))
                      )
                    }
                    className="w-10 px-1 py-0.5 text-[10px] bg-background border border-border rounded"
                    data-testid="atl-overlay-max-diag"
                  />
                </div>
                <div className="flex items-center gap-1">
                  <label
                    className="text-[9px] uppercase tracking-wider text-muted-foreground"
                    title="Max horizontal S/R levels per side (S/R engine, ranked by touches). Set 0 to disable horizontals."
                  >
                    Horiz/side
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={maxHorz}
                    onChange={(e) =>
                      setMaxHorz(
                        Math.max(0, Math.min(10, Number(e.target.value) || 0))
                      )
                    }
                    className="w-10 px-1 py-0.5 text-[10px] bg-background border border-border rounded"
                    data-testid="atl-overlay-max-horz"
                  />
                </div>
              </>
            )}
          </div>
          {status && (
            <div className="text-[10px] text-muted-foreground mt-1.5 font-mono">
              {status}
            </div>
          )}
        </div>
        {total === 0 ? (
          <div className="px-3 py-6 text-xs text-muted-foreground text-center">
            No seeded overlays for {ticker}.
            <br />
            Click "Draw" above, or send levels/trendlines from the Levels tab.
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1 px-2 py-1 border-b border-border bg-muted/30">
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px] px-2"
                onClick={() => setAllHidden(false)}
                data-testid="seeds-show-all"
              >
                <Eye className="w-3 h-3 mr-1" />
                Show all
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px] px-2"
                onClick={() => setAllHidden(true)}
                data-testid="seeds-hide-all"
              >
                <EyeOff className="w-3 h-3 mr-1" />
                Hide all
              </Button>
              <div className="flex-1" />
              <Button
                variant="ghost"
                size="sm"
                className="h-6 text-[10px] px-2 text-red-400 hover:text-red-300"
                onClick={deleteAll}
                data-testid="seeds-delete-all"
              >
                <Trash2 className="w-3 h-3 mr-1" />
                Delete all
              </Button>
            </div>
            <div className="overflow-y-auto flex-1">
              {srLevels.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-muted-foreground bg-muted/20">
                    S/R Levels ({srLevels.length})
                  </div>
                  {srLevels.map((level, i) => {
                    const hidden = !!level.hidden;
                    return (
                      <div
                        className={`flex items-center gap-2 px-3 py-1.5 text-[11px] border-b border-border/40 ${
                          hidden ? "opacity-50" : ""
                        }`}
                        data-testid={`seeded-overlay-sr-${i}`}
                        key={`sr-${i}-${level.price}-${level.maType ?? ""}-${
                          level.maPeriod ?? ""
                        }`}
                      >
                        <button
                          className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                          onClick={() => toggleLevel(i)}
                          title={hidden ? "Show this level" : "Hide this level"}
                          data-testid={`seeded-overlay-sr-toggle-${i}`}
                        >
                          {hidden ? (
                            <EyeOff className="w-3 h-3" />
                          ) : (
                            <Eye className="w-3 h-3" />
                          )}
                        </button>
                        <div className="flex-1 truncate font-mono">
                          {formatLevel(level)}
                        </div>
                        {Number.isFinite(level.compositeScore) && (
                          <span className="text-[9px] text-muted-foreground">
                            {(Number(level.compositeScore) * 100).toFixed(0)}
                          </span>
                        )}
                        <button
                          className="h-5 w-5 flex items-center justify-center hover:bg-red-500/20 rounded text-red-400 hover:text-red-300"
                          onClick={() => deleteLevel(i)}
                          title="Delete this level"
                          data-testid={`seeded-overlay-sr-delete-${i}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {trendlines.length > 0 && (
                <div>
                  <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-muted-foreground bg-muted/20">
                    Trendlines ({trendlines.length})
                  </div>
                  {trendlines.map((tl, i) => {
                    const hidden = !!tl.hidden;
                    return (
                      <div
                        className={`flex items-center gap-2 px-3 py-1.5 text-[11px] border-b border-border/40 ${
                          hidden ? "opacity-50" : ""
                        }`}
                        data-testid={`seeded-overlay-tl-${i}`}
                        key={`tl-${i}-${tl.date1}-${tl.price1}`}
                      >
                        <button
                          className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                          onClick={() => toggleTrendline(i)}
                          title={
                            hidden
                              ? "Show this trendline"
                              : "Hide this trendline"
                          }
                          data-testid={`seeded-overlay-tl-toggle-${i}`}
                        >
                          {hidden ? (
                            <EyeOff className="w-3 h-3" />
                          ) : (
                            <Eye className="w-3 h-3" />
                          )}
                        </button>
                        <div className="flex-1 truncate font-mono">
                          {formatTrendline(tl)}
                        </div>
                        {Number.isFinite(tl.compositeScore) && (
                          <span className="text-[9px] text-muted-foreground">
                            {(Number(tl.compositeScore) * 100).toFixed(0)}
                          </span>
                        )}
                        <button
                          className="h-5 w-5 flex items-center justify-center hover:bg-red-500/20 rounded text-red-400 hover:text-red-300"
                          onClick={() => deleteTrendline(i)}
                          title="Delete this trendline"
                          data-testid={`seeded-overlay-tl-delete-${i}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

export default SeededOverlaysManager;
