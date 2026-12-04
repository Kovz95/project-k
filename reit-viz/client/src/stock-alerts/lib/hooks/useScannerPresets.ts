// Ported from stockalert/apps/ui/web/lib/hooks/useScannerPresets.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listScannerPresets,
  saveScannerPreset,
  deleteScannerPreset,
} from "@/stock-alerts/actions/scanner-preset-actions";
import type { SavedPreset } from "@/stock-alerts/lib/store/scanner";

export const SCANNER_PRESETS_KEY = ["scanner-presets"] as const;

export function useScannerPresets() {
  return useQuery({
    queryKey: SCANNER_PRESETS_KEY,
    queryFn: listScannerPresets,
  });
}

export function useSaveScannerPreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (preset: SavedPreset) => saveScannerPreset(preset),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCANNER_PRESETS_KEY }),
  });
}

export function useDeleteScannerPreset() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => deleteScannerPreset(name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCANNER_PRESETS_KEY }),
  });
}
