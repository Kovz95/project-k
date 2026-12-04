// Ported from stockalert/apps/ui/web/actions/scanner-template-actions.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { priceClient } from "../channel";
import {
  SCANNER_TEMPLATE_PREFIX,
  type SavedTemplate,
} from "@/stock-alerts/lib/scanner-template-types";

/**
 * Scanner templates reuse the preset storage (PriceService.*ScannerPreset): they
 * are rows in the same table, keyed by a prefixed name and carrying `kind:
 * "template"` in the payload. These actions add/strip the prefix so callers work
 * with clean display names, and filter the shared listing down to templates.
 */
export async function listScannerTemplates(): Promise<SavedTemplate[]> {
  const res = await priceClient.listScannerPresets({});
  const out: SavedTemplate[] = [];
  for (const p of res.presets) {
    if (!p.name.startsWith(SCANNER_TEMPLATE_PREFIX)) continue;
    try {
      const parsed = JSON.parse(p.payloadJson) as SavedTemplate;
      if (parsed.kind === "template") out.push(parsed);
    } catch {
      // skip a corrupt template payload
    }
  }
  return out;
}

export async function saveScannerTemplate(template: SavedTemplate): Promise<void> {
  await priceClient.saveScannerPreset({
    name: SCANNER_TEMPLATE_PREFIX + template.name,
    payloadJson: JSON.stringify(template),
  });
}

export async function deleteScannerTemplate(name: string): Promise<void> {
  await priceClient.deleteScannerPreset({ name: SCANNER_TEMPLATE_PREFIX + name });
}
