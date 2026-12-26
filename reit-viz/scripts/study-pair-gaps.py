# Does a Sentiment › Pair Gaps reading predict the pair's next 1-3 months?
# (docs/pair-gaps-plan.md). Run on a copy of a mode's data folder:
#   python scripts/study-pair-gaps.py <data/modes/factset> [sub|all] [si,buy,rev1,rev2]
# Data is daily and step-held (SI%, ratings counts, FFO FY1/FY2 consensus).
# Signals exactly as the page builds them: gap = A - B on dates both legs have a value;
# percentile = midrank of today's gap within its trailing 756 obs (min 60).
# Outcome: pair log return ln(A/B) over h days starting L days after the signal,
# plus the dividend-yield difference accrued over h (close is price-only).
# Inference: weekly samples; per-date cross-pair average; Newey-West over the overlap.
import json, sys, math, itertools
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view as swv

S = sys.argv[1]
UNIVERSE = sys.argv[2] if len(sys.argv) > 2 else "sub"
KINDS = (sys.argv[3] if len(sys.argv) > 3 else "si,buy,rev1,rev2").split(",")
LABELS = {"si": "SHORT INTEREST gap", "buy": "ANALYST BUY% gap", "rev1": "FFO FY1 3M-REVISION gap", "rev2": "FFO FY2 3M-REVISION gap"}
dates = json.load(open(f"{S}/dates.json"))
meta = json.load(open(f"{S}/tickers.json"))
T = 4248  # workbook length (axis beyond it has no SI/ratings)
dates = dates[:T]
STEP, W, MINOBS = 5, 756, 60
SI_STALE = 40  # an SI% value repeated this many days is a stale hold, not a report


def dec(a):
    out = []
    for it in a or []:
        if isinstance(it, str) and it.startswith("~"):
            out += [np.nan] * int(it[1:])
        elif it is None:
            out.append(np.nan)
        else:
            out.append(float(it))
    out += [np.nan] * (T - len(out))
    return np.array(out[:T])


def stale_mask(x, run):
    m = np.zeros(len(x), bool)
    c = 0
    for i in range(1, len(x)):
        c = c + 1 if (np.isfinite(x[i]) and x[i] == x[i - 1]) else 0
        if c >= run:
            m[i] = True
    return m


D = {}
for t in meta:
    r = json.load(open(f"{S}/tickers/{t['ticker']}.json"))
    px = dec(r.get("close"))
    si = dec(r.get("Short Interest%"))
    si[(si <= 0)] = np.nan
    si[stale_mask(si, SI_STALE)] = np.nan
    b, h, s = (dec(r.get(k)) for k in ("Buy Ratings", "Hold Ratings", "Sell Ratings"))
    tot = b + h + s
    buy = np.where(tot > 0, b / np.where(tot > 0, tot, 1) * 100, np.nan)
    dy = dec(r.get("Dividend Yield"))
    rec = dict(px=px, si=si, buy=buy, dy=dy, sub=t.get("subindustry"))
    # Estimate revisions: 63d % change; a window holding a fiscal-year roll (FY1 jumps to
    # about yesterday's FY2, mostly at the Q4 report) is dropped, not read as a revision.
    f1, f2 = dec(r.get("FFO FY1")), dec(r.get("FFO FY2"))
    roll = np.zeros(T, bool)
    roll[1:] = (np.abs(f1[1:] / f1[:-1] - 1) > 0.015) & (np.abs(f1[1:] / f2[:-1] - 1) < 0.02)
    rc = np.cumsum(roll)
    for nm, f in (("rev1", f1), ("rev2", f2)):
        f = np.where(f > 0, f, np.nan)
        rv = np.full(T, np.nan)
        rv[63:] = (f[63:] / f[:-63] - 1) * 100
        rv[63:][rc[63:] != rc[:-63]] = np.nan
        rec[nm] = rv
    D[t["ticker"]] = rec

med_dy = np.nanmedian(np.concatenate([v["dy"] for v in D.values()]))
DY_SCALE = 1 / 100 if med_dy > 0.5 else 1.0  # % or fraction
names = sorted(D)
if UNIVERSE == "sub":
    pairs = [(a, b) for a, b in itertools.combinations(names, 2) if D[a]["sub"] == D[b]["sub"]]
else:
    pairs = list(itertools.combinations(names, 2))
