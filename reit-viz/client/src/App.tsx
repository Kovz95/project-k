// Reconstructed from recovered-bundle/index-CsG73Aq_.js on 2025-01-31
import { lazy, Suspense } from "react";
import { Switch, Route, Router, Link, Redirect, useLocation } from "wouter";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useHashLocation } from "wouter/use-hash-location";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { Toaster } from "@/components/ui/toaster";
import { UniverseProvider } from "@/lib/universeContext";
import { WorkspaceTabProvider } from "@/lib/workspaceContext";
import { OptimizerPresetsProvider } from "@/lib/optimizerPresets";
import { UploadProvider } from "@/lib/uploadContext";
import { IndicatorColorsProvider } from "@/lib/indicatorColorsContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  BarChart3,
  ListOrdered,
  ScatterChart,
  ArrowRightLeft,
  TrendingUp,
  Link2,
  Gauge,
  Percent,
  Grid3X3,
  Activity,
  Globe,
  Target,
  GitCompareArrows,
  Filter,
  Table2,
  Star,
  Crosshair,
  FlaskConical,
  Shuffle,
  Layers,
  Zap,
  GitMerge,
  BarChart2,
  ChevronDown,
  Trophy,
  Briefcase,
  Clock,
  BellRing,
} from "lucide-react";
import DataManager from "@/components/DataManager";

