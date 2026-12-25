// A picker of viz universes: the Long/Short Book (all / longs / shorts), saved
// baskets, and the auto baskets (grouped by level, collapsed until searched,
// "Your tags" among them). Weekly Ranks' "Ranking:" picker
// (pages/weeklyRanks/RankSourcePicker.tsx) and Breadth's "Universe" picker
// (stock-alerts/viz/breadth) are both this one, with their own extras.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hinted } from "@/components/Hinted";
import { isAutoBasketId, groupAutoBaskets, AUTO_BASKET_GROUP_LABELS } from "@/lib/autoBaskets";
import type { Basket } from "@/lib/useBaskets";
import { BOOK_KEYS, BOOK_KEY_LABEL, basketKey } from "@/lib/rankingsModel";
import { foreignModeLabel } from "@/lib/dataMode";

export interface UniverseRow {
  key: string;
  label: string;
  count: number | null;
  /** Shown after the label, muted ("basket deleted"). */
  extra?: string;
}

export interface UniverseSection {
  heading: string;
  rows: UniverseRow[];
}

export function UniversePicker({
  activeKey,
  activeLabel,
  activeCount,
  placeholder = "Pick a universe",
  baskets,
  bookCounts,
  onPick,
  top,
  afterSaved,
  badge,
  footer,
  testId,
  hintPrefix,
  searchPlaceholder = "Search baskets…",
  triggerClassName = "h-7 text-xs max-w-[320px]",
  savedHeading = "My baskets",
}: {
  activeKey: string;
  activeLabel: string;
  activeCount: number | null;
  placeholder?: string;
  /** Saved + auto baskets (useBaskets). */
  baskets: Basket[];
  bookCounts: { all: number; long: number; short: number };
  onPick: (key: string) => void;
  /** Rows above the book ("All names"). */
  top?: UniverseRow[];
  /** A section after the saved baskets (Weekly Ranks: rankings whose basket was deleted). */
  afterSaved?: UniverseSection;
  /** A badge per row (Weekly Ranks: "ranked · 2 calls"). */
  badge?: (key: string) => string | null;
  /** Below the list; `close` shuts the panel. */
  footer?: (close: () => void) => ReactNode;
  /** The trigger's test id; rows get `${testId}-opt`, the panel `${testId}-panel`, and so on. */
  testId: string;
  /** Hint ids `${hintPrefix}`, `${hintPrefix}-group` (unknown ids show no hint). */
  hintPrefix?: string;
  searchPlaceholder?: string;
  triggerClassName?: string;
  /** The saved baskets' heading (the Stock Alerts list pickers: "My lists"). */
  savedHeading?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  // A mouse pick must not hand focus back to the trigger: its hint would open over
  // the toolbar below and eat the next click (same fix as PagePresets).
  const pointerInside = useRef(false);

  const t = q.trim().toLowerCase();
  const match = (s: string) => !t || s.toLowerCase().includes(t);
  const saved = useMemo(() => baskets.filter((b) => !isAutoBasketId(b.id)), [baskets]);
  const autoGroups = useMemo(() => groupAutoBaskets(baskets.filter((b) => isAutoBasketId(b.id))), [baskets]);
  const hint = (suffix: string, node: JSX.Element, side?: "right") =>
    hintPrefix ? <Hinted id={`${hintPrefix}${suffix}`} side={side}>{node}</Hinted> : node;

  const close = () => { setOpen(false); setQ(""); };
  const pick = (key: string) => { onPick(key); close(); };
  const row = (r: UniverseRow) => {
    const b = badge?.(r.key) ?? null;
    return (
      <button
        key={r.key}
        type="button"
        onClick={() => pick(r.key)}
        className={`w-full flex items-center gap-2 px-2 py-1 rounded text-left text-[11px] hover:bg-accent ${r.key === activeKey ? "bg-primary/10 text-primary" : ""}`}
        data-testid={`${testId}-opt`}
        data-key={r.key}
      >
        <span className="truncate flex-1" title={r.label}>{r.label}{r.extra ? <span className="text-muted-foreground"> · {r.extra}</span> : null}</span>
        {b && <span className="shrink-0 rounded bg-violet-500/15 text-violet-300 px-1 text-[9.5px]" data-testid={`${testId}-ranked`}>{b}</span>}
        {r.count != null && <span className="shrink-0 tabular-nums text-muted-foreground text-[10px]">{r.count}</span>}
      </button>
    );
  };
  const heading = (s: string) => <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{s}</div>;

  const topRows = (top ?? []).filter((r) => match(r.label));
  const bookRows: UniverseRow[] = BOOK_KEYS.filter((k) => match(BOOK_KEY_LABEL[k])).map((k) => ({
    key: k,
    label: BOOK_KEY_LABEL[k],
    count: k === "book:all" ? bookCounts.all : k === "book:long" ? bookCounts.long : bookCounts.short,
  }));
  const savedRows: UniverseRow[] = saved
    .filter((b) => match(b.name))
    .map((b) => ({ key: basketKey(b.id), label: b.name, count: b.tickers.length, extra: foreignModeLabel((b as { dataMode?: string }).dataMode) || undefined }));
  const afterRows = (afterSaved?.rows ?? []).filter((r) => match(r.label));
  const anyAuto = autoGroups.some(([, l]) => l.some((b) => match(b.name)));

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      {hint("", <PopoverTrigger asChild>
        <button
          type="button"
          className={`inline-flex items-center gap-1.5 rounded border border-border bg-background px-2 hover:border-foreground/30 ${triggerClassName}`}
          data-testid={testId}
          data-key={activeKey}
        >
          <span className="truncate font-medium">{activeLabel || placeholder}</span>
          {activeCount != null && <span className="text-muted-foreground tabular-nums">{activeCount}</span>}
          <ChevronDown className="w-3 h-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>)}
      <PopoverContent
        align="start"
        className="w-[360px] p-0"
        onPointerDownCapture={() => { pointerInside.current = true; }}
        onKeyDownCapture={() => { pointerInside.current = false; }}
        onCloseAutoFocus={(e) => { if (pointerInside.current) e.preventDefault(); pointerInside.current = false; }}
        data-testid={`${testId}-panel`}
      >
        <div className="p-1.5 border-b border-border relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground" />
          {/* No Hinted wrapper: it auto-focuses, and a focus-opened hint would sit over the page. */}
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-7 pl-7 pr-2 text-xs bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
            data-testid={`${testId}-search`}
          />
        </div>
        <div className="max-h-[420px] overflow-auto p-1">
          {topRows.map(row)}
          {bookRows.length > 0 && heading("Long/Short Book")}
          {bookRows.map(row)}
          {savedRows.length > 0 && heading(savedHeading)}
          {savedRows.map(row)}
          {afterRows.length > 0 && heading(afterSaved!.heading)}
          {afterRows.map(row)}
          {autoGroups.length > 0 && anyAuto && heading("Auto baskets")}
          {autoGroups.map(([g, list]) => {
            const shown = list.filter((b) => match(b.name));
            if (!shown.length) return null;
            const expanded = !!t || openGroups.has(g);
            return (
              <div key={g}>
                {hint("-group", <button
                  type="button"
                  className="w-full flex items-center gap-1 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => setOpenGroups((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
                  data-testid={`${testId}-group`}
                  data-group={g}
                >
                  <span className="inline-block w-3">{expanded ? "▾" : "▸"}</span>
                  <span className="flex-1 text-left">{AUTO_BASKET_GROUP_LABELS[g] ?? g}</span>
                  <span className="tabular-nums text-[10px]">{shown.length}</span>
                </button>, "right")}
                {expanded && (
                  <div className="pl-3">
                    {shown.slice(0, 300).map((b) => row({ key: basketKey(b.id), label: b.name.replace(/^Auto [^:]+:\s*/, ""), count: b.tickers.length }))}
                  </div>
                )}
              </div>
            );
          })}
          {!topRows.length && !bookRows.length && !savedRows.length && !afterRows.length && !anyAuto && (
            <div className="px-2 py-2 text-[11px] text-muted-foreground">No basket matches “{q}”.</div>
          )}
        </div>
        {footer?.(close)}
      </PopoverContent>
    </Popover>
  );
}
