// Writes dist/chrome: the same code with a manifest for Chrome.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "..");
export const FILES = ["background.js", "browser.js", "app.js", "match.js", "github.js", "options.html", "options.js"];

export function buildChrome(out) {
  const { browser_specific_settings, background, ...shared } = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const manifest = { ...shared, minimum_chrome_version: "116", background: { service_worker: background.scripts[0], type: background.type } };
  fs.mkdirSync(out, { recursive: true });
  for (const file of FILES) fs.copyFileSync(path.join(ROOT, file), path.join(out, file));
  fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.join(ROOT, "dist", "chrome");
  buildChrome(out);
  console.log(`Chrome version written to ${out}`);
}
