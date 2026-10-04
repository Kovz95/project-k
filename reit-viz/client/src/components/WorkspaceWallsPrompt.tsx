// After a named workspace load: if the workspace carries a Chart Walls snapshot
// that differs from today's walls, ask whether to restore it. Walls are a
// global library, so a load never replaces them without asking
// (docs/workspaces-verify-plan.md §4, option A).
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { getWallsOffer, setWallsOffer, type WallsOffer } from "@/lib/workspaceIO";
import { loadWalls, saveWalls, type Wall } from "@/lib/walls";
import { useToast } from "@/hooks/use-toast";

export default function WorkspaceWallsPrompt() {
  const [offer, setOffer] = useState<WallsOffer | null>(null);
  const [current, setCurrent] = useState<Wall[]>([]);
  const { toast } = useToast();

  useEffect(() => {
    const check = () => {
      const o = getWallsOffer();
      if (!o) return;
      setOffer(o);
      loadWalls().then(setCurrent).catch(() => setCurrent([]));
    };
    check();
    window.addEventListener("reit-viz:workspace-loaded", check);
    return () => window.removeEventListener("reit-viz:workspace-loaded", check);
  }, []);

  if (!offer) return null;
  const close = () => { setWallsOffer(null); setOffer(null); };
  const restore = () => {
    saveWalls(offer.walls);
    toast({ title: "Walls restored", description: `${offer.walls.length} wall${offer.walls.length === 1 ? "" : "s"} from "${offer.workspaceName ?? "workspace"}"` });
    close();
  };
  const names = (ws: Wall[]) => ws.map((w) => w.name).join(", ") || "none";

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="sm:max-w-[460px]" data-testid="walls-offer">
        <DialogHeader>
          <DialogTitle className="text-sm">Restore Chart Walls from this workspace?</DialogTitle>
        </DialogHeader>
        <div className="text-xs space-y-2 text-muted-foreground">
          <p>
            <span className="text-foreground font-medium">"{offer.workspaceName ?? "Workspace"}"</span> was saved with{" "}
            {offer.walls.length} wall{offer.walls.length === 1 ? "" : "s"}: {names(offer.walls)}.
          </p>
          <p>Your current walls: {current.length} — {names(current)}.</p>
          <p>Restoring replaces your current walls (definitions, tiles, overrides, indicators, periods). Keeping leaves them as they are.</p>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={close} data-testid="walls-offer-keep">Keep current walls</Button>
          <Button size="sm" className="h-7 text-xs" onClick={restore} data-testid="walls-offer-restore">Restore walls</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
