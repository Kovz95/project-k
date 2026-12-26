"""Phase 1 acceptance for scripts/parse_fundamentals.py
(docs/fundamentals-parser-plan.md): builds the synthetic fixture, runs the
parser into a scratch dir and asserts the period tables + catalog.

usage: python scripts/test-fixtures/check-fundamentals-parser.py [--keep]
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPTS = os.path.dirname(HERE)
PARSER = os.path.join(SCRIPTS, "parse_fundamentals.py")
MAKER = os.path.join(HERE, "make-fundamentals-workbook.py")

passed = failed = 0


def check(name, ok, detail=""):
    global passed, failed
    if ok:
        passed += 1
        print(f"  PASS {name}")
    else:
        failed += 1
        print(f"  FAIL {name}{' — ' + str(detail) if detail != '' else ''}")


def main():
    keep = "--keep" in sys.argv
    tmp = tempfile.mkdtemp(prefix="reit-viz-fund-")
    try:
        wb = os.path.join(tmp, "fixture.xlsx")
        out = os.path.join(tmp, "out")
        subprocess.run([sys.executable, MAKER, wb], check=True, capture_output=True)
        env = {**os.environ, "DATA_SOURCE": "factset", "PYTHONIOENCODING": "utf-8"}
        proc = subprocess.run([sys.executable, PARSER, wb, out], env=env, capture_output=True, text=True, encoding="utf-8")
        check("parser exits 0", proc.returncode == 0, proc.stderr[-800:])
        res = json.loads(proc.stdout)
        check("result ok", res.get("ok") is True and res["mode"] == "factset")
        check("layout QQQQ QQQQ YY", res["layout"] == "QQQQ QQQQ YY")
        tick = {t["ticker"]: t for t in res["tickers"]}
        check("two companies, Cover skipped", set(tick) == {"AAA", "BBB"} and [s["sheet"] for s in res["skippedSheets"]] == ["Cover"], res["skippedSheets"])
        check("-US sheet suffix stripped", tick["AAA"]["sheet"] == "AAA-US")
        check("8 quarters + 2 years each", all(t["quarters"] == 8 and t["years"] == 2 for t in tick.values()))
        check("estimate column warned + skipped", sum("FY25E" in w for w in res["warnings"]) == 2, res["warnings"])

        def load(t):
            with open(os.path.join(out, "fundamentals", f"{t}.json"), encoding="utf-8") as f:
                return json.load(f)
        a, b = load("AAA"), load("BBB")

        # Fiscal year ends
        check("AAA FYE Dec from cell", a["fiscalYearEndMonth"] == 12 and a["fyeSource"] == "cell", (a["fiscalYearEndMonth"], a["fyeSource"]))
        check("BBB FYE Jun inferred from report dates", b["fiscalYearEndMonth"] == 6 and b["fyeSource"] == "report dates", (b["fiscalYearEndMonth"], b["fyeSource"]))
        bq = {p["label"]: p for p in b["periods"]["Q"]}
        check("BBB fiscal 1Q24 ends 2023-09-30", bq["1Q24"]["end"] == "2023-09-30", bq["1Q24"])
        check("BBB fiscal 4Q24 ends 2024-06-30", bq["4Q24"]["end"] == "2024-06-30")
        check("BBB FY24 ends 2024-06-30", b["periods"]["FY"][-1]["end"] == "2024-06-30", b["periods"]["FY"])
        aq = {p["label"]: p for p in a["periods"]["Q"]}
        check("AAA 1Q24 ends 2024-03-31, reported 38d later", aq["1Q24"]["end"] == "2024-03-31" and aq["1Q24"]["reported"] == "2024-05-08" and aq["1Q24"]["stamp"] == "row", aq["1Q24"])
        check("periods sorted by end", [p["end"] for p in a["periods"]["Q"]] == sorted(p["end"] for p in a["periods"]["Q"]))
        check("quarter periods carry fiscal year/quarter", aq["3Q23"]["fiscalYear"] == 2023 and aq["3Q23"]["fiscalQuarter"] == 3)

        # Values / units
        v, m = a["values"], a["metricMeta"]
        check("$m stored as-is", v["Total revenue"]["Q"][0] == 400.0 and v["Total revenue"]["FY"] == [1672.0, 1864.0])
        check("$bn scaled to $m, label $m", v["Total assets"]["Q"][0] == 4000.0 and m["Total assets"]["unitLabel"] == "$m" and m["Total assets"]["unit"] == "usd_m", m["Total assets"])
        check("% in points → fraction", abs(v["NOI margin"]["Q"][0] - 0.682) < 1e-9, v["NOI margin"]["Q"][0])
        check("% with Excel % format stays fraction", abs(v["Occupancy"]["Q"][0] - 0.95) < 1e-9, v["Occupancy"]["Q"][0])
        check("blank unit inferred pct from name", m["Same-store NOI growth"]["unit"] == "pct" and abs(v["Same-store NOI growth"]["Q"][0] - 0.03) < 1e-9, m["Same-store NOI growth"])
        check("x → mult", m["Net debt / EBITDA"]["unit"] == "mult")
        check("# → count", m["Properties"]["unit"] == "count" and v["Properties"]["Q"][0] == 100.0)
        check("sh (m) → shares_m", m["Shares outstanding"]["unit"] == "shares_m")
        check("bps kept", m["Leverage"]["unit"] == "bps" and v["Leverage"]["Q"][0] == 150.0)
        check("parentheses negative", v["Net income"]["Q"][0] == -12.5 and v["Net income"]["FY"][0] == -10.0)
        check("missing quarter is null", v["Net debt"]["Q"][2] is None and v["Net debt"]["Q"][3] == 1630.0)
        check("source carried", m["Net debt"]["source"] == "FactSet" and m["Total revenue"]["source"] == "Company filings")

        # Categories
        check("category title-cased", m["Total revenue"]["category"] == "Income Statement", m["Total revenue"]["category"])
        check("sub-category by indent", m["Total revenue"]["subcategory"] == "Revenue" and m["NOI margin"]["subcategory"] == "Margins")
        check("new category closes sub-category", m["Net debt"]["category"] == "Balance Sheet" and m["Net debt"]["subcategory"] == "")
        check("sub-category after metrics in a category", m["Leverage"]["category"] == "Balance Sheet" and m["Leverage"]["subcategory"] == "Operating")
        check("valueless metric row skipped, not a header", "Pending metric" not in v and m["Same-store NOI growth"]["subcategory"] == "Operating"
              and any("Pending metric" in w and "skipped" in w for w in res["warnings"]), [w for w in res["warnings"] if "Pending" in w])
        check("duplicate name keyed by sub-category", "Margins – Other" in v and m["Margins – Other"]["subcategory"] == "Margins" and res["duplicates"][0]["key"] == "Margins – Other", res["duplicates"])
        check("duplicate % in points → fraction", abs(v["Margins – Other"]["Q"][0] - 0.01) < 1e-9, v["Margins – Other"]["Q"][0])
        check("sheet row order kept", a["order"][:4] == ["Total revenue", "Rental revenue", "Other", "NOI margin"], a["order"][:4])
        # Optional Concept column (AAA has it, BBB doesn't): tags land in metricMeta.concept as-is
        check("Concept column: tags carried per row", m["Total revenue"].get("concept") == "revenue" and m["NOI margin"].get("concept") == "noi_margin"
              and m["Same-store NOI growth"].get("concept") == "ss_noi_growth" and m["Rental revenue"].get("concept") == "nonsense_tag", {k: v.get("concept") for k, v in m.items()})
        check("Concept column: untagged rows have none", m["Occupancy"].get("concept") is None and all(v.get("concept") is None for v in b["metricMeta"].values()))
        check("Concept column: values still parse from column E", v["Total revenue"]["Q"][0] == 400.0 and len(a["periods"]["Q"]) == 8)

        # Catalog
        with open(os.path.join(out, "metric-catalog.json"), encoding="utf-8") as f:
            cat = json.load(f)
        mets = cat["metrics"]
        check("catalog: per-company (Q)/(FY) entries, 2 companies × (17 rows × 2 + 2 Q-only guidance rows)", "AAA · Total revenue (Q)" in mets and "AAA · Total revenue (FY)" in mets
              and "BBB · Total revenue (Q)" in mets and "Total revenue (Q)" not in mets and "AAA · Core FFO per share guidance, low (Q)" in mets
              and "AAA · Core FFO per share guidance, low (FY)" not in mets and len(mets) == 72, len(mets))
        e = mets["AAA · NOI margin (Q)"]
        check("catalog entry fields", e["base"] == "AAA · NOI margin" and e["ticker"] == "AAA" and e["row"] == "NOI margin" and e["cadence"] == "Q"
              and e["kind"] == "fundamental" and e["unit"] == "pct" and e["category"] == "Income Statement" and e["subcategory"] == "Margins"
              and e["decimals"] == 2 and e["tickers"] == 1, e)
        check("catalog order follows the sheet, company by company", mets["AAA · Total revenue (Q)"]["order"] < mets["AAA · NOI margin (Q)"]["order"]
              < mets["AAA · Net debt (Q)"]["order"] < mets["BBB · Total revenue (Q)"]["order"])
        check("catalog categories per company", [(c["ticker"], c["name"]) for c in cat["categories"]]
              == [("AAA", "Income Statement"), ("AAA", "Balance Sheet"), ("AAA", "Guidance"), ("BBB", "Income Statement"), ("BBB", "Balance Sheet"), ("BBB", "Guidance")]
              and cat["categories"][0]["subcategories"] == ["Revenue", "Margins"] and cat["categories"][1]["subcategories"] == ["Operating"], cat["categories"])
        check("no unit conflicts (companies never merge)", res["conflicts"] == [])
        check("result catalog == file catalog", res["catalog"]["metrics"] == mets)
        check("BBB FYE warning names the neighbour months", any("BBB: fiscal year end inferred as Jun" in w for w in res["warnings"]), res["warnings"])
    finally:
        if keep:
            print("kept", tmp)
        else:
            shutil.rmtree(tmp, ignore_errors=True)
    print(f"\n{passed} passed, {failed} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
