// Viz's own: ready-made Scanner templates, listed above the saved ones in the
// Scanner's "Load template…" menu (app/scanner/page.tsx ScannerTemplateSection).
// They ship with the app, so they can't be deleted; saving one under a new name
// makes an editable copy. Loading one does what loading a saved template does,
// and may also switch the scan mode (`scanMode`), which saved templates leave alone.
import type { ConditionEntry, TimeframeGroup } from "@/stock-alerts/app/alerts/add/_components/types";
import type { SavedTemplate } from "@/stock-alerts/lib/scanner-template-types";

export type BuiltInScannerTemplate = SavedTemplate & {
  /** Stable key; the menu's value is `BUILT_IN_PREFIX + id`. */
  id: string;
  /** One or two sentences under the menu once it's picked. */
  description: string;
  /** "pairs" switches the Scanner to Ratio pairs (the pair list itself is untouched). */
  scanMode?: "pairs";
};

/** Menu values of ready-made templates, so they never clash with a saved template's name. */
export const BUILT_IN_PREFIX = "builtin::";

/**
 * Charts' HARSI RSI line (HARSI (Charts version) › "HARSI RSI line"). It is drawn
 * around zero: 0 is an RSI of 50 on the Heikin-Ashi close.
 */
function harsiLine(id: string, op: "<" | ">", level: number): ConditionEntry {
  return {
    id,
    category: "harsi_charts",
    type: "harsi_charts_level",
    params: { harsiChartsPeriod: 14, harsiChartsSmoothing: 1, harsiChartsOperator: op, harsiChartsLevel: level },
  };
}

/** RSI › RSI Level, RSI(14) of the close. */
function rsiLevel(id: string, op: "<" | ">", level: number): ConditionEntry {
  return { id, category: "rsi", type: "rsi_level", params: { rsiPeriod: 14, rsiLevelOperator: op, rsiLevel: level } };
}

const word = (op: "<" | ">") => (op === "<" ? "below" : "above");

/**
 * Ratio pairs where the daily HARSI line and RSI(14) sit on one side of 50 and the
 * weekly ones on the other. Scans on daily bars; the weekly group reads the last
 * finished week.
 */
function dailyVsWeekly(daily: "<" | ">", weekly: "<" | ">", savedAt: string): BuiltInScannerTemplate {
  return {
    kind: "template",
    id: `pairs-daily-${word(daily)}-50-weekly-${word(weekly)}-50`,
    name: `Pairs: daily ${word(daily)} 50, weekly ${word(weekly)} 50 (HARSI + RSI)`,
    description:
      `Daily HARSI line and RSI(14) both ${word(daily)} 50, while the weekly ones are both ${word(weekly)} 50. The HARSI ` +
      "line is drawn around zero, so its 50 is 0. Switches the scan to Ratio pairs: pick the pairs, then run.",
    scanMode: "pairs",
    conditions: [],
    combinationLogic: "AND",
    enableMixedTimeframe: true,
    timeframeGroups: [
      {
        id: "daily",
        timeframe: "1d",
        combinationLogic: "AND",
        conditions: [harsiLine("daily-harsi", daily, 0), rsiLevel("daily-rsi", daily, 50)],
      },
      {
        id: "weekly",
        timeframe: "1wk",
        combinationLogic: "AND",
        conditions: [harsiLine("weekly-harsi", weekly, 0), rsiLevel("weekly-rsi", weekly, 50)],
      },
    ],
    interGroupLogic: "AND",
    timeframe: "1d",
    lookbackDays: 0,
    savedAt,
  };
}

export const BUILT_IN_SCANNER_TEMPLATES: BuiltInScannerTemplate[] = [
  dailyVsWeekly("<", ">", "2026-12-14"),
  dailyVsWeekly(">", "<", "2026-12-14"),
];

/** The template's groups as fresh state: new ids, and nothing shared with the constant above. */
export function freshGroups(groups: TimeframeGroup[], newId: () => string = () => crypto.randomUUID()): TimeframeGroup[] {
  return groups.map((g) => ({
    ...g,
    id: newId(),
    conditions: g.conditions.map((c) => ({ ...c, id: newId(), params: structuredClone(c.params) })),
  }));
}

/**
 * Add Alert, pre-filled with a ready-made pairs template: a ratio alert with the
 * template's groups (ids dropped), "Alert once per setup" on, and the pair left
 * to pick (`?ratio=1`, read by AddAlertPrefill). Nothing is saved until "Add alert".
 */
export function templateAlertHref(t: BuiltInScannerTemplate): string {
  const q = new URLSearchParams();
  q.set("ratio", "1");
  q.set("timeframe", t.timeframe);
  q.set(
    "groups",
    JSON.stringify(
      t.timeframeGroups.map((g) => ({
        timeframe: g.timeframe,
        conditions: g.conditions.map(({ category, type, params }) => ({ category, type, params })),
      })),
    ),
  );
  q.set("once", "1");
  q.set("from", `Scanner template: ${t.name}`);
  return `/alerts/add?${q.toString()}`;
}
