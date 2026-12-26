// Shared Bull / Bear controls, formatters and settings mapping (docs/bull-bear-multiple-plan.md):
// the Workbench lens (BullBearLens) and the Valuation Screener tab (BullBearScreenerTab)
// use the same option lists, so a hand-off between them carries the same settings.
import { Hinted } from "@/components/Hinted";
// The settings and lists live in lib/bullBearDefaults, the formatters, settings mapping and peer pool in lib/bullBearUi.
export { TARGETS_KEY, BANDS, HORIZONS, LOOKBACKS, PEER_LABELS, SHOCKS, BEAR_WIDENS, DEFAULT_UI, type BBUiSettings } from "@/lib/bullBearDefaults";
export { fin, fx, fpct, fusd, move, quantileOf, readUiSettings, settingsFrom, peerPool } from "@/lib/bullBearUi";

export function Seg<T extends string | number>({ testId, options, value, onChange }: { testId: string; options: readonly { k: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex items-center gap-0.5 border border-border rounded">
      {options.map((o) => (
        <Hinted key={String(o.k)} id={testId}>
          <button onClick={() => onChange(o.k)} data-testid={`${testId}-${o.k}`} data-active={value === o.k ? "true" : undefined}
            className={`px-1.5 py-0.5 text-[10px] ${value === o.k ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{o.label}</button>
        </Hinted>
      ))}
    </div>
  );
}
