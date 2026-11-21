# Light mode (light / dark / system theme switch)

**Ask (2026-11-20):** "is there a white mode … so I can do a dark mode and a light mode?"
Right now there isn't one. The app is dark-only. This plan adds a Light / Dark / System
switch that covers the whole app: pages, tables, pop-ups, every chart surface, and walls.

**Status (2026-11-21): T0–T5 built.** Toggle in the NavBar (sun/moon/monitor, cycles Dark → Light →
System) + Command Palette "Theme:" commands. Tests: `scripts/test-color-contrast.ts`,
`verify-theme.mjs` (both-theme crawl + contrast finder), `verify-theme-switch.mjs` (live switch,
no-flash, persistence, System, tabs). What changed from the plan while building:
- **`createThemedChart`** (`lib/themedChart.ts`) replaced per-file LWC edits: a drop-in for
  `createChart`. It remembers each chart's dark-first chrome colours and maps them by role
  (text / border / grid / crosshair) on create and on every switch. It also guards line-series
  and price-line colours (white-alpha reference lines become the theme ink). One rename per
  file covered all 13 lightweight-charts files.
- **Faded text** (`text-x/50` etc., ~630 classes) is dark-only via a codemod:
  `text-x dark:text-x/50`.
- **500/600 text shades** that fail on white get 700 in light, also via the codemod.
- **Palette remap** is 300 → 800 (not 700): 300 is the "active chip" text on its own 15% tint,
  where 700 dips just under AA at 9–10 px.
- **`guardText()`** (5:1 in light, no-op in dark) for values printed in their data colour, and an
  App-root `useResolvedTheme()` so render-time colours update on a switch without a reload.
- **Results:** light-theme contrast flags across the full crawl went 229 → 39 on the re-crawled
  pages, with 1 below 3:1 left: a decorative "|" separator. Dark (unchanged design) has 649.
  Charts restyle in place with the range preserved.
- **Chips (follow-up, 2026-11-21):** small chips with text on their own tint
  (`bg-green-500/15 text-green-400`) sat at 3.8–4.4:1 in light, because the 400 → 700 remap
  isn't enough on a tint. A static checker (now `scripts/check-text-contrast.mjs`) computes
  the contrast of every class string (base and hover / state variants) and fails under 4.5:1.
  274 failures became 0. The fixes:
  - light text 800 (900 on /40 tints), with the dark class kept behind `dark:`;
  - light `--primary` 28% and `--destructive` 38% lightness;
  - white-text buttons on 600 shades get a 700 background in light;
  - dark-only tooltips get a light popover;
  - Recharts legend labels use `legendText`;
  - perf sparkline strokes are guarded with `guardLine`.

  Dark is pixel-identical.
- **Dark readability (follow-up, 2026-11-21):** dark's faint grey text (649 crawl flags, 301
  under 3:1) now reaches 4.5:1. `check-text-contrast.mjs --plain` checks both themes, including
  text with no background, and reports 0. Light is pixel-identical. The fixes:
  - dark `--muted-foreground` 55% → 62% lightness;
  - text-only tokens `--primary-text` (dark 58%) and `--destructive-text` (dark 70%) via
    Tailwind `textColor`, so the fills (and white-on-red / white-on-blue buttons) are untouched;
  - dark fades raised to the lowest opacity that passes, by codemod (518 class strings):
    `dark:text-muted-foreground/50` → `/85`, `foreground/40` → `/55`;
  - white-text buttons use 700 fills in both themes;
  - `guardText` / `legendText` floor dark at 5:1, and `createThemedChart` lifts dim dark axis
    text to 4.5:1;
  - faint SVG labels use `fill-slate-500 dark:fill-slate-400`-style classes.

## Where things stand (measured 2026-11-21)

**Theme setup**
- `client/src/index.css` has one set of color variables under `:root`, and they're the dark
  values.
- Tailwind is configured with `darkMode: ["class"]`, but nothing ever puts a `dark` class on
  `<html>`.
- There's no theme setting and no toggle.

**Existing `dark:` classes render wrong today.** There are 38 of them, mostly in Basket /
Fundamentals / ticker-picker chips. They're written light-first
(`text-blue-700 dark:text-blue-300`). Because `<html>` never has the `dark` class, they show
their *light* colors on the dark background right now. Adding real theme classes fixes them
for free.

**Dark-only colors in the code:**

