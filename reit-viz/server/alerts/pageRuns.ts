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
  /** In place of a preset, a composite saved on the page, as its Load sets it (lib/pairRankComposites compositePatch). */
  composite?: { specs: import("@/lib/pairRank").JudgeSpec[]; combine?: import("@/lib/pairRank").CombineCfg };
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
// within-group scope. Both runs below start here, and so does its nightly screen (./pageScreenSpecs.ts).
export async function pairRankSetup(spec: Record<string, any>) {
  const [S, A, R, pipe, { computeClassTaxonomy }, { classifiedMetas }] = await Promise.all([
    import("@/lib/pairRankSettings"), import("@/lib/pairRankAlert"), import("@/lib/pairRank"), import("@/lib/pairRankPipe"), import("@/lib/classTaxonomy"), import("./adapters"),
  ]);
  const ask: PairRankAsk = spec.cfg ?? {};
  let cfg = { ...S.PAIR_RANK_DEFAULTS };
  if (ask.judges?.length) {
    cfg = { ...cfg, presetId: "custom", customSpecs: S.askedJudges(ask.judges) };
  } else if (ask.composite?.specs?.length) {
    cfg = { ...cfg, ...S.compositePatch(ask.composite) };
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

// ── Correlation (/correlation) ──────────────────────────────────────────────
// The page's tabs on its own code (lib/correlationEngine, lib/hrp, lib/correlationDislocationScan) with its settings
// and run rules (lib/correlationRuns). A leg or a member is a spec as the page writes one: TICKER (its close),
// TICKER:metric, MACRO:id. A basket leg isn't taken: the page builds its close from the basket's members.
const noBasket = (specs: string[]) => {
  const b = specs.find((s) => /^BASKET/i.test(s));
  if (b) throw new Error(`a basket leg (${b}) isn't taken here: give its members, or a ticker`);
};
const legSpec = (s: string) => {
  const t = String(s ?? "").trim();
  if (!t) return t;
  if (/^MACRO:/i.test(t)) return `MACRO:${t.slice(6)}`;
  const i = t.indexOf(":");
  return i < 0 ? `${t.toUpperCase()}:close` : `${t.slice(0, i).toUpperCase()}:${t.slice(i + 1)}`;
};
const rho = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? +v.toFixed(4) : null);

// Pairwise: lib/correlationEngine fetchPairwiseCorrelation, as the Pairwise tab asks it (its window, mode, bars, lag,
// sample and custom window), and the TF Divergence pane's four timeframes at the same window when asked.
// spec: { a, b, mode, window, freq, lag, sample, extraWindow, timeframes }.
const correlationPair: ResearchRun = async (spec) => {
  const [E, C, { lookbackStart }] = await Promise.all([import("@/lib/correlationEngine"), import("@/lib/correlationRuns"), import("@/lib/macroSensEngine")]);
  const D = C.PAIRWISE_DEFAULTS;
  const a = legSpec(spec.a), b = legSpec(spec.b);
  if (!a || !b) throw new Error("give two legs");
  noBasket([a, b]);
  const mode = spec.mode ?? D.mode;
  if (!C.CORR_MODES.includes(mode)) throw new Error(`no mode "${mode}": the page's modes are ${C.CORR_MODES.join(", ")}`);
  const window = Math.max(5, Math.min(2520, Math.round(Number(spec.window) || D.window)));
  const freq = spec.freq ?? D.freq;
  const lagBars = C.clampPairLag(spec.lag ?? D.lag);
  const sample = spec.sample ?? D.sample;
  if (!C.CORR_SAMPLES.some((x) => x.key === sample)) throw new Error(`no sample "${sample}": ${C.CORR_SAMPLES.map((x) => x.key).join(", ")}`);
  const startDate = lookbackStart(sample);
  const extra = Number(spec.extraWindow) || 0;
  const extraWindows = extra && C.customWindowOk(extra) ? [extra] : [];
  const opts = { lagBars, startDate };
  const r = await E.fetchPairwiseCorrelation(a, b, window, mode, { ...opts, extraWindows, freq });
  if (r.error) throw new Error(r.error);
  const tfs = spec.timeframes ? await Promise.all(C.TF_DIVERGENCE.map(async (tf) => {
    try {
      const x = await E.fetchPairwiseCorrelation(a, b, window, mode, { ...opts, freq: tf.key });
      return { timeframe: tf.key, ...(x.error ? { error: x.error } : { correlation: rho(x.summary.correlation), observations: x.summary.observations, rolling: rho(x.rolling.at(-1)?.value), since: x.rolling.at(-1)?.time ?? null }) };
    } catch (e: any) { return { timeframe: tf.key, error: String(e?.message ?? e) }; }
  })) : null;
  const roll = r.rolling.map((p) => p.value).filter((v) => Number.isFinite(v));
  const last = roll.at(-1);
  const below = last === undefined ? null : roll.filter((v) => v < last).length / roll.length;
  const lags = [...r.crossCorrelation].filter((x) => Number.isFinite(x.value)).sort((x, y) => Math.abs(y.value) - Math.abs(x.value));
  const monthEnds: { time: string; value: number }[] = [];
  for (const p of r.rolling) { const m = p.time.slice(0, 7); if (monthEnds.at(-1)?.time.slice(0, 7) === m) monthEnds[monthEnds.length - 1] = p; else monthEnds.push(p); }
  return {
    a, b, mode, window, freq, lag: lagBars, sample, ...(startDate ? { since: startDate } : {}),
    summary: Object.fromEntries(Object.entries(r.summary).map(([k, v]) => [k, typeof v === "number" ? six(v) : v])),
    rolling: last === undefined ? null : {
      last: rho(last), at: r.rolling.at(-1)!.time, min: rho(Math.min(...roll)), max: rho(Math.max(...roll)), share_below: below === null ? null : +below.toFixed(3), points: roll.length,
      month_ends: monthEnds.slice(-24).map((p) => ({ month: p.time.slice(0, 7), value: rho(p.value) })),
    },
    rollingBeta: r.rollingBeta.length ? { last: six(r.rollingBeta.at(-1)!.value), at: r.rollingBeta.at(-1)!.time } : null,
    ...(extraWindows.length ? { extraWindow: { window: extra, last: rho(r.multiWindowRolling[extra]?.at(-1)?.value) } } : {}),
    lags: lags.slice(0, 5).map((x) => ({ lag: x.lag, correlation: rho(x.value) })),
    autocorrelation: { a: r.acfA.slice(0, 5).map((x) => ({ lag: x.lag, value: rho(x.value) })), b: r.acfB.slice(0, 5).map((x) => ({ lag: x.lag, value: rho(x.value) })) },
    diagnostics: {
      stationaryA: { ...r.diagnostics.adfA, stat: six(r.diagnostics.adfA.stat), pValue: six(r.diagnostics.adfA.pValue) },
      stationaryB: { ...r.diagnostics.adfB, stat: six(r.diagnostics.adfB.stat), pValue: six(r.diagnostics.adfB.pValue) },
      cointegration: r.diagnostics.cointegration ? { ...r.diagnostics.cointegration, stat: six(r.diagnostics.cointegration.stat), pValue: six(r.diagnostics.cointegration.pValue) } : null,
      fisherCI: { lower: rho(r.diagnostics.fisherCI.lower), upper: rho(r.diagnostics.fisherCI.upper) },
    },
    ...(tfs ? { timeframes: tfs } : {}),
  };
};

// Matrix: the Matrix tab's two paths by the page's rule (lib/correlationRuns isGroupMatrixRun): a small daily
// workbook matrix (fetchMatrixCorrelation), else the group run (fetchGroupMatrix, its lookback in its own bars);
// then the clusters and HRP weights (lib/hrp hrpCluster on the vols of the matrix's bars), as its panel computes
// them. spec: { specs, mode, window, freq, lag, clusters }.
const correlationMatrix: ResearchRun = async (spec) => {
  const [E, C, { hrpCluster }, { resolveSeriesDataStatic }, { getTickers }] = await Promise.all([
    import("@/lib/correlationEngine"), import("@/lib/correlationRuns"), import("@/lib/hrp"), import("@/lib/macroStatic"), import("@/lib/dataService"),
  ]);
  const D = C.MATRIX_DEFAULTS;
  const specs = [...new Set((spec.specs as string[]).map(legSpec).filter(Boolean))];
  if (specs.length < 2) throw new Error("a matrix needs two series or more");
  noBasket(specs);
  const mode = spec.mode ?? D.mode;
  if (!C.CORR_MODES.includes(mode)) throw new Error(`no mode "${mode}": the page's modes are ${C.CORR_MODES.join(", ")}`);
  const windowEff = C.matrixCustomWindow(String(spec.window ?? D.window));
  const freq: "daily" | "weekly" | "monthly" = spec.freq ?? D.freq;
  const lagBars = C.clampMatrixLag(spec.lag ?? D.lag);
  const k = Math.max(2, Math.min(20, Math.round(Number(spec.clusters) || D.clusters)));
  const workbook = new Set((await getTickers()).map((t: any) => String(t.ticker).toUpperCase()));
  const isPriceSpec = (s: string) => !s.startsWith("MACRO:") && !/^BASKET/i.test(s) && !workbook.has(s.split(":")[0].toUpperCase());
  const group = C.isGroupMatrixRun(specs, freq, isPriceSpec);
  let labels: string[], rows: number[][], observations: number | null = null, dateRange: { from: string; to: string } | null = null;
  let extra: Record<string, unknown> = {};
  if (!group) {
    const m = await E.fetchMatrixCorrelation(specs, mode, windowEff, { transform: null, lagBars });
    labels = m.labels; rows = m.matrix.map((r) => r.map((v) => (Number.isFinite(v) ? v : 0))); observations = m.observations; dateRange = m.dateRange;
  } else {
    const { ids, given } = await C.groupMatrixInputs(specs, isPriceSpec, (s) => resolveSeriesDataStatic(s).catch(() => []));
    const g = await E.fetchGroupMatrix(ids, given, specs, mode, C.matrixWindowBars(freq, windowEff), { transform: null, lagBars, freq });
    labels = g.labels; rows = C.matrixRows(g.flat, g.labels.length);
    extra = {
      averageCorrelation: rho(g.avgAll), tooShort: g.tooShort, missing: g.missing, stale: g.stale,
      highest: g.topPositive.slice(0, 10).map((p) => ({ a: g.labels[p.a], b: g.labels[p.b], rho: rho(p.rho), observations: p.n })),
      lowest: g.topNegative.slice(0, 10).map((p) => ({ a: g.labels[p.a], b: g.labels[p.b], rho: rho(p.rho), observations: p.n })),
      byName: g.labels.map((l, i) => ({ label: l, averageCorrelation: rho(g.avg[i]) })),
    };
  }
  const N = labels.length;
  if (!group) {
    const pairs: { a: string; b: string; rho: number }[] = [];
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) pairs.push({ a: labels[i], b: labels[j], rho: rows[i][j] });
    pairs.sort((x, y) => y.rho - x.rho);
    extra = {
      highest: pairs.slice(0, 10).map((p) => ({ ...p, rho: rho(p.rho) })), lowest: pairs.slice(-10).reverse().map((p) => ({ ...p, rho: rho(p.rho) })),
      byName: labels.map((l, i) => ({ label: l, averageCorrelation: N > 1 ? rho(rows[i].reduce((s, v, j) => (j === i ? s : s + v), 0) / (N - 1)) : null })),
    };
  }
  let clusters: unknown = null;
  if (N >= 2 && N <= C.CLUSTER_NAMES) {
    const vols = await C.hrpVols(labels, freq);
    const h = hrpCluster(rows, vols, k);
    clusters = h.clusters.map((cl, ci) => ({ cluster: ci + 1, members: cl.map((i) => ({ label: labels[i], hrpWeight: six(h.weights[i]), vol: six(vols[i]) })) }));
  }
  return {
    path: group ? "group" : "matrix", mode, window: group ? C.matrixWindowBars(freq, windowEff) : Number(windowEff), windowDays: Number(windowEff), freq, lag: lagBars,
    names: N, ...(observations !== null ? { observations } : {}), ...(dateRange ? { dateRange } : {}),
    ...(N <= 40 ? { labels, matrix: rows.map((r) => r.map((v) => +v.toFixed(3))) } : {}),
    ...extra, clusters, ...(N > C.CLUSTER_NAMES ? { clustersNote: `clusters and HRP weights work up to ${C.CLUSTER_NAMES} names` } : {}),
  };
};

// Dislocations: the tab's scan by the page's rule (lib/correlationRuns isGroupDislocRun): runDislocationScan, or
// past 8,000 pairs or with a name off the workbook the group run, as the nightly screen walks it (./adapters
// groupDislocationScan, no Web Workers). spec: { names: [{ ticker, inWorkbook, subindustry }], mode, window, zTh,
// anchorTh, minBase, base, top }.
const correlationDislocation: ResearchRun = async (spec) => {
  const [C, eng, { groupDislocationScan }] = await Promise.all([import("@/lib/correlationRuns"), import("@/lib/correlationDislocationScan"), import("./adapters")]);
  const D = C.DISLOC_DEFAULTS;
  const names = spec.names as Array<{ ticker: string; inWorkbook: boolean; subindustry?: string }>;
  if (!names || names.length < 2) throw new Error("Need at least 2 tickers in scope.");
  const mode = spec.mode ?? D.mode;
  if (!C.DISLOC_MODES.includes(mode)) throw new Error(`no mode "${mode}": the page's modes are ${C.DISLOC_MODES.join(", ")}`);
  const params = C.dislocParams({ mode, window: String(spec.window ?? D.window), zTh: String(spec.zTh ?? D.zTh), anchorTh: String(spec.anchorTh ?? D.anchorTh), minBase: String(spec.minBase ?? D.minBase), base: spec.base === "weekly" ? "weekly" : D.base });
  const group = C.isGroupDislocRun(names.length, names.some((m) => !m.inWorkbook));
  const top = Math.max(1, Math.min(200, Number(spec.top) || 50));
  const res: any = group
    ? await groupDislocationScan({ ...params, names: names.map((m) => ({ label: m.ticker, inWorkbook: m.inWorkbook, subindustry: m.subindustry })) })
    : await eng.runDislocationScan({ ...params, tickers: names.map((m) => m.ticker), tickerMeta: names.map((m) => ({ ticker: m.ticker, subindustry: m.subindustry })) });
  const byRank = (x: { rank: number }, y: { rank: number }) => x.rank - y.rank;
  const rows = [...(res.rows ?? [])].sort(byRank);
  const idio = [...(res.idioRows ?? [])].sort(byRank);
  return {
    path: group ? "group" : "scan", settings: params, names: names.length,
    ...(group ? {} : { totalPairs: res.totalPairs, scannedPairs: res.scannedPairs, skipped: res.skipped }),
    found: mode === "idio" ? idio.length : rows.length,
    rows: rows.slice(0, top).map((r: any) => ({
      rank: r.rank, a: r.a, b: r.b, kind: r.kind, worstTF: r.worstTF, anchorTF: r.anchorTF, zGap: six(r.zGap), normalCorrelation: rho(r.histCorr),
      timeframes: Object.fromEntries(Object.entries(r.tf ?? {}).map(([tf, x]: [string, any]) => [tf, { now: rho(x.last), mean: rho(x.mean), z: six(x.z), percentile: six(x.pct) }])),
      corrDelta: rho(r.corrDelta), spreadZ: six(r.spreadZ), spreadHalfLife: six(r.spreadHalfLife), spreadMeanReverts: r.spreadMR,
      legZA: six(r.legZA), legZB: six(r.legZB), spreadReturn: six(r.spreadRet), leader: r.leader, laggard: r.laggard, suggestion: r.suggestion, score: six(r.score),
    })),
    idioRows: idio.slice(0, top).map((r: any) => ({
      rank: r.rank, ticker: r.ticker, group: r.group, peers: r.peers, normalPeerCorrelation: rho(r.histAvgCorr), peerCorrelationNow: rho(r.curAvgCorr),
      z: six(r.z), percentile: six(r.pct), relativeReturn: six(r.relRet), side: r.side, score: six(r.score),
    })),
  };
};

// ── Analogs (/analogs) ──────────────────────────────────────────────────────
// The page's run on its own code (lib/analogsRun: the bars cut at the as-of date, a pair's ratio, finished weeks or
// months, the macro and metric readings, the outcome, the benchmark, the regime split; lib/analogEngine runAnalogs).
// spec: { ticker, pairB, freq, asOf, bench, conditions: [{ measure, params, mode, width, lo, hi, direction }],
// regime: { series, mode, months, level } | null (null = off; absent = the page's), outcome, outcomeChange }.
const ANALOG_MODES = ["near", "nearPct", "percentile", "decile", "range", "exact"];
/** What Analogs reads of a run's subject and conditions, each as the page's controls take it (a condition at the
 *  measure's defaults, fitted to the bars). The page's run and its nightly screen (./pageScreenSpecs.ts) read them here. */
export async function analogsAsked(spec: Record<string, any>) {
  const [C, M] = await Promise.all([import("@/lib/analogsRun"), import("@/lib/analogMeasures")]);
  const freq: "daily" | "weekly" | "monthly" = spec.freq ?? "daily";
  if (!["daily", "weekly", "monthly"].includes(freq)) throw new Error(`no bar size "${freq}": daily, weekly or monthly`);
  const D = C.defaultAnalogConfig();
  const ticker = String(spec.ticker ?? "").trim().toUpperCase();
  if (!ticker) throw new Error("give a ticker");
  const pairB = String(spec.pairB ?? "").trim().toUpperCase();
  const measureList = () => M.MEASURES.filter((m) => !m.external || m.id === "macro" || m.id === "metric")
    .map((m) => `${m.id}(${m.params.map((p) => `${p.key}=${p.def}`).join(", ")})`).join(", ");
  const conditions: import("@/lib/analogEngine").AnalogCondition[] = Array.isArray(spec.conditions) && spec.conditions.length
    ? spec.conditions.map((c: any) => {
      const m = M.MEASURE_BY_ID.get(String(c.measure));
      if (!m) throw new Error(`no measure "${c.measure}": the page's are ${measureList()}`);
      const mode = c.mode ?? m.mode;
      if (m.kind === "state" ? mode !== "state" : !ANALOG_MODES.includes(mode)) {
        throw new Error(m.kind === "state" ? `${m.id} is a state: it matches days in the same state as today (mode "state")` : `no mode "${mode}" for ${m.id}: ${ANALOG_MODES.join(", ")}`);
      }
      if (mode === "range" && !(Number.isFinite(c.lo) || Number.isFinite(c.hi))) throw new Error(`${m.id}: a range needs lo or hi`);
      const known = new Set([...m.params.map((p) => p.key), "tf", "tfAt"]);
      const bad = Object.keys(c.params ?? {}).filter((k) => !known.has(k));
      if (bad.length) throw new Error(`${m.id} has no setting ${bad.join(", ")}: it takes ${m.params.map((p) => p.key).join(", ") || "none"}${m.external ? "" : ", tf (W or M)"}`);
      const base = C.newCondition(m);
      return C.fitTf({ ...base, params: { ...base.params, ...(c.params ?? {}) }, mode, width: Number.isFinite(c.width) ? c.width : m.width, lo: c.lo ?? null, hi: c.hi ?? null, direction: c.direction ?? "any" }, freq);
    })
    : D.conditions.map((c) => C.fitTf(c, freq));
  return { ticker, pairB, freq, conditions };
}

const analogs: ResearchRun = async (spec) => {
  const [C, M, { runAnalogs }] = await Promise.all([import("@/lib/analogsRun"), import("@/lib/analogMeasures"), import("@/lib/analogEngine")]);
  const { ticker, pairB, freq, conditions } = await analogsAsked(spec);
  const cfg = { ticker, pairB, freq, asOf: String(spec.asOf ?? ""), bench: String(spec.bench ?? "").trim().toUpperCase(), conditions, outcome: spec.outcome, outcomeChange: spec.outcomeChange };
  const regime = spec.regime === null ? { ...C.DEFAULT_REGIME, series: "" } : { ...C.DEFAULT_REGIME, ...(spec.regime ?? {}) };
  const series = await C.loadAnalogBars(cfg);
  if (series.error) throw new Error(series.error);
  if (!series.bars.length) throw new Error(`no ${freq} bars for ${pairB ? `${ticker}/${pairB}` : ticker}${cfg.asOf ? ` by ${cfg.asOf}` : ""}`);
  const barTimes = series.bars.map((b) => String(b.time));
  const extra = await C.loadAnalogExtra(conditions, ticker, barTimes);
  const { outcome } = C.analogOutcomeOf(cfg);
  const horizons = C.ANALOG_HORIZONS[freq];
  const { payload, regimeMissing } = await C.analogRequest({ series, cfg, outcome, outcomePts: null, outcomeGate: null, regime, barTimes, horizons, extra });
  const out = runAnalogs(payload);
  const H = horizons.map((h) => h.label);
  const byH = <T,>(xs: T[]) => Object.fromEntries(xs.map((x, i) => [H[i], x]));
  const row = (r: any) => ({
    n: r.n, open: r.open, mean: six(r.mean), median: six(r.median), p25: six(r.p25), p75: six(r.p75), hit: six(r.hit), worst: six(r.worst), best: six(r.best),
    maxDrop: six(r.maxDrop), maxRise: six(r.maxRise), vsNormal: six(r.vsNormal), t: six(r.t), luck: six(r.luck), q: six(r.q),
    firstHalf: six(r.firstHalf), secondHalf: six(r.secondHalf), walkTested: r.walkTested, walkRight: r.walkRight,
  });
  const names = out.regime ? (await import("@/lib/analogRegime")).regimeNames(out.regime.spec) : null;
  return {
    subject: pairB ? `${ticker}/${pairB}` : ticker, freq, asOf: out.asOf, from: out.from, bars: out.bars, horizons: H, tests: out.tests,
    unit: outcome ? outcome.unit : "%", outcome: outcome ? outcome.label : cfg.bench ? `return less ${cfg.bench}'s` : "return",
    conditions: conditions.map((c, i) => {
      const m = M.MEASURE_BY_ID.get(c.measure)!;
      return { measure: c.measure, name: M.measureName(m, c.params), params: c.params, mode: c.mode, width: c.width, ...(c.mode === "range" ? { lo: c.lo, hi: c.hi } : {}), direction: c.direction, reading: out.readings[i] ? {
        today: six(out.readings[i].today), percentile: six(out.readings[i].todayPct), rising: out.readings[i].rising, band: [six(out.readings[i].lo), six(out.readings[i].hi)],
        bandIsPercentile: out.readings[i].inPercentile, matchedDays: out.readings[i].matchedDays, ...(out.readings[i].error ? { error: out.readings[i].error } : {}),
      } : null };
    }),
    sets: out.sets.map((x) => ({
      label: x.label, kind: x.kind, matchedDays: x.matchedDays, episodes: x.episodes, byHorizon: byH(x.rows.map(row)), byYear: x.byYear,
      // The page's one-line reading at each horizon, against an ordinary day (lib/analogsRun plainRead).
      ...(x.kind !== "normal" ? { reads: byH(x.rows.map((r, i) => C.plainRead(r, H[i], out.sets.find((n) => n.kind === "normal")?.rows[i], outcome?.unit))) } : {}),
    })),
    funnel: out.funnel,
    episodes: { count: out.episodes.length, latest: out.episodes.slice(-15).map((e) => ({ date: e.date, days: e.days, readings: e.readings.map(six), forward: byH(e.fwd.map(six)) })) },
    nearMisses: out.nearMisses.slice(0, 10).map((x) => ({ date: x.date, missed: x.missed, forward: byH(x.fwd.map(six)) })),
    ...(out.regime && names ? { regime: {
      series: regime.series, mode: regime.mode, months: regime.months, ...(regime.mode === "level" ? { level: regime.level } : {}),
      names, today: out.regime.today === 1 ? names[0] : out.regime.today === -1 ? names[1] : "neither", todayValue: six(out.regime.todayValue),
      bars: { [names[0]]: out.regime.daysA, [names[1]]: out.regime.daysB, neither: out.regime.daysNone },
      normal: { [names[0]]: byH(out.regime.normalA.map(six)), [names[1]]: byH(out.regime.normalB.map(six)) },
      rows: out.regime.rows.map((r) => ({ label: r.label, byHorizon: byH(r.horizons.map((h) => ({ [names[0]]: { ...h.a, median: six(h.a.median), mean: six(h.a.mean), hit: six(h.a.hit), vsNormal: six(h.a.vsNormal) }, [names[1]]: { ...h.b, median: six(h.b.median), mean: six(h.b.mean), hit: six(h.b.hit), vsNormal: six(h.b.vsNormal) }, gap: six(h.gap), luck: six(h.luck), q: six(h.q) }))) })),
    } } : {}),
    ...(regimeMissing ? { regimeMissing: `no ${regimeMissing} readings on these bars: the results aren't split` } : {}),
  };
};

// Similar Setups (/similar-setups) on its own code (lib/similarSetupsRun): the series for a selection with SPY aligned
// onto it as the benchmark, the search (computeSetupResult), the consensus across feature presets, the per-ticker rows.
// spec: { ticker (a name, or A/B: the page's typed pair), pairB (the page's Pair mode), list (a saved list's index),
// group (names: their equal-weight composite), perName, features, algo, n, exclusion, lookbackBars, dtwWindow,
// kernelH, regimeK, consensus, presets, matches }; anything left out is the page's default.
const similarSetups: ResearchRun = async (spec) => {
  const [S, A, MF] = await Promise.all([import("@/lib/similarSetupsRun"), import("@/lib/similarSetupsAlgorithms"), import("@/lib/similarMetricFeatures")]);
  const D = S.SIMILAR_SETUPS_DEFAULTS;
  const ticker = upper(spec.ticker), pairB = upper(spec.pairB), listName = String(spec.list ?? "").trim();
  const group: string[] = Array.isArray(spec.group) ? [...new Set<string>(spec.group.map(upper).filter(Boolean))] : [];
  if ([ticker, listName, group.length ? "g" : ""].filter(Boolean).length !== 1) throw new Error("give one of: a ticker (A/B for a pair's ratio), a saved list, a group of names");
  if (pairB && !ticker) throw new Error("pairB goes with a ticker");
  const typedPair = ticker.includes("/") ? ticker : "";
  if (typedPair && pairB) throw new Error("a pair is A/B or a ticker with pairB, one of the two");
  const mode = group.length ? "industry" : listName ? "basket" : pairB ? "pair" : "single";
  if (spec.perName && mode !== "industry" && mode !== "basket") throw new Error("the per-name run goes with a list or a group");
  // A saved list is the page's Basket mode: its own index (weighting and all), the basket as the page holds it.
  let basket: import("@/lib/baskets").Basket | null = null;
  if (mode === "basket") {
    const r = await fetch("/api/baskets");
    const list: import("@/lib/baskets").Basket[] = r.ok ? ((await r.json())?.baskets ?? []) : [];
    basket = list.find((b) => b.name.trim().toLowerCase() === listName.toLowerCase()) ?? null;
    if (!basket) throw new Error(`no saved list named "${listName}"`);
  }
  // The page's settings, each one of its choices.
  const known = new Set([...A.featureKeys, ...Object.keys(A.timeFeatureMeta)]);
  const enabled = Array.isArray(spec.features) && spec.features.length ? new Set<string>(spec.features.map(String)) : S.defaultSimilarFeatures();
  const unknown = [...enabled].filter((k) => !known.has(k) && !MF.parseMetricFeatureKey(k));
  if (unknown.length) throw new Error(`no feature ${unknown.slice(0, 5).map((k) => `"${k}"`).join(", ")}: the page's are ${[...known].join(", ")}, or a metric's as m:z252:<metric> or m:chg63:<metric>`);
  const algo = String(spec.algo ?? D.algo);
  if (!A.algoKeys.includes(algo)) throw new Error(`no algorithm "${algo}": ${A.algoKeys.join(", ")}`);
  const C = S.SIMILAR_SETUPS_CHOICES;
  const pick = (name: string, v: unknown, dflt: number, choices: readonly (number | { value: number })[]) => {
    if (v === undefined || v === null) return dflt;
    const ok = choices.map((c) => (typeof c === "number" ? c : c.value));
    if (!ok.includes(Number(v))) throw new Error(`${name} is one of ${ok.join(", ")} (the page's choices)`);
    return Number(v);
  };
  const params: import("@/lib/similarSetupsRun").SimilarAlgoParams = {
    n: pick("n", spec.n, D.n, C.n), exclusion: pick("exclusion", spec.exclusion, D.exclusion, C.exclusion), lookbackBars: pick("lookbackBars", spec.lookbackBars, D.lookbackBars, C.lookbackBars),
    algo, dtwWindow: pick("dtwWindow", spec.dtwWindow, D.dtwWindow, C.dtwWindow), kernelH: pick("kernelH", spec.kernelH, D.kernelH, C.kernelH), regimeK: pick("regimeK", spec.regimeK, D.regimeK, C.regimeK),
  };
  const presets = Array.isArray(spec.presets) && spec.presets.length ? new Set<string>(spec.presets.map(String)) : S.defaultConsensusPresets();
  const badPreset = [...presets].filter((x) => !(x in A.featurePresets));
  if (badPreset.length) throw new Error(`no preset ${badPreset.map((x) => `"${x}"`).join(", ")}: the page's are ${Object.keys(A.featurePresets).join(", ")}`);

  const series = await S.loadSimilarTarget({
    mode, singleTicker: typedPair ? "" : ticker, typedPair, basketSymbol: basket ? `BASKET:${basket.id}` : "", basket,
    industryTickers: group, industryLabel: `${group.length} names`, pairA: ticker, pairB,
  });
  if (!series) throw new Error("No data returned for this selection.");
  if (series.closes.length < 252) throw new Error(`only ${series.closes.length} bars: the page searches a series of 252 or more`);
  // The page's main search: a single name reads its metric features too (the page's main series effect).
  const single = mode === "single" && !typedPair && !ticker.startsWith("BASKET:");
  const featureMetrics = MF.metricsOfFeatures(MF.metricFeatureKeys(enabled));
  const mc = single && featureMetrics.length ? await S.loadMainMetricCols(ticker, series.times, featureMetrics) : null;
  const main = S.computeSetupResult(series, enabled, params, single ? mc?.cols : null);
  if (!main) throw new Error("no reading today on the features asked (each needs a value on the last bar)");

  const label = (k: string) => (A.featureMeta as Record<string, { label: string }>)[k]?.label ?? (A.timeFeatureMeta as Record<string, { label: string }>)[k]?.label ?? MF.metricFeatureLabel(k);
  const used = new Set(main.enabledList);
  const why = (k: string) => {
    const m = (A.featureMeta as Record<string, { requiresVolume?: boolean; requiresBench?: boolean }>)[k];
    if (MF.parseMetricFeatureKey(k)) return (S.metricFeaturesUnavailable(mode, typedPair) ?? Object.values(mc?.skipped ?? {}).join("; ")) || "no readings";
    return m?.requiresVolume && !series.hasVolume ? "needs volume, which this series has none of" : m?.requiresBench && !series.benchCloses ? "needs SPY, which didn't load" : "not read";
  };
  const stats = (h: import("@/lib/similarSetupsRun").WeightedStats | null) => (h ? {
    median: six(h.median), mean: six(h.mean), p25: six(h.p25), p75: six(h.p75), up: six(h.hitRateLong), down: six(h.hitRateShort),
    up_usually: six(h.baseLong), down_usually: six(h.baseShort), matches: h.n, all_bars: h.baseN,
  } : null);
  const out: Record<string, unknown> = {
    subject: series.label, mode, bars: series.closes.length, from: series.times[0], to: series.times[series.times.length - 1],
    ...(series.coverage ? { coverage: series.coverage } : {}), volume: series.hasVolume, spy: !!series.benchCloses,
    settings: params, algorithm: (A.algoMeta as Record<string, { label: string }>)[algo]?.label ?? algo, algoInfo: main.algoInfo,
    features: main.enabledList.map((k, i) => ({ key: k, label: label(k), today_z: six(main.todayZ[i]) })),
    ...([...enabled].some((k) => !used.has(k)) ? { left_out: [...enabled].filter((k) => !used.has(k)).map((k) => ({ key: k, label: label(k), why: why(k) })) } : {}),
    candidates: main.total, matched: main.matches.length,
    horizons: { "1M": stats(main.h1M), "3M": stats(main.h3M), "6M": stats(main.h6M), "1Y": stats(main.h1Y) },
    // The matched dates as the page's table opens: nearest first.
    matches: [...main.matches].sort((a, b) => a.distance - b.distance).slice(0, Math.max(0, Math.min(100, Number(spec.matches ?? 20)))).map((m) => ({
      date: m.date, distance: six(m.distance), ...(algo === "kernel" ? { weight: six(m.weight) } : {}),
      forward: { "1M": six(m.fwd1M), "3M": six(m.fwd3M), "6M": six(m.fwd6M), "1Y": six(m.fwd1Y) },
    })),
  };
  if (spec.consensus) {
    const c = S.similarConsensus(series, presets, params);
    if (c) out.consensus = {
      verdict: c.verdict, direction: c.direction, agreement: six(c.agreement), long_3M: c.long3M ?? null, short_3M: c.short3M ?? null, snr: six(c.snr),
      ...(c.cons ? { weighted_median: { "1M": six(c.cons.med1M), "3M": six(c.cons.med3M), "6M": six(c.cons.med6M), "1Y": six(c.cons.med1Y) }, spread: { "1M": six(c.cons.sd1M), "3M": six(c.cons.sd3M), "6M": six(c.cons.sd6M), "1Y": six(c.cons.sd1Y) } } : {}),
      presets: c.rows.map((r) => ({ preset: r.preset, matches: r.n, valid: r.valid, median: { "1M": six(r.med1M), "3M": six(r.med3M), "6M": six(r.med6M), "1Y": six(r.med1Y) }, up_3M: six(r.hLong3M), up_usually_3M: six(r.baseLong3M), down_3M: six(r.hShort3M), down_usually_3M: six(r.baseShort3M) })),
    };
  }
  if (spec.perName) {
    const items = S.perTickerItems(mode, { industryTickers: group, basketTickers: (basket?.tickers ?? []) as string[], pairs: [] });
    const runMetrics = MF.metricsOfFeatures(MF.metricFeatureKeys(enabled));
    const rows: import("@/lib/similarSetupsRun").PerTickerRow[] = [];
    for (let i = 0; i < items.length; i += S.PER_TICKER_BATCH) rows.push(...await Promise.all(items.slice(i, i + S.PER_TICKER_BATCH).map((x) => S.perTickerRow(x, enabled, { ...params }, runMetrics))));
    // As the page's table opens: by median 3M, highest first, a name without one last.
    const fin = (v: number) => Number.isFinite(v);
    rows.sort((a, b) => (fin(a.med3M) ? (fin(b.med3M) ? b.med3M - a.med3M : -1) : fin(b.med3M) ? 1 : 0));
    out.per_name = rows.map((r) => ({
      ticker: r.ticker, matches: r.nMatches, bars: r.total, median: { "1M": six(r.med1M), "3M": six(r.med3M), "6M": six(r.med6M), "1Y": six(r.med1Y) },
      up_3M: six(r.hLong3M), up_usually_3M: six(r.baseLong3M), down_3M: six(r.hShort3M), down_usually_3M: six(r.baseShort3M), ...(r.note ? { note: r.note } : {}),
    }));
  }
  return out;
};

