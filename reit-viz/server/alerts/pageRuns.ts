// Page runs (docs/mcp-full-app-plan.md B6): a page outside Research that computes in the browser, run in this worker
// on the page's own code, as ./research.ts runs a Research page's optimizer. Reached through a try (./tryRun.ts): one
// at a time, never beside a nightly run, nothing stored. Their ids start "research-" too, so none can be saved as a
// Nightly Screen (server/alerts/index.ts).
import type { ResearchRun } from "./research";

const upper = (t: unknown) => String(t ?? "").trim().toUpperCase();
const six = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toPrecision(6) : null);

/** What a connector asks Pair Rank for: the page's own settings, by name. Anything left out is the page's default. */
export interface PairRankAsk {
  /** A preset of the page (lib/pairRankPresets), which also sets its neutral band, confidence floor and basis. */
  presetId?: string;
  /** In place of a preset, a composite of the page's built-in judges. */
  judges?: Array<{ id: string; weight?: number; sign?: 1 | -1; params?: Record<string, number> }>;
  aggregation?: "mean" | "copeland" | "bt";
  freq?: "hourly" | "daily" | "weekly" | "monthly";
  basis?: string;
  basisMode?: "auto" | "ratio" | "spread";
  minBars?: number;
  tau?: number;
  confMin?: number;
  partial?: boolean;
  /** One verdict a bar size, combined top-down (the page's ladder mode). */
  ladder?: { rungs: Array<"hourly" | "daily" | "weekly" | "monthly">; rule?: "ladder" | "confluence" | "stack" };
  /** Only pairs that share a classification value (the page's "within" pairing). */
  within?: { level: string; minGroup?: number };
}

