# Tasks: Portfolio CSV Import (09)

## Task 01 - Extend the alert proto with portfolio CSV import messages and RPC

- Edit `proto/alert/v1/alert.proto`:
  - Add `PortfolioImportMode` enum.
  - Add `PortfolioImportRow`, `PortfolioImportRowError`, `ImportPortfolioCsvRequest`, `ImportPortfolioCsvSummary`, and `ImportPortfolioCsvResponse`.
  - Register `ImportPortfolioCsv` on `AlertService`.
- Regenerate protobuf code using the repo's existing codegen flow.
- Confirm generated Go and TS bindings expose the new symbols.

## Task 02 - Implement Go `ImportPortfolioCsv` in `alert_service`

- Create a new handler file or extend `apps/grpc/alert_service/portfolio_handler.go`.
- Implement:
  ```go
  func (s *Server) ImportPortfolioCsv(ctx context.Context, req *alertv1.ImportPortfolioCsvRequest) (*alertv1.ImportPortfolioCsvResponse, error)
  ```
- Validate:
  - `portfolio_id` required
  - `mode` must be `HOLDINGS` or `PAIRS`
  - `rows` required
  - max 1,000 rows
- Reuse existing normalization behavior:
  - holdings: `TrimSpace` + `ToUpper`
  - pairs: call the same `normalizePair` helper used by manual pair creation
- Use one DB transaction for the import.
- For holdings mode:
  - insert valid holdings with `ON CONFLICT DO NOTHING`
  - count duplicates vs new inserts
- For pairs mode:
  - validate rows
  - compute required holdings for valid pairs
  - auto-add missing holdings
  - insert normalized pairs with `ON CONFLICT DO NOTHING`
  - count duplicate pairs vs new inserts
- Return refreshed portfolio + summary + row errors.

## Task 03 - Add server-side CSV parsing to `portfolio-actions.ts`

- Edit `apps/ui/web/actions/portfolio-actions.ts`.
- Add serializable result types for the import summary and row errors.
- Add:
  ```ts
  export async function importPortfolioCsv(params: {
    portfolioId: string;
    mode: "holdings" | "pairs";
    file: File;
  }): Promise<ImportPortfolioCsvResult>
  ```
- Parse CSV in the server action.
- Enforce the CSV contracts:
  - holdings headers: `symbol` or `ticker`
  - pairs headers: `ticker1,ticker2`
- Reject files with:
  - non-CSV extension/mime mismatch if detectable
  - missing/invalid headers
  - more than 1,000 data rows
- Map parsed rows to the proto request and call `alertClient.importPortfolioCsv(...)`.
- Convert the proto response to plain JS types.

## Task 04 - Add `useImportPortfolioCsv()` hook

- Edit `apps/ui/web/lib/hooks/usePortfolios.ts`.
- Add `useImportPortfolioCsv()` as a TanStack mutation wrapping the new server action.
- On success, invalidate `PORTFOLIOS_KEY`.
- Do not change existing mutations.

## Task 05 - Build the Import tab UI

- Add a new client component under `apps/ui/web/app/portfolios/_components/`, e.g. `PortfolioImportSection.tsx`.
- UI requirements:
  - mode selector with `Holdings CSV` and `Pairs CSV`
  - file input accepting `.csv`
  - template help text that changes by mode
  - import button with pending state
  - summary card after import
  - row-error list/table when invalid rows are returned
- Use semantic tokens and the existing shadcn UI primitives only.
- Wire the component into a new `Import` tab in `apps/ui/web/app/portfolios/page.tsx`.

## Task 06 - Add tests for Go import logic

- Add tests in `apps/grpc/alert_service/` covering:
  - holdings import with duplicates
  - pairs import with auto-added holdings
  - same-ticker pair rejection
  - unknown portfolio
  - row-limit rejection
  - no-op import where every row is duplicate or invalid
- Assert returned summary counts and final portfolio contents.

## Task 07 - Add tests for server-action CSV parsing and UI states

- Add web tests for:
  - holdings header acceptance: `symbol`
  - holdings header acceptance: `ticker`
  - pairs header acceptance: `ticker1,ticker2`
  - bad header rejection
  - row-limit rejection at 1,001 rows
  - summary rendering after partial success
  - rejected-row rendering after invalid CSV rows

## Task 08 - Validate end-to-end behavior

- Run protobuf regeneration and ensure generated clients compile.
- Run `go build ./...`.
- Run targeted Go tests for `alert_service`.
- Run web typecheck and relevant UI/unit tests.
- Manually verify in the portfolio page:
  - holdings import adds new holdings and skips duplicates
  - pairs import auto-adds missing holdings and adds pairs
  - invalid rows are surfaced clearly
  - existing tabs remain functional
