// Your HARSI pullback beside the Rank Matrix's rankings and Weekly Ranks › Vs models' models (docs/long-short-
// candidates-plan.md §14.5, F4c), on prod's data: runs the column's own code (lib/rankMatrixRun's colHarsi, as both
// pages and the nightly Vs models worker call it) on the workbook's names, with its month-end history. It holds today's
// cells to the Book's judge (POST /api/harsi-setup), and the newest month-ends of the history to the judge asked about
// those days. It prints what the Rank Matrix's Validate would show for the column alone (no verdict: the column is
// shown, not counted). Read-only: GETs, and the judge's read POST. Prints counts, dates and statistics only, never a
// name. Saves nothing.
//
//   VIZ_PASSWORD=… npx tsx --tsconfig tsconfig.json scripts/ranks-harsi-check.ts <vizBase>
import { engineOnNode } from "../server/engine";
import { route } from "./ci-redact.ts";

const READ_POSTS = new Set(["/api/harsi-setup"]);

async function main() {
  const base = (process.argv[2] ?? "").replace(/\/$/, "");
  if (!base) throw new Error("usage: ranks-harsi-check.ts <vizBase>");
  const real = globalThis.fetch;
  let cookie = "";
  const st = (await real(`${base}/api/auth/status`).then((r) => (r.ok ? r.json() : null), () => null)) as any;
  if (st?.enabled) {
    if (!process.env.VIZ_PASSWORD) throw new Error("the login is on: set VIZ_PASSWORD");
    const r = await real(`${base}/login`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ password: process.env.VIZ_PASSWORD }) });
    cookie = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(";")[0]).find((x) => x.startsWith("viz_session=")) ?? "";
    if (!cookie) throw new Error(`sign-in failed: HTTP ${r.status}`);
  }
  const { installBrowserStandIns } = await import("../server/alerts/browserStandIns");
  installBrowserStandIns(base);
  Object.setPrototypeOf((globalThis as any).window, globalThis);
  const refused: string[] = [];
  const posts = new Map<string, number>();
  (globalThis as any).fetch = (u: any, init?: any) => {
    const url = typeof u === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(u) ? new URL(u, `${base}/`).href : String(u);
    const method = String(init?.method ?? "GET").toUpperCase();
    const path = url.startsWith(`${base}/`) ? new URL(url).pathname : "";
    if (!path || (method !== "GET" && !(method === "POST" && READ_POSTS.has(path)))) {
      refused.push(`${method} ${path || "elsewhere"}`);
      return Promise.reject(new Error(`refused ${method}`));
    }
    if (method === "POST") posts.set(path, (posts.get(path) ?? 0) + 1);
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("cookie", cookie);
    return real(url, { ...init, headers });
  };
  const get = async (p: string) => { const r = await fetch(p); if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`); return r.json(); };
  const stores = async () => {
    const m = new Map<string, string>();
    for (const p of ["/api/kv", "/api/workspaces"]) {
      const j: any = await get(p).catch(() => null);
      const list: any[] = Array.isArray(j) ? j : j?.keys ?? j?.prefs ?? j?.items ?? j?.workspaces ?? [];
      for (const x of list) m.set(`${p} ${typeof x === "string" ? x : x.key ?? x.id}`, typeof x === "string" ? "" : String(x.updatedAt ?? JSON.stringify(x).length));
      if (!list.length) m.set(`${p} (unread)`, "");
    }
    return m;
  };
  const before = await stores();
  const mode = ((await get("/api/data-mode").catch(() => null)) as any)?.active ?? "factset";
  localStorage.setItem("reit-viz:data-mode", mode);

  if (!(await engineOnNode())) throw new Error("the indicator engine didn't start");
  const { loadOhlc, colHarsi } = await import("../client/src/lib/rankMatrixRun");
  const { RM_COLUMNS, NOT_COUNTED } = await import("../client/src/lib/rankMatrix");
  const { consensusCols } = await import("../client/src/lib/vsModels");
  const { setupScore } = await import("../client/src/lib/harsiSetup");
  const { validateMatrix, forwardByMonth } = await import("../client/src/lib/rankMatrixValidate");

  const lines: string[] = [];
  const say = (s: string) => { lines.push(s); console.log(s); };
  let fails = 0;
  const check = (name: string, ok: boolean, detail = "") => { if (!ok) fails++; say(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`); };

  check("the column is listed, and neither Agreement nor the consensus counts it",
    RM_COLUMNS.some((c) => c.k === "harsi") && NOT_COUNTED.has("harsi") && !consensusCols(RM_COLUMNS.map((c) => c.k)).includes("harsi"));

  const tickers: any[] = (await get("/api/tickers")) as any[];
  const names = tickers.map((t) => ({ ticker: String(t.ticker), inWorkbook: true, group: String(t.subindustry ?? "") }));
  const t0 = Date.now();
  const px = await loadOhlc(names, () => {}, () => false);
  const tLoad = Date.now();
  const live = await colHarsi(names, px, () => {}, () => false);
  const tLive = Date.now();
  const col = await colHarsi(names, px, () => {}, () => false, { hist: true });
  const tHist = Date.now();
  say(`mode ${mode}; ${names.length} workbook names, ${px.size} with research bars`);
  say(`time: research bars ${((tLoad - t0) / 1000).toFixed(0)} s, today's cells ${((tLive - tLoad) / 1000).toFixed(1)} s, with the history ${((tHist - tLive) / 1000).toFixed(1)} s`);

  // Today's cells: the judge's own reading of each name's chart, in quarters.
  const cells = [...col.cells.values()];
  check("today's cells: most names read, each in quarters with its words", col.cells.size >= names.length * 0.9 && cells.every((c) => Math.abs(c.v * 4 - Math.round(c.v * 4)) < 1e-9 && Math.abs(c.v) <= 1 && !!c.text),
    `${col.cells.size} of ${names.length} (${col.missing} without a reading)`);
  check("without the history the cells are the same, and carry none", !live.hist && live.cells.size === col.cells.size && [...live.cells].every(([t, c]) => col.cells.get(t)?.v === c.v));
  const ask = async (charts: string[][], asOf?: string) => {
    const r = await fetch("/api/harsi-setup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ charts, ...(asOf ? { asOf } : {}) }) });
    if (!r.ok) throw new Error(`POST /api/harsi-setup: HTTP ${r.status}`);
    return ((await r.json()) as any).answers as any[];
  };
  const now = await ask(names.map((n) => [n.ticker]));
  let same = 0;
  names.forEach((n, i) => { const v = setupScore(now[i].reading); const c = col.cells.get(n.ticker); if ((v === v ? v : undefined) === c?.v) same++; });
  check("each cell is the Book's judge's reading of the name's own chart", same === names.length, `${same} of ${names.length} the same`);
  const dist = new Map<number, number>();
  for (const c of cells) dist.set(c.v, (dist.get(c.v) ?? 0) + 1);
  say(`today's scores: ${[...dist].sort((a, b) => b[0] - a[0]).map(([v, c]) => `${v > 0 ? "+" : ""}${v} ×${c}`).join(", ")}`);
  check("no walk-forward t, and its note says why", col.t === null && /not counted/.test(col.tNote));

  // The history: one map a finished month, each name's reading on its last day, held to the judge asked about it.
  const hist = col.hist!;
  const yms = [...hist.keys()].sort();
  const perMonth = yms.map((ym) => hist.get(ym)!.size);
  say(`history: ${yms.length} month-ends, ${yms[0]} … ${yms[yms.length - 1]}; names a month ${Math.min(...perMonth)}–${Math.max(...perMonth)}`);
  const thisYm = new Date().toISOString().slice(0, 7);
  check("ten years of finished months, none from this month", yms.length >= 100 && yms.length <= 121 && yms[yms.length - 1] < thisYm);
  let asked = 0, agree = 0;
  for (const ym of yms.slice(-3)) {
    const m = hist.get(ym)!;
    // Each name's own last day of that month in its research bars (a foreign holiday can end a month early).
    const byDay = new Map<string, string[]>();
    for (const t of m.keys()) {
      const d = px.get(t)!.dates.filter((x) => x.slice(0, 7) === ym).pop()!;
      (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(t);
    }
    for (const [d, ts] of byDay) {
      const a = await ask(ts.map((t) => [t]), d);
      ts.forEach((t, i) => { const v = setupScore(a[i].reading); asked++; if (v === m.get(t)) agree++; });
    }
  }
  // The history reads the research bars every other ranking reads; the judge reads the candles Charts draws. They are
  // the same bars for a workbook name, so nearly every reading should match; a name off the date axis may not.
  check("the newest three month-ends: each reading is the Book's judge's asked about that day", asked > 0 && agree >= asked * 0.9, `${agree} of ${asked} the same`);

  // What the Rank Matrix's Validate shows for this column alone: rank correlation with the next 21 days, and the top
  // third minus the bottom, over the last five years. Shown for what it is; the column carries no verdict.
  const since = yms[Math.max(0, yms.length - 60)];
  const fwd = forwardByMonth(px, 21, since);
  const v = validateMatrix({ harsi: hist }, fwd, 21, []);
  const c0 = v.columns.find((c) => c.k === "harsi");
  const f = (x: { mean: number | null; t: number | null; months: number } | undefined) => (x ? `${x.mean === null ? "—" : x.mean.toFixed(4)} (t ${x.t === null ? "—" : x.t.toFixed(2)}, ${x.months} months)` : "—");
  say(`Validate, the column alone (5 years, next 21 days): rank correlation ${f(c0?.ic)}; top third − bottom ${f(c0?.tmb)}`);

  const after = await stores();
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((k) => before.get(k) !== after.get(k));
  say(`read POSTs: ${[...posts].map(([p, c]) => `${p} ×${c}`).join(", ") || "none"}; refused: ${refused.length} (${[...new Set(refused.map(route))].join(", ")})`);
  check("saved state unchanged (kv and workspaces)", changed.length === 0 && refused.length === 0, `${before.size} → ${after.size}, ${changed.length} changed`);
  say(fails ? `${fails} FAILED` : "all passed");
  process.exit(fails ? 1 : 0);
}

main().catch((e) => { console.error(`FAILED: ${e?.message ?? e}`); process.exit(1); });
