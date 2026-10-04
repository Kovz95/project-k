// Cooperative yield for long main-thread sweeps (optimizer grids, per-ticker
// window scans). Awaiting this between chunks lets the browser paint and
// handle input, so a heavy run degrades instead of hard-locking the tab.
// Must be a macrotask — awaiting a resolved Promise never leaves the task.
export const yieldMain = () => new Promise<void>((r) => setTimeout(r, 0));

// Time-sliced variant for loops with many SHORT steps: yields only once
// `budgetMs` of work has accumulated since the last yield, so a hot loop stays
// responsive without paying a ~4 ms timer clamp per step.
export function createYielder(budgetMs = 40): () => Promise<void> {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < budgetMs) return;
    await yieldMain();
    last = performance.now();
  };
}
