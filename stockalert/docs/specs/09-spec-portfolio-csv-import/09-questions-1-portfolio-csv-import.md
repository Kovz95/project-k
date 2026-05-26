# Questions: Portfolio CSV Import (09) - Round 1

## Resolved

**R01. Should one file support both holdings and pairs?**
No. The import is mode-based. The user chooses either `Holdings CSV` or `Pairs CSV` before upload, and the file is validated against that mode only.

**R02. What happens when a pair row references symbols not already in the portfolio?**
The import auto-adds missing holdings for valid pair rows before inserting the pair. This behavior is specific to the import flow; the existing manual `AddPairToPortfolio` flow remains unchanged.

**R03. Should imports be all-or-nothing?**
No. The import uses partial-success semantics:

1. Valid new holdings/pairs are added.
2. Duplicates are skipped.
3. Invalid rows are reported back to the user.

One bad row does not fail the whole upload.

**R04. What is the maximum supported file size for v1?**
Up to 1,000 CSV data rows per upload. Files above that limit are rejected with a validation error.

**R05. How strict should template headers be?**
Keep the first version strict:

1. Holdings mode accepts `symbol` or `ticker`.
2. Pairs mode accepts `ticker1,ticker2`.

Do not support broader aliases like `stock`, `leg1`, `left`, or `right` in v1.

**R06. Where does the import UI live?**
In a dedicated `Import` tab on the existing portfolio page. It is not merged into the current Holdings or Pairs sections.

**R07. Should the backend validate that a symbol exists in stock metadata?**
No. This spec only validates CSV shape and symbol normalization. Unknown symbols are still allowed into `portfolio_stocks`, matching the current free-form holdings model.

**R08. How are duplicates classified?**
As skips, not errors:

1. Duplicate holdings already in the portfolio are skipped.
2. Duplicate pairs already in the portfolio are skipped.
3. Duplicate rows repeated within the same CSV are also skipped after normalization.

**R09. How are malformed rows classified?**
As errors. Examples:

1. Blank symbol in holdings mode
2. Missing `ticker1` or `ticker2` in pairs mode
3. Pair row where both legs normalize to the same ticker

These rows appear in the response error list and increment `invalid_rows`.

**R10. Why parse CSV in the web layer instead of sending raw file bytes to gRPC?**
The current app already uses Next.js server actions as the boundary between browser file inputs and gRPC calls. Parsing in the server-action layer keeps the proto contract typed and UI-agnostic, and avoids pushing raw file parsing into the gRPC service.

## Open

(none - round 1 product decisions are resolved)
