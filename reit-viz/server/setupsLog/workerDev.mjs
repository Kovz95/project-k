// Dev-only bootstrap for the Setups monthly-log worker thread: register tsx in THIS thread
// (with the repo tsconfig, for the @/ and @shared/ aliases), then load the TypeScript
// worker. Builds use dist/setupsLogWorker.mjs instead.
import { register } from "tsx/esm/api";
import { fileURLToPath } from "url";
import path from "path";

const here = path.dirname(fileURLToPath(import.meta.url));
register({ tsconfig: path.join(here, "..", "..", "tsconfig.json") });
await import("./worker.ts");
