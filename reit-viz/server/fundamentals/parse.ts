/**
 * Run scripts/parse_fundamentals.py on an uploaded workbook. Same contract as
 * the market-data parsers: one JSON result on stdout, progress on stderr,
 * files written into the output directory, {"error": …} on a refusal.
 */
import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import type { DataMode } from "../dataMode";
import { reportedEarningsByTicker } from "./project";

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

/** The parser reads earnings dates only to infer a fiscal year end (no FYE
 *  cell, no report dates). Hand it the checked print list (shared/
 *  reportedPrints via reportedEarningsByTicker), not the raw events.json list
 *  (stale; pre-2026-11-30 parses hold spilled junk). Temp file outside the
 *  output dir; the original path when anything fails. */
async function checkedEventsFile(eventsJson: string): Promise<{ file: string; temp: boolean }> {
  try {
    const events = JSON.parse(fs.readFileSync(eventsJson, "utf8")) as Record<string, { earnings?: unknown[] }>;
    const tickers = Object.keys(events).filter((t) => !t.startsWith("__") && Array.isArray(events[t]?.earnings) && events[t].earnings!.length);
    const checked = await reportedEarningsByTicker(tickers, events);
    const out: Record<string, { earnings: string[] }> = {};
    for (const t of tickers) out[t] = { earnings: checked.get(t) ?? [] };
    const file = path.join(os.tmpdir(), `reit-viz-events-checked-${process.pid}-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(out));
    return { file, temp: true };
  } catch {
    return { file: eventsJson, temp: false };
  }
}

export async function runFundamentalsParser(filePath: string, outputDir: string, mode: DataMode, eventsJson: string): Promise<FundamentalsParseResult> {
  const events = await checkedEventsFile(eventsJson);
  try {
    return await spawnParser(filePath, outputDir, mode, events.file);
  } finally {
    if (events.temp) { try { fs.unlinkSync(events.file); } catch { /* gone */ } }
  }
}

function spawnParser(filePath: string, outputDir: string, mode: DataMode, eventsJson: string): Promise<FundamentalsParseResult> {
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
