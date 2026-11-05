// Reconstructed from recovered-bundle/PresetBar-B4InBSQb.js on 2025-01-31

import { useState, useEffect, useRef, useCallback } from "react";
import { useOptimizerPresets } from "@/lib/optimizerPresets";
import { foreignModeLabel } from "@/lib/dataMode";
import { OtherModeToggle, useModeItemFilter } from "@/components/ModeTag";
import { takeAlertApply, alertPresetKey } from "@/lib/alerts";
import { Hinted } from "@/components/Hinted";
import { SHARED_WIDGET_HINTS } from "@/lib/hints/sharedWidgets";

const EPHEMERAL_KEYS = new Set([
  "selectedTicker",
  "pairTickerA",
  "pairTickerB",
  "results",
  "gridResults",
  "expandedTicker",
  "expandedGridTicker",
  "sortBy",
  "runSort",
  "gridLongSort",
  "gridShortSort",
  "evalResult",
  "evalTriggerKey",
  "evalFilterKeys",
]);

function stripEphemeral(inputs: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(inputs)) {
    if (!EPHEMERAL_KEYS.has(key)) cleaned[key] = val;
  }
  return cleaned;
}

interface PresetBarProps {
  kind: string;
  captureInputs: () => Record<string, unknown>;
  applyInputs: (inputs: Record<string, unknown>) => void;
}

