# Spec: Portfolio CSV Import (09)

## Goal

Allow a user to upload a CSV into an existing portfolio and bulk-add its contents as holdings and/or saved pairs. Today the portfolio UI supports stock search, comma-separated quick add, and manual pair creation, but not file import. Clients managing larger watchlists currently have to paste symbols manually and then re-create pairs one at a time. This spec adds a dedicated **Import** tab on the portfolio page with a mode-based CSV workflow: the user chooses whether the file contains holdings or pairs, uploads up to 1,000 rows, and the system imports valid rows with partial-success reporting. Pair imports automatically add any missing holdings before saving the pair.

## Scope

### In scope

- **Proto** (`proto/alert/v1/alert.proto`): add one bulk-import RPC on `AlertService` for portfolio CSV ingestion, plus request/response/result messages that support:
  - `portfolio_id`
  - import mode (`HOLDINGS` or `PAIRS`)
  - parsed row payloads (not raw file bytes)
  - partial-success summary counts
  - row-level error reporting
- **Go gRPC service** (`apps/grpc/alert_service/`): implement the portfolio import handler. It validates the portfolio, normalizes symbols, enforces the 1,000-row limit, auto-adds missing holdings for pair imports, skips duplicates, records row-level failures, updates `last_updated`, and returns the refreshed portfolio plus import summary.
- **Next.js server actions** (`apps/ui/web/actions/portfolio-actions.ts`): add a server action that accepts a `FormData`/uploaded file plus a selected import mode, parses CSV server-side, maps it to the proto request, calls the new RPC, and returns a plain serializable result object for the client.
- **Hooks** (`apps/ui/web/lib/hooks/usePortfolios.ts`): add a `useImportPortfolioCsv()` mutation that invalidates `PORTFOLIOS_KEY` on success.
- **UI** (`apps/ui/web/app/portfolios/`): add a separate `Import` tab to the portfolio workspace, with:
  - mode selector: `Holdings CSV` or `Pairs CSV`
  - file input accepting `.csv`
  - helper text showing the required template headers
  - import button
  - summary panel for added holdings, added pairs, skipped duplicates, and rejected rows
  - row-level error display for rejected rows
- **Validation/tests** across proto, Go handler, server action parsing, and UI interaction states.

### Out of scope

- **Mixed-mode files.** One upload is either holdings or pairs, chosen by the user before import.
- **XLSX, TSV, JSON, or drag-and-drop multi-format ingestion.** CSV only.
- **Background jobs / async processing.** Imports up to 1,000 rows run synchronously in the existing request path.
- **Replacing the existing quick-add/manual pair flows.** Those remain unchanged.
- **Creating portfolios as part of import.** The upload always targets an already selected portfolio.
- **Strict symbol existence validation against `stock_metadata` or exchange lists.** This spec validates CSV shape and symbol normalization only; it does not reject a symbol merely because it is unknown to market metadata.
- **Bulk delete / replace / sync semantics.** Import only adds holdings and pairs; it never removes existing ones.
- **Preview-before-commit.** The import executes immediately and returns a post-run summary. A dry-run mode is a follow-up if needed.

## Source excerpts

- `apps/grpc/alert_service/portfolio_handler.go:229-399` - existing holdings/pairs mutation handlers and current normalization rules.
- `proto/alert/v1/alert.proto:390-482` - current portfolio messages and RPCs.
- `apps/ui/web/actions/portfolio-actions.ts:48-94` - current portfolio server actions that wrap the existing RPCs.
- `apps/ui/web/lib/hooks/usePortfolios.ts:64-104` - existing mutation hooks and invalidation strategy.
- `apps/ui/web/app/portfolios/page.tsx:269-367` - current tabs and portfolio workspace layout; this is where the new `Import` tab is added.
- `apps/ui/web/app/portfolios/_components/AddStocksSection.tsx:75-97` - current quick-add behavior for holdings, including duplicate skipping UX.
- `apps/ui/web/app/portfolios/_components/PortfolioPairsSection.tsx:76-90` - current pair creation UX and existing error surfacing.
- `database/sql/schema.sql:226-240` - `portfolio_stocks` and `portfolio_pairs` schema and uniqueness constraints.

## Resolved product decisions

- **R01. Import mode**: mode-based files only. The user explicitly chooses whether the CSV is a holdings file or a pairs file.
- **R02. Pair dependency behavior**: pair imports auto-add missing holdings before attempting pair creation.
- **R03. Conflict behavior**: partial success. Valid new rows are imported, duplicates are skipped, invalid rows are reported.
- **R04. Scale**: maximum 1,000 CSV data rows per upload.
- **R05. Template strictness**:
  - Holdings file supports exactly one recognized header: `symbol` or `ticker`
  - Pairs file supports exactly two recognized headers: `ticker1,ticker2`
