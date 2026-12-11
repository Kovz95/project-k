// Which way each signal is read, where the default was changed on the Signal
// Performance page: data/signal-reads.json (VIZ_SIGNALS_DIR overrides the folder,
// for tests). On prod that's /opt/reit-viz/data, which the deploy backs up.
import fs from "node:fs";
import path from "node:path";
import type { SignalRead } from "@shared/signalStats";

const READS: readonly SignalRead[] = ["up", "down", "watch"];
export const isRead = (v: unknown): v is SignalRead => READS.includes(v as SignalRead);

export class SignalReadStore {
  private cache: Record<string, SignalRead> | null = null;
  constructor(readonly file: string = path.join(process.env.VIZ_SIGNALS_DIR || path.join(process.cwd(), "data"), "signal-reads.json")) {}

  all(): Record<string, SignalRead> {
    if (this.cache) return this.cache;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      this.cache = Object.fromEntries(Object.entries(raw?.reads ?? {}).filter((e): e is [string, SignalRead] => isRead(e[1])));
    } catch {
      this.cache = {};
    }
    return this.cache;
  }

  /** null goes back to the default. */
  set(key: string, read: SignalRead | null): void {
    const next = { ...this.all() };
    if (read) next[key] = read;
    else delete next[key];
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, reads: next }, null, 1));
    fs.renameSync(tmp, this.file);
    this.cache = next;
  }
}
