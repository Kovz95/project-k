// The Scanner's "Create alerts…" (reit-viz/docs/scan-to-alerts-plan.md): a finished scan → the alerts that ask
// the same question of the same names, one per stock or pair, or one nightly scan alert that re-runs the scan and
// posts names that newly pass. Pure: the dialog, the server action (duplicates) and the nightly adapter all use it,
// and the tests reach it.
import { getConditionStrings } from "@/stock-alerts/lib/alert-filters";

export type ScanTf = "1h" | "1d" | "1wk" | "1mo";

/** One timeframe's conditions, as the scan sent them (expression strings). */
export interface ScanGroup {
  timeframe: string;
  conditions: string[];
  logic: string;
}

/** What a finished scan asked. */
export interface ScanQuestion {
  timeframe: ScanTf;
  /** Timeframe groups (mixed_timeframe_params) rather than one flat list. */
  mixed: boolean;
  /** A flat scan's conditions and AND/OR (empty for a grouped scan). */
  conditions: string[];
  combinationLogic: string;
  /** Every condition that ran, one list per timeframe (one entry for a flat scan). */
  groups: ScanGroup[];
  groupLogic: string;
  lookbackDays: number;
}

export interface ScanName {
  ticker: string;
  name?: string;
  exchange?: string;
  country?: string;
}

export interface ScanPair {
  ticker1: string;
  ticker2: string;
}

/** Where the scanned names came from. A nightly scan alert re-reads the first and last each night; the others
 *  are the list as it was. */
export type ScanSource =
  | { kind: "filters"; filters: unknown; portfolioId: string }
  | { kind: "symbols" }
  | { kind: "universe"; key: string }
  | { kind: "group" }
  | { kind: "portfolioPairs"; portfolioId: string };

/** Whom a finished scan asked. */
export interface ScanUniverse {
  pairMode: boolean;
  /** Single-symbol scans. */
  names: ScanName[];
  /** Pair scans. */
  pairs: ScanPair[];
  source: ScanSource;
}

/** A match, as RunScan returns it (ScanMatch's fields this needs). */
export interface ScanHit {
  ticker: string;
  ticker2?: string;
  isRatio?: boolean;
  name?: string;
  exchange?: string;
  country?: string;
  matchDate?: string;
  conditionValues?: string;
}

/** CreateAlertInput's fields (server/stockAlerts/actions/alert-actions.ts), kept structural so this file stays
 *  free of server imports. */
export interface ScanAlertInput {
  name: string;
  stockName: string;
  ticker: string;
  ticker1: string;
  ticker2: string;
  combinationLogic: string;
  action: string;
  timeframe: string;
  exchange: string;
  country: string;
  ratio: string;
  isRatio: boolean;
  triggerOnChange: boolean;
  conditions?: Record<string, { conditions: string[]; combination_logic: string }>;
  mixedTimeframeParams?: {
    timeframe_groups: { timeframe: string; combination_logic: string; conditions: string[] }[];
    inter_group_logic: string;
  };
}

/** More separate alerts than this is the nightly scan alert's job: each alert is checked at every close of its
 *  exchange and pings on its own. */
export const SCAN_ALERT_CAP = 1000;
/** Hourly alerts make the worker fetch hourly bars for every name they read, every hour. */
export const SCAN_ALERT_HOURLY_CAP = 100;
/** Alerts per server call: progress moves, and one call stays well inside its time limit. */
export const SCAN_ALERT_BATCH = 300;

const TF_ORDER: ScanTf[] = ["1h", "1d", "1wk", "1mo"];
const TF_SHORT: Record<ScanTf, string> = { "1h": "1H", "1d": "1D", "1wk": "1W", "1mo": "1M" };

/** "daily", "1D", "1d" → "1d" (alerts store either spelling). */
export function normTf(tf: string | undefined | null): string {
  const t = String(tf ?? "").trim().toLowerCase();
  if (t === "1h" || t === "hourly" || t === "60m") return "1h";
  if (t === "1d" || t === "daily" || t === "d") return "1d";
  if (t === "1wk" || t === "1w" || t === "weekly" || t === "w") return "1wk";
  if (t === "1mo" || t === "1m" || t === "monthly" || t === "m") return "1mo";
  return t;
}

