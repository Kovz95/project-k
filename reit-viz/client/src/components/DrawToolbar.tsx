// Charts' drawing and range controls, shared by Charts' own toolbar (ChartArea) and the
// scan view's charts (stock-alerts/viz/scan-chart/ScanChartView.tsx), so the two can't
// drift apart (reit-viz/docs/scan-view-full-charts-plan.md §3). The measure buttons
// talk to ChartPane through window events; `scope` is the panes' `eventScope`, so the
// scan view's buttons reach only its own charts.
import { Magnet, Rows3, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const DRAW_TOOLS = [
  { id: "hline", label: "H-Line" },
  { id: "trendline", label: "Trendline" },
  { id: "measure", label: "Measure" },
  { id: "freehand", label: "Freehand" },
  { id: "eraser", label: "Eraser" },
  { id: "fractal-anchor", label: "As-of Anchor" },
] as const;

/** ChartPane resolves each label, counted back from the pane's last data date. */
export const RANGE_BUTTONS = ["1M", "3M", "6M", "YTD", "1Y", "2Y", "3Y", "5Y", "10Y", "Max"] as const;

export function RangeButtons({ value, onChange, testIdPrefix = "" }: { value: string; onChange: (range: string) => void; testIdPrefix?: string }) {
  return (
    <div className="flex gap-0.5">
      {RANGE_BUTTONS.map((range) => (
        <Button
          key={range}
          variant={value === range ? "default" : "ghost"}
          size="sm"
          className="h-6 px-1.5 text-[11px]"
          onClick={() => onChange(range)}
          data-testid={`${testIdPrefix}range-${range}`}
        >
          {range}
        </Button>
      ))}
    </div>
  );
}

export interface DrawToolControlsProps {
  activeTool: string;
  onTool: (tool: string) => void;
  /** Tool ids offered (default: all of DRAW_TOOLS). */
  tools?: readonly string[];
  drawColor: string;
  onDrawColor: (c: string) => void;
  /** Omit to hide the single pane / all panes switch. */
  drawAll?: boolean;
  onDrawAll?: (on: boolean) => void;
  measureShade: boolean;
  onMeasureShade: (on: boolean) => void;
  measureMagnet: boolean;
  onMeasureMagnet: (on: boolean) => void;
  /** The panes' eventScope ("" = Charts' own). */
  scope?: string;
  testIdPrefix?: string;
  disabled?: boolean;
  disabledTitle?: string;
}

export function DrawToolControls(p: DrawToolControlsProps) {
  const { activeTool, scope = "", testIdPrefix: tp = "" } = p;
  const tools = DRAW_TOOLS.filter((t) => !p.tools || p.tools.includes(t.id));
  const send = (name: string, detail: Record<string, unknown> = {}) =>
    window.dispatchEvent(new CustomEvent(name, { detail: { ...detail, ...(scope ? { scope } : {}) } }));
  return (
    <>
      <Select value={activeTool} onValueChange={(v) => p.onTool(v)} disabled={p.disabled}>
        <SelectTrigger
          className={`h-6 text-[11px] w-auto min-w-[120px] ${activeTool !== "none" ? "border-primary text-primary" : ""}`}
          data-testid={`${tp}draw-menu`}
          title={p.disabled ? p.disabledTitle : undefined}
        >
          <SelectValue placeholder="Draw" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">No tool</SelectItem>
          {tools.map((t) => (
            <SelectItem key={t.id} value={t.id}>{t.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {activeTool !== "none" && activeTool !== "eraser" && activeTool !== "measure" && (
        <input
          type="color"
          value={p.drawColor}
          onChange={(e) => p.onDrawColor(e.target.value)}
          className="w-5 h-5 rounded cursor-pointer border-0 p-0"
          title="Drawing color"
        />
      )}

      {/* Single pane vs. all panes — applies to every drawing/measure tool */}
      {activeTool !== "none" && p.drawAll !== undefined && p.onDrawAll && (
        <Button
          variant="ghost"
          size="sm"
          className={`h-6 px-2 text-[11px] gap-1 ${p.drawAll ? "border border-primary text-primary" : "text-muted-foreground"}`}
          onClick={() => p.onDrawAll!(!p.drawAll)}
          title={p.drawAll ? "All panes — this tool applies to every pane at the same spot" : "Single pane — this tool applies only to the pane you click. Turn on to apply to all panes at once."}
          data-testid={`${tp}draw-all-toggle`}
        >
          <Rows3 className="w-3 h-3" />
          {p.drawAll ? "All panes" : "Single pane"}
        </Button>
      )}

      {activeTool === "measure" && (
        <Button
          variant="ghost"
          size="sm"
          className={`h-6 px-2 text-[11px] gap-1 ${p.measureShade ? "border border-primary text-primary" : "text-muted-foreground"}`}
          onClick={() => p.onMeasureShade(!p.measureShade)}
          title={p.measureShade ? "Hide shaded rectangle" : "Show shaded rectangle"}
          data-testid={`${tp}measure-shade-toggle`}
        >
          <span
            className="inline-block w-3 h-3 rounded-sm border"
            style={{
              borderColor: "currentColor",
              background: p.measureShade ? "rgba(8,153,129,0.35)" : "transparent",
            }}
          />
          Shade
        </Button>
      )}

      {activeTool === "measure" && (
        <Button
          variant="ghost"
          size="sm"
          className={`h-6 px-2 text-[11px] gap-1 ${p.measureMagnet ? "border border-primary text-primary" : "text-muted-foreground"}`}
          onClick={() => p.onMeasureMagnet(!p.measureMagnet)}
          title={p.measureMagnet ? "Magnet on — snapping to data points" : "Magnet off — free placement"}
          data-testid={`${tp}measure-magnet-toggle`}
        >
          <Magnet className="w-3 h-3" />
          Magnet
        </Button>
      )}

      {activeTool === "measure" && (
        // Open blank space past the last bar to drag a measurement into (drag-pan
        // is off while a tool is armed). Holding a drag at the right edge also
        // keeps extending it. See docs/measure-future-plan.md.
        <div className="flex items-center gap-0.5" data-testid={`${tp}measure-room`}>
          <span
            className="text-[10px] text-muted-foreground mr-0.5"
            title="Open empty space past the last bar so you can measure into the future (or hold a measure drag at the right edge)"
          >
            Room ahead
          </span>
          {[100, 250, 500].map((n) => (
            <Button
              key={n}
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-primary"
              onClick={() => send("reit-viz-measure-room", { bars: n })}
              title={`Show ${n} empty bars past the last bar`}
              data-testid={`${tp}measure-room-${n}`}
            >
              +{n}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-primary"
            onClick={() => send("reit-viz-measure-room", { bars: 0 })}
            title="Back to the normal right margin"
            data-testid={`${tp}measure-room-0`}
          >
            <X className="w-3 h-3" />
          </Button>
        </div>
      )}

      {activeTool === "measure" && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-destructive"
          onClick={() => send("reit-viz-measure-clear")}
          title="Clear all measurements"
          data-testid={`${tp}measure-clear`}
        >
          <Trash2 className="w-3 h-3" />
          Clear
        </Button>
      )}
    </>
  );
}
