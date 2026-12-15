// Before an install: refuses when the target Pomade runs a version older than this Runner needs
// (`engines.pomade` in package.json) — it was updated on disk and not reopened. `--stable` targets
// the stable Pomade, as `./install --stable` does. Prints why and exits 1; otherwise exits 0.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { pomadeUserData } from "pomade-kit/node";

import { checkRunningPomade, minimumPomade } from "../src/integrations/running-pomade.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(await readFile(`${root}package.json`, "utf8"));
const manifest = JSON.parse(await readFile(`${root}app/manifest.json`, "utf8"));
const need = minimumPomade(pkg);
if (need === null) {
  console.error("install: package.json names no minimum Pomade (engines.pomade)");
  process.exit(1);
}
const stable = process.argv.includes("--stable");
const result = await checkRunningPomade(pomadeUserData({ stable }), manifest.id, need);
if (!result.ok) {
  console.error(`install: ${result.message}`);
  process.exit(1);
}
if (result.note !== null) console.error(`install: ${result.note}; installing anyway`);