// The Setups Screener (/setups-screener) on its own code (lib/setupsScreenEngine): the page's Run over the names (each
// name's search, or the consensus across presets), the composite at the horizon, the page's table order and top lists.
// spec: { tickers, features, algo, n, exclusion, dtwWindow, kernelH, regimeK, bars, asOf, horizon, consensus, presets,
// top }; anything left out is the page's default.
/** What the Setups Screener reads of a run's settings, each as the page's controls take it (its features, algorithm,
 *  choices, bars, horizon and consensus presets). The table's run and its nightly screen (./pageScreenSpecs.ts) read
 *  them here. */
export async function setupsAsked(spec: Record<string, any>) {
  const [SD, A, MF] = await Promise.all([import("@/lib/setupsScreenDefaults"), import("@/lib/similarSetupsAlgorithms"), import("@/lib/similarMetricFeatures")]);
  const D = SD.SETUPS_SCREEN_DEFAULTS, C = SD.SETUPS_SCREEN_CHOICES;
  const known = new Set([...A.featureKeys, ...Object.keys(A.timeFeatureMeta)]);
  const enabled = Array.isArray(spec.features) && spec.features.length ? new Set<string>(spec.features.map(String)) : SD.defaultSetupsFeatures();
  const unknown = [...enabled].filter((k) => !known.has(k) && !MF.parseMetricFeatureKey(k));
  if (unknown.length) throw new Error(`no feature ${unknown.slice(0, 5).map((k) => `"${k}"`).join(", ")}: the page's are ${[...known].join(", ")}, or a metric's as m:z252:<metric> or m:chg63:<metric>`);
  const algo = String(spec.algo ?? D.algo);
  if (!A.algoKeys.includes(algo)) throw new Error(`no algorithm "${algo}": ${A.algoKeys.join(", ")}`);
  const pick = (name: string, v: unknown, dflt: number, choices: readonly (number | { value: number })[]) => {
    if (v === undefined || v === null) return dflt;
    const ok = choices.map((c) => (typeof c === "number" ? c : c.value));
    if (!ok.includes(Number(v))) throw new Error(`${name} is one of ${ok.join(", ")} (the page's choices)`);
    return Number(v);
  };
  const bars = String(spec.bars ?? D.bars), horizon = String(spec.horizon ?? D.horizon);
  if (!(C.bars as readonly string[]).includes(bars)) throw new Error(`bars is daily or weekly`);
  if (!(C.horizon as readonly string[]).includes(horizon)) throw new Error(`horizon is one of ${C.horizon.join(", ")}`);
  const consensus = !!spec.consensus;
  const presets = Array.isArray(spec.presets) && spec.presets.length ? new Set<string>(spec.presets.map(String)) : SD.defaultSetupsConsensusPresets();
  const badPreset = [...presets].filter((x) => !(x in A.featurePresets));
  if (badPreset.length) throw new Error(`no preset ${badPreset.map((x) => `"${x}"`).join(", ")}: the page's are ${Object.keys(A.featurePresets).join(", ")}`);
  return {
    enabled, algo, bars: bars as "daily" | "weekly", horizon, consensus, presets, exclusion: pick("exclusion", spec.exclusion, D.exclusion, C.exclusion),
    algoParams: { n: pick("n", spec.n, D.n, C.n), dtwWindow: pick("dtwWindow", spec.dtwWindow, D.dtwWindow, C.dtwWindow), kernelH: pick("kernelH", spec.kernelH, D.kernelH, C.kernelH), regimeK: pick("regimeK", spec.regimeK, D.regimeK, C.regimeK) },
  };
}

const setupsScreen: ResearchRun = async (spec) => {
  const [E, SD, A] = await Promise.all([import("@/lib/setupsScreenEngine"), import("@/lib/setupsScreenDefaults"), import("@/lib/similarSetupsAlgorithms")]);
  const D = SD.SETUPS_SCREEN_DEFAULTS;
  const tickers: string[] = Array.isArray(spec.tickers) ? [...new Set<string>(spec.tickers.map(upper).filter(Boolean))] : [];
  if (!tickers.length) throw new Error("Universe is empty");
  const { enabled, algo, bars, horizon, consensus, presets, exclusion, algoParams } = await setupsAsked(spec);
  const presetsMap = consensus ? SD.setupsPresetsMap(presets) : {};
  const run = { tickers, consensusMode: consensus, enabled, presetsMap, algo, exclusion, algoParams, asOf: spec.asOf ? String(spec.asOf) : undefined, bars };
  const results = E.withComposite(await E.runSetupsScreen(run, await E.loadSetupsBench()), horizon as import("@/lib/setupsScreenEngine").Horizon, consensus);
  // The page's table as it opens: by composite, highest first, a name without one after, then the names not searched.
  const sorted = E.sortSetupsRows(results, D.sortCol, D.sortDir, horizon as import("@/lib/setupsScreenEngine").Horizon);
  const row = (r: import("@/lib/setupsScreenEngine").TickerResult) => {
    const h = E.getHorizonStats(r, horizon as import("@/lib/setupsScreenEngine").Horizon);
    return {
      ticker: r.ticker, composite: six(r.composite), matches: r.matchN ?? 0, all_bars: r.baseN ?? null,
      median: six(h.med), mean: six(h.mean), ...(h.p25 !== undefined ? { p25: six(h.p25), p75: six(h.p75) } : {}),
      up: six(h.hL), up_usually: six(h.bL), down: six(h.hS), down_usually: six(h.bS),
      ...(consensus ? { verdict: r.consensus_verdict ?? null, agreement: six(r.consensus_agreement), snr: six(r.consensus_snr), presets_valid: r.consensus_validPresets ?? 0, presets: r.consensus_totalPresets ?? 0 } : {}),
      ...(r.metricNote ? { metric_note: r.metricNote } : {}),
    };
  };
  const ok = sorted.filter((r) => r.status === "ok");
  const top = Math.max(1, Math.min(1000, Number(spec.top ?? 50)));
  return {
    names: tickers.length, searched: ok.length, horizon, bars, ...(run.asOf ? { asOf: run.asOf } : {}), algorithm: (A.algoMeta as Record<string, { label: string }>)[algo]?.label ?? algo,
    settings: { ...run.algoParams, exclusion: run.exclusion }, features: consensus ? null : [...enabled], ...(consensus ? { presets: Object.keys(presetsMap) } : {}),
    rows: ok.slice(0, top).map(row), ...(ok.length > top ? { more: ok.length - top } : {}),
    top_long: E.topSetups(results, "long").map((r) => r.ticker), top_short: E.topSetups(results, "short").map((r) => r.ticker),
    not_searched: sorted.filter((r) => r.status !== "ok").map((r) => ({ ticker: r.ticker, status: r.status, why: r.errorMsg ?? null })),
  };
};

/** Sigma Snapshot (Event Lab › Sigma, /sigma-move), Live or Period: each name's move in sigmas of its own volatility, on
 *  the page's code (lib/sigmaRun): the rows' history, then in Live the live quotes (a pair quoted from its legs), the
 *  page's order and counts. Workbook names, names off it (price only), pairs (the ratio of the legs' closes) and a saved
 *  list's members (its names off the workbook as the page's bulk load reads them). */
const sigmaSnapshot: ResearchRun = async (spec) => {
  const [R, D, DS, MV, WP, AR] = await Promise.all([
    import("@/lib/sigmaRun"), import("@/lib/sigmaDefaults"), import("@/lib/dataService"), import("@/lib/metricView"), import("@/lib/wallPairs"), import("@/lib/apiRequest"),
  ]);
  const mode = String(spec.mode ?? "live");
  if (mode !== "live" && mode !== "period") throw new Error(`mode is live or period`);
  const freq = String(spec.freq ?? "daily") as (typeof D.SIGMA_FREQS)[number];
  if (!(D.SIGMA_FREQS as readonly string[]).includes(freq)) throw new Error(`bars is one of ${D.SIGMA_FREQS.join(", ")}`);
  const pick = (name: string, v: unknown, dflt: number, opts: readonly number[]) => {
    if (v === undefined || v === null) return dflt;
    if (!opts.includes(Number(v))) throw new Error(`${name} is one of ${opts.join(", ")} (the page's choices)`);
    return Number(v);
  };
  const lookbackDays = pick("lookback", spec.lookback, D.DEFAULT_LOOKBACK_DAYS, D.LOOKBACK_OPTIONS.map((o) => o.days));
  const horizonN = pick("horizon", spec.horizon, D.DEFAULT_HORIZON_N, D.HORIZON_OPTIONS.map((o) => o.n));
  const periodWindow = pick("period", spec.period, D.DEFAULT_PERIOD_WINDOW, D.PERIOD_WINDOW_OPTIONS.map((o) => o.days));
  const change = spec.change == null ? undefined : String(spec.change);
  if (change !== undefined && change !== "pct" && change !== "level") throw new Error(`change is pct or level`);
  const mv = MV.metricView(spec.metric == null ? "close" : String(spec.metric), change as "pct" | "level" | undefined);
  const isMetric = !mv.isPrice;
  const lvl: number | undefined = isMetric && mv.mode === "level" ? mv.spec.scale : undefined;
  const sort = String(spec.sort ?? D.SIGMA_LIVE_SORT.key), dir = String(spec.dir ?? D.SIGMA_LIVE_SORT.dir);
  if (!(D.SIGMA_SORT_KEYS as readonly string[]).includes(sort)) throw new Error(`sort is one of ${D.SIGMA_SORT_KEYS.join(", ")}`);
  if (dir !== "asc" && dir !== "desc") throw new Error(`dir is asc or desc`);

  // Who: the workbook's names asked for (all of them when nothing is asked), names off it, pairs, a list's members.
  const meta = await DS.getTickers();
  const wb = new Set(meta.map((t) => t.ticker.toUpperCase()));
  const asked: string[] = Array.isArray(spec.tickers) ? [...new Set<string>(spec.tickers.map(upper).filter(Boolean))] : [];
  const members: string[] = Array.isArray(spec.list?.tickers) ? [...new Set<string>(spec.list.tickers.map(upper).filter(Boolean))] : [];
  const pairs: string[] = Array.isArray(spec.pairs) ? [...new Set<string>(spec.pairs.map(upper).filter(Boolean))] : [];
  const pairLegs = pairs.map((p) => WP.splitPairKey(p));
  const badPair = pairs.filter((_, i) => !pairLegs[i]);
  if (badPair.length) throw new Error(`a pair is two names with a slash, like "AAA/BBB": ${badPair.slice(0, 5).join(", ")}`);
  const legs = new Set(pairLegs.flatMap((ab) => ab ?? []));
  const splitPair = (key: string): string[] => WP.splitPairKey(key, legs) ?? [];
  const everyone = !asked.length && !members.length && !pairs.length;
  const inWb = everyone ? [...wb] : [...asked, ...members].filter((t) => wb.has(t));
  const customTickers = asked.filter((t) => !wb.has(t));
  const groupPriceOnly = members.filter((t) => !wb.has(t) && !customTickers.includes(t)).map((t) => ({ sym: t, name: t, sector: "", subindustry: "" }));

  let groupLoad: { missing: string[] } | null = null, noHistory: string | null = null;
  const rows0 = await R.loadSigmaRows(
    {
      tickerList: inWb.map((ticker) => ({ ticker })), customTickers, customPairs: pairs, lookbackDays, horizonN, distLookback: D.DEFAULT_DIST_LOOKBACK,
      isPeriodMode: mode === "period", isEarningsMode: false, periodWindow, freq, groupPriceOnly, isMetric,
      seriesMetric: isMetric ? mv.metric : D.SIGMA_SERIES_METRIC, lvl, noMetricNote: `no ${mv.metric}`, mvMetric: mv.metric, splitPair,
    },
    {
      stale: () => false, analogHistoryRef: { current: new Map() }, customHistoryCache: { current: new Map() }, pairLegHistoryCache: { current: new Map() },
      groupStop: { current: false }, needQuoteRefreshRef: { current: false },
      setGroupLoad: (v) => { if (v) groupLoad = v; }, setCustomTickerError: (v) => { noHistory = v; },
    },
  );
  let rows = rows0 ?? [];
  if (isMetric && rows.length && rows.every((r) => r.note === `no ${mv.metric}`)) throw new Error(`no name here has a ${mv.metric} series: a workbook metric's name, as the page's "Run on" lists it`);
  let marketState: string | null = null, quotesAt: string | null = null;
  // Live on price: the page's live quotes, then each row's move today (or the week or month so far) against them.
  if (mode === "live" && !isMetric && rows.length) {
    const { pairRowTickers, symbols } = R.sigmaQuoteSymbols(rows, splitPair);
    const resp = await AR.apiRequest("POST", "/api/quotes/live", { symbols });
    const data = await resp.json();
    const quoteMap = R.sigmaQuoteMap(data, pairRowTickers, splitPair);
    marketState = data.quotes.find((q: any) => q.marketState)?.marketState ?? null;
    quotesAt = data.fetchedAt ?? null;
    rows = rows.map((row) => R.withSigmaQuote(row, quoteMap, horizonN, lookbackDays));
  }
  if (mode === "period") rows = R.sigmaPeriodRows(rows, periodWindow, lookbackDays, lvl);
  const sorted = R.sortSigmaRows(rows, { key: sort, dir });
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const row = (r: import("@/lib/sigmaRun").LiveRow) => ({
    ticker: r.ticker, name: r.name, sector: r.sector || null, subindustry: r.subindustry || null,
    sigma_move: six(r.sigmaMove), sigma_move_ewma: six(r.sigmaMoveEwma), move: six(r.pctChangeN), percentile: six(r.percentile), percentile_of: r.percentileN,
    vol_annual: six(r.sigmaAnnualized), vol_ewma_annual: six(r.sigmaEwmaAnnualized), vol_bars: r.hvWindow,
    last: six(r.last), previous: six(r.previousClose),
    ...(mode === "live" && !isMetric ? { change_today: six(r.pctChange), quote_time: r.quoteTime ?? null, ...(r.quoteError ? { quote_error: r.quoteError } : {}) } : {}),
    ...(r.formingTail ? { period_forming: true } : {}),
    ...(r.note ? { note: r.noteTitle ?? r.note } : {}),
  });
  const missing = [...new Set([...(noHistory ? String(noHistory).replace(/^No price history for: /, "").split(", ") : []), ...((groupLoad as { missing: string[] } | null)?.missing ?? [])])].filter(Boolean);
  const unit = lvl != null ? mv.unit : "a fraction (0.012 = 1.2%)";
  return {
    mode, bars: freq, on: isMetric ? mv.label : "price", moves_in: unit, lookback: lookbackDays,
    ...(mode === "live" ? { horizon: horizonN } : { period: periodWindow }),
    ...(mode === "live" && !isMetric ? { market_state: marketState, quotes_at: quotesAt } : {}),
    names: rows.length, counts: R.sigmaSummary(rows), sort: { by: sort, dir },
    rows: sorted.slice(0, top).map(row), ...(sorted.length > top ? { more: sorted.length - top } : {}),
    ...(missing.length ? { no_prices: missing } : {}),
  };
};

// ── Price Action (/price-action): what followed each time a set of conditions fired, on the page's own code
// (lib/priceActionRun, lib/eventStudyRun's computeStudy): one name, a pair's ratio, a group (each name's own study, the
// page's table in its order, and the pooled summary) or a set of pairs. A condition is the page's new one of its type
// (newStudyCondition) with what was asked laid over it, in the page's own field names.
const priceAction: ResearchRun = async (spec) => {
  const [R, C, ES, EV, ST, MV, DS, FS, FC, WP] = await Promise.all([
    import("@/lib/priceActionRun"), import("@/lib/studyConditions"), import("@/lib/eventStudy"), import("@/lib/eventSources"), import("@/lib/eventStudyRun"),
    import("@/lib/metricView"), import("@/lib/dataService"), import("@/lib/fundamentalSignals"), import("@shared/fundamentalConcepts"), import("@/lib/wallPairs"),
  ]);
  const barMode = String(spec.bars ?? "daily") as import("@/lib/eventStudy").StudyBarMode;
  if (!(barMode in ES.HORIZONS_BY_BAR_MODE)) throw new Error(`bars is one of ${Object.keys(ES.HORIZONS_BY_BAR_MODE).join(", ")}`);
  const combinator = String(spec.combine ?? "AND");
  if (combinator !== "AND" && combinator !== "OR") throw new Error(`combine is AND or OR`);
  const oneOf = (name: string, v: unknown, opts: readonly unknown[]) => {
    if (v !== undefined && !opts.includes(v)) throw new Error(`${name} is one of ${opts.join(", ")}`);
  };
  const asked: Record<string, unknown>[] = Array.isArray(spec.conditions) && spec.conditions.length ? spec.conditions : [{ type: "sigma" }];
  const conditions = asked.map((c, i) => {
    const type = String(c.type ?? "") as import("@/lib/studyConditions").StudyConditionType;
    if (!C.STUDY_CONDITION_TYPES.includes(type)) throw new Error(`condition ${i + 1}: type is one of ${C.STUDY_CONDITION_TYPES.join(", ")}`);
    const at = `condition ${i + 1}`;
    oneOf(`${at}: sigmaDirection`, c.sigmaDirection, ["either", "up", "down"]);
    oneOf(`${at}: sigmaBasis`, c.sigmaBasis, ["rolling", "full"]);
    oneOf(`${at}: gapDirection`, c.gapDirection, ["either", "up", "down"]);
    oneOf(`${at}: fundKind`, c.fundKind, C.FUND_CONDITION_KINDS);
    oneOf(`${at}: fundOp`, c.fundOp, ["gte", "lte", "any"]);
    oneOf(`${at}: fundMeasure`, c.fundMeasure, FS.FUND_MEASURES);
    oneOf(`${at}: mcOp`, c.mcOp, C.METRIC_COND_OPS);
    oneOf(`${at}: mcDirection`, c.mcDirection, ["either", "up", "down"]);
    if (c.fundConcept !== undefined && !FC.CONCEPT_BY_ID[String(c.fundConcept)]) throw new Error(`${at}: fundConcept "${c.fundConcept}" is no concept (its ids: ${Object.keys(FC.CONCEPT_BY_ID).slice(0, 12).join(", ")}, …)`);
    if (c.month !== undefined && !(Number.isInteger(c.month) && (c.month as number) >= 1 && (c.month as number) <= 12)) throw new Error(`${at}: month is 1 to 12`);
    if (c.startMMDD !== undefined && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(c.startMMDD))) throw new Error(`${at}: startMMDD is "MM-DD"`);
    return { ...C.newStudyCondition(type), ...c, type, id: `c${i + 1}` } as import("@/lib/studyConditions").StudyCondition;
  });

  // The subject: one name, a pair (ticker ÷ pairB), a set of pairs, or a group (the names asked, a list's members, or
  // the whole workbook when nothing is asked: the page's group mode).
  const ticker = spec.ticker ? upper(spec.ticker) : "", pairB = spec.pairB ? upper(spec.pairB) : "";
  const pairs: string[] = Array.isArray(spec.pairs) ? [...new Set<string>(spec.pairs.map(upper).filter(Boolean))] : [];
  const mode = pairs.length ? "pairset" : pairB ? "pairs" : ticker ? "single" : "cross";
  const outView = spec.outcome == null ? null : MV.metricView(String(spec.outcome), spec.change == null ? undefined : (String(spec.change) as "pct" | "level"));
  if (spec.change != null && spec.change !== "pct" && spec.change !== "level") throw new Error(`change is pct or level`);
  if (outView && (mode === "pairs" || mode === "pairset")) throw new Error(`a pair stays on its ratio's price (the page's rule): leave outcome out`);
  const outcome = outView ? R.outcomeOf(outView) : null;
  const refusal = ST.metricOutcomeRefusal(conditions, outcome);
  if (refusal) throw new Error(refusal);
  const view = outView ?? MV.metricView("close");
  const horizons = ES.HORIZONS_BY_BAR_MODE[barMode];
  const unit = ES.BAR_UNIT[barMode];
  const movesIn = view.isPrice || view.unit === "%" ? "percent (1.2 = 1.2%); edge in percentage points" : `${view.unit || "the metric's own units"}`;
  const dates = await DS.getDates();
  const ask = { conditions, combinator: combinator as "AND" | "OR", barMode, outcome };
  const head = {
    bars: barMode, combine: combinator, conditions: conditions.map((c) => EV.studyConditionLabel(c)),
    outcome: outcome ? view.label : "price", moves_in: movesIn, horizons: horizons.map((h) => `${h}${unit}`),
  };
  const statRows = (r: import("@/lib/eventStudyRun").StudyRunResult) => r.stats.map((st) => {
    const b = r.baseline.find((x) => x.horizon === st.horizon);
    const edge = b && Number.isFinite(st.mean) && Number.isFinite(b.mean) ? st.mean - b.mean : NaN;
    return {
      horizon: `${st.horizon}${unit}`, events: st.count, mean: six(st.mean), median: six(st.median), share_up: six(st.pUp), std: six(st.std),
      win_loss: six(st.winLoss), p25: six(st.p25), p75: six(st.p75), worst: six(st.min), best: six(st.max),
      baseline_mean: six(b?.mean), baseline_median: six(b?.median), baseline_share_up: six(b?.pUp), edge: six(edge),
    };
  });
  const listN = Math.max(0, Math.min(2000, Number(spec.events ?? 50)));
  const studyOut = (subject: string, r: import("@/lib/eventStudyRun").StudyRunResult) => {
    const newest = r.events.slice(-listN).reverse();
    return {
      subject, mode: mode === "pairs" ? "pair" : "single", ...head, events: r.events.length,
      ...(r.refused ? { refused: r.refused } : {}), ...(r.noOutcome ? { no_outcome: `no ${view.metric} series for ${subject}` } : {}),
      ...(r.mcBlocked?.length ? { metric_condition_off: r.mcBlocked } : {}),
      stats: statRows(r),
      recent_events: newest.map((e) => ({ date: e.date, trigger: six(e.triggerValue), ...Object.fromEntries(horizons.map((h) => [`${h}${unit}`, six(e.fwd[h])])) })),
      ...(r.events.length > newest.length ? { more_events: r.events.length - newest.length } : {}),
    };
  };
  const loadAny = (s: string) => R.loadStudySeries(s, dates, []);
  if (mode === "single") {
    const inp = await R.loadSingleInputs({ symbol: ticker, ...ask }, loadAny);
    if (!inp.series) throw new Error(`no prices for ${ticker}`);
    return studyOut(ticker, R.singleStudy({ symbol: ticker, ...ask }, { ...inp, series: inp.series }));
  }
  if (mode === "pairs") {
    if (ticker === pairB || !ticker) throw new Error(`a pair is two different names`);
    const inp = await R.loadPairInputs({ symbol: ticker, symbolB: pairB, ...ask, outcome: null }, loadAny);
    const missing = [inp.a ? null : ticker, inp.b ? null : pairB].filter(Boolean);
    if (missing.length) throw new Error(`no prices for ${missing.join(" and ")}`);
    return studyOut(`${ticker}/${pairB}`, R.pairStudy({ symbol: ticker, ...ask, outcome: null }, { ...inp, a: inp.a!, b: inp.b! }, dates));
  }

  // A group or a set of pairs: every name's (or pair's) own study, the page's table in its order, the pooled summary.
  let results: import("@/lib/priceActionRun").CrossTickerResult[] = [], skipped: string[] = [];
  let groupLoad: { total: number; loaded: number; missing: string[]; skippedWhy: string | null } | null = null;
  const io = { stale: () => false, crossStopRef: { current: false }, setCrossProgress: () => {} };
  if (mode === "pairset") {
    const legsOf = pairs.map((k) => WP.splitPairKey(k));
    const bad = pairs.filter((_, i) => !legsOf[i] || legsOf[i]![0] === legsOf[i]![1]);
    if (bad.length) throw new Error(`a pair is two different names with a slash, like "AAA/BBB": ${bad.slice(0, 5).join(", ")}`);
    const legs = [...new Set(legsOf.flatMap((ab) => ab ?? []))];
    const done = await R.runPairSetRows({ pairs, legs, conditions, combinator: ask.combinator, barMode }, dates, loadAny, io);
    results = done?.results ?? [];
    skipped = done?.skipped ?? [];
  } else {
    const meta = await DS.getTickers();
    const wbOrder = meta.map((t) => ({ ticker: t.ticker, name: t.name }));
    const wb = new Set(meta.map((t) => t.ticker.toUpperCase()));
    const names: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
    // As the page builds it: the workbook's names in its order, then the rest on the price store's bars.
    const tickers = names.length
      ? [...wbOrder.filter((t) => names.includes(t.ticker.toUpperCase())), ...names.filter((t) => !wb.has(t)).map((t) => ({ ticker: t, name: t, priceOnly: true }))]
      : wbOrder;
    results = (await R.runCrossRows({ tickers, ...ask }, dates, { ...io, setGroupLoad: (v) => { if (v) groupLoad = v; } })) ?? [];
  }
  const rankH = Number(spec.horizon ?? 20);
  const effRank = horizons.includes(rankH) ? rankH : horizons[Math.min(2, horizons.length - 1)];
  const sort = String(spec.sort ?? "edge"), dir = String(spec.dir ?? "desc");
  const SORTS = ["ticker", "name", "events", "mean", "median", "pUp", "baseMean", "edge"];
  if (!SORTS.includes(sort)) throw new Error(`sort is one of ${SORTS.join(", ")} (the page's columns)`);
  if (dir !== "asc" && dir !== "desc") throw new Error(`dir is asc or desc`);
  const sorted = R.sortCrossRows(results, sort, dir, effRank);
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const row = (r: import("@/lib/priceActionRun").CrossTickerResult) => {
    const st = r.stats.find((x) => x.horizon === effRank), b = r.baseline.find((x) => x.horizon === effRank);
    const edge = st && b && Number.isFinite(st.mean) && Number.isFinite(b.mean) ? st.mean - b.mean : NaN;
    return {
      [mode === "pairset" ? "pair" : "ticker"]: r.ticker, ...(mode === "pairset" ? {} : { name: r.name }), events: r.events,
      mean: six(st?.mean), median: six(st?.median), share_up: six(st?.pUp), baseline_mean: six(b?.mean), edge: six(edge),
      ...(r.noMetric ? { note: `no ${view.metric}` } : {}), ...(r.mcBlocked?.length ? { metric_condition_off: r.mcBlocked } : {}),
    };
  };
  const pooled = R.crossAggregateOf(results, horizons);
  const gl = groupLoad as { total: number; missing: string[]; skippedWhy: string | null } | null;
  return {
    mode: mode === "pairset" ? "pairs" : "group", ...head, ranked_at: `${effRank}${unit}`, sort: { by: sort, dir },
    [mode === "pairset" ? "pairs" : "names"]: results.length, with_events: results.filter((r) => r.events > 0).length,
    pooled: pooled?.map((p) => ({
      horizon: `${p.horizon}${unit}`, names: p.nTickers, average_mean: six(p.avgMean), median_mean: six(p.medMean), average_share_up: six(p.avgPup),
      average_edge: six(p.avgEdge), share_with_positive_edge: six(p.posEdgeFraction),
    })) ?? null,
    rows: sorted.slice(0, top).map(row), ...(sorted.length > top ? { more: sorted.length - top } : {}),
    ...(skipped.length ? { skipped } : {}), ...(gl?.missing?.length ? { no_prices: gl.missing } : {}), ...(gl?.skippedWhy ? { off_workbook_left_out: `${gl.total}: ${gl.skippedWhy}` } : {}),
  };
};

// ── Rank Matrix (/rank-matrix), its Stocks tab: every ranking of a group side by side (each a column, on the page's
// defaults: its "defaults" settings mode, since the pages' saved settings live in the browser), Agreement and Split,
// in the page's order, and its Validate if asked. The page's own code: lib/rankMatrixTable over lib/rankMatrixRun.
const RM_LEVELS = ["subindustry", "industry", "industryGroup", "subsector", "sector"];
/** The group as the page builds it (pages/RankMatrix.tsx's names): the workbook's names without the hidden ones
 *  (fetchWorkbookTickers, all of them when nothing is asked), each with its classification, and a name off the
 *  workbook with its Global Universe row's (a basket's outsiders, lib/groupScope's basketOutsiderRows: matched by
 *  ticker, FactSet code or price symbol, delisted rows included). The classification is the seasonal column's peers
 *  and the Pairs tab's sub-industry. */
