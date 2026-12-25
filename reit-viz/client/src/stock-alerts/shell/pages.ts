// The Stock Alerts section's pages: its sidebar, routes and command-palette
// entries. `ported: false` pages still live on the old site and their sidebar
// entry opens them there (reit-viz/docs/stock-alerts-merge-plan.md §3, §5).
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BookOpen,
  ChartNoAxesColumnIncreasing,
  CirclePlus,
  Clock,
  Compass,
  Database,
  FileChartColumn,
  Filter,
  Globe,
  Inbox,
  LayoutDashboard,
  List,
  ListChecks,
  MessageSquare,
  MoonStar,
  ScanSearch,
  Settings2,
  Tag,
  Trash2,
  TrendingUp,
} from "lucide-react";

/** The alert app's current site, which serves every page not yet ported. */
export const OLD_SITE = "https://stockalertappkovich.com";

export type SectionPage = {
  /** The alert app's own path; in viz it is #/stock-alerts<path>. */
  path: string;
  label: string;
  icon: LucideIcon;
  ported: boolean;
  /** Shows the inbox unread count (unmuted channels). */
  badge?: boolean;
};

export const SECTION_GROUPS: { label: string; pages: SectionPage[] }[] = [
  {
    label: "Alerts",
    pages: [
      { path: "/", label: "Dashboard", icon: LayoutDashboard, ported: true },
      { path: "/alerts", label: "Alerts", icon: List, ported: true },
      { path: "/alerts/add", label: "Add Alert", icon: CirclePlus, ported: true },
      // viz-owned (viz/nightly-screens): viz's own Screen Alerts page until it moved here.
      { path: "/alerts/screens", label: "Nightly Screens", icon: MoonStar, ported: true },
      { path: "/alerts/audit", label: "Alert Monitoring", icon: Activity, ported: true },
      { path: "/alerts/performance", label: "Signal Performance", icon: TrendingUp, ported: true },
      { path: "/alerts/delete", label: "Delete Alerts", icon: Trash2, ported: true },
      // viz-owned (viz/lists): the Portfolios page became Lists (plan L4); /portfolios redirects here.
      { path: "/lists", label: "Lists", icon: ListChecks, ported: true },
    ],
  },
  {
    label: "Inbox",
    pages: [
      { path: "/inbox", label: "Inbox", icon: Inbox, ported: true, badge: true },
      { path: "/inbox/channels", label: "In-App Channels", icon: Settings2, ported: true },
    ],
  },
  {
    label: "Discord",
    pages: [
      { path: "/discord", label: "Discord Channels", icon: MessageSquare, ported: true },
      { path: "/discord/custom", label: "Custom Channels", icon: Filter, ported: true },
      { path: "/discord/tickers", label: "Ticker Channels", icon: Tag, ported: true },
    ],
  },
  {
    label: "Data",
    pages: [
      { path: "/indicators", label: "Indicator Library", icon: BookOpen, ported: true },
      { path: "/scanner", label: "Scanner", icon: ScanSearch, ported: true },
      // viz-owned (viz/breadth): no old-site page.
      { path: "/breadth", label: "Breadth", icon: ChartNoAxesColumnIncreasing, ported: true },
      // viz-owned (viz/direction).
      { path: "/direction", label: "Direction Ranks", icon: Compass, ported: true },
      { path: "/price-database", label: "Price Database", icon: Database, ported: true },
      { path: "/database/stock", label: "Stock", icon: FileChartColumn, ported: true },
      { path: "/scheduler", label: "Scheduler Status", icon: Clock, ported: true },
      { path: "/exchange-hours", label: "Exchange Hours", icon: Globe, ported: true },
    ],
  },
];

/** Ported pages for viz's command palette (paths in viz's router). */
export const SECTION_PALETTE_PAGES = SECTION_GROUPS.flatMap((g) =>
  g.pages.filter((p) => p.ported).map((p) => ({ path: "/stock-alerts" + (p.path === "/" ? "" : p.path), label: `Stock Alerts › ${p.label}` })),
);
