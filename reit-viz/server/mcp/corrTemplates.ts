// Correlation's Pairwise templates through the connector: save_pair_template saves one as the tab's Templates Save
// does (lib/corrPairTemplates, moved out of pages/Correlation.tsx), into the tab's pref, for the tab to apply onto
// whichever pair is open. delete_saved's pair_template deletes one.
import { z } from "zod";
import { CORR_MODES, CORR_SAMPLES, PAIRWISE_DEFAULTS, clampPairLag, type CorrSample } from "@/lib/correlationRuns";
import type { CorrFrequency, LegTransform } from "@/lib/correlationEngine";
import { CHART_KEYS, PAIRWISE_VIEW_OPENING, PAIR_TEMPLATES_KEY, pairTemplateOf, pairTemplatesWithout, sanitizeTransform, withPairTemplate, type PairTemplate } from "@/lib/corrPairTemplates";
import { pickerSpecs } from "./matrixLists";
import { templatePrefPath } from "./pageTemplateKeys";
import type { Kit } from "./siteTools";
import type { Api, ApiAnswer } from "./tools";

/** The Pairwise tab's bars (its CORR_FREQS). */
const CORR_FREQUENCIES = ["hourly", "daily", "weekly", "monthly", "quarterly"] as const satisfies readonly CorrFrequency[];
/** The leg transforms the tab offers (sanitizeTransform's kinds). */
const TRANSFORM_KINDS = ["rsi", "sma", "ema", "roc", "zscore", "vol"] as const satisfies readonly LegTransform["kind"][];
/** A stock leg's metric may be the bar's own prices. */
const PRICE_FIELDS = ["close", "open", "high", "low"];

/** The tab's templates as it loads them: none saved yet is none. Anything but a list is refused, as a write would
 *  replace it. */
export async function storedPairTemplates(api: Api, need: (a: ApiAnswer, what: string) => any): Promise<PairTemplate[]> {
  const v = need(await api.get(templatePrefPath(PAIR_TEMPLATES_KEY)), "Correlation's pair templates")?.value;
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error("Correlation's pair templates aren't a list: left as they are");
  return v as PairTemplate[];
}

const legShown = (metric: string | null, macro: string | null) => macro ?? metric ?? "the pair's own leg (a basket)";
const transformShown = (t: LegTransform | null) => (t ? `${t.kind}(${t.period})` : null);
export const pairTemplateShown = (t: PairTemplate) => ({
  id: t.id, name: t.name, a: legShown(t.metricA, t.macroA), b: legShown(t.metricB, t.macroB),
  ...(t.transformA ? { transform_a: transformShown(t.transformA) } : {}), ...(t.transformB ? { transform_b: transformShown(t.transformB) } : {}),
  mode: t.corrMode, frequency: t.corrFreq, window: t.corrWindow, lag: t.corrLag, sample: t.corrSample ?? "all",
  ...(t.customWindowOn ? { extra_window: t.customWindow } : {}),
});

export const pairTemplateKind = (api: Api, need: (a: ApiAnswer, what: string) => any) => ({
  what: "a template on Correlation's Pairwise tab",
  list: async () => (await storedPairTemplates(api, need)).map((t) => ({ ...t, label: t.name } as unknown as { id: string; label: string; [k: string]: unknown })),
  // The tab's × (pages/Correlation.tsx deletePairTemplate → pairTemplatesWithout).
  del: async (id: number | string) =>
    need(await api.post(templatePrefPath(PAIR_TEMPLATES_KEY), { value: pairTemplatesWithout(await storedPairTemplates(api, need), String(id)) }), "deleting the template"),
  shown: (x: Record<string, unknown>) => pairTemplateShown(x as unknown as PairTemplate),
});

const TRANSFORM = z.object({ kind: z.enum(TRANSFORM_KINDS), period: z.number().int().min(2).max(500) }).strict();