const HOURLY_OPERAND = /_hourly\[/;

/** The scan's alerts read hourly bars: the rule of the worker's hourly gate (stockalert/alert/hourly_need.go). */
export function scanNeedsHourly(q: Pick<ScanQuestion, "groups">): boolean {
  return q.groups.some((g) => normTf(g.timeframe) === "1h" || g.conditions.some((c) => HOURLY_OPERAND.test(c)));
}

/** Whether a scan reads a workbook valuation (valuation(key='…'), docs/valuation-alerts-and-lists-plan.md V3). */
export function scanReadsValuation(q: Pick<ScanQuestion, "groups">): boolean {
  return q.groups.some((g) => g.conditions.some((c) => /\bvaluation\s*\(/i.test(c)));
}

/** A valuation scan's names without the ones it couldn't check (a name that isn't a workbook name, or lacks the series;
 *  in pairs mode a pair a leg can't be read on, named by both legs: `ticker2`): an alert or a nightly scan on them
 *  would read no data. Any other scan's are left as they are. */
export function withoutUnchecked(q: Pick<ScanQuestion, "groups">, universe: ScanUniverse, unchecked: readonly { ticker: string; ticker2?: string }[]): ScanUniverse {
  if (!unchecked.length || !scanReadsValuation(q)) return universe;
  if (universe.pairMode) {
    const pairKey = (a: string, b: string) => `${a.toUpperCase()}/${b.toUpperCase()}`;
    const out = new Set(unchecked.filter((u) => u.ticker2).map((u) => pairKey(u.ticker, u.ticker2!)));
    return out.size ? { ...universe, pairs: universe.pairs.filter((p) => !out.has(pairKey(p.ticker1, p.ticker2))) } : universe;
  }
  const out = new Set(unchecked.map((u) => u.ticker.toUpperCase()));
  return { ...universe, names: universe.names.filter((n) => !out.has(n.ticker.toUpperCase())) };
}

/** The alert's own timeframe: a flat scan's, else the quickest group's, so the alert is checked as soon as any
 *  of its bars closes (the scheduler picks an alert's job by this field). */
export function alertTimeframe(q: Pick<ScanQuestion, "timeframe" | "mixed" | "groups">): ScanTf {
  if (!q.mixed || !q.groups.length) return q.timeframe;
  const tfs = q.groups.map((g) => normTf(g.timeframe)).filter((t): t is ScanTf => (TF_ORDER as string[]).includes(t));
  return tfs.length ? TF_ORDER.find((t) => tfs.includes(t))! : q.timeframe;
}

/** The cap for this scan's separate alerts. */
export const scanAlertCap = (q: Pick<ScanQuestion, "groups">): number => (scanNeedsHourly(q) ? SCAN_ALERT_HOURLY_CAP : SCAN_ALERT_CAP);

// ── names ──

/** "harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < 0" → "harsi_charts_rsi(14, 1) < 0". */
const shortCondition = (c: string): string =>
  c.replace(/\b[a-z_]+=/gi, "").replace(/\[-1\]/g, "").replace(/\s+/g, " ").trim();

/** A short name for the scan, from its conditions: "1D rsi(14) < 50 + 1W rsi(14) > 50". */
export function scanSummary(q: Pick<ScanQuestion, "groups" | "groupLogic">, max = 80): string {
  const one = q.groups.length === 1;
  const parts = q.groups.map((g) => {
    const tf = TF_SHORT[normTf(g.timeframe) as ScanTf] ?? g.timeframe;
    return `${one ? `${tf} ` : `${tf} `}${g.conditions.map(shortCondition).join(` ${(g.logic || "AND").toUpperCase()} `)}`;
  });
  const s = parts.join(q.groupLogic?.toUpperCase() === "OR" ? " OR " : " + ");
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** The prefix every alert of the batch shares ("Scan · <template or summary>"), so Delete Alerts' name search
 *  finds them together. A scan reopened from a nightly scan alert already has its "Scan · " name. */
export function defaultScanAlertPrefix(label: string | null | undefined, q: Pick<ScanQuestion, "groups" | "groupLogic">): string {
  const l = label?.trim() || scanSummary(q);
  return l.startsWith("Scan · ") ? l : `Scan · ${l}`;
}

// ── requests ──

/** The names a batch is for: the matches (each once), or everything scanned. */
export function scanAlertSubjects(
  universe: ScanUniverse,
  which: "matches" | "all",
  matches: ScanHit[],
): { names: ScanName[]; pairs: ScanPair[] } {
  const seen = new Set<string>();
  if (universe.pairMode) {
    const src: ScanPair[] = which === "all"
      ? universe.pairs
      : matches.filter((m) => m.ticker && m.ticker2).map((m) => ({ ticker1: m.ticker, ticker2: m.ticker2! }));
    const pairs = src
      .map((p) => ({ ticker1: p.ticker1.trim(), ticker2: p.ticker2.trim() }))
      .filter((p) => {
        const k = `${p.ticker1.toUpperCase()}/${p.ticker2.toUpperCase()}`;
        if (!p.ticker1 || !p.ticker2 || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    return { names: [], pairs };
  }
  const byTicker = new Map(universe.names.map((n) => [n.ticker.toUpperCase(), n]));
  const src: ScanName[] = which === "all"
    ? universe.names
    : matches.map((m) => ({ ...byTicker.get(m.ticker.toUpperCase()), ticker: m.ticker, name: m.name || byTicker.get(m.ticker.toUpperCase())?.name, exchange: m.exchange || undefined, country: m.country || undefined }));
  const names = src
    .map((n) => ({ ...n, ticker: n.ticker.trim() }))
    .filter((n) => {
      const k = n.ticker.toUpperCase();
      if (!n.ticker || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  return { names, pairs: [] };
}

/** The conditions part of a create request: the exact strings the scan sent. */
export function scanAlertConditions(q: ScanQuestion): Pick<ScanAlertInput, "conditions" | "mixedTimeframeParams" | "combinationLogic"> {
  if (q.mixed) {
    return {
      combinationLogic: (q.groupLogic || "AND").toUpperCase(),
      mixedTimeframeParams: {
        timeframe_groups: q.groups.map((g) => ({ timeframe: g.timeframe, combination_logic: (g.logic || "AND").toUpperCase(), conditions: [...g.conditions] })),
        inter_group_logic: (q.groupLogic || "AND").toUpperCase(),
      },
    };
  }
  const logic = (q.combinationLogic || "AND").toUpperCase();
  return { combinationLogic: logic, conditions: { condition_1: { conditions: [...q.conditions], combination_logic: logic } } };
}

/** One create request per stock or pair: the alert's own name is "<prefix> · TICKER" (or "A/B"). */
export function scanAlertRequests(
  q: ScanQuestion,
  universe: ScanUniverse,
  which: "matches" | "all",
  matches: ScanHit[],
  opts: { prefix: string; triggerOnChange: boolean },
): ScanAlertInput[] {
  const cond = scanAlertConditions(q);
  const prefix = opts.prefix.trim() || "Scan";
  const base = { action: "", timeframe: alertTimeframe(q), triggerOnChange: opts.triggerOnChange, ...cond };
  const { names, pairs } = scanAlertSubjects(universe, which, matches);
  if (universe.pairMode) {
    return pairs.map((p) => ({
      ...base,
      name: `${prefix} · ${p.ticker1}/${p.ticker2}`.slice(0, 200),
      stockName: `${p.ticker1}/${p.ticker2}`,
      ticker: p.ticker1,
      ticker1: p.ticker1,
      ticker2: p.ticker2,
      exchange: "",
      country: "",
      ratio: "Yes",
      isRatio: true,
    }));
  }
  return names.map((n) => ({
    ...base,
    name: `${prefix} · ${n.ticker}`.slice(0, 200),
    stockName: n.name?.trim() || n.ticker,
    ticker: n.ticker,
    ticker1: "",
    ticker2: "",
    exchange: n.exchange ?? "",
    country: n.country ?? "",
    ratio: "No",
    isRatio: false,
  }));
}

// ── duplicates ──

/** What a stored alert or a create request looks like to the duplicate check. */
export interface AlertLike {
  ticker?: string;
  ticker1?: string;
  ticker2?: string;
  isRatio?: boolean;
  ratio?: string;
  timeframe?: string;
  combinationLogic?: string;
  conditions?: unknown;
  mixedTimeframeParams?: unknown;
}

const normCondition = (c: string): string => c.replace(/\s+/g, " ").trim();
const condSet = (cs: string[], logic: string | undefined): string => {
  const list = [...new Set(cs.map(normCondition).filter(Boolean))].sort();
  return `${list.length > 1 ? (logic || "AND").toUpperCase() : ""}:${list.join(";")}`;
};

function mixedGroups(m: unknown): { timeframe: string; logic: string; conditions: string[] }[] | null {
  if (!m || typeof m !== "object") return null;
  const o = m as Record<string, any>;
  const gs = o.timeframe_groups ?? o.timeframeGroups;
  if (!Array.isArray(gs) || !gs.length) return null;
  return gs.map((g: any) => ({
    timeframe: normTf(g?.timeframe),
    logic: String(g?.combination_logic ?? g?.combinationLogic ?? "AND"),
    conditions: Array.isArray(g?.conditions) ? g.conditions.map(String) : [],
  }));
}

/** Same stock or pair (in that order: A/B and B/A ask opposite questions), same timeframe, same conditions
 *  (order and spacing aside): the alert would ping alongside one that exists. */
export function alertDuplicateKey(a: AlertLike): string {
  const ratio = !!(a.isRatio || /^yes$/i.test(a.ratio ?? "")) && !!a.ticker2?.trim();
  const subject = ratio
    ? `${(a.ticker1 || a.ticker || "").trim().toUpperCase()}/${a.ticker2!.trim().toUpperCase()}`
    : (a.ticker || a.ticker1 || "").trim().toUpperCase();
  const groups = mixedGroups(a.mixedTimeframeParams);
  let cond: string;
  if (groups) {
    const inter = (a.mixedTimeframeParams as any)?.inter_group_logic ?? (a.mixedTimeframeParams as any)?.interGroupLogic;
    const parts = groups.map((g) => `${g.timeframe}=${condSet(g.conditions, g.logic)}`).sort();
    cond = `M${parts.length > 1 ? String(inter || "AND").toUpperCase() : ""}|${parts.join("|")}`;
  } else {
    cond = `F|${condSet(getConditionStrings(a.conditions), a.combinationLogic)}`;
  }
  return `${subject}|${normTf(a.timeframe)}|${cond}`;
}

// ── the nightly scan alert (Nightly Screens' "alert-scanner") ──

/** What "Save as a nightly scan alert" stores: the scan, and where its names come from. */
export interface ScanAlertSpec {
  v: 1;
  label: string;
  question: ScanQuestion;
  universe:
    | { kind: "symbols"; tickers: string[] }
    | { kind: "pairs"; pairs: ScanPair[] }
    | { kind: "filters"; filters: unknown; portfolioId: string }
    | { kind: "portfolioPairs"; portfolioId: string };
}

/** Filters & portfolio and a portfolio's pairs are read again each night; a pasted list, a viz list (as its
 *  alert symbols today) and a ratio group are kept as they were. */
export function scanAlertSpec(q: ScanQuestion, universe: ScanUniverse, label: string): ScanAlertSpec {
  const s = universe.source;
  const u: ScanAlertSpec["universe"] = universe.pairMode
    ? s.kind === "portfolioPairs" ? { kind: "portfolioPairs", portfolioId: s.portfolioId } : { kind: "pairs", pairs: universe.pairs.map((p) => ({ ...p })) }
    : s.kind === "filters" ? { kind: "filters", filters: s.filters, portfolioId: s.portfolioId } : { kind: "symbols", tickers: universe.names.map((n) => n.ticker) };
  return { v: 1, label, question: q, universe: u };
}

/** Whether a nightly scan alert follows its list or keeps it, in words for the dialog. */
export function scanAlertUniverseNote(universe: ScanUniverse): string {
  switch (universe.source.kind) {
    case "filters": return "It re-reads your filters and list each night, so names that join them are scanned too.";
    case "portfolioPairs": return "It re-reads the list's pairs each night, so pairs added to it are scanned too.";
    case "universe": return "It keeps today's names from the viz list; names that join the list later aren't added.";
    case "group": return "It keeps this ratio group's pairs.";
    default: return "It keeps this list of names.";
  }
}

const TF_ENUM: Record<ScanTf, number> = { "1h": 1, "1d": 2, "1wk": 3, "1mo": 4 };

export interface RunScanDeps {
  runScan: (req: {
    timeframe: number;
    conditions: string[];
    combinationLogic: string;
    tickers: string[];
    pairs?: ScanPair[];
    maxTickers: number;
    lookbackDays: number;
    mixedTimeframeParams?: { timeframeGroups: { timeframe: string; combinationLogic: string; conditions: string[] }[]; interGroupLogic: string };
  }) => Promise<{ data?: ScanHit[] } | { error: string }>;
  /** Filters & portfolio → symbols, read now. */
  filteredSymbols: (filters: unknown, portfolioId: string) => Promise<string[]>;
  /** A portfolio's pairs, read now. */
  portfolioPairs: (portfolioId: string) => Promise<ScanPair[]>;
  isCancelled?: () => boolean;
}

/** As the Scanner's page sends them. */
export const SCAN_BATCH = 200;
export const SCAN_MAX_NAMES = 20000;

/** Re-run a saved scan the way the Scanner's page does (same batches, same request), and say who passes now.
 *  A RunScan error fails the run: an engine that doesn't answer is never "nobody passed". */
export async function runSavedScan(spec: ScanAlertSpec, deps: RunScanDeps): Promise<{ hits: ScanHit[]; scanned: number; stopped: boolean }> {
  const q = spec.question;
  const u = spec.universe;
  let tickers: string[] = [];
  let pairs: ScanPair[] = [];
  if (u.kind === "symbols") tickers = u.tickers;
  else if (u.kind === "filters") tickers = await deps.filteredSymbols(u.filters, u.portfolioId);
  else if (u.kind === "pairs") pairs = u.pairs;
  else pairs = await deps.portfolioPairs(u.portfolioId);
  const pairMode = u.kind === "pairs" || u.kind === "portfolioPairs";
  tickers = tickers.slice(0, SCAN_MAX_NAMES);
  pairs = pairs.slice(0, SCAN_MAX_NAMES);
  const work = pairMode ? pairs.length : tickers.length;
  if (!work) throw new Error(pairMode ? "the scan has no pairs to check" : "the scan has no names to check");
  const mixedTimeframeParams = q.mixed
    ? { timeframeGroups: q.groups.map((g) => ({ timeframe: g.timeframe, combinationLogic: g.logic || "AND", conditions: g.conditions })), interGroupLogic: q.groupLogic || "AND" }
    : undefined;
  const hits: ScanHit[] = [];
  let scanned = 0;
  for (let i = 0; i < work; i += SCAN_BATCH) {
    if (deps.isCancelled?.()) return { hits, scanned, stopped: true };
    const res = await deps.runScan({
      timeframe: TF_ENUM[q.timeframe] ?? 2,
      conditions: q.mixed ? [] : q.conditions,
      combinationLogic: q.combinationLogic || "AND",
      tickers: pairMode ? [] : tickers.slice(i, i + SCAN_BATCH),
      pairs: pairMode ? pairs.slice(i, i + SCAN_BATCH) : undefined,
      maxTickers: SCAN_BATCH,
      lookbackDays: q.lookbackDays,
      mixedTimeframeParams,
    });
    if ("error" in res) throw new Error(`the alert engine's scan failed: ${res.error}`);
    hits.push(...(res.data ?? []));
    scanned = Math.min(work, i + SCAN_BATCH);
  }
  return { hits, scanned, stopped: false };
}

/** A hit's subject: the ticker, or "A/B". */
export const hitSubject = (h: ScanHit): string => (h.isRatio || h.ticker2 ? `${h.ticker}/${h.ticker2}` : h.ticker);
