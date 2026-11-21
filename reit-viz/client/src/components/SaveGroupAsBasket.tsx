// Save a group as a basket. A saved basket works everywhere baskets work, so this
// is how a group reaches pages with no group control of their own.
import { useMemo, useState } from "react";
import { Check, Plus } from "lucide-react";
import { Hinted } from "@/components/Hinted";
import { Input } from "@/components/ui/input";
import { useBaskets } from "@/lib/useBaskets";
import { basketSymbolsOf } from "@/lib/basketMembers";
import type { ScopeRow } from "@/lib/groupScope";
import "@/lib/hints/sharedPickers";

function freeName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function SaveGroupAsBasket({
  rows,
  suggestedName,
  testIdPrefix,
}: {
  rows: ScopeRow[];
  suggestedName: string;
  testIdPrefix: string;
}) {
  const { baskets, addBasket } = useBaskets();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const { symbols, skipped } = useMemo(() => basketSymbolsOf(rows), [rows]);
  const taken = useMemo(() => new Set(baskets.map((b) => b.name)), [baskets]);

  const save = () => {
    // addBasket overwrites by name, so a repeat save must not replace a basket.
    const finalName = freeName((name.trim() || suggestedName).trim(), taken);
    addBasket(finalName, symbols, { weighting: "equal", rebalance: "none" });
    setSaved(finalName);
    setOpen(false);
    setName("");
  };

  if (symbols.length === 0) return null;
  return (
    <div className="space-y-0.5">
      {open ? (
        <div className="flex items-center gap-1">
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setOpen(false);
            }}
            placeholder={suggestedName}
            className="h-6 text-[11px] px-1.5 flex-1"
            data-testid={`${testIdPrefix}-basket-name`}
          />
          <button
            type="button"
            onClick={save}
            className="h-6 px-2 rounded bg-primary/15 text-primary text-[10px] font-medium hover:bg-primary/25 hover:text-sky-900 dark:hover:text-primary"
            data-testid={`${testIdPrefix}-basket-save`}
          >
            Save {symbols.length.toLocaleString()}
          </button>
        </div>
      ) : (
        <Hinted id="shared-scope-save-basket">
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setSaved(null);
            }}
            className="flex items-center gap-0.5 text-[10px] text-muted-foreground hover:text-foreground"
            data-testid={`${testIdPrefix}-save-basket`}
          >
            <Plus className="w-2.5 h-2.5" /> Save as basket
          </button>
        </Hinted>
      )}
      {saved && (
        <div className="flex items-center gap-0.5 text-[10px] text-emerald-400" data-testid={`${testIdPrefix}-basket-saved`}>
          <Check className="w-2.5 h-2.5" /> Saved "{saved}", equal weight.
        </div>
      )}
      {skipped.length > 0 && (
        <div className="text-[10px] text-yellow-400">{skipped.length} names have no price symbol and were left out.</div>
      )}
    </div>
  );
}