| What | Count | Light-mode problem |
|---|---|---|
| Light-shade colored text (`text-<color>-100…400`, mostly 300/400) | **~2,090** | Washes out on white (e.g. `text-amber-200`, `text-emerald-400`) |
| Translucent tints/borders (`bg-<color>-500/15`, `border-<color>-500/30`) | ~880 | Fine on white (they become light tints) |
| White/black literal classes (`text-white`, `bg-white/5`, `border-white/10`, `bg-black/…`) | ~100 | White overlays vanish; `text-white` on page background becomes invisible |
| `rgba(255,255,255,…)` in TS/TSX (chart grids, borders, axis text) | 167 in 24 files | Grid/axis/border lines vanish on white |
| Hex colors in TS/TSX (series palettes + chrome) | ~1,490 (140 in `lib/chartColors.ts`) | Default series/indicator colors are too pale on white |
| Inline `style={{ color/background: … }}` literals | 234 | Some are page chrome |
| Canvas `fillStyle` literals | 28 | Heatmap/scatter text and grids |

**Chart surfaces:**

| Technology | Count | Files |
|---|---|---|
| lightweight-charts | 13 files | ChartPane, ChartsPdSubplots, MiniChart (Pairs family + wall tiles), AttributionCompare, AttributionLens, PremiumDiscountLens, LevelsAndTrendlines, Macro, MacroRegime, PCA, RatesForward, yieldcorr/SpreadTA, lib/chartView |
| LWC primitives | 7 | earnings, gradientLine, ichimokuCloud, lookbackWindow, measure, minorGrid, verticalLine |
| recharts | 16 files | 11 of them hard-code a dark tooltip, e.g. `contentStyle={{ background: "#0f172a" }}` |
| Raw `<canvas>` | 14 files | CanvasMatrix, GroupMatrixView, PairRankMatrix, PairRatiosTab, HistorySparkline, PremiumDiscountLens, AttributionCompare, Correlation, DataExplorer, Pairs, PCA, Ranking, RatesForward, Scatter |

**Contrast measurements (WCAG):**
- Every Tailwind color family's **700** shade passes AA text contrast on white (≥ 4.5:1).
  The weakest is yellow-700 at 4.92. Most 600 shades fail (yellow 2.94, amber 3.19,
  lime 3.09, green 3.30).
- The default chart line colors fail the 3:1 line-contrast target on white badly:

  | Color | Contrast on white |
  |---|---|
  | ALMA `#facc15` | 1.53 |
  | FRAMA `#4ade80` | 1.74 |
  | series yellow `#eab308` | 1.92 |
  | lime `#84cc16` | 1.98 |
  | SMA `#f59e0b` | 2.15 |
  | sky `#0ea5e9` | 2.77 |

- Candles (`#26a69a` up / `#ef5350` down, the TradingView colors) sit at 3.0 / 3.5, which is
  fine for filled shapes.

**Helpful precedent.** `lib/gridPref.ts` is already a global preference store
(localStorage + window event + `useSyncExternalStore`). Chart surfaces already restyle when
its `gridColor` changes. The theme can use the same mechanism.

## Design

### 1. The switch
- **New `lib/theme.ts`**, modelled on gridPref:
  - stores a preference `"dark" | "light" | "system"` under `reit-viz:theme` in localStorage;
  - fires a `reit-viz:theme-changed` window event and listens for `storage` (cross-tab);
  - when the preference is "system", listens to `prefers-color-scheme`;
  - hooks: `useThemePref()` and `useResolvedTheme(): "dark" | "light"`.
- **No flash of the wrong theme on load:**
  - `client/index.html` gets `<html class="dark">` statically, so dark stays the safe
    default.
  - A ~10-line inline script in `<head>` reads the preference and swaps the class before
    first paint.
- **Per device, not per workspace.** A theme is a property of the screen, not of the layout
  (bright office monitor vs. dark desk at night). Kiosk wall windows are the same origin, so
  they follow automatically. Optional later: sync it through `/api/prefs`.
- **Toggle:**
  - a sun/moon button in the NavBar's right cluster (next to the Alerts button) that cycles
    Dark → Light → System, with a hint;
  - "Theme: Dark / Light / System" commands in the Command Palette.

### 2. Color variables
- The current `:root` values move **verbatim** under `.dark`. Dark mode must not change by a
  pixel, except the 38 `dark:` classes that start working.
- `:root` gets a light set. Starting values, to be tuned against screenshots in T5:

  | Variable | Light value |
  |---|---|
  | page background | `220 20% 98%` (very light gray) |
  | card / popover | `0 0% 100%` (white) |
  | foreground | `222 25% 12%` |
  | border / input | `220 13% 87%` / `220 13% 82%` |
  | muted | `220 14% 95%` |
  | muted-foreground | `220 9% 38%` (≈ 6:1 on white) |
  | primary | `201 90% 36%` (sky ≈ 700, so white button text and `text-primary` both pass AA) |
  | destructive | `0 72% 45%` |
  | chart-1…5 | the matching 700-level hues |

- Also themed:
  - the extra variables `--button-outline`, `--badge-outline`, `--elevate-1/2` (white-alpha
    becomes black-alpha);
  - the scrollbar thumb colors (currently literal `hsl(220 15% 22%)`; they become variables);
  - the date-picker icon `filter: invert()`, which applies under `.dark` only.

