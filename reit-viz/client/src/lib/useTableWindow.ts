// Row windowing for a real <table>: the VirtualRows idea, keeping thead, sticky
// headers and column alignment. Spacer rows hold the scroll height, so every row
// stays reachable with a few dozen in the DOM. Short tables render in full.
import { useEffect, useMemo, useState } from "react";

const FULL_BELOW = 200;
const OVERSCAN = 12;

export interface TableWindow {
  /** Attach to the element that scrolls. */
  scrollRef: (el: HTMLElement | null) => void;
  /** Attach to <tbody>, so the real row height can be read. */
  bodyRef: (el: HTMLTableSectionElement | null) => void;
  first: number;
  last: number;
  padTop: number;
  padBottom: number;
}

export function useTableWindow(
  count: number,
  estimate: number,
  /** One row taller than the rest, such as an expanded detail row. */
  extra?: { index: number; height: number } | null,
): TableWindow {
  const [el, scrollRef] = useState<HTMLElement | null>(null);
  const [body, bodyRef] = useState<HTMLTableSectionElement | null>(null);
  const [top, setTop] = useState(0);
  const [view, setView] = useState(800);
  const [rowH, setRowH] = useState(estimate);

  useEffect(() => {
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setTop(el.scrollTop);
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(() => setView(el.clientHeight || 800));
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [el]);

  const windowed = count > FULL_BELOW;
  // Read a live row, so the spacers match the real height.
  useEffect(() => {
    if (!windowed || !body) return;
    const row = body.querySelector<HTMLElement>("tr:not([data-spacer])");
    const h = row?.getBoundingClientRect().height ?? 0;
    if (h > 0 && Math.abs(h - rowH) > 0.25) setRowH(h);
  }, [windowed, body, count, rowH]);

  return useMemo(() => {
    const base = { scrollRef, bodyRef };
    if (!windowed) return { ...base, first: 0, last: count, padTop: 0, padBottom: 0 };
    const past = extra && top > (extra.index + 1) * rowH + extra.height ? extra.height : 0;
    const first = Math.max(0, Math.min(count, Math.floor((top - past) / rowH) - OVERSCAN));
    const last = Math.min(count, Math.ceil((top - past + view) / rowH) + OVERSCAN);
    return {
      ...base,
      first,
      last,
      padTop: first * rowH + (extra && extra.index < first ? extra.height : 0),
      padBottom: (count - last) * rowH + (extra && extra.index >= last ? extra.height : 0),
    };
  }, [windowed, count, top, view, rowH, extra?.index, extra?.height]);
}
