#!/usr/bin/env python3
"""
Server-side Excel workbook parser for Project K.
Uses python-calamine (Rust) for xlsx/xlsm (30x faster than openpyxl).
Falls back to pyxlsb for .xlsb binary format.
Writes per-ticker JSON files directly to disk — no massive stdout JSON blob.
Outputs lightweight metadata JSON to stdout.
"""
import sys
import json
import os
import re
import time
import urllib.request
from datetime import datetime, timedelta

_YAHOO_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"


def fetch_yahoo_name(ticker, timeout=10):
    """Best-effort fetch of company name via Yahoo chart meta. Returns '' on failure."""
    try:
        url = f"https://query2.finance.yahoo.com/v8/finance/chart/{ticker}?interval=1d&range=5d"
        req = urllib.request.Request(url, headers={"User-Agent": _YAHOO_UA})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read())
        meta = data["chart"]["result"][0]["meta"]
        return (meta.get("longName") or meta.get("shortName") or "").strip()
    except Exception:
        return ""

try:
    from python_calamine import CalamineWorkbook
except ImportError:
    CalamineWorkbook = None

try:
    from pyxlsb import open_workbook as open_xlsb
except ImportError:
    open_xlsb = None

# ─── Label-based row resolution ───
# Older versions of this parser used fixed row numbers, which broke when the
# workbook added/removed rows. We now locate each metric by matching the
# column-A label text against a list of token patterns. Labels are tokenized
# by splitting on non-alphanumerics and lowercased. Each rule must match the
# full ordered subsequence of tokens (gaps allowed) — token-boundary aware so
# "ps" doesn't match inside "eps" and "ffo" doesn't match inside "affo".
#
# Each entry: "metric output name" -> tuple of token patterns. Pattern semantics:
#   - lowercase string: must match a token exactly ("eps" matches "eps" not "epsfy1")
#   - if multiple patterns, they must appear in the label in order, with any
#     number of tokens (including zero) between them
# Rows reit-viz no longer carries, dropped whatever the workbook holds. Keep identical to
# shared/retiredMetrics.ts RETIRED_METRICS (scripts/test-retired-metrics.ts checks).
RETIRED_METRICS = ["Implied cap rate"]


def drop_retired_rows(pending_tickers, tickers_map):
    """Remove retired rows (any capitalisation) from every parsed name, all layouts."""
    retired = {m.strip().lower() for m in RETIRED_METRICS}
    dropped = {}
    for ticker, _, data in pending_tickers:
        for name in [n for n in data if n.strip().lower() in retired]:
            del data[name]
            dropped[name] = dropped.get(name, 0) + 1
        if ticker in tickers_map:
            tickers_map[ticker]["metrics"] = [m for m in tickers_map[ticker]["metrics"] if m.strip().lower() not in retired]
    for name, n in dropped.items():
        print(f"  dropped retired row '{name}' for {n} names", file=sys.stderr)


METRIC_LABEL_RULES = [
    # name                     ordered token sequence (must appear in label, in order)
    ("close",                  ("stock", "price", "close")),
    ("open",                   ("stock", "price", "open")),
    ("low",                    ("stock", "price", "low")),
    ("high",                   ("stock", "price", "high")),
    ("EPS FY1",                ("eps", "fy1")),
    ("EPS FY2",                ("eps", "fy2")),
    ("EBITDA FY1",             ("ebitda", "fy1")),
    ("EBITDA FY2",             ("ebitda", "fy2")),
    ("FFO FY1",                ("ffo", "fy1")),
    ("FFO FY2",                ("ffo", "fy2")),
    ("AFFO FY1",               ("affo", "fy1")),
    ("AFFO FY2",               ("affo", "fy2")),
    ("Sales FY1",              ("sales", "fy1")),
    ("Sales FY2",              ("sales", "fy2")),
    ("EPS LTM",                ("eps", "ltm")),
    ("Sales LTM",              ("sales", "ltm")),
    ("EBITDA LTM",             ("ebitda", "ltm")),
    ("FFO LTM",                ("ffo", "ltm")),
    ("AFFO LTM",               ("affo", "ltm")),
    ("EPS FY0",                ("eps", "fy0")),
    ("FFO FY0",                ("ffo", "fy0")),
    ("AFFO FY0",               ("affo", "fy0")),
    ("Dividend",               ("dividend", "current", "annualized")),  # "Dividend (Current Annualized)"
    ("Enterprise Value",       ("enterprise", "value")),
    ("52wk High",              ("52", "week", "high")),
    ("52wk Low",               ("52", "week", "low")),
    ("1Y Price Chg%",          ("1", "year", "price", "change")),
    ("6M Price Chg%",          ("6", "month", "price", "change")),
    ("3M Price Chg%",          ("3", "month", "price", "change")),
    ("1M Price Chg%",          ("1", "month", "price", "change")),
    ("Short Interest%",        ("short", "interest")),
    ("Buy Ratings",            ("buy", "ratings")),
    ("Hold Ratings",           ("hold", "ratings")),
    ("Sell Ratings",           ("sell", "ratings")),
    ("Bull%",                  ("bull",)),
    ("Bear%",                  ("bear",)),
    # Growth labels are metric-first in the workbook ("EPS growth FY1"); the
    # canonical output names stay period-first ("FY1 EPS Growth") because the
    # client references those spellings. Token-exact matching keeps "ffo" from
    # matching inside "affo".
    ("FY1 EPS Growth",         ("eps", "growth", "fy1")),
    ("FY2 EPS Growth",         ("eps", "growth", "fy2")),
    ("FY1 FFO Growth",         ("ffo", "growth", "fy1")),
    ("FY2 FFO Growth",         ("ffo", "growth", "fy2")),
    ("FY1 AFFO Growth",        ("affo", "growth", "fy1")),
    ("FY2 AFFO Growth",        ("affo", "growth", "fy2")),
    ("FY1 EBITDA Growth",      ("ebitda", "growth", "fy1")),
    ("FY2 EBITDA Growth",      ("ebitda", "growth", "fy2")),
    ("% off 52wk High",        ("off", "52", "week", "high")),
    ("% off 52wk Low",         ("off", "52", "week", "low")),
    ("P/E LTM",                ("p", "e", "ltm")),
    ("P/E FY2",                ("p", "e", "fy2")),
    ("P/S LTM",                ("p", "s", "ltm")),
    ("P/S FY2",                ("p", "s", "fy2")),
    ("EV/EBITDA LTM",          ("ev", "ebitda", "ltm")),
    ("EV/EBITDA FY2",          ("ev", "ebitda", "fy2")),
    ("P/FFO LTM",              ("p", "ffo", "ltm")),
    ("P/FFO FY2",              ("p", "ffo", "fy2")),
    ("P/AFFO LTM",             ("p", "affo", "ltm")),
    ("P/AFFO FY2",             ("p", "affo", "fy2")),
    ("FFO Yield LTM",          ("ffo", "yield", "ltm")),
    ("FFO Yield FY2",          ("ffo", "yield", "fy2")),
    ("AFFO Yield LTM",         ("affo", "yield", "ltm")),
    ("AFFO Yield FY2",         ("affo", "yield", "fy2")),
    ("Dividend Yield",         ("dividend", "yield")),
]

