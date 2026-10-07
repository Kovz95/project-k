"""
Bloomberg BQL workbook parser for REIT Viz.

Separate from the FactSet parser (parse-workbook.py, `<TICKER>_mktdata` sheets).
parse-workbook.py detects this layout and hands the sheets here; the output
(per-ticker dates + RLE metric arrays + events) goes through the exact same
date-union / realign / merge / "Update Dates" machinery as a FactSet upload.

Layout (one sheet per ticker, built from a BQL.QUERY in B14 over a let()/get()
query held in B1):

    B9  "Ticker"   C9 "WELL US Equity"
    E9:F12         BICS classification, label | value: "BICS L1 Sector",
                   "BICS L2 Industry Group", "BICS L3 Industry",
                   "BICS L4 Sub-Industry" (found by label, not fixed cells)
    row 14         "#date" | "#close" | "#eps_fy1" | ...   (BQL item names),
                   then optional Excel formula columns with plain-text
                   headers (FORMULA_COLUMNS) to the right of the BQL block
    row 15+        one row per CALENDAR day (fill=Prev carries Friday into the
                   weekend), oldest first

plus column-per-ticker event sheets ("Ex Div date", "Earnings dates": row with
"<SYM> US Equity" headers, dates going down) and a "Periods" sheet (unused).

Everything is stored under the app's readable metric names (the same names the
FactSet parser emits wherever the metric exists in both) and in the app's
units: $ totals in millions, growth / yields / % off 52wk / Bull% / Bear% as
fractions, price changes and short interest in percent.
"""
import re
import sys
from datetime import datetime

