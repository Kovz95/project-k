# Validation: Portfolio CSV Import (09)

## Automated verification

From repository root:

```bash
# Regenerate protobufs after adding the new AlertService RPC
buf generate

# Go build verifies the new handler and generated bindings compile
go build ./...

# Targeted Go tests for the import handler
go test ./apps/grpc/alert_service/... -run "TestImportPortfolioCsv" -v

# Full Go test suite
go test ./...

# Web typecheck for server actions, hooks, and portfolio UI
pnpm --filter web typecheck

# Web lint or existing baseline check
pnpm --filter web lint
```

**Expected:**

- `buf generate` succeeds and updates generated Go/TS code for `ImportPortfolioCsv`.
- `go build ./...` exits 0.
- `go test ./apps/grpc/alert_service/... -run "TestImportPortfolioCsv"` passes all new import tests.
- `go test ./...` exits 0.
- `pnpm --filter web typecheck` exits 0.
- `pnpm --filter web lint` exits 0 or preserves existing baseline.

## Structural checks

Run from repo root:

```bash
# Proto contract
grep -n "enum PortfolioImportMode" proto/alert/v1/alert.proto
grep -n "message ImportPortfolioCsvRequest" proto/alert/v1/alert.proto
grep -n "rpc ImportPortfolioCsv" proto/alert/v1/alert.proto

# Go handler
grep -R -n "func (s \\*Server) ImportPortfolioCsv" apps/grpc/alert_service

# Server action
grep -n "export async function importPortfolioCsv" apps/ui/web/actions/portfolio-actions.ts

# Hook
grep -n "useImportPortfolioCsv" apps/ui/web/lib/hooks/usePortfolios.ts

# UI import component
ls apps/ui/web/app/portfolios/_components/PortfolioImportSection.tsx
```

**Expected:** each grep returns at least one match; the component file exists.

## Manual checks

End-to-end smoke test:

1. Start the alert gRPC service and Next.js dev server.
2. Open `http://localhost:3000/portfolios`.
3. Select a portfolio with existing holdings.
4. Open the new `Import` tab.
5. Test holdings import with a file like:
   ```csv
   symbol
   AAPL
   MSFT
   AAPL
   
   NVDA
   ```
6. Confirm:
   - new holdings are added
   - duplicate `AAPL` is skipped
   - blank row is ignored or reported per the implemented invalid-row policy
   - summary reflects the actual result
7. Test pairs import with:
   ```csv
   ticker1,ticker2
   AAPL,MSFT
   NVDA,AMD
   META,META
   ```
8. Confirm:
   - valid pairs are added
   - any missing holdings for valid pairs are auto-added
   - `META,META` is rejected as invalid
   - summary and row errors match the outcome
9. Switch back to `Holdings`, `Pairs`, `Routing & settings`, and `Overview` tabs and confirm they still work.

## Traceability

- Feature spec: `09-spec-portfolio-csv-import.md`
- Task breakdown: `09-tasks-portfolio-csv-import.md`
- Questions and decisions: `09-questions-1-portfolio-csv-import.md`
- Upstream specs: none

## Definition of done

- [ ] `ImportPortfolioCsv` proto messages and RPC added to `AlertService`
- [ ] Generated Go/TS clients compile after proto regen
- [ ] Go handler implemented with 1,000-row limit and partial-success summary
- [ ] Pair imports auto-add missing holdings before pair insertion
- [ ] Server action parses CSV and enforces mode-specific header rules
- [ ] `useImportPortfolioCsv()` hook added and invalidates `PORTFOLIOS_KEY`
- [ ] Portfolio page has a separate `Import` tab
- [ ] Import tab renders summary and row-level errors
- [ ] Go tests pass
- [ ] Web typecheck passes
- [ ] Manual smoke test passes
