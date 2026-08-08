"use server";

import { priceClient } from "@/lib/grpc/channel";
import type { SavedPreset } from "@/lib/store/scanner";

/**
 * Scanner presets are stored server-side (PriceService.*ScannerPreset), keyed by
 * name, with the whole SavedPreset serialized into the opaque `payloadJson` blob.
 * These actions parse/stringify that blob so callers work with SavedPreset
 * directly. A preset whose stored JSON can't be parsed is skipped rather than
 * failing the whole list.
 */
export async function listScannerPresets(): Promise<SavedPreset[]> {
  const res = await priceClient.listScannerPresets({});
  const out: SavedPreset[] = [];
  for (const p of res.presets) {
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