# ─── BQL item → app metric ───
# kind:
#   raw   stored as-is
#   usd   company-level $ total → $ millions. Items whose query expression
#         already divides by 1m (e.g. #sales_fy1) are left alone, raw-dollar
#         ones (e.g. #sales_ltm, #ev) are divided by 1e6 — read from the query
#         text in B1; a size heuristic only when the query isn't in the sheet.
#   pct   BQL percent → fraction (÷100), for names the app shows ×100
#   mult  valuation multiple on a fundamental that can be ≤0 / ~0 (FFO, AFFO,
#         FCF): kept only when 0 < value ≤ MULT_CAP, else not meaningful
# Items that BQL evaluates once "as of today" when given their own window
# (52wk high/low, price changes, % off 52wk, average volume) and the growth
# rates are NOT read from the sheet — they are rebuilt per date from the daily
# series below, so old workbooks with the snapshot columns parse correctly too.
BQL_MAP = {
    # prices / volume
    "close": ("close", "raw"), "open": ("open", "raw"), "high": ("high", "raw"), "low": ("low", "raw"),
    "volume": ("Volume (shares)", "raw"),
    "turnover_usd": ("Dollar Volume ($)", "raw"),
    # next-quarter consensus
    "eps_nq": ("EPS (consensus NQ)", "raw"),
    "ebitda_nq": ("EBITDA (consensus NQ)", "usd"),
    "sales_nq": ("Sales (consensus NQ)", "usd"),
    "opinc_nq": ("Operating Income (consensus NQ)", "usd"),
    # EPS
    "eps_ltm": ("EPS LTM", "raw"), "eps_fy0": ("EPS FY0", "raw"),
    "eps_fy1": ("EPS FY1", "raw"), "eps_fy2": ("EPS FY2", "raw"),
    # FFO / AFFO per share
    "ffo_ltm_per_sh": ("FFO LTM", "raw"), "ffo_fy0_per_sh": ("FFO FY0", "raw"),
    "ffo_fy1_per_sh": ("FFO FY1", "raw"), "ffo_fy2_per_sh": ("FFO FY2", "raw"),
    "affo_ltm_per_sh": ("AFFO LTM", "raw"), "affo_fy0_per_sh": ("AFFO FY0", "raw"),
    "affo_per_sh_headline_fy1": ("AFFO FY1", "raw"), "affo_per_sh_headline_fy2": ("AFFO FY2", "raw"),
    # Sales / EBITDA / operating income ($m)
    "sales_ltm": ("Sales LTM", "usd"), "sales_fy0": ("Sales (FY0)", "usd"),
    "sales_fy1": ("Sales FY1", "usd"), "sales_fy2": ("Sales FY2", "usd"),
    "ebitda_ltm": ("EBITDA LTM", "usd"), "ebitda_fy0": ("EBITDA (FY0)", "usd"),
    "ebitda_fy1": ("EBITDA FY1", "usd"), "ebitda_fy2": ("EBITDA FY2", "usd"),
    "opinc_fy0": ("Operating Income (FY0)", "usd"), "op_inc_fy0": ("Operating Income (FY0)", "usd"),
    "opinc_fy1": ("Operating Income (consensus FY1)", "usd"),
    "opinc_fy2": ("Operating Income (consensus FY2)", "usd"),
    # book value / NAV
    "book_value_fy0": ("Book value (FY0)", "raw"),
    "bookvalueps_fy1": ("Book value (consensus FY1)", "raw"),
    "bookvalueps_fy2": ("Book value (consensus FY2)", "raw"),
    "tbv_per_sh": ("Tangible book value per share", "raw"),
    "nav_per_sh_reported": ("NAV per share (reported)", "raw"),
    "nav_per_sh_headline": ("NAV per share (headline)", "raw"),
    "nav_headline": ("NAV (headline, $m)", "usd"),
    "epra_nta_per_sh": ("EPRA NTA per share", "raw"),
    "epra_earnings_per_sh_fy0": ("EPRA EPS (FY0)", "raw"),
    "epra_niy": ("EPRA net initial yield", "pct"),
    # cash flow / balance sheet
    "fcf_fy1": ("Free cash flow (consensus FY1)", "usd"),
    "fcf_fy2": ("Free cash flow (consensus FY2)", "usd"),
    "fcf_lev_ltm": ("LTM Free Cash Flow (levered)", "usd"),
    "fcf_ps_ltm": ("LTM Free Cash Flow per share", "raw"),
    "ev": ("Enterprise Value", "usd"),
    "net_debt": ("Net Debt ($m)", "usd"),
    # dividends
    "dvd_yld_curr_ann": ("Dividend Yield", "pct"), "dvd_curr_ann": ("Dividend Yield", "pct"),
    "dvd_yld_ltm": ("Dividend Yield (LTM)", "pct"), "dvd_yld_fy0": ("Dividend Yield (FY0)", "pct"),
    "dvd_yld_fy1": ("Dividend Yield (FY1)", "pct"), "dvd_yld_fy2": ("Dividend Yield (FY2)", "pct"),
    "dps_headline_fy1": ("Dividend per share (consensus FY1)", "raw"),
    "dps_headline_fy2": ("Dividend per share (consensus FY2)", "raw"),
    # company guidance
    "eps_guid_nq": ("EPS (guidance NQ)", "raw"), "eps_guid_fy1": ("EPS (guidance FY1)", "raw"),
    "sales_guid_nq": ("Sales (guidance NQ)", "usd"), "sales_guid_fy1": ("Sales (guidance FY1)", "usd"),
    "ebitda_guid_nq": ("EBITDA (guidance NQ)", "usd"), "ebitda_guid_fy1": ("EBITDA (guidance FY1)", "usd"),
    "affo_guid_nq": ("AFFO (guidance NQ)", "raw"), "affo_guid_fy1": ("AFFO (guidance FY1)", "raw"),
    "ffo_guid_fy1": ("FFO (guidance FY1)", "raw"),
    # Guidance ÷ consensus − 1 (fraction). The plain FactSet EPS name is FY1
    # (dataService pairs "Guidance vs consensus - EPS" with "EPS (guidance FY1)"),
    # so the next-quarter EPS item carries "(NQ)". Sales / EBITDA have only the
    # next-quarter item and keep their plain names (saved charts use them).
    "guid_vs_cons_eps": ("Guidance vs consensus - EPS (NQ)", "raw"),
    "guid_vs_cons_sales": ("Guidance vs consensus - Sales", "raw"),
    "guid_vs_cons_ebitda": ("Guidance vs consensus - EBITDA", "raw"),
    "guid_vs_cons_eps_fy1": ("Guidance vs consensus - EPS", "raw"),
    "guid_vs_cons_ffo_fy1": ("Guidance vs consensus - FFO", "raw"),
    # valuation multiples — LTM / FY0 / FY1 / FY2
    "pe_ltm": ("P/E LTM", "raw"), "pe_fy0": ("P/E (FY0)", "raw"),
    "pe_fy1": ("P/E (FY1)", "raw"), "pe_fy2": ("P/E FY2", "raw"),
    "p_ffo_ltm": ("P/FFO LTM", "mult"), "p_ffo_fy0": ("P/FFO (FY0)", "mult"),
    "p_ffo_fy1": ("P/FFO (FY1)", "mult"), "p_ffo_fy2": ("P/FFO FY2", "mult"),
    "p_affo_ltm": ("P/AFFO LTM", "mult"), "p_affo_fy0": ("P/AFFO (FY0)", "mult"),
    "p_affo_fy1": ("P/AFFO (FY1)", "mult"), "p_affo_fy2": ("P/AFFO FY2", "mult"),
    "ps_ltm": ("P/S LTM", "raw"), "ps_fy0": ("P/S (FY0)", "raw"),
    "ps_fy1": ("P/S (FY1)", "raw"), "ps_fy2": ("P/S FY2", "raw"),
    "ev_ebitda_ltm": ("EV/EBITDA LTM", "raw"), "ev_ebitda_fy0": ("EV/EBITDA (FY0)", "raw"),
    "ev_ebitda_fy1": ("EV/EBITDA (FY1)", "raw"), "ev_ebitda_fy2": ("EV/EBITDA FY2", "raw"),
    "ev_s_ltm": ("EV/S (LTM)", "raw"), "ev_s_fy0": ("EV/S (FY0)", "raw"),
    "ev_s_fy1": ("EV/S (FY1)", "raw"), "ev_s_fy2": ("EV/S (FY2)", "raw"),
    "p_fcf_ltm": ("P/FCF (LTM)", "mult"), "p_fcf_fy0": ("P/FCF (FY0)", "mult"),
    "p_fcf_fy1": ("P/FCF (FY1)", "mult"), "p_fcf_fy2": ("P/FCF (FY2)", "mult"),
    "ev_fcf_ltm": ("EV/FCF (LTM)", "mult"), "ev_fcf_fy0": ("EV/FCF (FY0)", "mult"),
    "ev_fcf_fy1": ("EV/FCF (FY1)", "mult"), "ev_fcf_fy2": ("EV/FCF (FY2)", "mult"),
    "fcf_p_ltm": ("FCF/P (LTM)", "pct"), "fcf_p_fy0": ("FCF/P (FY0)", "pct"),
    "fcf_p_fy1": ("FCF/P (FY1)", "pct"), "fcf_p_fy2": ("FCF/P (FY2)", "pct"),
    "pb_ltm": ("P/B (LTM)", "raw"), "pb_fy0": ("P/B (FY0)", "raw"),
    "pb_fy1": ("P/B (FY1)", "raw"), "pb_fy2": ("P/B (FY2)", "raw"),
    "p_tbv": ("P / Tangible book value (P/TBV)", "raw"), "p_tbv_fy0": ("P/TBV (FY0)", "raw"),
    "p_tbv_fy1": ("P/TBV (FY1)", "raw"), "p_tbv_fy2": ("P/TBV (FY2)", "raw"),
    "peg": ("PEG ratio", "raw"),
    # returns (percent units, like the FactSet consensus columns)
    "roe": ("Return on equity (LTM)", "raw"), "roa": ("Return on assets (LTM)", "raw"),
    "rote": ("Return on tangible equity (LTM)", "raw"),
    "roe_cons_fy1": ("Return on equity (consensus FY1)", "raw"),
    "roe_cons_fy2": ("Return on equity (consensus FY2)", "raw"),
    "roa_cons_fy1": ("Return on assets (consensus FY1)", "raw"),
    "roa_cons_fy2": ("Return on assets (consensus FY2)", "raw"),
    # banks
    "nii_ltm": ("Net interest income (LTM)", "usd"), "nii_fy0": ("Net interest income (FY0)", "usd"),
    "nii_cons_fy1": ("Net interest income (consensus FY1)", "usd"),
    "nii_cons_fy2": ("Net interest income (consensus FY2)", "usd"),
    "ppnr_cons_fy1": ("Pre-provision net revenue (consensus FY1)", "usd"),
    "ppnr_cons_fy2": ("Pre-provision net revenue (consensus FY2)", "usd"),
    "nim_ltm": ("Net interest margin (LTM)", "raw"),
    "nim_cons_fy1": ("Net interest margin (consensus FY1)", "raw"),
    "nim_cons_fy2": ("Net interest margin (consensus FY2)", "raw"),
    "eff_ratio": ("Efficiency ratio", "raw"), "cet1": ("CET1 ratio", "raw"),
    "npl_ratio": ("Non-performing loan ratio", "raw"), "npl_ratio_level": ("Non-performing loan ratio", "raw"),
    "llp": ("Loan loss provision", "usd"), "tot_loans": ("Total loans", "usd"),
    "tot_deposits": ("Total deposits", "usd"), "loan_to_deposit": ("Loan to deposit ratio", "raw"),
    "tbvps_cons_fy1": ("Tangible book value per share (consensus FY1)", "raw"),
    "tbvps_cons_fy2": ("Tangible book value per share (consensus FY2)", "raw"),
    "tbvps_growth_fy1": ("TBVPS growth (FY1)", "pct"), "tbvps_growth_fy2": ("TBVPS growth (FY2)", "pct"),
    # insurers
    "combined_ratio": ("Combined ratio", "raw"), "loss_ratio": ("Loss ratio", "raw"),
    "expense_ratio": ("Expense ratio", "raw"),
    "combined_ratio_cons_fy1": ("Combined ratio (consensus FY1)", "raw"),
    "combined_ratio_cons_fy2": ("Combined ratio (consensus FY2)", "raw"),
    "net_premiums_earned": ("Net premiums earned (FY0)", "usd"),
    "embedded_value_per_sh": ("Embedded value ($m)", "usd"),
    "solvency_ii_ratio": ("Solvency II ratio", "raw"),
    # short interest / ratings
    "si_pct_float": ("Short Interest%", "raw"),
    "si_shares": ("SI Shares Short", "raw"),
    "si_days_to_cover": ("SI Days to Cover", "raw"),
    "buy_ratings": ("Buy Ratings", "raw"),
    "hold_ratings": ("Hold Ratings", "raw"),
    "sell_ratings": ("Sell Ratings", "raw"),
}
# Read but never stored: rebuilt per date below (see header comment), or
# superseded by our own Bull%/Bear% definition.
BQL_REBUILT = {
    "date", "high_52w", "low_52w", "pxchg_1y", "pxchg_6m", "pxchg_3m", "pxchg_1m",
    "pct_off_52w_high", "pct_off_52w_low", "adv_3m_shares", "adv_6m_shares", "adtv_3m_usd", "adtv_6m_usd",
    "eps_gth_fy1", "eps_gth_fy2", "sales_gth_fy1", "sales_gth_fy2", "ebitda_gth_fy1", "ebitda_gth_fy2",
    "opinc_gth_fy1", "opinc_gth_fy2", "book_gth_fy1", "book_gth_fy2", "nii_growth_fy1", "nii_growth_fy2",
    "bull_pct", "bear_pct",
    # dates=range(-3m, 0d) window → evaluated once as of today; the daily
    # change is rebuilt from the guidance series (or the formula columns).
    "chg_eps_guidance", "chg_sales_guidance", "chg_ebitda_guidance",
}

