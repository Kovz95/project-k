// The yield correlation build ends whatever it waits on, and never blocks the server (2026-12-21: the 23:30 build
// ran for over 40 minutes with nothing to show where; its FRED fetch was a synchronous curl).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { LimitError, withinLimit } from "../server/limit";

const src = fs.readFileSync("server/yieldCorr.ts", "utf8");

test("withinLimit gives the answer in time, else a LimitError naming what took too long", async () => {
  assert.equal(await withinLimit(Promise.resolve(7), 50, "x"), 7);
  await assert.rejects(withinLimit(Promise.reject(new Error("boom")), 50, "x"), /boom/);
  const t0 = Date.now();
  const never = new Promise<number>(() => {});
  await assert.rejects(withinLimit(never, 30, "VNQ's closes"), (e: unknown) => e instanceof LimitError && /VNQ's closes took over 0 s/.test((e as Error).message));
  assert.ok(Date.now() - t0 < 1000);
});

test("the build fetches FRED off the event loop, with a limit", () => {
  assert.doesNotMatch(src, /execFileSync|spawnSync|execSync/);
  assert.match(src, /execFile\("curl"[\s\S]{0,300}timeout: FRED_LIMIT_MS/);
});

test("each name's closes and the whole build have limits, and the health route says where a build is", () => {
  assert.match(src, /withinLimit\(fetchCloses\(t\), NAME_LIMIT_MS/);
  assert.match(src, /Date\.now\(\) - t0 > BUILD_LIMIT_MS\) throw/);
  assert.match(src, /building: !!building, progress, lastBuild/);
  assert.match(src, /finally \{\s*building = null;\s*progress = null;/);
});
