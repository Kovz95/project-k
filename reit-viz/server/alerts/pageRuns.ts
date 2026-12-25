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

// ── Pair Rank (/pair-rank): the page's settings worked out by lib/pairRankSettings as the page works them out, from
// what was asked over the page's defaults, with the workbook's classification (and its reclassifications) for the
// within-group scope. Both runs below start here.
async function pairRankSetup(spec: Record<string, any>) {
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
  const tax = computeClassTaxonomy(metas);
  const pairing = S.pairingOf(cfg, tax);
  const within = pairing.mode === "within";
  const level = pairing.mode === "within" ? pairing.level : null;
  const minGroup = pairing.mode === "within" ? pairing.minGroup : 2;
  const groupOf = (t: string) => (level ? String(metaOf.get(t)?.[level] ?? "") : "");
  const legsAll = [...new Set((spec.legs as unknown[]).map(upper).filter(Boolean))];
  const scope = S.scopeOf(legsAll, pairing, groupOf);
  if (!S.canRunOf(cfg, scope, within)) {
    throw new Error(cfg.mode === "ladder" && !S.ladderOf(cfg) ? "a ladder needs two bar sizes or more"
      : within ? `no ${level} group has ${minGroup} or more of these names` : "Pair Rank needs at least 3 names");
  }
  const { rawSpecs, presetLabel } = S.presetSpecs(cfg);
  const basisMode = S.basisModeOf(cfg);
  // The page's activeSpecs: builder judges re-derive their series for the run's basis.
  const specs = pipe.resolvePipeSpecs(rawSpecs, cfg.basis, basisMode);
  const priceOnly = scope.legs.filter((t) => !metaOf.has(t));
  const gate = priceOnly.length ? S.priceGateOf(specs, cfg.basis) : null;
  if (gate) throw new Error(`${gate} (${priceOnly.length} of the names aren't workbook names)`);
  const runCfg = S.runCfgOf(cfg, within);
  const extra = S.judgeExtras(specs);
  const judges = specs.map((s) => ({ id: s.id, label: R.getJudge(s.id, extra)?.label ?? s.id, weight: s.weight, sign: s.sign, ...(s.params ? { params: s.params } : {}), ...(s.series ? { series: s.series } : {}) }));
  const settings = { ...runCfg, ...(within ? { within: { level, minGroup } } : {}) };
  return { S, A, R, cfg, pairing, within, level, minGroup, levelLabel: level ? tax.label(level as any) : "", groupOf, legsAll, scope, presetLabel, basisMode, specs, runCfg, judges, settings };
}

// ── Pair Rank, Rank: lib/pairRankAlert runPairRankOrder, the page's run (closes → panel → pairwise verdicts → the
// person's saved overrides → aggregate → order), and the page's derived numbers for each name.
// spec: { legs: tickers, cfg: PairRankAsk, calls }.
const pairRank: ResearchRun = async (spec) => {
  const { S, A, pairing, within, groupOf, legsAll, scope, presetLabel, specs, runCfg, judges, settings } = await pairRankSetup(spec);
  const groups = within && scope.partition ? scope.partition.groups.map((g) => ({ label: g.label, legs: g.idx.map((i) => scope.legs[i]) })) : undefined;
  const calls = Math.max(0, Math.min(200, Number(spec.calls) || 0));
  const r = await A.runPairRankOrder(scope.legs, runCfg, specs, within ? pairing : undefined, groups, { detail: true, calls });
  const d = r.detail!;
  return {
    presetLabel, judges, settings,
    asked: legsAll.length, ranked: d.rows.length, lastDate: r.lastDate, dropped: r.dropped,
    leftOut: within ? S.skippedOf(legsAll, scope.legs, groupOf, true) : null,
    ...(r.rungCount ? { rungCount: r.rungCount } : {}),
    rows: d.rows.map((x) => ({ ...x, score: six(x.score), margin: six(x.margin), agree: six(x.agree), ...(r.aligned?.[x.t] !== undefined ? { aligned: six(r.aligned[x.t]) } : {}) })),
    calls: d.calls.map((c) => ({ ...c, s: six(c.s) })),
    groups: d.groups?.map((g) => ({ ...g, consistency: six(g.consistency) })) ?? null,
    consistency: six(d.consistency), decidedPairs: d.decidedPairs, neutralPairs: d.neutralPairs,
  };
};

