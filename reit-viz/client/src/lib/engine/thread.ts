// Putting a thread's indicators on the engine (docs/one-indicator-library-plan.md steps 3 and 4): once the engine has
// started in the thread, one small reading checks that it answers, then the door (./charts) computes with it there. The
// page does it at boot (./chartsBoot), each research worker before its first job (./worker), and viz's server jobs at
// their start (server/engine.ts engineOnNode).
import { chartsEngine } from "./charts";
import { engineSeries } from "./index";

/** Checks the started engine answers, then turns this thread's door on. Throws when it doesn't answer. The engine's first
 *  call pays once for what every later one reuses (about 7 ms in Chrome): better paid here than by the first chart. */
export function engineOnInThread(): void {
  const warm = engineSeries("rsi(14)", Float64Array.from({ length: 64 }, (_, i) => 100 + Math.sin(i / 3)));
  if (!Number.isFinite(warm[63])) throw new Error("the engine's first reading came back empty");
  chartsEngine(true);
}