# Excel formula columns to the right of the BQL block (plain-text headers,
# lower-cased) → app metric. Daily change in FY1 guidance, as a fraction; the
# cells read "FY roll" on the day FY1 moves to a new fiscal year (→ no value).
FORMULA_COLUMNS = {
    "eps guid fy1 daily chg %": ("% change in EPS guidance", "raw"),
    "sales guid fy1 daily chg %": ("% change in Sales guidance", "raw"),
    "ebitda guid fy1 daily chg %": ("% change in EBITDA guidance", "raw"),
    "ffo/sh guid fy1 daily chg %": ("% change in FFO guidance", "raw"),
    "affo/sh guid fy1 daily chg %": ("% change in AFFO guidance", "raw"),
}
# Formula columns that only restate a BQL item (guidance vs consensus) — skipped
# so the same series doesn't appear twice under two names.
FORMULA_SKIP = {
    "eps guid nq vs cons %", "sales guid nq vs cons %", "ebitda guid nq vs cons %",
    "eps guid fy1 vs cons %", "ffo/sh guid fy1 vs cons %",
}
# BICS label (lower-case) → app classification fields. The app keeps six
# levels; BICS has four, so each BICS level fills the pair of app levels it
# corresponds to (filters on either level then agree).
BICS_LEVELS = {
    "bics l1 sector": ("economy", "sector"),
    "bics l2 industry group": ("subsector", "industryGroup"),
    "bics l3 industry": ("industry",),
    "bics l4 sub-industry": ("subindustry",),
}
# "#fy1_end" / "#fy1_end.period_end_date" (Bloomberg writes either, depending
# on the refresh): dates, not numbers — FY1's change marks the fiscal-year roll
# (stored as the "fy_roll" event, not as a metric).
PERIOD_END_RE = re.compile(r"^(fy\d+_end)(\.period_end_date)?$")
MULT_CAP = 200.0
# Bank balance-sheet items that mean nothing for a REIT (Bloomberg returns a
# constant or mis-scaled figure for most); skipped when the sheet's BICS
# industry is REIT. Kept for banks / insurers.
REIT_SKIP = {"tot_loans", "tot_deposits", "llp"}
# A column whose median |value| exceeds this is in raw dollars (a $m figure
# would mean a >$10tn company); smaller ones were already ÷1m in the query.
RAW_DOLLAR_THRESHOLD = 1e7


