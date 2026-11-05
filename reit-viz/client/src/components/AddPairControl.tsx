// AddPairControl — the shared "add pair ratios" control on Event Lab
// (docs/event-lab-pair-sets-plan.md). One popover edits a whole pair set: a leg
// set that expands to every unordered combination (the research tab's Pair Combo
// editor), bulk sources (basket, the page's scope, a pasted list), and the
// original one-pair pickers + quick "A/B" box, with inline validation instead of
// silently swallowing bad input.
import { useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { PairLegSetEditor } from "@/components/PairLegSetEditor";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { SHARED_WIDGET_HINTS } from "@/lib/hints/sharedWidgets";
import { MAX_PAIR_LEGS, MAX_PAIRS, isValidLeg, parsePairList } from "@/lib/pairSet";
import type { PairSet } from "@/lib/usePairSet";
import type { BasketScope } from "@/components/BasketScopeSelect";

/** Chips shown before the list collapses behind "show all". */
const CHIP_LIMIT = 60;

interface AddPairControlProps {
  /** Universe offered in the leg pickers ({ticker, name?, …} or plain strings). */
  tickers: Array<{ ticker: string; name?: string } | string> | null | undefined;
  set: PairSet;
  /** Offers "From basket" when given. */
  basketScope?: BasketScope;
  /** The page's filtered names; offers "From scope" when given. */
  scopeTickers?: string[];
  /** How many pairs this tab runs; the counter says so when the set is larger. */
  runCap?: number;
  testIdPrefix?: string;
  /** Trigger button height class (default h-6 to match toolbar chips). */
  buttonClassName?: string;
}

export function AddPairControl({ tickers, set, basketScope, scopeTickers, runCap, testIdPrefix = "add-pair", buttonClassName = "h-6 px-2 text-[11px]" }: AddPairControlProps) {
  const [open, setOpen] = useState(false);
  const [legA, setLegA] = useState("");
  const [legB, setLegB] = useState("");
  const [quick, setQuick] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [showAll, setShowAll] = useState(false);
  // Remount pickers after each add so their inputs clear.
  const [epoch, setEpoch] = useState(0);

  const pickerTickers = useMemo(
    () =>
      (tickers ?? [])
        .map((t) => (typeof t === "string" ? { ticker: t } : t))
        .filter((t) => t && typeof t.ticker === "string"),
    [tickers]
  );

  const pairs = set.pairs;
  const overRun = runCap != null && pairs.length > runCap;

  const tryAdd = (rawA: string, rawB: string) => {
    const a = (rawA || "").trim().toUpperCase();
    const b = (rawB || "").trim().toUpperCase();
    if (!a || !b) { setError("Pick both legs (A and B)."); return; }
    if (!isValidLeg(a) || !isValidLeg(b)) { setError("Legs must be plain symbols (e.g. WELL, XLE, ^TNX)."); return; }
    if (a === b) { setError("Legs must differ."); return; }
    if (set.has(a, b)) { setError(`${a}/${b} is already in the set (order does not matter; use the flip button to swap it).`); return; }
    setError(null);
    set.addPair(a, b);
    setLegA(""); setLegB(""); setQuick("");
    setEpoch((e) => e + 1);
  };

  const tryQuick = () => {
    const m = quick.trim().toUpperCase().match(/^([A-Z0-9.\-^=]{1,12})\s*\/\s*([A-Z0-9.\-^=]{1,12})$/);
    if (!m) { setError(`Type the pair as A/B (e.g. WELL/VTR).`); return; }
    tryAdd(m[1], m[2]);
  };

  const addBulkLegs = (list: readonly string[], source: string) => {
    setError(null);
    const dropped = set.addLegs(list);
    setNotice(dropped ? `${source}: ${dropped} name${dropped === 1 ? "" : "s"} left out (max ${MAX_PAIR_LEGS} legs).` : null);
  };

  const applyPaste = () => {
    const { pairs: parsed, legs, bad } = parsePairList(pasteText);
    if (!parsed.length && !legs.length) { setError(bad.length ? `Nothing usable in the list (${bad.slice(0, 5).join(", ")}).` : "Paste pairs as A/B, or plain symbols to use as legs."); return; }
    for (const [a, b] of parsed) set.addPair(a, b);
    const dropped = legs.length ? set.addLegs(legs) : 0;
    const notes = [
      bad.length ? `Skipped ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? ` and ${bad.length - 5} more` : ""}.` : "",
      dropped ? `${dropped} leg${dropped === 1 ? "" : "s"} left out (max ${MAX_PAIR_LEGS}).` : "",
    ].filter(Boolean);
    setError(null);
    setNotice(notes.length ? notes.join(" ") : null);
    setPasteText("");
    setPasteOpen(false);
  };

  const shown = showAll ? pairs : pairs.slice(0, CHIP_LIMIT);

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setError(null); setNotice(null); } }}>
      <Hinted id="shared-addpair-open"><PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={buttonClassName}
          data-testid={`${testIdPrefix}-open`}
        >
          <Plus className="w-3 h-3 mr-1" /> Pairs{pairs.length ? ` (${pairs.length})` : ""}
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent
        align="end"
        collisionPadding={8}
        // Wide enough that the 440px picker dropdown stays INSIDE the popover
        // (it used to spill past the right viewport edge and get cut off).
        className="w-[480px] p-3 flex flex-col gap-2.5"
        data-testid={`${testIdPrefix}-popover`}
        // Don't auto-focus the leg picker on open — its dropdown would
        // immediately blanket the rest of the popover.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div className="text-[11px] font-medium text-foreground">All pairs of these legs (ratio A ÷ B, first-added leg on top)</div>
        <PairLegSetEditor
          tickers={pickerTickers}
          legs={set.legs}
          pairCount={pairs.length}
          capped={pairs.length >= MAX_PAIRS}
          maxLegs={MAX_PAIR_LEGS}
          onAddLeg={(t) => { setError(null); setNotice(null); set.addLeg(t); }}
          onRemoveLeg={set.removeLeg}
          onClear={set.clearLegs}
          testPrefix={testIdPrefix}
          inputTestId={`${testIdPrefix}-leg-input`}
          countSuffix={overRun ? ` · first ${runCap} run` : null}
        />
        <div className="flex items-center gap-1.5 flex-wrap">
          {basketScope && basketScope.baskets.length > 0 && (
            <Hinted id="shared-pairset-from-basket"><select
              value=""
              onChange={(e) => {
                const b = basketScope.baskets.find((x) => x.id === e.target.value);
                if (b) addBulkLegs(b.tickers, b.name);
              }}
              className="h-6 px-1 text-[10px] bg-background border border-border rounded max-w-[150px]"
              data-testid={`${testIdPrefix}-from-basket`}
            >
              <option value="">Legs from basket…</option>
              {basketScope.baskets.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.tickers.length})</option>)}
            </select></Hinted>
          )}
          {scopeTickers && (
            <Hinted id="shared-pairset-from-scope"><button
              type="button"
              disabled={!scopeTickers.length}
              onClick={() => addBulkLegs(scopeTickers, "Scope")}
              className="h-6 px-2 text-[10px] border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-50"
              data-testid={`${testIdPrefix}-from-scope`}
            >
              Legs from scope ({scopeTickers.length})
            </button></Hinted>
          )}
          <Hinted id="shared-pairset-paste-toggle"><button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="h-6 px-2 text-[10px] border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
            data-testid={`${testIdPrefix}-paste-toggle`}
          >
            Paste list
          </button></Hinted>
        </div>
        {pasteOpen && (
          <div className="flex flex-col gap-1">
            {/* side="left": these hints also open on focus, and below they would cover the button. */}
            <Hinted id="shared-pairset-paste" side="left"><textarea
              value={pasteText}
              onChange={(e) => { setPasteText(e.target.value); setError(null); }}
              placeholder={"WELL/VTR, O/NNN\nor plain symbols to use as legs: PLD REXR EGP"}
              rows={3}
              className="px-2 py-1 text-[11px] font-mono bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
              data-testid={`${testIdPrefix}-paste`}
            /></Hinted>
            <div className="flex justify-end">
              <Hinted id="shared-pairset-paste-add"><Button size="sm" className="h-6 text-[10px]" onClick={applyPaste} data-testid={`${testIdPrefix}-paste-add`}>Add list</Button></Hinted>
            </div>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <div className="h-px flex-1 bg-border" />
          <span className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">or one pair</span>
          <div className="h-px flex-1 bg-border" />
        </div>
        <UnifiedTickerPicker
            key={`a-${epoch}`}
            tickers={pickerTickers}
            value={legA}
            onChange={(t) => { setLegA(t); setError(null); }}
            label="Leg A (numerator)"
            placeholder="Search or any symbol…"
          />
          <UnifiedTickerPicker
            key={`b-${epoch}`}
            tickers={pickerTickers}
            value={legB}
            onChange={(t) => { setLegB(t); setError(null); }}
            label="Leg B (denominator)"
            placeholder="Search or any symbol…"
          />
        <Hinted id="shared-addpair-quick" side="left"><input
          type="text"
          value={quick}
          onChange={(e) => { setQuick(e.target.value.toUpperCase()); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") tryQuick(); }}
          placeholder="WELL/VTR — Enter to add"
          className="h-7 px-2 text-[11px] font-mono bg-background border border-border rounded focus:outline-none focus:ring-1 focus:ring-primary"
          data-testid={`${testIdPrefix}-quick`}
        /></Hinted>
        {error && <div className="text-[10px] text-red-400" data-testid={`${testIdPrefix}-error`}>{error}</div>}
        {notice && <div className="text-[10px] text-amber-400" data-testid={`${testIdPrefix}-notice`}>{notice}</div>}
        {pairs.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[9px] font-mono uppercase tracking-wider text-muted-foreground">Active pairs</span>
            <div className="flex items-center gap-1 flex-wrap max-h-32 overflow-y-auto">
              {shown.map((p) => (
                <span
                  key={p}
                  className="inline-flex items-center gap-0.5 pl-1.5 pr-0.5 py-0.5 rounded border border-purple-500/40 bg-purple-500/10 text-purple-300 text-[10px] font-mono"
                  data-testid={`${testIdPrefix}-chip-${p.replace("/", "-")}`}
                >
                  {p}
                  <Hinted id="shared-pairset-flip" hint={{ ...SHARED_WIDGET_HINTS["shared-pairset-flip"], read: `Reads ${p} the other way round.` }}><button
                    type="button"
                    className="p-0.5 hover:text-foreground"
                    onClick={() => set.flip(p)}
                    aria-label={`Flip ${p}`}
                    data-testid={`${testIdPrefix}-flip-${p.replace("/", "-")}`}
                  >
                    <ArrowLeftRight className="w-2.5 h-2.5" />
                  </button></Hinted>
                  <Hinted id="shared-addpair-remove" hint={{ ...SHARED_WIDGET_HINTS["shared-addpair-remove"], read: `Removes ${p}.` }}><button
                    type="button"
                    className="p-0.5 hover:text-foreground"
                    onClick={() => set.removePair(p)}
                    aria-label={`Remove ${p}`}
                    data-testid={`${testIdPrefix}-remove-${p.replace("/", "-")}`}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button></Hinted>
                </span>
              ))}
              {pairs.length > CHIP_LIMIT && (
                <Hinted id="shared-pairset-show-all"><button
                  type="button"
                  className="text-[10px] text-muted-foreground hover:text-foreground underline"
                  onClick={() => setShowAll((v) => !v)}
                  data-testid={`${testIdPrefix}-show-all`}
                >
                  {showAll ? "show fewer" : `show all ${pairs.length}`}
                </button></Hinted>
              )}
            </div>
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          {pairs.length > 0 && (
            <Hinted id="shared-pairset-clear-all"><Button variant="ghost" size="sm" className="h-7 text-[11px] mr-auto" onClick={() => { set.clear(); setNotice(null); }} data-testid={`${testIdPrefix}-clear-all`}>Clear all</Button></Hinted>
          )}
          <Hinted id="shared-addpair-cancel"><Button variant="ghost" size="sm" className="h-7 text-[11px]" onClick={() => setOpen(false)}>Close</Button></Hinted>
          <Hinted id="shared-addpair-add"><Button
            size="sm"
            className="h-7 text-[11px]"
            onClick={() => {
              // Explicit leg picks win over leftover quick-field text.
              if (legA.trim() && legB.trim()) tryAdd(legA, legB);
              else if (quick.trim()) tryQuick();
              else tryAdd(legA, legB);
            }}
            data-testid={`${testIdPrefix}-add`}
          >
            Add pair
          </Button></Hinted>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default AddPairControl;