### 3. The palette remap (covers ~2,090 text colors with one config change)
Instead of hand-editing every light-shade class, the Tailwind palette becomes theme-aware:
- **How:** a small plugin in `tailwind.config.ts` rewrites the 22 color families
  (red … stone) as `rgb(var(--c-<family>-<shade>) / <alpha-value>)`, so `/15`-style alpha
  keeps working. It also emits the variables from `tailwindcss/colors` with `addBase`. There
  are no hand-written tables.
- **Dark values:** exactly today's colors.
- **Light values:**

  | Shade | Light-mode value |
  |---|---|
  | 50 | 950 |
  | 100 | 900 |
  | 200 | 800 |
  | 300 / 400 | 700 |
  | 500–950 | unchanged |

  700 is the darkest shade that still reads as the same hue, and it passes AA on white for
  every family. 500+ stay put because those are the solid fills and translucent tints, and
  they already work on white.
- **`white` and `black` are NOT remapped.** `text-white` on a solid colored button must stay
  white. Those ~100 literals get swept by hand (§4).
- **Known edge case:** a light shade deliberately used as text on a *solid* saturated
  background (e.g. `text-sky-200` on `bg-sky-600`) would turn dark-on-medium in light mode.
  The T5 contrast crawl finds these, and each one gets fixed at its call site.

### 4. Hand sweep of literals
- **White-alpha overlays** (`bg-white/5`, `hover:bg-white/10`, `border-white/10`; ~40) become
  semantic classes (`bg-foreground/5`, `border-foreground/10`), which flip with the theme.
- **`text-white`** (49): keep it where it sits on a solid color (badges, the measure
  readout); change it to `text-foreground` where it sits on the page or card background.
- **`bg-black/…`** (14): mostly modal backdrops, which are fine in both themes. Check each.
- **Inline-style and canvas literals:** chrome colors move to the chart theme (§5). Data
  colors stay, then go through the contrast guard (§6).
- **Dark-tuned color scales:**
  - Alpha tints like `heatmapEngine.zColor` (translucent green/red over the background)
    already work in both themes.
  - Scales built from **low-lightness** colors with light text need a light variant
    (lightness ~85–95% with dark text). Examples: `forwardReturns.scoreColor` (hsl
    lightness 12–30%) + `scoreTextColor`, and the Heatmap / PairRank `matrixColorAt` RGB
    scales.
  - Rule: a diverging scale's neutral middle must be the **current background**, never a
    fixed dark gray. On white, a dark "0" cell reads as a hole.

### 5. Chart theme: one source for chart chrome
- **New `lib/chartTheme.ts`** provides `chartTheme(resolved)` and `useChartTheme()`, returning:
  - axis text and muted text;
  - grid base + minor-grid color;
  - pane/scale border;
  - crosshair line + label background;
  - zero line;
  - band/shade fills;
  - tooltip background / border / text;
  - the canvas label font color.
- **gridPref becomes theme-aware:**
  - `DEFAULT_GRID_BASE` and `minorGridColorFor` read the theme (white-alpha in dark,
    black-alpha in light);
  - `gridColorFor`'s alpha scaling already handles any base color;
  - the 14 `useGridColor("rgba(255,255,255,…)")` call sites stop passing a white base.
- **lightweight-charts:**
  - Persistent charts (ChartPane, sub-indicator charts, ChartsPdSubplots, Levels,
    MacroRegime, Attribution, PremiumDiscount) restyle with
    `chart.applyOptions({ layout, grid, crosshair, rightPriceScale, timeScale })` on theme
    change. That means no rebuild, so pan/zoom, drawings and measurements survive.
  - Rebuild-per-effect charts (MiniChart, Macro, RatesForward) add the theme to their deps,
    and `chartView`'s view preserver keeps the range.
- **Primitives:** chrome colors become getters read at draw time, plus a `requestUpdate()` on
  theme change. That covers minor grid, lookback window, vertical-line and earnings labels,
  and the measure band. Measure up/down colors and white-on-color labels stay as they are.
- **recharts:** a shared `rechartsTheme(t)` with tooltip `contentStyle`, axis `tick.fill` and
  grid `stroke`, applied to the 16 files (including the `components/CartesianGrid` wrapper).
  `components/ui/chart.tsx` already supports `light` / `.dark`.
- **Raw canvas** (14 files): text, grid and background literals read the chart theme, and the
  theme joins each canvas's redraw dependencies.
- **Exports:** `chart.takeScreenshot()` PNGs stay transparent, so they paste fine into either
  theme. Nothing to do.

### 6. Series / indicator color contrast guard
- **New `ensureContrast(color, background, min = 3)`** darkens a color in OKLCH (same hue and
  chroma, lower lightness) until it reaches 3:1 against the active chart background. It's a
  no-op when the color already passes.
