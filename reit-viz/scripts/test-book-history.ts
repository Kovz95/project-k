// Long/Short Book history (lib/bookHistory.ts, docs/book-redesign-plan.md §4): the change
// log, snapshots, and the book on any date. Plus the kernel's as-of cut (lib/bookCorr).
// Run from reit-viz/: npx tsx --tsconfig tsconfig.json scripts/test-book-history.ts
import {
  appendLog, bookAsOf, bookChanges, diffBook, normalizeLog, normalizeSnapshots, seedLog, sortSnapshots,
  type BookLogEntry, type BookSnapshot, type HistBook,
} from "../client/src/lib/bookHistory";
import { computeBookCorr, cutSeries, isoToDay, positionReturn } from "../client/src/lib/bookCorr";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name} ${detail === "" ? "" : JSON.stringify(detail)}`);
};
const P = (t: string, at = "2026-01-05", w: number | null = null, note = "") => ({ t, w, note, at });
const names = (b: HistBook) => `L:${b.longs.map((p) => p.t).sort().join(",")} S:${b.shorts.map((p) => p.t).sort().join(",")}`;
const empty: HistBook = { longs: [], shorts: [] };

// ── diff + append ────────────────────────────────────────────────────────────
const b1: HistBook = { longs: [P("O"), P("PLD")], shorts: [P("NNN")] };
const d1 = diffBook(empty, b1, "2026-02-01", 1);
check("diff from empty: one set per name", d1.length === 3 && d1.every((e) => e.op === "set"), d1.map((e) => e.t));
const b2: HistBook = { longs: [P("O"), P("NNN")], shorts: [] }; // PLD removed, NNN flipped to long
const d2 = diffBook(b1, b2, "2026-02-03", 2);
check("diff: remove + flip", d2.length === 2 && d2.some((e) => e.op === "remove" && e.t === "PLD") && d2.some((e) => e.op === "set" && e.t === "NNN" && e.side === "long"), d2);
check("diff: unchanged book → nothing", diffBook(b1, b1, "2026-02-03", 3).length === 0);
const sized: HistBook = { longs: [P("O", "2026-01-05", 5), P("PLD")], shorts: [P("NNN")] };
check("diff: a size change is one set", diffBook(b1, sized, "2026-02-04", 4).map((e) => `${e.op}:${e.t}:${e.w}`).join() === "set:O:5");

let log: BookLogEntry[] = appendLog([], d1);
log = appendLog(log, diffBook(b1, sized, "2026-02-01", 5)); // same day: replaces O's entry
check("append: same day + name replaces the earlier entry", log.filter((e) => e.t === "O").length === 1 && log.find((e) => e.t === "O")!.w === 5, log.map((e) => `${e.d}:${e.t}:${e.w}`));
log = appendLog(log, diffBook(sized, b2, "2026-02-03", 6));

// ── any date from the log ────────────────────────────────────────────────────
check("as of before any record: empty, basis none", bookAsOf("2026-01-15", [], log).basis === "none" && names(bookAsOf("2026-01-15", [], log)) === "L: S:");
check("as of 02-01: O, PLD long; NNN short", names(bookAsOf("2026-02-01", [], log)) === "L:O,PLD S:NNN", names(bookAsOf("2026-02-01", [], log)));
check("as of 02-02: same (no edits that day)", names(bookAsOf("2026-02-02", [], log)) === "L:O,PLD S:NNN");
check("as of 02-03: PLD gone, NNN long", names(bookAsOf("2026-02-03", [], log)) === "L:NNN,O S:", names(bookAsOf("2026-02-03", [], log)));
check("as of 02-01 keeps O's size 5", bookAsOf("2026-02-01", [], log).longs.find((p) => p.t === "O")?.w === 5);
check("earliest = first log date", bookAsOf("2026-02-03", [], log).earliest === "2026-02-01");

// ── snapshots + log ──────────────────────────────────────────────────────────
const snap: BookSnapshot = { id: "s1", date: "2026-02-02", savedAt: 10, note: "mid", longs: [P("O"), P("PLD"), P("MAA")], shorts: [P("NNN")], window: 252, freq: "daily", topK: 5 };
const a = bookAsOf("2026-02-02", [snap], log);
check("as of a snapshot date: the snapshot", a.basis === "snapshot" && names(a) === "L:MAA,O,PLD S:NNN", names(a));
const b = bookAsOf("2026-02-05", [snap], log);
check("after the snapshot: snapshot + later log", b.basis === "snapshot+log" && names(b) === "L:MAA,NNN,O S:", names(b));
check("before the snapshot: log only", bookAsOf("2026-02-01", [snap], log).basis === "log");
// Same-day log entries after a snapshot: absolute ops keep the end-of-day book right.
const sameDay = appendLog(log, [{ d: "2026-02-02", ts: 20, op: "remove", t: "MAA" }]);
check("same-day removal after the snapshot applies", names(bookAsOf("2026-02-02", [snap], sameDay)) === "L:O,PLD S:NNN", names(bookAsOf("2026-02-02", [snap], sameDay)));

// ── seed (a book with no history yet) ────────────────────────────────────────
const seeded = seedLog({ longs: [P("O", "2026-03-02"), P("PLD", "2026-05-01")], shorts: [P("NNN", "2026-04-10")] }, "2026-12-02", 0);
check("seed: each name on its added date", seeded.map((e) => `${e.d}:${e.t}`).join() === "2026-03-02:O,2026-04-10:NNN,2026-05-01:PLD", seeded.map((e) => `${e.d}:${e.t}`));
check("seed: book on 2026-04-15 = O long, NNN short", names(bookAsOf("2026-04-15", [], seeded)) === "L:O S:NNN");
check("seed: future added date clamps to today", seedLog({ longs: [P("X", "2027-01-01")], shorts: [] }, "2026-12-02", 0)[0].d === "2026-12-02");

// ── changes + normalise ──────────────────────────────────────────────────────
const ch = bookChanges({ longs: [P("O"), P("AVB")], shorts: [P("NNN")] }, { longs: [P("O"), P("NNN"), P("MAA")], shorts: [] });
check("changes: +MAA, −AVB, NNN short→long", ch.added.map((c) => c.t).join() === "MAA" && ch.removed.map((c) => c.t).join() === "AVB" && ch.flipped.map((c) => `${c.t}:${c.from}>${c.to}`).join() === "NNN:short>long", ch);
const bad = normalizeLog([{ d: "x", t: "O", op: "set", side: "long" }, { d: "2026-01-01", t: "o", op: "set", side: "long", w: "" }, { d: "2026-01-01", t: "P", op: "zap" }, { d: "2026-01-02", t: "NNN", op: "remove" }]);
check("normalizeLog keeps only valid entries, upper-cases", bad.length === 2 && bad[0].t === "O" && bad[0].w === null && bad[1].op === "remove", bad);
const snaps = normalizeSnapshots([{ id: "a", date: "2026-01-01", savedAt: 1, longs: [{ t: "o" }], shorts: [{ t: "O" }, { t: "nnn" }] }, { id: "a", date: "2026-02-01" }, { id: "b", date: "bad" }, { id: "c", date: "2026-03-01", savedAt: 2 }]);
check("normalizeSnapshots: valid, deduped, a name on one side, newest first", snaps.map((s) => s.id).join() === "c,a" && snaps[1].shorts.map((p) => p.t).join() === "NNN", snaps.map((s) => s.id));
check("sortSnapshots: same date → newest save first", sortSnapshots([{ ...snap, id: "x", savedAt: 1 }, { ...snap, id: "y", savedAt: 5 }]).map((s) => s.id).join() === "y,x");

// ── as-of cut in the kernel ──────────────────────────────────────────────────
const days: number[] = [], A: number[] = [], B: number[] = [];
let x = 100, y = 50;
for (let i = 0, d = isoToDay("2025-01-01"); i < 400; d++) {
  const dow = new Date(d * 86400000).getUTCDay();
  if (dow === 0 || dow === 6) continue;
  const shock = Math.sin(i * 1.7) * 0.01;
  x *= 1 + shock + Math.cos(i * 0.3) * 0.002; y *= 1 + shock * 0.8 + Math.sin(i * 0.9) * 0.004;
  days.push(d); A.push(x); B.push(y); i++;
}
const end = days[300];
const sA = { label: "A", days: Int32Array.from(days), values: Float64Array.from(A) };
const sB = { label: "B", days: Int32Array.from(days), values: Float64Array.from(B) };
const cA = cutSeries(sA, end);
check("cutSeries stops at the day", cA.days.length === 301 && cA.days[cA.days.length - 1] === end);
check("cutSeries with no day = whole series", cutSeries(sA, undefined) === sA && cutSeries(sA, NaN) === sA);
const plainA = { label: "A", days: days.slice(), values: A.slice() };
check("cutSeries works on plain arrays", cutSeries(plainA, end).days.length === 301);
const r = computeBookCorr({ series: [cA, cutSeries(sB, end)], focus: ["A"], candidates: ["A", "B"], window: 120, freq: "daily", topK: 5 });
check("kernel on cut series: window ends on the as-of day", r.dateRange.to === new Date(end * 86400000).toISOString().slice(0, 10), r.dateRange);
const full = computeBookCorr({ series: [sA, sB], focus: ["A"], candidates: ["A", "B"], window: 120, freq: "daily", topK: 5 });
check("…and differs from the full-history window", full.dateRange.to !== r.dateRange.to);
const added = days[100];
const toAsOf = positionReturn(cutSeries(sA, end), added)!;
check("P&L to the as-of date = close(as-of) / close(added) − 1", Math.abs(toAsOf.ret - (A[300] / A[100] - 1)) < 1e-12, toAsOf.ret);
const since = positionReturn(sA, end)!;
check("P&L since the as-of date = last / close(as-of) − 1", Math.abs(since.ret - (A[A.length - 1] / A[300] - 1)) < 1e-12, since.ret);

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
