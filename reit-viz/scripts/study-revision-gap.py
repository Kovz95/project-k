# Phase 1 of docs/pair-gaps-plan.md: is the FFO estimate-revision gap a real pair signal?
#   python scripts/study-revision-gap.py <data/modes/<mode>>
# Revisions are 63-day log changes of FFO FY1 / FY2 consensus, chain-linked across the
# fiscal-year roll exactly as lib/attribution.ts detectFyRolls does (so the roll step is
# not read as a revision). Checks, per the plan:
#   - delays of 0/1/5/10/21 trading days between the reading and the trade;
#   - same-subindustry pairs vs all pairs; 2010-17 vs 2018-26;
#   - single names (vs their subindustry) - is the pair effect just name-level revision momentum?
# Pass bar (fixed in the plan): positive in both halves and both data sources, t >= 2 at a
# 5-day delay, same-subindustry pairs.
import json, sys, math, itertools
import numpy as np
from numpy.lib.stride_tricks import sliding_window_view as swv

S = sys.argv[1]
dates = json.load(open(f"{S}/dates.json"))
meta = json.load(open(f"{S}/tickers.json"))
STEP, W, MINOBS, LB = 5, 756, 60, 63
HS, DELAYS = (21, 63), (0, 1, 5, 10, 21)


def dec(a, T):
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


def detect_rolls(f1, f2, period, day_of_year):
    """Port of lib/attribution.ts detectFyRolls: {row index: roll factor}."""
    idx = [i for i in range(len(f1)) if f1[i] > 0 and f2[i] > 0]
    cands = []
    for p in range(1, len(idx)):
        ia, ib = idx[p - 1], idx[p]
        a1, a2, b1, b2 = f1[ia], f2[ia], f1[ib], f2[ib]
        j1, j2, cross = math.log(b1 / a1), math.log(b2 / a2), math.log(b1 / a2)
        old, new = math.log(a2 / a1), math.log(b2 / b1)
        if max(abs(j1), abs(j2)) < 0.005 or abs(old) > 0.5 or abs(new) > 0.5:
            continue
        strength = max(abs(j1) - abs(cross) / 0.6, abs(j2 - j1) - abs(cross))
        if strength <= 0.002:
            continue
        k = a2 / a1 if period == "FY1" else b2 / b1
        cands.append(dict(i=ib, p=p, strength=strength, k=k, doy=day_of_year[ib], year=dates[ib][:4]))
    best = {}
    for c in cands:
        if c["year"] not in best or c["strength"] > best[c["year"]]["strength"]:
            best[c["year"]] = c
    strong = [c for c in best.values() if c["strength"] >= 0.01]
    circ = lambda x, y: min(abs(x - y) % 365, 365 - abs(x - y) % 365)
    season = None
    if len(strong) >= 2:
        season = min(strong, key=lambda c: sum(circ(c["doy"], o["doy"]) for o in strong))["doy"]
    ok = (lambda c: c["strength"] >= 0.01) if season is None else (lambda c: circ(c["doy"], season) <= 40)
    picked = []
    for c in cands:
        if not ok(c):
            continue
        if picked and c["p"] - picked[-1]["p"] < 190:
            if c["strength"] > picked[-1]["strength"]:
                picked[-1] = c
            continue
        picked.append(c)
    return {c["i"]: c["k"] for c in picked}


T = len(dates)
doy = []
for d in dates:
    y, m, dd = int(d[:4]), int(d[5:7]), int(d[8:10])
    doy.append((np.datetime64(d) - np.datetime64(f"{y}-01-01")).astype(int))
D = {}
for t in meta:
    r = json.load(open(f"{S}/tickers/{t['ticker']}.json"))
    px, dy = dec(r.get("close"), T), dec(r.get("Dividend Yield"), T)
    f1, f2 = dec(r.get("FFO FY1"), T), dec(r.get("FFO FY2"), T)
    rec = dict(px=px, dy=dy, sub=t.get("subindustry"))
    for nm, period, f in (("rev1", "FY1", f1), ("rev2", "FY2", f2)):
        rolls = detect_rolls(np.nan_to_num(f1), np.nan_to_num(f2), period, doy)
        lf = np.log(np.where(f > 0, f, np.nan))
        # chain-link: remove each roll step from the log path
        step = np.zeros(T)
        for i, k in rolls.items():
            step[i] = math.log(k)
        adj = lf - np.cumsum(step)
        rv = np.full(T, np.nan)
        rv[LB:] = (adj[LB:] - adj[:-LB]) * 100
        rec[nm] = rv
        rec[nm + "_rolls"] = len(rolls)
    D[t["ticker"]] = rec
