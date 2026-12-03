"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { deleteMtfSetup, listMtfSetups, saveMtfSetup } from "@/actions/mtf-setup-actions";
import type { SavedMtfSetup } from "@/lib/mtf-setup-types";

/** Saved "Pullback in trend" setups, shared by Add Alert and the Scanner. */
export const MTF_SETUPS_KEY = ["mtf-setups"] as const;

export function useMtfSetups() {
  return useQuery({ queryKey: MTF_SETUPS_KEY, queryFn: listMtfSetups });
}

export function useSaveMtfSetup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (setup: SavedMtfSetup) => saveMtfSetup(setup),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MTF_SETUPS_KEY }),
  });
}

export function useDeleteMtfSetup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => deleteMtfSetup(name),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MTF_SETUPS_KEY }),
  });
}
