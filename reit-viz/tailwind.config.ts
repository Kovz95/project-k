import type { Config } from "tailwindcss";
import twColors from "tailwindcss/colors";
import plugin from "tailwindcss/plugin";

// ── Theme-aware Tailwind palette (docs/light-mode-plan.md §3) ─────────────────
// The app was written dark-first: ~2,000 `text-<colour>-300/400` classes that
// wash out on white. Instead of editing each one, every palette colour is a CSS
// variable whose value depends on the theme:
//   .dark  → exactly Tailwind's own colours (dark mode unchanged)
//   :root  → (light) the pale shades 50–400 swap for darker ones of the same hue.
//            (300 → 800: 300 is the "active chip" text on its own 15% tint, where
//            700 dips just under AA at 9–10px.) 700 is the darkest shade that still reads as the hue and passes WCAG
//            AA text contrast on white for every family (worst: yellow-700 4.92).
//            Neutrals map one step lighter (400 → 600) so muted grey text keeps
//            its hierarchy below the foreground. 500–950 are solid fills and
//            translucent tints — they already work on white, so they stay.
// `white` / `black` are NOT remapped: text-white on a solid button must stay white.
const PALETTE_FAMILIES = [
  "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue",
  "indigo", "violet", "purple", "fuchsia", "pink", "rose", "slate", "gray", "zinc", "neutral", "stone",
] as const;
const NEUTRALS = new Set(["slate", "gray", "zinc", "neutral", "stone"]);
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
const LIGHT_SHADE: Record<number, number> = { 50: 950, 100: 900, 200: 800, 300: 800, 400: 700 };
const LIGHT_SHADE_NEUTRAL: Record<number, number> = { 50: 900, 100: 800, 200: 700, 300: 600, 400: 600 };
const hexRgb = (hex: string) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(" ");
};
const paletteColors = Object.fromEntries(
  PALETTE_FAMILIES.map((f) => [f, Object.fromEntries(SHADES.map((sh) => [sh, `rgb(var(--c-${f}-${sh}) / <alpha-value>)`]))]),
);
const paletteVars = (light: boolean) =>
  Object.fromEntries(
    PALETTE_FAMILIES.flatMap((f) =>
      SHADES.map((sh) => {
        const map = NEUTRALS.has(f) ? LIGHT_SHADE_NEUTRAL : LIGHT_SHADE;
        const src = light ? map[sh] ?? sh : sh;
        return [`--c-${f}-${sh}`, hexRgb((twColors as any)[f][src])];
      }),
    ),
  );
const themedPalette = plugin(({ addBase }) => {
  addBase({ ":root": paletteVars(true), ".dark": paletteVars(false) });
});

export default {
  darkMode: ["class"],
  content: ["./client/index.html", "./client/src/**/*.{js,jsx,ts,tsx}"],
  // Text the scanner reads as a class: a regex in its CSV download (`/[-:T]/g`)
  // would become an arbitrary property `-: T` (an invalid rule).
  blocklist: ["[-:T]"],
  theme: {
    extend: {
      borderRadius: {
        lg: ".5625rem", /* 9px */
        md: ".375rem", /* 6px */
        sm: ".1875rem", /* 3px */
      },
      colors: {
        ...paletteColors,
        // Contrast colour against the page: exactly white in dark (so former
        // `bg-white/5`-style overlays render identically there), slate-900 in light.
        ink: "rgb(var(--ink) / <alpha-value>)",
        // Flat / base colors (regular buttons)
        background: "hsl(var(--background) / <alpha-value>)",
        foreground: "hsl(var(--foreground) / <alpha-value>)",
        border: "hsl(var(--border) / <alpha-value>)",
        input: "hsl(var(--input) / <alpha-value>)",
        card: {
          DEFAULT: "hsl(var(--card) / <alpha-value>)",
          foreground: "hsl(var(--card-foreground) / <alpha-value>)",
          border: "hsl(var(--card-border) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "hsl(var(--popover) / <alpha-value>)",
          foreground: "hsl(var(--popover-foreground) / <alpha-value>)",
          border: "hsl(var(--popover-border) / <alpha-value>)",
        },
        primary: {
          DEFAULT: "hsl(var(--primary) / <alpha-value>)",
          foreground: "hsl(var(--primary-foreground) / <alpha-value>)",
          border: "var(--primary-border)",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary) / <alpha-value>)",
          foreground: "hsl(var(--secondary-foreground) / <alpha-value>)",
          border: "var(--secondary-border)",
        },
        muted: {
          DEFAULT: "hsl(var(--muted) / <alpha-value>)",
          foreground: "hsl(var(--muted-foreground) / <alpha-value>)",
          border: "var(--muted-border)",
        },
        accent: {
          DEFAULT: "hsl(var(--accent) / <alpha-value>)",
          foreground: "hsl(var(--accent-foreground) / <alpha-value>)",
          border: "var(--accent-border)",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground) / <alpha-value>)",
          border: "var(--destructive-border)",
        },
        ring: "hsl(var(--ring) / <alpha-value>)",
        chart: {
          "1": "hsl(var(--chart-1) / <alpha-value>)",
          "2": "hsl(var(--chart-2) / <alpha-value>)",
          "3": "hsl(var(--chart-3) / <alpha-value>)",
          "4": "hsl(var(--chart-4) / <alpha-value>)",
          "5": "hsl(var(--chart-5) / <alpha-value>)",
        },
        sidebar: {
          ring: "hsl(var(--sidebar-ring) / <alpha-value>)",
          DEFAULT: "hsl(var(--sidebar) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-foreground) / <alpha-value>)",
          border: "hsl(var(--sidebar-border) / <alpha-value>)",
        },
        "sidebar-primary": {
          DEFAULT: "hsl(var(--sidebar-primary) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-primary-foreground) / <alpha-value>)",
          border: "var(--sidebar-primary-border)",
        },
        "sidebar-accent": {
          DEFAULT: "hsl(var(--sidebar-accent) / <alpha-value>)",
          foreground: "hsl(var(--sidebar-accent-foreground) / <alpha-value>)",
          border: "var(--sidebar-accent-border)"
        },
        status: {
          online: "rgb(34 197 94)",
          away: "rgb(245 158 11)",
          busy: "rgb(239 68 68)",
          offline: "rgb(156 163 175)",
        },
      },
      // `text-primary` / `text-destructive` read text-only tokens: on dark they're
      // lighter than the FILL (which must stay as is for text on solid buttons).
      // Deep-merged with colors, so text-*-foreground is unchanged.
      textColor: {
        primary: { DEFAULT: "hsl(var(--primary-text) / <alpha-value>)" },
        destructive: { DEFAULT: "hsl(var(--destructive-text) / <alpha-value>)" },
      },
      fontFamily: {
        sans: ["var(--font-sans)"],
        serif: ["var(--font-serif)"],
        mono: ["var(--font-mono)"],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  // container-queries: the Stock Alerts pages use @container (docs/stock-alerts-merge-plan.md §4.2).
  plugins: [require("tailwindcss-animate"), require("@tailwindcss/typography"), require("@tailwindcss/container-queries"), themedPalette],
} satisfies Config;
