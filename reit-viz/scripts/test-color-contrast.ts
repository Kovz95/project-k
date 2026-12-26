// Light-mode data-colour guard (client/src/lib/colorContrast, docs/light-mode-plan.md §6).
//   npx tsx --tsconfig tsconfig.json scripts/test-color-contrast.ts
import { contrastRatio, ensureContrast, parseColor, lineContrastMin } from "../client/src/lib/colorContrast";

let fails = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : " — " + JSON.stringify(detail)}`);
};
const LIGHT_BG = "#f6f7f9", DARK_BG = "#0e1115";
const cr = (a: string, b: string) => contrastRatio(parseColor(a)!, parseColor(b)!);
const hue = (c: string) => {
  const { r, g, b } = parseColor(c)!;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return 0;
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

check("parse #rgb / #rrggbb / rgba() / space syntax", !!parseColor("#fa0") && parseColor("#0ea5e9")!.b === 233
  && parseColor("rgba(239, 68, 68, 0.5)")!.a === 0.5 && parseColor("rgb(4 120 87 / 50%)")!.a === 0.5);
check("unparseable passes through", ensureContrast("var(--x)", LIGHT_BG) === "var(--x)");
check("hsl() parses (hsl(120,100%,50%) = #00ff00)", (() => { const c = parseColor("hsl(120, 100%, 50%)")!; return Math.round(c.r) === 0 && Math.round(c.g) === 255 && Math.round(c.b) === 0; })());
check("pale hsl line guarded on light", contrastRatio(parseColor(ensureContrast("hsl(48, 96%, 53%)", LIGHT_BG))!, parseColor(LIGHT_BG)!) >= 3);
check("translucent passes through", ensureContrast("rgba(239, 68, 68, 0.5)", LIGHT_BG) === "rgba(239, 68, 68, 0.5)");
check("already-passing colour unchanged", ensureContrast("#7c3aed", LIGHT_BG) === "#7c3aed");

for (const c of ["#facc15", "#4ade80", "#eab308", "#84cc16", "#f59e0b", "#0ea5e9", "#38bdf8", "#22c55e"]) {
  const out = ensureContrast(c, LIGHT_BG, 3);
  const r = cr(out, LIGHT_BG);
  const dh = Math.abs(hue(out) - hue(c));
  check(`${c} on light → ${out} reaches 3:1, hue kept`, r >= 3 && r < 3.6 && Math.min(dh, 360 - dh) < 14, { before: +cr(c, LIGHT_BG).toFixed(2), after: +r.toFixed(2) });
}
const navy = ensureContrast("#1e1b4b", DARK_BG, 2);
check("dark: invisible navy lifted to 2:1", cr(navy, DARK_BG) >= 2 && navy !== "#1e1b4b", { navy, r: +cr(navy, DARK_BG).toFixed(2) });
check("dark: default palette untouched at 2:1", ["#0ea5e9", "#22c55e", "#a855f7", "#7c3aed", "#6366f1"].every((c) => ensureContrast(c, DARK_BG, 2) === c));
check("thresholds: light 3, dark 2", lineContrastMin("light") === 3 && lineContrastMin("dark") === 2);
check("memoized result is stable", ensureContrast("#facc15", LIGHT_BG, 3) === ensureContrast("#facc15", LIGHT_BG, 3));

console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