import { SECTION_PALETTE_PAGES } from "@/stock-alerts/shell/pages";
import ThemeToggle from "@/components/ThemeToggle";
import { TimeZonePicker } from "@/components/TimeZonePicker";
import LogoutButton from "@/components/LogoutButton";
import { useResolvedTheme } from "@/lib/theme";
import StaleDataBanner from "@/components/StaleDataBanner";
import EngineOffBanner from "@/components/EngineOffBanner";
import { DataModeSwitch, EmptyDataModeBanner } from "@/components/DataModeSwitch";
import AutoSaveManager from "@/components/AutoSaveManager";
import { isKiosk } from "@/lib/kiosk";
import { isInboxPopout } from "@/lib/popout";
import { isPhoneApp } from "@/lib/phoneApp";
import WorkspaceManager from "@/components/WorkspaceManager";
import WorkspaceWallsPrompt from "@/components/WorkspaceWallsPrompt";
import AddToWallDialog from "@/components/AddToWallDialog";
import CommandPalette from "@/components/CommandPalette";
import ShortcutsHelp from "@/components/ShortcutsHelp";
import { useUpload } from "@/lib/uploadContext";
import { useUniverse } from "@/lib/universeContext";
import { API_BASE } from "@/lib/queryClient";
import { Loader2, CheckCircle2, AlertCircle, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─── Lazy page imports ───────────────────────────────────────────────────────

const Dashboard = lazy(() => import("@/pages/Dashboard"));
// Universe / Global Universe / Baskets are families of one Universe tab (docs/valuation-pairs-consolidation-plan.md X7)
const UniverseHub = lazy(() => import("@/pages/UniverseHub"));
const Ranking = lazy(() => import("@/pages/Ranking"));
const WeeklyRanks = lazy(() => import("@/pages/WeeklyRanks"));
const DailyRanks = lazy(() => import("@/pages/DailyRanks"));
const Book = lazy(() => import("@/pages/Book"));
const HoursPage = lazy(() => import("@/components/HoursPage"));
const PairRank = lazy(() => import("@/pages/PairRank"));
const Scatter = lazy(() => import("@/pages/Scatter"));
const Pairs = lazy(() => import("@/pages/Pairs"));
const Scanner = lazy(() => import("@/pages/Scanner"));
const Macro = lazy(() => import("@/pages/Macro"));
const MacroRegime = lazy(() => import("@/pages/MacroRegime"));
const RatesForward = lazy(() => import("@/pages/RatesForward"));
// Macro Sensitivity + Yield Corr are families of one Sensitivity tab (docs/valuation-pairs-consolidation-plan.md X9)
const SensitivityHub = lazy(() => import("@/pages/SensitivityHub"));
// Attribution Screener + P/D Screener are tabs of the Valuation Screener (docs/valuation-pairs-consolidation-plan.md X4)
const ValuationScreener = lazy(() => import("@/pages/ValuationScreener"));
const Correlation = lazy(() => import("@/pages/Correlation"));
const ValuationRerateResidence = lazy(() => import("@/pages/ValuationRerateResidence"));
const Heatmap = lazy(() => import("@/pages/Heatmap"));
const EventLab = lazy(() => import("@/pages/eventlab/EventLab"));
const Sentiment = lazy(() => import("@/pages/Sentiment"));
const Screener = lazy(() => import("@/pages/Screener"));
// /research hosts every screener + optimizer; /screeners, /optimizers and
// /pd-screener are alias entrances (docs/screeners-optimizers-merge-plan.md).
const Research = lazy(() => import("@/pages/Research"));
const researchVerbOf = (v?: string) => (v === "screen" || v === "optimize" || v === "evaluate" ? v : undefined);
const GapAnalysis = lazy(() => import("@/pages/GapAnalysis"));
const FibScreener = lazy(() => import("@/pages/FibScreener"));
const TrendTemplate = lazy(() => import("@/pages/TrendTemplate"));
const RankMatrix = lazy(() => import("@/pages/RankMatrix"));
const LiquidityCapacity = lazy(() => import("@/pages/LiquidityCapacity"));
const ZScoreOptimizer = lazy(() => import("@/pages/ZScoreOptimizer"));
const PairOptimizer = lazy(() => import("@/pages/PairOptimizer"));
const MomentumOptimizer = lazy(() => import("@/pages/MomentumOptimizer"));
const RSIRegimeOptimizer = lazy(() => import("@/pages/RSIRegimeOptimizer"));
const ComboOptimizer = lazy(() => import("@/pages/ComboOptimizer"));
const ROCOptimizer = lazy(() => import("@/pages/ROCOptimizer"));
const MACrossoverOptimizer = lazy(() => import("@/pages/MACrossoverOptimizer"));
const Oscillators = lazy(() => import("@/pages/Oscillators"));
const RangeOptimizer = lazy(() => import("@/pages/RangeOptimizer"));
const HarsiOptimizer = lazy(() => import("@/pages/HarsiOptimizer"));
const SlowStochOptimizer = lazy(() => import("@/pages/SlowStochOptimizer"));
const DualMAOptimizer = lazy(() => import("@/pages/DualMAOptimizer"));
const TVAOptimizer = lazy(() => import("@/pages/TVAOptimizer"));
const LevelsAndTrendlines = lazy(() => import("@/pages/LevelsAndTrendlines"));
const AutoTrendlineBacktest = lazy(() => import("@/pages/AutoTrendlineBacktest"));
// Attribution + Premium / Discount are lenses of the Valuation Workbench (docs/valuation-pairs-consolidation-plan.md X3)
const ValuationWorkbench = lazy(() => import("@/pages/ValuationWorkbench"));
const Setups = lazy(() => import("@/pages/Setups"));
const PatternScreener = lazy(() => import("@/pages/PatternScreener"));
const UniversalScreener = lazy(() => import("@/pages/UniversalScreener"));
const MaSlope = lazy(() => import("@/pages/MaSlope"));
const DataExplorer = lazy(() => import("@/pages/DataExplorer"));
const PCA = lazy(() => import("@/pages/PCA"));
const Walls = lazy(() => import("@/pages/Walls"));

// The stock alert app's pages (docs/stock-alerts-merge-plan.md).
const StockAlertsSection = lazy(() => import("@/stock-alerts/shell/StockAlertsSection"));
// App-wide: the inbox live provider + toasts, and the unread badge on the nav entry.
const StockAlertsLive = lazy(() => import("@/stock-alerts/shell/StockAlertsLive"));
const InboxPopout = lazy(() => import("@/stock-alerts/shell/InboxPopout"));
// The Stock Alerts phone app (docs/phone-app-plan.md).
const PhoneApp = lazy(() => import("@/stock-alerts/shell/PhoneApp"));
const StockAlertsNavBadge = lazy(() => import("@/stock-alerts/shell/StockAlertsNavBadge"));
const WallPage = lazy(() => import("@/pages/WallPage"));
const WallOverview = lazy(() => import("@/pages/WallOverview"));
const NotFound = lazy(() => import("@/pages/not-found"));

// ─── Upload status banner ─────────────────────────────────────────────────────

function UploadStatus() {
  return (
    <>
      <FundamentalsUploadStatus />
      <MarketUploadStatus />
    </>
  );
}

// Background fundamentals upload (independent of the market-data job) — its
// own chip, so a running upload stays visible after Data Management closes.
function FundamentalsUploadStatus() {
  const { fundamentalsJob, dismissFundamentalsJob } = useUpload();
  if (!fundamentalsJob) return null;
  const j = fundamentalsJob;
    if (j.status === "complete") {
      return (
        <div className="flex items-center gap-2 px-3 py-1 rounded bg-green-500/15 text-green-800 dark:text-green-400 text-xs font-medium mr-2 animate-in fade-in" data-testid="fund-upload-status" data-status="complete">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Fundamentals: {j.tickers.length} name{j.tickers.length === 1 ? "" : "s"} from {j.results.filter((r) => r.status === "ok").length}/{j.batchTotal} workbook{j.batchTotal === 1 ? "" : "s"}</span>
          <button onClick={dismissFundamentalsJob} className="ml-1 hover:text-green-200" data-testid="dismiss-fund-upload"><X className="w-3 h-3" /></button>
        </div>
      );
    }
    if (j.status === "error") {
      const reason = (j.error || "").trim() || "No details from the server.";
      return (
        <div className="flex items-center gap-2 px-3 py-1 rounded bg-red-500/15 text-red-400 text-xs font-medium mr-2 animate-in fade-in min-w-0" data-testid="fund-upload-status" data-status="error">
          <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
          <Popover>
            <PopoverTrigger asChild>
              <button className="truncate max-w-[480px] text-left hover:underline" title="Show full error">Fundamentals upload failed: {reason.split("\n")[0]}</button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[520px] text-xs">
              <div className="font-semibold mb-1">Fundamentals upload failed</div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground max-h-72 overflow-auto select-text">{reason}</pre>
            </PopoverContent>
          </Popover>
          <button onClick={dismissFundamentalsJob} className="ml-1 hover:text-red-200 flex-shrink-0" data-testid="dismiss-fund-upload"><X className="w-3 h-3" /></button>
        </div>
      );
    }
    const n = j.batchTotal > 1 ? `${j.current}/${j.batchTotal}: ` : "";
    const label = j.status === "uploading" ? `Sending fundamentals ${n}${j.currentWorkbook ?? ""}…`
      : j.status === "parsing" ? `Parsing fundamentals ${n}${j.currentWorkbook ?? ""}…`
      : j.status === "waiting" ? "Fundamentals: waiting for the market upload…"
      : j.currentWorkbook ? `Applying fundamentals ${n}${j.currentWorkbook}…` : "Projecting fundamentals…";
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded bg-primary/10 text-primary text-xs font-medium mr-2 min-w-[180px]" data-testid="fund-upload-status" data-status={j.status}>
        <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
        <span className="truncate">{label}</span>
      </div>
    );
}

