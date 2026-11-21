// Light-mode chip contrast check (docs/light-mode-plan.md). Scans every string
// literal in client/src whose classes put a text colour on a background — solid
// or a translucent tint like `bg-green-500/15 text-green-400` — and computes the
// LIGHT-theme contrast exactly the way tailwind.config.ts (palette remap) and
// index.css (:root tokens) resolve it, the tint composited over the muted surface.
// Covers the base state and each variant state (hover:, data-[state=on]:, …).
// Fails (exit 1) on anything under 4.5:1.
//
//   node scripts/check-chip-contrast.mjs        (run from reit-viz/)
//
// Fix pattern: keep the dark class behind `dark:` and give light a darker shade,
// e.g. `text-green-800 dark:text-green-400` (tints on /40 may need 900).
// Not covered: bg and text in different literals, or inside `${…}` templates —
// the verify-theme.mjs crawl catches those when they're on screen.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
const require = createRequire(path.resolve("package.json"));
const tw = require("tailwindcss/colors");

const FAM = ["red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "fuchsia", "pink", "rose", "slate", "gray", "zinc", "neutral", "stone"];
const NEUT = new Set(["slate", "gray", "zinc", "neutral", "stone"]);
// Must match LIGHT_SHADE / LIGHT_SHADE_NEUTRAL in tailwind.config.ts.
const LS = { 50: 950, 100: 900, 200: 800, 300: 800, 400: 700 };
const LSN = { 50: 900, 100: 800, 200: 700, 300: 600, 400: 600 };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const pal = (f, s) => hex(tw[f][(NEUT.has(f) ? LSN : LS)[s] ?? s]);
const hsl = (h, s, l) => {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
};
const css = fs.readFileSync("client/src/index.css", "utf8");
const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const tok = (name) => {
  const m = new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`).exec(root);
  return m ? hsl(+m[1], +m[2], +m[3]) : null;
};
const NAMED = ["background", "foreground", "card", "card-foreground", "popover", "popover-foreground", "primary", "primary-foreground", "secondary", "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "destructive", "destructive-foreground"];
const named = Object.fromEntries(NAMED.map((n) => [n, tok(n)]).filter(([, v]) => v));
Object.assign(named, { white: [255, 255, 255], black: [0, 0, 0], ink: [15, 23, 42] });
const SURFACE = named.muted; // the darkest common surface a chip sits on

const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (c, a, under) => c.map((v, i) => v * a + under[i] * (1 - a));

const colorOf = (name) => {
  const m = new RegExp(`^(${FAM.join("|")})-(\\d+)$`).exec(name);
  if (m && tw[m[1]][m[2]]) return pal(m[1], +m[2]);
  return named[name] ?? null;
};
const alphaOf = (a) => (a == null ? 1 : a.startsWith("[") ? parseFloat(a.slice(1)) : +a / 100);
const CLS = /^((?:[^\s:]+:)*)(bg|text)-([a-z]+(?:-[a-z]+)*?(?:-\d+)?)(?:\/(\d+|\[[\d.]+\]))?$/;

function check(literal) {
  const toks = literal.split(/\s+/).filter(Boolean).map((t) => {
    const m = CLS.exec(t);
    const c = m && colorOf(m[3]);
    return c ? { t, pfx: m[1], kind: m[2], c, a: alphaOf(m[4]) } : null;
  }).filter(Boolean);
  const isDark = (p) => /(^|:)dark:/.test(p);
  const pick = (kind, v) => toks.find((x) => x.kind === kind && x.pfx === v);
  const states = ["", ...new Set(toks.filter((x) => x.pfx && !isDark(x.pfx)).map((x) => x.pfx))];
  const bad = [];
  for (const v of states) {
    const b = (v && pick("bg", v)) || pick("bg", ""), t = (v && pick("text", v)) || pick("text", "");
    if (!b || !t || (v && !pick("bg", v) && !pick("text", v))) continue;
    const bg = b.a < 1 ? over(b.c, b.a, SURFACE) : b.c;
    const fg = t.a < 1 ? over(t.c, t.a, bg) : t.c;
    const r = ratio(fg, bg);
    if (r < 4.5) bad.push({ state: v || "base", text: t.t, bg: b.t, r });
  }
  return bad;
}

function* walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(tsx|ts)$/.test(e.name)) yield p;
  }
}
const LIT = /"([^"\n]*)"|'([^'\n]*)'|`([^`$]*)`/g;
const fails = [];
for (const f of walk("client/src")) {
  fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
    for (const m of line.matchAll(LIT)) {
      const lit = m[1] ?? m[2] ?? m[3];
      if (!/\bbg-/.test(lit) || !/\btext-/.test(lit)) continue;
      for (const b of check(lit)) fails.push({ where: `${f.replace(/\\/g, "/")}:${i + 1}`, ...b });
    }
  });
}
fails.sort((a, b) => a.r - b.r);
for (const x of fails) console.log(`${x.r.toFixed(2)}  ${x.where}  [${x.state}] ${x.text} on ${x.bg}`);
console.log(fails.length ? `\n${fails.length} chip(s) under 4.5:1 in light mode` : "all chips ≥ 4.5:1 in light mode");
process.exit(fails.length ? 1 : 0);
