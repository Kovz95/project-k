// The Long/Short Book's choices and its Matrix's view defaults, pure (no store, no React), so the connector's settings
// (server/mcp/pageTools.ts) read the page's own. lib/bookStore re-exports the Book's; components/book/BookMatrix
// builds its view's default from the Matrix's.
export const BOOK_WINDOWS = [60, 120, 252, 504] as const;
export const BOOK_TOPKS = [3, 5, 10] as const;
export const BOOK_FREQS = ["daily", "weekly"] as const;

/** The Matrix's Correlation view as it opens: longs × shorts, in book order, weighted by size where every position
 *  has one. */
export const MATRIX_CORR_DEFAULTS = { shape: "ls", order: "book", weighting: "size" } as const;
export const MATRIX_SHAPES = ["ls", "all"] as const;
export const MATRIX_ORDERS = ["book", "hedged"] as const;
export const MATRIX_WEIGHTINGS = ["equal", "size"] as const;
