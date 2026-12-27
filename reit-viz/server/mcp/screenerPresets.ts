// The Stock Screener's saved presets (docs/mcp-full-app-plan.md A2): the page's "Save preset", built from the
// conditions research_screen's Stock Screener takes. A delete is delete_saved's `screener_preset` (siteTools.ts).
import { z } from "zod";
import { SCREENER_TEMPLATES, isPriceField, screenerPresetBody, stockScreenLabel } from "@/lib/stockScreenerDefaults";
import { STOCK_CONDITION, STOCK_FREQS, stockCondProblem, stockConditions, type StockCond } from "./researchScreen";
import { presetConditionCount, type Kit } from "./siteTools";

/** A preset as GET /api/screener-presets answers it (shared/schema.ts screenerPresets): the conditions as stored JSON. */
export type StoredScreenerPreset = { id: number; label: string; conditions: string; createdAt?: string };

export function screenerPresetTool(k: Kit): void {
  const { tool, api, need, workbook } = k;
  const CHANGES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  const same = (x: unknown, y: string) => String(x ?? "").trim().toLowerCase() === y.trim().toLowerCase();

  tool("save_screener_preset", {
    title: "Save a Stock Screener preset",
    description: [
      "Save a set of conditions as a preset on the Stock Screener, as its own \"Save preset\" does: a `label` and the conditions a name must all pass (AND), to load again from the page's saved presets. A preset holds only the conditions: no names, bars or relative-value filter of its own (research_screen with page `stock` screens names on them now; save_research_screen saves a screen to run nightly).",
      "The conditions are research_screen's for the Stock Screener: `conditions`, each built as the page's editor row builds one, or one of the page's ready-made screens as `template`, on `frequency` bars unless a condition names its own (`bars`). Each metric must be a price field (close, open, high, low, volume) or one the workbook carries (list_metrics).",
      "A preset of that label isn't saved twice (the page would keep both); delete_saved deletes one.",
    ].join(" "),
    inputSchema: {
      label: z.string().min(1).max(80).describe("the preset's name on the page"),
      conditions: z.array(STOCK_CONDITION).min(1).max(20).optional().describe("each: metric; indicator and indicator_period to read it through one; is (the operator); one right side: value, versus_metric (with versus_indicator and its period), or percentile (with percentile_days, its own history); any_within_days for any bar within that many days; bars for its own bar size"),
      template: z.enum(SCREENER_TEMPLATES.map((t) => t.name) as [string, ...string[]]).optional().describe(`one of the page's ready-made screens, in place of conditions: ${SCREENER_TEMPLATES.map((t) => t.name).join(", ")}`),
      frequency: z.enum(STOCK_FREQS).default("daily").describe("the bars a condition reads unless it names its own"),
    },
    annotations: { ...CHANGES, title: "Save a Stock Screener preset" },
  }, (async (a: { label: string; conditions?: StockCond[]; template?: string; frequency: string }) => {
    const label = a.label.trim();
    if (!label) throw new Error("the preset needs a label");
    if (!!a.template === !!a.conditions) throw new Error("give conditions, or a template, one of the two");
    const problem = (a.conditions ?? []).map(stockCondProblem).find(Boolean);
    if (problem) throw new Error(problem);
    // Each metric a condition reads is a price field or one the workbook carries (research_screen's own check).
    const carried = new Set((await workbook(api)).flatMap((n) => n.metrics ?? []));
    const unknown = [...new Set((a.conditions ?? []).flatMap((x) => [x.metric, x.versus_metric]).filter((m): m is string => m != null && !isPriceField(m) && !carried.has(m)))];
    if (unknown.length) throw new Error(`no workbook name carries ${unknown.map((m) => `"${m}"`).join(", ")} (list_metrics gives the exact names; price fields are close, open, high, low, volume)`);
    const have = (need(await api.get("/api/screener-presets"), "the screener presets") ?? []) as StoredScreenerPreset[];
    const twin = have.find((x) => same(x.label, label));
    if (twin) return { saved: false, already_there: { id: twin.id, label: twin.label, conditions: presetConditionCount(twin) }, note: "a preset of this label exists: pick another label, or delete that one first (delete_saved)" };
    const built = stockConditions({ template: a.template, conditions: a.conditions }, a.frequency);
    const body = screenerPresetBody(label, built)!;
    // What the page's "Save preset" posts (pages/Screener.tsx handleSavePreset → lib/stockScreenerDefaults).
    const made = need(await api.post("/api/screener-presets", body), "saving the preset") as { id?: number };
    return { saved: true, id: made?.id ?? null, label: body.label, reads: stockScreenLabel(built), conditions: built.length, ...(a.template ? { template: a.template } : {}), frequency: a.frequency, presets_now: have.length + 1 };
  }), true);
}
