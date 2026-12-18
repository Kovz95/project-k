// The engine in a research worker (docs/one-indicator-library-plan.md step 4). Each worker that computes indicators
// wraps its message handler in onEngine(): the engine starts once in the worker, before its first job, and from then on
// the door (./charts) computes with it there, as it does in the page. A worker whose engine doesn't start says why in the
// console and computes with the TypeScript, as before.
import { engineReady } from "./browser";
import { engineOnInThread } from "./thread";

let started: Promise<boolean> | null = null;
let settled = false;

/** Starts the engine in this worker and turns the door on (once). Resolves whether it is on. */
export function workerEngine(): Promise<boolean> {
  started ??= engineReady()
    .then(() => {
      engineOnInThread();
      return true;
    })
    .catch((e) => {
      console.error("This worker's indicator engine didn't start, so it computes with the TypeScript", e);
      return false;
    })
    .finally(() => {
      settled = true;
    });
  return started;
}

/** A worker's message handler that runs once the engine has started (or failed to), messages in the order they came.
 *  Once it has, each message is handled at once, as before. A handler that throws while messages wait still reaches the
 *  page's worker.onerror. */
export function onEngine<E>(handler: (e: E) => unknown): (e: E) => void {
  void workerEngine();
  return (e) => {
    if (settled) {
      handler(e);
      return;
    }
    void workerEngine().then(() => {
      try {
        handler(e);
      } catch (err) {
        setTimeout(() => {
          throw err;
        });
      }
    });
  };
}
