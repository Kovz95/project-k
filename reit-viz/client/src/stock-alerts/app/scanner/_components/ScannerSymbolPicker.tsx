// Ported from stockalert/apps/ui/web/app/scanner/_components/ScannerSymbolPicker.tsx by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useAtom } from "jotai";
import { SymbolListPicker } from "@/stock-alerts/components/symbol-list-picker";
import { scannerSymbolListAtom } from "@/stock-alerts/lib/store/scanner";

/** Scanner "specific symbols" universe entry (shared picker bound to the scanner atom). */
export function ScannerSymbolPicker() {
  const [symbolList, setSymbolList] = useAtom(scannerSymbolListAtom);
  return <SymbolListPicker value={symbolList} onChange={setSymbolList} countLabel="to scan" />;
}