export async function matrixNames(asked: string[]): Promise<import("@/lib/rankMatrixRun").RMName[]> {
  const [{ fetchWorkbookTickers }, GU, { priceSymbolOf }] = await Promise.all([import("@/lib/fetchWorkbookTickers"), import("@/lib/globalUniverse"), import("@shared/priceSymbol")]);
  const meta = await fetchWorkbookTickers();
  const byT = new Map(meta.map((m) => [m.ticker.toUpperCase(), m as Record<string, unknown>]));
  const tickers = asked.length ? asked : meta.map((m) => m.ticker);
  const gu = new Map<string, Record<string, unknown>>();
  if (tickers.some((t) => !byT.has(t.toUpperCase()))) {
    // Where the Global Universe can't be read the page has no rows for them either (useGlobalUniverse's error).
    const [all, effective] = await Promise.all([GU.loadGlobalRecords(), GU.loadEffectiveGlobalRecords()]).catch(() => [[], []] as const);
    for (const r of [...effective, ...all.filter(GU.isDelistedGlobal)]) {
      for (const k of [r.ticker, r.fdsTicker, priceSymbolOf(r as any)]) if (k) gu.set(String(k).toUpperCase(), r as unknown as Record<string, unknown>);
    }
  }
  return tickers.map((t) => {
    const m = byT.get(t.toUpperCase()), r = m ?? gu.get(t.toUpperCase());
    const levels = Object.fromEntries(RM_LEVELS.map((k) => [k, String(r?.[k] ?? "")]));
    return { ticker: m ? String(m.ticker) : t, inWorkbook: !!m, group: levels.subindustry || levels.industry, levels };
  });
}
const rankMatrix: ResearchRun = async (spec) => {
  const [T, RR, RM] = await Promise.all([import("@/lib/rankMatrixTable"), import("@/lib/rankMatrixRun"), import("@/lib/rankMatrix")]);
  const keys = RM.RM_COLUMNS.map((c) => c.k);
  const want: import("@/lib/rankMatrix").RMColKey[] = Array.isArray(spec.columns) && spec.columns.length ? [...new Set<string>(spec.columns.map(String))] as any : keys;
  const bad = want.filter((k) => !keys.includes(k));
  if (bad.length) throw new Error(`columns are ${keys.join(", ")}: not ${bad.join(", ")}`);
  const visible = keys.filter((k) => want.includes(k));
  const minHave = Number(spec.minHave ?? 3);
  if (!Number.isInteger(minHave) || minHave < 1 || minHave > visible.length) throw new Error(`min_have is a whole number from 1 to the columns shown (${visible.length})`);
  const sortK = String(spec.sort ?? "agreement"), dir = spec.dir === "asc" ? 1 : -1;
  const SORTS = ["agreement", "split", "name", ...keys];
  if (!SORTS.includes(sortK)) throw new Error(`sort is one of ${SORTS.join(", ")}`);
  if (spec.dir != null && spec.dir !== "asc" && spec.dir !== "desc") throw new Error(`dir is asc or desc`);

  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  const names = await matrixNames(asked);
  if (names.length < 8) throw new Error(`Rank Matrix ranks 8 names or more (the page's rule): ${names.length} asked`);
  const S = RR.resolveSettings(false);
  const cols: Partial<Record<import("@/lib/rankMatrix").RMColKey, import("@/lib/rankMatrix").RMColumn>> = {};
  const failed: Partial<Record<string, string>> = {};
  let px: Map<string, import("@/lib/rankMatrixRun").RMOhlc> = new Map();
  await T.runMatrixColumns(names, S, new Set(visible), {
    prog: () => {}, isCancelled: () => false, done: (k, c) => { cols[k] = c; }, failed: (k, e) => { failed[k] = String((e as Error)?.message ?? e); }, prices: (p) => { px = p; },
  });
  const levelCounts = spec.levelCounts !== false;
  const include = T.matrixInclude(visible, levelCounts);
  const colList = visible.map((k) => cols[k]).filter((c): c is import("@/lib/rankMatrix").RMColumn => !!c);
  if (!colList.length) throw new Error(`no ranking returned a reading for these names${Object.keys(failed).length ? ` (${Object.entries(failed).map(([k, e]) => `${k}: ${e}`).join("; ")})` : ""}`);
  const rows = RM.buildMatrix(names.map((n) => n.ticker), colList, include, minHave);
  const shown = T.shownRows(rows, { onlySplits: !!spec.onlySplits, sort: { k: sortK as import("@/lib/rankMatrixTable").MatrixSortKey, dir } });
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const one = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));
  const out: Record<string, unknown> = {
    names: names.length, with_prices: px.size, settings: "each ranking's defaults",
    columns: visible.map((k) => {
      const d = RM.RM_COLUMNS.find((c) => c.k === k)!, c = cols[k];
      return {
        column: k, name: d.label, ranks_high: d.orient, counted: include.includes(k),
        ...(c ? { readings: c.cells.size, missing: c.missing, ...(c.t != null ? { validate_t: six(c.t) } : {}), ...(c.tNote ? { t_note: c.tNote } : {}) } : { error: failed[k] ?? "returned nothing" }),
      };
    }),
    with_agreement: rows.filter((r) => r.agreement != null).length, splits: rows.filter((r) => RM.isSplit(r)).length,
    sort: { by: sortK, dir: dir === 1 ? "asc" : "desc" }, ...(spec.onlySplits ? { only_splits: true } : {}),
    rows: shown.slice(0, top).map((r) => ({
      ticker: r.name, agreement: one(r.agreement), counted: r.have,
      ...(r.split ? { split: { gap: one(r.split.gap), best: r.split.best, worst: r.split.worst } } : {}),
      ...Object.fromEntries(visible.filter((k) => r.cells[k]).map((k) => [k, { percentile: one(r.cells[k]!.pct), rank: r.cells[k]!.rank, reading: r.cells[k]!.text }])),
    })),
    ...(shown.length > top ? { more: shown.length - top } : {}),
    ...(px.size < names.length ? { no_prices: names.filter((n) => !px.has(n.ticker)).map((n) => n.ticker) } : {}),
  };
  // Validate: the page's test of Agreement and each column, month-end by month-end, against the next 21 bars.
  if (spec.validate) {
    const extra = await T.matrixExtraHistories(px, names, S, new Set(visible), cols, {}, { busy: () => {}, cancelled: () => false });
    const hists = T.matrixHists(visible, cols, extra);
    const lacking = visible.filter((k) => !hists[k]);
    if (lacking.length) out.validate = { not_run: `no month-end history for ${lacking.join(", ")}: leave ${lacking.length > 1 ? "them" : "it"} out of columns to validate the rest` };
    else {
      const v = T.matrixValidate(hists, px, visible, include, minHave);
      const st = (x: import("@/lib/rankMatrixValidate").RMStat) => ({ mean: six(x.mean), t: six(x.t), hit_pct: one(x.hit), months: x.months });
      out.validate = {
        forward_bars: T.VAL_H, months: v.months, scored_name_months: v.decisions,
        agreement: { rank_correlation: st(v.agreement.ic), top_minus_bottom_third_pct: st(v.agreement.tmb) },
        columns: v.columns.map((c) => ({ column: c.k, rank_correlation: st(c.ic), top_minus_bottom_third_pct: st(c.tmb) })),
        agreement_among_consensus: st(v.consensusIc), agreement_among_contested: st(v.contestedIc), contested_minus_consensus_pct: st(v.splitSpread),
        caution: "many tests here: one |t| ≥ 2 among them can be luck (the page's own words)",
      };
    }
  }
  return out;
};

// ── Rank Matrix's Pairs tab: the pair rankings side by side (the Pair Book, Disloc reversion, Seasonal pairs and
// Relative earnings), one call per pair, the consensus, Split and Conflict, in the tab's order, and its Validate if
// asked. The tab's own code: lib/pairMatrixTable over lib/pairMatrixRun.
const rankMatrixPairs: ResearchRun = async (spec) => {
  const [T, R, PM] = await Promise.all([import("@/lib/pairMatrixTable"), import("@/lib/pairMatrixRun"), import("@/lib/pairMatrix")]);
  const peers = String(spec.peers ?? "subindustry");
  if (peers !== "subindustry" && peers !== "any") throw new Error(`peers is subindustry or any`);
  const minHave = Number(spec.minHave ?? 2);
  if (![1, 2, 3, 4].includes(minHave)) throw new Error(`min_have is 1, 2, 3 or 4 (the tab's choices)`);
  const keys = PM.PM_COLUMNS.map((c) => c.k);
  const SORTS = ["consensus", "split", "pair", ...keys];
  const sortK = String(spec.sort ?? "consensus");
  if (!SORTS.includes(sortK)) throw new Error(`sort is one of ${SORTS.join(", ")}`);
  if (spec.dir != null && spec.dir !== "asc" && spec.dir !== "desc") throw new Error(`dir is asc or desc`);
  const dir = spec.dir === "asc" ? 1 : -1;
  const book = String(spec.book ?? "newest");
  if (book !== "newest" && book !== "none" && !/^\d{4}-\d{2}-\d{2}$/.test(book)) throw new Error(`book is newest, none or a saved Pair Book's date (YYYY-MM-DD)`);

  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  const names = await matrixNames(asked);
  // The Pair Book: the tab offers the saved Pair Rank snapshots that carry one, newest first, and starts on the newest.
  const snaps = book === "none" ? [] : await R.listBookSnaps();
  const snap = book === "none" ? null : book === "newest" ? snaps[0] ?? null : snaps.find((x) => x.date === book) ?? null;
  if (book !== "none" && book !== "newest" && !snap) throw new Error(`no saved Pair Book of ${book}: ${snaps.length ? `the saved ones are of ${[...new Set(snaps.map((x) => x.date))].slice(0, 12).join(", ")}` : "none is saved (run Pair Rank and save a snapshot)"}`);
  const pairs = T.matrixPairs(names, peers as import("@/lib/pairMatrixTable").PairPeers, snap);
  if (!pairs.length) throw new Error(`no pairs in these ${names.length} names${peers === "subindustry" ? ": with peers subindustry a pair is two names of one sub-industry (peers any pairs every two)" : ""}`);
  if (pairs.length > T.PAIR_MAX) throw new Error(`${pairs.length} pairs: the tab ranks at most ${T.PAIR_MAX} (ask for fewer names, or peers subindustry)`);

  const cols: Partial<Record<import("@/lib/pairMatrix").PMColKey, import("@/lib/pairMatrix").PMColumn>> = {};
  const failed: Partial<Record<string, string>> = {};
  let px: Map<string, import("@/lib/rankMatrixRun").RMOhlc> = new Map(), legs = 0;
  await T.runPairColumns(names, pairs, snap, {
    prog: () => {}, isCancelled: () => false, book: (c) => { cols.book = c; }, done: (k, c) => { cols[k] = c; },
    failed: (k, e) => { failed[k] = String((e as Error)?.message ?? e); }, prices: (p, n) => { px = p; legs = n; },
  });
  const rows = T.pairRows(cols);
  const shown = T.shownPairRows(rows, { minHave, onlyConflict: !!spec.onlyConflict, sort: { k: sortK as import("@/lib/pairMatrixTable").PairSortKey, dir } });
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const one = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));
  const out: Record<string, unknown> = {
    names: names.length, peers, pairs: pairs.length, legs, with_prices: px.size, settings: "each ranking's defaults",
    pair_book: snap ? { date: snap.date, ...(snap.presetLabel ? { preset: snap.presetLabel } : {}), legs: snap.legs } : book === "none" ? "left out" : "none saved",
    columns: PM.PM_COLUMNS.map((d) => {
      const c = cols[d.k];
      return {
        column: d.k, name: d.label, reads: d.reads,
        ...(c ? { calls: c.calls.size, ...(c.t != null ? { validate_t: six(c.t) } : {}), ...(c.tNote ? { t_note: c.tNote } : {}), ...(c.note ? { note: c.note } : {}) } : { error: failed[d.k] ?? "returned nothing" }),
      };
    }),
    with_calls: rows.length, conflicts: rows.filter((r) => r.conflict).length,
    sort: { by: sortK, dir: dir === 1 ? "asc" : "desc" }, min_have: minHave, ...(spec.onlyConflict ? { only_conflicts: true } : {}),
    rows: shown.slice(0, top).map((r) => ({
      pair: `${r.a}/${r.b}`, calls: r.have,
      consensus: r.consensus ? { long: r.consensus.long, strength: one(r.consensus.strength) } : null, split: one(r.split), ...(r.conflict ? { conflict: true } : {}),
      ...Object.fromEntries(keys.filter((k) => r.cells[k]).map((k) => [k, { long: r.cells[k]!.long, strength_pct: one(r.cells[k]!.strengthPct), reading: r.cells[k]!.text }])),
    })),
    ...(shown.length > top ? { more: shown.length - top } : {}),
    ...(px.size < legs ? { no_prices: [...new Set(pairs.flat())].filter((t) => !px.has(t)) } : {}),
  };
  // Validate: the tab's test of the consensus and each ranking, month-end by month-end over five years, against the
  // favoured leg less the other over the next 21 bars. The Pair Book has no history, so it is not in it.
  if (spec.validate) {
    const extra = await T.pairExtraHistories(px, pairs, {}, { busy: () => {}, cancelled: () => false });
    const hists = T.pairHists(cols, extra);
    if (!T.pairHistsReady(hists)) out.validate = { not_run: `no month-end history for ${(["disloc", "seasonal", "earnings"] as const).filter((k) => !hists[k]).join(", ")}` };
    else {
      const v = T.pairValidate(hists, px, minHave);
      const st = (x: import("@/lib/pairMatrixValidate").PMStat) => ({ mean_pct: six(x.mean), t: six(x.t), hit_pct: one(x.hit), months: x.months, pairs_a_month: one(x.perMonth) });
      out.validate = {
        forward_bars: T.PAIR_VAL_H, months: v.months, decisions: v.decisions,
        consensus: st(v.consensus), consensus_any_calls: st(v.consensusAll), consensus_rank_correlation: st(v.ic), strongest_third: st(v.strong),
        agreeing: st(v.agreeing), conflicted: st(v.conflicted), columns: v.columns.map((c) => ({ column: c.k, trade: st(c.trade) })),
        caution: "many tests here: one |t| ≥ 2 among them can be luck",
      };
    }
  }
  return out;
};

// ── Ranking: the Table's composite rank (each name's cross-sectional z per metric, weighted and signed, with its
// group and own-history readings) and the Validate tab's walk forward, whose ridge fit is the Ridge Ranker's weights.
// The page's own code: lib/rankingTemplates, lib/rankingTable and lib/rankingValidateRun.
const RANK_READINGS: Record<string, string> = { value: "val", z: "z", own_percentile: "hp", own_z: "hz", group_percentile: "gp", group_z: "gz" };
/** What a call asks Ranking to rank, read as the page reads it: a template (one of the page's, or one saved on it), or
 *  metrics with weights and signs of their own, and the days each value averages. The Table's run and its nightly
 *  screen's spec (./pageScreenSpecs.ts) read it alike. */
export async function rankingAsked(spec: Record<string, any>) {
  const [TM, DS, MC, AR] = await Promise.all([import("@/lib/rankingTemplates"), import("@/lib/dataService"), import("@/lib/metricCategories"), import("@/lib/apiRequest")]);
  await DS.getTickers(); // the workbook's names, levels and metrics, loaded before the page's first template
  // What to rank: a template (one of the page's, or one saved on it), or metrics with weights and signs of their own.
  let metrics: string[] = [], weights: Record<string, number> = {}, dirs: Record<string, number> = {};
  let order: { sortCol: string; sortDir: "asc" | "desc" } = { sortCol: "compositeZ", sortDir: "asc" }, lookback = 250, template: string | null = null;
  if (spec.template != null) {
    const want = String(spec.template).trim().toLowerCase();
    const built = TM.RANKING_TEMPLATES.find((t) => t.label.toLowerCase() === want);
    if (built) {
      metrics = built.metrics.filter((m) => !MC.isMetricUnavailable(m));
      weights = built.metricWeights ?? {}; dirs = built.metricDirections ?? {}; order = TM.templateOrder(built);
      if (built.sparklineLookback) lookback = built.sparklineLookback;
      template = built.label;
    } else {
      const saved = TM.customTemplatesFrom(await (await AR.apiRequest("GET", "/api/ranking-templates")).json());
      const ct = saved.find((t) => t.label.toLowerCase() === want);
      if (!ct) throw new Error(`no template "${spec.template}": the page's are ${TM.RANKING_TEMPLATES.map((t) => t.label).join(", ")}${saved.length ? `; saved: ${saved.map((t) => t.label).join(", ")}` : ""}`);
      metrics = ct.metrics; weights = ct.metricWeights ?? {}; dirs = ct.metricDirections ?? {};
      template = `${ct.label} (saved)`;
    }
  }
  if (Array.isArray(spec.metrics) && spec.metrics.length) {
    metrics = [...new Set<string>(spec.metrics.map((m: unknown) => String(m).trim()).filter(Boolean))];
    const off = metrics.filter((m) => MC.isMetricUnavailable(m));
    if (off.length) throw new Error(`the workbook holds no ${off.join(", ")} (the page offers only the metrics it holds)`);
  }
  if (!metrics.length) throw new Error(template ? `none of ${template}'s metrics is held by the workbook` : "give a template or metrics");
  if (spec.weights) for (const [m, w] of Object.entries(spec.weights as Record<string, unknown>)) {
    if (!metrics.includes(m)) throw new Error(`a weight for ${m}, which isn't ranked`);
    if (typeof w !== "number" || !Number.isFinite(w) || w < 0) throw new Error(`${m}'s weight is a number of 0 or more`);
    weights = { ...weights, [m]: w };
  }
  if (spec.lowerIsBetter) for (const m of spec.lowerIsBetter as string[]) {
    if (!metrics.includes(m)) throw new Error(`${m} is in lower_is_better but isn't ranked`);
    dirs = { ...dirs, [m]: -1 };
  }
  if (spec.higherIsBetter) for (const m of spec.higherIsBetter as string[]) {
    if (!metrics.includes(m)) throw new Error(`${m} is in higher_is_better but isn't ranked`);
    dirs = { ...dirs, [m]: 1 };
  }
  const avgDays = Number(spec.avgDays ?? 0);
  if (!Number.isInteger(avgDays) || avgDays < 0) throw new Error("avg_days is a whole number of days, 0 for the day's own value");
  return { metrics, weights, dirs, order, lookback, template, avgDays };
}

const ranking: ResearchRun = async (spec) => {
  const [T, V, VD, DS, CT] = await Promise.all([
    import("@/lib/rankingTable"), import("@/lib/rankingValidateRun"), import("@/lib/rankingValidateDefaults"), import("@/lib/dataService"), import("@/lib/classTaxonomy"),
  ]);
  const read = await rankingAsked(spec);
  const { metrics, weights, dirs, template, avgDays } = read;
  let { order, lookback } = read;
  const asOf = spec.asOf == null ? "" : String(spec.asOf);
  if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("as_of is a date, YYYY-MM-DD");
  if (spec.history != null) {
    lookback = Number(spec.history);
    if (!Number.isInteger(lookback) || lookback < 2) throw new Error("history is a whole number of days, 2 or more");
  }
  const levels = CT.visibleLevelsOf(T.CLASS_LEVELS);
  const level = String(spec.level ?? "subindustry");
  if (!levels.some((l) => l.key === level)) throw new Error(`level is one of ${levels.map((l) => l.key).join(", ")}`);
  // The order: the template's (the composite unless it names another), or a metric's reading.
  if (spec.sort != null && spec.sort !== "composite") {
    const m = String(spec.sort), kind = RANK_READINGS[String(spec.reading ?? "value")];
    if (!metrics.includes(m)) throw new Error(`sort is composite or a ranked metric (${metrics.join(", ")})`);
    if (!kind) throw new Error(`reading is one of ${Object.keys(RANK_READINGS).join(", ")}`);
    order = { sortCol: `sub:${kind}:${kind === "gp" || kind === "gz" ? level : ""}:${m}`, sortDir: order.sortDir };
  } else if (spec.sort === "composite") order = { sortCol: "compositeZ", sortDir: order.sortDir };
  if (spec.dir != null) {
    if (spec.dir !== "asc" && spec.dir !== "desc") throw new Error("dir is asc or desc");
    order = { ...order, sortDir: spec.dir };
  }

  // The Table: every workbook name's row (the z's are over all of them, as on the page), then the names asked for.
  const rawRows = await DS.getMultiMetricForAllTickers(metrics, asOf || undefined, avgDays);
  const trails = await T.loadRankingTrails(rawRows, metrics, lookback, asOf);
  const all = T.compositeRowsOf(rawRows, metrics, trails, weights, dirs);
  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  const inScope = asked.length ? new Set(asked) : null;
  const base = all.filter((r) => metrics.some((m) => r.values[m] !== null) && (!inScope || inScope.has(r.ticker)));
  const sorted = T.sortRankingRows(base, order.sortCol, order.sortDir, {});
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const lvKey = level as import("@/lib/rankingTable").ClassLevelKey;
  const one = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));
  const out: Record<string, unknown> = {
    ...(template ? { template } : {}),
    metrics: metrics.map((m) => ({ metric: m, weight: weights[m] !== undefined ? weights[m] : 1, sign: dirs[m] === -1 ? "lower is better" : "higher is better" })),
    as_of: asOf || "latest", avg_days: avgDays, history_days: lookback, group_level: level,
    sort: { by: order.sortCol, dir: order.sortDir },
    ranked: base.length, ...(inScope ? { not_ranked: asked.filter((t) => !base.some((r) => r.ticker === t)) } : {}),
    rows: sorted.slice(0, top).map((r, i) => ({
      place: i + 1, ticker: r.ticker, name: r.name, group: (r as unknown as Record<string, string>)[level] || null, composite: six(r.compositeZ),
      metrics: Object.fromEntries(metrics.map((m) => [m, {
        value: six(r.values[m]), z: six(r.zScores[m]),
        own_percentile: one(r.histPctile[m]), own_z: six(r.histZScore[m]),
        group_percentile: one(r.groupPctile[m]?.[lvKey]), group_z: six(r.groupZScore[m]?.[lvKey]),
      }])),
    })),
    ...(sorted.length > top ? { more: sorted.length - top } : {}),
  };
  // Validate: the tab's walk forward on the same names, metrics, weights and signs.
  if (spec.validate) {
    const vo = (typeof spec.validate === "object" ? spec.validate : {}) as Record<string, unknown>;
    const c: import("@/lib/rankingValidateRun").ValCfg = { ...V.DEFAULT_VAL_CFG };
    const range = (k: string, [lo, hi]: readonly [number, number], int: boolean) => {
      if (vo[k] == null) return undefined;
      const v = Number(vo[k]);
      if (!Number.isFinite(v) || v < lo || v > hi || (int && !Number.isInteger(v))) throw new Error(`validate.${k} is ${int ? "a whole number" : "a number"} from ${lo} to ${hi} (the tab's range)`);
      return v;
    };
    c.years = range("years", VD.VAL_LIMITS.years, true) ?? c.years;
    c.alpha = range("alpha", VD.VAL_LIMITS.alpha, false) ?? c.alpha;
    c.tsWindow = range("tsWindow", VD.VAL_LIMITS.tsWindow, true) ?? c.tsWindow;
    c.nBuckets = range("buckets", VD.VAL_LIMITS.nBuckets, true) ?? c.nBuckets;
    if (vo.every != null) {
      const e = VD.VAL_EVERY.find((x) => x.key === vo.every);
      if (!e) throw new Error(`validate.every is one of ${VD.VAL_EVERY.map((x) => x.key).join(", ")}`);
      c.every = e.every; if ("cadence" in e) c.cadence = e.cadence; else delete c.cadence;
    }
    if (vo.within != null) {
      if (!levels.some((l) => l.key === vo.within)) throw new Error(`validate.within is one of ${levels.map((l) => l.key).join(", ")}`);
      c.scope = String(vo.within);
    }
    const tickers = base.map((r) => r.ticker);
    const refused = V.validateRefusal(metrics, tickers);
    if (refused) out.validate = { not_run: refused };
    else {
      const byT = new Map(all.map((r) => [r.ticker, r]));
      const groupOf = (t: string, lv: string) => (byT.get(t) as unknown as Record<string, string> | undefined)?.[lv];
      const weightsArr = V.validateWeights(metrics, weights), dirsArr = V.validateDirs(metrics, dirs);
      const scopeLevel = levels.find((l) => l.key === c.scope);
      let got: Awaited<ReturnType<typeof V.runRankingValidate>>;
      try { got = await V.runRankingValidate({ tickers, metrics, weightsArr, dirsArr, c, scopeLevel, groupOf }, { progress: () => {}, isCancelled: () => false }); }
      catch (e) { got = null; out.validate = { not_run: String((e as Error)?.message ?? e) }; }
      if (got) {
        const { result: r, meta, note } = got;
        const p1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(1));
        const sum = (s: import("@/lib/rankValidate").RvHorizonSummary) => ({
          forward: s.label, rebalances: s.n, rank_correlation: six(s.icMean), rank_correlation_t: six(s.icT), rank_correlation_positive_pct: p1(s.icHit),
          best_minus_worst_pct: p1(s.lsMean), best_minus_worst_t: six(s.lsT), best_wins_pct: p1(s.lsHit),
        });
        const f = r.fit;
        const fitted = f && metrics.length >= 2 ? V.fittedWeights(f, meta) : null;
        const lastEq = r.equity.at(-1);
        out.validate = {
          names: meta.n, ...(meta.dropped ? { dropped_without_a_year_of_closes: meta.dropped } : {}), scope: meta.scopeLabel,
          rebalances: r.rows.length, from: r.rows[0]?.date ?? null, to: r.rows.at(-1)?.date ?? null,
          every: VD.VAL_EVERY.find((x) => (c.cadence === "weekly" ? "cadence" in x : !("cadence" in x) && x.every === c.every))?.key ?? null,
          years: c.years, buckets: c.nBuckets, alpha: c.alpha, ...(c.alpha < 1 ? { ts_window: c.tsWindow } : {}),
          sign: "a higher composite should do better: a composite that puts a multiple on + reads a negative correlation",
          horizons: r.summaries.map(sum),
          buckets_by_horizon: r.labels.map((label) => ({ forward: label, buckets: r.buckets.filter((b) => b.label === label).map((b) => ({ bucket: b.bucket + 1, periods: b.n, mean_pct: p1(b.mean), median_pct: p1(b.median), positive_pct: p1(b.hit) })) })),
          ...(lastEq ? { compounded: { through: lastEq.date, best_bucket: six(lastEq.long), worst_bucket: six(lastEq.short), best_minus_worst: six(lastEq.ls) } } : {}),
          members: r.byMember.map((mb) => ({ metric: mb.metric, weight: mb.weight, sign: mb.dir, [r.labels[0]]: sum(mb.summaries[0]) })),
          ...(f && fitted ? { fitted_weights: {
            how: `walk-forward ridge (lambda ${f.lambda}) of ${r.labels[0]} forward returns on the members' scores, each date fitted on earlier dates only`,
            out_of_sample_rank_correlation: six(f.oosIc), out_of_sample_t: six(f.oosT), out_of_sample_periods: f.oosPeriods, in_sample_rank_correlation: six(f.inIc),
            name_dates: f.rows, dates: f.dates, beats_noise: V.fitBeatsNoise(f),
            proposed: metrics.map((m, k) => ({ metric: m, weight_now: meta.weights[k], weight: fitted.w[m], flip: f.signs[k] < 0, sign: fitted.d[m] === -1 ? "lower is better" : "higher is better" })),
            ...(V.fitBeatsNoise(f) ? {} : { caution: "the fitted composite does not beat noise out of sample (|t| < 2): on these names the weights would fit noise (the tab's words)" }),
          } } : {}),
          ...(r.latest ? { latest: { date: r.latest.date, best: r.latest.scores.slice(0, 10).map((x) => ({ ticker: x.ticker, score: six(x.score) })), worst: r.latest.scores.slice(-10).reverse().map((x) => ({ ticker: x.ticker, score: six(x.score) })) } } : {}),
          ...(note ? { note } : {}),
        };
      }
    }
  }
  return out;
};

// ── Re-rate + Residence (/valuation): each name's metrics against their own history (where each sits now, a scenario
// move, the moves to its median and its ends, the time spent in each richness band and what followed a tail), or
// every pair of the names as a ratio, in the page's order with its Cheap / Fair / Rich counts. The page's own code:
// lib/vrrTable over lib/rerateEngine; the column words are lib/vrrColumns'.
const VRR_FAMILIES = ["level", "tails", "rerate", "time"] as const;
const VRR_GROUP_LEVELS = ["economy", "sector", "subsector", "industryGroup", "industry", "subindustry"];
/** A setting that is one of the page's choices, or its default when not given. */
const oneOfVrr = <K extends string>(v: unknown, ok: readonly K[], def: K, what: string): K => {
  if (v == null) return def;
  if (!ok.includes(v as K)) throw new Error(`${what} is ${ok.join(", ")}`);
  return v as K;
};

/** What Re-rate and Residence reads its cells on: the metrics, and the cell settings (the page's rerateSettings), each
 *  read as the page's controls take it. The table's run and its nightly screen (./pageScreenSpecs.ts) read them here. */
export async function vrrAsked(spec: Record<string, any>) {
  const [D, ME] = await Promise.all([import("@/lib/vrrDefaults"), import("@/lib/maEngine")]);
  const d = D.VRR_DEFAULTS;
  const oneOf = oneOfVrr;
  const metricKeys: string[] = Array.isArray(spec.metrics) && spec.metrics.length
    ? [...new Set<string>(spec.metrics.map((m: unknown) => String(m).trim()).filter(Boolean))] : d.metricKeys;
  const levelMode = oneOf(spec.anchor, D.VRR_LEVEL_MODES, d.levelMode, "anchor");
  const pctMove = Number(spec.move ?? d.pctMove);
  if (!Number.isFinite(pctMove) || pctMove <= -100) throw new Error("move is a % above −100");
  const indMaType = oneOf(spec.maType, ME.MA_TYPES, d.indMaType as any, "ma_type");
  const indMaPeriod = Number(spec.maPeriod ?? d.indMaPeriod);
  if (!Number.isInteger(indMaPeriod) || indMaPeriod < 2) throw new Error("ma_period is a whole number of bars, 2 or more");
  const indBasis = oneOf(spec.maOn, D.VRR_IND_BASES, d.indBasis, "ma_on");
  const basis = oneOf(spec.basis, D.VRR_BASES, d.basis, "basis");
  let lookbackDays = d.lookbackDays;
  if (spec.lookback != null) {
    const preset = D.LOOKBACKS.find((l) => l.label.toLowerCase() === String(spec.lookback).trim().toLowerCase());
    lookbackDays = preset ? preset.days : Number(spec.lookback);
    if (!Number.isInteger(lookbackDays) || lookbackDays < 20) throw new Error(`lookback is ${D.LOOKBACKS.map((l) => l.label).join(", ")} or a number of days from 20`);
  }
  return { metricKeys, settings: { basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis } };
}

const valRerate: ResearchRun = async (spec) => {
  const [T, D, VC, PR, PV, { fetchWorkbookTickers }] = await Promise.all([
    import("@/lib/vrrTable"), import("@/lib/vrrDefaults"), import("@/lib/vrrColumns"), import("@/lib/percentileResidence"),
    import("@/lib/pairValuation"), import("@/lib/fetchWorkbookTickers"),
  ]);
  const d = D.VRR_DEFAULTS;
  const oneOf = oneOfVrr;
  const { metricKeys, settings } = await vrrAsked(spec);
  const { basis, lookbackDays, pctMove, levelMode, indMaType, indMaPeriod, indBasis } = settings;
  const hz = spec.horizon == null ? D.HORIZONS.find((h) => h.days === d.horizon)! : D.HORIZONS.find((h) => h.label.toLowerCase() === String(spec.horizon).toLowerCase() || h.days === Number(spec.horizon));
  if (!hz) throw new Error(`horizon is ${D.HORIZONS.map((h) => h.label).join(", ")}`);
  const horizon = hz.days;
  const retBars = oneOf(spec.tailBars, D.VRR_RET_BARS, d.retBars, "tail_bars");
  const families = new Set<string>(Array.isArray(spec.families) ? spec.families.map(String) : ["rerate", "time"]);
  const badFam = [...families].filter((f) => !(VRR_FAMILIES as readonly string[]).includes(f));
  if (badFam.length) throw new Error(`families are ${VRR_FAMILIES.join(", ")}: not ${badFam.join(", ")}`);
  const show = { level: families.has("level"), tails: families.has("tails"), rerate: families.has("rerate"), time: families.has("time") };
  const pairMode = spec.pairs === true;
  const pairBasis = oneOf(spec.pairBasis, D.VRR_PAIR_BASES, d.pairBasis, "pair_basis");
  const pinned: string[] = [...new Set<string>((Array.isArray(spec.pinned) ? spec.pinned : []).map((x: unknown) => upper(x).replace(/\s+/g, "")))];
  const badPin = pinned.filter((x) => !/^[^/]+\/[^/]+$/.test(x));
  if (badPin.length) throw new Error(`a pinned pair is written A/B: not ${badPin.join(", ")}`);
  if (pairMode && pinned.length) throw new Error("pinned pairs are rows of the names table: leave pairs off to pin them");

  // The names: the workbook's without the hidden ones (the page with no universe filter), then the group and the
  // names or list asked for (the page's basket scope).
  const all = (await fetchWorkbookTickers()).map((t) => ({
    ticker: t.ticker, name: t.name, economy: t.economy, sector: t.sector, subsector: t.subsector,
    industryGroup: t.industryGroup, industry: t.industry, subindustry: t.subindustry,
  })) as import("@/lib/rerateEngine").TickerMetaLite[];
  let names = all;
  if (spec.group) {
    const lv = String(spec.group.level ?? ""), nm = String(spec.group.name ?? "").trim().toLowerCase();
    if (!VRR_GROUP_LEVELS.includes(lv)) throw new Error(`group.level is ${VRR_GROUP_LEVELS.join(", ")}`);
    names = names.filter((t) => String((t as any)[lv] ?? "").toLowerCase() === nm);
    if (!names.length) throw new Error(`no workbook name has ${lv} "${spec.group.name}"`);
  }
  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  const notInWorkbook = asked.filter((t) => !all.some((x) => x.ticker.toUpperCase() === t));
  if (asked.length) names = names.filter((t) => asked.includes(t.ticker.toUpperCase()));
  if (!names.length && !pinned.length) throw new Error(asked.length ? `none of the names asked is a workbook name${spec.group ? " in that group" : ""}` : "no names");
  const legs = [...names].sort((a, b) => a.ticker.localeCompare(b.ticker));
  const pairCount = (legs.length * (legs.length - 1)) / 2;
  if (pairMode && legs.length < 2) throw new Error("pairs need two names or more");
  if (pairMode && pairCount > D.PAIR_CONFIRM_ABOVE) throw new Error(`${pairCount} pairs: the page asks before running more than ${D.PAIR_CONFIRM_ABOVE} (${legs.length} names); give fewer names or a group`);

  const { metrics, pairRatioMetric } = T.vrrMetricsOf(metricKeys, pairBasis);
  const sortMetric = spec.sortMetric == null ? null : String(spec.sortMetric);
  if (sortMetric != null && !pairMode && !metricKeys.includes(sortMetric)) throw new Error(`sort_metric is one of the metrics: ${metricKeys.join(", ")}`);
  const { effMetrics, effMetricKeys, effSortMetric } = T.vrrShown(metrics, pairRatioMetric, metricKeys, pairMode, sortMetric);
  const rows = pairMode
    ? await T.vrrPairRows(legs, pairBasis, metricKeys[0], settings, { aborted: false })
    : await T.vrrSingleRows(names, metricKeys, settings);
  const custom = !pairMode && pinned.length ? await T.vrrCustomPairRows(pinned, all, metricKeys, settings) : [];
  const base = pairMode ? rows : [...custom, ...rows];
  const { retStride, retPerYear } = D.retBarsOf(retBars);
  const tailsByKey = show.tails ? T.vrrTails(base, retStride, retPerYear) : new Map();
  const indicatorMode = levelMode === "indicator", criticalMode = levelMode === "critical";
  const ctx = { effMetrics, effMetricKeys, tailsByKey, horizon, indicatorMode, criticalMode };
  const colCtx = T.vrrColCtx({ horizon, pctMove, indLabel: `${indMaType}${indMaPeriod}`, indBasis, indicatorMode, criticalMode, basis, lookbackDays });
  const cols = VC.vrrColumns(colCtx, show).filter((c) => c.col);
  const keys = cols.map((c) => c.col as import("@/lib/vrrTable").SortCol);
  const sortCol = String(spec.sort ?? d.sortCol) as import("@/lib/vrrTable").SortCol;
  if (sortCol !== "ticker" && !keys.includes(sortCol)) throw new Error(`sort is ticker or a column shown: ${keys.join(", ")}`);
  const dir = oneOf(spec.dir, ["asc", "desc"] as const, d.sortDir, "dir");
  const sorted = T.vrrSortRows(base, sortCol, dir, effSortMetric, ctx);
  const z = T.vrrZSummary(base, effSortMetric, effMetrics[effMetricKeys.indexOf(effSortMetric)] ?? effMetrics[0]);
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const outKey = (mk: string) => (mk === PV.PAIR_RATIO_METRIC.key ? "ratio" : mk);
  const reading = (r: import("@/lib/vrrTable").MultiRow, mk: string) => {
    const c = r.byMetric[mk];
    if (!c) return null;
    const o: Record<string, unknown> = Object.fromEntries(keys.map((k) => [k, six(T.vrrCellValue(r, k, mk, ctx))]));
    if (indicatorMode && c.indAnchor) o.ma = { label: c.indAnchor.label, level: six(c.indAnchor.level), move_pct: six(c.indAnchor.move) };
    if (criticalMode) {
      const lvl = (x: import("@/lib/valuationRerate").CriticalLevel | null | undefined) => (x ? { label: x.label, level: six(x.price), move_pct: six(x.move), richness: six(x.rich) } : null);
      o.levels = { support: lvl(c.rr?.critical?.support), resistance: lvl(c.rr?.critical?.resistance) };
    }
    if (!indicatorMode && !criticalMode && c.res?.proFormaUnprecedented) o.richer_than_ever_after_move = true;
    if (show.time && c.res) {
      const f = c.res.fwd[horizon];
      o.bands_pct_of_time = Object.fromEntries(PR.RESIDENCE_BAND_LABELS.map((l, i) => [l, six(c.res!.residence[i])]));
      o.rich_spell_median_days = six(c.res.richMedDur); o.cheap_spell_median_days = six(c.res.cheapMedDur);
      if (f) o.tail_days = { rich: f.rich.n, cheap: f.cheap.n, all: f.base.n, thin_below: T.MIN_TAIL_N };
    }
    return o;
  };
  const withReading = new Set(rows.map((r) => r.meta.ticker));
  return {
    mode: pairMode ? "pairs" : "names",
    metrics: pairMode
      ? [{ metric: pairRatioMetric.label, ...(pairBasis === "multiple" ? { of: metricKeys[0] } : {}), ...(metricKeys.length > 1 && pairBasis === "multiple" ? { note: "pairs read the first metric only (the page's rule)" } : {}) }]
      : metrics.map((m) => ({ metric: m.key, label: m.label, low_is_cheap: m.lowIsCheap, names_with_reading: rows.filter((r) => r.byMetric[m.key]).length })),
    settings: {
      anchor: levelMode, ...(levelMode === "percent" ? { move_pct: pctMove } : levelMode === "indicator" ? { ma: `${indMaType}${indMaPeriod}`, ma_on: indBasis } : {}),
      lookback: lookbackDays >= 100000 ? "Max" : D.LOOKBACKS.find((l) => l.days === lookbackDays)?.label ?? `${lookbackDays} days`, basis, horizon: hz.label,
      ...(show.tails ? { tail_bars: retBars } : {}), families: VRR_FAMILIES.filter((f) => show[f]),
    },
    columns: Object.fromEntries(cols.map((c) => [c.col, `${c.header}: ${c.does}${c.read ? ` ${c.read}` : ""}`])),
    names: pairMode ? legs.length : names.length, ...(pairMode ? { pairs: pairCount } : {}), rows_with_reading: base.length,
    ...(!pairMode && names.length > withReading.size ? { no_reading: names.filter((t) => !withReading.has(t.ticker)).map((t) => t.ticker), no_reading_why: "too little history, or the series stopped printing (the page's freshness rule)" } : {}),
    ...(pinned.length ? { pinned: { asked: pinned.length, with_reading: custom.length } } : {}),
    ...(notInWorkbook.length ? { not_in_workbook: notInWorkbook } : {}),
    ...(z ? { cheap_fair_rich: { on: outKey(effSortMetric), cheap: z.cheap, fair: z.fair, rich: z.rich, median_z: six(z.medianZ), names: z.n, rule: "z beyond ±1 on its own history, by the metric's orientation" } } : {}),
    sort: { by: sortCol, ...(sortCol !== "ticker" ? { metric: outKey(effSortMetric) } : {}), dir, ...(T.FWD_COLS.has(sortCol) ? { note: `rows with ${T.MIN_TAIL_N}+ tail days first` } : {}) },
    rows: sorted.slice(0, top).map((r) => ({
      ticker: r.meta.ticker, name: r.meta.name, ...(r.meta.legA ? { legs: [r.meta.legA, r.meta.legB], pinned: !pairMode } : {}),
      sector: r.meta.sector, subindustry: r.meta.subindustry,
      readings: Object.fromEntries(effMetricKeys.map((mk) => [outKey(mk), reading(r, mk)]).filter(([, v]) => v)),
    })),
    ...(sorted.length > top ? { more: sorted.length - top } : {}),
  };
};

