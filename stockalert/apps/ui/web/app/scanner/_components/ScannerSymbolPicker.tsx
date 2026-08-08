"use client";

import { useAtom } from "jotai";
import { SymbolListPicker } from "@/components/symbol-list-picker";
import { scannerSymbolListAtom } from "@/lib/store/scanner";

/** Scanner "specific symbols" universe entry (shared picker bound to the scanner atom). */
export function ScannerSymbolPicker() {
  const [symbolList, setSymbolList] = useAtom(scannerSymbolListAtom);
  return <SymbolListPicker value={symbolList} onChange={setSymbolList} countLabel="to scan" />;
}
