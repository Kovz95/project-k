// Import this first in a test whose made-up prices end "today". Their length, and so every price's random part, changed
// with the date, and a check about what those prices happen to do (a range a name is in now, an edge that comes out up)
// failed on some days: it stopped the deploys of 2026-12-29 and 2026-12-30, each for a change it had nothing to do with.
// The clock starts at this moment and then runs as usual, for the test and for the code it calls alike.
const START = Date.parse("2026-12-29T06:30:00Z");
const Real = globalThis.Date;
const shift = START - Real.now();

class FixedDate extends Real {
  constructor(...a: unknown[]) {
    if (a.length) super(...(a as [number]));
    else super(Real.now() + shift);
  }
  static now(): number { return Real.now() + shift; }
}
globalThis.Date = FixedDate as DateConstructor;
export {};
