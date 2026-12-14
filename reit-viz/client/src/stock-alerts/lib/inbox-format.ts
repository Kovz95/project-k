// Ported from stockalert/apps/ui/web/lib/inbox-format.ts (the Next UI, deleted in P8 Step 5).
// Display helpers for in-app alert cards. They mirror the Discord embed
// (discord/formatter.go, discord/conditions.go) so an alert reads the same in
// both places; change them together.

import type { InboxConditionData, InboxNotificationData, InboxScreenResultData } from "@/stock-alerts/actions/inbox-actions";
import { formatFull, localizeJobLine, type TimeView } from "@/lib/timeFormat";

type Timeframe = { key: string; label: string; rank: number };

/** discord/conditions.go parseTimeframe. */
export function parseTimeframe(s: string): Timeframe {
  const v = s.trim().toLowerCase();
  switch (v) {
    case "1h":
    case "60m":
    case "60min":
    case "hour":
    case "hourly":
      return { key: "hourly", label: "Hourly", rank: 1 };
    case "1d":
    case "d":
    case "day":
    case "daily":
      return { key: "daily", label: "Daily", rank: 2 };
    case "1wk":
    case "1w":
    case "w":
    case "week":
    case "weekly":
      return { key: "weekly", label: "Weekly", rank: 3 };
    case "1mo":
    case "mo":
    case "month":
    case "monthly":
      return { key: "monthly", label: "Monthly", rank: 4 };
    default:
      return { key: v, label: s.trim(), rank: 0 };
  }
}

const CROSS_TF_OPERAND = /_(hourly|daily|weekly|monthly)\b/gi;
const PULLBACK_NAME = /\b(pullback in uptrend|bounce in downtrend)\b/i;

export type ConditionGroup = {
  label: string; // "" for a single-timeframe alert's flat list
  /** The group's timeframe ("hourly" …), for its colour; "" with the flat list. */
  timeframe: string;
  items: InboxConditionData[];
};

/**
 * discord/conditions.go formatConditions + groupByTimeframe. Conditions are
 * bucketed by the highest timeframe each reads: a mixed group's own timeframe
 * (else the alert's), raised by any `_<tf>` operand. One group on the alert's
 * timeframe gives a flat list; otherwise groups come highest first, named
 * "Trend (Weekly)" / "Pullback (Daily)" for a "Pullback in trend" alert.
 */
export function groupConditions(n: InboxNotificationData): ConditionGroup[] {
  const primary = parseTimeframe(n.timeframe);
  const groups: { tf: Timeframe; items: InboxConditionData[] }[] = [];
  const byKey = new Map<string, { tf: Timeframe; items: InboxConditionData[] }>();
  for (const c of n.conditions) {
    if (!c.text.trim()) continue;
    let tf = c.timeframe ? parseTimeframe(c.timeframe) : primary;
    for (const m of c.text.matchAll(CROSS_TF_OPERAND)) {
      const ref = parseTimeframe(m[1]);
      if (ref.rank > tf.rank) tf = ref;
    }
    let g = byKey.get(tf.key);
    if (!g) {
      g = { tf, items: [] };
      byKey.set(tf.key, g);
      groups.push(g);
    }
    g.items.push(c);
  }
  groups.sort((a, b) => b.tf.rank - a.tf.rank); // stable in modern engines
  if (groups.length === 0) return [];
  if (groups.length === 1 && groups[0].tf.key === primary.key) {
    return [{ label: "", timeframe: "", items: groups[0].items }];
  }
  const m = PULLBACK_NAME.exec(n.alertName);
  const role = m ? (m[1].toLowerCase().startsWith("bounce") ? "Bounce" : "Pullback") : "";
  return groups.map((g) => {
    let label = g.tf.label || "Conditions";
    if (role && g.tf.rank > primary.rank) label = `Trend (${label})`;
    else if (role && g.tf.key === primary.key) label = `${role} (${label})`;
    return { label, timeframe: g.tf.key, items: g.items };
  });
}

/**
 * discord/conditions.go displayAlertName: the alert's name, or "" when it adds
 * nothing to the title (blank, the ticker or company, "<Company> Alert", "New
 * Alert"). A "<TICKER> - " prefix from bulk creation is dropped.
 */