names = sorted(D)
med_dy = np.nanmedian(np.concatenate([v["dy"] for v in D.values()]))
DYS = 1 / 100 if med_dy > 0.5 else 1.0
last_px = max(i for i in range(T) if np.isfinite(D[names[0]]["px"][i]))
samples = np.arange(W // 4, T, STEP)
ns = len(samples)
split = next(j for j, t in enumerate(samples) if dates[t] >= "2018-01-01")
print(f"{S}: {len(names)} names, {dates[0]}..{dates[-1]}, weekly samples {ns}; rolls found per name (median) FY1 {np.median([D[n]['rev1_rolls'] for n in names]):.0f}, FY2 {np.median([D[n]['rev2_rolls'] for n in names]):.0f}")


def pctile_at(x, idx):
    fin = np.isfinite(x)
    pos = np.cumsum(fin) - 1
    xf = x[fin]
    out = np.full(len(idx), np.nan)
    if len(xf) < MINOBS:
        return out
    win = swv(np.concatenate([np.full(W - 1, np.nan), xf]), W)
    ok = fin[idx]
    rows = win[pos[idx][ok]]
    cur = rows[:, -1][:, None]
    n = np.isfinite(rows).sum(1)
    p = ((rows < cur).sum(1) + 0.5 * (rows == cur).sum(1)) / n * 100
    p[n < MINOBS] = np.nan
    out[ok] = p
    return out


def nw_t(x, lag):
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    n = len(x)
    if n < 20:
        return float("nan")
    e = x - x.mean()
    v = e @ e / n
    for l in range(1, lag + 1):
        v += 2 * (1 - l / (lag + 1)) * (e[l:] @ e[:-l]) / n
    return x.mean() / math.sqrt(v / n)


def spearman_cols(a, b):
    out = []
    for j in range(a.shape[1]):
        ok = np.isfinite(a[:, j]) & np.isfinite(b[:, j])
        if ok.sum() < 8:
            out.append(np.nan)
            continue
        ra = np.argsort(np.argsort(a[ok, j])).astype(float)
        rb = np.argsort(np.argsort(b[ok, j])).astype(float)
        out.append(np.corrcoef(ra, rb)[0, 1])
    return np.array(out)


def fwd_ret(lr, dyd, h, L):
    s0, s1 = samples + L, samples + L + h
    r = np.full(ns, np.nan)
    ok = s1 < T
    r[ok] = lr[s1[ok]] - lr[s0[ok]] + np.nan_to_num(dyd[samples[ok]]) * h / 252
    return r


def report(label, sigp, sigl, R, h, L):
    lag = math.ceil((h + L) / STEP)
    s = np.where(sigp >= 90, R, np.where(sigp <= 10, -R, np.nan))
    has = np.isfinite(s).sum(0) > 0
    pdm = np.full(ns, np.nan)
    pdm[has] = np.nanmean(s[:, has], 0)
    m = lambda a: np.nanmean(a) * 100
    ic = spearman_cols(sigl, R)
    return (f"{label} h={h:2d} delay={L:2d}: extremes {m(pdm):+.2f}% (t {nw_t(pdm, lag):+.2f}) "
            f"[2010-17 {m(pdm[:split]):+.2f}% t {nw_t(pdm[:split], lag):+.2f} | 2018-26 {m(pdm[split:]):+.2f}% t {nw_t(pdm[split:], lag):+.2f}] "
            f"level IC {np.nanmean(ic):+.3f} (t {nw_t(ic, lag):+.2f})"), nw_t(pdm, lag), m(pdm[:split]), m(pdm[split:])


verdicts = {}
for kind in ("rev2", "rev1"):
    print(f"\n######## {kind.upper()} (FFO {'FY2' if kind == 'rev2' else 'FY1'} 3M revision, roll chain-linked) ########")
    for uni in ("sub", "all"):
        pairs = [(a, b) for a, b in itertools.combinations(names, 2) if uni == "all" or D[a]["sub"] == D[b]["sub"]]
        P = len(pairs)
        gp, gl = np.full((P, ns), np.nan), np.full((P, ns), np.nan)
        lrs, dyds = [], []
        for i, (a, b) in enumerate(pairs):
            g = D[a][kind] - D[b][kind]
            gp[i], gl[i] = pctile_at(g, samples), g[samples]
            lrs.append(np.log(D[a]["px"]) - np.log(D[b]["px"]))
            dyds.append((D[a]["dy"] - D[b]["dy"]) * DYS)
        print(f"-- pairs: {'same subindustry' if uni == 'sub' else 'all'} ({P})")
        for h in HS:
            for L in DELAYS:
                R = np.array([fwd_ret(lrs[i], dyds[i], h, L) for i in range(P)])
                line, t, m1, m2 = report("pairs", gp, gl, R, h, L)
                print("  " + line)
                if uni == "sub" and L == 5:
                    verdicts[(kind, h)] = (t, m1, m2)
    # single names vs their subindustry
    subs = {}
    for n in names:
        subs.setdefault(D[n]["sub"], []).append(n)
    nm_list = [n for n in names if len(subs[D[n]["sub"]]) >= 2]
    N = len(nm_list)
    npct, nlev = np.full((N, ns), np.nan), np.full((N, ns), np.nan)
    for i, n in enumerate(nm_list):
        npct[i], nlev[i] = pctile_at(D[n][kind], samples), D[n][kind][samples]
    print(f"-- single names vs their subindustry average ({N} names)")
    for h in HS:
        for L in (0, 5, 10):
            raw = np.array([fwd_ret(np.log(D[n]["px"]), D[n]["dy"] * DYS, h, L) for n in nm_list])
            R = raw.copy()
            for s_, members in subs.items():
                rows = [nm_list.index(m) for m in members if m in nm_list]
                if len(rows) >= 2:
                    R[rows] = raw[rows] - np.nanmean(raw[rows], 0)
            line, *_ = report("names", npct, nlev, R, h, L)
            print("  " + line)

print("\n== Pass bar (FactSet half of it): same-subindustry pairs, 5-day delay, t >= 2 and positive in both halves ==")
for (kind, h), (t, m1, m2) in sorted(verdicts.items()):
    ok = t >= 2 and m1 > 0 and m2 > 0
    print(f"  {kind} h={h}: t {t:+.2f}, 2010-17 {m1:+.2f}%, 2018-26 {m2:+.2f}% -> {'PASS' if ok else 'fail'}")

# Does the pair reading add anything beyond the two names? Pair extremes split by whether
# either leg is at its OWN extreme (top/bottom 10% of its own revision history).
print("\n== FY2 pair extremes, same subindustry, split by whether a leg is at its own extreme ==")
pairs = [(a, b) for a, b in itertools.combinations(names, 2) if D[a]["sub"] == D[b]["sub"]]
own = {n: pctile_at(D[n]["rev2"], samples) for n in names}
ext = lambda p: np.where(p >= 90, 1, np.where(p <= 10, -1, 0))
for h in HS:
    L = 5
    lag = math.ceil((h + L) / STEP)
    rows = {"a leg at its own extreme, same direction": [], "neither leg at its own extreme": []}
    per = {k: np.full((len(pairs), ns), np.nan) for k in rows}
    for i, (a, b) in enumerate(pairs):
        g = D[a]["rev2"] - D[b]["rev2"]
        p = pctile_at(g, samples)
        r = fwd_ret(np.log(D[a]["px"]) - np.log(D[b]["px"]), (D[a]["dy"] - D[b]["dy"]) * DYS, h, L)
        sgn = np.where(p >= 90, 1, np.where(p <= 10, -1, 0))
        nm = ext(own[a]) - ext(own[b])  # name-implied direction
        s = sgn * r
        agree = (sgn != 0) & (np.sign(nm) == sgn)
        none = (sgn != 0) & (nm == 0) & (ext(own[a]) == 0) & (ext(own[b]) == 0)
        per["a leg at its own extreme, same direction"][i] = np.where(agree, s, np.nan)
        per["neither leg at its own extreme"][i] = np.where(none, s, np.nan)
    for k, M in per.items():
        has = np.isfinite(M).sum(0) > 0
        pdm = np.full(ns, np.nan)
        pdm[has] = np.nanmean(M[:, has], 0)
        print(f"  h={h} delay=5 {k}: {np.nanmean(pdm)*100:+.2f}% (t {nw_t(pdm, lag):+.2f}, {int(np.isfinite(M).sum())} pair-weeks)")