- **R06. UI placement**: a separate `Import` tab on the portfolio page.

## Contract

Append to `proto/alert/v1/alert.proto`, under the existing portfolio section on `AlertService`.

```proto
enum PortfolioImportMode {
  PORTFOLIO_IMPORT_MODE_UNSPECIFIED = 0;
  PORTFOLIO_IMPORT_MODE_HOLDINGS = 1;
  PORTFOLIO_IMPORT_MODE_PAIRS = 2;
}

message PortfolioImportRow {
  int32 row_number = 1;   // 1-based CSV data row number, excluding header
  string symbol = 2;      // used for holdings mode
  string ticker1 = 3;     // used for pairs mode
  string ticker2 = 4;     // used for pairs mode
}

message PortfolioImportRowError {
  int32 row_number = 1;
  string code = 2;        // e.g. INVALID_SYMBOL, SAME_TICKER, TOO_MANY_COLUMNS
  string message = 3;
  string raw_value = 4;   // optional condensed row text for UI display
}

message ImportPortfolioCsvRequest {
  string portfolio_id = 1;
  PortfolioImportMode mode = 2;
  repeated PortfolioImportRow rows = 3;
}

message ImportPortfolioCsvSummary {
  int32 rows_received = 1;
  int32 holdings_added = 2;
  int32 pairs_added = 3;
  int32 duplicate_holdings_skipped = 4;
  int32 duplicate_pairs_skipped = 5;
  int32 invalid_rows = 6;
  int32 auto_added_holdings = 7;
}

message ImportPortfolioCsvResponse {
  Portfolio portfolio = 1;
  ImportPortfolioCsvSummary summary = 2;
  repeated PortfolioImportRowError errors = 3;
}
```

```proto
service AlertService {
  // ... existing RPCs unchanged ...
  rpc ImportPortfolioCsv(ImportPortfolioCsvRequest) returns (ImportPortfolioCsvResponse);
}
```

**Mode contract**

- `PORTFOLIO_IMPORT_MODE_HOLDINGS`
  - Each row uses `symbol`
  - `ticker1`/`ticker2` must be empty
- `PORTFOLIO_IMPORT_MODE_PAIRS`
  - Each row uses `ticker1` and `ticker2`
  - `symbol` must be empty

**CSV contract**

- Holdings template:
  ```csv
  symbol
  AAPL
  MSFT
  GOOGL
  ```
  or
  ```csv
  ticker
  AAPL
  MSFT
  GOOGL
  ```
- Pairs template:
  ```csv
  ticker1,ticker2
  AAPL,MSFT
  NVDA,AMD
  SHOP,AMZN
  ```
- Header matching is case-insensitive after trim.
- No additional required columns are supported in v1.

**Normalization contract**

- All imported symbols are `TrimSpace` + `ToUpper`.
- Blank rows are ignored before counting invalid rows.
- Pair ordering is normalized using the same logic as `normalizePair` in `portfolio_handler.go`, so `MSFT/AAPL` and `AAPL/MSFT` are treated as the same pair.
- Exchange suffixes are preserved verbatim aside from uppercasing (e.g. `shel.l` -> `SHEL.L`).

**Execution contract**

- Max 1,000 data rows per upload. More than 1,000 returns `codes.InvalidArgument`.
- The import runs in one handler call and returns a summary even if some rows fail.
- Pair imports first compute the set of required holdings, insert missing holdings with `ON CONFLICT DO NOTHING`, then insert normalized pairs with `ON CONFLICT DO NOTHING`.
- Duplicate rows inside the CSV and duplicates already present in the portfolio are counted as skipped, not errors.
- Invalid rows are reported in `errors[]` and counted in `summary.invalid_rows`.
- `last_updated` is refreshed once at the end if at least one holding or pair was added.

## Acceptance criteria

1. **Proto contract**
   - `proto/alert/v1/alert.proto` contains `PortfolioImportMode`, `PortfolioImportRow`, `PortfolioImportRowError`, `ImportPortfolioCsvRequest`, `ImportPortfolioCsvSummary`, `ImportPortfolioCsvResponse`, and the `ImportPortfolioCsv` RPC on `AlertService`.
   - Protobuf code regeneration updates both Go and TS clients successfully.
   - `go build ./...` and `pnpm --filter web typecheck` pass after regen.

