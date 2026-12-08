// Renders the Stock Alerts app icon (client/public/icons/icon.svg) to the PNGs
// the manifest and iOS use (docs/phone-app-plan.md §4), with headless Chrome.
// Re-run after changing the SVG:  node reit-viz/scripts/make-app-icons.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.resolve(here, "..", "client", "public");
const svg = pathToFileURL(path.join(pub, "icons", "icon.svg")).href;
const chrome =
  process.env.CHROME_PATH ||
  (process.platform === "win32" ? "C:/Program Files/Google/Chrome/Application/chrome.exe" : "google-chrome");

const OUT = [
  ["apple-touch-icon.png", 180],
  ["icons/icon-192.png", 192],
  ["icons/icon-512.png", 512],
];

const profile = mkdtempSync(path.join(tmpdir(), "icons-"));
try {
  for (const [file, size] of OUT) {
    const out = path.join(pub, file);
    execFileSync(chrome, [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      `--user-data-dir=${profile}`,
      // Chrome won't make a window much narrower than 500 px: lay the SVG out
      // at 512 CSS px and scale the screenshot with the device pixel ratio.
      "--window-size=512,512",
      `--force-device-scale-factor=${size / 512}`,
      `--screenshot=${out}`,
      svg,
    ], { stdio: "ignore" });
    console.log(`${file}: ${size}px, ${statSync(out).size} bytes`);
  }
} finally {
  rmSync(profile, { recursive: true, force: true });
}
