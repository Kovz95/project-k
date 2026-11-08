// Three rows of Off / Normal / Bold for the chart grid (docs/wall-sync-plan.md W2):
// major horizontal lines, minor horizontal lines (halfway between the price-scale
// lines) and vertical lines. Used by the Charts sidebar and the wall toolbar.
import { resolveGridLines, type GridLines, type GridProminence } from "@/lib/gridPref";

const ROWS: { key: keyof GridLines; label: string; title: string }[] = [
  { key: "horz", label: "Horizontal", title: "Horizontal lines at each price-scale label" },
  { key: "horzMinor", label: "Minor", title: "Fainter horizontal lines halfway between the price-scale labels" },
  { key: "vert", label: "Vertical", title: "Vertical lines at each date label" },
];
const LEVELS: GridProminence[] = ["off", "normal", "bold"];

export function GridLinesRows({
  value,
  fallback,
  onChange,
  testidPrefix,
}: {
  value: GridLines | undefined;
  /** The single grid prominence unset rows follow. */
  fallback?: GridProminence;
  onChange: (next: GridLines) => void;
  testidPrefix: string;
}) {
  const cur = resolveGridLines(value, fallback);
  return (
    <div className="space-y-1">
      {ROWS.map((r) => (
        <div key={r.key} className="flex flex-wrap items-center gap-1" title={r.title}>
          <span className="w-[4.5rem] shrink-0 text-[10px] text-muted-foreground">{r.label}</span>
          <div className="flex flex-1 min-w-[9rem] gap-1">
            {LEVELS.map((g) => (
              <button
                key={g}
                type="button"
                className={`flex-1 h-6 rounded text-[11px] capitalize ${cur[r.key] === g ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground hover:bg-secondary/80"}`}
                onClick={() => onChange({ ...cur, [r.key]: g })}
                aria-pressed={cur[r.key] === g}
                data-testid={`${testidPrefix}-${r.key}-${g}`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