// ── Pair Rank, Validate (one bar size): lib/pairRankValidate, the page's walk-forward. Each rebalance date's verdicts
// are scored on the bars up to it, ranked, and held to the returns that followed: the rank correlation and the
// top-minus-bottom quintile spread at two horizons, the pair book, each member alone and the fitted weights. The page
// scores the dates on its workers in slices; here each group is one job in this thread (the same numbers: the
// slices are merged by date). spec: { legs, cfg: PairRankAsk, years, allPresets }.
const pairRankValidate: ResearchRun = async (spec) => {
  const { A, R, cfg, within, minGroup, levelLabel, groupOf, legsAll, scope, presetLabel, basisMode, specs, judges, settings } = await pairRankSetup(spec);
  const [V, { loadPairSeries, hourlyBasisOk, HOURLY_BASIS_NOTE }] = await Promise.all([import("@/lib/pairRankValidate"), import("@/lib/pairRankSeries")]);
  if (cfg.mode === "ladder") throw new Error("the ladder's validation isn't in the connector yet: validate one bar size (frequency)");
  const useLegs = scope.legs;
  if (useLegs.length < 5) throw new Error("Need at least 5 legs to validate.");
  if (cfg.freq === "hourly" && !hourlyBasisOk(cfg.basis)) throw new Error(HOURLY_BASIS_NOTE);
  const years = Math.max(1, Math.min(20, Number(spec.years) || 5));
  const load = async (legs: string[], basis: string, mode: "ratio" | "spread") => {
    const got: (Array<{ time: string; value: number }> | null)[] = new Array(legs.length).fill(null);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(6, legs.length) }, async () => {
      while (next < legs.length) { const i = next++; try { got[i] = await loadPairSeries(legs[i], basis, mode, cfg.freq); } catch { /* skip leg */ } }
    }));
    const m = new Map<string, Array<{ time: string; value: number }>>();
    legs.forEach((leg, i) => { if (got[i]) m.set(leg, got[i]!); });
    return m;
  };
  const closes = await load(useLegs, cfg.basis, basisMode === "spread" ? "spread" : "ratio");
  const extraCloses = await A.loadJudgeSeries(useLegs, specs, cfg.basis);
  const { usable, valGroups } = V.validationScope(useLegs, closes, cfg, within ? { groupOf, minGroup, levelLabel } : null);
  const panel = R.buildPanel(usable, closes, basisMode !== "spread");
  const extraFull = extraCloses.size ? R.extraPanelsFor(usable, panel.dates, extraCloses) : null;
  // Forward returns are always PRICE returns: on a multiple basis the price series, on the multiple's date axis.
  const returnSeries = cfg.basis !== "close" ? R.alignPanelTo(panel.dates, R.buildPanel(usable, await load(usable, "close", "ratio"))) : panel.series;
  const endIdxs = V.validationDates(panel, cfg, years);
  const effConfMin = (await import("@/lib/pairRankSettings")).confMinOf(cfg, within);
  const sets = V.validationSets(cfg, !!spec.allPresets, within, presetLabel, specs, effConfMin);
  const combineCfg = (await import("@/lib/pairRankSettings")).combineOf(cfg);
  const entries = sets.map((set) => {
    const t0 = Date.now();
    const extra = V.judgeExtrasIfNeeded(set.specs);
    const outs = V.validationJobs(valGroups, endIdxs, 1).map((job) => ({ gi: job.gi, r: R.scorePairsAtDates(V.validationPayload(panel, extraFull, job, set, cfg, combineCfg), extra) }));
    return V.validationEntry({ set, outs, valGroups, usable, within, levelLabel, panel, returnSeries, cfg, combineCfg, ms: Date.now() - t0 });
  });
  const cal = R.freqCal(cfg.freq);
  const h = (k: number) => R.horizonLabel(cal.horizons[k], cfg.freq);
  const wfOf = (wf: { summaries: any[] }) => wf.summaries.map((m, k) => ({
    horizon: h(k), periods: m.periods, meanIc: six(m.meanIc), icT: six(m.icT), hitRate: six(m.hitRate), meanSpread: six(m.meanSpread), annSpread: six(m.annSpread), spreadHit: six(m.spreadHit),
  }));
  const stat = (x: any) => ({ mean: six(x.mean), t: six(x.t), tNW: six(x.tNW), hit: six(x.hit), periods: x.periods });
  return {
    presetLabel, judges, settings, years, asked: legsAll.length, validated: usable.length, dropped: useLegs.filter((t) => !usable.includes(t)),
    leftOut: within ? (await import("@/lib/pairRankSettings")).skippedOf(legsAll, scope.legs, groupOf, true) : null,
    groups: within ? valGroups.map((g) => ({ label: g.label, size: g.idx.length })) : null,
    dates: { count: endIdxs.length, first: panel.dates[endIdxs[0] - 1], last: panel.dates[endIdxs[endIdxs.length - 1] - 1], every: cal.rebalanceLabel },
    horizons: cal.horizons.map((_, k) => h(k)),
    best: entries.length ? V.bestEntry(entries) : null,
    entries: entries.map((e) => ({
      label: e.label, presetId: e.presetId, tau: e.tau, confMin: e.confMin, aggregation: e.aggregation, names: e.n, ms: e.ms,
      ranking: wfOf(e.wf),
      pairBook: {
        topKs: e.pw.topKs, nameCap: e.pw.nameCap, meanDecided: six(e.pw.meanDecided), meanExcessShare: six(e.pw.meanExcessShare),
        horizons: e.pw.summaries.map((m, k) => ({ horizon: h(k), ic: Object.fromEntries(Object.entries(m.ic).map(([sig, x]) => [sig, stat(x)])), top: Object.fromEntries(Object.entries(m.top).map(([sig, xs]) => [sig, (xs as any[]).map((x) => ({ k: x.k, ...stat(x), ann: six(x.ann) }))])) })),
      },
      ...(e.byJudge ? { members: e.byJudge.map((m) => ({ label: m.label, series: m.series, weight: m.weight, sign: m.sign, ranking: wfOf(m.wf) })) } : {}),
      ...(e.fit ? { fit: { weights: e.fit.weights.map(six), signs: e.fit.signs, members: e.fit.voterIdx.map((k) => e.fit!.specs[k].id), oosIc: six(e.fit.oosIc), oosT: six(e.fit.oosT), oosPeriods: e.fit.oosPeriods, inIc: six(e.fit.inIc) } } : {}),
    })),
  };
};

export const PAGE_RUNS: Record<string, ResearchRun> = {
  "research-pair-rank": pairRank,
  "research-pair-rank-validate": pairRankValidate,
};