// ── Bull / Bear (the Valuation Workbench's lens, components/valuation/BullBearLens.tsx) ──
// The All names view's own run (components/valuation/bullBearUniverse: the names, their peer pool from the whole
// universe, the session-cached loads, then lib/bullBearMultiple's rows; with no Web Worker in this thread it takes its
// own inline path), its table (lib/bullBearTable: rows, sort, counts) and your multiples (the page's server pref, read
// only). One `ticker` is the One name view: that name's row with its four anchors.
const bullBear: ResearchRun = async (spec) => {
  const [BD, BU, BT, BR, BM, { fetchWorkbookTickers }, { loadServerPref }] = await Promise.all([
    import("@/lib/bullBearDefaults"), import("@/lib/bullBearUi"), import("@/lib/bullBearTable"),
    import("@/components/valuation/bullBearUniverse"), import("@/lib/bullBearMultiple"),
    import("@/lib/fetchWorkbookTickers"), import("@/lib/serverPrefs"),
  ]);
  const u = BD.DEFAULT_UI;
  const pick = <T,>(v: unknown, opts: readonly { k: T; label: string }[], def: T, what: string): T => {
    if (v == null) return def;
    const o = opts.find((x) => x.k === v || x.label.toLowerCase() === String(v).trim().toLowerCase() || String(x.k) === String(v).trim().toLowerCase());
    if (!o) throw new Error(`${what} is ${opts.map((x) => x.label).join(", ")}`);
    return o.k;
  };
  const period = pick(spec.period, BD.BB_PERIODS.map((x) => ({ k: x.key, label: x.key })), u.period, "period");
  const band = pick(spec.band, BD.BANDS, u.band as 10 | 20 | 25, "band");
  const horizon = pick(spec.horizon, BD.HORIZONS, u.horizon as 63 | 126 | 252, "horizon");
  const lookback = pick(spec.lookback, BD.LOOKBACKS, u.lookback as 1260 | 2520 | 100000, "lookback");
  const peerLevel = pick(spec.peers, BD.BB_PEER_LEVELS.map((k) => ({ k, label: k })), u.peerLevel, "peers");
  const shock = pick(spec.rateMove, BD.SHOCKS, u.shock, "rate_move");
  const bearWiden = pick(spec.widenBear, BD.BEAR_WIDENS, u.bearWiden as 1 | 1.25 | 1.5, "widen_bear");
  const ui = { period, band, horizon, lookback, peerLevel, shock, bearWiden };

  // The universe: the workbook's names without the hidden ones (the page's with no universe filter); the rows are the
  // Workbench's scope (every name with none), a group, the names or list asked for, or one ticker.
  const all = (await fetchWorkbookTickers()).map((t) => ({
    ticker: t.ticker, name: t.name, subindustry: t.subindustry, industry: t.industry, industryGroup: t.industryGroup, sector: t.sector,
  }));
  const one = spec.ticker == null ? null : upper(spec.ticker);
  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  if (one != null && (asked.length || spec.group)) throw new Error("ticker is the One name view; tickers, a list or a group the All names table: not both");
  if (one != null && (one.includes("/") || one.startsWith("BASKET:"))) throw new Error("Bull / Bear works on single names: pairs and baskets have no P/FFO consensus of their own");
  const inBook = (t: string) => all.find((x) => x.ticker.toUpperCase() === t);
  if (one != null && !inBook(one)) throw new Error(`${one} is not a workbook name`);
  let names = all;
  if (spec.group) {
    const lv = String(spec.group.level ?? ""), nm = String(spec.group.name ?? "").trim().toLowerCase();
    if (!VRR_GROUP_LEVELS.includes(lv)) throw new Error(`group.level is ${VRR_GROUP_LEVELS.join(", ")}`);
    names = (await fetchWorkbookTickers()).filter((t) => String((t as any)[lv] ?? "").toLowerCase() === nm).map((t) => inBook(t.ticker.toUpperCase())!).filter(Boolean);
    if (!names.length) throw new Error(`no workbook name has ${lv} "${spec.group.name}"`);
  }
  const notInWorkbook = asked.filter((t) => !inBook(t));
  if (asked.length) names = names.filter((t) => asked.includes(t.ticker.toUpperCase()));
  const subjects = one != null ? [inBook(one)!.ticker] : names.map((t) => t.ticker);
  if (!subjects.length) throw new Error(asked.length ? `none of the names asked is a workbook name${spec.group ? " in that group" : ""}` : "no names");

  const cols = BT.columns(period);
  const keys = cols.filter((c) => c.get).map((c) => c.k);
  const sortKey = String(spec.sort ?? "rr");
  if (!keys.includes(sortKey)) throw new Error(`sort is one of ${keys.join(", ")}`);
  const dir = spec.dir == null ? (BT.TEXT_KEYS.has(sortKey) ? 1 : -1) : spec.dir === "asc" ? 1 : spec.dir === "desc" ? -1 : null;
  if (dir == null) throw new Error("dir is asc or desc");

  const res = await BR.runBullBearUniverse({ subjects, all, ui });
  if (!res) throw new Error("the run stopped");
  if (one != null && !res.rows.length) throw new Error(`${subjects[0]} has no positive P/FFO ${period} history — names without FFO (or with negative FFO) are left out.`);
  const targets = (await loadServerPref<Record<string, number>>(BD.TARGETS_KEY)) ?? {};
  const nameOf = new Map(all.map((t) => [t.ticker, t]));
  const sorted = BT.bbSortRows(BT.bbAllRows(res.rows, nameOf, targets, period), cols, { key: sortKey, dir: dir as 1 | -1 });
  const counts = BT.bbCounts(res.rows);
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const withAnchors = one != null || spec.anchors === true;
  const label = <T,>(opts: readonly { k: T; label: string }[], k: T) => opts.find((o) => o.k === k)?.label ?? String(k);
  const hintOf = (c: (typeof cols)[number]) => [c.hint.does, c.hint.read, c.hint.note].filter(Boolean).join(" ");
  const groupOf = (c: (typeof cols)[number]) => (c.group ? `${BT.GROUPS[c.group].label(period)}: ` : "");
  return {
    view: one != null ? "one name" : "all names",
    settings: { period: `P/FFO ${period}`, band: label(BD.BANDS, band), horizon: label(BD.HORIZONS, horizon), lookback: label(BD.LOOKBACKS, lookback),
      peers: peerLevel, rate_move: label(BD.SHOCKS, shock), widen_bear: label(BD.BEAR_WIDENS, bearWiden) },
    columns: Object.fromEntries(cols.filter((c) => c.get || c.k === "range").map((c) => [c.k, `${groupOf(c)}${c.label}. ${hintOf(c)}`])),
    names: subjects.length, rows_with_reading: res.rows.length,
    no_positive_pffo: res.skipped.length ? res.skipped : undefined,
    not_in_workbook: notInWorkbook.length ? notInWorkbook : undefined,
    summary: { rr_at_least_1_5: counts.up, rr_at_most_0_67: counts.down, anchors_disagree: counts.dis, median_rr: six(counts.med) },
    your_multiples: res.rows.filter((r) => BU.fin(targets[`${r.ticker}|${period}`])).length,
    sort: { by: sortKey, dir: dir === 1 ? "asc" : "desc" },
    rows: sorted.slice(0, top).map((x) => {
      const r = x.r;
      return {
        ticker: x.t, name: x.name, subindustry: x.sub || undefined, date: r.date, close: six(r.close), est: six(r.est), m0: six(r.m0), pct: six(r.pct),
        rr: BU.fin(r.down) && r.down >= 0 ? "all ↑" : six(r.skew),
        bear: six(r.bear), mid: six(r.mid), bull: six(r.bull), ...(bearWiden !== 1 && BU.fin(r.bearRaw) && r.bearRaw !== r.bear ? { bear_before_widening: six(r.bearRaw) } : {}),
        down: six(r.down), toMid: six(r.toMid), up: six(r.up),
        bearPrice: six(r.bearPrice), midPrice: six(x.midPrice), bullPrice: six(r.bullPrice),
        spread: r.nOk > 0 ? six(r.spread * 100) : null, anchors_disagree: r.disagree, anchors_used: r.nOk, peers: { n: r.peers.length, level: r.peerLevel },
        ...(BU.fin(x.yours) ? { yours: { multiple: six(x.yours), price: six(x.yours * r.est), move_pct: six(x.yoursMove),
          where: BU.fin(r.bear) && BU.fin(r.bull) ? (x.yours < r.bear ? "below the bear case" : x.yours > r.bull ? "above the bull case" : "inside the blended range") : null } } : {}),
        ...(withAnchors ? { anchors: BM.ANCHOR_KEYS.map((k) => {
          const a = r.anchors[k];
          return { anchor: BM.ANCHOR_LABELS[k], used: a.ok, bear: six(a.bear), mid: six(a.mid), bull: six(a.bull), bear_price: six(a.bear * r.est), bull_price: six(a.bull * r.est),
            down_pct: six(BU.move(r.m0, a.bear)), up_pct: six(BU.move(r.m0, a.bull)),
            ...(BU.fin(x.yours) ? { your_percentile: six(BU.quantileOf(a.samples, x.yours)) } : {}), n: a.n || null, note: a.note };
        }) } : {}),
      };
    }),
    more: sorted.length > top ? sorted.length - top : undefined,
  };
};

// ── Price Attribution (the Valuation Workbench's Attribution lens) ──
// The Single view: one symbol (a ticker or a pair) on the page's own loader, view and takeaway (lib/attributionView),
// with where its multiple sits (lib/attributionContext). The Table: the page's own run over names, its equal-weight
// aggregate and its order (lib/attributionTable). The app-wide FY roll switch is the page's (`roll_adjust`).
const attribution: ResearchRun = async (spec) => {
  const [A, AD, AV, AC, AT, CO, { fetchWorkbookTickers }] = await Promise.all([
    import("@/lib/attribution"), import("@/lib/attributionDefaults"), import("@/lib/attributionView"), import("@/lib/attributionContext"),
    import("@/lib/attributionTable"), import("@/lib/attributionColumns"), import("@/lib/fetchWorkbookTickers"),
  ]);
  const d = AD.ATTR_DEFAULTS;
  const oneOf = <K extends string>(v: unknown, ok: readonly K[], def: K, what: string): K => {
    if (v == null) return def;
    if (!ok.includes(v as K)) throw new Error(`${what} is ${ok.join(", ")}`);
    return v as K;
  };
  const basisMode = oneOf(spec.basis, ["auto", ...AD.BASIS_FAMILIES] as const, d.basisMode, "basis");
  const basisPeriod = oneOf(spec.period, AD.BASIS_PERIODS, d.basisPeriod, "period");
  let windowDays = d.windowDays;
  if (spec.window != null) {
    const preset = AD.WINDOW_OPTIONS.find((o) => o.label.toLowerCase() === String(spec.window).trim().toLowerCase());
    windowDays = preset ? preset.days : Number(spec.window);
    if (!Number.isInteger(windowDays) || (windowDays < 2 && !preset)) throw new Error(`window is ${AD.WINDOW_OPTIONS.map((o) => o.label).join(", ")} or a number of trading days from 2`);
  }
  const windowLabel = windowDays === 0 ? "YTD" : (AD.WINDOW_OPTIONS.find((o) => o.days === windowDays)?.label ?? `${windowDays}d`);
  const rollAdjust = spec.rollAdjust == null ? true : spec.rollAdjust === true;
  // The page's switch (lib/attribution's getRollAdjust): its loaders read it on each call.
  A.setRollAdjust(rollAdjust);
  const pct = (v: number) => six(v);

  // ── One symbol: the Single view ──
  if (spec.symbol != null) {
    if (spec.tickers || spec.list || spec.group) throw new Error("symbol is the Single view; tickers, a list or a group the Table: not both");
    const sym = String(spec.symbol).trim();
    const pair = A.parseAttributionPair(sym);
    const symbol = pair ? `${pair.a}/${pair.b}` : sym.toUpperCase();
    if (symbol.includes("BASKET:")) throw new Error("a basket: give its names as tickers for the Table (its aggregate is the basket's)");
    if (!pair && symbol.includes("/")) throw new Error("a pair is written A/B");
    const freq = oneOf(spec.frequency, AD.ATTR_FREQS, d.attrFreq, "frequency");
    const rollingDays = spec.rolling == null ? d.rollingDays : Number(spec.rolling);
    if (!Number.isInteger(rollingDays) || rollingDays < 2) throw new Error("rolling is a whole number of bars, 2 or more");
    const res = await A.loadBasisAlignedAny(symbol, basisMode, basisPeriod, undefined, () => undefined);
    if (!res) throw new Error(`${symbol}: no price, multiple and estimate on ${basisMode === "auto" ? "any basis" : `the ${basisMode} basis`} for ${basisPeriod}`);
    const v = AV.deriveAttributionView(res.aligned, freq, windowDays, rollingDays);
    const ctx = AC.multipleContext(v.alignedView, v.start, freq, AC.multipleName(A.getBasisDef(res.basis, basisPeriod).label, basisPeriod));
    const s = v.summary;
    const monthEnd = <P extends { date: string }>(pts: P[]) => pts.filter((p, i) => i === pts.length - 1 || pts[i + 1].date.slice(0, 7) !== p.date.slice(0, 7));
    return {
      view: "single", symbol, basis: `${res.basis} ${basisPeriod}`, window: windowLabel, frequency: freq, roll_adjust: rollAdjust,
      ...(s ? {
        start: s.startDate, end: s.endDate,
        price_move_pct: pct(s.totalSimple), price_move_log_pct: pct(s.total), rerating_log_pct: pct(s.mult), revisions_log_pct: pct(s.est),
        share_from_rerating: pct(s.multShare * 100), share_from_revisions: pct(s.estShare * 100), residual_log_pct: pct(s.total - s.mult - s.est),
        takeaway: v.cumPath.length ? AV.attributionTakeaway(symbol, AV.windowPhrase(windowDays), v.cumPath, s, ctx) : null,
      } : { note: "too few bars in the window" }),
      multiple: ctx ? { name: ctx.name, now: six(ctx.now), at_start: six(ctx.atStart), average: six(ctx.mean), sd: six(ctx.sd), z: six(ctx.z), percentile: six(ctx.pct),
        min: six(ctx.min), max: six(ctx.max), since: ctx.since, years: six(ctx.years), reads: AC.richCheap(ctx.z).label, lookback: AC.lookbackLabel(ctx) } : null,
      cumulative_month_ends: monthEnd(v.cumPath).map((p) => ({ date: p.date, total: pct(p.total), multiple: pct(p.mult), estimate: pct(p.est) })),
      rolling: { bars: rollingDays, month_ends: monthEnd(v.rollingPath).map((p) => ({ date: p.date, total: pct(p.total), multiple: pct(p.mult), estimate: pct(p.est) })) },
    };
  }

  // ── Names: the Table ──
  if (spec.frequency != null || spec.rolling != null) throw new Error("frequency and rolling are the Single view's: give a symbol");
  const all = await fetchWorkbookTickers();
  let names = all;
  if (spec.group) {
    const lv = String(spec.group.level ?? ""), nm = String(spec.group.name ?? "").trim().toLowerCase();
    if (!VRR_GROUP_LEVELS.includes(lv)) throw new Error(`group.level is ${VRR_GROUP_LEVELS.join(", ")}`);
    names = names.filter((t) => String((t as any)[lv] ?? "").toLowerCase() === nm);
    if (!names.length) throw new Error(`no workbook name has ${lv} "${spec.group.name}"`);
  }
  const asked: string[] = [...new Set<string>([...(Array.isArray(spec.tickers) ? spec.tickers : []), ...(Array.isArray(spec.list?.tickers) ? spec.list.tickers : [])].map(upper).filter(Boolean))];
  const notInWorkbook = asked.filter((t) => !all.some((x) => x.ticker.toUpperCase() === t));
  if (asked.length) names = names.filter((t) => asked.includes(t.ticker.toUpperCase()));
  if (!names.length) throw new Error(asked.length ? `none of the names asked is a workbook name${spec.group ? " in that group" : ""}` : "no names");
  const sortKey = String(spec.sort ?? d.sortKey);
  if (!(AD.ATTR_SORT_KEYS as readonly string[]).includes(sortKey)) throw new Error(`sort is one of ${AD.ATTR_SORT_KEYS.join(", ")}`);
  const dir = oneOf(spec.dir, ["asc", "desc"] as const, d.sortDir, "dir");
  const rows = await AT.attributionRows(names.map((t) => t.ticker), basisMode, basisPeriod, windowDays);
  const sorted = AT.sortAttributionRows(rows, sortKey, dir);
  const agg = AT.attributionAggregate(rows);
  const top = Math.max(1, Math.min(2000, Number(spec.top ?? 100)));
  const nameOf = new Map(all.map((t) => [t.ticker, t.name]));
  const help = (h: { does: string; read?: string }) => [h.does, h.read].filter(Boolean).join(" ");
  const have = new Set(rows.map((r) => r.ticker));
  return {
    view: "table", basis: basisMode === "auto" ? `auto (FFO, then EPRA, then EPS) ${basisPeriod}` : `${basisMode} ${basisPeriod}`, window: windowLabel, roll_adjust: rollAdjust,
    columns: {
      price_move_pct: `${CO.ATTR_HEAD.priceMoveSimple(windowLabel)}. ${help(CO.ATTR_HELP.priceMoveSimple(windowLabel))}`,
      rerating_log_pct: `${CO.ATTR_HEAD.rerating}. ${help(CO.ATTR_HELP.rerating(windowLabel))}`,
      revisions_log_pct: `${CO.ATTR_HEAD.revisions}. ${help(CO.ATTR_HELP.revisions(windowLabel))}`,
      share_from_rerating: `${CO.ATTR_HEAD.shareFromRerating}. ${help(CO.ATTR_HELP.shareFromRerating())}`,
      drivers: `${CO.ATTR_HEAD.driversAgree}. ${help(CO.ATTR_HELP.driversAgree())}`,
    },
    names: names.length, rows_with_reading: rows.length,
    no_basis: names.length > rows.length ? names.filter((t) => !have.has(t.ticker)).map((t) => t.ticker) : undefined,
    not_in_workbook: notInWorkbook.length ? notInWorkbook : undefined,
    equal_weight: agg ? { n: agg.n, rerating_log_pct: pct(agg.mult), revisions_log_pct: pct(agg.est), price_move_pct: pct(agg.total),
      share_from_rerating: pct(agg.multShare * 100), share_from_revisions: pct(agg.estShare * 100) } : null,
    sort: { by: sortKey, dir },
    rows: sorted.slice(0, top).map((r) => ({
      ticker: r.ticker, name: nameOf.get(r.ticker), basis: r.basis, price_move_pct: pct(r.totalPct), rerating_log_pct: pct(r.multiplePct), revisions_log_pct: pct(r.estimatePct),
      share_from_rerating: pct(r.multipleShare * 100), drivers: r.sameDirection ? "aligned" : "offsetting",
    })),
    more: sorted.length > top ? sorted.length - top : undefined,
  };
};

// ── The Premium / Discount lens's verdict and its track record (the Valuation Workbench) ──
// The lens's own loaders for its four compare modes (lib/pdLoad), today's verdict and its walk-forward track record
// (lib/pdVerdictCore), on the lens's list of names (getTickers) with no universe scope and no peer filter.
const pdVerdict: ResearchRun = async (spec) => {
  const [DS, PL, PV, PD] = await Promise.all([import("@/lib/dataService"), import("@/lib/pdLoad"), import("@/lib/pdVerdictCore"), import("@/lib/pdDefaults")]);
  const d = PD.PD_DEFAULTS;
  const oneOf = <K extends string>(v: unknown, ok: readonly K[], def: K, what: string): K => {
    if (v == null) return def;
    if (!ok.includes(v as K)) throw new Error(`${what} is ${ok.join(", ")}`);
    return v as K;
  };
  const compareMode = oneOf(spec.compare, PD.PD_COMPARE_MODES, d.compareMode, "compare");
  const tickers: any[] = await DS.getTickers();
  const name = (t: unknown, what: string) => {
    const want = String(t ?? "").trim().toUpperCase();
    const row = tickers.find((x) => String(x.ticker).toUpperCase() === want);
    if (!row) throw new Error(`${what} ${want || "(none)"} is not a workbook name`);
    return row;
  };
  const allOrValue = (v: unknown) => (/^all reits$/i.test(String(v ?? "").trim()) ? PD.PD_ALL_REITS_KEY : String(v ?? "").trim());
  const level = (v: unknown, what: string) => oneOf(v, PD.PD_LEVELS, d.dimension as (typeof PD.PD_LEVELS)[number], what);
  const subjectRow = spec.ticker != null ? name(spec.ticker, "ticker") : null;
  if (compareMode !== "group" && !subjectRow) throw new Error(`ticker: the name the ${compareMode === "peer" ? "peers" : compareMode === "ticker" ? "other name" : "list"} is compared with`);
  const target: string = subjectRow?.ticker ?? "";
  const dimension = level(spec.level, "level");
  const valMetric = String(spec.valMetric ?? PD.UNIVERSE_VAL_METRIC), growthMetric = String(spec.growthMetric ?? PD.UNIVERSE_GROWTH_METRIC);
  const band = spec.band == null ? d.rvBand : Number(spec.band);
  if (!PD.PD_BANDS.some((b) => b.value === band)) throw new Error(`band is ${PD.PD_BANDS.map((b) => b.value).join(", ")}`);
  const basketAggregation = oneOf(spec.weighting, PD.PD_AGGREGATIONS, d.basketAggregation, "weighting");
  const listBasket = (l: any, what: string) => {
    const t = [...new Set<string>((Array.isArray(l?.tickers) ? l.tickers : []).map((x: unknown) => String(x).toUpperCase()))];
    if (t.length < 2) throw new Error(`${what}: a list of at least 2 names`);
    return { id: `list:${l.name}`, name: String(l.name), tickers: t };
  };
  // Peers: the target's own group at the level, or the value asked for (the lens's peer value override).
  let peerLabel = "", peerTickers: any[] = [], peerTicker = "", basketSelected: any = null;
  if (compareMode === "peer") {
    peerLabel = spec.peerValue != null ? allOrValue(spec.peerValue) : String(subjectRow![dimension] ?? "");
    if (!peerLabel) throw new Error(`${target} has no ${dimension}`);
    peerTickers = DS.filterTickersByDimension(tickers, dimension, peerLabel);
    if (!peerTickers.some((t) => t.ticker !== target)) throw new Error(`no other workbook name has ${dimension} "${spec.peerValue ?? peerLabel}"`);
  } else if (spec.peerValue != null) throw new Error("peer_value is the peers' (compare: peer)");
  if (compareMode === "ticker") {
    peerTicker = name(spec.vs, "vs").ticker;
    if (peerTicker === target) throw new Error("vs: another name than the ticker");
  } else if (spec.vs != null) throw new Error("vs is the other name's (compare: ticker)");
  if (compareMode === "basket") basketSelected = listBasket(spec.list, "list");
  else if (spec.list != null) throw new Error("list is the comparison's (compare: basket); a group side takes its own");
  // Groups: each side a classification value at a level, or a list. A defaults to the ticker's own sub-industry, B to All REITs.
  const side = (g: any, dim: string, value: (lv: string) => string, what: string) => {
    if (g?.list) return { kind: "basket" as const, basket: listBasket(g.list, what), dim, value: "" };
    const lv = g?.level != null ? level(g.level, `${what}.level`) : dim;
    const v = g?.name != null ? allOrValue(g.name) : value(lv);
    if (!v) throw new Error(`${what}: a group (level and name) or a list`);
    if (v !== PD.PD_ALL_REITS_KEY && !DS.filterTickersByDimension(tickers, lv, v).length) throw new Error(`${what}: no workbook name has ${lv} "${g?.name ?? v}"`);
    return { kind: "classification" as const, basket: null, dim: lv, value: v };
  };
  let A = { kind: "classification" as "classification" | "basket", basket: null as any, dim: d.groupADim as string, value: "" }, B = { ...A, dim: d.groupBDim as string };
  if (compareMode === "group") {
    A = side(spec.groupA, d.groupADim, (lv) => String(subjectRow?.[lv] ?? ""), "group_a");
    B = side(spec.groupB, d.groupBDim, () => d.groupBValue, "group_b");
    if (A.kind === "classification" && B.kind === "classification" && A.dim === B.dim && A.value === B.value) throw new Error("group_a and group_b are the same group");
  } else if (spec.groupA != null || spec.groupB != null) throw new Error("group_a and group_b are compare: group's");
  const fetchBasketMetric = (basket: any, metric: string) => PL.pdFetchBasketMetric(basket, metric, basketAggregation);
  const common = { compareMode, target, peerTicker, basketSelected, groupAKind: A.kind, groupBKind: B.kind, basketGroupA: A.basket, basketGroupB: B.basket,
    groupADim: A.dim, groupAValue: A.value, groupBDim: B.dim, groupBValue: B.value };
  const [ser, cl] = await Promise.all([
    PL.loadPdSeries({ ...common, dimension, peerLabel, valMetric, growthMetric, peerOpts: undefined, fetchBasketMetric }),
    PL.loadPdCloses({ ...common, peerTickers, tickers, basketAggregation }),
  ]);
  const last = PV.pdLastValues(ser.premiumSeries, ser.growthSeries);
  const v = PV.pdVerdictAnalysis(ser.premiumSeries, ser.growthSeries, last, band, valMetric);
  const bt = PV.pdTrackRecord(ser.premiumSeries, ser.growthSeries, cl.closesA, cl.closesB, band, valMetric);
  const groupALabel = PV.pdGroupLabel(A.kind, A.basket, A.value), groupBLabel = PV.pdGroupLabel(B.kind, B.basket, B.value);
  const comparison = PV.pdComparisonLabel(compareMode, peerLabel === PD.PD_ALL_REITS_KEY ? "All REITs" : peerLabel, peerTicker, basketSelected?.name ?? "—", groupALabel, groupBLabel);
  const sample = (c: any, of: string, given: string) => c ? { n: c.n, [`median_${of}`]: six(c.median), [`p25_${of}`]: six(c.p25), [`p75_${of}`]: six(c.p75),
    [`when_${given}_between`]: [six(c.bandLo), six(c.bandHi)], today_percentile: six(c.todayPctile) } : null;
  const stat = (s: any, right: string) => s ? { samples: s.n, median_relative_return_pp: six(s.median), called_right_pct: six(s.hitRate), called_right_means: right } : null;
  return {
    compare: compareMode, subject: compareMode === "group" ? groupALabel : target, comparison, val_metric: valMetric, growth_metric: growthMetric, band,
    names_in_comparison: compareMode === "group" ? { group_a: ser.peerCountA ?? null, group_b: ser.peerCountB ?? null } : ser.peerCount,
    as_of: ser.premiumSeries.at(-1)?.time ?? null,
    premium_pct: six(last.lastP), growth_gap: six(last.lastG),
    units: `premium_pct: the subject's ${valMetric} over the comparison's, in % ((A − B) ÷ B); growth_gap: its ${growthMetric} less the comparison's, in the metric's points`,
    verdict: v.label, rationale: v.rationale, score: v.score,
    premium_given_growth: sample(v.premGivenGrowth, "premium_pct", "growth_gap"),
    growth_given_premium: sample(v.growthGivenPrem, "growth_gap", "premium_pct"),
    implied_premium_pct: six(v.impliedPrem), premium_vs_implied_pp: six(v.premGap), implied_growth_gap: six(v.impliedGrowth), growth_vs_implied: six(v.growthGap),
    track_record: bt ? {
      attractive: stat(bt.attractive, "share of Attractive verdicts followed by a relative return above 0"),
      neutral: stat(bt.neutral, "share of Neutral verdicts followed by a relative return above 0"),
      expensive: stat(bt.expensive, "share of Expensive verdicts followed by a relative return below 0"),
      horizon_days: bt.horizonDays, step_days: bt.stepDays,
      reads: "Forward 1Y (252 trading days) return of the subject less the comparison's, after each verdict date. The verdict is recomputed walk-forward from prior-only data, every 5 trading days. Verdicts lean long with drift: read Attractive's share against the Neutral row, not against 50%. A row with too few samples (under 8) is null.",
    } : null,
    track_record_note: bt ? undefined : "Insufficient history for a track record (needs ~120 paired premium/growth points and 300 aligned closes).",
  };
};

