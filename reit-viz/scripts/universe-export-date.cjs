// The day a Global Universe screen export's prices are from: --export-date=YYYY-MM-DD, else the
// day the workbook was last saved (docProps/core.xml, New York time). Used by both build scripts.
function exportDateOf(argv, wb) {
  const arg = argv.find((a) => a.startsWith("--export-date="));
  if (arg) {
    const d = arg.slice("--export-date=".length);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new Error(`--export-date must be YYYY-MM-DD, not "${d}"`);
    return d;
  }
  const at = wb.Props && (wb.Props.ModifiedDate || wb.Props.CreatedDate);
  if (!at) throw new Error("The workbook doesn't record when it was saved: pass --export-date=YYYY-MM-DD");
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at));
}
module.exports = { exportDateOf };
