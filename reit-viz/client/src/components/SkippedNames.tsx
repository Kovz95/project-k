// Names a run could not use, with the reason. Long lists window so every name
// stays reachable.
import { VirtualRows } from "@/components/VirtualRows";

export interface SkippedName { ticker: string; reason: string }

const ROW = 16;

export function SkippedNames({ skipped, label = "Skipped tickers", testId }: { skipped: SkippedName[]; label?: string; testId?: string }) {
  if (skipped.length === 0) return null;
  return (
    <details className="text-[10px] text-muted-foreground" data-testid={testId}>
      <summary className="cursor-pointer">{label} ({skipped.length.toLocaleString()})</summary>
      {skipped.length > 60 ? (
        <VirtualRows
          items={skipped}
          rowHeight={ROW}
          height={240}
          className="mt-1 pl-4"
          renderRow={(s) => <div className="truncate" style={{ lineHeight: `${ROW}px` }}>{s.ticker}: {s.reason}</div>}
        />
      ) : (
        <ul className="mt-1 pl-4 list-disc">
          {skipped.map((s, idx) => (<li key={idx}>{s.ticker}: {s.reason}</li>))}
        </ul>
      )}
    </details>
  );
}