// ── Correlation (/correlation), its Regression tab: "if X moves this much, how much does Y move?" for any two metrics,
// on one name or pooled over a group, by the page's own code: lib/regressionRun (the panel's members, spec, fit
// settings and readings) over lib/metricRegressionLoad's loader and lib/metricRegression's fit, which the page runs in
// a worker and this thread runs inline (the pool's own fallback). The group is the page's group control: the scope's
// pool of the page's names (getTickers), a level's value, or typed names on a blank start (lib/groupScope's applyScope).
const regression: ResearchRun = async (spec) => {
  const [RD, RV, L, MR, GS, DS] = await Promise.all([
    import("@/lib/regressionDefaults"), import("@/lib/regressionRun"), import("@/lib/metricRegressionLoad"), import("@/lib/metricRegression"),
    import("@/lib/groupScope"), import("@/lib/dataService"),
  ]);
  const d = RD.DEFAULT_REGRESSION;
  const oneOf = <T,>(name: string, v: unknown, opts: readonly T[], dflt: T): T => {
    if (v == null) return dflt;
    if (!opts.includes(v as T)) throw new Error(`${name} is ${opts.map((o) => (o === null ? "all" : String(o))).join(", ")}`);
    return v as T;
  };
  const change = (name: string, v: unknown) => (v == null ? undefined : oneOf(name, v, ["pct", "level"] as const, "pct"));
  const str = (v: unknown, dflt: string) => (v == null ? dflt : String(v).trim() || dflt);
  const cfg: import("@/lib/regressionDefaults").RegressionCfg = {
    ...d,
    xKind: oneOf("x_kind", spec.xKind, ["metric", "macro", "ticker"] as const, d.xKind),
    xMetric: str(spec.xMetric, d.xMetric), xChange: change("x_change", spec.xChange),
    xMacro: str(spec.xMacro, d.xMacro), xTicker: upper(spec.xTicker ?? d.xTicker), xTickerMetric: str(spec.xTickerMetric, d.xTickerMetric),
    xTickerChange: change("x_ticker_change", spec.xTickerChange), yMetric: str(spec.yMetric, d.yMetric), yChange: change("y_change", spec.yChange),
    move: spec.move == null ? d.move : Number(spec.move), names: oneOf("names", spec.names, ["group", "one"] as const, d.names),
    focus: String(spec.focus ?? ""), window: oneOf("window", spec.window, RD.REG_WINDOWS.map((w) => w.v), d.window),
    lag: oneOf("lag", spec.lag, RD.REG_LAGS, d.lag), peers: spec.peers == null ? d.peers : !!spec.peers,
    trim: oneOf("trim", spec.trim, RD.REG_TRIMS.map((t) => t.v), d.trim), side: oneOf("side", spec.side, RD.REG_SIDES.map((x) => x.v), d.side),
    fromYear: oneOf("history", spec.fromYear === undefined ? undefined : spec.fromYear, RD.REG_YEARS.map((y) => y.v), d.fromYear),
    roll: spec.roll == null ? d.roll : !!spec.roll,
  };
  if (!Number.isFinite(cfg.move)) throw new Error("move is a number: the move in X");
  const tickers = await DS.getTickers();
  const focus = cfg.focus.trim().toUpperCase();
  const g = (spec.group ?? {}) as { level?: string; value?: string; tickers?: string[] };
  let groupRows: import("@/lib/groupScope").ScopeRow[] = [];
  if (cfg.names === "group") {
    const pool = GS.mergeScopePool("workbook", tickers as unknown as import("@/lib/groupScope").ScopeRow[], []);
    const typed = (g.tickers ?? []).map(upper).filter(Boolean);
    if (g.level != null && !g.value) throw new Error("group: a level and its value");
    const filters: Record<string, Set<string>> = g.level ? { [g.level]: new Set([String(g.value)]) } : {};
    groupRows = GS.applyScope(pool, { filters, nations: new Set(), exchanges: new Set(), manual: new Set(typed), limit: null, start: typed.length && !g.level ? "blank" : "all" });
    if (g.level && !groupRows.some((r) => String(r[g.level!] ?? "") === g.value)) throw new Error(`group: no workbook name has ${g.level} "${g.value}"`);
  } else if (spec.group != null) throw new Error("group is names: group's (one name reads focus alone)");
  const members = RV.regressionMembers(cfg.names, groupRows, focus, tickers);
  if (cfg.names === "one" ? !focus : members.length === 0) throw new Error(cfg.names === "one" ? "focus: the name (names: one)" : "the group has no names");
  const load = await L.loadRegression(RV.regressionSpec(cfg), members);
  const short = RV.regressionWindowRefusal(load.minWindow, cfg.window);
  if (short) throw new Error(short);
  const r = MR.runRegression(load.data, RV.regressionFitCfg(cfg, new Date().getUTCFullYear()));
  const x = load.data.x, y = load.data.y, move = cfg.move;
  const { pred, restP, arith } = RV.regressionPredictions(r, x, y, move);
  const per = (v: number | null | undefined) => (v == null ? null : six(RV.perStep(v, x)));
  const fit = (f: import("@/lib/metricRegression").Fit | null | undefined) => (f ? {
    per_step: per(f.b), lo: per(f.lo), hi: per(f.hi), t: Number.isFinite(f.t) && Math.abs(f.t) < 1000 ? +f.t.toFixed(2) : null,
    p: six(f.p), r2: six(f.r2), observations: f.n, names: f.names, windows: f.periods,
  } : null);
  const similar = RV.regressionSimilar(r, x, move);
  const own = RV.regressionOwn(r, focus);
  const top = Math.max(1, Math.min(500, Number(spec.top) || 50));
  const byPulled = [...r.names].sort((a, b) => b.shrunk - a.shrunk);
  const unit = (sd: import("@/lib/metricRegression").RegSide) => sd.unit || "units";
  return {
    x: { kind: cfg.xKind, label: x.label, unit: unit(x) }, y: { label: y.label, unit: unit(y) },
    per: MR.stepOf(x).label, move,
    answer: pred ? { y_moves: six(pred.mid), lo: six(pred.lo), hi: six(pred.hi) } : null,
    answer_note: pred ? null : MR.thinReason(r.total) ?? "That move isn't possible.",
    arithmetic_and_rest: restP && arith ? { arithmetic: six(arith.mid), rest_name: load.restName, rest: six(restP.mid), rest_lo: six(restP.lo), rest_hi: six(restP.hi) } : null,
    verdict: MR.regVerdict(r), x_explains_pct: r.total ? +(r.total.r2 * 100).toFixed(1) : null,
    warning: MR.moveWarning(move, x, r),
    similar_moves: similar ? (similar.fit
      ? { n: similar.n, y_moves: six(RV.atMove(similar.fit.b, move, x, y)), lo: six(RV.atMove(similar.fit.lo, move, x, y)), hi: six(RV.atMove(similar.fit.hi, move, x, y)) }
      : { n: similar.n, note: `Only ${similar.n} past moves of about this size, too few to check it on their own.` }) : null,
    focus: focus && cfg.names === "group" ? (own
      ? { id: own.id, own_history: six(RV.atMove(own.b, move, x, y)), plus_minus: six(RV.ownSpread(own.se, move, x)), own_weight_pct: +(own.weight * 100).toFixed(0), pulled: six(RV.atMove(own.shrunk, move, x, y)) }
      : { id: focus, note: `${focus} has too little history for its own slope.` }) : null,
    sample: r.total ? { observations: r.total.n, names: r.total.names, windows: r.total.periods, window_months: cfg.window, from: r.from, to: r.to, vs_peers: r.peers } : null,
    cuts: RV.regressionStatRows(r, load.restName).map((st) => ({ id: st.id, cut: st.label, note: st.note ?? null, fit: fit(st.f) })),
    far_off_points_counted_less: per(r.robust),
    placebo: r.placebo ? { per_step: per(r.placebo.mean), note: `${r.rest ? "On the rest. " : ""}Should be about zero.` } : null,
    dates_slid: r.luck ? { at_least_as_strong: r.luck.strong, of: r.luck.samples } : null,
    timing: r.timing.map((t) => ({ y_after_x_months: t.lag * cfg.window, fit: fit(t.fit) })),
    by_size: r.buckets.map((b) => ({ x_move: b.label, fit: fit(b.fit) })),
    move_sizes: { median: six(r.size.p50), p90: six(r.size.p90), p95: six(r.size.p95), cutoff: six(r.size.cutoff), dropped: r.size.dropped },
    real_spread_across_names_pct: r.realSpread == null ? null : +(r.realSpread * 100).toFixed(0),
    names: byPulled.slice(0, top).map((n) => ({
      id: n.id, observations: n.n, own_per_step: per(n.b), se_per_step: per(n.se), t: +n.t.toFixed(2), pulled_per_step: per(n.shrunk),
      own_weight_pct: +(n.weight * 100).toFixed(0), at_move: six(RV.atMove(n.shrunk, move, x, y)),
    })),
    names_listed: Math.min(top, r.names.length), names_fitted: r.names.length,
    notes: load.notes, left_out: load.skipped,
    caution: `${x.unit === "%" || y.unit === "%" ? "% moves are fitted as log changes. " : ""}It measures how the two have moved together, not whether one causes the other.`,
  };
};

// ── Correlation (/correlation), its Drivers tab: which factors (the cached macro series, and the lists if asked) move
// with a name or a list's aggregate close, each scanned over the page's windows and leads / lags for its strongest
// correlation, with its rank correlation, how steady it is across windows and its p-value there, by the page's own
// code (lib/driverScanRun over lib/driverScan).
// The list factors are the page's baskets: the saved lists, then the auto baskets, built here by lib/autoBaskets from
// the workbook with the reclassifications and tags this thread loads from the server, as the browser builds them.
const driverScan: ResearchRun = async (spec) => {
  const [DR, DD, UB, AB, DS, DSC] = await Promise.all([
    import("@/lib/driverScanRun"), import("@/lib/driverScanDefaults"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"),
    import("@/lib/dataService"), import("@/lib/driverScan"),
  ]);
  const D = DD.DRIVER_DEFAULTS;
  const targetMode = String(spec.targetMode ?? D.targetMode);
  if (!DD.DRIVER_TARGET_MODES.some((m) => m.value === targetMode)) throw new Error(`target is ${DD.DRIVER_TARGET_MODES.map((m) => m.value).join(", ")}`);
  const minObs = spec.minObs == null ? D.minObs : Number(spec.minObs);
  if (!Number.isInteger(minObs) || minObs < DD.DRIVER_MIN_OBS_FLOOR) throw new Error(`min_obs is a whole number, ${DD.DRIVER_MIN_OBS_FLOOR} or more`);
  const includeMacro = spec.includeMacro == null ? D.includeMacro : !!spec.includeMacro;
  const includeBaskets = spec.includeBaskets == null ? D.includeBaskets : !!spec.includeBaskets;
  const want = spec.basket == null ? "" : String(spec.basket);
  const ticker = want ? "" : upper(spec.ticker);
  if (!want && !ticker) throw new Error("ticker, or a list as the target");
  if (want && spec.ticker != null) throw new Error("the target is a ticker or a list, one of the two");
  let baskets: import("@/lib/useBaskets").Basket[] = [];
  if (want || includeBaskets) {
    // The page's list: useBaskets() = the saved lists, then the auto baskets.
    const saved = await UB.loadSavedBaskets();
    await DS.getTickers(); // waits for the reclassifications' first load (lib/reclassificationOverrides)
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
    baskets = [...saved, ...AB.getAutoBaskets()];
  }
  // The page's lookup: an id first, then a name.
  const targetBasket = want ? UB.findBasketSync(want) ?? null : null;
  if (want && !targetBasket) throw new Error(`no list "${want}"`);
  const res = await DR.driverScanFor({
    ticker, isBasketTarget: !!want, targetBasket, targetMode, includeMacro, includeBaskets, baskets, minObs, signal: new AbortController().signal, onProgress: () => {},
  });
  const top = Math.max(1, Math.min(500, Number(spec.top) || 30));
  const r4 = (v: number) => (Number.isFinite(v) ? +v.toFixed(4) : null);
  const listsScanned = includeBaskets ? baskets.filter((b) => b.tickers.length > 0 && b.id !== targetBasket?.id).length : 0;
  return {
    target: targetBasket ? { list: targetBasket.name, names: targetBasket.tickers.length } : { ticker }, target_mode: targetMode,
    include_macro: includeMacro, include_lists: includeBaskets, lists_scanned: listsScanned,
    factors: res.totalFactors, with_a_reading: res.rows.length, min_obs: minObs,
    windows_bars: DSC.SCAN_WINDOWS, lags_bars: DSC.SCAN_LAGS,
    rows: res.rows.slice(0, top).map((r) => ({
      rank: r.rank, factor: r.label, spec: r.spec, category: r.category, best_abs_corr: r4(r.bestAbsCorr), best_corr: r4(r.bestCorr),
      spearman: r4(r.spearman), best_window_bars: r.bestWindow, best_lag_bars: r.bestLag, stability: r4(r.stability), observations: r.nObs,
      p_value: r4(r.pVal), by_window: r.windowCorrs.map(r4),
    })),
    caution: "A positive lag is the factor leading; a negative one the target leading. Each factor's row is its best of every window and lag tried, so a strong-looking one can be chance, and its p-value (read at that best) is smaller than a single test's. Correlation, not cause.",
  };
};

// ── Pairs (/pairs), Compare: one pair as the page reads it, by its own code (lib/pairsDetail). A leg is a ticker or a
// list (its "BASKET:<id>" leg: the list's series for that leg's metric), found by name or id as the page's lists hold
// them (saved, then auto: useBaskets()); a leg the workbook doesn't hold compares close. Both runs below start here.
async function pairsSetup(spec: Record<string, any>) {
  const [PD, PF, DS, UB, AB, BU] = await Promise.all([
    import("@/lib/pairsDetail"), import("@/lib/pairsDefaults"), import("@/lib/dataService"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"), import("@/lib/basketUtils"),
  ]);
  const D = PF.PAIRS_DEFAULTS;
  const tickers = await DS.getTickers();
  let baskets: import("@/lib/useBaskets").Basket[] = [];
  if (spec.listA != null || spec.listB != null) {
    const saved = await UB.loadSavedBaskets();
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
    baskets = [...saved, ...AB.getAutoBaskets()];
  }
  const leg = (t: unknown, list: unknown, dflt: string, what: string) => {
    if (t != null && list != null) throw new Error(`${what}: a ticker or a list, one of the two`);
    if (list == null) return upper(t ?? dflt);
    const b = UB.findBasketSync(String(list));
    if (!b) throw new Error(`${what}: no list "${list}"`);
    return `BASKET:${b.id}`; // lib/basketUtils' leg token
  };
  const tickerA = leg(spec.a, spec.listA, D.tickerA, "a"), tickerB = leg(spec.b, spec.listB, D.tickerB, "b");
  const metricA = String(spec.metricA ?? D.metricA), metricB = String(spec.metricB ?? spec.metricA ?? D.metricB);
  if (tickerA === tickerB && metricA === metricB) throw new Error("a pair needs two different names, or one name on two series");
  const win = (name: string, v: unknown, dflt: number, min: number, max = 5000) => {
    const n = v == null ? dflt : Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} is a whole number from ${min} to ${max}`);
    return n;
  };
  const zWindow = win("z_window", spec.zWindow, D.zWindow, PF.PAIRS_WINDOW_MIN.zWindow, PF.PAIRS_Z_MAX);
  const betaLookback = win("beta_lookback", spec.betaLookback, D.betaLookback, PF.PAIRS_WINDOW_MIN.betaLookback);
  const spreadZWindow = win("spread_z_window", spec.spreadZWindow, D.spreadZWindow, PF.PAIRS_WINDOW_MIN.spreadZWindow);
  const olsResidWindow = win("ols_resid_window", spec.olsResidWindow, D.olsResidWindow, PF.PAIRS_WINDOW_MIN.olsResidWindow);
  const statsFreq = String(spec.statsFreq ?? D.statsFreq) as "daily" | "weekly" | "monthly";
  if (!["daily", "weekly", "monthly"].includes(statsFreq)) throw new Error("stats_on is daily, weekly, monthly");
  // The page's rule: a leg off the workbook has price only, so the pair compares close.
  const priceOnlyLegs = [tickerA, tickerB].filter((t) => PD.isPriceOnlyLeg(tickers, t));
  const effMetricA = priceOnlyLegs.length ? "close" : metricA, effMetricB = priceOnlyLegs.length ? "close" : metricB;
  const fetchCfg = { baskets, tickerA, tickerB, effMetricA, effMetricB, zWindow, betaLookback, spreadZWindow, olsResidWindow };
  const daily = await PD.fetchPairsFor(fetchCfg, "daily");
  const pairsData = statsFreq === "daily" ? daily : await PD.fetchPairsFor(fetchCfg, statsFreq);
  if (!daily.ratio.length) throw new Error(`${tickerA}/${tickerB}: no day both carry ${effMetricA === effMetricB ? `"${effMetricA}"` : `"${effMetricA}" and "${effMetricB}"`} above zero`);
  const dispA = BU.basketDisplayName(tickerA, baskets), dispB = BU.basketDisplayName(tickerB, baskets);
  const legOf = (t: string, disp: string) => (BU.isBasketTicker(t) ? { list: disp, names: baskets.find((b) => b.id === BU.extractBasketId(t))?.tickers.length ?? 0 } : { ticker: t });
  return {
    PD, PF, DS, tickers, baskets, tickerA, tickerB, metricA, metricB, effMetricA, effMetricB, priceOnlyLegs, zWindow, betaLookback, spreadZWindow, olsResidWindow, statsFreq, daily, pairsData, dispA, dispB,
    head: {
      pair: `${dispA}/${dispB}`, a: legOf(tickerA, dispA), b: legOf(tickerB, dispB),
      ...(effMetricA === effMetricB ? { metric: effMetricA } : { metric_a: effMetricA, metric_b: effMetricB }),
      ...(priceOnlyLegs.length ? { price_only_legs: priceOnlyLegs, note: "A leg the workbook doesn't hold has price only, so the pair compares close." } : {}),
    },
  };
}

/** One value a week or month (each period's last, by the one period rule, shared/periodBars), over the last `years`. */
async function thinned(series: { time: string; value: number }[], every: string, years: number | null) {
  if (every === "none") return null;
  if (every !== "week" && every !== "month") throw new Error("every is none, week, month");
  const { periodNumber } = await import("@shared/periodBars");
  const freq = every === "month" ? "monthly" : "weekly";
  let pts = series;
  if (years != null && pts.length) {
    const cut = new Date(`${pts[pts.length - 1].time.slice(0, 10)}T00:00:00Z`);
    cut.setUTCFullYear(cut.getUTCFullYear() - years);
    const c = cut.toISOString().slice(0, 10);
    pts = pts.filter((p) => p.time.slice(0, 10) >= c);
  }
  const out: { time: string; value: number }[] = [];
  for (const p of pts) {
    if (out.length && periodNumber(out[out.length - 1].time.slice(0, 10), freq) === periodNumber(p.time.slice(0, 10), freq)) out.pop();
    out.push(p);
  }
  return out;
}
const lastVal = (xs: { value: number }[] | undefined) => (xs?.length ? six(xs[xs.length - 1].value) : null);

// Pairs › Compare's stats strip, rolling β and R², the OLS residual, % Residence, the OLS fit of the returns and the
// Return Distribution tile.
const pairDetail: ResearchRun = async (spec) => {
  const P = await pairsSetup(spec);
  const { PD, PF, pairsData, daily } = P;
  const dates = await P.DS.getDates();
  const ends = PD.pairDataEndsOf(pairsData, P.metricA, P.metricB, dates);
  const st = PD.pairStatsOf(pairsData, ends)!;
  const rollingSpread = PD.rollingBetaAdjSpreadOf(pairsData, P.betaLookback);
  const res = (basis: "zscore" | "percentile") => {
    const r = PD.pairResidence(basis, pairsData.zScore, pairsData.percentileRank);
    if (!r) return null;
    const tail = (e: { count: number; medDur: number }) => ({ runs: e.count, median_bars: six(e.medDur) });
    return {
      bands: r.bands.map((b, i) => ({ band: b.label, share_pct: six(r.pct[i]), bars: r.counts[i] })), bars: r.n,
      now: six(r.current), now_band: r.currentIdx >= 0 ? r.bands[r.currentIdx].label : null, low_tail: tail(r.lowEx), high_tail: tail(r.highEx),
    };
  };
  const ols = PD.olsReturnFit(pairsData.priceA, pairsData.priceB);
  const dWin = String(spec.distWindow ?? PF.RETURN_DIST_DEFAULTS.win);
  if (!PF.RETURN_DIST_WINDOWS.some((w) => w.key === dWin)) throw new Error(`dist_window is ${PF.RETURN_DIST_WINDOWS.map((w) => w.key).join(", ")}`);
  const bins = spec.distBins == null ? PF.RETURN_DIST_DEFAULTS.bins : Number(spec.distBins);
  if (!Number.isInteger(bins) || bins < PF.RETURN_DIST_BINS.min || bins > PF.RETURN_DIST_BINS.max) throw new Error(`dist_bins is a whole number from ${PF.RETURN_DIST_BINS.min} to ${PF.RETURN_DIST_BINS.max}`);
  const dBars = String(spec.distBars ?? P.statsFreq) as "daily" | "weekly" | "monthly";
  if (!["daily", "weekly", "monthly"].includes(dBars)) throw new Error("dist_bars is daily, weekly, monthly");
  const dist = PD.pairReturnDist(daily.ratio, dWin, bins, dBars, P.dispA, P.dispB);
  const every = String(spec.every ?? "none"), years = spec.years == null ? null : Number(spec.years);
  const hist = await thinned(pairsData.ratio, every, years);
  const at = (xs: { time: string; value: number }[]) => { const m = new Map(xs.map((p) => [p.time, p.value])); return (t: string) => six(m.get(t)); };
  const cs = st.cointStats;
  return {
    ...P.head, stats_on: P.statsFreq,
    windows_bars: { z: P.zWindow, beta: P.betaLookback, spread_z: P.spreadZWindow, ols_resid: P.olsResidWindow },
    as_of: pairsData.ratio.at(-1)?.time ?? null, data_ends: ends,
    now: ends ? null : {
      ratio: six(st.lastRatio), log_ratio: six(st.lastLogRatio), z: six(st.lastZScore), spread_z: six(st.lastSpreadZ), ols_resid_z: six(st.lastOlsResidZ),
      correlation: six(st.lastCorr), rolling_beta: six(st.lastBeta), rolling_r2: six(st.lastR2), percentile: six(st.lastPctRank),
      beta_adj_spread_rolling: lastVal(rollingSpread), beta_adj_spread_in_sample: lastVal(pairsData.betaAdjSpread),
    },
    ratio_stats: { mean: six(st.ratioMean), sd: six(st.ratioStd), low: six(st.ratioMin), high: six(st.ratioMax), points: st.dataPoints },
    cointegration: cs ? { adf: six(cs.adfStat), p_value: six(cs.pValue), half_life_bars: six(cs.halfLife), hedge_ratio: six(cs.hedgeRatio) } : null,
    residence: { zscore: res("zscore"), percentile: res("percentile") },
    returns_fit: ols ? { alpha: six(ols.alpha), beta: six(ols.beta), r2: six(ols.r2), returns: ols.n, note: "A's log returns on B's, each bar both priced." } : null,
    return_dist: dist ? {
      window: dWin, bars: dBars, bins, returns: dist.n, mean: six(dist.mean), median: six(dist.median), p25: six(dist.p25), p75: six(dist.p75), sd: six(dist.stdev),
      low: six(dist.min), high: six(dist.max), latest: six(dist.current), latest_percentile: six(dist.percentile), latest_z: six(dist.z),
      tail: dist.tail ? Object.fromEntries(Object.entries(dist.tail).map(([k, v]) => [k, typeof v === "number" ? six(v) : v])) : null,
      histogram: { edges: dist.binEdges.map(six), counts: dist.hist },
    } : null,
    ...(hist ? { history: {
      every, dates: hist.map((p) => p.time), ratio: hist.map((p) => six(p.value)), z: hist.map((p) => at(pairsData.zScore)(p.time)),
      spread_z: hist.map((p) => at(pairsData.spreadZ)(p.time)), ols_resid_z: hist.map((p) => at(pairsData.olsResidZ)(p.time)),
      correlation: hist.map((p) => at(pairsData.correlation)(p.time)), rolling_beta: hist.map((p) => at(pairsData.rollingBeta)(p.time)),
      rolling_r2: hist.map((p) => at(pairsData.rollingR2)(p.time)), percentile: hist.map((p) => at(pairsData.percentileRank)(p.time)),
      beta_adj_spread_rolling: hist.map((p) => at(rollingSpread)(p.time)),
    } } : {}),
  };
};

// Pairs › Compare's Signal Analyzer (the pair's signals now and what followed each bucket of them, on the daily
// rows) and the valuation lenses: Ratio Attribution (the ratio's trailing-1Y move, the multiple's part and the
// estimates') and Premium vs Growth (on the universe's default valuation and growth metrics, as the page reads them).
const pairSignals: ResearchRun = async (spec) => {
  const P = await pairsSetup(spec);
  const { PD, daily } = P;
  const SA = await import("@/lib/pairSignalAnalyzer");
  const signal = String(spec.signal ?? "raw_z");
  const SIGNALS = ["raw_z", "ols_z", "spread_z", "pct"];
  if (!SIGNALS.includes(signal)) throw new Error(`signal is ${SIGNALS.join(", ")}`);
  const analogBars = String(spec.analogBars ?? "daily");
  if (analogBars !== "daily" && analogBars !== "monthly") throw new Error("analog_bars is daily, monthly");
  const an = PD.pairSignalAnalysis(daily.priceA, daily.priceB, P.dispA, P.dispB) as any;
  const r = (o: Record<string, unknown> | null | undefined) => (o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? six(v) : v])) : null);
  let signals: Record<string, unknown> | null = null;
  if (an) {
    const buckets = an.buckets[signal] as Record<string, any>[];
    const current = an.currentSignals.find((s: any) => s.signal === signal)?.value;
    const activeIdx = buckets.findIndex((b) => current != null && current >= b.low && current < b.high);
    const analog = (analogBars === "monthly" ? an.analogsMonthly : an.analogs)[signal];
    signals = {
      from: an.firstDate, to: an.lastDate, days: an.n, half_life_days: six(an.halfLifeDays),
      now: an.currentSignals.map((s: any) => ({ signal: s.signal, label: SA.signalLabel(s.signal), value: six(s.value) })),
      best_now: an.bestNow ? { signal: an.bestNow.signal, label: SA.signalLabel(an.bestNow.signal), value: six(an.bestNow.currentSignalValue), bucket: an.bestNow.bucket.label,
        direction: an.bestNow.direction, expected_move_20d_pct: six(an.bestNow.expectedMove20dPct), expected_ratio_20d: six(an.bestNow.expectedRatio20d),
        a_if_b_holds_20d: six(an.bestNow.expectedAPrice20dIfBHolds), b_if_a_holds_20d: six(an.bestNow.expectedBPrice20dIfAHolds), rationale: an.bestNow.rationale } : null,
      signal, buckets: buckets.map((b, i) => ({ ...r(b), now: i === activeIdx })),
      analogs: analog ? { bars: analogBars, horizons: analog.horizonBars, today: six(analog.todayValue), expect_ratio_up: analog.isLong, matches: analog.matches.length,
        candidates: analog.totalCandidates, dropped_by_gap: analog.droppedByGap, h1: r(analog.h5d), h2: r(analog.h20d), h3: r(analog.h60d) } : null,
    };
  }
  const legsOk = P.tickerA !== P.tickerB && !P.priceOnlyLegs.length;
  const { UNIVERSE_VAL_METRIC, UNIVERSE_GROWTH_METRIC } = await import("@/lib/pdDefaults");
  const [attr, pg] = legsOk ? await Promise.all([PD.pairAttribution(P.tickerA, P.tickerB, P.baskets), PD.pairPremiumGrowth(P.tickerA, P.tickerB, P.baskets, UNIVERSE_VAL_METRIC, UNIVERSE_GROWTH_METRIC)]) : [null, null];
  const every = String(spec.every ?? "none"), years = spec.years == null ? null : Number(spec.years);
  const series = async (xs: { time: string; value: number }[]) => {
    const h = await thinned(xs, every, years);
    return { now: lastVal(xs), as_of: xs.at(-1)?.time ?? null, ...(h ? { history: { dates: h.map((p) => p.time), values: h.map((p) => six(p.value)) } } : {}) };
  };
  return {
    ...P.head,
    signals: signals ?? { note: "Need at least 200 overlapping trading days to run signal analysis." },
    attribution: !legsOk ? { note: P.priceOnlyLegs.length ? "A leg off the workbook has no valuation." : "One name on two series has no attribution." }
      : attr ? { basis: attr.basis, multiple_part: await series(attr.mult), estimates_part: await series(attr.est), note: "Trailing 1-year change in ln(A/B), split into the multiple's part and the estimates' (FY2), log-%." }
      : { note: "No valuation basis both legs carry." },
    premium_growth: !legsOk ? null : pg ? { valuation_metric: UNIVERSE_VAL_METRIC, growth_metric: UNIVERSE_GROWTH_METRIC, premium_pct: await series(pg.premium), growth_gap_pp: await series(pg.growth) } : null,
    caution: "What followed each bucket in this pair's own history: a description of the past, not a forecast.",
  };
};

// ── The Long/Short Book (/book), its Matrix's Correlation view: the person's saved Book (lib/bookStore, as the page
// reads it), correlated over its window and bar size against its saved scope as the pool (the kernel's date axis is
// every series' days, so the pool moves the window: lib/bookRun), then each long against each short, the averages,
// "Most hedged first", the overall and the long leg against the short leg (lib/bookMatrix), each name weighted by its
// weight today in its leg's basket under the Book's weighting choice (lib/bookLegs). The live Book only.
const bookMatrix: ResearchRun = async (spec) => {
  const [BS, BD, BR, BM, BC, GS, DS, GU, EX, BB, BL, SP] = await Promise.all([
    import("@/lib/bookStore"), import("@/lib/bookDefaults"), import("@/lib/bookRun"), import("@/lib/bookMatrix"), import("@/lib/bookCorr"), import("@/lib/groupScope"), import("@/lib/dataService"), import("@/lib/globalUniverse"), import("@/lib/excludedTickers"),
    import("@shared/bookBaskets"), import("@/lib/bookLegs"), import("@/lib/serverPrefs"),
  ]);
  // Read again each run (the screens' worker outlives an edit to the Book; whenBookHydrated reads once).
  await BS.hydrateBook(true);
  const b = BS.getBook();
  const windowDays = spec.window == null ? b.window : Number(spec.window);
  if (!(BD.BOOK_WINDOWS as readonly number[]).includes(windowDays)) throw new Error(`window is ${BD.BOOK_WINDOWS.join(", ")} days`);
  const choice = <T extends string>(name: string, v: unknown, dflt: T, all: readonly T[]): T => {
    const x = String(v ?? dflt) as T;
    if (!all.includes(x)) throw new Error(`${name} is ${all.join(", ")}`);
    return x;
  };
  const freq = choice("freq", spec.freq, b.freq, BD.BOOK_FREQS);
  // The weights are the Book's two baskets' (docs/book-baskets-plan.md B2): the Book's weighting choice, read again each
  // run, or the scheme asked for (with that scheme's own rebalance, as picking it on the page sets).
  const saved = BB.normBookBasketChoice(await SP.loadServerPref(BB.BOOK_BASKETS_PREF));
  const weighting = choice("weighting", spec.weighting, saved.weighting, BB.BOOK_BASKET_SCHEMES);
  const basketChoice = weighting === saved.weighting ? saved : { ...saved, weighting, rebalance: BB.BOOK_BASKET_DEFAULT_REBALANCE[weighting] };
  const order = choice("order", spec.order, BD.MATRIX_CORR_DEFAULTS.order, BD.MATRIX_ORDERS);
  const shape = choice("shape", spec.shape, BD.MATRIX_CORR_DEFAULTS.shape, BD.MATRIX_SHAPES);
  const every = String(spec.every ?? "none");
  if (!["none", "week", "month"].includes(every)) throw new Error("every is none, week, month");
  const longs = b.longs, shorts = b.shorts;
  const bookSyms = [...longs.map((p) => p.t), ...shorts.map((p) => p.t)];
  if (!bookSyms.length) throw new Error("the Book is empty");
  if (shape === "ls" && (!longs.length || !shorts.length)) throw new Error("the matrix needs at least one long and one short (shape all reads the whole book)");
  if (bookSyms.length < 2) throw new Error("add at least two names to see how they move together");
  // The scope as the page holds it (lib/useGroupScope): its start, then the Book's saved scope. The workbook rows are
  // every workbook name with its reclassifications (the page's Universe filter is the open tab's); the Global rows the
  // Global Universe's, less the names hidden there.
  const wbRows = (await DS.getTickers()) as unknown as import("@/lib/groupScope").ScopeRow[];
  await (await import("@/lib/tickerTags")).hydrateTags(true);
  const [globalRows, hiddenGlobal] = await Promise.all([GU.loadEffectiveGlobalRecords().catch(() => []), EX.loadExcludedTickers("global")]);
  const globalMetas = (globalRows as unknown as import("@/lib/groupScope").ScopeRow[]).filter((r) => !hiddenGlobal.has(String(r.ticker).toUpperCase()));
  const st = { ...GS.initialScopeState(), ...(b.scope ? GS.savedScopeFields(b.scope) : {}) };
  const sel = { filters: st.filters as any, nations: st.nations, exchanges: st.exchanges, manual: st.manual, limit: st.limit, start: st.start };
  const members = GS.applyScope(GS.mergeScopePool(st.source, wbRows, globalMetas), sel);
  const candidates = BR.bookCandidates(members, bookSyms);
  const out = await BR.bookCorrRun({
    focus: BR.bookFocus(bookSyms, ""), candidates, bars: BR.bookWindowBars(windowDays, freq), freq, k: BR.bookKernelK(b.topK, bookSyms.length),
    earliest: BR.bookEarliestAt(longs, shorts), asOf: "", find: false,
  }, { workbookSet: new Set(wbRows.map((t) => String(t.ticker).toUpperCase())), cache: new Map() });
  const r = out!.result;
  const legSpecs = BL.bookLegSpecs(longs, shorts, basketChoice);
  const [wl, ws] = await Promise.all([BL.legWeightsFor(legSpecs.long, weighting), BL.legWeightsFor(legSpecs.short, weighting)]);
  if (!wl || !ws) throw new Error(`the legs' ${BB.BOOK_BASKET_SCHEME_LABELS[weighting].toLowerCase()} weights couldn't be read from the basket index`);
  const M = BM.bookMatrixOf(r, longs, shorts, { long: wl, short: ws }, order);
  const pairs = BM.bookPairsOf(r, longs, shorts);
  const avg = BM.avgRhoOf(pairs);
  const cellsOf = (row: string, cols: string[]) => Object.fromEntries(cols.filter((c) => c !== row).map((c) => [c, six(M.rho(row, c).rho)]));
  const legs = M.legs;
  const rolling = legs?.rolling.filter((p) => Number.isFinite(p.rho)) ?? [];
  const rollHist = await thinned(rolling.map((p) => ({ time: BC.dayToIso(p.day), value: p.rho })), every, null);
  const inBook = new Set(bookSyms);
  return {
    longs: longs.length, shorts: shorts.length, freq, window_days: windowDays, window_bars: BR.bookWindowBars(windowDays, freq),
    from: r.dateRange.from, to: r.dateRange.to, returns: r.observations, min_overlap: r.minOverlap,
    // A blank scope (nothing picked: the page's isBlank) leaves the book's names alone as the pool.
    scope: { source: st.source, names: members.length, ...(st.start === "blank" && !st.manual.size && !GS.hasScopeFilters(sel) ? { blank: true } : {}) },
    pool: r.candidateCount,
    weighting: BB.BOOK_BASKET_SCHEME_LABELS[weighting].toLowerCase(),
    weighting_rule: { long: BB.bookLegRuleText(legSpecs.long, basketChoice), short: BB.bookLegRuleText(legSpecs.short, basketChoice) },
    weights_now: { long: Object.fromEntries(Object.entries(wl).map(([t, w]) => [t, six(w)])), short: Object.fromEntries(Object.entries(ws).map(([t, w]) => [t, six(w)])) },
    ...(r.tooShort.some((t) => inBook.has(t)) ? { too_little_history: r.tooShort.filter((t) => inBook.has(t)) } : {}),
    ...(out!.report.missing.some((t) => inBook.has(t)) ? { no_prices: out!.report.missing.filter((t) => inBook.has(t)) } : {}),
    hedged: { avg_hedge_rho: six(avg.hedge), hedge_pairs: pairs.filter((p) => p.kind === "hedge").length, avg_same_side_rho: six(avg.same), same_side_pairs: pairs.filter((p) => p.kind !== "hedge").length },
    ...(longs.length && shorts.length ? { overall_long_vs_short: six(M.overall), overall_reads: BM.pairWords(M.overall, true) } : {}),
    legs: legs ? {
      rho: six(legs.rho), beta_longs_on_shorts: six(legs.beta), returns: legs.n, rolling_window_bars: legs.rollWindow,
      rolling_now: six(rolling.at(-1)?.rho), rolling_low: rolling.length ? six(Math.min(...rolling.map((p) => p.rho))) : null, rolling_high: rolling.length ? six(Math.max(...rolling.map((p) => p.rho))) : null,
      ...(rollHist ? { rolling: { every, dates: rollHist.map((p) => p.time), rho: rollHist.map((p) => six(p.value)) } } : {}),
    } : null,
    order: order === "hedged" ? "most hedged first" : "book order",
    ...(shape === "ls" ? {
      matrix: M.rowsL.map((l) => {
        const best = BM.bestAgainst(M.rho, l, M.S);
        return { long: l, avg_vs_shorts: six(M.avgOf(l, M.S)), best_short: best.best ? { ticker: best.best, rho: six(best.bestRho), reads: BM.pairWords(best.bestRho, true) } : null, rho: cellsOf(l, M.colsS) };
      }),
      shorts_avg_vs_longs: Object.fromEntries(M.colsS.map((c) => [c, six(M.avgOf(c, M.L))])),
    } : {
      whole_book: [...M.rowsL, ...M.colsS].map((t) => {
        const mine = M.side.get(t) === "long" ? M.L : M.S, theirs = M.side.get(t) === "long" ? M.S : M.L;
        return { ticker: t, side: M.side.get(t), avg_vs_other_side: six(M.avgOf(t, theirs)), avg_vs_same_side: six(M.avgOf(t, mine)), rho: cellsOf(t, [...M.rowsL, ...M.colsS]) };
      }),
    }),
    note: "ρ of the two names' returns over the window: a long and a short that move together hedge each other; two on one side that do are the same bet held twice. How they moved, not what comes next.",
  };
};

// ── Basket Performance (/basket-performance): every auto basket and saved list side by side, by the page's own code
// (lib/basketPerfRun): which baskets show, the benchmark, the member closes and each basket's own index, each basket's
// returns over the page's periods, its members' breadth, spread, best and worst, its Move z, in the page's sort; with
// `basket`, that basket's member table (each member's returns, z in the basket, vs the basket, and its valuation on
// `metric`: the value, its z against the basket's peers, its percentile against its own 5 years). A preset (a
// ready-made one, or one saved on the page) sets what it sets, then the settings given go on top, as on the page.
const basketPerformance: ResearchRun = async (spec) => {
  const [BD, BP, BPf, DS, UB, AB, { loadServerPref }, { foreignModeLabel }] = await Promise.all([
    import("@/lib/basketPerfDefaults"), import("@/lib/basketPerfRun"), import("@/lib/basketPerf"), import("@/lib/dataService"), import("@/lib/useBaskets"),
    import("@/lib/autoBaskets"), import("@/lib/serverPrefs"), import("@/lib/dataMode"),
  ]);
  // The page's list: useBaskets() = the saved lists, then the auto baskets.
  const saved = await UB.loadSavedBaskets();
  const allTickers = await DS.getTickers(); // waits for the reclassifications' first load (lib/reclassificationOverrides)
  await (await import("@/lib/tickerTags")).hydrateTags(true);
  await AB.refreshAutoBaskets();
  const baskets = [...saved, ...AB.getAutoBaskets()];
  const grouped = BP.basketSetsOf(baskets);
  let st = { ...BD.BASKET_PERF_DEFAULTS };
  let preset: Record<string, unknown> | null = null;
  if (spec.preset != null && String(spec.preset).trim()) {
    const want = String(spec.preset).trim().toLowerCase();
    const builtin = BD.BASKET_PERF_PRESETS.find((p) => p.name.toLowerCase() === want);
    const mine = builtin ? null : await loadServerPref<{ name?: string; config?: unknown; dataMode?: string }[]>(BD.BASKET_PERF_PRESETS_KEY).catch(() => null);
    const hit = builtin ?? (Array.isArray(mine) ? mine.find((p) => String(p?.name ?? "").trim().toLowerCase() === want) : undefined);
    if (!hit) {
      const names = [...BD.BASKET_PERF_PRESETS.map((p) => p.name), ...(Array.isArray(mine) ? mine.map((p) => String(p?.name ?? "")) : [])].filter(Boolean);
      throw new Error(`no preset "${spec.preset}" (presets: ${names.join("; ")})`);
    }
    // The page's apply: the preset's settings, the search box cleared.
    st = { ...st, ...BD.basketPerfSettingsFrom({ ...(hit.config as object), search: "" }) };
    const mode = builtin ? null : foreignModeLabel((hit as { dataMode?: string }).dataMode);
    preset = { name: hit.name, kind: builtin ? "ready-made" : "saved on the page", ...(mode ? { saved_in: `${mode} data` } : {}) };
  }
  // Basket sets by the page's key ("Auto Sub") or its label ("Subindustry").
  const setKey = (x: unknown) => {
    const v = String(x ?? "").trim().toLowerCase();
    const known = [...new Set([...Object.keys(BD.SET_SHORT), ...grouped.map(([k]) => k)])];
    const k = known.find((k) => k.toLowerCase() === v || (BD.SET_SHORT[k] ?? "").toLowerCase() === v);
    if (!k) throw new Error(`no basket set "${x}" (sets: ${known.map((k) => BD.SET_SHORT[k] ?? k).join(", ")})`);
    return k;
  };
  if (spec.sets != null) {
    if (!Array.isArray(spec.sets) || !spec.sets.length) throw new Error("sets is a list of basket sets");
    st.sets = [...new Set((spec.sets as unknown[]).map(setKey))];
  }
  if (spec.splits != null) st.splits = !!spec.splits;
  if (spec.custom_start != null && String(spec.custom_start)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(spec.custom_start)) || !Number.isFinite(BPf.isoToDay(String(spec.custom_start)))) throw new Error("custom_start is a date, YYYY-MM-DD");
    st.customStart = String(spec.custom_start);
  }
  if (spec.period != null) {
    const p = String(spec.period);
    if (!([...BPf.PERIODS, "custom"] as string[]).includes(p)) throw new Error(`period is ${[...BPf.PERIODS, "custom"].join(", ")}`);
    if (p === "custom" && !st.customStart) throw new Error("period custom needs custom_start");
    st.sortPeriod = p as typeof st.sortPeriod;
  }
  if (spec.weighting != null) {
    if (spec.weighting !== "basket" && spec.weighting !== "equal") throw new Error("weighting is basket, equal");
    st.weighting = spec.weighting;
  }
  if (spec.bench != null) {
    const v = String(spec.bench).trim();
    const fixed = ["universe", "universe-eq", "VNQ", "SPY"].find((x) => x.toLowerCase() === v.toLowerCase());
    // A basket as the benchmark: the page's lookup, an id first, then a name.
    const b = fixed ? null : baskets.find((x) => x.id === v) ?? baskets.find((x) => x.name === v) ?? baskets.find((x) => x.name.toLowerCase() === v.toLowerCase());
    if (!fixed && !b) throw new Error(`bench is universe, universe-eq, VNQ, SPY or a list: no list "${v}"`);
    st.bench = fixed ?? b!.id;
  }
  if (spec.search != null) st.search = String(spec.search);
  if (spec.metric != null) st.metric = String(spec.metric);
  const SORTS: Record<string, string> = { return: "ret", vs_bench: "vs", breadth: "breadth", spread: "spread", move_z: "z", name: "name", members: "n" };
  if (spec.sort_by != null) {
    const c = SORTS[String(spec.sort_by)];
    if (!c) throw new Error(`sort_by is ${Object.keys(SORTS).join(", ")}`);
    st.sortCol = c;
    if (spec.dir == null) st.sortDir = c === "name" ? "asc" : "desc"; // the page's header click
  }
  if (spec.dir != null) {
    if (spec.dir !== "asc" && spec.dir !== "desc") throw new Error("dir is asc, desc");
    st.sortDir = spec.dir;
  }
  const limit = spec.limit == null ? 25 : Number(spec.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("limit is a whole number from 1 to 500");
  // A saved preset's start that isn't a date: the page's load fails on it and shows nothing.
  if (st.customStart && !Number.isFinite(BPf.isoToDay(st.customStart))) throw new Error(`the preset's custom start "${st.customStart}" is not a date`);

  const shown = BP.shownBasketsOf(grouped, st.sets, st.splits, st.search);
  const benchBasket = BP.benchBasketOf(st.bench, allTickers, baskets);
  const memberSyms = BP.memberSymsOf(shown, benchBasket, st.bench);
  const seriesCache = new Map(), indexes = new Map<string, import("@/lib/basketPerf").Series | null>();
  await BP.loadBasketPerf({ memberSyms, shown, benchBasket, customStart: st.customStart, workbookSet: new Set(allTickers.map((t) => t.ticker.toUpperCase())) }, { seriesCache, indexCache: new Map(), indexes });
  const T = BP.basketPerfTable({ shown, memberSyms, seriesCache, indexes, customStart: st.customStart, sortPeriod: st.sortPeriod, weighting: st.weighting, bench: st.bench, benchBasket });
  const pc = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(2));
  const two = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
  const rets = (f: (p: import("@/lib/basketPerf").PeriodKey) => number) => Object.fromEntries(T.periods.map((p) => [p, pc(f(p))]));
  const nameOf = new Map(allTickers.map((t) => [t.ticker.toUpperCase(), t.name ?? ""]));
  const asOf = T.asOfDay === T.asOfDay ? BPf.dayToIso(T.asOfDay) : null;
  const sortLabel = Object.entries(SORTS).find(([, c]) => c === st.sortCol)?.[0] ?? (st.sortCol === "custom" || (BPf.PERIODS as string[]).includes(st.sortCol) ? `return ${st.sortCol}` : "return");
  const out: Record<string, unknown> = {
    ...(preset ? { preset } : {}),
    as_of: asOf,
    period: T.activeSort,
    ...(st.customStart && T.cs !== undefined ? { custom_start: st.customStart } : {}),
    weighting: st.weighting === "equal" ? "equal: each basket is its members' plain average" : "each basket's own index (its weighting)",
    bench: { name: BP.benchLabelOf(st.bench, benchBasket), returns_pct: rets((p) => T.benchRets[p]), ...(!benchBasket && st.bench !== "VNQ" && st.bench !== "SPY" ? { missing: true } : {}) },
    sorted_by: `${sortLabel} ${st.sortDir === "asc" ? "ascending" : "descending"}`,
    ...(st.search ? { search: st.search } : {}),
    baskets: T.rows.length,
    sets: BP.bySetOf(T.rows).map(([set, list]) => {
      const sorted = BP.sortBasketRows(list, st.sortCol, st.sortDir, T.activeSort);
      return {
        set: BD.SET_SHORT[set] ?? set, baskets: list.length,
        rows: sorted.slice(0, limit).map((r) => ({
          basket: BP.shortName(r.b), id: r.b.id, members: r.b.tickers.length, priced: r.summary.priced,
          returns_pct: rets((p) => r.rets[p]), vs_bench_pct: pc(r.vsBench),
          breadth_pct: Number.isFinite(r.summary.breadth) ? Math.round(r.summary.breadth * 100) : null, spread_pct: pc(r.summary.spread), move_z: two(r.moveZ),
          best: r.summary.top.map((m) => ({ ticker: m.t, return_pct: pc(m.ret) })), worst: r.summary.worst.map((m) => ({ ticker: m.t, return_pct: pc(m.ret) })),
          ...(r.noData ? { no_prices: true } : {}),
        })),
        ...(list.length > limit ? { more: list.length - limit } : {}),
      };
    }),
  };
  if (spec.basket != null && String(spec.basket).trim()) {
    const want = String(spec.basket).trim(), lw = want.toLowerCase();
    const r = T.rows.find((x) => x.b.id === want) ?? T.rows.find((x) => x.b.name === want) ?? T.rows.find((x) => x.b.name.toLowerCase() === lw || BP.shortName(x.b).toLowerCase() === lw);
    if (!r) throw new Error(`"${want}" is not among the baskets shown: its set is off, or the search leaves it out`);
    const tickers = [...new Set(r.b.tickers.map((t) => t.toUpperCase()))];
    const val = await BP.memberValuation(tickers, st.metric, asOf ?? undefined);
    const valZ = BP.memberValZ(val, tickers);
    // The member table as it opens: by the period's return, highest first.
    const order = BP.sortMemberRows(tickers, T.activeSort, "desc", { memberRet: T.memberRet, summary: r.summary, activeSort: T.activeSort, basketRets: r.rets, val, valZ });
    out.members = {
      basket: BP.shortName(r.b), id: r.b.id, metric: st.metric, members: order.length,
      rows: order.slice(0, limit).map((t) => ({
        ticker: t, ...(nameOf.get(t) ? { name: nameOf.get(t) } : {}), returns_pct: rets((p) => T.memberRet(t, p)),
        vs_basket_pct: pc(T.memberRet(t, T.activeSort) - r.rets[T.activeSort]), z_in_basket: two(r.summary.z.get(t)),
        value: six(val.v.get(t)), value_z_vs_peers: two(valZ.get(t)), own_5y_percentile: Number.isFinite(val.pct.get(t) ?? NaN) ? Math.round(val.pct.get(t)! * 100) : null,
      })),
      ...(order.length > limit ? { more: order.length - limit } : {}),
    };
  }
  out.note = "Returns to the last close (as_of) over each period. Breadth: the share of priced members up over the period; spread: best member minus worst; Move z: how unusual the move is against the basket's own history. What happened, not what comes next.";
  return out;
};

// ── Rates Forward (/rates-forward): the page's own readings (lib/ratesForward) on the Treasury curve: its forward
// path today, 30 and 90 days back, the cuts it prices, the 2-year, the 10-year split into expectations and term
// premium, the 2s10s, and the convexity score now with its parts and where it stands in its last 10 years (on daily,
// weekly or monthly points, the page's switch); `history` adds the score's line.
const ratesForward: ResearchRun = async (spec) => {
  const [RF, RD] = await Promise.all([import("@/lib/ratesForward"), import("@/lib/ratesForwardDefaults")]);
  const freq = String(spec.score_freq ?? RD.SCORE_FREQ_DEFAULT);
  if (!(RD.SCORE_FREQS as readonly string[]).includes(freq)) throw new Error(`score_freq is ${RD.SCORE_FREQS.join(", ")}`);
  const d = await RF.loadRatesForward();
  const r = RF.ratesForwardReadings(d, freq as import("@/lib/ratesForward").ScoreFreq);
  if (!r.latestDate) throw new Error("no Treasury yields: the FRED series didn't load");
  const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(3));
  const bp = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100));
  const one = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(1));
  const curve = (c: { date: string; curve: import("@/lib/ratesForward").CurvePoint[] }) => ({ date: c.date, forward_pct: c.curve.map((p) => pct(p.forward)), zero_pct: c.curve.map((p) => pct(p.spot)) });
  const f = r.forwardScenarios;
  const st = r.scoreStats;
  return {
    as_of: r.latestDate,
    spot_curve: RF.getSpotRates(d.allSeries, r.latestDate).map((t) => ({ tenor: t.tenor.label, years: +t.tenor.years.toFixed(4), pct: pct(t.rate) })),
    forward_curve: f ? { horizons_years: f.today.curve.map((p) => p.years), today: curve(f.today), "30_days_ago": curve(f.d30), "90_days_ago": curve(f.d90) } : null,
    three_month_bill_pct: pct(r.spot3m),
    cuts_priced: r.cutImplied ? { by_12_months: r.cutImplied.cuts12 == null ? null : +r.cutImplied.cuts12.toFixed(2), by_24_months: +r.cutImplied.cuts24.toFixed(2), drop_12_months_bp: one(r.cutImplied.drop12bp), drop_24_months_bp: one(r.cutImplied.drop24bp), cut_bp: RF.BASIS_POINTS_PER_CUT } : null,
    two_year: r.twoYearInfo ? { pct: pct(r.twoYearInfo.latest), date: r.twoYearInfo.time, change_30d_bp: bp(r.twoYearInfo.d30), change_90d_bp: bp(r.twoYearInfo.d90) } : null,
    ten_year: {
      pct: pct(r.tenDecompInfo.ten?.value), date: r.tenDecompInfo.ten?.time ?? null,
      term_premium_pct: pct(r.tenDecompInfo.tp?.value), expectations_pct: pct(r.tenDecompInfo.exp?.value), fitted_pct: pct(r.tenDecompInfo.fitted?.value),
      parts_date: r.tenDecompInfo.tp?.time ?? null, term_premium_change_30d_bp: bp(r.tenDecompInfo.tp30), expectations_change_30d_bp: bp(r.tenDecompInfo.exp30),
    },
    two_ten: r.twoTenInfo ? { pct: pct(r.twoTenInfo.latest), date: r.twoTenInfo.time, change_30d_bp: bp(r.twoTenInfo.d30), change_90d_bp: bp(r.twoTenInfo.d90) } : null,
    convexity: { score: one(r.convexityScore.score), regime: r.convexityScore.regime, parts: r.convexityScore.components.map((c) => ({ part: c.label, score: one(c.score), reading: c.reason })) },
    score_history: st ? { points: freq, count: st.points, since: st.startDate, low: one(st.min), p25: one(st.p25), median: one(st.p50), p75: one(st.p75), high: one(st.max), today: one(st.today), percentile: one(st.percentile) } : null,
    ...(spec.history ? { score_line: { points: freq, dates: r.scoreHistory.map((p) => p.time), score: r.scoreHistory.map((p) => p.value) } } : {}),
    note: "The forward curve is what the Treasury curve prices, bootstrapped as the page does; the convexity score is the page's reading of four parts (forward path, 2-year direction, term premium, 2s10s), each −100 to 100. What is priced now, not a forecast. The 30- and 90-day changes are the page's: they look back 44 and 131 calendar days (its 1.45 × the days); the score's history looks back 30.",
  };
};