function PresetBar({ kind, captureInputs, applyInputs }: PresetBarProps) {
  const presetsHook = useOptimizerPresets(kind);
  const presets = presetsHook.presets ?? [];
  const { addPreset, updatePreset, deletePreset } = presetsHook;

  // Opened from an alert hit (Alerts inbox): apply that alert's settings once,
  // after the page's own restore has run (same contract as PagePresets; the
  // alert stores presetKey `optimizer:<kind>`).
  useEffect(() => {
    const pending = takeAlertApply(alertPresetKey(kind));
    if (!pending) return;
    const t = setTimeout(() => { try { applyInputs(pending.config as Record<string, unknown>); } catch { /* page rejected it */ } }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const [selectedId, setSelectedId] = useState("");
  const [savingNew, setSavingNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [appliedLabel, setAppliedLabel] = useState<string | null>(null);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selectedId && !presets.find((p: any) => p.id === selectedId)) setSelectedId("");
  }, [presets, selectedId]);

  useEffect(() => {
    if (savingNew && newNameInputRef.current) newNameInputRef.current.focus();
  }, [savingNew]);

  useEffect(() => {
    if (renaming && renameInputRef.current) renameInputRef.current.focus();
  }, [renaming]);

  const selectedPreset = presets.find((p: any) => p.id === selectedId);

  const handleApply = useCallback(() => {
    if (selectedPreset) {
      applyInputs(selectedPreset.inputs);
      setAppliedLabel(selectedPreset.name);
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
      flashTimerRef.current = setTimeout(() => setAppliedLabel(null), 2000);
    }
  }, [selectedPreset, applyInputs]);

  const handleSaveNew = useCallback(() => {
    const name = newName.trim();
    if (!name) return;
    const raw = captureInputs();
    const cleaned = stripEphemeral(raw);
    const saved = addPreset(name, cleaned);
    setSelectedId(saved.id);
    setSavingNew(false);
    setNewName("");
  }, [newName, captureInputs, addPreset]);

  const handleSaveNewKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") handleSaveNew();
      if (e.key === "Escape") { setSavingNew(false); setNewName(""); }
    },
    [handleSaveNew]
  );

  const handleStartRename = useCallback(() => {
    if (selectedPreset) {
      setRenameName(selectedPreset.name);
      setRenaming(true);
      setConfirmDelete(false);
    }
  }, [selectedPreset]);

  const handleRenameConfirm = useCallback(() => {
    const name = renameName.trim();
    if (!name || !selectedPreset) {
      setRenaming(false);
      return;
    }
    updatePreset(selectedPreset.id, { name });
    setRenaming(false);
    setRenameName("");
  }, [renameName, selectedPreset, updatePreset]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") handleRenameConfirm();
      if (e.key === "Escape") { setRenaming(false); setRenameName(""); }
    },
    [handleRenameConfirm]
  );

  const handleDelete = useCallback(() => {
    if (selectedPreset) {
      deletePreset(selectedPreset.id);
      setSelectedId("");
      setConfirmDelete(false);
    }
  }, [selectedPreset, deletePreset]);

  // Presets saved in the other data mode: labelled, and hidden by the app-wide toggle.
  const modeFilter = useModeItemFilter();
  const shownPresets = presets.filter((p: any) => modeFilter.keep(p.dataMode) || p.id === selectedId);
  const hasPresets = shownPresets.length > 0;

  return (
    <div className="flex items-center gap-2 px-4 py-1.5 border-b border-border bg-card/80 flex-wrap">
      <span className="text-[10px] font-mono text-muted-foreground font-semibold shrink-0">
        Presets:
      </span>
      <Hinted id="shared-preset-select"><select
        className="text-[10px] font-mono bg-background border border-border rounded px-2 py-0.5 text-foreground max-w-[160px] min-w-[120px] disabled:opacity-50"
        value={selectedId}
        onChange={(e) => {
          setSelectedId(e.target.value);
          setRenaming(false);
          setConfirmDelete(false);
        }}
        disabled={!hasPresets}
        data-testid="shared-preset-select"
      >
        <option value="">{hasPresets ? "— select preset —" : "No presets saved"}</option>
        {shownPresets.map((p: any) => (
          <option key={p.id} value={p.id}>
            {p.name}{foreignModeLabel(p.dataMode) ? ` · ${foreignModeLabel(p.dataMode)}` : ""}
          </option>
        ))}
      </select></Hinted>
      <OtherModeToggle count={presets.filter((p: any) => foreignModeLabel(p.dataMode)).length} className="shrink-0" />
      <Hinted id="shared-preset-apply" hint={selectedPreset ? { ...SHARED_WIDGET_HINTS["shared-preset-apply"], read: `Applies "${selectedPreset.name}".` } : undefined}><button
        className="text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-foreground hover:bg-accent disabled:opacity-40 transition-colors shrink-0"
        onClick={handleApply}
        disabled={!selectedId}
        data-testid="shared-preset-apply"
      >
        Apply
      </button></Hinted>
      {appliedLabel && (
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 animate-in fade-in shrink-0">
          Applied: {appliedLabel}
        </span>
      )}
      {savingNew ? (
        <span className="flex items-center gap-1 shrink-0">
          <Hinted id="shared-preset-name"><input
            ref={newNameInputRef}
            className="text-[10px] font-mono bg-background border border-primary rounded px-2 py-0.5 text-foreground w-[140px] outline-none"
            placeholder="Preset name…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={handleSaveNewKeyDown}
            data-testid="shared-preset-name"
          /></Hinted>
          <Hinted id="shared-preset-save-confirm"><button
            className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            onClick={handleSaveNew}
            disabled={!newName.trim()}
            data-testid="shared-preset-save-confirm"
          >
            Save
          </button></Hinted>
          <Hinted id="shared-preset-save-cancel"><button
            className="text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
            onClick={() => { setSavingNew(false); setNewName(""); }}
            data-testid="shared-preset-save-cancel"
          >
            ✕
          </button></Hinted>
        </span>
      ) : (
        <Hinted id="shared-preset-save-new"><button
          className="text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-foreground hover:bg-accent transition-colors shrink-0"
          onClick={() => { setSavingNew(true); setRenaming(false); setConfirmDelete(false); }}
          data-testid="shared-preset-save-new"
        >
          Save current…
        </button></Hinted>
      )}
      {selectedId && !savingNew && (
        renaming ? (
          <span className="flex items-center gap-1 shrink-0">
            <Hinted id="shared-preset-rename-name"><input
              ref={renameInputRef}
              className="text-[10px] font-mono bg-background border border-primary rounded px-2 py-0.5 text-foreground w-[140px] outline-none"
              placeholder="New name…"
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              onKeyDown={handleRenameKeyDown}
              data-testid="shared-preset-rename-name"
            /></Hinted>
            <Hinted id="shared-preset-rename-confirm"><button
              className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              onClick={handleRenameConfirm}
              disabled={!renameName.trim()}
              data-testid="shared-preset-rename-confirm"
            >
              Save
            </button></Hinted>
            <Hinted id="shared-preset-rename-cancel"><button
              className="text-[10px] font-mono px-2 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => { setRenaming(false); setRenameName(""); }}
              data-testid="shared-preset-rename-cancel"
            >
              ✕
            </button></Hinted>
          </span>
        ) : (
          <Hinted id="shared-preset-rename" hint={{ ...SHARED_WIDGET_HINTS["shared-preset-rename"], read: `Renames "${selectedPreset?.name}".` }}><button
            className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground transition-colors shrink-0"
            onClick={handleStartRename}
            data-testid="shared-preset-rename"
          >
            ✏
          </button></Hinted>
        )
      )}
      {selectedId && !savingNew && !renaming && (
        confirmDelete ? (
          <span className="flex items-center gap-1 shrink-0 bg-red-500/10 border border-red-500/30 rounded px-2 py-0.5">
            <span className="text-[10px] font-mono text-red-400">
              Delete &quot;{selectedPreset?.name}&quot;?
            </span>
            <Hinted id="shared-preset-delete-yes"><button
              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-red-600 text-white hover:bg-red-700 transition-colors"
              onClick={handleDelete}
              data-testid="shared-preset-delete-yes"
            >
              Yes
            </button></Hinted>
            <Hinted id="shared-preset-delete-no"><button
              className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setConfirmDelete(false)}
              data-testid="shared-preset-delete-no"
            >
              No
            </button></Hinted>
          </span>
        ) : (
          <Hinted id="shared-preset-delete" hint={{ ...SHARED_WIDGET_HINTS["shared-preset-delete"], read: `Deletes "${selectedPreset?.name}".` }}><button
            className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border bg-background text-muted-foreground hover:text-red-400 transition-colors shrink-0"
            onClick={() => setConfirmDelete(true)}
            data-testid="shared-preset-delete"
          >
            🗑
          </button></Hinted>
        )
      )}
    </div>
  );
}

export { PresetBar, PresetBar as P };
export default PresetBar;
