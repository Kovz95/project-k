// A promise with a time limit, for jobs that must end whatever they wait on (the yield correlation build: its
// 2026-12-20 23:30 run waited over 40 minutes on something, with nothing to show where).

/** The error `withinLimit` rejects with. */
export class LimitError extends Error {}

/** `p`, or a LimitError saying what took over `ms`. The work itself isn't stopped. */
export function withinLimit<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LimitError(`${what} took over ${Math.round(ms / 1000)} s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
