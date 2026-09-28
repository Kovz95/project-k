// Launcher card section for one wall (docs/chart-wall-plan.md §5): open every
// page as a positioned, chrome-less pop-up (Window Management API when the
// browser has it), live status per page over the BroadcastChannel, close all,
// per-page screen assignment, remembered positions.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, XSquare, Monitor, RotateCcw, Copy, Grid2x2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { wallPageUrl, wallOverviewUrl, type Wall } from "@/lib/walls";
import { postWall } from "@/lib/wallChannel";
import {
  useWallWindows, openWall, openWallPage, closeWall, getScreens, hasWindowManagement, screensFingerprint, currentScreen,
  loadScreenAssignment, saveScreenAssignment, loadWindowMemory, forgetWindowMemory, type ScreenInfo,
} from "@/lib/wallWindows";

export default function WallLauncher({ wall, pages }: { wall: Wall; pages: number }) {
  const [screens, setScreens] = useState<ScreenInfo[] | null>(null);
  const fingerprint = useMemo(() => (screens ? screensFingerprint(screens) : screensFingerprint([currentScreen()])), [screens]);
  const live = useWallWindows(wall.id, fingerprint);
  const [note, setNote] = useState<string>("");
  const [assign, setAssign] = useState<Record<string, number>>(() => loadScreenAssignment(wall.id));
  const [copied, setCopied] = useState(false);
  const urls = useMemo(() => Array.from({ length: pages }, (_, k) => wallPageUrl(wall.id, k, true)), [wall.id, pages]);
  const remembered = useMemo(() => { const m = loadWindowMemory(wall.id); return m && m.fingerprint === fingerprint ? Object.keys(m.pages).length : 0; }, [wall.id, fingerprint, live.size]);

  // Screens are only readable after the permission prompt (user gesture);
  // if it was granted earlier, this resolves silently.
  useEffect(() => {
    let alive = true;
    if (!hasWindowManagement()) return;
    (async () => {
      try {
        const st: any = await (navigator as any).permissions?.query?.({ name: "window-management" });
        if (st?.state === "granted") { const s = await getScreens(); if (alive && s) setScreens(s); }
      } catch {}
    })();
    return () => { alive = false; };
  }, []);

  const liveSet = useMemo(() => new Set(live.keys()), [live]);
  const openAll = useCallback(async () => {
    setNote("Opening…");
    const res = await openWall(wall.id, pages, liveSet, { positioned: true });
    if (res.positioned && hasWindowManagement()) { const s = await getScreens(); if (s) setScreens(s); }
    // Presence arrives over the channel; report what actually appeared.
    setTimeout(() => {
      const missing = res.opened.filter((k) => !liveSet.has(k) && !document.querySelector(`[data-testid="wall-live-${wall.id}-${k + 1}"][data-live="1"]`));
      setNote(missing.length
        ? `${res.opened.length - missing.length} of ${res.opened.length} opened${res.skipped.length ? `, ${res.skipped.length} already open` : ""}. Pop-ups were blocked for ${missing.length} — allow pop-ups for this site (address-bar icon) and click again, or open the missing pages one by one.`
        : `${res.opened.length} opened${res.skipped.length ? `, ${res.skipped.length} already open` : ""}${res.screens > 1 ? ` across ${res.screens} screens` : ""}.`);
    }, 2500);
  }, [wall.id, pages, liveSet]);

  const setPageScreen = (k: number, si: number) => {
    const next = { ...assign, [String(k)]: si };
    setAssign(next);
    saveScreenAssignment(wall.id, next);
  };
  const copyUrls = async () => {
    try { await navigator.clipboard.writeText(urls.join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch {}
  };

  return (
    <div className="space-y-1.5" data-testid={`wall-launcher-${wall.id}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={openAll} title="Open every page as a chrome-less window (placed across your monitors when the browser allows)" data-testid={`wall-open-all-${wall.id}`}>
          <ExternalLink className="w-3 h-3" /> Open all
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => { closeWall(wall.id); setNote("Close sent."); }} disabled={live.size === 0} title="Close every open window of this wall" data-testid={`wall-close-all-${wall.id}`}>
          <XSquare className="w-3 h-3" /> Close all
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => postWall({ type: "refresh", wallId: wall.id })} disabled={live.size === 0} title="Re-fetch tile data in every open window">
          <RotateCcw className="w-3 h-3" /> Refresh
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={copyUrls} title="Copy every page URL (kiosk) to the clipboard">
          <Copy className="w-3 h-3" /> {copied ? "Copied" : "Copy URLs"}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => window.open(wallOverviewUrl(wall.id, true), `reit-viz-wall-${wall.id}-overview`, "popup=1,noopener,width=1600,height=900")} title="Every name of this wall as sparkline thumbnails on one screen" data-testid={`wall-overview-${wall.id}`}>
          <Grid2x2 className="w-3 h-3" /> Overview
        </Button>
        <span className="text-muted-foreground" data-testid={`wall-live-count-${wall.id}`}>{live.size}/{pages} open</span>
        {screens && screens.length > 1 && <span className="text-muted-foreground flex items-center gap-1"><Monitor className="w-3 h-3" /> {screens.length} screens</span>}
        {remembered > 0 && (
          <button className="text-muted-foreground hover:text-foreground underline" onClick={() => { forgetWindowMemory(wall.id); setNote("Positions forgotten."); }} title="Forget the remembered window positions for this monitor layout">
            {remembered} position{remembered === 1 ? "" : "s"} remembered
          </button>
        )}
        {note && <span className="text-muted-foreground" data-testid={`wall-launch-note-${wall.id}`}>{note}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {urls.map((u, k) => {
          const isLive = live.has(k);
          return (
            <span key={k} className="inline-flex items-stretch rounded border border-border overflow-hidden text-[11px] font-mono" data-testid={`wall-live-${wall.id}-${k + 1}`} data-live={isLive ? "1" : "0"}>
              <a
                href={u}
                target={`reit-viz-wall-${wall.id}-${k}`}
                className="px-2 h-6 inline-flex items-center gap-1 hover:bg-accent"
                title={isLive ? `Page ${k + 1} is open — click focuses it` : `Open page ${k + 1} as a tab`}
                onClick={(e) => { if (isLive) { e.preventDefault(); postWall({ type: "goto", wallId: wall.id, page: k }); } }}
                data-testid={`wall-page-link-${wall.id}-${k + 1}`}
              >
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${isLive ? "bg-emerald-400" : "bg-muted-foreground/30"}`} />
                {k + 1}
              </a>
              {!isLive && (
                <button className="px-1 border-l border-border/60 text-muted-foreground hover:text-foreground hover:bg-accent" onClick={() => openWallPage(wall.id, k, null)} title={`Open page ${k + 1} as a pop-up`} data-testid={`wall-page-pop-${wall.id}-${k + 1}`}>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
              {screens && screens.length > 1 && (
                <select
                  className="h-6 bg-background border-l border-border/60 text-[10px] px-0.5"
                  value={assign[String(k)] ?? k % screens.length}
                  onChange={(e) => setPageScreen(k, parseInt(e.target.value, 10))}
                  title="Screen for this page on the next Open all"
                  data-testid={`wall-page-screen-${wall.id}-${k + 1}`}
                >
                  {screens.map((s, i) => <option key={i} value={i}>{s.label || `screen ${i + 1}`}{s.isPrimary ? " ★" : ""}</option>)}
                </select>
              )}
            </span>
          );
        })}
        <a href={`#/wall/${encodeURIComponent(wall.id)}/1`} className="px-2 h-6 inline-flex items-center text-[11px] text-muted-foreground hover:text-foreground" data-testid={`wall-open-here-${wall.id}`}>
          open here →
        </a>
      </div>
    </div>
  );
}