function MarketUploadStatus() {
  const { activeJob, dismissJob, mergePreviewResult } = useUpload();

  // Show merge-preview-ready banner (even after activeJob is dismissed)
  if (mergePreviewResult && (!activeJob || activeJob.status === "complete")) {
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded bg-amber-500/15 text-amber-800 dark:text-amber-400 text-xs font-medium mr-2 animate-in fade-in">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Merge preview ready — open Data Management</span>
        {activeJob && (
          <button onClick={dismissJob} className="ml-1 hover:text-amber-200" data-testid="dismiss-upload">
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  }

  if (!activeJob) return null;

  const { status, progress, result, error, workbookName } = activeJob;

  if (status === "complete") {
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded bg-green-500/15 text-green-800 dark:text-green-400 text-xs font-medium mr-2 animate-in fade-in">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>{result?.tickers} tickers loaded</span>
        <button onClick={dismissJob} className="ml-1 hover:text-green-200" data-testid="dismiss-upload">
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }

  if (status === "error") {
    const reason = (error || "").trim() || "No details from the server.";
    const firstLine = reason.split("\n")[0];
    return (
      <div className="flex items-center gap-2 px-3 py-1 rounded bg-red-500/15 text-red-400 text-xs font-medium mr-2 animate-in fade-in min-w-0">
        <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
        {/* Reason inline (first line, truncated); click for the full message. */}
        <Popover>
          <PopoverTrigger asChild>
            <button className="truncate max-w-[480px] text-left hover:underline" title="Show full error" data-testid="upload-error-reason">
              Upload failed: {firstLine}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[520px] text-xs" data-testid="upload-error-detail">
            <div className="font-semibold mb-1">Upload failed{workbookName ? ` — ${workbookName}` : ""}</div>
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground max-h-72 overflow-auto select-text">{reason}</pre>
          </PopoverContent>
        </Popover>
        <button onClick={dismissJob} className="ml-1 hover:text-red-200 flex-shrink-0" data-testid="dismiss-upload-error">
          <X className="w-3 h-3" />
        </button>
      </div>
    );
  }

  // Active: uploading / parsing / writing
  const pct = progress && progress.total > 0
    ? Math.round((progress.current / progress.total) * 100)
    : 0;
  const label = status === "uploading"
    ? `Uploading ${workbookName}...`
    : status === "writing"
    ? "Finalizing..."
    : progress && progress.total > 0
    ? `Parsing ${progress.current}/${progress.total}: ${progress.ticker}`
    : `Parsing ${workbookName}...`;

  return (
    <div className="flex items-center gap-2 px-3 py-1 rounded bg-primary/10 text-primary text-xs font-medium mr-2 min-w-[180px]">
      <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
      <div className="flex flex-col gap-0.5 flex-1 min-w-0">
        <span className="truncate">{label}</span>
        {pct > 0 && (
          <div className="w-full h-1 bg-primary/20 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// ─── NavBar ───────────────────────────────────────────────────────────────────

type NavLink = {
  path: string;
  label: string;
  icon: any;
  universeControlled?: boolean;
  group?: { path: string; label: string; icon: any }[];
};

function NavBar() {
  const [location] = useLocation();
  // Which dropdown group (by its synthetic path key) is currently open
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  // Fixed-position coordinates for the open dropdown portal
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Close the open dropdown on outside click
  useEffect(() => {
    if (!openGroup) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("[data-nav-dropdown]") || t.closest("[data-nav-dropdown-portal]")) return;
      setOpenGroup(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [openGroup]);

  // Position the open dropdown portal under its trigger; keep it tracking scroll/resize
  useEffect(() => {
    if (!openGroup) {
      setMenuPos(null);
      return;
    }
    const place = () => {
      const el = triggerRefs.current[openGroup];
      if (!el) return;
      const r = el.getBoundingClientRect();
      // Keep the menu on screen when its tab sits near the right edge.
      setMenuPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - 200)), top: r.bottom });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [openGroup]);

  const links: NavLink[] = [
    { path: "/", label: "Charts", icon: BarChart3 },
    { path: "/walls", label: "Walls", icon: Grid3X3 },
    // Universe hosts Workbook · Global · Baskets · Basket Performance (/global-universe, /baskets, /basket-performance alias to its tabs)
    { path: "/universe", label: "Universe", icon: Globe },
    {
      path: "__cross_section_group",
      label: "Cross-Section",
      icon: ListOrdered,
      universeControlled: true,
      group: [
        { path: "/ranking", label: "Ranking", icon: ListOrdered },
        { path: "/weekly-ranks", label: "Weekly Ranks", icon: Trophy },
        { path: "/daily-ranks", label: "Daily Ranks", icon: ListOrdered },
        { path: "/book", label: "Long/Short Book", icon: Briefcase },
        { path: "/rank-matrix", label: "Rank Matrix", icon: Grid3X3 },
        { path: "/scatter", label: "XY Scatter", icon: ScatterChart },
        { path: "/correlation", label: "Correlation", icon: Link2 },
        { path: "/heatmap", label: "Heatmap", icon: Grid3X3 },
        { path: "/pca", label: "PCA", icon: ScatterChart },
        // ADV buckets per name (was palette-only — nav review 2026-10-30)
        { path: "/liquidity-capacity", label: "Liquidity Capacity", icon: BarChart2 },
      ],
    },
    {
      path: "__pairs_group",
      label: "Pairs",
      icon: ArrowRightLeft,
      universeControlled: true,
      group: [
        { path: "/pairs", label: "Compare", icon: ArrowRightLeft },
        // Ratios is Pair Rank's "Ratios" tab now (docs/valuation-pairs-consolidation-plan.md X6); /pair-ratios aliases there.
        // The judged all-pairs scan belongs with the other pair tools (was under Cross-Section).
        { path: "/pair-rank", label: "Pair Rank", icon: Trophy },
      ],
    },
    {
      path: "__macro_group",
      label: "Macro",
      icon: TrendingUp,
      group: [
        { path: "/macro", label: "Dashboard", icon: TrendingUp },
        { path: "/rates-forward", label: "Rates Forward", icon: TrendingUp },
        // Sensitivity hosts Sensitivity · Yield Corr (/yield-correlation aliases to its tab)
        { path: "/macro-sensitivity", label: "Sensitivity", icon: Gauge },
        { path: "/regime", label: "Regime", icon: Layers },
      ],
    },
    {
      path: "__valuation_group",
      label: "Valuation",
      icon: Gauge,
      universeControlled: true,
      group: [
        { path: "/valuation-workbench", label: "Valuation Workbench", icon: Activity },
        { path: "/val-rerate", label: "Re-Rate + Residence", icon: Percent },
        { path: "/valuation-screener", label: "Valuation Screener", icon: Activity },
      ],
    },
    { path: "/event-lab", label: "Event Lab", icon: Activity, universeControlled: true },
    { path: "/market-hours", label: "Market Hours", icon: Clock },
    { path: "/sentiment", label: "Sentiment", icon: Target, universeControlled: true },
    // Screeners + Optimizers merged into one hub (aliases /screeners, /optimizers, /pd-screener stay routable).
    { path: "/research", label: "Research", icon: FlaskConical, universeControlled: true },
    { path: "/setups", label: "Setups", icon: Layers },
    { path: "/stock-alerts", label: "Stock Alerts", icon: BellRing },
    { path: "/data", label: "Data", icon: Table2 },
  ];

  return (
    <nav className="flex items-center bg-card border-b border-border flex-shrink-0 min-h-[2.25rem]">
      <div className="flex items-center gap-1.5 px-2 flex-shrink-0">
        <BarChart3 className="w-4 h-4 text-primary" />
        <span className="text-xs font-bold tracking-tight text-foreground whitespace-nowrap">Project K</span>
      </div>
      {/* Tabs wrap onto a second row when the window is narrow, instead of
          scrolling sideways and hiding the last tabs (docs/fit-to-window-plan.md). */}
      <div className="flex-1 min-w-0 py-1" data-testid="nav-tabs">
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 px-1">
          {links.map(({ path, label, icon: Icon, universeControlled, group }) => {
            const isUniverse = path === "/universe";
            if (group) {
              const groupActive = group.some((g) => navActive(location, g.path));
              const isOpen = openGroup === path;
              return (
                <div key={path} className="relative" data-nav-dropdown>
                  <button
                    ref={(el) => {
                      triggerRefs.current[path] = el;
                    }}
                    onClick={() => setOpenGroup(isOpen ? null : path)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-none text-xs font-medium transition-colors whitespace-nowrap border-b-2 ${
                      groupActive
                        ? "border-amber-500 text-amber-200 bg-amber-500/5"
                        : universeControlled
                          ? "border-transparent text-muted-foreground dark:text-red-400/85 hover:text-foreground hover:bg-accent"
                          : "border-transparent text-muted-foreground hover:text-foreground hover:bg-accent"
                    }`}
                    data-testid={`nav-${label.toLowerCase().replace(" ", "-")}`}
                    data-active={groupActive ? "true" : undefined}
                  >
                    <Icon className="w-3 h-3" />
                    {label}
                    {universeControlled && (
                      <span className="w-1 h-1 rounded-full bg-red-500 -mt-1.5 -ml-0.5" />
                    )}
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {isOpen &&
                    menuPos &&
                    createPortal(
                      <div
                        data-nav-dropdown-portal
                        style={{ position: "fixed", left: menuPos.left, top: menuPos.top + 2 }}
                        className="z-[1000] bg-card border border-border rounded shadow-lg min-w-[160px] py-1"
                      >
                        {group.map((g) => {
                          const itemActive = navActive(location, g.path);
                          const GIcon = g.icon;
                          return (
                            <Link key={g.path} href={g.path}>
                              <button
                                onClick={() => setOpenGroup(null)}
                                className={`flex items-center gap-2 w-full px-3 py-1.5 text-xs font-medium text-left transition-colors ${
                                  itemActive
                                    ? "bg-amber-500/10 text-amber-200"
                                    : "text-foreground hover:bg-accent"
                                }`}
                                data-testid={`nav-dropdown-${g.label.toLowerCase().replace(" ", "-")}`}
                              >
                                <GIcon className="w-3 h-3" />
                                {g.label}
                              </button>
                            </Link>
                          );
                        })}
                      </div>,
                      document.body
                    )}
                </div>
              );
            }
            const isActive = navActive(location, path);
            const active = path === "/" ? location === "/" : isActive;
            return (
              <Link key={path} href={path}>
                <button
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-none text-xs font-medium transition-colors whitespace-nowrap border-b-2 ${
                    active
                      ? isUniverse
                        ? "border-red-500 text-red-300 bg-red-500/10"
                        : "border-amber-500 text-amber-200 bg-amber-500/5"
                      : isUniverse
                        ? "border-transparent text-red-400 dark:text-red-400/85 hover:text-red-300 hover:bg-red-500/5"
                        : universeControlled
                          ? "border-transparent text-muted-foreground dark:text-red-400/85 hover:text-foreground hover:bg-accent"
                          : "border-transparent text-muted-foreground hover:text-foreground hover:bg-accent"
                  }`}
                  data-testid={`nav-${label.toLowerCase().replace(" ", "-")}`}
                  data-active={active ? "true" : undefined}
                >
                  <Icon className="w-3 h-3" />
                  {label}
                  {path === "/stock-alerts" && (
                    <Suspense fallback={null}>
                      <StockAlertsNavBadge />
                    </Suspense>
                  )}
                  {universeControlled && (
                    <span className="w-1 h-1 rounded-full bg-red-500 -mt-1.5 -ml-0.5" />
                  )}
                </button>
              </Link>
            );
          })}
        </div>
      </div>
      <div className="flex items-center flex-shrink-0 pr-2">
        {/* Bloomberg / FactSet dataset (docs/data-source-modes-plan.md) */}
        <DataModeSwitch />
        {/* Save / load the whole app from any page (not just Charts). */}
        {/* The zone every time is shown in (docs/time-zone-plan.md §12) */}
        <TimeZonePicker variant="nav" />
        {/* Dark / Light / System (docs/light-mode-plan.md) */}
        <ThemeToggle />

        <WorkspaceManager compact />
        <UploadStatus />
        <DataManager />
        {/* Sign out, when the site login is on (server/auth.ts) */}
        <LogoutButton />
      </div>
    </nav>
  );
}

// ─── Status bar ───────────────────────────────────────────────────────────────
// Faithful reconstruction of the production status bar (RHe in the bundle).
// Renders market status, autosave, quotes, universe count, env, and a cmd-k entry.

const MARKET_LABEL: Record<string, string> = {
  REGULAR: "OPEN",
  PRE: "PRE",
  POST: "POST",
  CLOSED: "CLOSED",
  UNKNOWN: "—",
};
const MARKET_DOT: Record<string, string> = {
  REGULAR: "bg-green-500",
  PRE: "bg-amber-500",
  POST: "bg-amber-500",
  CLOSED: "bg-red-500/80",
  UNKNOWN: "bg-muted-foreground/40",
};
const MARKET_TEXT: Record<string, string> = {
  REGULAR: "text-green-400",
  PRE: "text-amber-400",
  POST: "text-amber-400",
  CLOSED: "text-red-400 dark:text-red-400/90",
  UNKNOWN: "text-muted-foreground",
};

function formatAgo(ts: number | null): string {
  if (!ts) return "—";
  const e = Math.max(0, Date.now() - ts);
  return e < 5e3
    ? "just now"
    : e < 6e4
    ? `${Math.floor(e / 1e3)}s ago`
    : e < 36e5
    ? `${Math.floor(e / 6e4)}m ago`
    : `${Math.floor(e / 36e5)}h ago`;
}

function StatusDivider() {
  return <span className="h-3 w-px bg-border" />;
}

function StatusBar({ onOpenPalette }: { onOpenPalette?: () => void }) {
  // Re-render every 10s so relative "ago" timestamps stay fresh (LHe in bundle)
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1e4);
    return () => clearInterval(id);
  }, []);

  // Universe filter counts come from the live UniverseContext.
  const { filteredCount, totalCount, isFiltered, universeBasketName } = useUniverse();

  // Market state / autosave / quote-poll data sources are not present in this
  // reconstruction; render sensible static/empty states (never crash).
  const marketState = "UNKNOWN";
  const autosaveState = "idle" as "saving" | "error" | "saved" | "idle";
  const lastSavedAt: number | null = null;
  const lastQuoteFetchedAt: number | null = null;
  const isDeployed = API_BASE !== "";

  const saveLabel =
    autosaveState === "saving"
      ? "saving…"
      : autosaveState === "error"
      ? "save error"
      : autosaveState === "saved" && lastSavedAt
      ? `saved ${formatAgo(lastSavedAt)}`
      : "idle";
  const saveClass =
    autosaveState === "saving"
      ? "text-amber-400"
      : autosaveState === "error"
      ? "text-red-400"
      : autosaveState === "saved"
      ? "text-muted-foreground"
      : "text-muted-foreground dark:text-muted-foreground/85";

  return (
    <div
      className="flex items-center gap-4 px-3 h-6 bg-card border-t border-border text-[10px] font-mono text-muted-foreground select-none flex-shrink-0"
      data-testid="status-bar"
    >
      <div className="flex items-center gap-1.5" data-testid="status-market">
        <span className={`w-1.5 h-1.5 rounded-full ${MARKET_DOT[marketState]}`} />
        <span className={`uppercase tracking-wider ${MARKET_TEXT[marketState]}`}>
          MKT {MARKET_LABEL[marketState]}
        </span>
      </div>
      <StatusDivider />
      <div className="flex items-center gap-1.5" data-testid="status-autosave">
        <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">SAVE</span>
        <span className={saveClass}>{saveLabel}</span>
      </div>
      <StatusDivider />
      <div className="flex items-center gap-1.5" data-testid="status-quotes">
        <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">QTE</span>
        <span className="text-muted-foreground">
          {lastQuoteFetchedAt ? formatAgo(lastQuoteFetchedAt) : "—"}
        </span>
      </div>
      <StatusDivider />
      <div className="flex items-center gap-1.5" data-testid="status-universe">
        <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">UNI</span>
        <span className={isFiltered ? "text-amber-400" : "text-muted-foreground"}>
          {filteredCount}
          <span className="text-muted-foreground dark:text-muted-foreground/85">/{totalCount}</span>
        </span>
        {universeBasketName && (
          <span
            className="px-1 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-400 truncate max-w-[140px]"
            title={`Universe restricted to basket "${universeBasketName}" — change it on the Universe tab`}
            data-testid="status-universe-basket"
          >
            🧺 {universeBasketName}
          </span>
        )}
      </div>
      <div className="flex-1" />
      <div className="flex items-center gap-1.5" data-testid="status-env">
        <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">ENV</span>
        <span className={isDeployed ? "text-amber-400" : "text-muted-foreground"}>
          {isDeployed ? "DEPLOYED" : "LOCAL"}
        </span>
      </div>
      <StatusDivider />
      <button
        onClick={onOpenPalette}
        className="flex items-center gap-1 hover:text-foreground transition-colors"
        data-testid="status-cmdk"
      >
        <span className="text-muted-foreground dark:text-muted-foreground/85 uppercase tracking-wider">CMD</span>
        <span className="border border-border rounded px-1 text-[9px]">⌘K</span>
      </button>
    </div>
  );
}

// Alias routes that should light up a nav entry (the consolidated tabs keep
// their old routes as entrances): entry path → the routes that land on it.
const NAV_ALIASES: Record<string, string[]> = {
  "/universe": ["/global-universe", "/baskets", "/basket-performance"],
  "/pair-rank": ["/pair-ratios"],
  "/valuation-workbench": ["/attribution", "/premium-discount"],
  "/val-rerate": ["/valuation", "/distributions", "/val-residence"],
  "/valuation-screener": ["/attribution-screener", "/pd-screener"],
  "/event-lab": ["/earnings-calendar", "/performance", "/price-action", "/sigma-move", "/earnings-reaction", "/guidance-walk", "/fundamental-drivers"],
  "/macro-sensitivity": ["/yield-correlation"],
};
// Whole path segments only: "/valuation" (a Re-Rate alias) must not light up on
// "/valuation-workbench", nor "/macro" on "/macro-sensitivity".
const underPath = (loc: string, p: string): boolean => loc === p || loc.startsWith(p + "/");
const navActive = (loc: string, path: string): boolean =>
  loc === path || (path !== "/" && underPath(loc, path)) || (NAV_ALIASES[path] ?? []).some((a) => underPath(loc, a));

// ─── Command-palette / shortcuts orchestration ─────────────────────────────────
// Digit (1-9) navigation targets (bundle JYe).
const NUM_NAV = [
  "/",
  "/universe",
  "/ranking",
  "/scatter",
  "/pairs",
  "/macro",
  "/correlation",
  "/performance",
  "/sigma-move",
];

// Command-palette page list (bundle ZYe).
const PAGES = [
  { path: "/", label: "Charts" },
  { path: "/walls", label: "Walls" },

  ...SECTION_PALETTE_PAGES,
  { path: "/universe", label: "Universe" },
  { path: "/ranking", label: "Ranking" },
  { path: "/weekly-ranks", label: "Weekly Ranks" },
  { path: "/daily-ranks", label: "Daily Ranks" },
  { path: "/book", label: "Long/Short Book (my longs, shorts, correlated names)" },
  { path: "/rank-matrix", label: "Rank Matrix (every ranking side by side)" },
  { path: "/pair-rank", label: "Pair Rank" },
  { path: "/scatter", label: "XY Scatter" },
  { path: "/pairs", label: "Pairs" },
  { path: "/pair-screener", label: "Pair Screener (Stock Screener mode)" },
  { path: "/macro", label: "Macro" },
  { path: "/regime", label: "Regime" },
  { path: "/correlation", label: "Correlation" },
  { path: "/performance", label: "Performance" },
  { path: "/event-lab", label: "Event Lab" },
  { path: "/earnings-calendar", label: "Earnings Calendar (Event Lab tab)" },
  { path: "/market-hours", label: "Market Hours" },
  { path: "/sentiment", label: "Sentiment" },
  { path: "/short-interest", label: "Short Interest" },
  { path: "/pair-ratios", label: "Pair Ratios (Pair Rank tab)" },
  { path: "/screeners", label: "All Screeners" },
  { path: "/universal-screener", label: "Universal Hit-Rate Screener" },
  { path: "/scanner", label: "Reversion Scanner (was Scanner)" },
  { path: "/gap-analysis", label: "Gap Analysis" },
  { path: "/gap-fill", label: "Gap Fill (Gap Analysis › Open gaps)" },
  { path: "/fib-analysis", label: "Fibonacci Analysis" },
  { path: "/trend-template", label: "Trend Template (Minervini)" },
  { path: "/liquidity-capacity", label: "Liquidity Capacity" },
  { path: "/screener", label: "Screener" },
  { path: "/ratings", label: "Ratings" },
  { path: "/optimizers", label: "All Optimizers" },
  { path: "/z-optimizer", label: "Z Optimizer" },
  { path: "/pair-optimizer", label: "Pair Opt" },
  { path: "/momentum", label: "Momentum" },
  { path: "/ma-crossover", label: "MA Crossover" },
  { path: "/roc-optimizer", label: "ROC Optimizer" },
  { path: "/combo-optimizer", label: "Combo Optimizer" },
  { path: "/rsi-regime", label: "RSI Regime" },
  { path: "/oscillators", label: "Oscillators" },
  { path: "/range-optimizer", label: "Range Optimizer" },
  { path: "/harsi-optimizer", label: "HARSI Optimizer" },
  { path: "/slow-stoch-optimizer", label: "Slow Stoch Optimizer" },
  { path: "/dual-ma-optimizer", label: "DualMA Optimizer" },
  { path: "/tva-optimizer", label: "TVA Optimizer" },
  { path: "/pca", label: "PCA" },
  { path: "/levels", label: "Levels & Trendlines" },
  { path: "/auto-trendline-backtest", label: "Fractal Trendline Backtest" },
  { path: "/price-action", label: "Price Action" },
  { path: "/sigma-move", label: "Sigma Snapshot" },
  { path: "/earnings-reaction", label: "Earnings Reaction" },
  { path: "/guidance-walk", label: "Guidance Walk" },
  { path: "/fundamental-drivers", label: "Fundamental Drivers" },
  { path: "/valuation-workbench", label: "Valuation Workbench" },
  { path: "/attribution", label: "Attribution (Workbench lens)" },
  { path: "/valuation-screener", label: "Valuation Screener" },
  { path: "/attribution-screener", label: "Attribution Screener (Valuation Screener tab)" },
  { path: "/premium-discount", label: "Premium / Discount (Workbench lens)" },
  { path: "/pd-screener", label: "P/D Screener (Valuation Screener tab)" },
  { path: "/pattern-screener", label: "Pattern Screener" },
  { path: "/val-rerate", label: "Valuation Re-Rate + Residence" },
  { path: "/setups", label: "Setups" },
  { path: "/similar-setups", label: "Similar Setups" },
  { path: "/mtf-setups", label: "MTF Setups" },
  { path: "/analogs", label: "Analogs" },
  { path: "/ma-slope", label: "MA Slope Inflections" },
  { path: "/setups-screener", label: "Setups Screener" },
  { path: "/rates-forward", label: "Rates Forward" },
  { path: "/yield-correlation", label: "Yield Corr (Sensitivity tab)" },
  { path: "/macro-sensitivity", label: "Macro Sensitivity" },
  { path: "/baskets", label: "Baskets (Universe tab)" },
  { path: "/basket-performance", label: "Basket Performance (Universe tab)" },
  { path: "/global-universe", label: "Global Universe (Universe tab)" },
  { path: "/data", label: "Data" },
];

// ─── App shell ──────────────────────────────────────────────────────────────────
// Inner shell (bundle QYe): holds palette/help state + the global keydown
// orchestration. Lives inside <Router> so wouter's location hook is available.

function AppShell() {
  const [, setLocation] = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    const isEditable = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return !!(
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
      );
    };
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (event.key === "Escape") {
        if (paletteOpen) setPaletteOpen(false);
        if (helpOpen) setHelpOpen(false);
        return;
      }
      // A page that handles its own key (the Stock Alerts inbox's "?") calls
      // preventDefault, so it doesn't open both dialogs.
      if (!isEditable(event.target) && !event.defaultPrevented) {
        if (event.key === "?") {
          event.preventDefault();
          setHelpOpen((o) => !o);
          return;
        }
        if (/^[1-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !isKiosk) {
          const idx = parseInt(event.key, 10) - 1;
          const path = NUM_NAV[idx];
          if (path) {
            event.preventDefault();
            setLocation(path);
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [setLocation, paletteOpen, helpOpen]);

  return (
    <>
      <div className="flex flex-col h-screen">
        {!isKiosk && <NavBar />}
        {!isKiosk && <EmptyDataModeBanner />}
        {!isKiosk && <StaleDataBanner />}
        {/* Walls too: a wall's indicators need the engine as much as a chart's. */}
        <EngineOffBanner />
        <div className="flex-1 overflow-hidden">
          <ErrorBoundary>
          <Suspense fallback={<div className="flex items-center justify-center h-full gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" />Loading page…</div>}>
          <Switch>
              <Route path="/" component={Dashboard} />
              <Route path="/universe">{() => <UniverseHub />}</Route>
              <Route path="/global-universe">{() => <UniverseHub initialFamily="global" />}</Route>
              <Route path="/baskets">{() => <UniverseHub initialFamily="baskets" />}</Route>
              <Route path="/basket-performance">{() => <UniverseHub initialFamily="performance" />}</Route>
              <Route path="/ranking">{() => <Ranking />}</Route>
              {/* Factor Backtest, Relative Strength Engine and Ridge Ranker were folded
                  into Ranking › Validate (docs/ranking-validate-consolidation-plan.md);
                  their routes land there so bookmarks and palette history keep working. */}
              <Route path="/factor-backtest">{() => <Ranking initialTab="validate" />}</Route>
              <Route path="/relative-strength">{() => <Ranking initialTab="validate" />}</Route>
              <Route path="/ranker">{() => <Ranking initialTab="validate" />}</Route>
              <Route path="/weekly-ranks" component={WeeklyRanks} />
              <Route path="/daily-ranks" component={DailyRanks} />
              <Route path="/book" component={Book} />
              <Route path="/market-hours">{() => <HoursPage initial="market" />}</Route>
              <Route path="/pair-rank">{() => <PairRank />}</Route>
              <Route path="/walls" component={Walls} />
              {/* Screen Alerts is the Stock Alerts section's Nightly Screens now. */}
              <Route path="/alerts">{() => <Redirect to="/stock-alerts/alerts/screens" replace />}</Route>
              <Route path="/wall/:wallId/overview" component={WallOverview} />
              <Route path="/wall/:wallId/:page" component={WallPage} />
              <Route path="/scatter" component={Scatter} />
              <Route path="/pairs" component={Pairs} />
              <Route path="/pair-ratios">{() => <PairRank initialTab="ratios" />}</Route>
              {/* Pair Screener is the Stock Screener's Cointegration mode now (plan §21) */}
              <Route path="/pair-screener">{() => <Screener initialMode="coint" />}</Route>
              <Route path="/scanner" component={Scanner} />
              <Route path="/macro" component={Macro} />
              <Route path="/regime" component={MacroRegime} />
              <Route path="/rates-forward" component={RatesForward} />
              <Route path="/yield-correlation">{() => <SensitivityHub initialFamily="yields" />}</Route>
              <Route path="/macro-sensitivity">{() => <SensitivityHub />}</Route>
              <Route path="/correlation" component={Correlation} />
              {/* Valuation is Re-Rate's "Level" view now (docs/valuation-pairs-consolidation-plan.md X1);
                  the old route opens Re-Rate on that template. */}
              <Route path="/valuation">{() => <ValuationRerateResidence initialTemplate="valuation" />}</Route>
              {/* Premium / Discount is a lens of the Valuation Workbench now (docs/valuation-pairs-consolidation-plan.md X3) */}
              <Route path="/premium-discount">{() => <ValuationWorkbench initialLens="pd" />}</Route>
              {/* P/D Screener is the Premium ÷ Discount tab of the Valuation Screener (X4) */}
              <Route path="/pd-screener">{() => <ValuationScreener initialTab="pd" />}</Route>
              {/* Distributions is Re-Rate's View control now (docs/valuation-pairs-consolidation-plan.md X2);
                  the old route opens Re-Rate on the Small-multiples view. */}
              <Route path="/distributions">{() => <ValuationRerateResidence initialTemplate="distributions" />}</Route>
              <Route path="/val-rerate">{() => <ValuationRerateResidence />}</Route>
              {/* Old Residence bookmarks land on the merged page */}
              <Route path="/val-residence">{() => <ValuationRerateResidence />}</Route>
              {/* Dividend Spread is a metric now (Dividend Yield − 10Y / 2Y Treasury,
                  docs/dividend-spread-embed-plan.md); the old route opens Ranking on that template. */}
              <Route path="/spread">{() => <Ranking initialTemplate="Dividend Spread" />}</Route>
              <Route path="/heatmap" component={Heatmap} />
              {/* Event Lab + aliases for the three retired tabs (bookmarks,
                  NUM_NAV digits, and palette entries keep working). */}
              <Route path="/event-lab">{() => <EventLab />}</Route>
              <Route path="/performance">{() => <EventLab initialFamily="performance" />}</Route>
              {/* Earnings Calendar is an Event Lab family now (docs/valuation-pairs-consolidation-plan.md X8) */}
              <Route path="/earnings-calendar">{() => <EventLab initialFamily="calendar" />}</Route>
              <Route path="/sentiment">{() => <Sentiment />}</Route>
              <Route path="/short-interest">{() => <Sentiment initialFamily="si" />}</Route>
              <Route path="/research">{() => <Research />}</Route>
              {/* Family links (Phase 2): /research/ma, /research/oscillators/optimize. Verb is a
                  path segment, not ?verb= — the hash router keeps a query inside the path. */}
              <Route path="/research/:family/:verb">{(p: any) => <Research initialFamily={p.family} initialVerb={researchVerbOf(p.verb)} />}</Route>
              <Route path="/research/:family">{(p: any) => <Research initialFamily={p.family} />}</Route>
              <Route path="/screeners">{() => <Research initialVerb="screen" pageTestId="all-screeners-page" />}</Route>
              <Route path="/universal-screener" component={UniversalScreener} />
              <Route path="/ma-slope" component={MaSlope} />
              <Route path="/gap-analysis">{() => <GapAnalysis />}</Route>
              <Route path="/gap-fill">{() => <GapAnalysis initialTab="open" />}</Route>
              <Route path="/fib-analysis" component={FibScreener} />
              <Route path="/trend-template" component={TrendTemplate} />
              <Route path="/rank-matrix" component={RankMatrix} />
              <Route path="/liquidity-capacity" component={LiquidityCapacity} />
              <Route path="/screener">{() => <Screener />}</Route>
              <Route path="/ratings">{() => <Sentiment initialFamily="ratings" />}</Route>
              <Route path="/setups-screener">{() => <Setups initialFamily="screener" />}</Route>
              <Route path="/pattern-screener" component={PatternScreener} />
              <Route path="/optimizers">{() => <Research initialVerb="optimize" pageTestId="all-optimizers-page" />}</Route>
              <Route path="/z-optimizer" component={ZScoreOptimizer} />
              <Route path="/pair-optimizer" component={PairOptimizer} />
              <Route path="/momentum" component={MomentumOptimizer} />
              <Route path="/ma-crossover" component={MACrossoverOptimizer} />
              <Route path="/rsi-regime" component={RSIRegimeOptimizer} />
              <Route path="/combo-optimizer" component={ComboOptimizer} />
              <Route path="/roc-optimizer" component={ROCOptimizer} />
              <Route path="/oscillators" component={Oscillators} />
              <Route path="/range-optimizer" component={RangeOptimizer} />
              <Route path="/harsi-optimizer" component={HarsiOptimizer} />
              <Route path="/slow-stoch-optimizer" component={SlowStochOptimizer} />
              <Route path="/dual-ma-optimizer" component={DualMAOptimizer} />
              <Route path="/tva-optimizer" component={TVAOptimizer} />
              <Route path="/levels" component={LevelsAndTrendlines} />
              <Route path="/auto-trendline-backtest" component={AutoTrendlineBacktest} />
              <Route path="/price-action">{() => <EventLab initialFamily="study" />}</Route>
              <Route path="/sigma-move">{() => <EventLab initialFamily="sigma" />}</Route>
              <Route path="/earnings-reaction">{() => <EventLab initialFamily="earnings" initialTicker={new URLSearchParams(window.location.search).get("ticker") ?? undefined} />}</Route>
              <Route path="/guidance-walk">{() => <EventLab initialFamily="guidance" initialTicker={new URLSearchParams(window.location.search).get("ticker") ?? undefined} />}</Route>
              <Route path="/fundamental-drivers">{() => <EventLab initialFamily="drivers" initialTicker={new URLSearchParams(window.location.search).get("ticker") ?? undefined} />}</Route>
              <Route path="/valuation-workbench">{() => <ValuationWorkbench />}</Route>
              <Route path="/attribution">{() => <ValuationWorkbench initialLens="attribution" />}</Route>
              <Route path="/valuation-screener">{() => <ValuationScreener />}</Route>
              <Route path="/attribution-screener">{() => <ValuationScreener initialTab="attribution" />}</Route>
              <Route path="/setups">{() => <Setups />}</Route>
              <Route path="/similar-setups">{() => <Setups initialFamily="similar" />}</Route>
              <Route path="/mtf-setups">{() => <Setups initialFamily="mtf" />}</Route>
              <Route path="/analogs">{() => <Setups initialFamily="analogs" />}</Route>
              <Route path="/data" component={DataExplorer} />
              <Route path="/pca" component={PCA} />
              <Route path="/stock-alerts" nest component={StockAlertsSection} />
              <Route component={NotFound} />
            </Switch>
            </Suspense>
            </ErrorBoundary>
          </div>
          {!isKiosk && <StatusBar onOpenPalette={() => setPaletteOpen(true)} />}
        </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} pages={PAGES} />
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

function App() {
  // Re-render the tree on a theme switch (docs/light-mode-plan.md): colours read
  // at render (guardText, chartTheme(), canvas draws keyed on renders) update
  // without a reload. Rare user action, so one full re-render is fine.
  useResolvedTheme();
  // The Stock Alerts Inbox pop-out (docs/inbox-popout-plan.md): only the
  // Inbox. Like a kiosk window it never mounts AutoSaveManager, whose autosave
  // would write this window's state over the shared workspace.
  // The Stock Alerts phone app (docs/phone-app-plan.md): only its own shell,
  // and no AutoSaveManager either, for the same reason.
  if (isPhoneApp) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300} skipDelayDuration={500} disableHoverableContent>
          <Suspense fallback={null}>
            <PhoneApp />
          </Suspense>
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  if (isInboxPopout) {
    return (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300} skipDelayDuration={500} disableHoverableContent>
          <Suspense fallback={null}>
            <InboxPopout />
          </Suspense>
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  return (
    <QueryClientProvider client={queryClient}>
      <UploadProvider>
      <UniverseProvider>
      <WorkspaceTabProvider>
      <OptimizerPresetsProvider>
      <IndicatorColorsProvider>
      {/* Control hints (docs/control-hints-plan.md): one provider for every <Hinted>. */}
      <TooltipProvider delayDuration={300} skipDelayDuration={500} disableHoverableContent>
      {!isKiosk && <AutoSaveManager />}
      {!isKiosk && <WorkspaceWallsPrompt />}
      {!isKiosk && <AddToWallDialog />}
      <Router hook={useHashLocation}>
        <AppShell />
      </Router>
      </TooltipProvider>
      </IndicatorColorsProvider>
      </OptimizerPresetsProvider>
      </WorkspaceTabProvider>
      </UniverseProvider>
      </UploadProvider>
      <Toaster />
      {/* Not on kiosk walls: no alert toasts, sounds or unread count in the title there. */}
      {!isKiosk && (
        <Suspense fallback={null}>
          <StockAlertsLive />
        </Suspense>
      )}
    </QueryClientProvider>
  );
}

export default App;
