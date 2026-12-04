// Ported from stockalert/apps/ui/web/actions/mtf-setup-actions.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { priceClient } from "../channel";
import { MTF_SETUP_PREFIX, isSavedMtfSetup, type SavedMtfSetup } from "@/stock-alerts/lib/mtf-setup-types";

/**
 * Saved "Pullback in trend" setups (lib/mtf-setup-types.ts). They share the
 * scanner preset table (PriceService.*ScannerPreset) under a `setup::` name
 * prefix; these actions add/strip the prefix and filter the shared listing
 * down to valid setups.
 */
export async function listMtfSetups(): Promise<SavedMtfSetup[]> {
  const res = await priceClient.listScannerPresets({});
  const out: SavedMtfSetup[] = [];
  for (const p of res.presets) {
    if (!p.name.startsWith(MTF_SETUP_PREFIX)) continue;
    try {
      const parsed: unknown = JSON.parse(p.payloadJson);
      if (isSavedMtfSetup(parsed)) out.push(parsed);
    } catch {
      // skip a corrupt payload
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Saves (or overwrites) a setup under its name. */
export async function saveMtfSetup(setup: SavedMtfSetup): Promise<void> {
  if (!isSavedMtfSetup(setup)) throw new Error("This setup is incomplete and can't be saved.");
  const name = setup.name.trim();
  await priceClient.saveScannerPreset({
    name: MTF_SETUP_PREFIX + name,
    payloadJson: JSON.stringify({ ...setup, name }),
  });
}

export async function deleteMtfSetup(name: string): Promise<void> {
  await priceClient.deleteScannerPreset({ name: MTF_SETUP_PREFIX + name.trim() });
}
