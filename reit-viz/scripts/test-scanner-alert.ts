// Scanner pair alert rule. Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-scanner-alert.ts
import { scannerPairAlertScore, SCANNER_PAIR_ALERT, tradeHitOf } from "../client/src/lib/scannerPairRow";
import { tradeEdge, edgeEvidence, upShare } from "../client/src/lib/tradeEdge";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail}`);
};

// A long trade worked when moves went up; a short one when they went down.
check("long trade", tradeHitOf({ avg_20d: 2, up_20d: 80 }) === 80);
check("short trade", tradeHitOf({ avg_20d: -2, up_20d: 20 }) === 80);
check("short trade that mostly lost", tradeHitOf({ avg_20d: -2, up_20d: 70 }) === 30);
check("no data", tradeHitOf({ avg_20d: null, up_20d: 50 }) === null && tradeHitOf(undefined) === null);

const row = (o: object) => ({ n: 200, tradeHit20d: 80, expectedMove20dPct: 5, ...o });
check("a strong pair qualifies", (scannerPairAlertScore(row({})) ?? 0) > 0);
check("a short pair qualifies on size", (scannerPairAlertScore(row({ expectedMove20dPct: -5 })) ?? 0) > 0);
check("too few samples", scannerPairAlertScore(row({ n: 99 })) === null);
check("too low a hit rate", scannerPairAlertScore(row({ tradeHit20d: 74 })) === null);
check("too small a move", scannerPairAlertScore(row({ expectedMove20dPct: 2.9 })) === null);
check("no hit rate", scannerPairAlertScore(row({ tradeHit20d: null })) === null);
const strong = scannerPairAlertScore(row({ tradeHit20d: 90, expectedMove20dPct: 8 }))!;
const weak = scannerPairAlertScore(row({ tradeHit20d: 76, expectedMove20dPct: 3 }))!;
check("stronger scores higher", strong > weak, `${strong.toFixed(0)} > ${weak.toFixed(0)}`);
check("the rule is adjustable", scannerPairAlertScore(row({ n: 60 }), { ...SCANNER_PAIR_ALERT, minN: 50 }) !== null);

// The edge label: beat the name's own rate, whichever way the trade goes.
const edge = (avg_20d: number, up_20d: number, normalUp: number | null, n = 200) => tradeEdge({ n, avg_20d, up_20d }, normalUp);
check("momentum that worked is an edge", edge(2, 75, 55).label === "actionable edge");
check("plain drift is no edge", edge(2, 58, 60).label.startsWith("NO edge"), edge(2, 58, 60).label);
check("a little better is marginal", edge(2, 62, 60).label === "marginal edge");
check("a short is judged on down moves", edge(-2, 30, 55).normal === 45 && edge(-2, 30, 55).worked === 70 && edge(-2, 30, 55).label === "actionable edge");
check("a short in a rising name can't lean on drift", edge(-2, 60, 55).label.startsWith("NO edge"));
check("too few samples stay marginal", edge(2, 75, 55, 99).label === "marginal edge");
check("a tiny move is no edge", edge(0.2, 75, 55).label.startsWith("NO edge"));
check("no baseline is no edge", edge(2, 75, null).label.startsWith("NO edge") && edgeEvidence(edge(2, 75, null)).includes("too little"));
check("evidence reads both rates", edgeEvidence(edge(2, 66, 49)) === "went that way 66% of the time vs 49% normally");
check("up share", upShare([1, 2, 3, 2, 1], 1) === 50 && upShare([1], 20) === null);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
