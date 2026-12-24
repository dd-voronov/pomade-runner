// The stable copy of the notification helper (docs/modules/integrations.md "Native notifications"): the
// build ships the helper's bundle as `notifier/` — without the `.app` ending, so that nothing on the Mac
// takes the build's for an app — and the scheduler keeps a copy named `Runner.app` in Runner's state
// folder, the one macOS knows. The copy is made anew only when the build's differs, so macOS sees one
// unchanged app, with its permission, over updates.
//
// Self-contained — Node's built-ins and `pomade-kit` only — so `./uninstall` runs it straight from
// the repo under Node's type stripping, to remove the copy:
//   node src/integrations/notifier-place.ts remove [--stable]

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { pomadeUserData } from "pomade-kit/node";

const APP_ID = "pomade-runner";
/** The copy, in Runner's state folder: the name macOS shows is its Info.plist's, the same. */
export const NOTIFIER_APP = "Runner.app";
/** Beside it: the digest of the build's helper the copy was made from. */
const NOTIFIER_RECORD = "notifier.json";

const run = promisify(execFile);
const CODESIGN = "/usr/bin/codesign";

/** Every file under `folder`, relative, in one order. */
async function filesOf(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name !== ".DS_Store")
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
    .sort();
}

async function digestOf(folder: string): Promise<string> {
  const hash = createHash("sha256");
  for (const file of await filesOf(folder)) hash.update(`${file}\0`).update(await readFile(join(folder, file)));
  return hash.digest("hex");
}

async function recordedDigest(record: string): Promise<string | null> {
  try {
    const data: unknown = JSON.parse(await readFile(record, "utf8"));
    const digest = typeof data === "object" && data !== null ? (data as { digest?: unknown }).digest : null;
    return typeof digest === "string" ? digest : null;
  } catch {
    return null;
  }
}

/** Put the build's helper (`source`) at its stable place in the state folder; the copy's path, and
 *  whether it was made now. The copy is signed anew only when the build's signature did not survive the
 *  way here: macOS runs no app whose signature is broken. */
export async function placeNotifier(source: string, state: string): Promise<{ app: string; placed: boolean }> {
  const app = join(state, NOTIFIER_APP);
  const record = join(state, NOTIFIER_RECORD);
  const digest = await digestOf(source);
  if (existsSync(app) && (await recordedDigest(record)) === digest) return { app, placed: false };
  const next = join(state, "notifier-next");
  await rm(next, { recursive: true, force: true });
  for (const file of await filesOf(source)) {
    const to = join(next, file);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, await readFile(join(source, file)));
    await chmod(to, (await stat(join(source, file))).mode & 0o777);
  }
  await run(CODESIGN, ["--verify", "--strict", next]).catch(() => run(CODESIGN, ["--force", "--sign", "-", next]));
  await rm(record, { force: true });
  await rm(app, { recursive: true, force: true });
  await rename(next, app);
  await writeFile(record, `${JSON.stringify({ digest })}\n`);
  return { app, placed: true };
}

/** Remove the copy; its path, or `null` when there was none. */
export async function removeNotifier(state: string): Promise<string | null> {
  const app = join(state, NOTIFIER_APP);
  const there = existsSync(app);
  for (const name of [NOTIFIER_APP, NOTIFIER_RECORD, "notifier-next"]) await rm(join(state, name), { recursive: true, force: true });
  return there ? app : null;
}

/** `./uninstall`'s step, on the Pomade the script targets (dev by default, `--stable`). */
async function main(args: readonly string[]): Promise<number> {
  const [action, ...rest] = args;
  if (action !== "remove" || rest.some((arg) => arg !== "--stable")) {
    console.error("usage: node src/integrations/notifier-place.ts remove [--stable]");
    return 2;
  }
  const removed = await removeNotifier(join(pomadeUserData({ stable: rest.includes("--stable") }), "app-state", APP_ID));
  console.log(removed === null ? "notification helper: no copy to remove" : `notification helper: removed ${removed}`);
  return 0;
}

// Run as a script only: the scheduler's bundle carries this file too, under its own name.
if (import.meta.filename === process.argv[1] && process.argv[1].endsWith("notifier-place.ts")) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (err: unknown) => {
      console.error(`notification helper: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 1;
    },
  );
}
