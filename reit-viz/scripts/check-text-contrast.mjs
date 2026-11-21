// Static text-contrast check for both themes (docs/light-mode-plan.md). Scans every
// string literal in client/src that carries a text colour class and computes its
// contrast exactly the way the theme resolves it:
//   light → tailwind.config.ts palette remap + index.css :root tokens
//   dark  → Tailwind's own palette + index.css .dark tokens
// against the class string's own background (solid or translucent tint), or, when
// the string has none, the theme's worst common surface. Faded text (`/50`) is
// composited. Covers the base state and each variant state (hover:, data-[state]:…),
// using the `dark:` class where there is one. Exit 1 on anything under 4.5:1.
//
//   node scripts/check-text-contrast.mjs [--theme=light|dark] [--plain]   (from reit-viz/)
//     default: chips (text + background in one class string) in both themes
//     --plain: also text without a background, on the theme's surface
//
// Fix pattern: keep one theme's class and override the other, e.g.
// light chip `text-green-800 dark:text-green-400`; dark fade
// `text-muted-foreground dark:text-muted-foreground/85`.
// Not covered: bg and text in different literals, or inside `${…}` templates —
// the verify-theme.mjs crawl catches those when they're on screen.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { pathToFileURL } from "url";
const require = createRequire(path.resolve("package.json"));
const tw = require("tailwindcss/colors");

export const FAM = ["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose", "slate", "gray", "zinc", "neutral", "stone"];
const NEUT = new Set(["slate", "gray", "zinc", "neutral", "stone"]);
// Must match LIGHT_SHADE / LIGHT_SHADE_NEUTRAL in tailwind.config.ts.
const LS = { 50: 950, 100: 900, 200: 800, 300: 800, 400: 700 };
const LSN = { 50: 900, 100: 800, 200: 700, 300: 600, 400: 600 };
export const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hsl = (h, s, l) => {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
};
const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const over = (c, a, under) => c.map((v, i) => v * a + under[i] * (1 - a));

const css = fs.readFileSync("client/src/index.css", "utf8");
const block = (sel) => { const i = css.indexOf(`${sel} {`); return css.slice(i, css.indexOf("\n}", i)); };
const tokens = (blk) => {
  const out = {};
  for (const m of blk.matchAll(/--([a-z-]+):\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*;/g)) out[m[1]] = hsl(+m[2], +m[3], +m[4]);
  return out;
};
// text-<token> colours (incl. tokens that exist only for text, e.g. --destructive-text).
const TEXT_TOKEN = { primary: "primary-text", destructive: "destructive-text" };

export function themeModel(theme) {
  const tk = tokens(block(theme === "dark" ? ".dark" : ":root"));
  const t = theme === "dark" ? { ...tokens(block(":root")), ...tk } : tk;
  const named = { ...t, white: [255, 255, 255], black: [0, 0, 0], ink: theme === "dark" ? [255, 255, 255] : [15, 23, 42] };
  const color = (name, kind) => {
    const m = new RegExp(`^(${FAM.join("|")})-(\\d+)$`).exec(name);
    if (m && tw[m[1]][m[2]]) return hex(tw[m[1]][theme === "light" ? (NEUT.has(m[1]) ? LSN : LS)[+m[2]] ?? +m[2] : +m[2]]);
    if (kind === "text" && TEXT_TOKEN[name] && named[TEXT_TOKEN[name]]) return named[TEXT_TOKEN[name]];
    return named[name] ?? null;
  };
  // Surfaces: a chip's tint is composited over the worst common surface (light → muted,
  // the darkest; dark → popover, the lightest everyday one). Plain text is judged on the
  // page in light (cards are white) and on popover in dark.
  const surface = theme === "dark" ? named.popover : named.muted;
  const plainSurface = theme === "dark" ? named.popover : named.background;
  return { theme, color, surface, plainSurface };
}

