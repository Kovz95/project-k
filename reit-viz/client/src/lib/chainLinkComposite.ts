// Equal-weight composite of many closes, built one series at a time. Average the
// daily returns of the members with data on both ends of each day, then compound,
// so a short-history member can't truncate the composite. Series are held as typed
// arrays: a group of thousands can't keep every bar object alive at once.
export interface CompositeBuilder {
  /** `slot` fixes the summing order, so lanes finishing out of turn change nothing. */
  add: (pts: { time: string; close: number }[], slot: number) => void;
  /** Series added that had at least one usable close. */
  count: () => number;
  build: () => { times: string[]; closes: number[] };
}

export function compositeBuilder(): CompositeBuilder {
  const idOf = new Map<string, number>();
  const names: string[] = [];
  const members: ({ ids: Int32Array; closes: Float64Array } | undefined)[] = [];

  return {
    add(pts, slot) {
      // Last value wins on a repeated date, as a Map would.
      const byId = new Map<number, number>();
      for (const p of pts) {
        if (!(p.close > 0)) continue;
        let id = idOf.get(p.time);
        if (id === undefined) {
          id = names.length;
          idOf.set(p.time, id);
          names.push(p.time);
        }
        byId.set(id, p.close);
      }
      if (byId.size === 0) return;
      members[slot] = { ids: Int32Array.from(byId.keys()), closes: Float64Array.from(byId.values()) };
    },
    count: () => members.filter(Boolean).length,
    build() {
      const order = names.map((_, i) => i).sort((a, b) => (names[a] < names[b] ? -1 : names[a] > names[b] ? 1 : 0));
      const rank = new Int32Array(names.length);
      order.forEach((id, k) => { rank[id] = k; });
      const T = names.length;
      const sum = new Float64Array(T);
      const n = new Int32Array(T);
      const at = new Float64Array(T);
      for (const m of members) {
        if (!m) continue;
        const { ids, closes } = m;
        at.fill(NaN);
        for (let i = 0; i < ids.length; i++) at[rank[ids[i]]] = closes[i];
        for (let k = 1; k < T; k++) {
          const prev = at[k - 1], cur = at[k];
          if (prev === prev && cur === cur) {
            sum[k] += cur / prev - 1;
            n[k]++;
          }
        }
      }
      const out: number[] = [];
      let level = 100;
      for (let k = 0; k < T; k++) {
        if (k > 0 && n[k] > 0) level *= 1 + sum[k] / n[k];
        out.push(level);
      }
      return { times: order.map((id) => names[id]), closes: out };
    },
  };
}