def _key(header):
    return str(header or "").strip().lstrip("#").strip().lower()


def query_scales(rows):
    """Units of the $ items as written in the sheet's BQL query (B1 holds the
    let(...) text): {item: True when the expression already divides by 1m}.
    Empty when no query text is found (the size heuristic is used instead)."""
    text = next((v for row in rows[:5] for v in row
                 if isinstance(v, str) and "let(" in v and "get(" in v), None)
    if not text:
        return {}
    out = {}
    for item, expr in re.findall(r"#(\w+)\s*=\s*(.*?);", text, re.S):
        out[item.lower()] = bool(re.search(r"/\s*1m\b", expr, re.I))
    return out


def _readable(key):
    """Fallback name for a BQL item not in BQL_MAP (new fields added to the query)."""
    return re.sub(r"\s+", " ", key.replace("_", " ")).strip()


def bql_ticker(raw):
    """'WELL US Equity' → 'WELL'; 'VNA GY Equity' → 'VNA-GY'; 'BRK/A US Equity'
    → 'BRK-A' (Yahoo share-class style — a '/' would break the ticker's file
    path and URLs)."""
    s = re.sub(r"\s+(equity|corp|index|comdty)\s*$", "", str(raw or "").strip(), flags=re.I)
    s = s.replace("/", "-")
    parts = s.split()
    if not parts:
        return ""
    if len(parts) >= 2 and parts[-1].upper() == "US":
        parts = parts[:-1]
    return "-".join(parts).upper()


