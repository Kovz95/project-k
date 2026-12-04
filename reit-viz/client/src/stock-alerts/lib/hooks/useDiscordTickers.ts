// Ported from stockalert/apps/ui/web/lib/hooks/useDiscordTickers.ts by scripts/stock-alerts-port.mjs.
// Generated: edit the original (or the script), not this copy.
import { useAtom } from "jotai";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { tickerDiscordChannelsQueryAtom, TICKER_DISCORD_KEY } from "@/stock-alerts/lib/store/discord-tickers";
import {
  createTickerDiscordChannel,
  updateTickerDiscordChannel,
  deleteTickerDiscordChannel,
  sendTickerDiscordChannelTestMessage,
} from "@/stock-alerts/actions/discord-ticker-actions";

export function useTickerDiscordChannels() {
  const [result] = useAtom(tickerDiscordChannelsQueryAtom);
  return {
    data: result.data,
    isLoading: result.isPending,
    error: result.error,
  };
}

export function useCreateTickerDiscordChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createTickerDiscordChannel,
    onSuccess: (data) => {
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: TICKER_DISCORD_KEY });
      }
    },
  });
}

export function useUpdateTickerDiscordChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      name,
      patch,
    }: {
      name: string;
      patch: {
        webhookUrl?: string;
        description?: string;
        tickers?: string[];
        enabled?: boolean;
        timeframes?: string[];
        pairs?: string[];
      };
    }) => updateTickerDiscordChannel(name, patch),
    onSuccess: (data) => {
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: TICKER_DISCORD_KEY });
      }
    },
  });
}

export function useDeleteTickerDiscordChannel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => deleteTickerDiscordChannel(name),
    onSuccess: (data) => {
      if (data.success) {
        queryClient.invalidateQueries({ queryKey: TICKER_DISCORD_KEY });
      }
    },
  });
}

export function useSendTickerDiscordChannelTestMessage() {
  return useMutation({
    mutationFn: (name: string) => sendTickerDiscordChannelTestMessage(name),
  });
}