- **Applied at the choke points:**
  - `getSeriesColor` / `SERIES_COLORS`;
  - `IndicatorColorsContext`'s merged colors (defaults *and* user picks);
  - MA line colors;
  - band/registry line colors in `lib/bandIndicators.ts` / `indicatorRegistry`.
- **Display-only.** Stored colors (workspaces, Indicator Sets, Series Style) are never
  rewritten, so switching back to dark shows exactly what was picked.
- **Not applied to:** candles, histogram fills and translucent bands. Filled shapes read fine
  at their current contrast.
- **The same guard runs in dark mode.** A user-picked navy line on the dark background gets
  lifted the same way. That's a small improvement in dark, so it gets its own check in T5.

## Phases

The default stays **Dark** throughout. The toggle is only exposed in T5, once the crawl is
clean. Until then, light mode is reachable with `?theme=light` or the localStorage key, for
development.

| Phase | What | Main files |
|---|---|---|
| **T0** Foundation | `lib/theme.ts`; boot script + static `class="dark"`; `.dark` / `:root` variables (dark verbatim); global CSS (scrollbars, date icon); 38 `dark:` classes now live; dev-only `?theme=` | index.html, index.css, lib/theme.ts, main.tsx |
| **T1** Palette remap + literal sweep | Tailwind palette plugin; white/black literal classes (§4); semantic overlays | tailwind.config.ts, ~25 page/component files |
| **T2** Charts core | `lib/chartTheme.ts`; themed gridPref; ChartPane + sub-indicator charts + ChartArea + primitives via `applyOptions` (no rebuild); MiniChart (Pairs family, 12 embedded surfaces, wall tiles); bandIndicators | ChartPane, ChartArea, MiniChart, gridPref, 7 primitives |
| **T3** Other chart surfaces | Remaining LWC pages; recharts tooltips/axes; raw-canvas heatmaps/scatter/matrices; dark-lightness color scales → light variants with background-neutral midpoints | 13 LWC + 16 recharts + 14 canvas files, forwardReturns, Heatmap/PairRank color fns |
| **T4** Contrast guard | `ensureContrast` at the color choke points; candles/fills exempt | chartColors, indicatorColorsContext, bandIndicators, indicatorRegistry |
| **T5** Verify + expose | `verify-theme.mjs` crawl (below); fix every flagged spot; tune light variables; NavBar toggle + palette commands; deploy + prod verify | NavBar (App.tsx), CommandPalette |

## Verification (T5, and spot checks from T0 on)

- **`verify-theme.mjs`** crawls every route (the `verify-full-crawl.mjs` list) in **both**
  themes at 1440×900. Write-safe: `?kiosk=1`, non-GET `/api` aborted.
  - Screenshot every route and theme.
  - Run an in-page **contrast finder**: walk visible text, compare its computed color with the
    first opaque ancestor background, and flag anything under 4.5:1 (or 3:1 for large/bold
    text).
  - Target: **0 flags in light** and **no new flags in dark**, with an allowlist for
    deliberate cases such as disabled controls.
- **Dark-mode no-op check.** Dark screenshots before vs. after each phase are pixel-diffed.
  The only allowed differences are the 38 `dark:` fixes and the contrast-guard lifts, each
  listed.
- **Charts readable in light:** pixel-probe each chart's axis-label strip and grid for
  non-background pixels (the same canvas recipe as the measure-tool checks), so a chart with
  invisible axes or grid fails.
- **Live switch on Charts.** With indicators, drawings, a measurement and a zoomed range on
  screen, toggle the theme. Everything restyles, nothing rebuilds, the range is unchanged, and
  there are no console errors (`__chartsPanes` range before = after).
- **No flash.** Load in light with CPU throttling; the first-paint screenshot is already light.
- **Persistence:** the setting survives a reload, another tab follows (storage event), a kiosk
  wall window follows, and "System" follows an emulated `prefers-color-scheme` change.
- **Prod:** rerun the crawl's light pass on the sslip host after deploy, plus the Charts live
  switch.

## Open questions (with recommended defaults)

1. **Default on a new device:** Dark (as today) vs. System. *Recommend Dark.* Nothing changes
   until someone picks Light.
2. **Light background:** pure white everywhere vs. a very light gray page with white
   cards/charts. *Recommend light gray page, white charts.* This is TradingView's light look,
   and panels stay visually separated.
3. **"Black-and-white mode":** read here as light mode. A grayscale or high-contrast
   monochrome theme would be a separate, smaller follow-up on top of this, because the palette
   remap would make it a third variable set.

## Out of scope
- Per-workspace themes.
- Themed PNG exports (they stay transparent).
- Recoloring user-picked colors in storage (the guard is display-only).
- The separate alert app on :8501.