def find_layout(rows):
    """Locate the BQL block. Returns (ticker_raw, header_row_idx, date_col) or None."""
    ticker_raw, header = None, None
    for r, row in enumerate(rows[:60]):
        for c, v in enumerate(row):
            s = str(v).strip() if v is not None else ""
            if s.lower() == "ticker" and ticker_raw is None:
                nxt = next((x for x in row[c + 1:] if x not in (None, "")), None)
                if nxt is not None:
                    ticker_raw = str(nxt)
            elif s.lower() == "#date" and header is None:
                header = (r, c)
    if header is None:
        return None
    return ticker_raw, header[0], header[1]


def read_bics(rows, header_row):
    """BICS classification cells above the BQL header: a 'BICS L… ' label with
    its value in the next non-empty cell of the same row. Returns the app's
    classification fields ({} when the sheet has none)."""
    out = {}
    for row in rows[:header_row]:
        for c, v in enumerate(row):
            fields = BICS_LEVELS.get(str(v).strip().lower()) if isinstance(v, str) else None
            if not fields:
                continue
            val = next((str(x).strip() for x in row[c + 1:] if x not in (None, "") and str(x).strip()), "")
            if val and val.lower() not in ("#n/a", "n/a", "#n/a n/a"):
                for f in fields:
                    out[f] = val
            break
    return out


def is_bql_sheet(rows):
    return find_layout(rows) is not None


# Ticker sheets whose BQL query returned an error instead of data (e.g.
# "#N/A N/A: Unable to retrieve data for #ev_ebitda_fy0" — one bad item fails
# the whole query). Filled by parse_bql_workbook: [{ticker, sheet, error}].
# parse-workbook.py writes it to <output_dir>/failed-sheets.json; a Replace
# upload keeps those names' existing data instead of dropping them.
FAILED_SHEETS = []


def failed_query(rows):
    """(ticker, error) when the sheet is a BQL ticker sheet whose query errored."""
    ticker_raw, err = None, None
    for row in rows[:60]:
        for c, v in enumerate(row):
            sv = str(v).strip() if v is not None else ""
            if sv.lower() == "ticker" and ticker_raw is None:
                nxt = next((x for x in row[c + 1:] if x not in (None, "")), None)
                if nxt is not None:
                    ticker_raw = str(nxt)
            elif err is None and sv.startswith("#N/A") and ("retrieve" in sv.lower() or "invalid" in sv.lower() or "error" in sv.lower()):
                err = sv
    if ticker_raw and err:
        return bql_ticker(ticker_raw), err
    return None