// ── Event Lab › Guidance walk (/guidance-walk): the page's own code (lib/guidanceWalkRun; the walk shared/guidanceWalk).
// One company's guidance for one metric family print by print (the low–high band and midpoint), the Street's FY1 at
// those prints and the fiscal-year actual, and the per-year table: initial guide → latest, raises and cuts, actual vs
// initial, latest and the Street at issuance. From the uploaded fundamentals, through the concept map.
const guidanceWalk: ResearchRun = async (spec) => {
  const [GW, GD, MC, DS] = await Promise.all([
    import("@/lib/guidanceWalkRun"), import("@/lib/guidanceDefaults"), import("@/lib/metricCatalog"), import("@/lib/dataService"),
  ]);
  const [catalog, tickers] = await Promise.all([MC.loadMetricCatalog(), DS.getTickers()]);
  const companies = GW.guidedCompanies(catalog, tickers as import("@/lib/dataService").TickerMeta[]);
  const fam = spec.family == null ? null : String(spec.family);
  if (fam != null && !GD.FAMILIES.some((f) => f.key === fam)) throw new Error(`family is ${GD.FAMILIES.map((f) => f.key).join(", ")}`);
  const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +(v * 100).toFixed(2));
  if (!companies.length) {
    return { companies: [], note: "No uploaded fundamentals carry guidance rows yet (Data Management › Fundamentals, mapped under Guidance in the concept editor)." };
  }
  // As the page opens: the first company A→Z, its first guided family.
  const ticker = spec.ticker == null ? companies[0].ticker : upper(spec.ticker);
  const company = companies.find((c) => c.ticker === ticker);
  if (!company) throw new Error(`${ticker}'s fundamentals map no guidance rows: ${companies.length} names' do (run with no ticker for the list)`);
  const families = GW.guidedFamilies(ticker);
  const family = fam == null ? families[0] : families.find((f) => f.key === fam);
  if (!family) throw new Error(`${ticker} is guided on ${families.map((f) => f.key).join(", ")}, not ${fam}`);
  const loaded = await GW.loadWalk(ticker, family);
  const list = spec.ticker == null ? { companies: companies.map((c) => ({ ticker: c.ticker, name: c.name, families: GW.guidedFamilies(c.ticker).map((f) => f.key) })) } : {};
  if (!loaded || !loaded.rows.length) {
    return { company, family: family.key, families: families.map((f) => f.key), prints: [], years: [], ...list, note: `No guidance prints for ${ticker} on this metric.` };
  }
  const counts = GW.walkCounts(loaded);
  const band = (p: import("@shared/guidanceWalk").GuidancePrint, at: string) => ({ low: six(p.low), high: six(p.high), mid: six(p.mid), at });
  return {
    as_of: loaded.rows.at(-1)?.date ?? null,
    company, family: family.key, label: family.label, street: family.fy1, series: loaded.valueMetric,
    families: families.map((f) => f.key), fye_month: loaded.fyeMonth,
    guidance_prints: counts.prints, years_with_actual: counts.yearsWithActual,
    ...(spec.prints === false ? {} : {
      prints: loaded.rows.map((r) => ({
        date: r.date, quarter: r.label, low: six(r.low), high: six(r.high), mid: six(r.mid), street: six(r.street), actual: six(r.actual),
        ...(r.actualLabel ? { actual_for: r.actualLabel } : {}),
      })),
    }),
    years: GW.walkYears(loaded).map(({ w, fy, street, initialAt, latestAt, actualVsStreet }) => ({
      fy,
      initial: { ...band(w.initial, initialAt), ...(w.initialIsTrue ? {} : { first_on_file: true }) },
      latest: w.prints.length > 1 ? band(w.latest, latestAt) : null,
      mid_vs_initial_pct: pct(w.midVsInitial), raises: w.raises, cuts: w.cuts,
      street_at_issuance: six(street),
      actual: w.actual ? six(w.actual.value) : null, ...(w.actual ? {} : { pending: true }),
      actual_vs_initial_pct: pct(w.actualVsInitial), actual_vs_latest_pct: pct(w.actualVsLatest), actual_vs_street_pct: pct(actualVsStreet),
    })),
    ...list,
    note: [
      "A year's initial guide is the print issued with the prior fourth quarter; later prints are its updates.",
      "first_on_file: the sheet starts mid-year, so the initial is only the first print on file, and its actual vs initial is not part of the metric.",
      "The Street is the workbook's FY1 consensus about 30 calendar days after the initial guide. What guidance did, not a forecast.",
    ].join(" "),
  };
};

// ── Charts › Patterns panel: the pane's own code (lib/chartPatternsRun; the detector lib/detectChartPatterns; the
// panel's choices lib/patternChoices). The chart patterns a daily Charts pane finds on the name's candles with the
// panel's settings: what it draws (in "Main lines only", Charts' default, the two key ones), how many it found, and
// the panel's most relevant five. Read with hindsight: the catalog's `patterns` entry says what in it reads later bars.
const chartPatterns: ResearchRun = async (spec) => {
  const [PC, PR, CO, KT, CAT] = await Promise.all([
    import("@/lib/patternChoices"), import("@/lib/chartPatternsRun"), import("@/lib/chartOhlc"), import("@/lib/keyTechnicals"),
    import("@shared/indicatorCatalog.json"),
  ]);
  const ticker = upper(spec.ticker);
  if (!ticker) throw new Error("ticker: the name on the chart");
  const D = PC.defaultPatternSettings();
  const timeframe = spec.timeframe == null ? D.timeframe : String(spec.timeframe);
  if (!PC.TIMEFRAMES.some((t) => t.key === timeframe)) throw new Error(`timeframe is ${PC.TIMEFRAMES.map((t) => t.key).join(", ")}`);
  const num = (v: unknown, d: number, b: { min: number; max: number; step: number }, name: string) => {
    const n = v == null ? d : Number(v);
    if (!Number.isInteger(n) || n < b.min || n > b.max || (n - b.min) % b.step) throw new Error(`${name} is a whole number from ${b.min} to ${b.max}${b.step > 1 ? ` in steps of ${b.step}` : ""} (the panel's slider)`);
    return n;
  };
  const sensitivity = num(spec.sensitivity, D.sensitivity, PC.PATTERN_BOUNDS.sensitivity, "sensitivity");
  const maxPatterns = num(spec.max_patterns, D.maxPatterns, PC.PATTERN_BOUNDS.maxPatterns, "max_patterns");
  const lookbackBars = num(spec.lookback_bars, D.lookbackBars, PC.PATTERN_BOUNDS.lookbackBars, "lookback_bars");
  const keys = PC.PATTERN_LIST.map((p) => p.key);
  let perPattern: Record<string, boolean> | undefined;
  if (spec.patterns != null) {
    const want = [...new Set((spec.patterns as unknown[]).map(String))];
    const bad = want.filter((k) => !keys.includes(k));
    if (bad.length) throw new Error(`patterns are ${keys.join(", ")}: not ${bad.join(", ")}`);
    if (!want.length) throw new Error("patterns: at least one");
    perPattern = Object.fromEntries(keys.map((k) => [k, want.includes(k)]));
  }
  const keyLinesOnly = spec.main_lines_only !== false;
  const keyLb = spec.key_lookback == null ? Math.max(1, Math.floor(KT.KEY_DEFAULTS.lookbackBars)) : Number(spec.key_lookback);
  if (!Number.isInteger(keyLb) || keyLb < 1 || keyLb > 500) throw new Error("key_lookback is a whole number from 1 to 500 (Charts' \"Breaks in last\")");
  const s = { ...D, enabled: true, sensitivity, maxPatterns, lookbackBars, timeframe: timeframe as typeof D.timeframe, showMostRelevant: spec.most_relevant !== false, ...(perPattern ? { perPattern } : {}) };
  // A daily Charts pane's candles: the name's own bars over its whole history, else the workbook axis's.
  const ohlc = await CO.chartOhlc(ticker);
  const r = PR.detectPanePatterns(PR.patternBarsOf(ohlc, []), s, { keyLinesOnly, keyLb });
  if (!r.bars.length) throw new Error(`${ticker}: no bars`);
  const at = (i: number) => r.bars[Math.max(0, Math.min(r.bars.length - 1, i))]?.time ?? null;
  const side = (d: number) => (d > 0 ? "bullish" : d < 0 ? "bearish" : "neutral");
  const catalog = ((CAT as { default?: unknown }).default ?? CAT) as { entries: Array<{ id: string; looksAhead?: string; instead?: string[] }> };
  const entry = catalog.entries.find((e) => e.id === "patterns") ?? null;
  return {
    ticker, as_of: r.bars.at(-1)!.time, timeframe, bars: r.bars.length,
    settings: { sensitivity, max_patterns: maxPatterns, lookback_bars: lookbackBars, main_lines_only: keyLinesOnly, ...(keyLinesOnly ? { key_lookback: keyLb } : {}), ...(perPattern ? { patterns: keys.filter((k) => perPattern![k]) } : {}) },
    detected: r.detected,
    ...(r.bars.length < 40 ? { too_few: `the detector needs 40 ${timeframe === "weekly" ? "weeks" : timeframe === "monthly" ? "months" : "bars"}; there are ${r.bars.length}` } : {}),
    drawn: r.patterns.map((p) => ({
      pattern: p.key, label: p.label, direction: side(p.direction), confidence: six(p.confidence), start: at(p.startIdx), end: at(p.endIdx),
      ...(p.neckline != null && Number.isFinite(p.neckline) ? { trigger: six(p.neckline) } : {}), ...(p.target != null && Number.isFinite(p.target) ? { target: six(p.target) } : {}),
    })),
    ...(s.showMostRelevant ? { most_relevant: r.relevant.map((x: any) => ({ label: x.label, direction: side(x.direction), relevance: six(x.relevance), confidence: six(x.components.confidence), recency: six(x.components.recency), proximity: six(x.components.proximity) })) } : {}),
    note: [
      timeframe === "both" ? "Both detects on daily bars, as Charts does (no weekly pass is drawn)." : "",
      keyLinesOnly ? "drawn: the two key patterns Charts' \"Main lines only\" draws (main_lines_only: false lists every one found)." : "drawn: every pattern found, as Charts draws them with \"Main lines only\" off.",
      `Read with hindsight, never by an alert: ${entry?.looksAhead ?? "the detector reads later bars"}`,
      entry?.instead?.length ? `For a reading as of each bar, see the alert engine's ${entry.instead.join(" and ")}.` : "",
    ].filter(Boolean).join(" "),
  };
};

