// The leg-set editor: add names, see "N legs → M pairs", remove or clear legs.
// Rendered by usePairComboPicker (research / optimizer pages) and AddPairControl
// (Event Lab), so the two surfaces cannot drift.
import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { UnifiedTickerPicker } from "@/components/UnifiedTickerPicker";
import { Hinted } from "@/components/Hinted";
import { SHARED_PICKER_HINTS } from "@/lib/hints/sharedPickers";

interface PairLegSetEditorProps {
  tickers: Array<{ ticker: string; name?: string }>;
  legs: string[];
  pairCount: number;
  capped: boolean;
  maxLegs: number;
  onAddLeg: (t: string) => void;
  onRemoveLeg: (t: string) => void;
  onClear: () => void;
  testPrefix: string;
  /** Test id of the add-leg box (default: the picker's shared id). */
  inputTestId?: string;
  /** Extra text after the counter, e.g. how many pairs a tab will run. */
  countSuffix?: ReactNode;
}

export function PairLegSetEditor({ tickers, legs, pairCount, capped, maxLegs, onAddLeg, onRemoveLeg, onClear, testPrefix, inputTestId, countSuffix }: PairLegSetEditorProps) {
  // Remount key for the add-leg picker so its input clears after each add.
  const [pickerEpoch, setPickerEpoch] = useState(0);
  return (
    <div className="flex flex-col gap-1.5" data-testid={`${testPrefix}-picker`}>
      <div className="flex items-end gap-2 flex-wrap">
        {/* The box's hover hint is the leg-set wording, not the generic ticker search
            (test-hints marker: <Hinted id="shared-pair-combo-add-leg">). */}
        <UnifiedTickerPicker
          key={pickerEpoch}
          tickers={tickers}
          value=""
          onChange={(t) => { onAddLeg(t); setPickerEpoch((e) => e + 1); }}
          label="Add leg"
          placeholder="Add ticker to leg set…"
          hint={SHARED_PICKER_HINTS["shared-pair-combo-add-leg"]}
          testId={inputTestId}
        />
        {legs.length > 0 && (
          <Hinted id="shared-pair-combo-clear-legs">
          <button
            onClick={onClear}
            className="text-[10px] font-mono px-2 py-1 border border-border rounded text-muted-foreground hover:text-foreground hover:bg-accent"
            data-testid={`${testPrefix}-clear-legs`}
          >
            Clear
          </button>
          </Hinted>
        )}
        <span className="text-[10px] text-muted-foreground font-mono pb-1" data-testid={`${testPrefix}-count`}>
          {legs.length} leg{legs.length === 1 ? "" : "s"} →{" "}
          {pairCount} pair{pairCount === 1 ? "" : "s"}
          {capped ? " (capped)" : ""}
          {legs.length >= maxLegs ? ` · max ${maxLegs} legs` : ""}
          {countSuffix}
        </span>
      </div>
      {legs.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap max-h-24 overflow-y-auto">
          {legs.map((t) => (
            <span
              key={t}
              className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300"
              data-testid={`${testPrefix}-leg-${t}`}
            >
              {t}
              <Hinted id="shared-pair-combo-leg-remove" hint={{ ...SHARED_PICKER_HINTS["shared-pair-combo-leg-remove"], read: `Removes ${t} and its ${Math.max(0, legs.length - 1)} pair(s).` }}>
              <button
                onClick={() => onRemoveLeg(t)}
                className="hover:text-foreground"
                data-testid={`${testPrefix}-leg-remove-${t}`}
              >
                <X className="w-2.5 h-2.5" />
              </button>
              </Hinted>
            </span>
          ))}
        </div>
      )}
      {legs.length === 1 && (
        <span className="text-[10px] font-mono text-muted-foreground dark:text-muted-foreground/70">
          Add at least 2 legs to form pairs.
        </span>
      )}
    </div>
  );
}
