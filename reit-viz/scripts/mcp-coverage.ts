// What the connector covers, read from the code and from shared/mcpCoverage.json (docs/mcp-full-app-plan.md §8).
// The test (mcp-coverage.test.ts) holds the file to the code; `--write` puts the file's table into the plan.
//   npx tsx --tsconfig tsconfig.json scripts/mcp-coverage.ts --write
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

export type Status = "tool" | "part" | "todo" | "off" | "view" | "same" | "raw" | "none";
export interface Entry { is: Status; tools?: string[]; step?: string; why?: string }
export type Does = (Entry & { what: string }) | { research: string } | { nightly: string };
export interface Page { group?: string; page: string; at: string[]; does: Does[] }
export interface Coverage {
  about: string;
  steps: Record<string, string>;
  pages: Page[];
  alertPages: Page[];
  research: Record<string, { label: string; screen?: Entry; optimize?: Entry; evaluate?: Entry }>;
  nightly: Record<string, { save: Entry }>;
  routes: Record<string, Entry>;
  actions: Record<string, Entry>;
}
export const COVERAGE_FILE = "shared/mcpCoverage.json";
export const PLAN_FILE = "docs/mcp-full-app-plan.md";
export const coverage = (): Coverage => JSON.parse(read(COVERAGE_FILE));

// ─── What the code has ───────────────────────────────────────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Every page address viz's router has (App.tsx), but the alert section's own (it has its list) and the catch-all. */
export function vizRoutes(): string[] {
  const src = read("client/src/App.tsx");
  return [...new Set([...src.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]))].filter((p) => p !== "/stock-alerts").sort();
}

/** The alert section's pages (shell/pages.ts) and its other routes (StockAlertsSection.tsx), as section paths. */
export function alertRoutes(): string[] {
  const pages = [...read("client/src/stock-alerts/shell/pages.ts").matchAll(/\{\s*path:\s*"([^"]+)",\s*label:/g)].map((m) => m[1]);
  const section = read("client/src/stock-alerts/shell/StockAlertsSection.tsx");
  const other = section.slice(section.indexOf("export const OTHER_ROUTES"), section.indexOf("export const PORTED_ROUTES"));
  return [...new Set([...pages, ...[...other.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1])])].sort();
}