const alphaOf = (a) => (a == null ? 1 : a.startsWith("[") ? parseFloat(a.slice(1)) : +a / 100);
const CLS = /^((?:[^\s:]+:)*)(bg|text)-([a-z]+(?:-[a-z]+)*?(?:-\d+)?)(?:\/(\d+|\[[\d.]+\]))?$/;

/** Parse a class string into colour tokens: { i (index in split), pfx, dark, state, kind, name, a }. */
export function parse(literal, model) {
  const parts = literal.split(/(\s+)/);
  const toks = [];
  parts.forEach((p, i) => {
    const m = CLS.exec(p);
    if (!m || !model.color(m[3], m[2])) return;
    const vs = m[1] ? m[1].slice(0, -1).split(":") : [];
    const dark = vs.includes("dark");
    toks.push({ i, raw: p, pfx: m[1], dark, state: vs.filter((v) => v !== "dark").join(":"), kind: m[2], name: m[3], a: alphaOf(m[4]) });
  });
  return { parts, toks };
}

/** Every failing (state, text, bg) in one class string for one theme. */
export function analyse(literal, model, { plain = false } = {}) {
  const { parts, toks } = parse(literal, model);
  const pick = (kind, state) => {
    const c = toks.filter((x) => x.kind === kind && x.state === state);
    return (model.theme === "dark" ? c.find((x) => x.dark) : null) ?? c.find((x) => !x.dark) ?? null;
  };
  const states = ["", ...new Set(toks.filter((x) => x.state).map((x) => x.state))];
  const out = [];
  for (const s of states) {
    const sb = pick("bg", s), st = pick("text", s);
    if (s && !sb && !st) continue;
    const b = sb ?? pick("bg", ""), t = st ?? pick("text", "");
    if (!t || (!b && !plain)) continue;
    // Text meant for a solid fill set elsewhere (white / *-foreground) can't be judged without its bg.
    if (!b && /^(white|black|border|[a-z-]+-foreground)$/.test(t.name) && !/^(muted|card|popover|accent|secondary|sidebar)-foreground$/.test(t.name)) continue;
    const bgc = b ? (b.a < 1 ? over(model.color(b.name, "bg"), b.a, model.surface) : model.color(b.name, "bg")) : model.plainSurface;
    const fgc = t.a < 1 ? over(model.color(t.name, "text"), t.a, bgc) : model.color(t.name, "text");
    const r = ratio(fgc, bgc);
    if (r < 4.5) out.push({ state: s || "base", t, b, bgc, r });
  }
  return { parts, toks, fails: out };
}

export function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(tsx|ts)$/.test(e.name)) yield p;
  }
}
export const LIT = /"([^"\n]*)"|'([^'\n]*)'|`([^`$]*)`/g;
export const isClassy = (lit, plain) => /\btext-/.test(lit) && (plain || /\bbg-/.test(lit)) && !/\s{2,}\S+\s{2,}/.test(lit) && lit.length < 600;

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
  const themes = arg("theme") ? [arg("theme")] : ["light", "dark"];
  const plain = process.argv.includes("--plain");
  let total = 0;
  for (const theme of themes) {
    const model = themeModel(theme);
    const fails = [];
    for (const f of walk("client/src")) {
      fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        for (const m of line.matchAll(LIT)) {
          const lit = m[1] ?? m[2] ?? m[3];
          if (!isClassy(lit, plain)) continue;
          for (const x of analyse(lit, model, { plain }).fails) fails.push({ where: `${f.replace(/\\/g, "/")}:${i + 1}`, ...x });
        }
      });
    }
    fails.sort((a, b) => a.r - b.r);
    for (const x of fails) console.log(`${theme.padEnd(5)} ${x.r.toFixed(2)}  ${x.where}  [${x.state}] ${x.t.raw}${x.b ? ` on ${x.b.raw}` : ""}`);
    console.log(`${theme}: ${fails.length ? `${fails.length} under 4.5:1` : "all ≥ 4.5:1"}${plain ? " (incl. plain text)" : " (chips)"}`);
    total += fails.length;
  }
  process.exit(total ? 1 : 0);
}
