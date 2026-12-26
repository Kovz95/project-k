// Weekly Ranks rebuild maths + migration (client/src/lib/rankTrends.ts,
// client/src/lib/rankingsModel.ts, docs/weekly-ranks-rebuild-plan.md).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-rank-trends.ts
import {
  daysBefore, groupSeries, groupStats, headToHead, mergeChartPoints, nameTrend, normalizeHistory, percentileOf,
  pointOnOrBefore, rankSeries, recordPoint, thinHistory, tiltZ, weekKey, type RankPoint,
} from "../client/src/lib/rankTrends";
import { basketKey, emptyBlob, migrateLists, normalizeBlob, uniqueName, type LegacyList } from "../client/src/lib/rankingsModel";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};
const near = (a: number | null, b: number, eps = 1e-9) => a != null && Number.isFinite(a) && Math.abs(a - b) < eps;

// ── weekKey / history ───────────────────────────────────────────────────────
check("weekKey: Wednesday → Monday", weekKey("2026-12-02") === "2026-11-30");
check("weekKey: Sunday → the Monday before", weekKey("2026-12-06") === "2026-11-30");
check("weekKey: Monday is its own week", weekKey("2026-11-30") === "2026-11-30");
check("daysBefore", daysBefore("2026-12-02", 7) === "2026-11-25");

let h: RankPoint[] = [];
h = recordPoint(h, "2026-11-02", ["A", "B", "C"]);
check("first point recorded", h.length === 1 && h[0].date === "2026-11-02");
const same = recordPoint(h, "2026-11-03", ["A", "B", "C"]);
check("unchanged order next day → same array (no write)", same === h);
h = recordPoint(h, "2026-11-03", ["B", "A", "C"]);
check("changed order → new point", h.length === 2 && h[1].order.join() === "B,A,C");
h = recordPoint(h, "2026-11-03", ["C", "B", "A"]);
check("same day again → replaces that day's point", h.length === 2 && h[1].order.join() === "C,B,A");
const back = recordPoint(h, "2026-11-03", ["A", "B", "C"]);
check("back to the previous day's order → today's point dropped", back.length === 1 && back[0].date === "2026-11-02");
check("empty order is never recorded", recordPoint(h, "2026-11-04", []) === h);
check("normalizeHistory sorts, dedupes by date, drops junk",
  JSON.stringify(normalizeHistory([{ date: "2026-11-05", order: ["X"] }, { date: "bad", order: [] }, { date: "2026-11-01", order: ["Y"] }, { date: "2026-11-05", order: ["Z"] }, null]))
  === JSON.stringify([{ date: "2026-11-01", order: ["Y"] }, { date: "2026-11-05", order: ["Z"] }]));

// thinning: daily points over a year; older than 182 days → one per week (the last)
const daily: RankPoint[] = [];
for (let d = 0; d < 365; d++) daily.push({ date: daysBefore("2026-12-02", 364 - d), order: [d % 2 ? "A" : "B", d % 2 ? "B" : "A"] });
const thin = thinHistory(daily, "2026-12-02");
const old = thin.filter((p) => p.date < daysBefore("2026-12-02", 182));
const oldWeeks = new Set(old.map((p) => weekKey(p.date)));
check("thin: recent 182 days all kept", thin.filter((p) => p.date >= daysBefore("2026-12-02", 182)).length === daily.filter((p) => p.date >= daysBefore("2026-12-02", 182)).length);
check("thin: older points one per week", old.length === oldWeeks.size, { old: old.length, weeks: oldWeeks.size });
check("thin: keeps the LAST point of each old week", old.every((p) => {
  const wk = weekKey(p.date);
  const last = daily.filter((q) => q.date < daysBefore("2026-12-02", 182) && weekKey(q.date) === wk).pop();
  return last?.date === p.date;
}));
check("thin: nothing to drop → same array", thinHistory(h, "2026-12-02") === h);

// ── chart points ────────────────────────────────────────────────────────────
const pts = mergeChartPoints(
  [{ date: "2026-11-02", order: ["A", "B"] }, { date: "2026-11-09", order: ["B", "A"] }, { date: "2026-12-02", order: ["A", "B"] }],
  [{ id: "s1", name: "Week of 2026-11-09", date: "2026-11-09", order: ["A", "B", "C"] }, { id: "s0", name: "Old", date: "2026-10-26", order: ["C", "A"] }],
  ["C", "B", "A"], "2026-12-02",
);
check("merge: dates sorted, one per date", pts.map((p) => p.date).join() === "2026-10-26,2026-11-02,2026-11-09,2026-12-02");
check("merge: snapshot wins over auto on the same date", pts[2].kind === "snapshot" && pts[2].order.length === 3 && pts[2].id === "s1");
check("merge: live wins today", pts[3].kind === "live" && pts[3].order.join() === "C,B,A");
check("pointOnOrBefore", pointOnOrBefore(pts, "2026-11-08")?.date === "2026-11-02" && pointOnOrBefore(pts, "2026-10-01") === null);

