#!/usr/bin/env python3
"""Batch the kpi-fundamentals-workbook skill across a sub-industry
(docs/fundamentals-integration-plan.md, Phase E / P9).

    python scripts/fundamentals-batch/build-batch.py <manifest.json> <values_dir> <out_dir> [--check]

For every values/<TICKER>.json in `values_dir` (the skill's shape, see
.claude/skills/kpi-fundamentals-workbook/references/manifest-and-values.md):

  1. narrows the sub-industry manifest's periods to the ones the company has a
     report date for (assemble_spec refuses a period column without one, and
     a company that has not printed the latest quarter yet must still build);
  2. assemble_spec.py  → spec.json   (manifest rows + values, unit conversion)
  3. build_workbook.py → out/<TICKER>.xlsx
  4. validate_workbook.py (layout rules)
  5. --check: scripts/parse_fundamentals.py on the workbook, then the concept
     map the app would build from it (concept-check.ts), so the headline-
     concept hit rate is known BEFORE the upload.

One workbook per company (the multi-file upload takes them all at once); the
gap report per company goes to stderr like the skill's own run.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

HERE = os.path.dirname(os.path.abspath(__file__))
REIT_VIZ = os.path.dirname(os.path.dirname(HERE))
SKILL = os.path.join(REIT_VIZ, ".claude", "skills", "kpi-fundamentals-workbook", "scripts")
PARSER = os.path.join(REIT_VIZ, "scripts", "parse_fundamentals.py")
CHECK = os.path.join(HERE, "concept-check.ts")


def run(cmd, env=None, **kw):
    # the child scripts print en/em dashes: force UTF-8 on both sides (Windows defaults to cp1252)
    env = {**os.environ, **(env or {}), "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", env=env, **kw)
    return proc.returncode, proc.stdout or "", proc.stderr or ""


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    check = "--check" in sys.argv
    if len(args) != 3:
        sys.exit(__doc__)
    manifest_path, values_dir, out_dir = args
    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)
    os.makedirs(out_dir, exist_ok=True)
    files = sorted(f for f in os.listdir(values_dir) if f.lower().endswith(".json"))
    if not files:
        sys.exit(f"no values files in {values_dir}")
    results = []
    for fn in files:
        with open(os.path.join(values_dir, fn), encoding="utf-8") as f:
            vf = json.load(f)
        ticker = (vf.get("ticker") or os.path.splitext(fn)[0]).upper()
        rd = vf.get("reportDates") or {}
        narrowed = dict(manifest)
        narrowed["quarters"] = [q for q in manifest.get("quarters", []) if rd.get(q)]
        narrowed["years"] = [y for y in manifest.get("years", []) if rd.get(y)]
        dropped = [p for p in manifest.get("quarters", []) + manifest.get("years", []) if not rd.get(p)]
        work = tempfile.mkdtemp(prefix=f"fund-batch-{ticker}-")
        try:
            vdir = os.path.join(work, "values")
            os.makedirs(vdir)
            shutil.copy(os.path.join(values_dir, fn), os.path.join(vdir, f"{ticker}.json"))
            mpath = os.path.join(work, "manifest.json")
            with open(mpath, "w", encoding="utf-8") as f:
                json.dump(narrowed, f)
            spec = os.path.join(work, "spec.json")
            rc, out, err = run([sys.executable, os.path.join(SKILL, "assemble_spec.py"), mpath, vdir, spec])
            # the sub-industry manifest carries no per-company Daloopa names (the values file's chosenSeries does), so
            # the assembler's manifest-level "no Daloopa series" lines are noise here; keep the per-company gaps
            gaps = [l for l in err.splitlines() if l.strip() and not l.startswith("gap: manifest:")]
            if rc != 0:
                results.append((ticker, "ASSEMBLE FAILED", gaps))
                continue
            xlsx = os.path.join(out_dir, f"{ticker}.xlsx")
            rc, out, err = run([sys.executable, os.path.join(SKILL, "build_workbook.py"), spec, xlsx])
            if rc != 0:
                results.append((ticker, "BUILD FAILED", [err.strip()]))
                continue
            rc, out, err = run([sys.executable, os.path.join(SKILL, "validate_workbook.py"), xlsx])
            if rc != 0:
                results.append((ticker, "VALIDATE FAILED", out.splitlines() + err.splitlines()))
                continue
            notes = [f"periods {len(narrowed['quarters'])}Q + {len(narrowed['years'])}FY" + (f" (dropped: {' '.join(dropped)})" if dropped else "")]
            notes += gaps
            if check:
                pdir = os.path.join(work, "parsed")
                rc, out, err = run([sys.executable, PARSER, xlsx, pdir])
                if rc != 0:
                    results.append((ticker, "PARSE FAILED", err.splitlines()[-5:]))
                    continue
                summary = json.loads(out) if out.strip().startswith("{") else {}
                tk = (summary.get("tickers") or [{}])[0]
                notes.append(f"parser: {tk.get('metrics', '?')} rows, {tk.get('quarters', '?')}Q + {tk.get('years', '?')}FY, FYE {tk.get('fiscalYearEndMonth', '?')} ({tk.get('fyeSource', '?')}), report dates {tk.get('reportDates', '?')}")
                rc, out, err = run(["npx", "tsx", CHECK, pdir], cwd=REIT_VIZ, shell=(os.name == "nt"))
                notes += (out.strip() or err.strip()).splitlines()
            results.append((ticker, "OK", notes))
        finally:
            shutil.rmtree(work, ignore_errors=True)
    bad = 0
    for ticker, status, notes in results:
        print(f"{ticker}: {status}")
        for n in notes:
            print(f"    {n}")
        if status != "OK":
            bad += 1
    print(f"\n{len(results) - bad} workbook(s) built in {out_dir}, {bad} failed")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