// ── Pair Rank (/pair-rank), Rank: lib/pairRankAlert runPairRankOrder, the page's run (closes → panel → pairwise
// verdicts → the person's saved overrides → aggregate → order), on the page's settings worked out by
// lib/pairRankSettings as the page works them out, and the page's derived numbers for each name. spec:
// { legs: tickers, cfg: PairRankAsk, calls }.
const pairRank: ResearchRun = async (spec) => {
  const [S, A, R, pipe, { computeClassTaxonomy }, { classifiedMetas }] = await Promise.all([
    import("@/lib/pairRankSettings"), import("@/lib/pairRankAlert"), import("@/lib/pairRank"), import("@/lib/pairRankPipe"), import("@/lib/classTaxonomy"), import("./adapters"),
  ]);
  const ask: PairRankAsk = spec.cfg ?? {};
  let cfg = { ...S.PAIR_RANK_DEFAULTS };
  if (ask.judges?.length) {
    const customSpecs = ask.judges.map((j) => {
      const def = R.getJudge(j.id);
      if (!def) throw new Error(`no judge "${j.id}": the page's judges are ${R.JUDGES.map((d) => `${d.id} (${d.label})`).join(", ")}`);
      const bad = Object.keys(j.params ?? {}).filter((k) => !(k in def.defaults));
      if (bad.length) throw new Error(`judge ${j.id} has no setting ${bad.join(", ")}: its settings are ${Object.entries(def.defaults).map(([k, v]) => `${k} (${v})`).join(", ") || "none"}`);
      return { ...S.addedJudge(j.id, def), weight: j.weight ?? 1, sign: j.sign ?? 1, ...(j.params && Object.keys(j.params).length ? { params: { ...j.params } } : {}) };
    });
    cfg = { ...cfg, presetId: "custom", customSpecs };
  } else if (ask.presetId) {
    const patch = S.presetPatch(cfg, ask.presetId);
    if (!patch) throw new Error(`no preset "${ask.presetId}": the page's presets are ${R.JUDGE_PRESETS.map((p) => p.id).join(", ")}`);
    cfg = { ...cfg, ...patch };
  }
  // What was asked, over the preset's suggestions (as the page's controls change them after a preset is picked).
  for (const k of ["aggregation", "freq", "basis", "basisMode", "minBars", "tau", "confMin", "partial"] as const) if (ask[k] !== undefined) (cfg as any)[k] = ask[k];
  if (ask.ladder) cfg = { ...cfg, mode: "ladder", ladder: { rungs: ask.ladder.rungs, rule: ask.ladder.rule ?? "ladder" } };
  if (ask.within) cfg = { ...cfg, pairing: { mode: "within", level: ask.within.level, minGroup: ask.within.minGroup ?? 2 } };

  // The workbook's names with their reclassifications, as the page reads them in Workbook mode.
  const metas = await classifiedMetas();
  const metaOf = new Map(metas.map((m: any) => [upper(m.ticker), m]));
  const pairing = S.pairingOf(cfg, computeClassTaxonomy(metas));
  const within = pairing.mode === "within";
  const level = pairing.mode === "within" ? pairing.level : null;
  const groupOf = (t: string) => (level ? String(metaOf.get(t)?.[level] ?? "") : "");
  const legsAll = [...new Set((spec.legs as unknown[]).map(upper).filter(Boolean))];
  const scope = S.scopeOf(legsAll, pairing, groupOf);
  if (!S.canRunOf(cfg, scope, within)) {
    throw new Error(cfg.mode === "ladder" && !S.ladderOf(cfg) ? "a ladder needs two bar sizes or more"
      : within ? `no ${level} group has ${pairing.mode === "within" ? pairing.minGroup : 2} or more of these names` : "Pair Rank needs at least 3 names");
  }
  const { rawSpecs, presetLabel } = S.presetSpecs(cfg);
  const basisMode = S.basisModeOf(cfg);
  // The page's activeSpecs: builder judges re-derive their series for the run's basis.
  const specs = pipe.resolvePipeSpecs(rawSpecs, cfg.basis, basisMode);
  const priceOnly = scope.legs.filter((t) => !metaOf.has(t));
  const gate = priceOnly.length ? S.priceGateOf(specs, cfg.basis) : null;
  if (gate) throw new Error(`${gate} (${priceOnly.length} of the names aren't workbook names)`);
  const runCfg = S.runCfgOf(cfg, within);
  const groups = within && scope.partition ? scope.partition.groups.map((g) => ({ label: g.label, legs: g.idx.map((i) => scope.legs[i]) })) : undefined;
  const calls = Math.max(0, Math.min(200, Number(spec.calls) || 0));
  const r = await A.runPairRankOrder(scope.legs, runCfg, specs, within ? pairing : undefined, groups, { detail: true, calls });
  const extra = S.judgeExtras(specs);
  const d = r.detail!;
  return {
    presetLabel,
    judges: specs.map((s) => ({ id: s.id, label: R.getJudge(s.id, extra)?.label ?? s.id, weight: s.weight, sign: s.sign, ...(s.params ? { params: s.params } : {}), ...(s.series ? { series: s.series } : {}) })),
    settings: { ...runCfg, ...(within ? { within: { level, minGroup: pairing.mode === "within" ? pairing.minGroup : 2 } } : {}) },
    asked: legsAll.length, ranked: d.rows.length, lastDate: r.lastDate, dropped: r.dropped,
    leftOut: within ? S.skippedOf(legsAll, scope.legs, groupOf, true) : null,
    ...(r.rungCount ? { rungCount: r.rungCount } : {}),
    rows: d.rows.map((x) => ({ ...x, score: six(x.score), margin: six(x.margin), agree: six(x.agree), ...(r.aligned?.[x.t] !== undefined ? { aligned: six(r.aligned[x.t]) } : {}) })),
    calls: d.calls.map((c) => ({ ...c, s: six(c.s) })),
    groups: d.groups?.map((g) => ({ ...g, consistency: six(g.consistency) })) ?? null,
    consistency: six(d.consistency), decidedPairs: d.decidedPairs, neutralPairs: d.neutralPairs,
  };
};

export const PAGE_RUNS: Record<string, ResearchRun> = {
  "research-pair-rank": pairRank,
};
