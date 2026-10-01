/**
 * Line / level crossing primitive shared by the screeners and Charts.
 *
 * A cross = the close changes side of the line between two consecutive bars:
 * at/below → above is "up", at/above → below is "down". Works for flat levels and
 * sloped lines alike (pass the line's value at each bar).
 */
export function detectCrossDirection(
  prevClose: number,
  currClose: number,
  prevLevel: number,
  currLevel: number,
): "up" | "down" | null {
  if (![prevClose, currClose, prevLevel, currLevel].every(Number.isFinite)) return null;
  const before = prevClose - prevLevel;
  const after = currClose - currLevel;
  if (before <= 0 && after > 0) return "up";
  if (before >= 0 && after < 0) return "down";
  return null;
}
