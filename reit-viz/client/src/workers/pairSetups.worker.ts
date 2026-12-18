/**
 * pairSetups.worker — Pair Rank › Setups (docs/pair-setups-plan.md): loads every leg's
 * Yahoo OHLC + dividend-adjusted closes (and VNQ for the market-HARSI features) through
 * POST /api/yahoo-prices/bars, then runs lib/pairSetupsRun.runPairSetups off the main thread.
 *
 * Protocol:
 *   in:  { type: "run", legs: string[], origin: string, market: string | null, cfg?, zMin?, aggregation? }
 *   out: { type: "progress", phase, frac } · { type: "result", result } · { type: "error", error }
 */
import { loadBars, type BarRow } from "@/lib/yahooBars";
import { runPairSetups, type SetupsBarRow } from "@/lib/pairSetupsRun";
import type { SetupsCfg } from "@/lib/pairSetups";
import type { Aggregation } from "@/lib/pairRank";
import { onEngine } from "@/lib/engine/worker";

const post = (m: unknown) => (self as any).postMessage(m);

/** Today's bar while the US session is still open is partial: drop it. */
function sessionCutoff(): string {
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now).map((p) => [p.type, p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const mins = Number(parts.hour) * 60 + Number(parts.minute);
  return mins >= 16 * 60 + 30 ? today : ""; // "" = drop any bar dated today
}
function trimPartial(row: BarRow, cutoffToday: string, today: string): BarRow {
  const n = row.dates.length;
  if (!n || cutoffToday || row.dates[n - 1] !== today) return row;
  const k = n - 1;
  const out: any = { dates: row.dates.slice(0, k) };
  for (const f of ["opens", "highs", "lows", "closes", "adjCloses"] as const) if (row[f]) out[f] = row[f]!.slice(0, k);
  return out;
}

self.onmessage = onEngine(async (e: MessageEvent) => {
  const msg = e.data as { type: string; legs: string[]; origin: string; market: string | null; cfg?: SetupsCfg; zMin?: number; aggregation?: Aggregation };
  if (msg?.type !== "run") return;
  try {
    const ids = [...new Set([...msg.legs, ...(msg.market ? [msg.market] : [])])];
    const rows: Record<string, BarRow> = {};
    const report = await loadBars(ids, {
      origin: msg.origin,
      fields: ["opens", "highs", "lows", "closes", "adjCloses"],
      onChunk: (chunk, done, total) => { Object.assign(rows, chunk); post({ type: "progress", phase: "load", frac: total ? done / total : 1 }); },
    });
    const cutoff = sessionCutoff();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const bars: Record<string, SetupsBarRow> = {};
    for (const l of msg.legs) if (rows[l]) bars[l] = trimPartial(rows[l], cutoff, today);
    const market = msg.market && rows[msg.market] ? trimPartial(rows[msg.market], cutoff, today) : null;
    const result = runPairSetups(
      { legs: msg.legs, bars, market, cfg: msg.cfg, zMin: msg.zMin, aggregation: msg.aggregation },
      (phase, frac) => post({ type: "progress", phase, frac }),
    );
    post({ type: "result", result, missing: report.missing });
  } catch (err: any) {
    post({ type: "error", error: String(err?.message ?? err) });
  }
});
