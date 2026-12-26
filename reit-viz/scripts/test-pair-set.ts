// Pair-set model tests. Run: npx tsx scripts/test-pair-set.ts
import {
  EMPTY_PAIR_SET, legCombos, legsOf, migrateLegacy, parsePairList, resolvePairs, unorderedKey,
  withFlip, withLegs, withPair, withoutLeg, withoutPair, type PairSetState,
} from "../client/src/lib/pairSet";

let failures = 0;
function eq(got: unknown, want: unknown, msg: string) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) console.log("  ok   " + msg);
  else { failures++; console.log(`  FAIL ${msg}\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`); }
}
const S = (p: Partial<PairSetState>): PairSetState => ({ ...EMPTY_PAIR_SET, ...p });

eq(unorderedKey("B", "A"), unorderedKey("A", "B"), "identity ignores order");
eq(legCombos(["A", "B", "C"]), ["A/B", "A/C", "B/C"], "combos in leg order, first leg numerator");
eq(resolvePairs(S({ legs: ["A", "B", "C"] })).length, 3, "3 legs -> 3 pairs");
eq(resolvePairs(S({ legs: ["A", "B"], explicit: ["B/A"] })), ["B/A"], "explicit wins orientation, no second row");
eq(resolvePairs(S({ explicit: ["A/B", "B/A"] })), ["A/B"], "explicit reversed duplicate collapses");
eq(resolvePairs(S({ legs: ["A", "B"], flipped: [unorderedKey("A", "B")] })), ["B/A"], "flip applies to a combo");
eq(resolvePairs(S({ legs: ["A", "B", "C"], excluded: [unorderedKey("A", "C")] })), ["A/B", "B/C"], "removed combo stays out");
const legs32 = Array.from({ length: 32 }, (_, i) => `T${i}`);
eq(resolvePairs(S({ legs: legs32 })).length, 496, "32 legs -> 496 pairs");
eq(resolvePairs(S({ legs: Array.from({ length: 100 }, (_, i) => `L${i}`) })).length, 4950, "no leg cap: 100 legs -> 4,950 pairs");
eq(resolvePairs(S({ legs: legs32 }), 200).length, 200, "cap respected");
eq(resolvePairs(S({ legs: ["A", "B"], explicit: ["X/Y"] }), 1), ["X/Y"], "explicit pairs run first under a cap");
eq(resolvePairs(S({ legs: ["BRK/A", "O"] })), ["BRK/A/O"], "slashed leg splits on the page's legs");
eq(legsOf(["A/B", "B/C"]), ["A", "B", "C"], "legsOf distinct first-seen");

const s1 = withPair(S({ legs: ["A", "B"] }), "B", "A");
eq(s1.explicit, [], "adding a pair the legs form is a no-op");
const s2 = withoutPair(S({ legs: ["A", "B", "C"] }), "A/B");
eq(resolvePairs(s2), ["A/C", "B/C"], "removing a combo excludes it");
eq(resolvePairs(withPair(s2, "B", "A")), ["A/B", "A/C", "B/C"], "re-adding a removed combo restores it");
eq(resolvePairs(withoutPair(S({ explicit: ["A/B"] }), "A/B")), [], "removing an explicit pair");
eq(resolvePairs(withoutPair(S({ explicit: ["X/Y"] }), "Y/X")), [], "removal ignores orientation");
eq(resolvePairs(withFlip(withFlip(S({ explicit: ["A/B"] }), "A/B"), "B/A")), ["A/B"], "double flip round-trips");
eq(withLegs(S({ legs: legs32 }), ["X", "Y", "Z"]).legs.length, 35, "no leg cap: nothing dropped");
eq(withLegs(S({ legs: ["A"] }), ["a", " A "]).legs, ["A"], "legs normalised and deduped");
eq(resolvePairs(withoutLeg(S({ legs: ["A", "B", "C"], explicit: ["A/X"] }), "A")), ["A/X", "B/C"], "removing a leg keeps explicit pairs");

eq(migrateLegacy(["well/vtr", 3]).explicit, ["WELL/VTR"], "legacy string[] migrates");
eq(migrateLegacy({ legs: ["a", "A"], explicit: [] }).legs, ["A"], "object shape sanitised");
eq(migrateLegacy(null), EMPTY_PAIR_SET, "junk -> empty");

const p = parsePairList("well/vtr, O / NNN;PLD\nREXR  bad$ A/A");
eq(p.pairs, [["WELL", "VTR"], ["O", "NNN"]], "paste: pairs");
eq(p.legs, ["PLD", "REXR"], "paste: bare symbols are legs");
eq(p.bad, ["BAD$", "A/A"], "paste: bad tokens reported");

console.log(failures ? `\n${failures} FAILED` : "\nall pair-set checks passed");
process.exitCode = failures ? 1 : 0;