2. **Go import handler**
   - Implemented in `apps/grpc/alert_service/` as:
     ```go
     func (s *Server) ImportPortfolioCsv(ctx context.Context, req *alertv1.ImportPortfolioCsvRequest) (*alertv1.ImportPortfolioCsvResponse, error)
     ```
   - Empty `portfolio_id` -> `codes.InvalidArgument` with message `"portfolio_id is required"`.
   - Unknown portfolio -> `codes.NotFound`.
   - `mode == PORTFOLIO_IMPORT_MODE_UNSPECIFIED` -> `codes.InvalidArgument`.
   - `len(rows) == 0` -> `codes.InvalidArgument`.
   - `len(rows) > 1000` -> `codes.InvalidArgument`.
   - Holdings mode:
     - Valid normalized symbols are inserted into `portfolio_stocks` with duplicate skipping.
     - Rows with blank/malformed `symbol` payloads are returned in `errors`.
   - Pairs mode:
     - Rows with blank `ticker1` or `ticker2` are invalid.
     - Rows where normalized `ticker1 == ticker2` are invalid.
     - Missing holdings referenced by valid pairs are auto-added before pair insertion.
     - Duplicate pairs are skipped, not errors.
   - Response includes refreshed `Portfolio`, summary counts, and all row errors.

3. **Server-side CSV parsing**
   - CSV parsing lives in the Next.js server action layer, not in the browser.
   - Holdings import accepts exactly one recognized header column: `symbol` or `ticker` (case-insensitive).
   - Pairs import accepts exactly two recognized headers: `ticker1,ticker2` (case-insensitive).
   - Wrong headers, missing headers, or extra required-column ambiguity produce a user-facing validation error before the RPC is called.
   - Files with more than 1,000 data rows are rejected before the RPC is called.

4. **Partial-success semantics**
   - Given a holdings file with 10 rows where 6 are new, 2 are duplicates, and 2 are blank/invalid:
     - 6 holdings are added
     - 2 duplicates are counted in `duplicate_holdings_skipped`
     - 2 rows appear in `errors`
     - the RPC still returns success with a refreshed portfolio
   - Given a pairs file with 5 rows where 3 are new, 1 is a reverse duplicate, and 1 has identical legs:
     - missing holdings for the 3 valid pairs are auto-added
     - 3 pairs are added
     - 1 duplicate is counted in `duplicate_pairs_skipped`
     - 1 row appears in `errors`

5. **UI tab and interaction**
   - The portfolio page gains a fourth operational tab: `Import`.
   - The Import tab contains:
     - a mode selector (`Holdings CSV` / `Pairs CSV`)
     - file picker limited to `.csv`
     - helper text with the exact required template for the current mode
     - import button with pending state
     - summary card after completion
     - error table/list when rejected rows exist
   - The existing `Holdings`, `Pairs`, `Routing & settings`, and `Overview` tabs keep their current behavior.

6. **UI result handling**
   - Successful imports show a toast summarizing the outcome, e.g.:
     - `Imported portfolio CSV: 18 holdings added, 4 duplicates skipped.`
     - `Imported portfolio CSV: 12 pairs added, 5 holdings auto-added, 2 rows rejected.`
   - Failed parsing or RPC validation errors show an error toast and do not mutate the portfolio.
   - `PORTFOLIOS_KEY` is invalidated so holdings/pairs counts refresh in the selected portfolio.

7. **Tests**
   - Go tests cover:
     - holdings import success
     - pairs import success with auto-added holdings
     - duplicate skipping
     - invalid same-ticker pairs
     - row-limit rejection
     - unknown portfolio
   - Web/unit tests cover:
     - holdings CSV header validation for `symbol` and `ticker`
     - pairs CSV header validation for `ticker1,ticker2`
     - row-limit rejection at 1,001 rows
     - result rendering for summary + row errors
   - `go test ./apps/grpc/alert_service/...` and relevant web tests pass.

8. **No regression**
   - Existing portfolio create/update/delete/add/remove holdings and add/remove pair flows continue to work unchanged.
   - Existing pair creation rules remain unchanged outside the import path.
   - Existing tabs and portfolio routing settings remain unchanged.

## Conventions

- **Service ownership**: portfolio import belongs on `AlertService`, alongside the existing portfolio RPCs. Do not create a separate import service.
- **File parsing location**: parse CSV in the Next.js server action layer so browser code remains simple and raw file handling stays off the client mutation payload.
- **No raw file bytes in proto**: the web layer converts CSV rows into typed proto rows. This keeps the gRPC contract UI-agnostic and easier to test.
- **Header strictness**:
  - Holdings mode: only `symbol` or `ticker`
  - Pairs mode: only `ticker1,ticker2`
  - Do not support alias sprawl in v1 (`stock`, `leg1`, `left`, etc.).
- **Duplicate classification**: duplicates are skips, not errors.
- **Invalid classification**: malformed rows are errors, not skips.
- **Update strategy**: if no new holdings or pairs are added, do not bump `last_updated`.
- **Transactionality**: use a single DB transaction for each import call so auto-added holdings and pair inserts commit together.
- **Row numbering**: all row errors report 1-based CSV data row numbers, excluding the header row, so the user can find the offending line quickly.
- **Result verbosity**: cap returned row errors at the actual invalid-row count for files up to 1,000 rows; no pagination is needed in v1.
