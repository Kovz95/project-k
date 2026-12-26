// Correlation › Regression's run and its readings ("if X moves this much, how much does Y move?",
// docs/metric-regression-plan.md): moved as they stood from components/RegressionPanel, which calls them, so the
// connector's run (server/alerts/pageRuns.ts, research-regression) loads, fits and reads it by the page's own code.
import { modelToMove, moveToModel, predict, similarMoves, stepOf, type Fit, type NameSlope, type RegCfg, type RegResult, type RegSide } from "@/lib/metricRegression";
import type { RegSpec } from "@/lib/metricRegressionLoad";
import { scopeLabel, type ScopeRow } from "@/lib/groupScope";
import type { RegressionCfg } from "@/lib/regressionDefaults";

export interface RegMember { ticker: string; label: string; inWorkbook: boolean }

/** The names a run loads: the group's (none for one name), and the highlighted name if the group lacks it.
 *  `focus` is the highlighted name upper-cased. */
export function regressionMembers(names: RegressionCfg["names"], groupMembers: ScopeRow[], focus: string, tickers: { ticker: string }[]): RegMember[] {
  const list = names === "one" ? [] : groupMembers.map((m) => ({ ticker: m.inWorkbook ? String(m.ticker) : scopeLabel(m), label: scopeLabel(m), inWorkbook: !!m.inWorkbook }));
  if (focus && !list.some((m) => m.label.toUpperCase() === focus)) {
    const t = tickers.find((x) => String(x.ticker).toUpperCase() === focus);
    list.push({ ticker: t ? String(t.ticker) : focus, label: t ? String(t.ticker) : focus, inWorkbook: !!t });
  }
  return list;
}

/** What the loader reads: X (each name's own metric, a macro series, or one ticker's metric) and Y. */
export function regressionSpec(cfg: RegressionCfg): RegSpec {
  return {
    x: cfg.xKind === "macro" ? { kind: "macro", id: cfg.xMacro }
      : cfg.xKind === "ticker" ? { kind: "ticker", ticker: cfg.xTicker, metric: cfg.xTickerMetric, change: cfg.xTickerChange }
      : { kind: "metric", metric: cfg.xMetric, change: cfg.xChange },
    y: { metric: cfg.yMetric, change: cfg.yChange }, roll: cfg.roll,
  };
}

/** The fit's settings; `now` is this year (UTC), from which "last N years" counts. */
export function regressionFitCfg(cfg: RegressionCfg, now: number): RegCfg {
  return { window: cfg.window, lag: cfg.lag, peers: cfg.peers && cfg.names === "group", trim: cfg.trim, side: cfg.side, fromYear: cfg.fromYear == null ? null : now - cfg.fromYear + 1, shifts: 120 };
}

/** The page's refusal of a window shorter than a quarterly metric's updates, else null. */
export function regressionWindowRefusal(minWindow: number, window: number): string | null {
  return minWindow > window ? `One of these metrics updates quarterly. Use ${minWindow}-month windows or longer.` : null;
}

/** The answer for the typed move: all of it, the part that isn't arithmetic, and the arithmetic. */
export function regressionPredictions(r: RegResult | undefined, x: RegSide | undefined, y: RegSide | undefined, move: number) {
  const pred = r?.total && x && y ? predict(r.total, move, x, y) : null;
  const restP = r?.rest && x && y ? predict(r.rest, move, x, y) : null;
  const arith = r?.arithmetic && x && y ? predict({ b: r.arithmetic.b, lo: r.arithmetic.b, hi: r.arithmetic.b }, move, x, y) : null;
  return { pred, restP, arith };
}

export interface RegStatRow { id: string; label: string; f: Fit | null | undefined; note?: string; txt?: string }
/** The cuts table's rows. `restName` is the load's name for the part of Y that isn't X. */
export function regressionStatRows(r: RegResult | undefined, restName: string): RegStatRow[] {
  return r ? [
    { id: "total", label: "All of it", f: r.total, note: "The answer above." },
    ...(r.rest ? [
      { id: "arith", label: "Arithmetic only", f: r.arithmetic, note: "Y contains X, so this part is certain and says nothing about behaviour." },
      { id: "rest", label: `The rest (${restName})`, f: r.rest, note: "What actually reacted." },
    ] : []),
    { id: "up", label: "X rises only", f: r.up },
    { id: "down", label: "X falls only", f: r.down },
    { id: "early", label: `Before ${r.splitAt}${r.rest ? ", the rest" : ""}`, f: r.early },
    { id: "late", label: `From ${r.splitAt}${r.rest ? ", the rest" : ""}`, f: r.late },
  ] : [];
}

/** Past moves of about the typed size (half to double), fitted on their own. */
export function regressionSimilar(r: RegResult | undefined, x: RegSide | undefined, move: number) {
  if (!r || !x) return null;
  const dx = moveToModel(move, x);
  return Number.isFinite(dx) && dx !== 0 ? similarMoves(r.obs, r.peers, dx) : null;
}

/** The highlighted name's own row (`focus` upper-cased). */
export function regressionOwn(r: RegResult | undefined, focus: string): NameSlope | undefined {
  return r && focus ? r.names.find((n) => n.id.toUpperCase() === focus) : undefined;
}

/** A slope quoted per the page's step of X (stepOf: 1%, 1bp…). */
export const perStep = (v: number, x: RegSide): number => v * stepOf(x).step;
/** A fitted slope applied to the typed move, in Y's units. */
export const atMove = (b: number, move: number, x: RegSide, y: RegSide): number => modelToMove(b * moveToModel(move, x), y);
/** The ± the page writes beside a name's own slope at the move (two standard errors, in the model's units). */
export const ownSpread = (se: number, move: number, x: RegSide): number => Math.abs(2 * se * moveToModel(move, x));
