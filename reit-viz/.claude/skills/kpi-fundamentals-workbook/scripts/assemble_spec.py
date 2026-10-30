#!/usr/bin/env python3
"""Merge manifest.json + values/<TICKER>.json into the spec build_workbook.py
renders (see references/manifest-and-values.md).

usage: assemble_spec.py manifest.json values_dir spec.json

Prints a gap report to stderr: metrics with no Daloopa series, metrics with
no values for a company, periods with no report date (fatal), unit problems
(fatal).
"""
import json
import os
import sys

UNITS = {"$m", "$", "%", "bps", "x", "#", "sh (m)", "sq ft", "days", "years", "months"}
SCALE = {"usd": 1e-6, "usd_m": 1.0, "usd_k": 1e-3, "fraction": 1.0, "points": 1.0, "raw": 1.0}


def default_values_are(units):
    if units == "$m":
        return "usd_m"
    if units == "%":
        return "fraction"
    return "raw"


def convert(v, values_are, units, pct_style):
    if v is None or v == "":
        return None
    if isinstance(v, str):
        s = v.strip().replace(",", "")
        neg = s.startswith("(") and s.endswith(")")
        s = s.strip("()")
        v = -float(s) if neg else float(s)
    v = float(v) * SCALE[values_are]
    if units == "%":
        # normalise to fraction, then to the chosen style
        frac = v / 100.0 if values_are == "points" else v
        return frac * 100.0 if pct_style == "points" else frac
    return v


def main(manifest_path, values_dir, out_path):
    with open(manifest_path, encoding="utf-8") as f:
        man = json.load(f)
    periods = (man.get("quarters") or []) + (man.get("years") or [])
    pct_style = man.get("percentStyle", "fraction")
    fatal = []
    gaps = []

    def check_rows(rows, where):
        for row in rows:
            if "metric" in row:
                if row.get("units") not in UNITS:
                    fatal.append(f"{where}: '{row['metric']}' units '{row.get('units')}' not allowed")
                va = row.get("valuesAre") or default_values_are(row.get("units"))
                if va not in SCALE:
                    fatal.append(f"{where}: '{row['metric']}' valuesAre '{va}' unknown")
                if not row.get("daloopa"):
                    gaps.append(f"{where}: '{row['metric']}' has no Daloopa series")
    check_rows(man.get("rows") or [], "manifest")

    companies = []
    files = sorted(f for f in os.listdir(values_dir) if f.lower().endswith(".json"))
    if not files:
        fatal.append(f"no values files in {values_dir}")
    for fn in files:
        with open(os.path.join(values_dir, fn), encoding="utf-8") as f:
            vf = json.load(f)
        t = vf.get("ticker") or os.path.splitext(fn)[0].upper()
        rd = vf.get("reportDates") or {}
        for p in periods:
            if not rd.get(p):
                fatal.append(f"{t}: no report date for {p}")
        extra_rows = vf.get("extraRows") or []
        check_rows(extra_rows, t)
        vals = {**(vf.get("values") or {}), **(vf.get("extraValues") or {})}

        rows_out = []
        # shared rows, then this company's extra rows slotted under their headers
        shared = man.get("rows") or []
        extras_by_header = {}
        cur = ("", "")
        for row in extra_rows:
            if "category" in row:
                cur = (row["category"], "")
            elif "subcategory" in row:
                cur = (cur[0], row["subcategory"])
            else:
                extras_by_header.setdefault(cur, []).append(row)

        def emit_metric(row):
            name = row["metric"]
            units = row["units"]
            va = row.get("valuesAre") or default_values_are(units)
            src = vals.get(name) or {}
            conv = {}
            for p in periods:
                v = convert(src.get(p), va, units, pct_style)
                if v is not None:
                    conv[p] = v
            if not conv:
                # A row with no numbers would read as a header in the sheet.
                why = "has a Daloopa series but no values were pulled" if row.get("daloopa") else "has no Daloopa series"
                gaps.append(f"{t}: '{name}' {why} — omitted from this sheet")
                return
            out_row = {"metric": name, "units": units, "source": row.get("source", "Daloopa"), "values": conv}
            if row.get("concept"):
                out_row["concept"] = row["concept"]  # cross-company concept id → the sheet's Concept column
            rows_out.append(out_row)

        cur = ("", "")
        pending_extra = []

        def flush_extras():
            for row in pending_extra:
                emit_metric(row)
            pending_extra.clear()

        for row in shared:
            if "category" in row or "subcategory" in row:
                flush_extras()
                if "category" in row:
                    cur = (row["category"], "")
                else:
                    cur = (cur[0], row["subcategory"])
                rows_out.append(row)
                pending_extra.extend(extras_by_header.pop(cur, []))
            else:
                emit_metric(row)
        flush_extras()
        # extras whose header never appeared in the shared rows: append with their headers
        for (cat, sub), rows in extras_by_header.items():
            if cat:
                rows_out.append({"category": cat})
            if sub:
                rows_out.append({"subcategory": sub})
            for row in rows:
                emit_metric(row)
        # drop headers that ended up with no metric rows under them
        pruned = []
        for i, row in enumerate(rows_out):
            if "metric" in row:
                pruned.append(row)
                continue
            level = 0 if "category" in row else 1
            j = i + 1
            while j < len(rows_out) and "metric" not in rows_out[j] and (level == 1 or "category" not in rows_out[j]):
                j += 1
            if j < len(rows_out) and "metric" in rows_out[j]:
                pruned.append(row)
        rows_out = pruned

        companies.append({"ticker": t, "fiscalYearEnd": vf.get("fiscalYearEnd", "Dec"),
                          "reportDates": {p: rd[p] for p in periods if rd.get(p)}, "rows": rows_out})

    for g in gaps:
        print(f"gap: {g}", file=sys.stderr)
    if fatal:
        for f_ in fatal:
            print(f"error: {f_}", file=sys.stderr)
        sys.exit(1)
    spec = {"quarters": man.get("quarters") or [], "years": man.get("years") or [],
            "percentStyle": pct_style, "companies": companies}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(spec, f, indent=1)
    print(f"wrote {out_path}: {len(companies)} companies, {len(periods)} periods, {len(gaps)} gap(s)")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
