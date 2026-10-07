// App-wide: a value that rounds to zero never prints as "-0", "-0.0", "-0.00"…
//
// ~1,100 call sites format with Number.prototype.toFixed (many as
// `${v >= 0 ? "+" : ""}${v.toFixed(2)}`), so a tiny negative such as -0.001
// showed "-0.00" ("Residual -0.00%", a Sharpe of -0.00, "-0.0" spreads). This
// wraps toFixed once, at startup, and only rewrites results that are exactly
// a negative zero — every other output is returned unchanged. Imported first
// in main.tsx so it is in place before any component renders.
const original = Number.prototype.toFixed;
const NEG_ZERO = /^-0(\.0+)?$/;
if (!(original as any).__noNegZero) {
  const patched = function (this: number, digits?: number): string {
    const s = original.call(this, digits);
    return NEG_ZERO.test(s) ? s.slice(1) : s;
  };
  (patched as any).__noNegZero = true;
  Object.defineProperty(Number.prototype, "toFixed", { value: patched, writable: true, configurable: true });
}
export {};