/** Research's pages and the verbs each has (lib/researchRegistry.ts). */
export function researchVerbs(): Record<string, string[]> {
  const src = read("client/src/lib/researchRegistry.ts");
  const body = src.slice(src.indexOf("export const RESEARCH_REGISTRY"), src.indexOf("export const RESEARCH_BARS"));
  const starts = [...body.matchAll(/\{\s*key:\s*"([\w-]+)",\s*label:\s*"[^"]+"/g)];
  const out: Record<string, string[]> = {};
  starts.forEach((m, i) => {
    const block = body.slice(m.index!, i + 1 < starts.length ? starts[i + 1].index! : body.length);
    const verbs = /verbs:\s*\{([^}]*)\}/.exec(block)?.[1] ?? "";
    out[m[1]] = ["screen", "optimize", "evaluate"].filter((v) => new RegExp(`\\b${v}\\s*:`).test(verbs));
  });
  return out;
}

/** The Nightly Screens' kinds (server/alerts/adapters.ts). */
export function nightlyKinds(): string[] {
  const src = read("server/alerts/adapters.ts");
  const from = src.indexOf("export const ADAPTERS");
  return [...src.slice(from, src.indexOf("\n};", from)).matchAll(/^\s+"([a-z0-9-]+)":/gm)].map((m) => m[1]).sort();
}

/** Every route the server declares with a literal address: "GET /api/x". */
export function serverRoutes(): string[] {
  const out = new Set<string>();
  for (const f of walk("server")) {
    for (const m of read(f).matchAll(/\bapp\.(get|post|put|delete|patch|all)\(\s*(\[[^\]]*\]|"[^"]+"|'[^']+'|`[^`]+`)/g)) {
      for (const p of m[2].matchAll(/["'`]([^"'`]+)["'`]/g)) out.add(`${m[1].toUpperCase()} ${p[1]}`);
    }
  }
  return [...out].sort();
}

/** Every function the bridge can call (POST /api/sa/:module/:fn): "module.fn". */
export function bridgeActions(): string[] {
  const out: string[] = [];
  for (const dir of ["server/stockAlerts/actions", "server/stockAlerts/vizActions"]) {
    const index = read(`${dir}/index.ts`);
    const files = new Map([...index.matchAll(/import \* as (\w+) from "\.\/([\w-]+)"/g)].map((m) => [m[1], m[2]]));
    for (const m of index.matchAll(/"([\w-]+)":\s*(\w+)/g)) {
      const file = files.get(m[2]);
      if (!file) continue;
      const src = read(`${dir}/${file}.ts`);
      const names = new Set<string>();
      for (const x of src.matchAll(/^export (?:async )?function (\w+)/gm)) names.add(x[1]);
      for (const x of src.matchAll(/^export const (\w+)\s*=\s*(?:async\s*)?\(/gm)) names.add(x[1]);
      for (const x of src.matchAll(/^export \{([^}]+)\}/gm)) {
        for (const part of x[1].split(",")) {
          const name = part.trim();
          if (name && !name.startsWith("type ")) names.add(name.split(/\s+as\s+/).pop()!);
        }
      }
      for (const n of names) out.push(`${m[1]}.${n}`);
    }
  }
  return out.sort();
}

/** The connector's own source, for checking that a tool named for a route or an action does name it. */
export const toolSource = () => [
  "server/mcp/tools.ts", "server/mcp/siteTools.ts", "server/mcp/researchTools.ts", "server/mcp/inboxChannels.ts",
  // The saves kept in files of their own (A2).
  "server/mcp/screenerPresets.ts", "server/mcp/pageTemplates.ts", "server/mcp/pageTemplateKeys.ts", "server/mcp/pullbackSetups.ts",
  "server/mcp/matrixLists.ts", "server/mcp/workspaces.ts", "server/mcp/wallTools.ts", "server/mcp/corrTemplates.ts",
  // The pages' nightly screens (A3).
  "server/mcp/pageScreens.ts",
].map(read).join("\n");

/** What a tool's source has to contain to be calling a route: its address up to the first parameter, and each fixed
 *  part after it ("/api/alerts" and "/try" for /api/alerts/:id/try). */
export const literalParts = (route: string): string[] => {
  const address = route.split(" ")[1];
  const cut = address.indexOf("/:");
  if (cut < 0) return [address];
  return [address.slice(0, cut), ...address.slice(cut + 1).split("/").filter((s) => !s.startsWith(":")).map((s) => `/${s}`)];
};

// ─── The table in the plan ───────────────────────────────────────────────────

const code = (names: string[]) => names.map((n) => `\`${n}\``).join(", ");
/** Prose wrapped at the docs' 115 columns; a list item's later lines are indented under its text. */
function wrap(text: string, indent = ""): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && (lines.length ? indent.length : 0) + line.length + 1 + word.length > 115) { lines.push((lines.length ? indent : "") + line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push((lines.length ? indent : "") + line);
  return lines;
}
function cell(e: Entry, c: Coverage): string {
  switch (e.is) {
    case "tool": return `✅ ${code(e.tools ?? [])}`;
    case "part": return `◐ ${code(e.tools ?? [])}; the rest: ${e.step}`;
    case "todo": return `☐ ${e.step}`;
    case "off": return `✕ off: ${e.why}`;
    case "view": return "view only";
    case "same": return `✅ through ${code(e.tools ?? [])}`;
    case "raw": return e.step ? `◐ \`api_get\`; a shaped read: ${e.step}` : "✅ `api_get`";
    case "none": return `– ${e.why}`;
  }
  void c;
}

function pageRows(pages: Page[], c: Coverage, prefix = ""): string[] {
  const rows: string[] = [];
  for (const p of pages) {
    const at = p.at.map((a) => `\`${prefix}${a === "/" && prefix ? "" : a}\``).join(" ");
    let first = true;
    const row = (what: string, how: string) => { rows.push(`| ${first ? `**${p.page}** ${at}` : ""} | ${what} | ${how} |`); first = false; };
    for (const d of p.does) {
      if ("research" in d) {
        const r = c.research[d.research];
        for (const v of ["optimize", "evaluate", "screen"] as const) if (r[v]) row(v[0].toUpperCase() + v.slice(1), cell(r[v]!, c));
      } else if ("nightly" in d) {
        row(`Its nightly screen (\`${d.nightly}\`)`, `✅ run a saved one: \`run_screen\`; save one: ${cell(c.nightly[d.nightly].save, c).replace(/^✅ /, "")}`);
      } else row(d.what, cell(d, c));
    }
  }
  return rows;
}

function count<T extends { is: Status }>(items: T[]): string {
  const n = (s: Status[]) => items.filter((i) => s.includes(i.is)).length;
  return `${items.length}: ${n(["tool", "same", "raw"])} covered, ${n(["part"])} partly, ${n(["todo"])} to build, ${n(["off"])} off, ${n(["view", "none"])} need none`;
}

export function planTable(c: Coverage): string {
  const flat = (pages: Page[]): Entry[] => pages.flatMap((p) => p.does.flatMap((d): Entry[] =>
    "research" in d ? (["optimize", "evaluate", "screen"] as const).flatMap((v) => c.research[d.research][v] ?? [])
    // A nightly kind runs today once saved on its page, so one that can't be saved from here yet is partly there.
    : "nightly" in d ? [c.nightly[d.nightly].save.is === "tool" ? c.nightly[d.nightly].save : { is: "part" as const }] : [d]));
  const out: string[] = [];
  out.push("Written from `shared/mcpCoverage.json` by `scripts/mcp-coverage.ts --write`; change the file, not this section.");
  out.push("`mcp-coverage` fails on a page, a Research verb, a nightly screen kind, a route, an action or a tool the file");
  out.push("doesn't list.", "");
  out.push("✅ a tool does it · ◐ partly, with the step that finishes it · ☐ to build, with its step · ✕ off, with why ·");
  out.push("view only: a way of looking that an answer in words replaces.", "");
  out.push("| What | Count |", "|---|---|");
  out.push(`| Things a person does on viz's pages | ${count(flat(c.pages))} |`);
  out.push(`| Things a person does in the alert section | ${count(flat(c.alertPages))} |`);
  out.push(`| Server routes | ${count(Object.values(c.routes))} |`);
  out.push(`| Alert section actions | ${count(Object.values(c.actions))} |`, "");
  out.push(...wrap("Steps: " + Object.entries(c.steps).map(([k, v]) => `**${k}** ${v}`).join("; ") + "."), "");
  const groups = [...new Set(c.pages.map((p) => p.group ?? ""))];
  for (const g of groups) {
    out.push(`### ${g}`, "", "| Page | What a person does there | Through the connector |", "|---|---|---|");
    out.push(...pageRows(c.pages.filter((p) => (p.group ?? "") === g), c), "");
  }
  out.push("### The alert section", "", "| Page | What a person does there | Through the connector |", "|---|---|---|");
  out.push(...pageRows(c.alertPages, c, "/stock-alerts"), "");
  const open = (items: Record<string, Entry>, is: Status[]) => Object.entries(items).filter(([, e]) => is.includes(e.is) || (e.is === "raw" && e.step && is.includes("todo")));
  const byStep = (items: Record<string, Entry>) => {
    const steps = new Map<string, string[]>();
    for (const [k, e] of open(items, ["todo", "part"])) steps.set(e.step!, [...(steps.get(e.step!) ?? []), k]);
    return [...steps.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([s, ks]) => wrap(`- **${s}** (${ks.length}): ${code(ks)}`, "  "));
  };
  out.push("### Routes and actions without a tool yet", "", "Every route and action is in the file with its line; these are the ones a step still has to reach.", "");
  out.push("Routes:", "", ...byStep(c.routes), "", "Actions:", "", ...byStep(c.actions), "");
  const offs = new Map<string, number>();
  for (const e of [...Object.values(c.routes), ...Object.values(c.actions)]) if (e.is === "off") offs.set(e.why!, (offs.get(e.why!) ?? 0) + 1);
  out.push(...wrap("Off, by reason: " + [...offs.entries()].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} (${n})`).join("; ") + "."));
  return out.join("\n") + "\n";
}

export const TABLE_HEAD = "## 8. The table";
/** The plan with §8 replaced by the table. */
export function planWith(plan: string, table: string): string {
  const at = plan.indexOf(TABLE_HEAD);
  if (at < 0) throw new Error(`${PLAN_FILE} has no "${TABLE_HEAD}"`);
  return plan.slice(0, at) + TABLE_HEAD + "\n\n" + table;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const next = planWith(read(PLAN_FILE), planTable(coverage()));
  if (process.argv.includes("--write")) {
    fs.writeFileSync(path.join(ROOT, PLAN_FILE), next);
    console.log(`wrote §8 of ${PLAN_FILE}`);
  } else console.log(next.slice(next.indexOf(TABLE_HEAD)));
}