// ── Charts › Similar Setups panel: the panel's own code (lib/chartSimilarSetups; its choices lib/chartSimilarDefaults).
// Today's six signals on a name (distance from its 50- and 200-bar averages, 1M and 3M return, 30-day volatility, RSI),
// each z-scored against the name's own history; the past bars nearest them, and what followed: the matches' forward
// 1M / 3M / 6M / 1Y against every candidate's (the base rates). On the chart's bar size: weekly and monthly charts
// match on their completed weeks and months, daily and hourly ones on days.
const chartSimilarSetups: ResearchRun = async (spec) => {
  const [CD, CS, DS, TS, { holidayCalendarFor }] = await Promise.all([
    import("@/lib/chartSimilarDefaults"), import("@/lib/chartSimilarSetups"), import("@/lib/dataService"), import("@/lib/useTableSort"),
    import("@shared/usMarketCalendar"),
  ]);
  const ticker = upper(spec.ticker);
  if (!ticker) throw new Error("ticker: the name on the chart");
  const bars = spec.bars == null ? "daily" : String(spec.bars);
  if (bars !== "daily" && bars !== "weekly" && bars !== "monthly") throw new Error("bars is daily, weekly or monthly (an hourly chart matches on days)");
  const topN = spec.top_n == null ? CD.CHART_SIMILAR_DEFAULTS.topN : Number(spec.top_n);
  if (!CD.SIMILAR_TOP_NS.includes(topN)) throw new Error(`top_n is ${CD.SIMILAR_TOP_NS.join(", ")} (the panel's N)`);
  const ex = spec.exclude_last == null ? CD.SIMILAR_EXCLUDE.find((x) => x.days === CD.CHART_SIMILAR_DEFAULTS.excludeLast) : CD.SIMILAR_EXCLUDE.find((x) => x.label === String(spec.exclude_last));
  if (!ex) throw new Error(`exclude_last is ${CD.SIMILAR_EXCLUDE.map((x) => x.label).join(", ")}`);
  const signals = spec.signals == null ? [...CD.SIGNAL_KEYS] : [...new Set((spec.signals as unknown[]).map(String))];
  const bad = signals.filter((k) => !(CD.SIGNAL_KEYS as string[]).includes(k));
  if (bad.length) throw new Error(`signals are ${CD.SIGNAL_KEYS.join(", ")}: not ${bad.join(", ")}`);
  if (!signals.length) throw new Error("signals: at least one");
  const keys = ["date", "distance", "fwd1M", "fwd3M", "fwd6M", "fwd1Y", ...CD.SIGNAL_KEYS.map((k) => `z:${k}`)];
  const sortBy = spec.sort_by == null ? null : String(spec.sort_by);
  if (sortBy != null && !keys.includes(sortBy)) throw new Error(`sort_by is ${keys.join(", ")} (left out: nearest first)`);
  const sortDir = spec.sort_dir == null ? "desc" : String(spec.sort_dir);
  if (sortDir !== "asc" && sortDir !== "desc") throw new Error("sort_dir is asc or desc");
  // The panel's own load: the name's bars on the date axis, as Charts hands them to it (choice A1).
  const ohlc = (await DS.getOhlcData(ticker, { slim: true })).map((bar) => ({ time: bar.time, close: bar.close }));
  if (!ohlc.length) throw new Error(`${ticker}: no bars`);
  const SP = CS.SIM_PARAMS[bars];
  const series = bars === "daily" ? ohlc : CS.periodBars(ohlc, bars, holidayCalendarFor(ticker));
  const res = CS.computeSimilarSetups({ ticker, ohlc, topN, excludeLast: ex.days, enabledSignals: new Set(signals as import("@/lib/chartSimilarDefaults").SignalKey[]), simBars: bars });
  if (!res) throw new Error(`${ticker}: no match. It needs at least ${SP.min} ${bars === "daily" ? "daily" : bars === "weekly" ? "completed weekly" : "completed monthly"} bars (it has ${series.length}) and every chosen signal readable on the last one`);
  const fin = (v: number) => (Number.isFinite(v) ? six(v) : null);
  const stats = (s: import("@/lib/chartSimilarSetups").ForwardStats | null) => s && {
    median: fin(s.median), mean: fin(s.mean), p25: fin(s.p25), p75: fin(s.p75), n: s.n,
    up_pct: fin(s.hitRateLong), down_pct: fin(s.hitRateShort), base_up_pct: fin(s.baseLong), base_down_pct: fin(s.baseShort), base_n: s.baseN,
  };
  const rows = sortBy ? TS.sortRowsBy(res.matches, (m, k) => CS.similarMatchValue(res, m, k), sortBy, sortDir as "asc" | "desc") : res.matches;
  return {
    ticker, as_of: series.at(-1)!.time, bars, exclude_last: ex.label, top_n: topN, candidates: res.total,
    today: res.enabledList.map((k, i) => ({ signal: k, label: CD.SIGNAL_LABELS[k], z: fin(res.todayZ[i]) })),
    forward: Object.fromEntries((["1M", "3M", "6M", "1Y"] as const).map((h, i) => [h, { bars: SP.fwd[i], ...(stats(res[`h${h}`]) ?? { n: 0 }) }])),
    matches: rows.map((m) => ({
      date: m.date, distance: fin(m.distance), z: Object.fromEntries(res.enabledList.map((k, i) => [k, fin(m.zVec[i])])),
      fwd_1m_pct: fin(m.fwd1M), fwd_3m_pct: fin(m.fwd3M), fwd_6m_pct: fin(m.fwd6M), fwd_1y_pct: fin(m.fwd1Y),
    })),
    note: [
      `Each signal is z-scored against ${ticker}'s own history; matches are the past ${bars === "daily" ? "days" : bars === "weekly" ? "weeks" : "months"} nearest today's z's (Euclidean distance),`,
      `none from the last ${ex.label}. Forward returns are the close ${SP.fwd.join(" / ")} ${SP.unit} on; up_pct and down_pct are the matches',`,
      "base_ the share of every candidate. What followed similar setups before, not a forecast.",
    ].join(" "),
  };
};

// ── Event Lab › Fundamental drivers (/fundamental-drivers): the page's own code (lib/driversRun; the kernel and loader
// lib/fundamentalDrivers). Which reported KPI moves the stock, and which way: the print-day reaction (or a metric's change
// across the print) regressed on each KPI's reading at every print, one row per KPI × measure, ranked as the page's
// table ranks them (|t|), with the slope per 1σ, r, R², ρ, the hit rate, the partial r beyond the headline surprise and
// what the latest print implied. One company, as the page opens, or a group pooled after a within-name z.
const fundamentalDrivers: ResearchRun = async (spec) => {
  const [FD, DC, DR, FP, DS, MV, TS, UB, AB] = await Promise.all([
    import("@/lib/fundamentalDrivers"), import("@/lib/driverChoices"), import("@/lib/driversRun"), import("@/lib/fundamentalPeriods"),
    import("@/lib/dataService"), import("@/lib/metricView"), import("@/lib/useTableSort"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"),
  ]);
  const D = DC.DEFAULT_DRIVER_CFG;
  const view = spec.view == null ? "ticker" : String(spec.view);
  if (view !== "ticker" && view !== "group") throw new Error("view is ticker or group");
  const measure = spec.measure == null ? D.measure : String(spec.measure);
  if (measure !== "best" && !(DC.DRIVER_MEASURES as string[]).includes(measure)) throw new Error(`measure is best, ${DC.DRIVER_MEASURES.join(", ")}`);
  const horizon = spec.horizon == null ? D.horizon : String(spec.horizon);
  if (!(DC.DRIVER_HORIZONS as string[]).includes(horizon)) throw new Error(`horizon is ${DC.DRIVER_HORIZONS.join(", ")}`);
  const benchmark = spec.benchmark == null ? "SPY" : upper(spec.benchmark);
  if (!DC.BENCHMARKS.includes(benchmark)) throw new Error(`benchmark is ${DC.BENCHMARKS.join(", ")}`);
  const minN = spec.min_n == null ? D.minN : Number(spec.min_n);
  if (!Number.isInteger(minN) || minN < 3 || minN > 40) throw new Error("min_n is a whole number from 3 to 40 (the page's Min prints)");
  const sortBy = spec.sort_by == null ? "abst" : String(spec.sort_by);
  if (!DR.DRIVER_COLUMNS.some((c) => c.key === sortBy)) throw new Error(`sort_by is ${DR.DRIVER_COLUMNS.map((c) => c.key).join(", ")}`);
  const sortDir = spec.sort_dir == null ? "desc" : String(spec.sort_dir);
  if (sortDir !== "asc" && sortDir !== "desc") throw new Error("sort_dir is asc or desc");
  const limit = spec.limit == null ? 25 : Number(spec.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("limit is a whole number from 1 to 500");
  if (spec.change != null && spec.change !== "pct" && spec.change !== "level") throw new Error("change is pct or level");
  const yView = MV.metricView(spec.metric == null ? "close" : String(spec.metric), spec.change ?? undefined);
  const yIsM = !yView.isPrice;
  const { cfg, effHorizon, effExcess } = DR.driversCfgOf({
    measure: measure as import("@/lib/driverChoices").DriverMeasure | "best", horizon: horizon as import("@/lib/driverChoices").DriverHorizon,
    excess: !!spec.excess, control: spec.control !== false, minN, view, yIsM,
  });
  // The names: the page's covered names (uploaded fundamentals), in the workbook's order.
  const [covered, wb] = await Promise.all([FP.fundamentalTickers(), DS.getTickers()]);
  const coveredList = (wb as { ticker: string }[]).map((t) => String(t.ticker)).filter((t) => covered.has(t.toUpperCase()));
  let targets: string[], scope: string, leftOut: string[] = [];
  if (view === "ticker") {
    if (spec.list != null || (Array.isArray(spec.tickers) && spec.tickers.length)) throw new Error("one company: ticker (a list or tickers is for the group view)");
    // As the page opens: the first covered name.
    const t = spec.ticker == null ? coveredList[0] : upper(spec.ticker);
    if (!t) throw new Error("No uploaded fundamentals yet (Data Management › Fundamentals)");
    if (!covered.has(t)) throw new Error(`${t} has no uploaded fundamentals: ${covered.size} names do`);
    targets = [t]; scope = t;
  } else {
    if (spec.ticker != null) throw new Error("the group view takes a list or tickers, not ticker");
    if (spec.list != null && Array.isArray(spec.tickers) && spec.tickers.length) throw new Error("names: a list or tickers, one of the two");
    let names: string[];
    if (spec.list != null) {
      await UB.loadSavedBaskets();
      await (await import("@/lib/tickerTags")).hydrateTags(true);
      await AB.refreshAutoBaskets();
      const b = UB.findBasketSync(String(spec.list));
      if (!b) throw new Error(`no list "${spec.list}"`);
      names = [...b.tickers]; scope = `the list ${b.name}`;
    } else if (Array.isArray(spec.tickers) && spec.tickers.length) {
      names = [...new Set((spec.tickers as unknown[]).map(upper).filter(Boolean))]; scope = "the names given";
    } else { names = coveredList; scope = "every name with uploaded fundamentals"; }
    targets = names.filter((t) => covered.has(t.toUpperCase()));
    leftOut = names.filter((t) => !covered.has(t.toUpperCase()));
    if (!targets.length) throw new Error("No covered company in the scope.");
  }
  const inputs = await FD.loadDriverInputs(targets, { benchmark, ...(yIsM ? { measure: { metric: yView.metric, mode: yView.mode } } : {}) });
  const result = FD.computeDrivers(inputs, cfg);
  const runM = inputs.measure ?? null;
  const rows = TS.sortRowsBy(result.rows, DR.driverSortValue, sortBy, sortDir as "asc" | "desc");
  return {
    as_of: result.lastPrint, view, scope,
    names: {
      analysed: inputs.tickers.map((t) => t.ticker),
      ...(inputs.skipped.length ? { skipped: inputs.skipped } : {}),
      ...(leftOut.length ? { no_fundamentals: leftOut } : {}),
    },
    reaction: DR.driversYLabel(runM, effHorizon, effExcess, inputs.benchmark ?? benchmark),
    ...(runM ? { metric: runM.metric, change: runM.mode, unit: runM.unit } : {}),
    measure: measure === "best" ? "best of each KPI's measures" : DC.DRIVER_MEASURE_LABELS[measure as import("@/lib/driverChoices").DriverMeasure],
    horizon: DC.DRIVER_HORIZON_LABELS[effHorizon], excess: effExcess, ...(effExcess ? { benchmark: inputs.benchmark } : {}),
    control: cfg.control, min_n: minN,
    prints: result.prints, first_print: result.firstPrint, last_print: result.lastPrint,
    rows_total: rows.length, expected_false: six(result.expectedFalse),
    rows: rows.slice(0, limit).map((r) => ({
      ...(r.ticker ? { ticker: r.ticker } : { names: r.names }),
      kpi: r.label, group: r.group, measure: DC.DRIVER_MEASURE_LABELS[r.measure], n: r.n, ...(r.thin ? { thin: true } : {}),
      slope: six(r.slope), r: six(r.r), r2: six(r.r2), t: six(r.t), rho: six(r.rho), hit_pct: r.hit == null ? null : six(r.hit * 100), partial_r: six(r.partialR),
      latest: r.latest ? { ticker: r.latest.ticker, period: r.latest.period, report_date: r.latest.reportDate, x: six(r.latest.x), z: six(r.latest.z), implied: six(r.latest.implied) } : null,
    })),
    ...(rows.length > limit ? { more: rows.length - limit } : {}),
    note: [
      "slope = the reaction per +1σ of the KPI's reading (a group: the within-name z). thin: fewer than 10 prints.",
      `expected_false = how many rows with |t| ≥ 2 a world with no drivers would give by chance (rows × 0.05).`,
      "A regression on past prints, not a forecast.",
    ].join(" "),
  };
};

// ── Pair Rank › Ratios (/pair-rank's Ratios tab, /pair-ratios): the tab's own code (lib/pairRatiosRun; the screen
// lib/pairRatios). Every pair of the legs on one metric: the ratio now, its z against its own lookback, its mean and
// spread, and its 30- and 90-day changes, with the tab's filters, sort and search. Legs: a saved list or auto basket,
// typed tickers, or every workbook name (hidden names out), plus baskets as legs of their own.
const pairRatios: ResearchRun = async (spec) => {
  const [PR, PRR, PD, DS, WB, UB, AB, GD] = await Promise.all([
    import("@/lib/pairRatios"), import("@/lib/pairRatiosRun"), import("@/lib/pairRatiosDefaults"), import("@/lib/dataService"),
    import("@/lib/fetchWorkbookTickers"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"), import("@/lib/fetchGlobalDates"),
  ]);
  const D = PD.PAIR_RATIOS_DEFAULTS;
  const metric = String(spec.metric ?? D.metric);
  const lookback = String(spec.lookback ?? D.lookback);
  const lb = PD.LOOKBACK_OPTIONS.find((o) => o.value === lookback);
  if (!lb) throw new Error(`lookback is ${PD.LOOKBACK_OPTIONS.map((o) => o.value).join(", ")} (the tab's choices)`);
  const z = spec.z == null ? D.zThreshold : Number(spec.z);
  if (!PD.Z_THRESHOLDS.includes(z)) throw new Error(`z is ${PD.Z_THRESHOLDS.join(", ")} (the tab's thresholds)`);
  const sortBy = String(spec.sort_by ?? D.sortBy);
  const sort = PD.RATIO_SORTS.find((o) => o.value === sortBy);
  if (!sort) throw new Error(`sort_by is ${PD.RATIO_SORTS.map((o) => o.value).join(", ")}`);
  const filterMode = spec.extreme_only ? "extreme" : D.filterMode;
  const limit = spec.limit == null ? 25 : Number(spec.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("limit is a whole number from 1 to 500");
  // The tab's value filters: a range a column, as its min / max boxes hold them.
  const COLS = ["z", "ratio", "change_30d", "change_90d", "mean", "std"] as const;
  const f = (spec.filters ?? {}) as Record<string, { min?: number; max?: number }>;
  for (const k of Object.keys(f)) if (!(COLS as readonly string[]).includes(k)) throw new Error(`filters are ${COLS.join(", ")}`);
  const vf = (k: (typeof COLS)[number]) => ({ min: f[k]?.min == null ? "" : String(f[k].min), max: f[k]?.max == null ? "" : String(f[k].max) });
  // The legs, as Pair Rank's scope hands them to the tab.
  if (spec.list != null && Array.isArray(spec.tickers) && spec.tickers.length) throw new Error("names: a list or tickers, one of the two");
  const needLists = spec.list != null || (Array.isArray(spec.basket_legs) && spec.basket_legs.length > 0);
  if (needLists) {
    // findBasketSync reads the saved lists and the auto baskets these load.
    await UB.loadSavedBaskets();
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
  }
  let names: string[], scope = "every workbook name";
  if (spec.list != null) {
    const b = UB.findBasketSync(String(spec.list));
    if (!b) throw new Error(`no list "${spec.list}"`);
    names = [...b.tickers]; scope = `the list ${b.name}`;
  } else if (Array.isArray(spec.tickers) && spec.tickers.length) {
    names = [...new Set((spec.tickers as unknown[]).map(upper).filter(Boolean))]; scope = "the names given";
  } else names = (await WB.fetchWorkbookTickers()).map((t) => String(t.ticker));
  const asked = ((spec.basket_legs ?? []) as unknown[]).map((x) => {
    const b = UB.findBasketSync(String(x));
    if (!b) throw new Error(`no list "${x}" to use as a leg`);
    return b;
  });
  const legBaskets = PRR.chosenBasketLegs(asked.map((b) => b.id), asked);
  if (spec.basket_pairs_only && !legBaskets.length) throw new Error("basket_pairs_only is for basket legs");
  const tickerList = PRR.ratioTickers(names);
  const legKeys = PRR.basketLegKeys(legBaskets), labelOf = PRR.basketLegLabels(legBaskets);
  if (tickerList.length < 2) throw new Error("Ratios needs two legs or more");
  const [data, dates, wb] = await Promise.all([PRR.loadRatioData(tickerList, metric, legBaskets, () => {}), GD.fetchGlobalDates(), DS.getTickers()]);
  const wbSet = new Set((wb as { ticker: string }[]).map((t) => String(t.ticker).toUpperCase()));
  let all: import("@/lib/pairRatiosRun").RatioPair[] = [], used: string[] = [];
  if (data.size >= 2 && dates.length) {
    const { legs, screen } = PRR.ratioScreenOf(data, dates, tickerList, legKeys, metric, lookback, !!spec.basket_pairs_only);
    used = legs;
    all = PRR.ratioRowsOf(PR.screenRatios(screen), legs, legKeys, labelOf);
  }
  const filtered = PRR.filterRatioPairs(all, {
    filterMode, sortBy, zThreshold: z,
    vfZScore: vf("z"), vfRatio: vf("ratio"), vfChg30: vf("change_30d"), vfChg90: vf("change_90d"), vfMean: vf("mean"), vfStd: vf("std"),
  });
  const shown = PRR.searchRatioPairs(filtered, String(spec.search ?? ""));
  const usedSet = new Set(used);
  const n = (v: number | null | undefined, d: number) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
  const priceOnly = used.filter((t) => !t.startsWith("BASKET:") && !wbSet.has(t.toUpperCase()));
  return {
    as_of: dates.at(-1) ?? null, metric, lookback: lb.label, z_threshold: z, sorted_by: sort.label, only_extreme: filterMode === "extreme",
    legs: {
      scope, names: tickerList.length, basket_legs: legBaskets.map((b) => b.name), with_values: used.length,
      without_values: [...tickerList, ...legKeys].filter((t) => !usedSet.has(t)).map(labelOf),
      ...(priceOnly.length ? { price_only: priceOnly, note: "A leg off the workbook is its price in its own currency." } : {}),
    },
    pairs: all.length, extreme: all.filter((p) => Math.abs(p.zScore) >= z).length, shown: shown.length,
    rows: shown.slice(0, limit).map((p) => ({
      pair: PRR.pairLabel(p), a: p.labelA ?? p.tickerA, b: p.labelB ?? p.tickerB,
      ratio: n(p.currentRatio, 4), z: n(p.zScore, 2), mean: n(p.mean, 4), std: n(p.std, 4),
      change_30d_pct: n(p.pctChange30d, 1), change_90d_pct: n(p.pctChange90d, 1),
    })),
    ...(shown.length > limit ? { more: shown.length - limit } : {}),
    note: "Where each ratio stands against its own past, not a forecast.",
  };
};

// ── Universal Hit-Rate › Live Signal Rank (/universal-screener, its Rank view): the panel's own code
// (lib/signalRankScan; the kernel lib/signalRank, each stock lib/signalRankRun). At every month-end each stock's live
// signals (fired within the last few trading days) are scored on the trades finished by then, and the best is that
// month's pick; today's stocks with a live pick are ranked by how their past picks did, and Validate tests that record
// across the stocks. Names: a saved list or auto basket, typed tickers, or every workbook name as the screener opens;
// signals: the screener's enabled ones (its defaults unless given) among the audited price/volume ones.
const signalRank: ResearchRun = async (spec) => {
  const [SR, SS, SD, SRR, SP, US, CAT, WB, UB, AB] = await Promise.all([
    import("@/lib/signalRank"), import("@/lib/signalRankScan"), import("@/lib/signalRankDefaults"), import("@/lib/signalRankRun"),
    import("@/lib/sweepPool"), import("@/lib/universalSweep"), import("@/lib/universalSignalCatalog"),
    import("@/lib/fetchWorkbookTickers"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"),
  ]);
  const P = SD.SR_PANEL_DEFAULTS, L = SD.SR_LIMITS, D = SR.SR_DEFAULTS;
  const read = (k: string, d: number, [lo, hi]: readonly [number, number], whole = true) => {
    const v = spec[k] == null ? d : Number(spec[k]);
    if (!Number.isFinite(v) || v < lo || v > hi || (whole && !Number.isInteger(v))) throw new Error(`${k} is ${whole ? "a whole number" : "a number"} from ${lo} to ${hi}`);
    return v;
  };
  const bars = spec.bars == null ? (D.bars ?? "daily") : String(spec.bars);
  if (bars !== "daily" && bars !== "weekly") throw new Error("bars is daily or weekly (the panel's D and W)");
  const h = spec.horizon == null ? D.h : Number(spec.horizon);
  if (!(SD.SR_HORIZONS as readonly number[]).includes(h)) throw new Error(`horizon is ${SD.SR_HORIZONS.join(", ")} trading days (the panel's choices)`);
  const cfg: import("@/lib/signalRank").SRCfg = {
    ...D, h,
    liveBars: read("live_bars", D.liveBars, L.liveBars), minOcc: read("min_trades", D.minOcc, L.minOcc),
    maxPerYear: read("max_per_year", D.maxPerYear, L.maxPerYear), minT: read("min_t", D.minT, L.minT, false),
    bars: bars === "daily" ? undefined : "weekly",
  };
  const by = String(spec.rank_by ?? P.by) as import("@/lib/signalRank").SRRankBy;
  const byOpt = SR.SR_RANK_BY.find((b) => b.v === by);
  if (!byOpt) throw new Error(`rank_by is ${SR.SR_RANK_BY.map((b) => b.v).join(", ")}`);
  const minRec = read("min_picks", P.minRec, L.minRec), years = read("years", P.years, L.years);
  const limit = read("limit", 25, [1, 500]);
  // The signals: the screener's enabled ones (its defaults when none are picked, as resolvedSettings has it), of
  // which the rank reads the audited price/volume ones.
  const usable = new Set(SRR.srSignalIds(true));
  let enabled: string[];
  if (Array.isArray(spec.signals) && spec.signals.length) {
    enabled = spec.signals.map(String);
    const bad = enabled.filter((id) => !usable.has(id));
    if (bad.length) throw new Error(`not a signal the rank reads: ${bad.slice(0, 5).join(", ")}; it reads ${[...usable].join(", ")}`);
  } else enabled = CAT.defaultEnabledSignalIds();
  const ids = SS.srIdsOf(enabled);
  if (!ids.length) throw new Error("no signals: none of them is a price/volume signal the rank reads");
  // The names, as the screener's universe: every workbook name (hidden names out), a list's members, or typed ones.
  if (spec.list != null && Array.isArray(spec.tickers) && spec.tickers.length) throw new Error("names: a list or tickers, one of the two");
  let tickers: string[], scope = "every workbook name";
  if (spec.list != null) {
    // findBasketSync reads the saved lists and the auto baskets these load.
    await UB.loadSavedBaskets();
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
    const b = UB.findBasketSync(String(spec.list));
    if (!b) throw new Error(`no list "${spec.list}"`);
    tickers = [...b.tickers]; scope = `the list ${b.name}`;
  } else if (Array.isArray(spec.tickers) && spec.tickers.length) {
    tickers = [...new Set((spec.tickers as unknown[]).map(upper).filter(Boolean))]; scope = "the names given";
  } else tickers = (await WB.fetchWorkbookTickers()).map((t) => String(t.ticker));
  if (!tickers.length) throw new Error("no names to rank");
  // No worker here: the pool runs each stock inline, as the panel's does where a worker won't start.
  const pool = SP.createSweepPool(() => { throw new Error("no worker on the server"); }, 1);
  let res: Awaited<ReturnType<typeof SS.scanSignalRank>>;
  try {
    res = await SS.scanSignalRank({ tickers, cfg, ids, minYears: US.DEFAULT_SWEEP_SETTINGS.minYearsData }, { pool, isCancelled: () => false, onProgress: () => {} });
  } finally { pool.terminate(); }
  if (res.error) throw new Error(res.error);
  const ranked = SS.rankSignalRows(res.out, by, minRec);
  const val = res.out.length ? SR.validateSignalRank(res.out, { by, minRec, years, h: cfg.h }) : null;
  const n2 = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(d));
  const st = (x: { mean: number | null; t: number | null; hit?: number | null }, d = 2) => ({
    mean: n2(x.mean, d), t: n2(x.t), ...(x.hit !== undefined ? { up_months_pct: n2(x.hit, 0) } : {}),
  });
  const asOf = res.out.reduce((m, r) => (r.asOf > m ? r.asOf : m), "");
  return {
    as_of: asOf || null,
    settings: {
      bars, horizon: { bars: cfg.h, as: SD.SR_H_LABEL[cfg.h] ?? `${cfg.h} days` }, live_within_trading_days: cfg.liveBars,
      min_training_trades: cfg.minOcc, max_events_a_year: cfg.maxPerYear, min_training_t: cfg.minT,
      rank_by: byOpt.label, min_past_picks: minRec, validate_years: years, min_years_of_history: US.DEFAULT_SWEEP_SETTINGS.minYearsData,
    },
    signals: { read: ids.length, of: usable.size, ids },
    names: {
      scope, asked: tickers.length, scanned: res.out.length,
      without_enough_history: res.missing.slice(0, 200), ...(res.missing.length > 200 ? { more_without: res.missing.length - 200 } : {}),
      with_a_live_pick: ranked.length, scored: ranked.filter((x) => x.s != null).length,
    },
    rows: ranked.slice(0, limit).map((x, i) => {
      const p = x.r.now.pick!, w = x.r.now.rec;
      return {
        rank: x.s == null ? null : i + 1, ticker: x.r.ticker, signal: p.label, signal_id: p.signalId, side: p.dir > 0 ? "long" : "short",
        last_fired: x.r.now.lastSignalDate, score: n2(x.s, 3),
        training: { trades: p.n, avg_pct: n2(p.mean), t: n2(p.t) },
        past_picks: { n: w.n, avg_pct: n2(w.mean), expected_pct: w.mean == null ? null : n2((w.mean * w.n) / (w.n + 3)), up_pct: n2(w.hit, 0), t: n2(w.t) },
        settings_tried: x.r.cands,
        ...(spec.picks ? { recent_picks: x.r.now.recent.map((q) => ({ date: q.date, side: q.dir > 0 ? "long" : "short", signal: q.label, return_pct: n2(q.fwd) })) } : {}),
      };
    }),
    ...(ranked.length > limit ? { more: ranked.length - limit } : {}),
    validate: val && {
      verdict: SS.signalRankVerdict(val), decisions: val.decisions, month_ends: val.months.length,
      past_record_rank_corr: st(val.ic, 3), top_minus_bottom_pct: st(val.tmb), every_pick_pct: st(val.all), training_t_rank_corr: st(val.icIS, 3),
    },
    note: "What past picks did, not a forecast: Validate's verdict says whether the record ranked which live signals paid. Chart says' column is the chart_says tool's.",
  };
};

// ── Macro Regime (/regime): the page's own code (lib/macroRegime) on FRED's GDP (with GDPNow after the last print)
// and CPI: each month's growth × inflation regime and tier, smoothed by the page's confirmation months, the episodes,
// the moves that would change the regime, the market's latest readings, and each name's return (or a metric's change)
// in each regime with their averages. Names: a saved list or auto basket (a level's group is its auto basket), typed
// tickers, or every workbook name as the page opens (hidden names out); names off the workbook read their closes.
const macroRegime: ResearchRun = async (spec) => {
  const [MR, MD, MV, DS, WB, UB, AB] = await Promise.all([
    import("@/lib/macroRegime"), import("@/lib/macroRegimeDefaults"), import("@/lib/metricView"), import("@/lib/dataService"),
    import("@/lib/fetchWorkbookTickers"), import("@/lib/useBaskets"), import("@/lib/autoBaskets"),
  ]);
  const d = MD.MACRO_REGIME_DEFAULTS;
  const confirm = spec.confirm_months == null ? d.confirmMonths : Number(spec.confirm_months);
  if (!(MD.CONFIRM_MONTHS as readonly number[]).includes(confirm)) throw new Error(`confirm_months is ${MD.CONFIRM_MONTHS.join(", ")} (the page's choices)`);
  const change = spec.change == null ? undefined : String(spec.change);
  if (change !== undefined && change !== "pct" && change !== "level") throw new Error("change is pct or level");
  if (change !== undefined && spec.metric == null) throw new Error("change is for a metric: price moves are % changes");
  const mv = MV.metricView(spec.metric == null ? d.metric : String(spec.metric), change as "pct" | "level" | undefined);
  const text = MR.regimeStatText(mv);
  const SORTS: Record<string, string> = { name: "ticker", goldilocks: "GOLDILOCKS", reflation: "REFLATION", stagflation: "STAGFLATION", deflation: "DEFLATION" };
  const STATS: Record<string, string> = { return: "annReturn", up_months: "hitRate", sharpe: "sharpe" };
  const [dRegime, dStat] = d.sortColumn.split(":");
  const sortBy = String(spec.sort_by ?? Object.keys(SORTS).find((k) => SORTS[k] === dRegime));
  if (!(sortBy in SORTS)) throw new Error(`sort_by is ${Object.keys(SORTS).join(", ")}`);
  const stat = String(spec.stat ?? Object.keys(STATS).find((k) => STATS[k] === dStat));
  if (!(stat in STATS)) throw new Error(`stat is ${Object.keys(STATS).join(", ")}`);
  if (stat === "sharpe" && !text.sharpe) throw new Error("a level change has no Sharpe (the page leaves the column out)");
  const sortColumn = sortBy === "name" ? "ticker" : `${SORTS[sortBy]}:${STATS[stat]}`;
  const dir = spec.dir == null ? (sortColumn === "ticker" ? "asc" : d.sortDir) : String(spec.dir);
  if (dir !== "asc" && dir !== "desc") throw new Error("dir is asc or desc");
  const limit = spec.limit == null ? 25 : Number(spec.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("limit is a whole number from 1 to 500");
  const nEpisodes = spec.episodes == null ? 12 : Number(spec.episodes);
  if (!Number.isInteger(nEpisodes) || nEpisodes < 0 || nEpisodes > 200) throw new Error("episodes is a whole number from 0 to 200");
  // The names, as the page's tickers and yahooTickers: the workbook's (hidden names out) in the scope, and the scope's
  // names off the workbook, which read their closes (price only).
  if (spec.list != null && Array.isArray(spec.tickers) && spec.tickers.length) throw new Error("names: a list or tickers, one of the two");
  const [all, visible] = await Promise.all([DS.getTickers(), WB.fetchWorkbookTickers()]);
  const wbAll = new Set((all as { ticker: string }[]).map((t) => String(t.ticker).toUpperCase()));
  let members: Set<string> | null = null, scope = "every workbook name";
  if (spec.list != null) {
    // findBasketSync reads the saved lists and the auto baskets these load.
    await UB.loadSavedBaskets();
    await (await import("@/lib/tickerTags")).hydrateTags(true);
    await AB.refreshAutoBaskets();
    const b = UB.findBasketSync(String(spec.list));
    if (!b) throw new Error(`no list "${spec.list}"`);
    members = new Set(b.tickers.map((t) => t.toUpperCase()));
    scope = `the list ${b.name}`;
  } else if (Array.isArray(spec.tickers) && spec.tickers.length) {
    members = new Set(spec.tickers.map(upper).filter(Boolean));
    scope = "the names given";
  }
  const tickers = visible.map((t) => String(t.ticker)).filter((t) => !members || members.has(t.toUpperCase()));
  const yahooTickers = members ? [...members].filter((t) => !wbAll.has(t)) : [];
  const shown = new Set(tickers.map((t) => t.toUpperCase()));
  const hidden = members ? [...members].filter((t) => wbAll.has(t) && !shown.has(t)) : [];
  const { result: r, latestMacro } = await MR.loadMacroRegime(confirm);
  if (!r.classifications.length) throw new Error("no regimes: FRED's GDP and CPI didn't load");
  let groupLoad: import("@/lib/macroRegime").RegimeGroupLoad | null = null, skips: import("@/lib/macroRegime").RegimeMetricSkips | null = null;
  const stats = !tickers.length && !yahooTickers.length ? [] : (await MR.loadRegimeStats({ tickers, yahooTickers, classifications: r.classifications, mv }, {
    isCancelled: () => false, isStopped: () => false, onGroupLoad: (v) => { groupLoad = v; }, onMetricSkips: (v) => { skips = v; },
  })) ?? [];
  const agg = MR.aggregateByRegime(stats);
  const last = r.classifications[r.classifications.length - 1];
  const rows = MR.sortRegimeRows(MR.regimeRowsOf(stats), sortColumn, dir);
  const n2 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : +v.toFixed(2));
  const label = (k: string) => (MR.COARSE_META as Record<string, { label: string }>)[k]?.label ?? (MR.GRANULAR_META as Record<string, { label: string }>)[k]?.label ?? k;
  const monthsIn = (ep: { start: string; end: string }) => r.classifications.filter((c) => c.month >= ep.start && c.month <= ep.end).length;
  const nowEp = r.episodes[r.episodes.length - 1], nowTier = r.granularEpisodes[r.granularEpisodes.length - 1];
  const statNames = mv.isPrice ? { annReturn: "ann_return_pct", hitRate: "up_months_pct", sharpe: "sharpe" }
    : mv.mode === "level" ? { annReturn: "avg_monthly_change", hitRate: "up_months_pct", sharpe: null }
    : { annReturn: "ann_change_pct", hitRate: "up_months_pct", sharpe: "sharpe" };
  const statsOf = (s: import("@/lib/macroRegimeStats").TickerRegimeStat | undefined) => s ? {
    months: s.monthsObserved, [statNames.annReturn]: n2(s.annualizedReturn), [statNames.hitRate]: n2(s.hitRate),
    ...(statNames.sharpe ? { [statNames.sharpe]: n2(s.sharpe) } : {}),
  } : null;
  const latest = (p: { value: number; date: string } | null) => (p ? { pct: n2(p.value), date: p.date } : null);
  const gl = groupLoad as import("@/lib/macroRegime").RegimeGroupLoad | null, sk = skips as import("@/lib/macroRegime").RegimeMetricSkips | null;
  return {
    as_of: last.month, confirm_months: confirm,
    regime: {
      now: label(last.smoothedRegime), tier: label(last.smoothedGranular), since: nowEp?.start ?? null, months: nowEp ? monthsIn(nowEp) : null,
      tier_since: nowTier?.start ?? null, unconfirmed_reading: label(last.rawGranular),
    },
    growth: { gdp_yoy_pct: n2(last.growthYoY), change_6m_pp: n2(last.growthDelta) },
    inflation: { cpi_yoy_pct: n2(last.inflationYoY), change_6m_pp: n2(last.inflationDelta) },
    intensity_pp: n2(last.intensity), strong_from_pp: n2(r.intensityCutoff),
    gdp: { last_print: r.lastOfficialGDPDate ?? null, nowcast: r.nowcast ? { date: r.nowcast.date, gdpnow_saar_pct: n2(r.nowcast.valueSAAR) } : null },
    latest: { ten_year: latest(latestMacro.ust10y), fed_funds: latest(latestMacro.fedFunds), hy_spread: latest(latestMacro.hyOAS), ig_spread: latest(latestMacro.igOAS), cpi_yoy: latest(latestMacro.cpiYoY) },
    to_change: MR.transitionsOf(last).map((t) => ({ to: label(t.to), growth_move_pp: n2(t.growthMove), inflation_move_pp: n2(t.inflationMove), smallest_pp: n2(t.minMove), by: t.driver })),
    history: {
      since: r.classifications[0].month, months: r.classifications.length,
      share_pct: Object.fromEntries(MR.COARSE_ORDER.map((k) => [label(k), n2((r.classifications.filter((c) => c.smoothedRegime === k).length / r.classifications.length) * 100)])),
      episodes: r.episodes.length,
      recent: r.episodes.slice(-nEpisodes).map((e) => ({ regime: label(e.regime), from: e.start, to: e.end, months: monthsIn(e) })),
    },
    trajectory: r.classifications.slice(-24).map((c) => ({ month: c.month, growth_change_pp: n2(c.growthDelta), inflation_change_pp: n2(c.inflationDelta), tier: label(c.smoothedGranular) })),
    reads: mv.isPrice ? "price" : mv.label, stat_labels: text.label,
    by_regime: MR.COARSE_ORDER.map((k) => ({
      regime: label(k), names: agg[k].nTickers, [`avg_${statNames.annReturn}`]: n2(agg[k].avgAnnReturn), [`avg_${statNames.hitRate}`]: n2(agg[k].avgHitRate),
      ...(statNames.sharpe ? { [`avg_${statNames.sharpe}`]: n2(agg[k].avgSharpe) } : {}),
    })),
    names: {
      scope, read: rows.length, sorted_by: sortColumn === "ticker" ? `name ${dir}` : `${label(sortColumn.split(":")[0])} ${text.label[sortColumn.split(":")[1] as "annReturn"]} ${dir}`,
      rows: rows.slice(0, limit).map((row) => ({ ticker: row.ticker, ...Object.fromEntries(MR.COARSE_ORDER.map((k) => [label(k), statsOf(row.byR[k])])) })),
      more: Math.max(0, rows.length - limit),
      ...(hidden.length ? { hidden_on_the_workbook: hidden } : {}),
      ...(sk ? { not_read: { no_series: sk.missing, too_sparse: sk.sparse } } : {}),
      ...(gl?.missing.length ? { no_prices: gl.missing } : {}),
    },
    note: "A month's regime is where GDP's and CPI's year-on-year growth moved over 6 months (up or down each), confirmed after the page's months in a row; a name's figures use only the months spent in each regime. What happened, not a forecast. A metric run leaves out names off the workbook.",
  };
};

// ── Ratings › Backtest: the Ratings page's verdict backtest on one name (components/RatingsBacktestModal's own code:
// lib/ratingsBacktestLoad, then lib/ratingsBacktest on lib/siBacktest's kernel). Buy% on each sampled date sorted into
// loved / unloved × rising / falling against its own history, what the price did after each, the verdict at the chosen
// horizon and today's state. The modal's settings: its bars and the boxes it lets you change; the rest are the bars'.
const ratingsVerdict: ResearchRun = async (spec) => {
  const [RB, RL, SB, FS, DS] = await Promise.all([
    import("@/lib/ratingsBacktest"), import("@/lib/ratingsBacktestLoad"), import("@/lib/siBacktest"), import("@/lib/forwardStatsColumns"), import("@/lib/dataService"),
  ]);
  const ticker = upper(spec.ticker);
  if (!ticker) throw new Error("ticker: the workbook name to backtest");
  const row = (await DS.getTickers()).find((t) => String(t.ticker).toUpperCase() === ticker);
  if (!row) throw new Error(`${ticker} is not a workbook name: the backtest reads the workbook's analyst counts`);
  const bars = String(spec.bars ?? "daily");
  if (bars !== "daily" && bars !== "monthly") throw new Error("bars is daily or monthly");
  const preset = bars === "monthly" ? RB.MONTHLY_RATINGS_BT : RB.DEFAULT_RATINGS_BT;
  // Each box as the modal takes it: a finite number at least its floor (whole bars for the bar counts).
  const box = (v: unknown, key: "hiPctile" | "loPctile" | "trendLookback" | "deadband" | "stepDays", what: string, min: number, whole: boolean): number => {
    if (v == null) return preset[key];
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || (whole && !Number.isInteger(n))) throw new Error(`${what} is ${whole ? "a whole number" : "a number"} of at least ${min}`);
    return n;
  };
  const params = {
    ...preset,
    hiPctile: box(spec.hi_pctile, "hiPctile", "hi_pctile", 50, false), loPctile: box(spec.lo_pctile, "loPctile", "lo_pctile", 1, false),
    trendLookback: box(spec.trend, "trendLookback", "trend", 1, true), deadband: box(spec.deadband, "deadband", "deadband", 0, false),
    stepDays: box(spec.step, "stepDays", "step", 1, true),
    primaryHorizon: spec.horizon == null ? preset.primaryHorizon : Number(spec.horizon),
  };
  if (!preset.horizons.includes(params.primaryHorizon)) throw new Error(`horizon is one of ${preset.horizons.join(", ")} (${bars} bars)`);
  const hl = (n: number) => FS.barHorizon(n, bars);
  const settings = {
    bars, pctile_window: hl(params.pctileWindow), hi_pctile: params.hiPctile, lo_pctile: params.loPctile, trend: hl(params.trendLookback),
    deadband_pp: params.deadband, step: hl(params.stepDays), horizons: params.horizons.map(hl), horizon: hl(params.primaryHorizon), min_samples: params.minN,
  };
  const data = await RL.loadRatingsBacktestData(row.ticker);
  const result = RB.ratingsBacktest(data, params, bars);
  const head = { ticker: row.ticker, name: row.name ?? row.ticker, settings, buy_pct_dates: data.buyPct.length };
  if (!result) return { ...head, result: null, note: "Not enough shared ratings/price history for these parameters." };
  const label = (st: keyof typeof RB.RATINGS_STATE_LABELS) => RB.RATINGS_STATE_LABELS[st].label;
  const byH = <T,>(f: (h: number) => T) => Object.fromEntries(params.horizons.map((h) => [hl(h), f(h)]));
  const v = result.verdict;
  const samples = Math.max(0, Math.min(5000, Math.floor(Number(spec.samples ?? 0)) || 0));
  return {
    ...head,
    verdict: {
      side: v.side === "NONE" ? "NO EDGE" : v.side, horizon: hl(params.primaryHorizon),
      ...(v.stats ? { median_pct: six(v.stats.median), pct_up: six(v.stats.hitRate), n: v.stats.n } : { note: "too few historical samples of this state to judge" }),
    },
    today: result.today ? {
      state: label(result.today.state), thesis: RB.RATINGS_STATE_LABELS[result.today.state].thesis,
      buy_pct: six(result.today.si), pctile: six(result.today.pctile), trend_pp: six(result.today.trend),
    } : null,
    sampled: result.sampled,
    states: SB.SI_STATES.map((st) => ({
      state: label(st), thesis: RB.RATINGS_STATE_LABELS[st].thesis, dates_in_state: result.counts[st], ...(st === result.today?.state ? { today: true } : {}),
      fwd: byH((h) => {
        const x = result.states[st][h], b = result.baseline[h];
        return x ? { median_pct: six(x.median), ...(b ? { vs_all_pp: six(x.median - b.median) } : {}), pct_up: six(x.hitRate), t: six(x.tStat) } : null;
      }),
    })),
    all_dates: byH((h) => { const b = result.baseline[h]; return b ? { median_pct: six(b.median), pct_up: six(b.hitRate) } : null; }),
    analyst_follow: byH((h) => { const c = result.deltaFollowCorr[h]; return c ? { r: six(c.r), n: c.n } : null; }),
    ...(samples ? {
      samples: result.samples.slice(-samples).map((x) => ({
        date: x.date, state: label(x.state), buy_pct: six(x.si), pctile: six(x.pctile), trend_pp: six(x.trend), fwd: byH((h) => six(x.fwd[h])),
      })),
      ...(result.samples.length > samples ? { earlier_samples: result.samples.length - samples } : {}),
    } : {}),
    note: "Walk-forward: each sample's state reads only trailing data (Buy%'s percentile against its prior history, and its change over the trend window), sampled every step; forward returns are log-% of the close, and the t-stats allow for the overlap of adjacent samples' windows (Newey-West). A record on past dates, not a forecast.",
  };
};

// ── Short Interest › Backtest: the Short Interest page's verdict backtest on one name (components/SIBacktestModal's own
// code: lib/siVerdictLoad, then lib/siVerdict on lib/siBacktest's kernel). Short interest (the workbook's, or FINRA's) on
// each sampled date sorted into high / low × rising / falling against its own history, what the price did after each,
// the verdict at the chosen horizon and today's state. The modal's settings: its bars and the boxes it lets you change.
const siVerdict: ResearchRun = async (spec) => {
  const [SV, SL, SB, FS, DS, SS] = await Promise.all([
    import("@/lib/siVerdict"), import("@/lib/siVerdictLoad"), import("@/lib/siBacktest"), import("@/lib/forwardStatsColumns"), import("@/lib/dataService"),
    import("@shared/shortInterestSources"),
  ]);
  const ticker = upper(spec.ticker);
  if (!ticker) throw new Error("ticker: the workbook name to backtest");
  const row = (await DS.getTickers()).find((t) => String(t.ticker).toUpperCase() === ticker);
  if (!row) throw new Error(`${ticker} is not a workbook name: the backtest reads the workbook's short-interest series`);
  const source = String(spec.source ?? "workbook");
  if (!SS.isSiSource(source)) throw new Error(`source is ${Object.keys(SS.SI_SOURCES).join(" or ")}`);
  const metric = SS.SI_SOURCES[source].level;
  const bars = String(spec.bars ?? "daily");
  if (bars !== "daily" && bars !== "monthly") throw new Error("bars is daily or monthly");
  const preset = bars === "monthly" ? SV.MONTHLY_SI_BT : SB.DEFAULT_SI_BT;
  // Each box as the modal takes it: a finite number at least its floor (whole bars for the bar counts).
  const box = (v: unknown, key: "hiPctile" | "loPctile" | "trendLookback" | "deadband" | "stepDays", what: string, min: number, whole: boolean): number => {
    if (v == null) return preset[key];
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || (whole && !Number.isInteger(n))) throw new Error(`${what} is ${whole ? "a whole number" : "a number"} of at least ${min}`);
    return n;
  };
  const params = {
    ...preset,
    hiPctile: box(spec.hi_pctile, "hiPctile", "hi_pctile", 50, false), loPctile: box(spec.lo_pctile, "loPctile", "lo_pctile", 1, false),
    trendLookback: box(spec.trend, "trendLookback", "trend", 1, true), deadband: box(spec.deadband, "deadband", "deadband", 0, false),
    stepDays: box(spec.step, "stepDays", "step", 1, true),
    primaryHorizon: spec.horizon == null ? preset.primaryHorizon : Number(spec.horizon),
  };
  if (!preset.horizons.includes(params.primaryHorizon)) throw new Error(`horizon is one of ${preset.horizons.join(", ")} (${bars} bars)`);
  const hl = (n: number) => FS.barHorizon(n, bars);
  const settings = {
    source, series: metric, bars, pctile_window: hl(params.pctileWindow), hi_pctile: params.hiPctile, lo_pctile: params.loPctile, trend: hl(params.trendLookback),
    deadband_pp: params.deadband, step: hl(params.stepDays), horizons: params.horizons.map(hl), horizon: hl(params.primaryHorizon), min_samples: params.minN,
  };
  const data = await SL.loadSiVerdictData(row.ticker, metric);
  const result = SV.siVerdictBacktest(data, params, bars);
  const head = { ticker: row.ticker, name: row.name ?? row.ticker, settings, si_dates: data.si.length };
  if (!result) return { ...head, result: null, note: "Not enough shared SI/price history for these parameters." };
  const label = (st: keyof typeof SB.SI_STATE_LABELS) => SB.SI_STATE_LABELS[st].label;
  const byH = <T,>(f: (h: number) => T) => Object.fromEntries(params.horizons.map((h) => [hl(h), f(h)]));
  const v = result.verdict;
  const samples = Math.max(0, Math.min(5000, Math.floor(Number(spec.samples ?? 0)) || 0));
  return {
    ...head,
    verdict: {
      side: v.side === "NONE" ? "NO EDGE" : v.side, horizon: hl(params.primaryHorizon),
      ...(v.stats ? { median_pct: six(v.stats.median), pct_up: six(v.stats.hitRate), n: v.stats.n } : { note: "too few historical samples of this state to judge" }),
    },
    today: result.today ? {
      state: label(result.today.state), thesis: SB.SI_STATE_LABELS[result.today.state].thesis,
      si_pct: six(result.today.si), pctile: six(result.today.pctile), trend_pp: six(result.today.trend),
    } : null,
    sampled: result.sampled,
    states: SB.SI_STATES.map((st) => ({
      state: label(st), thesis: SB.SI_STATE_LABELS[st].thesis, dates_in_state: result.counts[st], ...(st === result.today?.state ? { today: true } : {}),
      fwd: byH((h) => {
        const x = result.states[st][h], b = result.baseline[h];
        return x ? { median_pct: six(x.median), ...(b ? { vs_all_pp: six(x.median - b.median) } : {}), pct_up: six(x.hitRate), t: six(x.tStat) } : null;
      }),
    })),
    all_dates: byH((h) => { const b = result.baseline[h]; return b ? { median_pct: six(b.median), pct_up: six(b.hitRate) } : null; }),
    si_follow: byH((h) => { const c = result.deltaFollowCorr[h]; return c ? { r: six(c.r), n: c.n } : null; }),
    ...(samples ? {
      samples: result.samples.slice(-samples).map((x) => ({
        date: x.date, state: label(x.state), si_pct: six(x.si), pctile: six(x.pctile), trend_pp: six(x.trend), fwd: byH((h) => six(x.fwd[h])),
      })),
      ...(result.samples.length > samples ? { earlier_samples: result.samples.length - samples } : {}),
    } : {}),
    note: "Walk-forward: each sample's state reads only trailing data (short interest's percentile against its prior history, and its change over the trend window), sampled every step; forward returns are log-% of the close, and the t-stats allow for the overlap of adjacent samples' windows (Newey-West). si_follow is the correlation of the trailing change in short interest with the return after it. A record on past dates, not a forecast.",
  };
};

// ── Yield Correlation › Spread TA: the tab's own indicators (lib/spreadTechnicals) on the route's spread ──

const spreadTechnicals: ResearchRun = async (spec) => {
  const [SC, ST] = await Promise.all([import("@/lib/spreadTaChoices"), import("@/lib/spreadTechnicals")]);
  const spread = String(spec.spread ?? SC.SPREAD_TA_DEFAULTS.spread);
  const which = SC.SPREADS.find((x) => x.value === spread);
  if (!which) throw new Error(`spread is one of ${SC.SPREADS.map((x) => x.value).join(", ")}`);
  const keys = SC.SPREAD_MAS.map((d) => d.key);
  if (spec.mas != null && !Array.isArray(spec.mas)) throw new Error(`mas is a list of the tab's averages: ${keys.join(", ")}`);
  const mas: string[] = spec.mas == null ? [...SC.SPREAD_TA_DEFAULTS.mas] : [...new Set((spec.mas as unknown[]).map(String))];
  const unknown = mas.filter((k) => !keys.includes(k));
  if (unknown.length) throw new Error(`mas are the tab's averages (${keys.join(", ")}), not ${unknown.join(", ")}`);
  const bars = spec.bars == null ? 0 : Number(spec.bars);
  if (!Number.isInteger(bars) || bars < 0) throw new Error("bars is a whole number of the newest points, 0 or more");
  const r = await fetch(`/api/yc/spread-ta?spread=${spread}`);
  const body = (await r.json().catch(() => ({}))) as { data?: { time: string; value: number }[]; error?: string };
  if (!r.ok) throw new Error(`the spread: ${body.error ?? `HTTP ${r.status}`}`);
  const pts = body.data ?? [];
  const settings = { spread, label: which.label, mas, bars };
  if (!pts.length) return { settings, points: 0, note: "No spread yet: the yield dataset has no day with both yields." };
  const ind = ST.spreadIndicators(pts);
  // Each line by its date (a line starts after its warm-up), in bps as the tab shows them; RSI as it is.
  const by = (line: { time: string; value: number }[]) => new Map(line.map((x) => [x.time, x.value]));
  const bp = (v: number | undefined) => (v == null ? null : six(v * 100));
  const lines = {
    rsi: by(ind.rsi), macd: by(ind.macd.macdLine), signal: by(ind.macd.signalLine), histogram: by(ind.macd.histogram),
    bb_upper: by(ind.bb.upper), bb_mid: by(ind.bb.basis), bb_lower: by(ind.bb.lower),
  };
  const ma = Object.fromEntries(keys.map((k) => [k, by(ind.ma[k])]));
  const last = pts[pts.length - 1], prev = pts[pts.length - 2], t = last.time;
  const rowOf = (x: { time: string; value: number }) => ({
    date: x.time, spread_bps: bp(x.value), rsi: six(lines.rsi.get(x.time)),
    macd_bps: bp(lines.macd.get(x.time)), signal_bps: bp(lines.signal.get(x.time)), histogram_bps: bp(lines.histogram.get(x.time)),
    bb_upper_bps: bp(lines.bb_upper.get(x.time)), bb_mid_bps: bp(lines.bb_mid.get(x.time)), bb_lower_bps: bp(lines.bb_lower.get(x.time)),
    ...Object.fromEntries(mas.map((k) => [`${k}_bps`, bp(ma[k].get(x.time))])),
  });
  return {
    settings, points: pts.length, from: pts[0].time, to: t,
    newest: {
      date: t, spread_bps: bp(last.value), change_bps: prev ? six((last.value - prev.value) * 100) : null, rsi: six(lines.rsi.get(t)),
      macd_bps: { line: bp(lines.macd.get(t)), signal: bp(lines.signal.get(t)), histogram: bp(lines.histogram.get(t)) },
      bollinger_bps: { upper: bp(lines.bb_upper.get(t)), mid: bp(lines.bb_mid.get(t)), lower: bp(lines.bb_lower.get(t)) },
      mas_bps: Object.fromEntries(keys.map((k) => [k, bp(ma[k].get(t))])),
    },
    ...(bars ? { rows: pts.slice(-bars).map(rowOf), ...(pts.length > bars ? { earlier_points: pts.length - bars } : {}) } : {}),
    note: "The tab's indicators on the spread's daily points (each day both yields have): RSI(14), MACD(12, 26, 9), Bollinger(20, 2) and the moving averages, by the engine. Spread lines in basis points; RSI on its 0-100 scale.",
  };
};

// ── Universe › Global (/global-universe): its rows, as the page lists them (lib/globalUniverseRows): the Global
// Universe less the alert database's dropped rows and the names hidden there, with the reclassifications, each row's
// next earnings and last report; the page's level filters, search, pasted tickers, "Reported in the last" and sort;
// and its Group by's headers (lib/universeGroups). The page's column funnels and tag columns stay the open tab's.

const GU_NUM = ["price", "marketCapMM", "salesMM", "adv", "dollarVolMM", "peFy2"];
// The Walls page's scan panel (components/wall/WallScanPanel.tsx): the wall's names as the page resolves and orders them
// (research.ts wallTickersFor, as research-wall-order), each one's series as its tile plots it or the close, the tiles' own
// detectors (lib/wallScanRun scanWallNames, the panel's run), and the hits the panel lists (lib/wallScanChoices
// wallScanShown: the kinds ticked, the side). spec: { wall, opts (the options asked; the rest the panel's), seriesMode,
// kinds (null = all), dir }.
const wallScanRun: ResearchRun = async (spec) => {
  const [WS, WC, WR, W, R] = await Promise.all([import("@/lib/wallScan"), import("@/lib/wallScanChoices"), import("@/lib/wallScanRun"), import("@/lib/walls"), import("./research")]);
  const wall = spec.wall as import("@/lib/walls").Wall;
  if (!wall?.source?.kind) throw new Error("a wall is needed");
  const opts = { ...WS.DEFAULT_WALL_SCAN, ...(spec.opts ?? {}) };
  // The panel's Scan button is off with neither patterns nor trendlines on.
  if (!opts.patterns && !opts.trendlines) throw new Error("turn on patterns or trendlines: the panel's Scan is off without them");
  const { tickers, baskets } = await R.wallTickersFor(wall);
  const { hits, read } = await WR.scanWallNames(wall, tickers, opts, spec.seriesMode === "close" ? "close" : "tile", W.wallPairOpt(wall, baskets));
  const kinds = spec.kinds ?? WC.WALL_SCAN_KINDS_ON;
  const dir = spec.dir === "bull" || spec.dir === "bear" ? spec.dir : "all";
  const shown = WC.wallScanShown(hits, kinds, dir);
  const byKind: Record<string, number> = {};
  for (const h of shown) byKind[h.kind] = (byKind[h.kind] ?? 0) + 1;
  return {
    wall: { id: wall.id, name: wall.name }, names: tickers.length, series_read: read, opts, found: hits.length, listed: shown.length, by_kind: byKind,
    hits: shown.map((h) => ({ ticker: h.ticker, kind: WC.WALL_SCAN_KIND_LABEL[h.kind], label: h.label, side: h.direction > 0 ? "bullish" : h.direction < 0 ? "bearish" : "neutral", date: h.date, detail: h.detail, score: h.score, on: h.metric })),
  };
};

// MTF Setups' Run scan (lib/mtfRun runMtfTargets, the page's handleRun): the scope as its screen reads what was asked
// (pageScreenSpecs mtfScopeOf), the page's settings, its "As of", and the table as it opens (hit rate, highest first;
// "Only active" as asked), with the page's Net bias. spec: { names?, pairs?, settings, asOf, onlyActive, limit }.
const mtfSetupsRun: ResearchRun = async (spec) => {
  const [R, M, PS, TS] = await Promise.all([import("@/lib/mtfRun"), import("@/lib/mtfDefaults"), import("./pageScreenSpecs"), import("@/lib/tableSortRows")]);
  const { scope, targets } = await PS.mtfScopeOf(spec);
  if (!targets.length) throw new Error("no names to scan");
  const settings = M.mtfSettingsOf(spec.settings ?? {});
  // The page's rule: conditions on a metric for single names only; pairs keep their ratio.
  const metricSel = scope === "pair" || scope === "combos" ? null : settings.condMetric ?? null;
  const r = await R.runMtfTargets(targets, { settings, scope, bundle: null, asOf: typeof spec.asOf === "string" ? spec.asOf : "", metricSel, cancelRef: { current: false } });
  // The table as it opens: useTableSort("hitRate", "desc") over the rows "Only active" leaves.
  const shown = TS.sortRowsBy(spec.onlyActive ? r.scan.qualified.filter((x) => x.activeNow) : r.scan.qualified, (row) => row.hitRate, "hitRate", "desc");
  const limit = Number.isFinite(spec.limit) ? Number(spec.limit) : 50;
  const pct = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) / 10 : null);
  const r2 = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  return {
    scope: M.SCOPE_LABEL[scope], names: targets.length, horizon: settings.horizonLabel, settings,
    qualified: r.scan.qualified.length, combos_evaluated: r.scan.combosEvaluated, base_bars: r.scan.baseBars, span_years: r2(r.scan.spanYears),
    note: r.note, skipped: r.skipped, net_bias: R.mtfNetBias(r.scan.qualified), listed: shown.length,
    rows: shown.slice(0, limit).map((x) => ({
      symbol: x.symbol, setup: x.legs.map((l) => l.label).join(" + "), direction: x.direction, hit_rate_pct: pct(x.hitRate), win_rate_pct: pct(x.winRate),
      avg_return_pct: r2(x.avgReturn), t: r2(x.tStat), occurrences: x.occurrences, per_year: r2(x.freqPerYear), last_fired: x.lastFiredLabel, active_now: x.activeNow,
      ...(x.source ? { on: x.source } : {}),
    })),
  };
};