// ── series ──────────────────────────────────────────────────────────────────
check("percentile: top 100, bottom 0, middle 50", percentileOf(1, 5) === 100 && percentileOf(5, 5) === 0 && percentileOf(3, 5) === 50 && percentileOf(1, 1) === 100);
const rs = rankSeries(pts, ["A", "C"], "rank");
check("rankSeries rank", JSON.stringify(rs.A) === "[2,1,1,3]" && JSON.stringify(rs.C) === "[1,null,3,1]");
const ps = rankSeries(pts, ["A"], "pct");
check("rankSeries percentile uses each point's size", near(ps.A[0], 0) && near(ps.A[1], 100) && near(ps.A[2], 100) && near(ps.A[3], 0) && near(rankSeries([{ date: "2026-11-01", order: ["X", "A", "Y"] }], ["A"], "pct").A[0], 50));
const nt = nameTrend(pts, "A", 1);
check("nameTrend best/worst/avg/weeks in top", nt.best === 1 && nt.worst === 3 && near(nt.avg, 1.75) && nt.weeksInTop === 2, nt);

// ── tilt z (closed form vs brute-force permutations) ────────────────────────
// All C(n,k) subsets of ranks 1..n: the mean rank's mean and SD must match the formula.
const subsetsMeanSd = (n: number, k: number) => {
  const means: number[] = [];
  const rec = (start: number, left: number, sum: number) => {
    if (left === 0) { means.push(sum / k); return; }
    for (let r = start; r <= n - left + 1; r++) rec(r + 1, left - 1, sum + r);
  };
  rec(1, k, 0);
  const mu = means.reduce((s, x) => s + x, 0) / means.length;
  const sd = Math.sqrt(means.reduce((s, x) => s + (x - mu) ** 2, 0) / means.length);
  return { mu, sd };
};
for (const [n, k] of [[8, 3], [10, 4], [12, 2], [9, 8]] as const) {
  const { mu, sd } = subsetsMeanSd(n, k);
  const zTop = tiltZ(mu - sd, k, n); // a group one SD better than random
  check(`tiltZ matches all ${n}C${k} subsets (centre ${(n + 1) / 2}, one SD → z=1)`, near(mu, (n + 1) / 2) && near(zTop, 1, 1e-9), { mu, sd, zTop });
}
check("tiltZ null for one name or the whole list", tiltZ(1, 1, 10) === null && tiltZ(5.5, 10, 10) === null);

// ── group stats / head-to-head / group series ───────────────────────────────
const order = ["A1", "A2", "B1", "A3", "B2", "C1", "B3", "C2"]; // N = 8, q = 2
const grp = (t: string) => t[0];
const gs = groupStats(order, grp);
const A = gs.find((g) => g.label === "A")!, B = gs.find((g) => g.label === "B")!, C = gs.find((g) => g.label === "C")!;
check("groupStats sorted by avg rank", gs.map((g) => g.label).join() === "A,B,C");
check("A: avg 2.33, median 2, best 1, worst 4", near(A.avgRank, 7 / 3) && A.medianRank === 2 && A.best === 1 && A.worst === 4);
check("A: top quarter share 2/3, bottom 0", near(A.topQ, 2 / 3) && A.bottomQ === 0);
check("C: bottom quarter share 1/2 (rank 8 of 8; rank 6 isn't bottom 2)", near(C.bottomQ, 0.5) && C.topQ === 0);
check("avg percentile A = mean of (100,85.7,42.9)", near(A.avgPct, (100 + (100 * 6) / 7 + (100 * 4) / 7) / 3));
check("tilt z: A positive, C negative", (A.tiltZ ?? 0) > 1 && (C.tiltZ ?? 0) < -1, { A: A.tiltZ, B: B.tiltZ, C: C.tiltZ });
check("tilt z for A by formula", near(A.tiltZ, (4.5 - 7 / 3) / Math.sqrt((9 * 5) / 36)));
const hh = headToHead(order, grp, [["A1", "B1"], ["C1", "B2"], ["C2", "A3"], ["A2", "A1"]]);
check("h2h: A over B in 8 of 9 pairs", hh.cells.A.B.above === 8 && hh.cells.A.B.pairs === 9 && near(hh.cells.A.B.share, 8 / 9));
check("h2h: shares are complementary", near((hh.cells.B.A.share ?? 0) + (hh.cells.A.B.share ?? 0), 1));
check("h2h: direct calls between groups (same-group call ignored)", hh.cells.A.B.callsFor === 1 && hh.cells.B.A.callsAgainst === 1 && hh.cells.C.B.callsFor === 1 && hh.cells.C.A.callsFor === 1 && hh.cells.A.C.callsAgainst === 1);
const gser = groupSeries([{ date: "2026-11-01", order: ["A1", "B1"] }, { date: "2026-11-08", order: order }], grp, ["A", "B", "C"]);
check("groupSeries per point (C absent at first)", near(gser.A[0], 100) && near(gser.B[0], 0) && gser.C[0] === null && near(gser.A[1], A.avgPct));

