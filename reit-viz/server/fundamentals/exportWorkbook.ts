/**
 * Workbook-shaped export of a stored period table (plan P10): the table is
 * handed to scripts/export_fundamentals.py, which writes the exact layout
 * scripts/parse_fundamentals.py reads (category / sub-category by indent,
 * report-date row, fiscal-year-end cell, Concept column, percent formats), so
 * parse(export(table)) == table. Returns the path of a temp file the caller
 * sends and then deletes (its parent directory is private to this export).
 */
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import type { PeriodTable } from "./store";

const TIMEOUT_MS = 60 * 1000;

export function exportFundamentalsWorkbook(table: PeriodTable): Promise<string> {
  const script = path.join(process.cwd(), "scripts", "export_fundamentals.py");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reit-viz-fund-export-"));
  const json = path.join(dir, "table.json");
  const xlsx = path.join(dir, `${table.ticker}-fundamentals.xlsx`);
  fs.writeFileSync(json, JSON.stringify(table));
  return new Promise((resolve, reject) => {
    const proc = spawn("python3", [script, json, xlsx], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    let stderr = "", killed = false;
    const timer = setTimeout(() => { killed = true; proc.kill("SIGKILL"); }, TIMEOUT_MS);
    proc.stderr.on("data", (c: Buffer) => { stderr += c.toString(); });
    proc.on("error", (e) => { clearTimeout(timer); reject(e); });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (killed) return reject(new Error("fundamentals export timed out"));
      if (code !== 0 || !fs.existsSync(xlsx)) return reject(new Error(`fundamentals export failed: ${stderr.trim().split("\n").slice(-3).join(" ") || `exit ${code}`}`));
      resolve(xlsx);
    });
  });
}