def _is_filled_copy(row_vals, prev_vals):
    """A weekday row that is an exact copy of the previous one (fill=Prev on a
    market holiday): identical OHLC + volume."""
    return prev_vals is not None and row_vals == prev_vals and any(v is not None for v in row_vals)


def parse_bql_sheet(rows, core, sheet_name=""):
    """Parse one ticker sheet. `core` is the parse-workbook module (shared
    helpers: parse_date, clean_numeric, rle, derive_bbg_metrics).
    Returns (ticker, dates, data, metrics) or None."""
    found = find_layout(rows)
    if not found:
        return None
    ticker_raw, hr, dc = found
    ticker = bql_ticker(ticker_raw) or bql_ticker(sheet_name)
    if not ticker:
        return None
    header = rows[hr]
    # First occurrence of each item wins (duplicated get() items are identical).
    # Formula columns (plain-text headers) go in their own map.
    cols, fcols, period_cols = {}, {}, {}
    for c in range(dc + 1, len(header)):
        raw = str(header[c] or "").strip()
        if not raw:
            continue
        k = _key(raw)
        if raw.startswith("#"):
            pm = PERIOD_END_RE.match(k)
            if pm:
                period_cols.setdefault(pm.group(1), c)
            elif k not in cols:
                cols[k] = c
        elif k in FORMULA_SKIP:
            continue
        elif k not in fcols:
            fcols[k] = c

    def num(row, k):
        c = cols.get(k)
        return core.clean_numeric(row[c]) if c is not None and c < len(row) else None

    # Trading days only: drop weekends, rows before the first price, and
    # weekday holiday rows that BQL's fill=Prev copied from the prior day.
    keep = []
    prev = None
    for r in range(hr + 1, len(rows)):
        row = rows[r]
        d = core.parse_date(row[dc] if dc < len(row) else None)
        if not d or datetime.strptime(d, "%Y-%m-%d").weekday() >= 5:
            continue
        sig = tuple(num(row, k) for k in ("open", "high", "low", "close", "volume"))
        if num(row, "close") is None:
            continue
        if _is_filled_copy(sig, prev):
            continue
        prev = sig
        keep.append((d, row))
    if not keep:
        return None
    dates = [d for d, _ in keep]
    n = len(dates)

    in_millions = query_scales(rows)
    is_reit = (read_bics(rows, hr).get("industry", "") or "").strip().upper() == "REIT"
    S = {}
    # Formula columns first: where one restates a rebuilt/windowed BQL item
    # (daily guidance change) the formula series is the real one.
    items = [(k, c, FORMULA_COLUMNS.get(k, (_readable(k), "raw"))) for k, c in fcols.items()]
    items += [(k, c, BQL_MAP.get(k, (_readable(k), "raw"))) for k, c in cols.items() if k not in BQL_REBUILT]
    for k, c, (name, kind) in items:
        if name in S:  # an alias (e.g. op_inc_fy0) of an item already read
            continue
        if is_reit and k in REIT_SKIP:
            continue
        vals = [core.clean_numeric(row[c]) if c < len(row) else None for _, row in keep]
        nz = sorted(abs(v) for v in vals if v)
        if not nz:
            continue
        # $ totals: the query says which items are already ÷1m; without the
        # query text, a median above $10m (as $m) means raw dollars.
        raw_dollars = (not in_millions[k]) if k in in_millions else nz[len(nz) // 2] > RAW_DOLLAR_THRESHOLD
        if kind == "usd" and raw_dollars:
            vals = [v / 1e6 if v is not None else None for v in vals]
        elif kind == "pct":
            vals = [v / 100 if v is not None else None for v in vals]
        elif kind == "mult":
            vals = [v if v is not None and 0 < v <= MULT_CAP else None for v in vals]
        S[name] = vals

    # Fiscal-year roll days: FY1's period-end date changes.
    fy_roll = []
    pc = period_cols.get("fy1_end")
    if pc is not None:
        prev_end = None
        for d, row in keep:
            v = row[pc] if pc < len(row) else None
            end = core.parse_date(v) if v not in (None, "") else None
            if end:
                if prev_end and end != prev_end:
                    fy_roll.append(d)
                prev_end = end

    _derive_bloomberg(S, n, set(fy_roll), dates)
    core.derive_bbg_metrics(S, dates)

    data, metrics = {}, []
    for name, vals in S.items():
        if any(v is not None for v in vals):
            data[name] = core.rle(vals)
            metrics.append(name)
    extras = {"classification": read_bics(rows, hr), "fy_roll": fy_roll}
    return ticker, dates, data, metrics, extras


# See shared/priceMultiples.ts (same list, applied to stored data on the server).
REBUILT_MULTIPLES = {
    "P/E (FY0)": ("close", "EPS FY0"),
    "P/E (FY1)": ("close", "EPS FY1"),
    "P/E FY2": ("close", "EPS FY2"),
    "P/E LTM": ("close", "EPS LTM"),
    "EV/EBITDA (FY0)": ("Enterprise Value", "EBITDA (FY0)"),
    "EV/EBITDA (FY1)": ("Enterprise Value", "EBITDA FY1"),
    "EV/EBITDA FY2": ("Enterprise Value", "EBITDA FY2"),
    "EV/S (FY0)": ("Enterprise Value", "Sales (FY0)"),
    "EV/S (FY1)": ("Enterprise Value", "Sales FY1"),
    "EV/S (FY2)": ("Enterprise Value", "Sales FY2"),
}


def _derive_bloomberg(S, n, roll_days=frozenset(), dates=()):
    """Bloomberg-specific derivations, run before the shared derive_bbg_metrics
    (which only fills names still missing)."""

    def put(name, arr):
        if name not in S and any(v is not None for v in arr):
            S[name] = arr

    def ratio(a, b, minus1=False, pos_den=True):
        A, B = S.get(a), S.get(b)
        if A is None or B is None:
            return [None] * n
        return [((x / y - 1) if minus1 else x / y)
                if x is not None and y is not None and (y > 0 if pos_den else y != 0) else None
                for x, y in zip(A, B)]

    # Ratings → FactSet-style split. Bloomberg's counts are already normalised:
    # Overweight/Outperform roll into Buy, Underweight/Underperform into Sell.
    b, h, s = S.get("Buy Ratings"), S.get("Hold Ratings"), S.get("Sell Ratings")
    if b and h and s:
        tot = [x + y + z if None not in (x, y, z) else None for x, y, z in zip(b, h, s)]
        put("Total ratings", tot)
        put("Bull%", [x / t if x is not None and t else None for x, t in zip(b, tot)])
        put("Bear%", [(y + z) / t if None not in (y, z) and t else None for y, z, t in zip(h, s, tot)])

    # Growth (fraction). EBITDA's FY0 name differs from the shared helper's
    # "{fam} FY0" pattern, so it is built here; the rest come from the helper.
    put("FY1 EBITDA Growth", ratio("EBITDA FY1", "EBITDA (FY0)", minus1=True))
    put("FY2 EBITDA Growth", ratio("EBITDA FY2", "EBITDA FY1", minus1=True))

    # Average daily dollar volume straight from Bloomberg turnover (the helper's
    # fallback is avg shares × close).
    dv = S.get("Dollar Volume ($)")
    if dv:
        for name, win in (("3M Avg Daily Dollar Volume ($)", 63), ("6M Avg Daily Dollar Volume ($)", 126)):
            put(name, [(sum(w) / len(w) if i >= win - 1 and (w := [x for x in dv[i - win + 1:i + 1] if x is not None]) else None)
                       for i in range(n)])

    # Indicated annual dividend per share = yield × price.
    y, c = S.get("Dividend Yield"), S.get("close")
    if y and c:
        put("Dividend", [a * p if a is not None and p is not None else None for a, p in zip(y, c)])

    # Daily change in FY1 guidance (fraction; FactSet's "% change in … guidance"),
    # for workbooks without the formula columns. No value on a fiscal-year roll
    # day (the new FY1 is a different year) or where guidance is missing.
    for fam in ("EPS", "Sales", "EBITDA", "FFO", "AFFO"):
        g = S.get(f"{fam} (guidance FY1)")
        if not g:
            continue
        chg, last = [None] * n, None
        for i, v in enumerate(g):
            if v is None:
                continue
            if last is not None and last != 0 and not (dates and dates[i] in roll_days):
                chg[i] = v / last - 1
            last = v
        put(f"% change in {fam} guidance", chg)

    # Price / EV multiples rebuilt from the series the app shows, so they
    # reconcile with them (the query already builds P/FFO as px_last / FFO).
    # Bloomberg's pe_ratio() uses its adjusted EPS, not the is_eps() series
    # stored as "EPS …", and the forward / FY0 ev_to_ebitda() / ev_to_sales()
    # use Bloomberg's own EV. OVERRIDES the query column (unlike put()); kept
    # in sync with shared/priceMultiples.ts (server migration). Skipped when
    # the inputs give nothing, so a missing input never wipes the series.
    for name, (num, den) in REBUILT_MULTIPLES.items():
        r = ratio(num, den)
        if any(v is not None for v in r):
            S[name] = r

    put("Net Debt / EBITDA", ratio("Net Debt ($m)", "EBITDA LTM"))
    # P / NAV on reported NAV, else Bloomberg's headline NAV.
    nav = "NAV per share (reported)" if "NAV per share (reported)" in S else "NAV per share (headline)"
    put("P / NAV", ratio("close", nav))


def parse_bql_event_sheet(rows, core):
    """Column-per-ticker event sheet: a header row of '<SYM> US Equity' cells,
    dates going down beneath each. Returns {ticker: [iso dates]}."""
    hdr = None
    for r, row in enumerate(rows[:30]):
        hits = [c for c, v in enumerate(row) if isinstance(v, str) and re.search(r"\bequity\s*$", v.strip(), re.I)]
        if hits:
            hdr = (r, hits)
            break
    if not hdr:
        return {}
    r0, cols = hdr
    out = {}
    for c in cols:
        t = bql_ticker(rows[r0][c])
        ds = sorted({d for r in range(r0 + 1, len(rows)) if c < len(rows[r]) and (d := core.parse_date(rows[r][c]))})
        if t and ds:
            out[t] = ds
    return out


def event_key_for_sheet(name):
    n = name.lower()
    if "ex div" in n or "ex-div" in n or "exdiv" in n:
        return "ex_dividend"
    if "earning" in n:
        return "earnings"
    return None


def parse_bql_workbook(wb, sheet_names, core, claimed, update_progress, pending_tickers, tickers_map, events):
    """Scan every sheet not already claimed by the FactSet / _bbg readers.
    Appends to pending_tickers / tickers_map / events in place. Returns the
    number of BQL ticker sheets parsed."""
    candidates = [s for s in sheet_names if s not in claimed]
    sheets = {}
    for s in candidates:
        try:
            sheets[s] = wb.get_sheet_by_name(s).to_python(skip_empty_area=False)
        except Exception as e:  # unreadable sheet — not ours
            print(f"  [bql] could not read sheet {s!r}: {e}", file=sys.stderr)
    ticker_sheets = [s for s in candidates if s in sheets and is_bql_sheet(sheets[s])]
    for s in candidates:
        if s in sheets and s not in ticker_sheets:
            f = failed_query(sheets[s])
            if f:
                FAILED_SHEETS.append({"ticker": f[0], "sheet": s, "error": f[1][:300]})
                print(f"  [bql] WARNING: {s}: query failed — {f[1][:160]}", file=sys.stderr)
    if not ticker_sheets:
        return 0
    print(f"  Bloomberg BQL layout: {len(ticker_sheets)} ticker sheets", file=sys.stderr)
    for idx, s in enumerate(ticker_sheets):
        update_progress(idx + 1, len(ticker_sheets), s)
        res = parse_bql_sheet(sheets[s], core, s)
        if res is None:
            print(f"  [bql {idx+1}/{len(ticker_sheets)}] Skipped {s} (no data)", file=sys.stderr)
            continue
        ticker, dates, data, metrics, extras = res
        tickers_map[ticker] = {"ticker": ticker, "dates": len(dates), "metrics": metrics, "source": "bloomberg"}
        if extras["classification"]:
            tickers_map[ticker]["classification"] = extras["classification"]
        if extras["fy_roll"]:
            events.setdefault(ticker, {})["fy_roll"] = extras["fy_roll"]
        pending_tickers.append((ticker, dates, data))
        cls = extras["classification"].get("subindustry", "unclassified")
        print(f"  [bql {idx+1}/{len(ticker_sheets)}] {ticker}: {len(dates)} dates, {len(metrics)} metrics, {cls}, {len(extras['fy_roll'])} FY rolls", file=sys.stderr)
    for s in candidates:
        key = event_key_for_sheet(s)
        if key and s in sheets and s not in ticker_sheets:
            ev = parse_bql_event_sheet(sheets[s], core)
            for t, ds in ev.items():
                events.setdefault(t, {})[key] = ds
            if ev:
                print(f"  [bql] {s}: {key} for {len(ev)} tickers", file=sys.stderr)
    return len(ticker_sheets)