_TOKEN_SPLIT_RE = re.compile(r"[^a-z0-9]+")

# Date row of every mktdata sheet (1-based). Rows at or above it are structural
# (ticker, start/end date, the date axis itself) and are never metric series.
DATE_ROW = 8

# Labels that sit BELOW the date row but still aren't metrics. The fiscal-period
# helper rows (FY0/FY1/FY2/Next fiscal quarter) hold Excel date serials, so they
# carry numbers and would survive as bogus metrics unless skipped explicitly.
# (Section-divider rows like "EUROPEAN REITs" carry no data and are dropped
# automatically downstream, so they don't need to be listed here.)
NON_METRIC_LABELS = {
    "fy0", "fy1", "fy2", "next fiscal quarter",
    "ticker", "start date", "end date", "daily", "date",
}

def _tokenize_label(raw):
    """Lowercase, split on non-alphanumerics, drop empty tokens."""
    if raw is None:
        return ()
    s = str(raw).lower()
    return tuple(t for t in _TOKEN_SPLIT_RE.split(s) if t)

def _tokens_match_in_order(tokens, patterns):
    """Return True if every pattern appears in tokens, in order (gaps OK)."""
    ti = 0
    for p in patterns:
        found_p = False
        while ti < len(tokens):
            if tokens[ti] == p:
                found_p = True
                ti += 1
                break
            ti += 1
        if not found_p:
            return False
    return True

def build_row_map_from_labels(rows, date_row=DATE_ROW):
    """Scan column A of each row and build {row_index_1based: metric_name}.
    Returns the row map plus a list of canonical metrics that couldn't be found
    (for logging). Token-aware: "p", "s" patterns only match standalone tokens,
    never substrings.

    Two passes:
      1. Canonical rules (METRIC_LABEL_RULES) map a curated set of rows to stable,
         client-facing short names ("close", "EPS FY1", "P/E LTM", ...). These names
         are depended on across the client, so they must not drift.
      2. Generic capture — every OTHER labeled row below the date row becomes a
         metric under its raw column-A label. This means metrics newly added to the
         workbook are picked up automatically, with no edits to this file. Rows that
         turn out to carry no data are dropped by the caller.
    """
    # Pre-tokenize column A for each row
    tokens_by_row = []
    for r in rows:
        a = r[0] if r and len(r) > 0 else None
        tokens_by_row.append(_tokenize_label(a))

    # ── Pass 1: canonical rules → stable short names ──
    found = {}
    found_metrics = set()
    for metric_name, patterns in METRIC_LABEL_RULES:
        for idx, toks in enumerate(tokens_by_row, start=1):
            if not toks:
                continue
            if _tokens_match_in_order(toks, patterns):
                if metric_name not in found_metrics:
                    found[idx] = metric_name
                    found_metrics.add(metric_name)
                break
    missing = [m for m, _ in METRIC_LABEL_RULES if m not in found_metrics]

    # ── Pass 2: generic capture of every other labeled metric row ──
    used_names = set(found_metrics)
    for idx, toks in enumerate(tokens_by_row, start=1):
        if idx <= date_row or idx in found or not toks:
            continue
        if " ".join(toks) in NON_METRIC_LABELS:
            continue
        raw = rows[idx - 1][0]
        name = " ".join(str(raw).split())  # trim + collapse internal whitespace
        if not name or name in used_names:
            continue
        found[idx] = name
        used_names.add(name)

    return found, missing

# Excel epoch for serial date conversion (pyxlsb returns dates as serial numbers)
EXCEL_EPOCH = datetime(1899, 12, 30)

def is_xlsb(file_path):
    """Check if file is .xlsb format."""
    return file_path.lower().endswith('.xlsb')

def serial_to_date(serial):
    """Convert Excel serial date number to YYYY-MM-DD string."""
    if serial is None:
        return None
    try:
        n = float(serial)
        if n != n or n < 1:  # NaN or invalid
            return None
        return (EXCEL_EPOCH + timedelta(days=n)).strftime("%Y-%m-%d")
    except (ValueError, TypeError, OverflowError):
        return None

def parse_date(val):
    """Parse a cell value to YYYY-MM-DD string."""
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.strftime("%Y-%m-%d")
    if isinstance(val, (int, float)):
        # Could be an Excel serial date number
        d = serial_to_date(val)
        if d:
            return d
    s = str(val).strip()
    if not s:
        return None
    m = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})$', s)
    if m:
        return f"{m.group(3)}-{m.group(1).zfill(2)}-{m.group(2).zfill(2)}"
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})$', s)
    if m:
        return s
    return None

# Event sheets ("Earnings report dates", "Ex dividend dates"): one row per
# ticker, its dates going right from column B. A ticker's list is the LEADING
# block of date cells; it ends once this many cells in a row aren't dates. The
# 2026-11 FactSet workbook carried a block of spilled market data (prices,
# share counts, fiscal period ends, a daily date row) ~4,000 columns to the
# right of every list, and reading the whole row turned it into "events":
# DLR got every trading day Jun–Nov 2026, prices became 1900-dated events.
EVENT_LIST_END_GAP = 10
EVENT_MIN_DATE = "1990-01-01"


def _event_max_date():
    """Latest believable event date: three years out (scheduled prints)."""
    now = datetime.now()
    return f"{now.year + 3}-{now.month:02d}-{now.day:02d}"