export function displayAlertName(name: string, ticker: string, stockName: string): string {
  let n = name.trim();
  const t = ticker.trim();
  if (t) {
    for (const sep of [" - ", " — ", " – ", ": "]) {
      const p = t + sep;
      if (n.length > p.length && n.slice(0, p.length).toLowerCase() === p.toLowerCase()) {
        n = n.slice(p.length).trim();
        break;
      }
    }
  }
  const lower = n.toLowerCase();
  if (lower === "" || lower === "new alert") return "";
  for (const base of [ticker, stockName]) {
    const b = base.trim().toLowerCase();
    if (b && (lower === b || lower === `${b} alert`)) return "";
  }
  return n;
}

/** "Company — TICKER", or the ticker (the pair for a ratio alert) alone. */
export function alertTitle(n: InboxNotificationData): string {
  if (n.system) return n.system.title;
  if (n.screen) return `${n.screen.name}: ${n.screen.newCount} new`;
  const symbol = n.pair || n.ticker;
  const name = n.stockName.trim();
  return name && name.toLowerCase() !== symbol.toLowerCase() && !n.pair ? `${name} — ${symbol}` : symbol;
}

/** The names a nightly screen found, the first few: "PLD, EQR, AVB, +9 more". */
export function screenNames(s: InboxScreenResultData, max: number): string {
  const names = s.subjects.length ? s.subjects : s.hits.map((h) => h.subject);
  const more = names.length - max;
  return names.slice(0, max).join(", ") + (more > 0 ? `, +${more} more` : "");
}

/** Splits "**38.57** vs **36.10** (+6.8%)" into plain and bold runs. */
export function boldRuns(text: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  const parts = text.split("**");
  parts.forEach((p, i) => {
    if (p) out.push({ text: p, bold: i % 2 === 1 });
  });
  return out;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "3 minutes ago", "yesterday", … */
export function formatRelative(iso: string, now = new Date()): string {
  const secs = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  const abs = Math.abs(secs);
  if (abs < 45) return "just now";
  if (abs < 45 * 60) return rtf.format(Math.round(secs / 60), "minute");
  if (abs < 22 * 3600) return rtf.format(Math.round(secs / 3600), "hour");
  if (abs < 26 * 86400) return rtf.format(Math.round(secs / 86400), "day");
  return rtf.format(Math.round(secs / (30 * 86400)), "month");
}

/** Plain-text copy of an alert, close to what Discord shows, with its times in `tv`'s zone and clock. */
export function alertPlainText(n: InboxNotificationData, tv: TimeView): string {
  if (n.system) {
    const lines = [n.system.title, ...n.system.lines.map((l) => localizeJobLine(l, tv))];
    if (n.createdAt) lines.push(`Logged ${formatFull(n.createdAt, tv)}`);
    return lines.join("\n");
  }
  if (n.screen) {
    const s = n.screen;
    const lines = [alertTitle(n), ...s.hits.map((h) => `• ${[h.subject, h.label, h.date, h.detail].filter(Boolean).join(" · ")}`)];
    if (s.newCount > s.hits.length) lines.push(`+${s.newCount - s.hits.length} more`);
    lines.push("", [s.kind, s.dataDate && `data to ${s.dataDate}`].filter(Boolean).join(" · "));
    if (s.ranAt) lines.push(`Ran ${formatFull(s.ranAt, tv)}`);
    return lines.join("\n");
  }
  const lines = [alertTitle(n)];
  const name = displayAlertName(n.alertName, n.ticker, n.stockName);
  if (name) lines.push(name);
  for (const g of groupConditions(n)) {
    if (g.label) lines.push("", g.label);
    for (const c of g.items) {
      const v = c.valuesText.replaceAll("**", "");
      lines.push(`• ${c.text}${v ? ` → ${v}` : ""}`);
    }
  }
  const meta = [n.timeframe, n.exchange, n.economy, n.isin].filter(Boolean).join(" · ");
  if (meta) lines.push("", meta);
  if (n.createdAt) lines.push(`Triggered ${formatFull(n.createdAt, tv)}`);
  return lines.join("\n");
}