// ── migration ───────────────────────────────────────────────────────────────
check("uniqueName", uniqueName("My Book", new Set(["My Book"])) === "My Book (ranked)" && uniqueName("My Book", new Set(["My Book", "My Book (ranked)"])) === "My Book (ranked 2)" && uniqueName("X", new Set()) === "X");
const snap = { id: "2026-11-27-abc", name: "Week of 2026-11-27", date: "2026-11-27", order: ["O", "PLD", "ADC"], pins: [["O", "PLD"]] as Array<[string, string]> };
const myBook: LegacyList = {
  id: "wl-1", name: "My Book", basketId: "auto:industryGroup:Real Estate", extras: ["JAN"], removed: ["XYZ"],
  order: ["O", "PLD", "ADC", "JAN"], pins: [["O", "PLD"], ["PLD", "ADC"], ["ADC", "JAN"]], ties: [],
  pinMeta: { "O>PLD": { at: "2026-11-20T10:00:00Z", note: "cheaper" } }, log: [{ at: "2026-11-20T10:00:00Z", kind: "pin", a: "O", b: "PLD", op: "add" }],
  snapshots: [snap as any], compareId: "",
};
const onSaved: LegacyList = { id: "wl-2", name: "Office", basketId: "b-office", order: ["BXP", "VNO"], pins: [], snapshots: [] };
const empty: LegacyList = { id: "wl-3", name: "Empty", order: [], pins: [] };
const baskets = [
  { id: "auto:industryGroup:Real Estate", name: "Auto IndG: Real Estate", tickers: ["O", "PLD", "ADC", "XYZ"], auto: true },
  { id: "b-office", name: "Office REITs", tickers: ["BXP", "VNO", "SLG"] },
];
let n = 0;
const mk = () => `new-${++n}`;
const m1 = migrateLists(emptyBlob(), [myBook, onSaved, empty], { mode: "bloomberg", baskets, makeId: mk, now: "2026-12-02T12:00:00Z", legacyActiveId: "wl-1" });
check("hand-edited list → a new saved basket of its ranked names", m1.create.length === 1 && m1.create[0].name === "My Book" && m1.create[0].tickers.join() === "O,PLD,ADC,JAN" && m1.create[0].dataMode === "bloomberg", m1.create);
const bk = basketKey("new-1");
const r1 = m1.blob.rankings[bk];
check("…its order, calls, notes, log and snapshots carried over", !!r1 && r1.order.join() === "O,PLD,ADC,JAN" && r1.pins.length === 3 && r1.pinMeta["O>PLD"].note === "cheaper" && r1.log.length === 1 && r1.snapshots[0].id === snap.id && r1.label === "My Book");
check("list on a saved basket with no edits → attached to that basket", !!m1.blob.rankings[basketKey("b-office")] && m1.blob.rankings[basketKey("b-office")].label === "Office REITs");
check("empty list skipped", Object.keys(m1.blob.rankings).length === 2);
check("legacy ids map to keys; active key from the active list", m1.blob.legacyIds!["wl-1"] === bk && m1.blob.legacyIds!["wl-2"] === basketKey("b-office") && m1.blob.activeKey === bk);
check("bloomberg marked migrated", m1.blob.migrated?.bloomberg === "2026-12-02T12:00:00Z" && !m1.blob.migrated?.factset);
// The FactSet copy (identical content) folds into the same ranking
const fsCopy: LegacyList = { ...myBook, id: "wl-9", name: "My Book (from Bloomberg)", basketId: "auto:industryGroup:Real Estate" };
const m2 = migrateLists(m1.blob, [fsCopy], { mode: "factset", baskets: [...baskets, { id: "new-1", name: "My Book", tickers: ["O", "PLD", "ADC", "JAN"] }], makeId: mk, now: "2026-12-02T12:00:01Z", legacyActiveId: "wl-9" });
check("identical FactSet copy → folded into the Bloomberg ranking (no new basket)", m2.create.length === 0 && Object.keys(m2.blob.rankings).length === 2 && m2.blob.legacyIds!["wl-9"] === bk, m2.report);
check("active key unchanged by the second mode", m2.blob.activeKey === bk && !!m2.blob.migrated?.factset);
// A changed FactSet copy → its own basket with a free name
const fsChanged: LegacyList = { ...fsCopy, id: "wl-10", order: ["PLD", "O", "ADC", "JAN"] };
const m3 = migrateLists(m1.blob, [fsChanged], { mode: "factset", baskets: [...baskets, { id: "new-1", name: "My Book", tickers: ["O", "PLD", "ADC", "JAN"] }], makeId: mk, now: "x" });
check("changed FactSet copy → its own basket, free name, factset-tagged", m3.create.length === 1 && m3.create[0].name === "My Book (from Bloomberg)" && m3.create[0].dataMode === "factset", m3.create);
// Re-running against a basket that already exists with the same names reuses it
const m4 = migrateLists(emptyBlob(), [myBook], { mode: "bloomberg", baskets: [...baskets, { id: "pre", name: "My Book", tickers: ["JAN", "ADC", "PLD", "O"] }], makeId: mk, now: "x" });
check("a saved basket with the same name AND names is reused (idempotent re-run)", m4.create.length === 0 && !!m4.blob.rankings[basketKey("pre")], m4.report);
const m5 = migrateLists(emptyBlob(), [myBook], { mode: "bloomberg", baskets: [...baskets, { id: "other", name: "My Book", tickers: ["SPG"] }], makeId: mk, now: "x" });
check("a same-name basket with OTHER names is never overwritten", m5.create.length === 1 && m5.create[0].name === "My Book (ranked)");
// Two lists on the same saved basket → the second gets its own basket
const twin: LegacyList = { ...onSaved, id: "wl-11", name: "Office 2", order: ["VNO", "BXP"] };
const m6 = migrateLists(emptyBlob(), [onSaved, twin], { mode: "bloomberg", baskets, makeId: mk, now: "x" });
check("second list on an already-ranked basket → its own basket", m6.create.length === 1 && m6.create[0].name === "Office 2" && Object.keys(m6.blob.rankings).length === 2);
// Unattached auto basket list with no edits attaches to the auto basket
const autoOnly: LegacyList = { id: "wl-12", name: "RE", basketId: "auto:industryGroup:Real Estate", order: ["O", "PLD", "ADC", "XYZ"], pins: [["O", "PLD"]] };
const m7 = migrateLists(emptyBlob(), [autoOnly], { mode: "bloomberg", baskets, makeId: mk, now: "x" });
check("list on an auto basket → a saved basket (auto ids are per data mode)", m7.create.length === 1 && m7.create[0].tickers.join() === "O,PLD,ADC,XYZ" && !m7.blob.rankings[basketKey("auto:industryGroup:Real Estate")]);
// Stale hand edits (an added name the basket now holds, a removed name it no longer
// holds) don't count: the list attaches to its saved basket (prod's FactSet "QRT").
const stale: LegacyList = { id: "wl-13", name: "Office ranked", basketId: "b-office", extras: ["VNO"], removed: ["HIW"], order: ["VNO", "BXP"], pins: [] };
const m8 = migrateLists(emptyBlob(), [stale], { mode: "factset", baskets, makeId: mk, now: "x" });
check("stale hand edits → attached to the saved basket", m8.create.length === 0 && !!m8.blob.rankings[basketKey("b-office")], m8.report);
const live: LegacyList = { ...stale, id: "wl-14", extras: ["KRC"] };
const m9 = migrateLists(emptyBlob(), [live], { mode: "factset", baskets, makeId: mk, now: "x" });
check("an added name the basket lacks → its own basket", m9.create.length === 1);
// normalizeBlob round trip + junk tolerance
const nb = normalizeBlob(JSON.parse(JSON.stringify(m2.blob)));
check("normalizeBlob round-trips", JSON.stringify(nb.rankings[bk].order) === JSON.stringify(r1.order) && nb.activeKey === bk && nb.legacyIds!["wl-9"] === bk);
check("normalizeBlob tolerates junk", normalizeBlob(null).v === 2 && Object.keys(normalizeBlob({ rankings: { x: 5, y: { order: "no" } } }).rankings).join() === "y");

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