def parse_event_date(val, max_date=None):
    """A cell that is genuinely an event date → YYYY-MM-DD, else None. Stricter
    than parse_date: a number counts only as a whole Excel serial (a price like
    226.97 is not a date), and the result must fall in 1990..today+3y."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        if val != val or float(val) != int(val):
            return None
        d = serial_to_date(val)
    else:
        d = parse_date(val)
    if not d or not re.match(r'^\d{4}-\d{2}-\d{2}$', d):
        return None
    if d < EVENT_MIN_DATE or d > (max_date or _event_max_date()):
        return None
    return d


def event_dates_from_cells(values):
    """One event-sheet row (the cells right of the ticker) → its sorted unique
    dates: the leading block of date cells, ended by EVENT_LIST_END_GAP cells
    in a row that aren't dates (blank or not) — counted from column B, so a
    ticker with no list never reaches whatever sits far to the right."""
    max_date = _event_max_date()
    out = []
    miss = 0
    for v in values:
        d = parse_event_date(v, max_date)
        if d:
            out.append(d)
            miss = 0
        else:
            miss += 1
            if miss >= EVENT_LIST_END_GAP:
                break
    return sorted(set(out))


def clean_numeric(v):
    """Convert cell value to float or None."""
    if v is None or v == "" or v == " " or v is False:
        return None
    try:
        n = float(v)
        if n != n:  # NaN check
            return None
        return n
    except (ValueError, TypeError):
        return None

def _round_store(v):
    """Stored precision: 4 decimals, or 6 significant figures for small
    magnitudes (a 1.5% yield stored as 0.0151 kept only 3 digits)."""
    if v == 0 or v != v or v in (float("inf"), float("-inf")):
        return v
    import math
    return round(v, max(4, 5 - int(math.floor(math.log10(abs(v))))))


def rle(values):
    """Run-length encode null values."""
    encoded = []
    null_count = 0
    for v in values:
        if v is None:
            null_count += 1
        else:
            if null_count > 0:
                encoded.append(f"~{null_count}")
                null_count = 0
            encoded.append(_round_store(v) if isinstance(v, float) else v)
    if null_count > 0:
        encoded.append(f"~{null_count}")
    return encoded

def rle_decode(encoded, length):
    """Expand an RLE array (values + '~N' null-run tokens) to a dense list of `length`
    (null-padded/truncated). Inverse of rle()."""
    out = []
    for item in encoded:
        if isinstance(item, str) and item.startswith("~"):
            try:
                out.extend([None] * int(item[1:]))
            except ValueError:
                pass
        else:
            out.append(item)
    if len(out) < length:
        out.extend([None] * (length - len(out)))
    elif len(out) > length:
        out = out[:length]
    return out


# The FactSet workbook's P/S rows have been price ÷ TOTAL sales ($m) instead of
# price ÷ sales per share (WELL showed 0.0187 instead of ~13), and the workbook
# carries no share count to repair them from. A P/S series with that signature
# is dropped rather than shown; a corrected workbook row passes and is kept.
_PS_SALES = {"P/S LTM": "Sales LTM", "P/S FY2": "Sales FY2"}


def drop_broken_ps(data, metrics, length, ticker=""):
    close = rle_decode(data["close"], length) if "close" in data else None
    if close is None:
        return metrics
    for ps_name, sales_name in _PS_SALES.items():
        if ps_name not in data or sales_name not in data:
            continue
        ps, sales = rle_decode(data[ps_name], length), rle_decode(data[sales_name], length)
        pairs = [(p, c / s) for p, c, s in zip(ps, close, sales) if p and c and s]
        if len(pairs) >= 20 and sum(1 for p, q in pairs if abs(p - q) <= 0.02 * abs(p)) >= 0.9 * len(pairs):
            del data[ps_name]
            print(f"  {ticker}: dropped {ps_name} (price / total sales, not per share)", file=sys.stderr)
    return [m for m in metrics if m in data]


def drop_stray_duplicates(pending_tickers, tickers_map, canonical_names):
    """Drop a generically-captured row that is an exact copy of another series
    on the same ticker AND whose name is rare across the workbook — a stray or
    mislabeled row (e.g. BNL's "roe 1" duplicating "Return on equity (LTM)").
    Canonical (METRIC_LABEL_RULES) names are never dropped, and a rare name is
    only dropped in favour of a twin that is canonical or more widespread, so
    two legitimately identical vendor rows both survive. Mirrored in
    server/realign.ts dropStrayDuplicates for merge uploads."""
    n = max(1, len(pending_tickers))
    freq = {}
    for _, _, data in pending_tickers:
        for name in data:
            freq[name] = freq.get(name, 0) + 1
    rare = max(2, int(0.05 * n))
    def pw_dense(values):
        out = []
        for item in values:
            if isinstance(item, str) and item.startswith("~"):
                out.extend([None] * int(item[1:]))
            else:
                out.append(item)
        return out
    def weight(name):
        return (1 if name in canonical_names else 0, freq.get(name, 0))
    for ticker, _, data in pending_tickers:
        groups = {}
        for name, values in data.items():
            groups.setdefault(json.dumps(values), []).append(name)
        for names in groups.values():
            # Too few points to call it a copy rather than a coincidence.
            if len(names) < 2 or sum(1 for v in pw_dense(data[names[0]]) if v is not None) < 20:
                continue
            keep = max(names, key=weight)
            for name in names:
                if name == keep or name in canonical_names or freq.get(name, 0) > rare:
                    continue
                if weight(name) >= weight(keep):
                    continue
                del data[name]
                print(f"  {ticker}: dropped stray duplicate row '{name}' (same values as '{keep}')", file=sys.stderr)
        if ticker in tickers_map:
            tickers_map[ticker]["metrics"] = [m for m in tickers_map[ticker]["metrics"] if m in data]


# ─── Calamine parsing (xlsx/xlsm) — fast Rust-based engine ───

def parse_mktdata_sheet_calamine(rows, ticker):
    """Parse a mktdata sheet from calamine row data (list of lists)."""
    DATE_ROW = 8  # 1-based

    if len(rows) < DATE_ROW:
        return None

    # Build row map dynamically by matching column-A labels (workbook layout drifts over time)
    row_map, missing = build_row_map_from_labels(rows)
    if missing:
        print(f"  [{ticker}] missing metrics: {missing}", file=sys.stderr)

    # Parse dates from row 8 (0-based index 7)
    date_row = rows[DATE_ROW - 1]
    dates = []
    for i in range(1, len(date_row)):
        d = parse_date(date_row[i])
        if d:
            dates.append(d)
        else:
            break
    if not dates:
        return None

    # Extract needed rows
    data = {}
    metrics = []
    num_cols = len(dates)
    for row_num, metric_name in row_map.items():
        if row_num - 1 >= len(rows):
            continue
        row = rows[row_num - 1]
        values = []
        for c in range(1, min(num_cols + 1, len(row))):
            values.append(clean_numeric(row[c]))
        # Pad if row is shorter than dates
        while len(values) < num_cols:
            values.append(None)
        if any(v is not None for v in values):
            data[metric_name] = rle(values)
            metrics.append(metric_name)

    return dates, data, metrics


def parse_tickerlist_calamine(rows):
    """Parse Tickerlist sheet from calamine row data."""
    ticker_meta = {}
    for row in rows[1:]:  # Skip header
        if not row or not row[0]:
            continue
        raw_ticker = str(row[0]).replace("-US", "").strip()
        def gv(idx, default=""):
            if idx < len(row) and row[idx] is not None:
                return str(row[idx]).strip()
            return default
        ticker_meta[raw_ticker] = {
            "ticker": raw_ticker,
            "name": gv(1),
            "economy": gv(2),
            "sector": gv(3),
            "subsector": gv(4),
            "industryGroup": gv(5),
            "industry": gv(6),
            "subindustry": gv(7, "Other"),
        }
    return ticker_meta


def parse_events_calamine(rows):
    """Parse an event sheet from calamine row data."""
    events = {}
    for row in rows[1:]:  # Skip header
        if not row or not row[0]:
            continue
        ticker = str(row[0]).replace("-US^", "").replace("-US", "").strip()
        events[ticker] = event_dates_from_cells(row[1:])
    return events


# ─── Bloomberg layout (<TICKER>_bbg sheets) ───
# Built by scripts/build-bloomberg-template.py. Unlike _mktdata (one shared date
# row, every metric row positional against it), each metric here is its own
# vertical BDH block: row 6 holds the metric label in the block's first column,
# row 8 the BDH formula, whose output is [date, value] pairs going down. Blocks
# are aligned BY DATE, so fields whose history starts later (or skips days)
# can't shift sideways. Two BDS blocks carry the event dates. A "Field Map" sheet
# supplies an optional per-label Scale (e.g. 0.01 for a percent field the app
# stores as a fraction). Metrics Bloomberg has no field for are derived here
# from the pulled ones (multiples, yields, growth, price changes, …).

BBG_LABEL_ROW = 6   # 1-based
BBG_DATA_ROW = 8    # 1-based — BDH/BDS formula cell (BDS header lands here)
# Carry a value forward onto later anchor dates for at most this many days —
# periodic series (fundamentals, short interest) become daily step series the
# way the FactSet workbook delivered them, without resurrecting dead fields.
BBG_CARRY_DAYS = 400
# Event blocks: label → (events key, header keyword, fallback column offset).
# DVD_HIST_ALL columns: Declared, Ex-Date, Record, Payable, …;
# EARN_ANN_DT_TIME_HIST_WITH_EPS: Year/Period, Announcement Date, …
BBG_EVENT_BLOCKS = {
    "ex dividend dates": ("ex_dividend", "ex", 1),
    "earnings report dates": ("earnings", "announcement", 1),
}


def _assign_metric_names(labels):
    """labels: ordered list of raw label strings. Returns {position: metric name}
    using the same two passes as build_row_map_from_labels (canonical rules pick
    the FIRST matching label; every other label keeps its raw text)."""
    toks = [_tokenize_label(l) for l in labels]
    found, used = {}, set()
    for metric_name, patterns in METRIC_LABEL_RULES:
        for i, t in enumerate(toks):
            if t and i not in found and _tokens_match_in_order(t, patterns):
                found[i] = metric_name
                used.add(metric_name)
                break
    for i, raw in enumerate(labels):
        if i in found or not toks[i] or " ".join(toks[i]) in NON_METRIC_LABELS:
            continue
        name = " ".join(str(raw).split())
        if name and name not in used:
            found[i] = name
            used.add(name)
    return found


def parse_field_map_scales(rows):
    """'Field Map' sheet → {label: scale}. Header row 1; col A label, col E scale."""
    scales = {}
    for row in rows[1:]:
        if not row or not row[0]:
            continue
        s = clean_numeric(row[4]) if len(row) > 4 else None
        if s is not None and s != 1:
            scales[" ".join(str(row[0]).split())] = s
    return scales


def _cell(rows, r, c):
    return rows[r][c] if r < len(rows) and c < len(rows[r]) else None


def _align_asof(series, anchor_dates):
    """series: {iso_date: value}. Value on/before each anchor date (≤ BBG_CARRY_DAYS old)."""
    pts = sorted(series.items())
    out, j, last_d, last_v = [], 0, None, None
    for d in anchor_dates:
        while j < len(pts) and pts[j][0] <= d:
            last_d, last_v = pts[j]
            j += 1
        if last_d is not None and (datetime.strptime(d, "%Y-%m-%d") - datetime.strptime(last_d, "%Y-%m-%d")).days <= BBG_CARRY_DAYS:
            out.append(last_v)
        else:
            out.append(None)
    return out


def _months_back(iso, months):
    """Same day-of-month `months` earlier (clipped to that month's last day)."""
    y, m, d = int(iso[:4]), int(iso[5:7]), int(iso[8:10])
    m -= months
    while m <= 0:
        m += 12
        y -= 1
    last = (datetime(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    return f"{y:04d}-{m:02d}-{min(d, last):02d}"


def derive_bbg_metrics(S, dates):
    """Fill metrics Bloomberg has no field for, from the pulled ones. S: {name:
    dense list aligned to `dates`}; only adds names that are absent. Units match
    the FactSet workbook: price changes in percent, yields / growth / Bull% /
    % off 52wk as fractions, multiples as plain ratios."""
    import bisect
    n = len(dates)

    def put(name, arr):
        if name not in S and any(v is not None for v in arr):
            S[name] = arr

    def div(a, b, minus1=False):
        A, B = S.get(a), S.get(b)
        if A is None or B is None:
            return [None] * n
        return [(x / y - 1 if minus1 else x / y) if x is not None and y is not None and y > 0 else None
                for x, y in zip(A, B)]

    close = S.get("close")
    if close:
        # Calendar-month lookback, close on/before the same day N months earlier —
        # reproduces the FactSet workbook's US price-change rows exactly.
        known = [(d, v) for d, v in zip(dates, close) if v is not None]
        kd = [d for d, _ in known]
        for name, months in (("1M Price Chg%", 1), ("3M Price Chg%", 3), ("6M Price Chg%", 6), ("1Y Price Chg%", 12)):
            arr = []
            for d, v in zip(dates, close):
                k = bisect.bisect_right(kd, _months_back(d, months)) - 1
                base = known[k][1] if k >= 0 and kd[0] <= _months_back(d, months) else None
                arr.append((v / base - 1) * 100 if v is not None and base else None)
            put(name, arr)
        hi_src, lo_src = S.get("high") or close, S.get("low") or close
        for name, src, fn in (("52wk High", hi_src, max), ("52wk Low", lo_src, min)):
            put(name, [(fn(w) if (w := [v for v in src[max(0, i - 251):i + 1] if v is not None]) else None)
                       for i in range(n)])
        put("% off 52wk High", div("close", "52wk High", minus1=True))
        put("% off 52wk Low", div("close", "52wk Low", minus1=True))
        for vol, win, dollar in (("3M Avg Daily Volume (shares)", 63, "3M Avg Daily Dollar Volume ($)"),
                                 ("6M Avg Daily Volume (shares)", 126, "6M Avg Daily Dollar Volume ($)")):
            v = S.get("Volume (shares)")
            if v:
                put(vol, [(sum(w) / len(w) if (w := [x for x in v[max(0, i - win + 1):i + 1] if x is not None]) and i >= win - 1 else None)
                          for i in range(n)])
            if vol in S:
                put(dollar, [a * b if a is not None and b is not None else None for a, b in zip(S[vol], close)])

    for fam in ("EPS", "FFO", "AFFO", "EBITDA"):
        put(f"FY1 {fam} Growth", div(f"{fam} FY1", f"{fam} FY0", minus1=True))
        put(f"FY2 {fam} Growth", div(f"{fam} FY2", f"{fam} FY1", minus1=True))
    for name, num, den in (
        ("Sales growth (FY1)", "Sales FY1", "Sales (FY0)"),
        ("Sales growth (FY2)", "Sales FY2", "Sales FY1"),
        ("Operating Income growth (FY1)", "Operating Income (consensus FY1)", "Operating Income (FY0)"),
        ("Operating Income growth (FY2)", "Operating Income (consensus FY2)", "Operating Income (consensus FY1)"),
        ("Book growth (FY1)", "Book value (consensus FY1)", "Book value (FY0)"),
        ("Book growth (FY2)", "Book value (consensus FY2)", "Book value (consensus FY1)"),
    ):
        put(name, div(num, den, minus1=True))

    for name, den in (
        ("P/E LTM", "EPS LTM"), ("P/E FY2", "EPS FY2"), ("P/E (FY1)", "EPS FY1"), ("P/E (FY0)", "EPS FY0"),
        ("P/FFO LTM", "FFO LTM"), ("P/FFO FY2", "FFO FY2"), ("P/FFO (FY1)", "FFO FY1"), ("P/FFO (FY0)", "FFO FY0"),
        ("P/AFFO LTM", "AFFO LTM"), ("P/AFFO FY2", "AFFO FY2"), ("P/AFFO (FY1)", "AFFO FY1"), ("P/AFFO (FY0)", "AFFO FY0"),
        ("P / Tangible book value (P/TBV)", "Tangible book value per share"),
        ("P / NAV", "NAV per share (reported)"),
    ):
        put(name, div("close", den))
    for name, num in (("FFO Yield LTM", "FFO LTM"), ("FFO Yield FY2", "FFO FY2"),
                      ("AFFO Yield LTM", "AFFO LTM"), ("AFFO Yield FY2", "AFFO FY2"),
                      ("Dividend Yield", "Dividend")):
        put(name, div(num, "close"))
    for name, den in (("EV/EBITDA LTM", "EBITDA LTM"), ("EV/EBITDA FY2", "EBITDA FY2"),
                      ("EV/S (LTM)", "Sales LTM"), ("EV/S (FY2)", "Sales FY2")):
        put(name, div("Enterprise Value", den))

    b, h, s = S.get("Buy Ratings"), S.get("Hold Ratings"), S.get("Sell Ratings")
    if b and h and s:
        put("Total ratings", [x + y + z if None not in (x, y, z) else None for x, y, z in zip(b, h, s)])
    put("Bull%", div("Buy Ratings", "Total ratings"))
    put("Bear%", div("Sell Ratings", "Total ratings"))


def parse_bbg_sheet_calamine(rows, ticker, scales=None):
    """Parse a <TICKER>_bbg sheet. Returns (dates, data, metrics, events) or None."""
    scales = scales or {}
    lr, dr = BBG_LABEL_ROW - 1, BBG_DATA_ROW - 1
    if len(rows) <= dr:
        return None
    label_row = rows[lr]
    starts = [c for c in range(1, len(label_row)) if label_row[c] is not None and str(label_row[c]).strip()]
    metric_blocks, events = [], {}
    for k, c in enumerate(starts):
        end = starts[k + 1] if k + 1 < len(starts) else max(len(r) for r in rows)
        label = " ".join(str(label_row[c]).split())
        ev = BBG_EVENT_BLOCKS.get(label.lower())
        if ev:
            key, keyword, fallback = ev
            col, first = c + fallback, dr
            for cc in range(c, end):  # BDS "Headers=Y" puts the header on the formula row
                t = _tokenize_label(_cell(rows, dr, cc))
                if keyword in t and "date" in t:
                    col, first = cc, dr + 1
                    break
            ds = sorted({d for r in range(first, len(rows)) if (d := parse_event_date(_cell(rows, r, col)))})
            if ds:
                events[key] = ds
            continue
        metric_blocks.append((label, c))

    names = _assign_metric_names([l for l, _ in metric_blocks])
    raw = {}
    for i, (label, c) in enumerate(metric_blocks):
        name = names.get(i)
        if not name:
            continue
        scale = scales.get(label, 1)
        ser = {}
        for r in range(dr, len(rows)):
            d = parse_date(_cell(rows, r, c))
            v = clean_numeric(_cell(rows, r, c + 1))
            if d and v is not None:
                ser[d] = v * scale
        if ser:
            raw[name] = ser
    if not raw:
        return None

    # Anchor on the price calendar when there is one; otherwise the union.
    anchor = sorted(raw["close"]) if "close" in raw else sorted({d for s in raw.values() for d in s})
    S = {name: (_align_asof(ser, anchor) if name != "close" else [ser.get(d) for d in anchor])
         for name, ser in raw.items()}
    derive_bbg_metrics(S, anchor)
    data, metrics = {}, []
    for name, vals in S.items():
        if any(v is not None for v in vals):
            data[name] = rle(vals)
            metrics.append(name)
    return anchor, data, metrics, events


# ─── pyxlsb parsing (xlsb) ───

def parse_mktdata_sheet_xlsb(ws, ticker, num_dates_hint=None):
    """Parse a mktdata sheet using pyxlsb row iterator.
    Materializes the sheet into a list-of-lists then applies label-based row resolution.
    """
    DATE_ROW = 8

    # Materialize the sheet into list-of-lists so we can use the same label-based
    # row resolution as the calamine path. The metric label needed rows are scattered
    # all the way through row ~130 anyway, so we read the whole sheet.
    rows = []
    for row in ws.rows():
        out_row = []
        for cell in row:
            out_row.append(cell.v if cell else None)
        rows.append(out_row)

    if len(rows) < DATE_ROW:
        return None

    # Build row map dynamically by matching column-A labels
    row_map, missing = build_row_map_from_labels(rows)
    if missing:
        print(f"  [{ticker}] missing metrics: {missing}", file=sys.stderr)

    # Parse dates from row 8
    date_row = rows[DATE_ROW - 1]
    dates = []
    for i in range(1, len(date_row)):
        d = parse_date(date_row[i])
        if d:
            dates.append(d)
        else:
            break
    if not dates:
        return None

    data = {}
    metrics = []
    num_cols = len(dates)
    for row_num, metric_name in row_map.items():
        if row_num - 1 >= len(rows):
            continue
        row = rows[row_num - 1]
        values = []
        for c in range(1, min(num_cols + 1, len(row))):
            values.append(clean_numeric(row[c]))
        while len(values) < num_cols:
            values.append(None)
        if any(v is not None for v in values):
            data[metric_name] = rle(values)
            metrics.append(metric_name)

    return dates, data, metrics


def parse_tickerlist_xlsb(ws):
    """Parse Tickerlist sheet using pyxlsb."""
    ticker_meta = {}
    first_row = True
    for row in ws.rows():
        if first_row:
            first_row = False
            continue
        if not row or not row[0] or not row[0].v:
            continue
        raw_ticker = str(row[0].v).replace("-US", "").strip()
        def gv(idx):
            """Get value from row at index."""
            if idx < len(row) and row[idx] and row[idx].v is not None:
                return str(row[idx].v).strip()
            return ""
        ticker_meta[raw_ticker] = {
            "ticker": raw_ticker,
            "name": gv(1),
            "economy": gv(2),
            "sector": gv(3),
            "subsector": gv(4),
            "industryGroup": gv(5),
            "industry": gv(6),
            "subindustry": gv(7) or "Other",
        }
    return ticker_meta


def parse_events_xlsb(ws):
    """Parse an event sheet using pyxlsb."""
    events = {}
    first_row = True
    for row in ws.rows():
        if first_row:
            first_row = False
            continue
        if not row or not row[0] or not row[0].v:
            continue
        ticker = str(row[0].v).replace("-US^", "").replace("-US", "").strip()
        events[ticker] = event_dates_from_cells([(row[c].v if row[c] else None) for c in range(1, len(row))])
    return events


# ─── Unified workbook parser ───

def parse_workbook(file_path, output_dir=None):
    """Parse workbook and optionally write ticker files directly to output_dir.
    
    If output_dir is set, writes per-ticker JSON files to output_dir/tickers/
    and returns only metadata (no tickerData in result).
    If output_dir is None, returns full tickerData in result (legacy mode).
    """
    xlsb = is_xlsb(file_path)
    use_calamine = (not xlsb) and (CalamineWorkbook is not None)
    
    if xlsb:
        if open_xlsb is None:
            raise RuntimeError("pyxlsb not installed — cannot parse .xlsb files")
        wb = open_xlsb(file_path)
        sheet_names = wb.sheets
    elif use_calamine:
        wb = CalamineWorkbook.from_path(file_path)
        sheet_names = wb.sheet_names
        print(f"  Using calamine (fast Rust engine)", file=sys.stderr)
    else:
        raise RuntimeError("python-calamine not installed — cannot parse .xlsx/.xlsm files")
    
    mktdata_sheets = [s for s in sheet_names if "_mktdata" in s.lower()]
    # Data mode the upload writes into (server/dataMode.ts → DATA_SOURCE). The two
    # vendors' datasets are never mixed: a FactSet workbook (<T>_mktdata sheets)
    # can't go into Bloomberg mode, and a Bloomberg one (_bbg / BQL sheets) can't
    # go into FactSet mode. Refused before anything is parsed or written.
    data_source = (os.environ.get("DATA_SOURCE") or "").strip().lower()
    bbg_layout_sheets = [s for s in sheet_names if s.lower().endswith("_bbg")]
    if data_source == "bloomberg" and mktdata_sheets:
        raise ValueError(
            f"This is a FactSet workbook ({len(mktdata_sheets)} sheets like '{mktdata_sheets[0]}') "
            f"but the upload is set to Bloomberg mode. Choose FactSet in Data Management, "
            f"or upload the Bloomberg workbook. Nothing was changed.")
    if data_source == "factset" and bbg_layout_sheets:
        raise ValueError(
            f"This is a Bloomberg workbook ({len(bbg_layout_sheets)} sheets like '{bbg_layout_sheets[0]}') "
            f"but the upload is set to FactSet mode. Choose Bloomberg in Data Management, "
            f"or upload the FactSet workbook. Nothing was changed.")
    if data_source == "factset" and not mktdata_sheets:
        raise ValueError(
            "No FactSet sheets (<TICKER>_mktdata) in this workbook, but the upload is set to "
            "FactSet mode. If it's a Bloomberg workbook, choose Bloomberg in Data Management. "
            "Nothing was changed.")
    if data_source == "bloomberg":
        mktdata_sheets = []
    tickerlist_sheet = None
    for s in sheet_names:
        if s.lower() in ("tickerlist", "ticker list"):
            tickerlist_sheet = s
            break
    
    all_dates = []
    tickers_map = {}
    events = {}
    
    # Set up output directory for direct file writes
    ticker_out_dir = None
    if output_dir:
        ticker_out_dir = os.path.join(output_dir, "tickers")
        os.makedirs(ticker_out_dir, exist_ok=True)
    
    ticker_data_legacy = {}  # Only used if output_dir is None
    
    # Buffer per-ticker (local_dates, data) so we can realign to a global UNION of dates after
    # all sheets are parsed. Without this, different trading calendars across regions (US 4126,
    # UK 4143, IT 4166, IN 4196) would cause positional misalignment vs the global dates axis.
    pending_tickers = []  # list of (ticker, local_dates, data)
    
    total_sheets = len(mktdata_sheets)
    
    # Write progress file so the server can report status to the client
    progress_file = os.path.join(output_dir, ".progress.json") if output_dir else None
    
    def update_progress(current, total, ticker_name, phase="parsing"):
        if progress_file:
            try:
                with open(progress_file, "w") as f:
                    json.dump({"phase": phase, "current": current, "total": total, "ticker": ticker_name}, f)
            except:
                pass
    
    # Parse mktdata sheets
    for idx, sheet_name in enumerate(mktdata_sheets):
        ticker = re.sub(r'-US_mktdata', '', sheet_name, flags=re.IGNORECASE)
        ticker = re.sub(r'_mktdata', '', ticker, flags=re.IGNORECASE).strip()
        
        update_progress(idx + 1, total_sheets, ticker)
        
        if xlsb:
            with wb.get_sheet(sheet_name) as ws:
                result = parse_mktdata_sheet_xlsb(ws, ticker)
        elif use_calamine:
            sheet = wb.get_sheet_by_name(sheet_name)
            rows = sheet.to_python()
            result = parse_mktdata_sheet_calamine(rows, ticker)
        
        if result is None:
            print(f"  [{idx+1}/{total_sheets}] Skipped {ticker} (no data)", file=sys.stderr)
            continue
        
        dates, data, metrics = result
        metrics = drop_broken_ps(data, metrics, len(dates), ticker)

        tickers_map[ticker] = {"ticker": ticker, "dates": len(dates), "metrics": metrics}
        
        # Buffer for post-parse realignment (do NOT write per-ticker files yet)
        pending_tickers.append((ticker, dates, data))
        
        print(f"  [{idx+1}/{total_sheets}] {ticker}: {len(dates)} dates, {len(metrics)} metrics", file=sys.stderr)

    # Bloomberg-layout sheets (build-bloomberg-template.py) — xlsx/xlsm only.
    bbg_sheets = [s for s in sheet_names if s.lower().endswith("_bbg")]
    if bbg_sheets and not use_calamine:
        print("  Bloomberg _bbg sheets need .xlsx/.xlsm (not .xlsb) — skipped", file=sys.stderr)
        bbg_sheets = []
    scales = {}
    if bbg_sheets:
        fm = next((s for s in sheet_names if s.lower() == "field map"), None)
        if fm:
            scales = parse_field_map_scales(wb.get_sheet_by_name(fm).to_python())
    for idx, sheet_name in enumerate(bbg_sheets):
        rows = wb.get_sheet_by_name(sheet_name).to_python()
        # B2 = app ticker (the sheet name can't hold every symbol); fall back to the name.
        ticker = str(_cell(rows, 1, 1) or "").strip() or sheet_name[:-4].strip()
        update_progress(idx + 1, len(bbg_sheets), ticker)
        result = parse_bbg_sheet_calamine(rows, ticker, scales)
        if result is None:
            print(f"  [bbg {idx+1}/{len(bbg_sheets)}] Skipped {ticker} (no data)", file=sys.stderr)
            continue
        dates, data, metrics, ev = result
        tickers_map[ticker] = {"ticker": ticker, "dates": len(dates), "metrics": metrics}
        pending_tickers.append((ticker, dates, data))
        if ev:
            events.setdefault(ticker, {}).update(ev)
        print(f"  [bbg {idx+1}/{len(bbg_sheets)}] {ticker}: {len(dates)} dates, {len(metrics)} metrics, events {list(ev)}", file=sys.stderr)

    # Bloomberg BQL layout (one sheet per ticker, "#date" header row) — its own
    # parser in parse_bloomberg.py; xlsx/xlsm only. Never in FactSet mode.
    if use_calamine and data_source != "factset":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import parse_bloomberg
        factset_event_sheets = {"ex dividend dates", "earnings report dates"}
        claimed = set(mktdata_sheets) | set(bbg_sheets) | {
            s for s in sheet_names
            if s == tickerlist_sheet or s.lower() in factset_event_sheets or s.lower() == "field map"
        }
        parse_bloomberg.parse_bql_workbook(
            wb, sheet_names, sys.modules[__name__], claimed, update_progress,
            pending_tickers, tickers_map, events,
        )

    # Retired rows (shared/retiredMetrics.ts), then stray duplicates — see helpers.
    drop_retired_rows(pending_tickers, tickers_map)
    drop_stray_duplicates(pending_tickers, tickers_map, {m for m, _ in METRIC_LABEL_RULES})

    # Build global date axis as UNION of all tickers' dates (sorted ISO strings sort chronologically)
    date_set = set()
    for _, local_dates, _ in pending_tickers:
        date_set.update(local_dates)
    all_dates = sorted(date_set)
    global_index = {d: i for i, d in enumerate(all_dates)}
    global_len = len(all_dates)
    print(f"  Global date axis: {global_len} unique dates (union of {len(pending_tickers)} tickers)", file=sys.stderr)
    
    # Realign each ticker's metric arrays to the global axis, then write.
    # The per-metric arrays are RLE-encoded, so they must be decoded to a dense
    # series (one slot per local date) before remapping by date — indexing the
    # RLE array positionally would scatter the "~N" tokens. Re-encode after.
    for ticker, local_dates, data in pending_tickers:
        # Map local index -> global index for this ticker
        local_to_global = [global_index[d] for d in local_dates]
        local_len = len(local_dates)
        realigned = {}
        for metric_name, values in data.items():
            dense = rle_decode(values, local_len)  # align to local_dates
            new_arr = [None] * global_len
            for li in range(local_len):
                v = dense[li]
                if v is not None:
                    new_arr[local_to_global[li]] = v
            realigned[metric_name] = rle(new_arr)
        
        if ticker_out_dir:
            with open(os.path.join(ticker_out_dir, f"{ticker}.json"), "w") as f:
                json.dump(realigned, f)
        else:
            ticker_data_legacy[ticker] = realigned
    
    # Parse Tickerlist
    ticker_meta = {}
    if tickerlist_sheet and tickerlist_sheet in sheet_names:
        if xlsb:
            with wb.get_sheet(tickerlist_sheet) as ws:
                ticker_meta = parse_tickerlist_xlsb(ws)
        elif use_calamine:
            sheet = wb.get_sheet_by_name(tickerlist_sheet)
            rows = sheet.to_python()
            ticker_meta = parse_tickerlist_calamine(rows)
        print(f"  Parsed Ticker List: {len(ticker_meta)} entries", file=sys.stderr)
    
    # Parse event sheets
    for ev_name, ev_key in [("Ex dividend dates", "ex_dividend"), ("Earnings report dates", "earnings")]:
        found_name = None
        for s in sheet_names:
            if s.lower() == ev_name.lower():
                found_name = s
                break
        if found_name:
            if xlsb:
                with wb.get_sheet(found_name) as ws:
                    ev_data = parse_events_xlsb(ws)
            elif use_calamine:
                sheet = wb.get_sheet_by_name(found_name)
                rows = sheet.to_python()
                ev_data = parse_events_calamine(rows)
            for ticker, dates_list in ev_data.items():
                if ticker not in events:
                    events[ticker] = {}
                events[ticker][ev_key] = dates_list
            print(f"  Parsed {ev_name}: {len(ev_data)} tickers", file=sys.stderr)
    
    if hasattr(wb, 'close'):
        wb.close()
    
    # Build tickers array with metadata
    tickers = []
    missing_name_syms = []
    for t_info in sorted(tickers_map.values(), key=lambda x: x["ticker"]):
        meta = ticker_meta.get(t_info["ticker"], {
            "ticker": t_info["ticker"],
            "name": "",
            "economy": "", "sector": "", "subsector": "",
            "industryGroup": "", "industry": "Other", "subindustry": "Other",
        })
        # Bloomberg sheets carry their own BICS classification; a Tickerlist row
        # (FactSet) for the same ticker still wins.
        if t_info.get("classification") and t_info["ticker"] not in ticker_meta:
            meta = {**meta, **t_info["classification"], "classSource": "bloomberg-bics"}
        if not (meta.get("name") or "").strip():
            missing_name_syms.append(t_info["ticker"])
        tickers.append({
            **meta,
            **({"ratioSource": t_info["ratioSource"]} if t_info.get("ratioSource") else {}),
            "dates": t_info["dates"],
            "metrics": t_info["metrics"],
        })

    # Yahoo fallback: enrich any blank 'name' fields via Yahoo chart meta.
    # Tickerlist sometimes ships with blank column B for ~35% of rows; this guarantees
    # the Charts/Data tabs show real company names instead of just the symbol.
    if missing_name_syms:
        print(f"  Enriching {len(missing_name_syms)} blank names via Yahoo...", file=sys.stderr)
        name_map = {}
        for sym in missing_name_syms:
            nm = fetch_yahoo_name(sym)
            if nm:
                name_map[sym] = nm
            time.sleep(0.25)
        if name_map:
            for t in tickers:
                if not (t.get("name") or "").strip() and t["ticker"] in name_map:
                    t["name"] = name_map[t["ticker"]]
                    t["nameSource"] = "lookup"
            print(f"  Yahoo name fallback filled {len(name_map)}/{len(missing_name_syms)} names", file=sys.stderr)
        # Final fallback: any still-blank names default to the ticker symbol
        for t in tickers:
            if not (t.get("name") or "").strip():
                t["name"] = t["ticker"]
                t["nameSource"] = "lookup"
    
    result = {
        "ok": True,
        "tickers": tickers,
        "dates": all_dates,
        "events": events,
        # Bloomberg sheets whose BQL query errored (no data) — shown to the user
        # after the upload; a Replace keeps their previous data.
        "failedSheets": [f for f in (getattr(sys.modules.get("parse_bloomberg"), "FAILED_SHEETS", None) or [])
                         if f["ticker"] not in {t.get("ticker") for t in tickers}],
    }
    # Bloomberg valuation ratios: mode (workbook / computed), per-ticker
    # fallbacks and computed-vs-sheet agreement (parse_bloomberg.RATIO_REPORT).
    ratio_report = getattr(sys.modules.get("parse_bloomberg"), "RATIO_REPORT", None)
    if ratio_report and (ratio_report["compare"] or ratio_report["tickers"] or ratio_report["mode"] == "computed"):
        result["ratioReport"] = ratio_report
    
    if output_dir:
        # Write dates, events, tickers metadata to output_dir as well
        with open(os.path.join(output_dir, "dates.json"), "w") as f:
            json.dump(all_dates, f)
        with open(os.path.join(output_dir, "events.json"), "w") as f:
            json.dump(events, f, indent=2)
        with open(os.path.join(output_dir, "tickers.json"), "w") as f:
            json.dump(tickers, f, indent=2)
        # Bloomberg sheets whose query errored (no data parsed) — the server
        # keeps those names' existing data on a Replace (swapInParsedDataset).
        failed = getattr(sys.modules.get("parse_bloomberg"), "FAILED_SHEETS", None) or []
        failed = [f for f in failed if f["ticker"] not in {t.get("ticker") for t in tickers}] if isinstance(tickers, list) else failed
        with open(os.path.join(output_dir, "failed-sheets.json"), "w") as f:
            json.dump(failed, f, indent=2)
    else:
        result["tickerData"] = ticker_data_legacy
    
    return result

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: parse-workbook.py <file_path> [output_dir]"}))
        sys.exit(1)
    
    file_path = sys.argv[1]
    output_dir = sys.argv[2] if len(sys.argv) > 2 else None
    
    if not os.path.exists(file_path):
        print(json.dumps({"error": f"File not found: {file_path}"}))
        sys.exit(1)
    
    fmt = "xlsb" if is_xlsb(file_path) else "xlsx/xlsm"
    print(f"Parsing {file_path} ({os.path.getsize(file_path)/1024/1024:.1f} MB) [format: {fmt}]...", file=sys.stderr)
    if output_dir:
        print(f"Output directory: {output_dir}", file=sys.stderr)
    
    try:
        result = parse_workbook(file_path, output_dir)
        print(f"Done: {len(result['tickers'])} tickers, {len(result['dates'])} dates", file=sys.stderr)
        # Stdout: only metadata (small). tickerData is written to disk directly.
        json.dump(result, sys.stdout)
    except Exception as e:
        import traceback
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"error": str(e)}))
        sys.exit(1)
