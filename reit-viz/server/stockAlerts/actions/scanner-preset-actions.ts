// Ported from stockalert/apps/ui/web/actions/scanner-preset-actions.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { priceClient } from "../channel";
import type { SavedPreset } from "@/stock-alerts/lib/store/scanner";
import { SCANNER_TEMPLATE_PREFIX } from "@/stock-alerts/lib/scanner-template-types";
import { MTF_SETUP_PREFIX } from "@/stock-alerts/lib/mtf-setup-types";

/**
 * Scanner presets are stored server-side (PriceService.*ScannerPreset), keyed by
 * name, with the whole SavedPreset serialized into the opaque `payloadJson` blob.
 * These actions parse/stringify that blob so callers work with SavedPreset
 * directly. A preset whose stored JSON can't be parsed is skipped rather than
 * failing the whole list.
 *
 * Scanner templates and saved pullback setups share this table (prefixed
 * names); they are filtered out here so they never leak into the preset
 * dropdown — see scanner-template-actions.ts and mtf-setup-actions.ts.
 */
export async function listScannerPresets(): Promise<SavedPreset[]> {
  const res = await priceClient.listScannerPresets({});
  const out: SavedPreset[] = [];
  for (const p of res.presets) {
    if (p.name.startsWith(SCANNER_TEMPLATE_PREFIX) || p.name.startsWith(MTF_SETUP_PREFIX)) continue;
    try {
      out.push(JSON.parse(p.payloadJson) as SavedPreset);
    } catch {
      // skip a corrupt preset payload
    }
  }
  return out;
}

export async function saveScannerPreset(preset: SavedPreset): Promise<void> {
  await priceClient.saveScannerPreset({
    name: preset.name,
    payloadJson: JSON.stringify(preset),
  });
}

export async function deleteScannerPreset(name: string): Promise<void> {
  await priceClient.deleteScannerPreset({ name });
}
