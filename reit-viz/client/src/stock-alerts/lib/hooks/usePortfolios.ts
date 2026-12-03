// Ported from stockalert/apps/ui/web/lib/hooks/usePortfolios.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  listPortfolios,
  createPortfolio,
  updatePortfolio,
  deletePortfolio,
  addStocksToPortfolio,
  removeStocksFromPortfolio,
  addPairToPortfolio,
  removePairFromPortfolio,
  type ImportPortfolioCsvActionInput,
  importPortfolioCsv,
  sendPortfolioWebhookTest,
} from "@/stock-alerts/actions/portfolio-actions";

export const PORTFOLIOS_KEY = ["portfolios"] as const;

export function usePortfoliosList() {
  return useQuery({
    queryKey: [...PORTFOLIOS_KEY],
    queryFn: listPortfolios,
  });
}

export function useSendPortfolioWebhookTest() {
  return useMutation({ mutationFn: sendPortfolioWebhookTest });
}

export function useCreatePortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, discordWebhook }: { name: string; discordWebhook?: string }) =>
      createPortfolio(name, discordWebhook ?? ""),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useUpdatePortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updatePortfolio,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useDeletePortfolio() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deletePortfolio,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useAddStocks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ portfolioId, tickers }: { portfolioId: string; tickers: string[] }) =>
      addStocksToPortfolio(portfolioId, tickers),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useRemoveStocks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ portfolioId, tickers }: { portfolioId: string; tickers: string[] }) =>
      removeStocksFromPortfolio(portfolioId, tickers),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useAddPair() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: addPairToPortfolio,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useRemovePair() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: removePairFromPortfolio,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}

export function useImportPortfolioCsv() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: ImportPortfolioCsvActionInput) => {
      const formData = new FormData();
      formData.set("portfolioId", params.portfolioId);
      formData.set("mode", params.mode);
      formData.set("file", params.file);
      return importPortfolioCsv(formData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: PORTFOLIOS_KEY });
    },
  });
}