export function pairTemplateTool(k: Kit): void {
  const { tool, api, need, workbook } = k;
  // A template of the same name is written over, as the tab's Save does: so it takes a yes.
  const DELETES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

  tool("save_pair_template", {
    title: "Save a template on Correlation's Pairwise tab",
    description: [
      "Save a template on Correlation › Pairwise, as the tab's Templates Save does: everything about the analysis but the names. One click there puts it on the pair that is open: each leg's metric (a macro leg whole), the transforms, mode, bars, window, lag and sample.",
      "Give legs `a` and `b` as run_page's pair_correlation takes them (TICKER:metric, TICKER for its close, MACRO:id, or BASKET:<a saved basket's id or name>): of a stock leg only the metric is kept, and a basket leg leaves the open pair's leg as it is.",
      "A metric is a stored series (list_metrics) or open, high, low, close. The rest are pair_correlation's settings, each the tab's opening value unless given; `extra_window` is its custom window. Its charts, panes, layout and time range are as it opens.",
      "A template of the same name (exactly, as the tab matches) is replaced only with `replace: true`.",
    ].join(" "),
    inputSchema: {
      name: z.string().min(1).max(80), a: z.string().min(1).max(120), b: z.string().min(1).max(120),
      transform_a: TRANSFORM.optional().describe("an indicator taken of leg A first: rsi, sma, ema, roc, zscore or vol, with its period"),
      transform_b: TRANSFORM.optional(),
      mode: z.enum(CORR_MODES as [string, ...string[]]).optional(), frequency: z.enum(CORR_FREQUENCIES).optional(),
      window: z.number().int().min(5).max(2520).optional(), lag: z.number().int().min(-500).max(500).optional(),
      sample: z.enum(CORR_SAMPLES.map((x) => x.key) as [CorrSample, ...CorrSample[]]).optional(),
      extra_window: z.number().int().min(5).max(2520).optional(),
      replace: z.boolean().default(false),
    },
    annotations: { ...DELETES, title: "Save a template on Correlation's Pairwise tab" },
  }, (async (a: {
    name: string; a: string; b: string; transform_a?: LegTransform; transform_b?: LegTransform; mode?: string; frequency?: CorrFrequency;
    window?: number; lag?: number; sample?: CorrSample; extra_window?: number; replace: boolean;
  }) => {
    const name = a.name.trim();
    if (!name) throw new Error("the template needs a name");
    const [specA] = await pickerSpecs(k, [a.a.trim()]);
    const [specB] = await pickerSpecs(k, [a.b.trim()]);
    let held: Set<string> | null = null;
    for (const [leg, spec] of [["a", specA], ["b", specB]] as const) {
      if (/^(MACRO|BASKET):/.test(spec)) continue;
      const metric = spec.split(":").slice(1).join(":") || "close";
      if (!held) {
        held = new Set(PRICE_FIELDS);
        for (const n of await workbook(api)) for (const m of n.metrics ?? []) held.add(m);
      }
      if (!held.has(metric)) throw new Error(`leg ${leg}: no workbook name has a series called "${metric}" (list_metrics has the exact names; open, high, low and close are the bars')`);
    }
    const transform = (t: LegTransform | undefined) => (t ? sanitizeTransform(t) : null);
    const have = await storedPairTemplates(api, need);
    const twin = have.find((t) => t.name === name);
    if (twin && !a.replace) {
      return { saved: false, already_there: pairTemplateShown(twin), note: "the tab has a template of this name: give another `name`, or `replace: true` if the person asked to replace it" };
    }
    // The tab's id is the time of the press; two of the connector's saves can't share a millisecond's id.
    let now = Date.now();
    while (have.some((t) => t.id === `tpl-${now}`)) now++;
    // The tab's state as it opens, with what was asked: pages/Correlation.tsx saveCurrentTemplate's own call.
    const tpl = pairTemplateOf({
      specA, specB, corrTransformA: transform(a.transform_a), corrTransformB: transform(a.transform_b),
      corrMode: a.mode ?? PAIRWISE_DEFAULTS.mode, corrFreq: a.frequency ?? PAIRWISE_DEFAULTS.freq,
      corrWindow: String(a.window ?? PAIRWISE_DEFAULTS.window), corrLag: String(clampPairLag(a.lag ?? PAIRWISE_DEFAULTS.lag)),
      visibleWindows: PAIRWISE_VIEW_OPENING.visibleWindows,
      customWindow: a.extra_window != null ? String(a.extra_window) : PAIRWISE_VIEW_OPENING.customWindow, customWindowOn: a.extra_window != null,
      visibleCorrCharts: CHART_KEYS, corrLayout: PAIRWISE_VIEW_OPENING.corrLayout, corrPanesVisible: PAIRWISE_VIEW_OPENING.corrPanesVisible,
      corrTimeRange: PAIRWISE_VIEW_OPENING.corrTimeRange, corrSample: a.sample ?? PAIRWISE_DEFAULTS.sample, corrChange: {}, indicatorsMap: {},
    }, name, now);
    const next = withPairTemplate(have, tpl);
    need(await api.post(templatePrefPath(PAIR_TEMPLATES_KEY), { value: next }), "saving the template");
    return {
      saved: true, ...(twin ? { replaced: pairTemplateShown(twin) } : {}), template: pairTemplateShown(tpl),
      opens: "on /correlation, Pairwise tab: under Templates, one click puts it on the pair that is open",
      templates_now: next.length,
    };
  }), true);
}
