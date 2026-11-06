// What a basket really priced from. An index built from fewer names than the
// basket holds must say so.
import { coverageLine, useBasketCoverage } from "@/lib/basketMembers";

export function BasketCoverageNote({
  basket,
  testId,
}: {
  basket: { tickers: string[]; weighting?: string };
  testId: string;
}) {
  const { data, error } = useBasketCoverage(basket);
  if (error) return <div className="text-[10px] text-rose-400" data-testid={testId}>Could not check this basket's prices.</div>;
  if (!data) return null;
  const line = coverageLine(data);
  if (!line && !data.weightNote) return null;
  return (
    <div className="text-[10px] leading-snug text-muted-foreground space-y-0.5" data-testid={testId}>
      {line && <div>{line}</div>}
      {data.unpriced.length > 0 && (
        <div className="text-yellow-400 font-mono break-words" data-testid={`${testId}-unpriced`}>
          No prices: {data.unpriced.join(", ")}
        </div>
      )}
      {data.weightNote && <div className="text-yellow-400" data-testid={`${testId}-weight`}>{data.weightNote}</div>}
    </div>
  );
}
