// Generic named-presets button for config-heavy pages (MTF Setups, screeners,
// …) — the same save/apply/delete pattern as the Disloc presets, backed by the
// server prefs KV so presets follow the user across computers.
//
// The host page supplies capture() (a JSON-serializable snapshot of its
// current configuration) and apply(config) (restore it). Pages that already
// serialize state for workspace autosave can pass those functions directly.
import { useEffect, useState } from "react";
import { Bookmark, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { loadServerPref, saveServerPref } from "@/lib/serverPrefs";
import { takeAlertApply } from "@/lib/alerts";
import { BOOT_DATA_MODE } from "@/lib/dataModeBoot";
import { foreignModeLabel } from "@/lib/dataMode";
import { ModeChip, OtherModeToggle, useModeItemFilter } from "@/components/ModeTag";
import { Hinted } from "@/components/Hinted";
import { SHARED_WIDGET_HINTS } from "@/lib/hints/sharedWidgets";

export interface PagePreset {
  id: string;
  name: string;
  config: any;
  /** Data mode it was saved in (absent = before data modes = Bloomberg). */
  dataMode?: string;
}

function loadLocal(storageKey: string): PagePreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export interface BuiltinPreset {
  name: string;
  /** a partial config `apply` understands */
  config: any;
  title?: string;
}

export function PagePresets({
  storageKey,
  capture,
  apply,
  label = "Presets",
  testIdPrefix = "presets",
  className = "",
  builtins = [],
}: {
  /** prefs-KV key, e.g. "reit-viz:mtf-setups:presets". */
  storageKey: string;
  capture: () => any;
  apply: (config: any) => void;
  label?: string;
  testIdPrefix?: string;
  className?: string;
  /** Ready-made templates listed above the saved presets (not editable, not saved). */
  builtins?: BuiltinPreset[];
}) {
  const [presets, setPresets] = useState<PagePreset[]>(() => loadLocal(storageKey));
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const modeFilter = useModeItemFilter();
  const shown = presets.filter((p) => modeFilter.keep(p.dataMode));

  useEffect(() => {
    let cancelled = false;
    void loadServerPref<PagePreset[]>(storageKey).then((srv) => {
      if (!cancelled && Array.isArray(srv)) setPresets(srv);
    });
    return () => { cancelled = true; };
  }, [storageKey]);

  // Opened from an alert hit (Alerts inbox): apply that alert's settings once,
  // after the page's own restore has run.
  useEffect(() => {
    const pending = takeAlertApply(storageKey);
    if (!pending) return;
    const t = setTimeout(() => { try { apply(pending.config); } catch { /* page rejected it */ } }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const save = () => {
    const nm = name.trim() || `Preset ${presets.length + 1}`;
    let config: any;
    try { config = capture(); } catch { return; }
    const next = [...presets.filter((p) => p.name !== nm), { id: `pp-${Date.now()}`, name: nm, config, dataMode: BOOT_DATA_MODE }];
    setPresets(next);
    saveServerPref(storageKey, next);
    setName("");
  };
  const remove = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    saveServerPref(storageKey, next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Hinted id="shared-pagepresets-open"><PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={`h-7 px-2 text-[11px] gap-1 ${className}`} data-testid={testIdPrefix}>
          <Bookmark className="w-3 h-3" />
          {label}{shown.length > 0 ? ` (${shown.length})` : ""}
        </Button>
      </PopoverTrigger></Hinted>
      <PopoverContent className="w-72 p-2 space-y-2" align="end">
        <div className="flex gap-1">
          <Hinted id="shared-pagepresets-name"><Input
            placeholder="Save current as…"
            className="h-7 text-[11px] flex-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") save(); }}
            data-testid={`${testIdPrefix}-name`}
          /></Hinted>
          <Hinted id="shared-pagepresets-save"><Button variant="outline" size="sm" className="h-7 px-2 text-[10px] gap-1" onClick={save} data-testid={`${testIdPrefix}-save`}>
            <Plus className="w-3 h-3" />
            Save
          </Button></Hinted>
        </div>
        {builtins.length > 0 && (
          <div className="space-y-0.5 pb-1 border-b border-border" data-testid={`${testIdPrefix}-builtins`}>
            <div className="text-[10px] text-muted-foreground px-1">Built-in</div>
            {builtins.map((b) => (
              <Hinted key={b.name} id="shared-pagepresets-builtin" hint={b.title ? { ...SHARED_WIDGET_HINTS["shared-pagepresets-builtin"], read: b.title } : undefined} side="right"><button
                className="w-full text-left truncate px-1 py-0.5 rounded hover:bg-accent hover:text-primary text-[11px]"
                onClick={() => { apply(b.config); setOpen(false); }}
                data-testid={`${testIdPrefix}-builtin-${b.name.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}`}
              >
                {b.name}
              </button></Hinted>
            ))}
          </div>
        )}
        {shown.length === 0 ? (
          <div className="text-[10px] text-muted-foreground">
            No presets yet — configure the page, then save the setup to recall it in one click on any computer.
          </div>
        ) : (
          <div className="space-y-0.5 max-h-64 overflow-y-auto">
            {shown.map((p) => (
              <div key={p.id} className="flex items-center gap-1 px-1 py-0.5 rounded hover:bg-accent group text-[11px]">
                <Hinted id="shared-pagepresets-apply" hint={{ ...SHARED_WIDGET_HINTS["shared-pagepresets-apply"], read: `Applies "${p.name}".` }} side="right"><button
                  className="flex-1 min-w-0 text-left [overflow-wrap:anywhere] hover:text-primary"
                  onClick={() => { apply(p.config); setOpen(false); }}
                  data-testid={`${testIdPrefix}-apply-${p.name}`}
                >
                  {p.name}
                </button></Hinted>
                <ModeChip mode={p.dataMode} testId={`${testIdPrefix}-mode-${p.name}`} />
                <Hinted id="shared-pagepresets-delete" hint={{ ...SHARED_WIDGET_HINTS["shared-pagepresets-delete"], read: `Deletes "${p.name}".` }} side="right"><button
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-destructive"
                  onClick={() => remove(p.id)}
                  aria-label={`Delete preset "${p.name}"`}
                  data-testid={`${testIdPrefix}-delete-${p.name}`}
                >
                  <X className="w-3 h-3" />
                </button></Hinted>
              </div>
            ))}
          </div>
        )}
        <OtherModeToggle count={presets.filter((p) => foreignModeLabel(p.dataMode)).length} className="pt-1 border-t border-border" />
      </PopoverContent>
    </Popover>
  );
}
