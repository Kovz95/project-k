// Direction Ranks (reit-viz/docs/signal-performance-and-direction-ranks-plan.md §6): the page's
// reads, and following a group. The lists come from the hourly job (server/directionRanks); nothing
// here scores anything.
//
// Written in viz, not ported from the Next UI. Callable through the bridge as
// POST /api/sa/direction-actions/<fn> (./index.ts).
import type { DirectionView } from "../../directionRanks";

export type { DirectionPayload, DirectionView } from "../../directionRanks";

// Loaded when first asked: it opens viz's database, which this bridge otherwise never touches.
const job = () => import("../../directionRanks");

export async function getDirectionRanks(key: string): Promise<DirectionView> {
  return (await job()).directionView(key);
}

/** Opens a group: it is kept up to date from now on, and run now when it is behind. `force`: run it whatever. */
export async function followDirectionRanks(key: string, label: string, force?: boolean): Promise<DirectionView> {
  const j = await job();
  j.followDirectionGroup(key, label, force === true);
  return j.directionView(key);
}

export interface DirectionPortfolio { id: string; name: string; count: number; pairs: string[] }

/** The alert portfolios: for the group picker, and for "pairs I hold". */
export async function getDirectionPortfolios(): Promise<DirectionPortfolio[]> {
  return (await (await job()).alertPortfolios()).map((p) => ({ id: p.id, name: p.name, count: p.names.length, pairs: p.pairs }));
}
