/**
 * Run scripts/parse_fundamentals.py on an uploaded workbook. Same contract as
 * the market-data parsers: one JSON result on stdout, progress on stderr,
 * files written into the output directory, {"error": …} on a refusal.
 */
import { spawn } from "child_process";
import path from "path";
import type { DataMode } from "../dataMode";

export interface FundamentalsParseResult {
  ok: boolean;
  mode: string | null;
  workbook: string;
  layout: string;
  tickers: {
    ticker: string; sheet: string; quarters: number; years: number;
    firstPeriod: string | null; lastPeriod: string | null; metrics: number;
    reportDates: "row" | "none"; fiscalYearEndMonth: number; fyeSource: string; layout: string;
  }[];
  catalog: any;
  skippedSheets: { sheet: string; reason: string }[];
  conflicts: any[];
  duplicates: { ticker: string; name: string; key: string }[];
  warnings: string[];
}

const TIMEOUT_MS = 10 * 60 * 1000;

export function runFundamentalsParser(filePath: string, outputDir: string, mode: DataMode, eventsJson: string): Promise<FundamentalsParseResult> {
  const script = path.join(process.cwd(), "scripts", "parse_fundamentals.py");
  return new Promise((resolve, reject) => {
    const proc = spawn("python3", [script, filePath, outputDir], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, DATA_SOURCE: mode, EVENTS_JSON: eventsJson, PYTHONIOENCODING: "utf-8" },
    });
    let stdout = "", stderr = "", killed = false;
    const timer = setTimeout(() => { killed = true; proc.kill("SIGKILL"); }, TIMEOUT_MS);
    proc.stdout.on("data", (c: Buffer) => { stdout += c.toString(); });
    proc.stderr.on("data", (c: Buffer) => {
      const text = c.toString();
      stderr += text;
      const last = text.trim().split("\n").pop();
      if (last) console.log(`[fundamentals/python] ${last}`);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (killed) return reject(new Error("fundamentals parser timed out"));
      const tail = stderr.trim().split("\n").slice(-5).join("\n");
      if (code !== 0) {
        try {
          const msg = JSON.parse(stdout.trim().split("\n").pop() || "")?.error;
          if (typeof msg === "string" && msg) return reject(new Error(msg));
        } catch { /* not JSON */ }
        return reject(new Error(`fundamentals parser failed (exit ${code}):\n${tail}`));
      }
      try {
        const result = JSON.parse(stdout);
        if (result.error) return reject(new Error(result.error));
        resolve(result);
      } catch (e: any) {
        reject(new Error(`could not read the parser output: ${e.message}`));
      }
    });
    proc.on("error", (err) => { clearTimeout(timer); reject(new Error(`could not start the fundamentals parser: ${err.message}`)); });
  });
}
