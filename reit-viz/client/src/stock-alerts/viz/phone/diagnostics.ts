// TEMPORARY (2026-12-08): reports what the iPhone app sees, to find why its tab
// bar ignores taps on the device (Chrome can't reproduce it). On load, on
// viewport changes, and on every touch: the screen and viewport sizes, the
// safe-area insets, where the tab bar is drawn, where the touch landed and what
// is under it, and whether a tap changed the page. Sent to
// server/stockAlerts/vizActions/phone-diag-actions.ts. Remove with it.
import { reportPhoneDiagnostics } from "./phone-diag-actions";

type Entry = Record<string, unknown>;

const describe = (el: Element | null): string => {
  if (!el) return "none";
  const testid = (el as HTMLElement).dataset?.testid;
  const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 24);
  return `${el.tagName.toLowerCase()}${testid ? `[${testid}]` : ""}${text ? ` "${text}"` : ""}`;
};

const rect = (sel: string) => {
  const r = document.querySelector(sel)?.getBoundingClientRect();
  return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) } : null;
};

/** Where a fixed element at top 0 is reported (62 in the iOS 27.2 state that broke taps). */
function fixedTop(): number {
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;pointer-events:none";
  document.body.appendChild(d);
  const v = Math.round(d.getBoundingClientRect().top);
  d.remove();
  return v;
}

function insets(): { top: number; bottom: number } {
  const probe = (side: string) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;left:0;top:0;width:0;height:env(safe-area-inset-${side});pointer-events:none`;
    document.body.appendChild(d);
    const v = Math.round(d.getBoundingClientRect().height);
    d.remove();
    return v;
  };
  return { top: probe("top"), bottom: probe("bottom") };
}

function metrics(): Entry {
  const vv = window.visualViewport;
  return {
    iw: innerWidth,
    ih: innerHeight,
    ch: document.documentElement.clientHeight,
    sw: screen.width,
    sh: screen.height,
    vvh: vv ? Math.round(vv.height) : null,
    vvTop: vv ? Math.round(vv.offsetTop) : null,
    env: insets(),
    fixedTop: fixedTop(),
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? null,
    app: rect('[data-testid="phone-app"]'),
    tabs: rect('[data-testid="phone-tabs"]'),
    more: rect('[data-testid="phone-tab-more"]'),
    standalone: matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    dpr: devicePixelRatio,
  };
}

let started = false;

export function startPhoneDiagnostics(): void {
  if (started) return;
  started = true;
  const buf: Entry[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    if (!buf.length) return;
    void reportPhoneDiagnostics(buf.splice(0, buf.length)).catch(() => {});
  };
  const push = (e: Entry) => {
    buf.push({ ...e, hash: location.hash, t: Math.round(performance.now()) });
    if (buf.length >= 40) flush();
    else timer ??= setTimeout(flush, 2500);
  };

  setTimeout(() => push({ kind: "load", ua: navigator.userAgent, ...metrics() }), 1500);
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  const onResize = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => push({ kind: "resize", ...metrics() }), 400);
  };
  window.addEventListener("resize", onResize);
  window.visualViewport?.addEventListener("resize", onResize);

  const touchAt = (kind: string, x: number, y: number, target: EventTarget | null) =>
    push({
      kind,
      x: Math.round(x),
      y: Math.round(y),
      target: describe(target as Element | null),
      under: describe(document.elementFromPoint(x, y)),
      tabs: rect('[data-testid="phone-tabs"]'),
      ih: innerHeight,
      vvTop: window.visualViewport ? Math.round(window.visualViewport.offsetTop) : null,
    });
  window.addEventListener(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      if (t) touchAt("touch", t.clientX, t.clientY, e.target);
    },
    { capture: true, passive: true },
  );
  window.addEventListener("click", (e) => touchAt("click", e.clientX, e.clientY, e.target), { capture: true, passive: true });
  window.addEventListener("hashchange", () => push({ kind: "nav" }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}
