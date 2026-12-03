// Ported from stockalert/apps/ui/web/components/channel-rules/PairMultiSelect.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import * as React from "react";
import { Input } from "@/stock-alerts/components/ui/input";
import { Badge } from "@/stock-alerts/components/ui/badge";
import { Button } from "@/stock-alerts/components/ui/button";
import { PlusIcon, XIcon } from "lucide-react";

interface Props {
  value: string[]; // each "TICKER1/TICKER2"
  onChange: (pairs: string[]) => void;
}

/** Order-insensitive key so AAPL/MSFT and MSFT/AAPL are treated as the same pair. */
function pairKey(pair: string): string {
  const [a, b] = pair.split("/");
  return [a, b].sort().join("/");
}

/**
 * PairMultiSelect builds a list of ratio pairs. Each pair is two ticker symbols
 * (numerator / denominator); matching against alerts is order-insensitive, so a
 * duplicate in either order is rejected.
 */
export function PairMultiSelect({ value, onChange }: Props) {
  const [t1, setT1] = React.useState("");
  const [t2, setT2] = React.useState("");

  const existingKeys = React.useMemo(
    () => new Set(value.map(pairKey)),
    [value]
  );

  const addPair = () => {
    const a = t1.trim().toUpperCase();
    const b = t2.trim().toUpperCase();
    if (!a || !b) return;
    if (a === b) return;
    const pair = `${a}/${b}`;
    if (!existingKeys.has(pairKey(pair))) {
      onChange([...value, pair]);
    }
    setT1("");
    setT2("");
  };

  const removePair = (pair: string) => {
    onChange(value.filter((p) => p !== pair));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2">
        <div className="flex flex-1 items-center gap-2">
          <Input
            placeholder="AAPL"
            value={t1}
            onChange={(e) => setT1(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addPair();
              }
            }}
            aria-label="Pair numerator ticker"
          />
          <span className="text-muted-foreground">/</span>
          <Input
            placeholder="MSFT"
            value={t2}
            onChange={(e) => setT2(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addPair();
              }
            }}
            aria-label="Pair denominator ticker"
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={addPair}
          disabled={!t1.trim() || !t2.trim()}
        >
          <PlusIcon className="size-4" />
          Add pair
        </Button>
      </div>

      {value.length > 0 && (
        <div className="rounded-xl border bg-background/80 p-3">
          <p className="text-xs font-medium">Pairs ({value.length})</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {value.map((pair) => (
              <Badge key={pair} variant="secondary" className="gap-1 pr-1 font-mono">
                {pair}
                <button
                  type="button"
                  onClick={() => removePair(pair)}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-foreground/10"
                  aria-label={`Remove ${pair}`}
                >
                  <XIcon className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
