// Reconstructed from recovered-bundle/index-CsG73Aq_.js on 2026-06-17
import { useState, useEffect } from "react";
import { defaultPatternSettings, type PatternSettings } from "@/lib/patternChoices";
// The settings' shape and defaults live in the pure ./patternChoices (the connector's tool reads them).
export { defaultPatternSettings, type PatternSettings } from "@/lib/patternChoices";


export interface RelevantPattern {
  id: string;
  label: string;
  direction: number;
  relevance: number;
  components: {
    confidence: number;
    recency: number;
    proximity: number;
  };
}

const STORAGE_KEY = "reit-viz.patterns.v1";


const subscribers = new Set<() => void>();

function loadStore(): Record<string, Partial<PatternSettings>> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let store: Record<string, Partial<PatternSettings>> = loadStore();

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {}
  for (const fn of subscribers) fn();
}

export function getPatternSettings(paneId: number | string): PatternSettings {
  return {
    ...defaultPatternSettings(),
    ...(store[paneId] ?? {}),
  };
}

export function setPatternSettings(paneId: number | string, patch: Partial<PatternSettings>) {
  const prev = store[paneId] ?? defaultPatternSettings();
  store[paneId] = {
    ...prev,
    ...patch,
  };
  persist();
}

export function usePatternSettings(
  paneId: number | string,
): readonly [PatternSettings, (patch: Partial<PatternSettings>) => void] {
  const [, force] = useState(0);
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    subscribers.add(fn);
    return () => {
      subscribers.delete(fn);
    };
  }, []);
  return [
    getPatternSettings(paneId),
    (patch: Partial<PatternSettings>) => setPatternSettings(paneId, patch),
  ] as const;
}

export function notifyPatternsSettingsChanged(paneId: number | string) {
  try {
    window.dispatchEvent(
      new CustomEvent("reit-viz:patterns-settings-changed", {
        detail: { paneId },
      }),
    );
  } catch {}
}
