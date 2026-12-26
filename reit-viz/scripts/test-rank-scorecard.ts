// Golden vectors for Weekly Ranks history + scorecard (docs/weekly-ranks-history-plan.md §6):
//   lib/rankScorecard — entry/exit lookup, ranking score (spread, IC, pairs right, quintiles), call hits
//   lib/rankHistory   — keys, call dates, log edits, call instances, pair history, as-of
// Run: npx tsx scripts/test-rank-scorecard.ts
import {
  entryIndex, closeAtOrBefore, windowFor, forwardReturn, scoreRanking, scoreCalls, bucketSize,
  type PriceBook, type CloseMap,
} from "../client/src/lib/rankScorecard";
import {
  pinKey, tieKey, localDate, dateOfAt, sortSnapshots, firstSeenIn, callDate, appendLog, dropLastAdd,
  noteLastAdd, callInstances, pairHistory, snapshotAsOf, LOG_CAP, callEvidenceDate,
  type CallEvent, type HistSnapshot,
} from "../client/src/lib/rankHistory";

let fails = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${extra ? " — " + extra : ""}`); if (!ok) fails++; };
const near = (a: number | null | undefined, b: number, eps = 1e-9) => a != null && Math.abs(a - b) < eps;

// ── Price book: 12 trading days, a weekend gap between 01-09 and 01-12 ──
const dates = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09",
  "2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15", "2026-01-16", "2026-01-20", "2026-01-21"];
const flat = (start: number, step: number): CloseMap => new Map(dates.map((_, i) => [i, start * (1 + step * i)]));

// ═══ rankScorecard ═══
{
  check("entryIndex exact", entryIndex(dates, "2026-01-07") === 2);
  check("entryIndex weekend → Friday", entryIndex(dates, "2026-01-10") === 4);
  check("entryIndex holiday (01-19) → prior day", entryIndex(dates, "2026-01-19") === 9);
  check("entryIndex before axis → -1", entryIndex(dates, "2025-12-31") === -1);
  check("entryIndex after axis → last", entryIndex(dates, "2026-02-01") === 11);

  const gappy: CloseMap = new Map([[0, 10], [1, 11], [7, 12]]);
  check("closeAtOrBefore exact", closeAtOrBefore(gappy, 1)?.close === 11);
  check("closeAtOrBefore walks back ≤5", closeAtOrBefore(gappy, 6)?.idx === 1);
  check("closeAtOrBefore beyond 5 stale → null", closeAtOrBefore(gappy, 7 - 1 + 0, 4) === null);
  check("closeAtOrBefore ignores 0 / NaN", closeAtOrBefore(new Map([[0, 5], [1, 0], [2, NaN]]), 2)?.idx === 0);

  check("windowFor since", JSON.stringify(windowFor(dates, "2026-01-06", "since")) === JSON.stringify({ entryIdx: 1, exitIdx: 11 }));
  check("windowFor 5 days", windowFor(dates, "2026-01-06", 5)?.exitIdx === 6);
  check("windowFor horizon not elapsed → null", windowFor(dates, "2026-01-16", 5) === null);
  check("windowFor made on last day, since → null", windowFor(dates, "2026-01-21", "since") === null);
}

// Perfect order: A rises most … L falls most (12 names, distinct slopes).
const names = "ABCDEFGHIJKL".split("");
const closes = new Map<string, CloseMap>();
names.forEach((t, i) => closes.set(t, flat(100, 0.01 * (6 - i)))); // A +6%/day … L −5%/day
const pb: PriceBook = { dates, closes };
{
  const r = forwardReturn(pb, "A", "2026-01-05", 5);
  check("forwardReturn A 5d", near(r, (100 * 1.3) / 100 - 1), String(r));
  check("forwardReturn unknown ticker → null", forwardReturn(pb, "ZZZ", "2026-01-05", 5) === null);

  const right = scoreRanking(names, "2026-01-05", "since", pb, { kind: "frac", frac: 0.2 });
  check("perfect order: IC = +1", near(right.ic, 1), String(right.ic));
  check("perfect order: pairs right = 1", near(right.pairsRight, 1));
  check("perfect order: spread > 0", (right.spread ?? 0) > 0);
  check("quintile bucket on n=12 → k=2", right.k === 2);
  check("quintiles monotonic down", right.quintiles.length === 5 && right.quintiles.every((q, i, a) => i === 0 || (q ?? 0) < (a[i - 1] ?? 0)));
  const top2 = (right.perName[0].ret + right.perName[1].ret) / 2;
  const bot2 = (right.perName[10].ret + right.perName[11].ret) / 2;
  check("spread = mean(top 2) − mean(bottom 2)", near(right.spread, top2 - bot2));
  check("excess sums to ~0", Math.abs(right.perName.reduce((s, p) => s + p.excess, 0)) < 1e-9);

  const reversed = scoreRanking(names.slice().reverse(), "2026-01-05", "since", pb, { kind: "n", n: 3 });
  check("reversed order: IC = −1", near(reversed.ic, -1));
  check("reversed order: pairs right = 0", near(reversed.pairsRight, 0));
  check("reversed order: spread < 0", (reversed.spread ?? 0) < 0);
  check("fixed bucket n=3", reversed.k === 3);

  const withMissing = scoreRanking(["A", "ZZZ", "B", "C"], "2026-01-05", 5, pb, { kind: "frac", frac: 0.2 });
  check("unpriced names dropped + listed", withMissing.n === 3 && withMissing.unpriced.join() === "ZZZ");
  check("rank kept as original position", withMissing.perName.map((p) => p.rank).join() === "1,3,4");
  check("quintiles empty under 5 names", withMissing.quintiles.length === 0);
  check("bucket never more than half (n=3 → 1)", withMissing.k === 1);

  const young = scoreRanking(names, "2026-01-20", 5, pb, { kind: "frac", frac: 0.2 });
  check("too young for horizon → n 0, window null", young.n === 0 && young.window === null && young.spread === null);

  check("bucketSize n=7 quintile → 1", bucketSize(7, { kind: "frac", frac: 0.2 }) === 1);
  check("bucketSize n=60 quintile → 12", bucketSize(60, { kind: "frac", frac: 0.2 }) === 12);
  check("bucketSize n=60 third → 20", bucketSize(60, { kind: "frac", frac: 1 / 3 }) === 20);
  check("bucketSize n=8, top 10 → 4", bucketSize(8, { kind: "n", n: 10 }) === 4);
  check("bucketSize n=1 → 0", bucketSize(1, { kind: "n", n: 5 }) === 0);

  // Ties in return count half a pair.
  const tiePb: PriceBook = { dates, closes: new Map([["X", flat(100, 0.01)], ["Y", flat(50, 0.01)], ["Z", flat(100, -0.01)]]) };
  const tied = scoreRanking(["X", "Y", "Z"], "2026-01-05", "since", tiePb, { kind: "n", n: 1 });
  check("equal returns count half (2.5 / 3)", near(tied.pairsRight, 2.5 / 3), String(tied.pairsRight));
}
{
  const calls = [
    { a: "A", b: "L", date: "2026-01-05" },   // right
    { a: "L", b: "A", date: "2026-01-06" },   // wrong
    { a: "A", b: "ZZZ", date: "2026-01-06" }, // unpriced
    { a: "B", b: "C", date: "2026-01-20" },   // too young for 5d
  ];
  const s5 = scoreCalls(calls, 5, pb);
  check("calls: hit / miss", s5.rows[0].hit === true && s5.rows[1].hit === false);
  check("calls: unpriced + too young unscored", s5.rows[2].hit === null && s5.rows[3].diff === null);
  check("calls: scored 2, hit rate 50%", s5.scored === 2 && near(s5.hitRate, 0.5));
  check("calls: diff = aRet − bRet", near(s5.rows[0].diff, (s5.rows[0].aRet ?? 0) - (s5.rows[0].bRet ?? 0)));
  const ss = scoreCalls(calls, "since", pb);
  check("calls since: young call now scored", ss.rows[3].hit === true && ss.scored === 3);
  check("calls: empty → hitRate null", scoreCalls([], 5, pb).hitRate === null);
}

// ═══ rankHistory ═══
{
  check("pinKey ordered", pinKey("O", "ADC") === "O>ADC");
  check("tieKey sorted", tieKey("O", "ADC") === tieKey("ADC", "O") && tieKey("O", "ADC") === "ADC≈O");
  check("localDate", localDate(new Date(2026, 0, 5, 23, 30)) === "2026-01-05");
  check("dateOfAt local datetime", dateOfAt("2026-11-03T23:30:00") === "2026-11-03");
  check("dateOfAt bare date passes", dateOfAt("2026-11-03") === "2026-11-03");
  check("dateOfAt junk → ''", dateOfAt("nope") === "");

  const snaps: HistSnapshot[] = [
    { id: "s2", name: "Week 2", date: "2026-11-10", order: ["O", "ADC", "FRT"], pins: [["O", "ADC"], ["FRT", "ADC"]] },
    { id: "s1", name: "Week 1", date: "2026-11-03", order: ["ADC", "O", "FRT"], pins: [["O", "ADC"]], ties: [["ADC", "FRT"]] },
    { id: "s3", name: "Back", date: "2026-09-01", order: ["FRT", "O", "ADC"], pins: [["NNN", "O"]], backdated: true, savedAt: "2026-11-20T10:00:00" },
  ];
  check("sortSnapshots by date", sortSnapshots(snaps).map((s) => s.id).join() === "s3,s1,s2");
  check("firstSeenIn pin", firstSeenIn(snaps, "pin", "O", "ADC") === "2026-11-03");
  check("firstSeenIn tie either order", firstSeenIn(snaps, "tie", "FRT", "ADC") === "2026-11-03");
  check("firstSeenIn absent → null", firstSeenIn(snaps, "pin", "ADC", "O") === null);
  check("backdated snapshot proves calls only from its save day", callEvidenceDate(snaps[2]) === "2026-11-20" && firstSeenIn(snaps, "pin", "NNN", "O") === "2026-11-20");
  check("callDate meta wins", JSON.stringify(callDate("pin", "O", "ADC", { at: "2026-11-01T09:00:00" }, snaps)) === JSON.stringify({ date: "2026-11-01", inferred: false }));
  check("callDate legacy → first snapshot, inferred", JSON.stringify(callDate("pin", "O", "ADC", undefined, snaps)) === JSON.stringify({ date: "2026-11-03", inferred: true }));
  check("callDate nothing → null", callDate("pin", "X", "Y", undefined, snaps).date === null);
  check("snapshotAsOf picks latest on/before", snapshotAsOf(snaps, "2026-11-09")?.id === "s1" && snapshotAsOf(snaps, "2026-08-01") === null);

  const ev = (at: string, op: "add" | "remove", a: string, b: string, kind: "pin" | "tie" = "pin", note?: string): CallEvent => ({ at, kind, a, b, op, note });
  let log: CallEvent[] = [];
  log = appendLog(log, ev("2026-11-12T10:00:00", "add", "FRT", "O"));
  log = appendLog(log, ev("2026-11-12T10:01:00", "add", "ADC", "FRT"));
  check("dropLastAdd removes the latest add", dropLastAdd(log, "pin", "ADC", "FRT").length === 1 && dropLastAdd(log, "pin", "ADC", "FRT")[0].a === "FRT");
  check("dropLastAdd no match → unchanged", dropLastAdd(log, "pin", "O", "FRT") === log);
  check("noteLastAdd sets the note", noteLastAdd(log, "pin", "FRT", "O", "better leasing")[0].note === "better leasing");
  const big = appendLog(Array.from({ length: LOG_CAP }, (_, i) => ev(`2026-01-01T00:00:${String(i % 60).padStart(2, "0")}`, "add", "A", "B")), ev("2026-12-01T00:00:00", "add", "C", "D"));
  check("appendLog caps to newest", big.length === LOG_CAP && big[big.length - 1].a === "C");

  // Instances: FRT▸O made 11-12, retracted 11-15, re-made 11-20 (2 instances);
  // ADC▸FRT made then undone (none); O▸ADC legacy live pin (dated by snapshot s1);
  // FRT▸ADC in s2 only, retracted before logging began (orphan remove 11-14).
  let L: CallEvent[] = [
    ev("2026-11-12T10:00:00", "add", "FRT", "O", "pin", "leasing"),
    ev("2026-11-14T09:00:00", "remove", "FRT", "ADC"),
    ev("2026-11-15T10:00:00", "remove", "FRT", "O", "pin", "leasing"),
    ev("2026-11-20T10:00:00", "add", "FRT", "O"),
    ev("2026-11-21T10:00:00", "add", "ADC", "FRT"),
  ];
  L = dropLastAdd(L, "pin", "ADC", "FRT");
  const pins: Array<[string, string]> = [["FRT", "O"], ["O", "ADC"], ["NNN", "O"], ["X", "Y"]];
  const { instances, undated } = callInstances(L, snaps, pins, { "NNN>O": { at: "2026-11-25T08:00:00", note: "imported" } });
  const fmt = (i: (typeof instances)[number]) => `${i.a}>${i.b}@${i.date}:${i.source}:${i.live ? "live" : "off"}${i.endedOn ? ":end" + i.endedOn : ""}`;
  const got = instances.map(fmt);
  check("instances: retract + re-make = 2", got.filter((s) => s.startsWith("FRT>O")).join("|") === "FRT>O@2026-11-12:log:off:end2026-11-15|FRT>O@2026-11-20:log:live", got.join(" "));
  check("instances: undone call leaves none", !got.some((s) => s.startsWith("ADC>FRT")));
  check("instances: legacy live pin dated by first snapshot", got.includes("O>ADC@2026-11-03:snapshot:live"), got.join(" "));
  check("instances: live pin held since an earlier snapshot takes that date (no dead twin)", got.filter((s) => s.startsWith("NNN>O")).join("|") === "NNN>O@2026-11-20:snapshot:live", got.join(" "));
  const stamped = callInstances([], [], [["P", "Q"]], { "P>Q": { at: "2026-11-25T08:00:00" } }).instances.map(fmt);
  check("instances: stamped live pin uses its meta", stamped.join() === "P>Q@2026-11-25:meta:live", stamped.join());
  check("instances: snapshot-only retracted pin, ended by orphan remove", got.includes("FRT>ADC@2026-11-10:snapshot:off:end2026-11-14"), got.join(" "));
  check("instances: undated live pin counted", undated === 1);
  check("instances: notes carried", instances.find((i) => i.a === "FRT" && i.date === "2026-11-12")?.note === "leasing");
  check("instances: sorted by date", instances.every((x, i, a) => i === 0 || a[i - 1].date <= x.date));

  const ph = pairHistory("O", "ADC", [...L, ev("2026-11-22T10:00:00", "add", "ADC", "O")], snaps);
  check("pairHistory events both directions, newest first", ph.events.length === 1 && ph.events[0].a === "ADC");
  check("pairHistory snapshots newest first with ranks", ph.snapshots.map((s) => `${s.id}:${s.rankA}/${s.rankB}:${s.call}`).join() === "s2:1/2:a>b,s1:2/1:a>b,s3:2/3:null");
  const ph2 = pairHistory("ADC", "FRT", [], snaps);
  check("pairHistory tie + reverse call", ph2.snapshots.map((s) => String(s.call)).join() === "b>a,tie,null");
}

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