samples = np.arange(W // 4, T, STEP)


def pctile_at(gap, idx):
    """Page's midrank percentile of gap[idx] within its trailing W finite obs."""
    fin = np.isfinite(gap)
    pos = np.cumsum(fin) - 1  # position in the finite-only series
    gf = gap[fin]
    out = np.full(len(idx), np.nan)
    if len(gf) < MINOBS:
        return out
    pad = np.concatenate([np.full(W - 1, np.nan), gf])
    win = swv(pad, W)  # row k = window ending at finite obs k
    ok = fin[idx]
    k = pos[idx][ok]
    rows = win[k]
    cur = rows[:, -1][:, None]
    n = np.isfinite(rows).sum(1)
    below = (rows < cur).sum(1)
    eq = (rows == cur).sum(1)
    p = (below + 0.5 * eq) / n * 100
    p[n < MINOBS] = np.nan
    out[ok] = p
    return out


def nw_t(x, lag):
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    n = len(x)
    if n < 20:
        return float("nan"), n
    m = x.mean()
    e = x - m
    v = e @ e / n
    for l in range(1, lag + 1):
        w = 1 - l / (lag + 1)
        v += 2 * w * (e[l:] @ e[:-l]) / n
    return m / math.sqrt(v / n), n


def spearman(a, b):
    ok = np.isfinite(a) & np.isfinite(b)
    if ok.sum() < 8:
        return np.nan
    ra = np.argsort(np.argsort(a[ok])).astype(float)
    rb = np.argsort(np.argsort(b[ok])).astype(float)
    return np.corrcoef(ra, rb)[0, 1]


# Per pair, per sample: signals; per (h, L): forward return.
HS, LS = (21, 63), (0, 10)
P = len(pairs)
ns = len(samples)
sig = {f"{k}_{s}": np.full((P, ns), np.nan) for k in KINDS for s in "pgd"}
fwd = {(h, L): np.full((P, ns), np.nan) for h in HS for L in LS}
tvol = np.full((P, ns), np.nan)
for i, (a, b) in enumerate(pairs):
    A, B = D[a], D[b]
    dlr = np.diff(np.log(A["px"]) - np.log(B["px"]), prepend=np.nan)
    sd = np.array([np.nanstd(dlr[max(1, t - 62):t + 1]) if t >= 64 else np.nan for t in samples])
    tvol[i] = np.where(sd > 0, sd, np.nan)
    for kind in KINDS:
        g = A[kind] - B[kind]
        sig[f"{kind}_p"][i] = pctile_at(g, samples)
        sig[f"{kind}_g"][i] = g[samples]
        lag63 = np.full(T, np.nan)
        lag63[63:] = g[:-63]
        sig[f"{kind}_d"][i] = (g - lag63)[samples]
    lr = np.log(A["px"]) - np.log(B["px"])
    dyd = (A["dy"] - B["dy"]) * DY_SCALE
    for h in HS:
        for L in LS:
            s0, s1 = samples + L, samples + L + h
            ok = s1 < T
            r = np.full(ns, np.nan)
            r[ok] = lr[s1[ok]] - lr[s0[ok]] + np.nan_to_num(dyd[samples[ok]]) * h / 252
            fwd[(h, L)][i] = r

split = next(j for j, t in enumerate(samples) if dates[t] >= "2018-01-01")
print(f"universe={UNIVERSE} pairs={P} weekly samples={ns} ({dates[samples[0]]}..{dates[samples[-1]]}) dy_scale={DY_SCALE}")
for kind, label in ((k, LABELS[k]) for k in KINDS):
    print(f"\n=== {label} ===  (s = return of long the leg whose gap is at a high extreme, short the other)")
    p = sig[f"{kind}_p"]
    for h in HS:
        for L in LS:
            r = fwd[(h, L)]
            lag = math.ceil((h + L) / STEP)
            hi, lo = p >= 90, p <= 10
            s = np.where(hi, r, np.where(lo, -r, np.nan))
            per_date = np.nanmean(np.where(np.isfinite(s), s, np.nan), axis=0)
            has = np.isfinite(s).sum(0) > 0
            t_all, n_all = nw_t(per_date[has], lag)
            t1, _ = nw_t(per_date[:split][has[:split]], lag)
            t2, _ = nw_t(per_date[split:][has[split:]], lag)
            m1 = np.nanmean(per_date[:split][has[:split]]) * 100
            m2 = np.nanmean(per_date[split:][has[split:]]) * 100
            hit = np.nanmean(s[np.isfinite(s)] > 0) * 100
            nev = int(np.isfinite(s).sum())
            # risk: is the next move bigger when the gap is extreme?
            mid = (p >= 30) & (p <= 70)
            ab_ext = np.nanmean(np.abs(np.where(hi | lo, r, np.nan)))
            ab_mid = np.nanmean(np.abs(np.where(mid, r, np.nan)))
            ic_p = [spearman(p[:, j], r[:, j]) for j in range(ns)]
            ic_g = [spearman(sig[f"{kind}_g"][:, j], r[:, j]) for j in range(ns)]
            ic_d = [spearman(sig[f"{kind}_d"][:, j], r[:, j]) for j in range(ns)]
            tp, _ = nw_t(ic_p, lag); tg, _ = nw_t(ic_g, lag); td, _ = nw_t(ic_d, lag)
            # Same, after scaling each move by the pair's trailing 63d volatility (known at the signal).
            zr = np.abs(r) / (tvol * math.sqrt(h))
            ze = np.where(hi | lo, zr, np.nan); zm = np.where(mid, zr, np.nan)
            okd = (np.isfinite(ze).sum(0) > 0) & (np.isfinite(zm).sum(0) > 0)
            dd = np.nanmean(ze[:, okd], 0) - np.nanmean(zm[:, okd], 0)
            tz, _ = nw_t(dd, lag)
            zrat = np.nanmean(ze) / np.nanmean(zm)
            print(f"h={h:2d}d lag={L:2d}: vol-scaled |move| extreme/mid {zrat:.2f}x (per-date diff t {tz:+.2f})")
            print(f"h={h:2d}d lag={L:2d}: extreme s mean {np.nanmean(per_date[has])*100:+.2f}% (t {t_all:+.2f}, {n_all} dates, {nev} pair-weeks, hit {hit:.0f}%)"
                  f" | 2010-17 {m1:+.2f}% (t {t1:+.2f}) 2018-26 {m2:+.2f}% (t {t2:+.2f})"
                  f" | IC pctile {np.nanmean(ic_p):+.3f} (t {tp:+.2f}) level {np.nanmean(ic_g):+.3f} (t {tg:+.2f}) chg3M {np.nanmean(ic_d):+.3f} (t {td:+.2f})"
                  f" | |move| extreme/mid {ab_ext/ab_mid:.2f}x")
