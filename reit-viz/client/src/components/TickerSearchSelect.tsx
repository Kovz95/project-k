// Searchable single-ticker picker (symbol OR company name) used by Price
// Attribution and its Compare view. Moved out of pages/Attribution.tsx in
// phase X0 of docs/valuation-pairs-consolidation-plan.md.
import { useState, useMemo } from "react";

/** `label` overrides how the option renders (baskets show their name while
 *  `ticker` carries the canonical "BASKET:<id>" value). */
export interface TickerOption { ticker: string; name?: string; label?: string }

export function TickerSearchSelect({ options, value, valueLabel, onChange, testId = "attr-ticker", widthClass = "w-60" }: {
  options: TickerOption[];
  value: string;
  valueLabel?: string;
  onChange: (t: string) => void;
  testId?: string;
  widthClass?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return options.slice(0, 60);
    return options
      .filter(o => o.ticker.toLowerCase().includes(s) || (o.label ?? "").toLowerCase().includes(s) || (o.name ?? "").toLowerCase().includes(s))
      .slice(0, 60);
  }, [options, q]);
  // Typing "A/B" offers the pair (ratio) — attribution runs on the combined
  // legs (P_A/P_B = M_A/M_B × E_A/E_B keeps the identity exact). Each side
  // resolves to a ticker OR a basket by name ("WELL/healthcare" →
  // "WELL/BASKET:<id>").
  const resolveLeg = useMemo(() => (raw: string): { value: string; label: string } | null => {
    const t = raw.trim();
    if (!t) return null;
    if (/^BASKET:[^/]+$/.test(t)) {
      const b = options.find(o => o.ticker === t);
      return { value: t, label: b?.label ?? t };
    }
    const up = t.toUpperCase();
    const exact = options.find(o => !o.ticker.startsWith("BASKET:") && o.ticker.toUpperCase() === up);
    if (exact) return { value: exact.ticker, label: exact.ticker };
    // Basket by name: exact match, then prefix, then substring (shortest name
    // wins on ties — several baskets can share a stem, e.g. auto-baskets).
    const low = t.toLowerCase();
    const bs = options.filter(o => o.ticker.startsWith("BASKET:"));
    const byLen = (arr: TickerOption[]) => arr.sort((x, y) => (x.label ?? "").length - (y.label ?? "").length)[0];
    const cand =
      bs.find(o => (o.label ?? "").toLowerCase() === low)
      ?? byLen(bs.filter(o => (o.label ?? "").toLowerCase().startsWith(low)))
      ?? byLen(bs.filter(o => (o.label ?? "").toLowerCase().includes(low)));
    if (cand) return { value: cand.ticker, label: cand.label ?? cand.ticker };
    if (/^[A-Za-z0-9.\-]{1,12}$/.test(t)) return { value: up, label: up };
    return null;
  }, [options]);
  const pairQ = useMemo(() => {
    const idx = q.indexOf("/");
    if (idx <= 0 || idx === q.length - 1) return null;
    const a = resolveLeg(q.slice(0, idx));
    const b = resolveLeg(q.slice(idx + 1));
    if (!a || !b) return null;
    return { value: `${a.value}/${b.value}`, label: `${a.label}/${b.label}` };
  }, [q, resolveLeg]);
  return (
    <div className="relative" data-testid={`${testId}-select`}>
      <input
        value={open ? q : (valueLabel ?? value)}
        placeholder="Ticker, pair, or basket…"
        onFocus={() => { setOpen(true); setQ(""); }}
        onClick={() => { if (!open) { setOpen(true); setQ(""); } }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && pairQ) { onChange(pairQ.value); setOpen(false); (e.target as HTMLInputElement).blur(); } }}
        className={`${widthClass} px-2 py-1 text-[11px] bg-input border border-border rounded outline-none focus:border-primary`}
        data-testid={`${testId}-input`}
      />
      {open && (
        <div className="absolute z-30 mt-1 w-80 max-h-72 overflow-y-auto bg-popover border border-border rounded shadow-lg">
          {pairQ && (
            <button
              onMouseDown={() => { onChange(pairQ.value); setOpen(false); }}
              className="w-full text-left px-2 py-1 text-[10px] hover:bg-muted flex items-center gap-2 border-b border-border"
              data-testid="attr-ticker-pair-opt"
            >
              <span className="font-semibold flex-shrink-0">{pairQ.label}</span>
              <span className="text-muted-foreground">pair — ratio attribution</span>
            </button>
          )}
          {matches.map(o => (
            <button
              key={o.ticker}
              onMouseDown={() => { onChange(o.ticker); setOpen(false); }}
              className={`w-full text-left px-2 py-1 text-[10px] hover:bg-muted flex items-center justify-between gap-2 ${o.ticker === value ? "bg-primary/20" : ""}`}
              data-testid={`attr-ticker-opt-${o.ticker}`}
            >
              <span className="font-semibold flex-shrink-0">{o.label ?? o.ticker}</span>
              <span className="text-muted-foreground truncate">{o.name ?? ""}</span>
            </button>
          ))}
          {matches.length === 0 && <div className="px-2 py-1 text-[10px] text-muted-foreground">No matches</div>}
        </div>
      )}
    </div>
  );
}
