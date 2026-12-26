// "Chart says" (lib/absDirection) — does the verdict say anything about the next 1 / 3
// months' ABSOLUTE price move? Walk-forward over every name's history: the verdict at each
// month-end (bars up to that date only) vs the next 21 / 63-bar return.
//
//   npx tsx --tsconfig tsconfig.json scripts/validate-abs-direction.ts <dataDir> [mode] [--yahoo=N] [--years=10]
//     dataDir: a server data folder (modes/<mode>/{dates.json,tickers/}, yahoo-cache/)
//     --yahoo=N: also N Yahoo-cache names (0 = workbook only; "all" = every cached name)
import fs from "fs";
import path from "path";
import { buildRecord, directionSeries, monthEndObs, DIR_VERDICTS, VERDICT_LABEL, type DirObs, type DirRecordH } from "../client/src/lib/absDirection";

const args = process.argv.slice(2);
const dataDir = args[0];
const mode = args[1] && !args[1].startsWith("--") ? args[1] : "factset";
const opt = (k: string, d: string) => args.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const yahooN = opt("yahoo", "0");
const years = Number(opt("years", "10"));

function rle(enc: Array<number | string | null> | undefined): (number | null)[] {
  const out: (number | null)[] = [];
  for (const x of enc ?? []) { if (typeof x === "string" && x.startsWith("~")) { for (let k = parseInt(x.slice(1)); k > 0; k--) out.push(null); } else out.push(typeof x === "number" ? x : null); }
  return out;
}
function workbookBars(t: string, dates: string[]) {
  const raw = JSON.parse(fs.readFileSync(path.join(dataDir, "modes", mode, "tickers", `${t}.json`), "utf8"));
  const c = rle(raw.close ?? raw.Close), h = rle(raw.high ?? raw.High), l = rle(raw.low ?? raw.Low);
  const o = { dates: [] as string[], closes: [] as number[], highs: [] as number[], lows: [] as number[] };
  for (let i = 0; i < Math.min(dates.length, c.length); i++) { const v = c[i]; if (v == null || !(v > 0)) continue; o.dates.push(dates[i]); o.closes.push(v); o.highs.push(h[i] ?? v); o.lows.push(l[i] ?? v); }
  return o;
}
function yahooBars(file: string) {
  const p = JSON.parse(fs.readFileSync(file, "utf8"));
  const o = { dates: [] as string[], closes: [] as number[], highs: [] as number[], lows: [] as number[] };
  for (let i = 0; i < (p.dates?.length ?? 0); i++) { const v = p.closes[i]; if (!(v > 0)) continue; o.dates.push(p.dates[i]); o.closes.push(v); o.highs.push(p.highs?.[i] ?? v); o.lows.push(p.lows?.[i] ?? v); }
  return o;
}

const dates: string[] = JSON.parse(fs.readFileSync(path.join(dataDir, "modes", mode, "dates.json"), "utf8"));
const lastDate = dates[dates.length - 1];
const since = `${Number(lastDate.slice(0, 4)) - years}${lastDate.slice(4)}`;
const tickers = fs.readdirSync(path.join(dataDir, "modes", mode, "tickers")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));

const run = (label: string, items: Array<() => ReturnType<typeof workbookBars>>) => {
  const obs: DirObs[] = [];
  let names = 0, ms = 0;
  const now: Record<string, number> = {};
  for (const get of items) {
    let b; try { b = get(); } catch { continue; }
    if (b.closes.length < 300) continue;
    const t0 = performance.now();
    const s = directionSeries(b);
    ms += performance.now() - t0;
    names++;
    obs.push(...monthEndObs(s, b.dates, b.closes, since));
    const v = s.score[s.n - 1];
    if (!Number.isNaN(v)) { const k = v >= 3 ? "up" : v >= 1 ? "leanUp" : v <= -3 ? "down" : v <= -1 ? "leanDown" : "flat"; now[k] = (now[k] ?? 0) + 1; }
  }
  const rec = buildRecord(obs, names, since);
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const show = (h: DirRecordH | null, label: string) => {
    if (!h) { console.log(`  ${label}: too few observations`); return; }
    console.log(`  ${label}: base rate — all names rose ${pct(h.all.rose)}, mean ${pct(h.all.mean)} (n=${h.all.n})`);
    for (const v of DIR_VERDICTS) { const b = h.by[v]; console.log(`    ${VERDICT_LABEL[v].padEnd(9)} n=${String(b.n).padStart(6)}  rose ${pct(b.rose).padStart(6)}  mean ${pct(b.mean).padStart(6)}`); }
    console.log(`    Up − Down spread ${pct(h.spread)} a month-end, NW t ${h.t.toFixed(2)} over ${h.months} months · in rising months ${pct(h.spreadUpMkt)}, falling months ${pct(h.spreadDownMkt)}`);
  };
  console.log(`\n${label}: ${names} names since ${since} · ${(ms / Math.max(1, names)).toFixed(1)} ms/name · today: ${DIR_VERDICTS.map((v) => `${VERDICT_LABEL[v]} ${now[v] ?? 0}`).join(", ")}`);
  show(rec.h1, "next 1 month");
  show(rec.h3, "next 3 months");
  return rec;
};

run(`Workbook (${mode})`, tickers.map((t) => () => workbookBars(t, dates)));
if (yahooN !== "0") {
  const dir = path.join(dataDir, "yahoo-cache");
  let files = fs.readdirSync(dir).filter((f) => f.endsWith(".json") && !f.startsWith("_") && !f.startsWith("^"));
  if (yahooN !== "all") { const N = Number(yahooN); const step = Math.max(1, Math.floor(files.length / N)); files = files.filter((_, i) => i % step === 0).slice(0, N); }
  run(`Yahoo cache (${files.length} names)`, files.map((f) => () => yahooBars(path.join(dir, f))));
}
