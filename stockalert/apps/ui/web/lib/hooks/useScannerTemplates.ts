"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listScannerTemplates,
  saveScannerTemplate,
  deleteScannerTemplate,
} from "@/actions/scanner-template-actions";
import type { SavedTemplate } from "@/lib/scanner-template-types";

export const SCANNER_TEMPLATES_KEY = ["scanner-templates"] as const;

export function useScannerTemplates() {
  return useQuery({
    queryKey: SCANNER_TEMPLATES_KEY,
    queryFn: listScannerTemplates,
  });
}

export function useSaveScannerTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (template: SavedTemplate) => saveScannerTemplate(template),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCANNER_TEMPLATES_KEY }),
  });
}

export function useDeleteScannerTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => deleteScannerTemplate(name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: SCANNER_TEMPLATES_KEY }),
  });
}
