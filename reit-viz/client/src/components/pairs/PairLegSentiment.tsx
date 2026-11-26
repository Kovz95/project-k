// One line of context in the pair detail view: each leg's short interest and analyst
// Buy%. Context only — not a signal (see lib/legSentiment.ts). Each reading shows only
// when both legs have it, so a pair with a Yahoo symbol or basket leg shows nothing.
import { useQuery } from "@tanstack/react-query";
import { getDates } from "@/lib/dataService";
import { loadLegSentiment, type LegSentiment } from "@/lib/legSentiment";
import { Hinted } from "@/components/Hinted";

const fmt = (v: number | null, digits: number) => (v == null ? "—" : `${v.toFixed(digits)}%`);

export function PairLegSentiment({ a, b }: { a: string; b: string }) {
  const { data } = useQuery<{ a: LegSentiment; b: LegSentiment }>({
    queryKey: ["/pair-leg-sentiment", a, b],
    queryFn: async () => {
      const axis = await getDates().catch(() => [] as string[]);
      const [la, lb] = await Promise.all([loadLegSentiment(a, axis), loadLegSentiment(b, axis)]);
      return { a: la, b: lb };
    },
    staleTime: 5 * 60 * 1000,
  });
  if (!data) return null;
  // Only readings both legs have (a basket or Yahoo leg has none).
  const hasSi = data.a.si != null && data.b.si != null;
  const hasBuy = data.a.buyPct != null && data.b.buyPct != null;
  if (!hasSi && !hasBuy) return null;
  return (
    <Hinted
      id="pair-leg-sentiment"
      hint={{
        does: "Each name's latest short interest (% of float) and analyst Buy% (buys ÷ all ratings). Context only.",
        read: "Not a signal: in a 2010–2026 test across REIT pairs, the gap between two names in either didn't predict the pair's next 1–3 months.",
      }}
      span
    >
      <span className="text-[11px] text-muted-foreground font-mono tabular-nums whitespace-nowrap" data-testid="pair-leg-sentiment">
        {hasSi && <>Short interest {a} {fmt(data.a.si, 1)} · {b} {fmt(data.b.si, 1)}</>}
        {hasSi && hasBuy && <span className="mx-2">|</span>}
        {hasBuy && <>Buy% {a} {fmt(data.a.buyPct, 0)} · {b} {fmt(data.b.buyPct, 0)}</>}
      </span>
    </Hinted>
  );
}
