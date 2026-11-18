import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWorkspaceSync } from "./workspaceContext";

/** Grid split fractions: an array of positive finite numbers. */
export const isFracArray = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0);

// One width model for every drag-resizable side panel (docs/fit-to-window-plan.md §4).
//
// Two widths:
//   - `wanted`: what the user dragged to (persisted per panel).
//   - `width`:  what is shown = `wanted` clamped to the space the panel's parent
//     row actually has. When the window shrinks the panel shrinks with it
//     (down to `minWidth`) instead of crushing or covering the chart next to it,
//     and when the window grows back the panel returns to `wanted`.
//
// The available maximum is the smallest of `maxWidth`, `maxFraction` of the
// parent's width, and the parent's width minus `reserve` (room kept for the
// content beside the panel).

export interface ResizableWidthOptions {
  /** localStorage key; omit to not persist. */
  storageKey?: string;
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
  /** Which edge the panel is docked to. The drag handle sits on the opposite edge. */
  side?: "left" | "right";
  /** Largest share of the parent row the panel may take (0–1). */
  maxFraction?: number;
  /** Pixels of the parent row always left for the neighbouring content. */
  reserve?: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function useResizableWidth({
  storageKey,
  defaultWidth,
  minWidth = 200,
  maxWidth = 680,
  side = "right",
  maxFraction = 0.5,
  reserve = 360,
}: ResizableWidthOptions) {
  const [wanted, setWanted] = useState<number>(() => {
    if (storageKey) {
      try {
        const saved = localStorage.getItem(storageKey);
        const n = saved ? parseInt(saved, 10) : NaN;
        if (!Number.isNaN(n)) return clamp(n, minWidth, maxWidth);
      } catch {
        /* storage unavailable: use the default */
      }
    }
    return clamp(defaultWidth, minWidth, maxWidth);
  });

  // The dragged width also rides the workspace (entry `panelw:<storageKey>`).
  useWorkspaceSync(storageKey ? "panelw:" + storageKey : null, wanted, (v) => setWanted(clamp(v, minWidth, maxWidth)), {
    valid: (v): v is number => typeof v === "number" && Number.isFinite(v),
    isDefault: (v) => v === clamp(defaultWidth, minWidth, maxWidth),
  });

  // Width of the parent row, tracked live.
  const ref = useRef<HTMLDivElement | null>(null);
  const [parentW, setParentW] = useState<number>(() => (typeof window !== "undefined" ? window.innerWidth : 1920));
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const measure = () => setParentW(parent.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  const availMax = Math.max(minWidth, Math.min(maxWidth, parentW * maxFraction, parentW - reserve));
  const width = clamp(wanted, minWidth, availMax);

  // Drag. Starts from the SHOWN width so a squeezed panel doesn't jump.
  const drag = useRef<{ x: number; w: number } | null>(null);
  const availRef = useRef(availMax);
  availRef.current = availMax;
  const widthRef = useRef(width);
  widthRef.current = width;

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    drag.current = { x: e.clientX, w: widthRef.current };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    e.preventDefault();
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x;
      // Right-docked: handle on the LEFT edge, moving left widens. Left-docked: the reverse.
      const next = side === "right" ? drag.current.w - dx : drag.current.w + dx;
      setWanted(clamp(next, minWidth, availRef.current));
    };
    const onUp = () => {
      if (!drag.current) return;
      drag.current = null;
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [side, minWidth]);

  const reset = useCallback(() => setWanted(clamp(defaultWidth, minWidth, maxWidth)), [defaultWidth, minWidth, maxWidth]);

  // Keyboard on the focused handle: arrows nudge by 16 px.
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const grow = (e.key === "ArrowLeft") === (side === "right");
      setWanted(clamp(widthRef.current + (grow ? 16 : -16), minWidth, availRef.current));
    },
    [side, minWidth],
  );

  useEffect(() => {
    if (!storageKey) return;
    try {
      localStorage.setItem(storageKey, String(Math.round(wanted)));
    } catch {
      /* storage unavailable: width just won't persist */
    }
  }, [storageKey, wanted]);

  const handleProps = {
    onPointerDown,
    onDoubleClick: reset,
    onKeyDown,
    tabIndex: 0,
    role: "separator" as const,
    "aria-orientation": "vertical" as const,
    "aria-valuenow": Math.round(width),
    "aria-valuemin": minWidth,
    "aria-valuemax": Math.round(availMax),
    title: "Drag to resize · double-click to reset",
  };

  return { ref, width, wanted, availMax, handleProps, reset };
}
