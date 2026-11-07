// Scanner pair alert rule. Run from reit-viz/:
// npx tsx --tsconfig tsconfig.json scripts/test-scanner-alert.ts
import { scannerPairAlertScore, SCANNER_PAIR_ALERT, tradeHitOf } from "../client/src/lib/scannerPairRow";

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

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