const globalUniverse: ResearchRun = async (spec) => {
  const [GU, GR, GC, CF, CT, UG, CO, ES, LR, FP, EX, DS, TT, UC] = await Promise.all([
    import("@/lib/globalUniverse"), import("@/lib/globalUniverseRows"), import("@/lib/globalUniverseChoices"), import("@/lib/classFilterCore"),
    import("@/lib/classTaxonomy"), import("@/lib/universeGroups"), import("@/lib/classOverrideApply"), import("@/lib/earningsStatus"),
    import("@/lib/lastReported"), import("@/lib/fundamentalPeriods"), import("@/lib/excludedTickers"), import("@/lib/dataService"),
    import("@/lib/tickerTags"), import("@/lib/universeColumns"),
  ]);
  const D = GC.GLOBAL_DEFAULTS;
  const levels = CT.ALL_CLASS_KEYS as string[];
  const f = spec.filters ?? {};
  if (typeof f !== "object" || Array.isArray(f)) throw new Error(`filters is an object of levels (${levels.join(", ")}) to lists of values`);
  const badLevel = Object.keys(f).filter((k) => !levels.includes(k));
  if (badLevel.length) throw new Error(`filters' levels are ${levels.join(", ")}, not ${badLevel.join(", ")}`);
  for (const [k, v] of Object.entries(f)) if (!Array.isArray(v)) throw new Error(`filters.${k} is a list of values`);
  const filters = CF.deserializeClassFilters(Object.fromEntries(Object.entries(f as Record<string, unknown[]>).map(([k, v]) => [k, v.map(String)])));
  const search = spec.search == null ? "" : String(spec.search);
  const pasted = GR.pastedTickersOf((Array.isArray(spec.tickers) ? spec.tickers : []).map(String).join(" "));
  const within = spec.reportedWithinDays == null ? null : Number(spec.reportedWithinDays);
  if (within != null && !GC.REPORTED_WITHIN_DAYS.includes(within)) throw new Error(`reported_within_days is one of ${GC.REPORTED_WITHIN_DAYS.join(", ")} (0 = any report on record)`);
  const sortKeys = [...levels, ...Object.keys(UC.GLOBAL_COLS)];
  // A column picked starts A→Z as a header's first click does; the page opens on its own sort.
  const sortKey = String(spec.sort ?? D.sort.key);
  const sort = { key: sortKey, dir: (spec.dir ?? (sortKey === D.sort.key ? D.sort.dir : "asc")) as "asc" | "desc" };
  if (!sortKeys.includes(sort.key)) throw new Error(`sort is one of ${sortKeys.join(", ")}`);
  if (sort.dir !== "asc" && sort.dir !== "desc") throw new Error("dir is asc or desc");
  const groupByRaw = spec.groupBy == null ? "none" : String(spec.groupBy);
  if (groupByRaw !== "none" && !levels.includes(groupByRaw)) throw new Error(`group_by is none or one of ${levels.join(", ")}`);
  const nested = spec.nested == null ? true : !!spec.nested;
  const limit = spec.limit == null ? 50 : Number(spec.limit);
  if (!Number.isInteger(limit) || limit < 0) throw new Error("limit is a whole number of rows, 0 or more");

  // The page's data, settled: the workbook (its reclassifications' first load), the tags, the Global rows, the hidden
  // names, and the three report sources.
  const rawWorkbook = (await DS.getTickersRaw().catch(() => [])) as unknown as { ticker: string }[];
  await DS.getTickers();
  await TT.hydrateTags(true);
  const [effective, excluded, calendar, lastRep, fundPeriods] = await Promise.all([
    GU.loadEffectiveGlobalRecords(), EX.loadExcludedTickers("global"), ES.loadCalendar(), LR.loadLastReported(), FP.loadFundamentalPeriods().catch(() => null),
  ]);
  if (!effective.length) throw new Error("the Global Universe can't be read: no rows");
  const { records, hidden } = GU.splitHidden(effective, excluded);
  const tax = GR.globalTaxonomyOf(records);
  const index = ES.earningsIndex(calendar);
  const rows = GR.withReportCols(records, (t) => ES.statusIn(index, t), fundPeriods, lastRep, CO.workbookKeyIndex(rawWorkbook));
  const pre = CF.applyClassFilters(rows, filters, search, pasted);
  const cutoff = GR.reportedCutoffOf(within ?? D.reportedWithinDays);
  const reported = within == null ? null : pre.filter((r) => GR.passesReported(r, cutoff)).length;
  const base = within == null ? pre : pre.filter((r) => GR.passesReported(r, cutoff));
  const sorted = GR.sortGlobalRows(base, sort);
  const shown = tax.keys as string[];
  const rowOf = (r: any) => ({
    ticker: r.ticker, name: r.name ?? null, nation: r.nation ?? null, exchange: r.exchange ?? null,
    ...Object.fromEntries(shown.map((k) => [k, r[k] ?? null])),
    ...Object.fromEntries(GU_NUM.map((k) => [k, six(r[k])])),
    next_earnings: r.nextEarnings, earn_days: r.earnDays, earn_time: r.earnTime || null, earn_status: r.earnStatus || null,
    reported: r.reported || null, reported_date: r.reportedDate || null,
  });
  const groupBy = UG.visibleGroupBy(groupByRaw, tax);
  const gLevels = UG.classGroupLevels(groupBy, nested, tax);
  const SUMMED = ["marketCapMM", "salesMM", "dollarVolMM"];
  const tree = gLevels.length ? UG.buildClassGroups(sorted, gLevels, {
    sums: Object.fromEntries(SUMMED.map((k) => [k, (r: any) => r[k] as number | null])),
    order: SUMMED.includes(sort.key) ? { sum: sort.key, dir: sort.dir } : undefined,
  }) : null;
  const groups: Record<string, unknown>[] = [];
  const walk = (nodes: import("@/lib/universeGroups").GroupNode<any>[], depth: number) => {
    for (const n of nodes) {
      groups.push({ depth, levels: n.levels, values: n.values, count: n.count, ...Object.fromEntries(SUMMED.map((k) => [k, { total: six(n.sums[k].total), known: n.sums[k].known }])) });
      walk(n.children, depth + 1);
    }
  };
  if (tree) walk(tree, 0);
  const GROUPS_MAX = 1000;
  return {
    settings: { filters: CF.serializeClassFilters(filters), search, tickers: [...pasted], reported_within_days: within, sort, group_by: groupBy, nested, limit },
    levels: shown, listed: records.length, hidden: hidden.length, matched: sorted.length,
    ...(reported != null ? { reported_in_window: reported, from_day: cutoff || null } : {}),
    earnings_calendar: calendar.length > 0, last_reports: lastRep ? { names: lastRep.byTicker.size, stale: lastRep.stale } : null,
    rows: sorted.slice(0, limit).map(rowOf), ...(sorted.length > limit ? { more_rows: sorted.length - limit } : {}),
    ...(tree ? { groups: groups.slice(0, GROUPS_MAX), ...(groups.length > GROUPS_MAX ? { more_groups: groups.length - GROUPS_MAX } : {}) } : {}),
    note: "Universe › Global's table: the listings the alert database keeps, less the names hidden on the page, with your reclassifications. Mkt Cap, Sales and $ ADV in $ millions and Price in US dollars, from the snapshot (not live); Next earnings from FMP's calendar, Reported from FMP's actuals (the upload's last print where FMP has none). A level filter keeps a row with any of its values; levels, search and the Reported filter all apply, and pasted tickers are added back.",
  };
};

export const PAGE_RUNS: Record<string, ResearchRun> = {
  "research-pair-rank": pairRank,
  "research-pair-rank-validate": pairRankValidate,
  "research-correlation-pair": correlationPair,
  "research-correlation-matrix": correlationMatrix,
  "research-correlation-dislocation": correlationDislocation,
  "research-analogs": analogs,
  "research-similar-setups": similarSetups,
  "research-setups-screen": setupsScreen,
  "research-sigma-snapshot": sigmaSnapshot,
  "research-price-action": priceAction,
  "research-rank-matrix": rankMatrix,
  "research-rank-matrix-pairs": rankMatrixPairs,
  "research-ranking": ranking,
  "research-val-rerate": valRerate,
  "research-bull-bear": bullBear,
  "research-attribution": attribution,
  "research-pd-verdict": pdVerdict,
  "research-regression": regression,
  "research-driver-scan": driverScan,
  "research-pair-detail": pairDetail,
  "research-pair-signals": pairSignals,
  "research-book-matrix": bookMatrix,
  "research-basket-performance": basketPerformance,
  "research-rates-forward": ratesForward,
  "research-macro-regime": macroRegime,
  "research-signal-rank": signalRank,
  "research-pair-ratios": pairRatios,
  "research-guidance-walk": guidanceWalk,
  "research-fundamental-drivers": fundamentalDrivers,
  "research-chart-similar-setups": chartSimilarSetups,
  "research-chart-patterns": chartPatterns,
  "research-ratings-verdict": ratingsVerdict,
  "research-spread-technicals": spreadTechnicals,
  "research-si-verdict": siVerdict,
  "research-global-universe": globalUniverse,
  "research-wall-scan": wallScanRun,
  "research-mtf-setups": mtfSetupsRun,
};
