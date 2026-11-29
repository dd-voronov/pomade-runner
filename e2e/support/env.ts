// What the process-level specs share: the built app folder, throwaway folders, a clean
// environment, and running a program to its end.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";

export const REPO = resolve(import.meta.dirname, "../..");
export const DIST = join(REPO, "dist");

/** A throwaway folder. Its name is short: the unix sockets under it must fit macOS's 103-byte path limit. */
export function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "pr-"));
}

export function removeDir(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Inherited variables that point at the person's own places: a Pomade terminal's, an agent
 *  session's, git's and the shell's. */
const INHERITED = /^(POMADE_|CLAUDE|ANTHROPIC_|CODEX_|XDG_|GIT_|ZDOTDIR$)/;

let sharedHome: string | null = null;

/** The home of a test process that names none: one throwaway folder per test worker. */
function throwawayHome(): string {
  if (sharedHome !== null) return sharedHome;
  const home = mkdtempSync(join(tmpdir(), "pr-home-"));
  process.on("exit", () => rmSync(home, { recursive: true, force: true }));
  sharedHome = home;
  return home;
}

/** The environment of every process a spec starts: this process's without what points at the
 *  person's places, a throwaway `HOME` and `/bin/sh` as the shell, plus `extra`. No test runs on
 *  the person's data: their home folder is refused. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !INHERITED.test(key)) env[key] = value;
  }
  const result: Record<string, string> = { ...env, HOME: throwawayHome(), SHELL: "/bin/sh", ...extra };
  if (resolve(result.HOME ?? "") === resolve(userInfo().homedir)) {
    throw new Error("A test process must not run with the person's home folder.");
  }
  return result;
}

export interface Finished {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a program to its end. */
export function run(file: string, args: readonly string[], options: { env: Record<string, string>; cwd?: string }): Promise<Finished> {
  return new Promise((done, fail) => {
    const child = spawn(file, args, { env: options.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.once("error", fail);
    child.once("close", (code) => done({ code, stdout, stderr }));
  });
}

/** Run a program to its end whose reader of `closed` (its stdout or its stderr) closes its end of the
 *  pipe at once, as `head -1` does when it has its line; the other stream is collected. */
export function runWithClosedReader(file: string, args: readonly string[], options: { env: Record<string, string>; cwd?: string }, closed: "stdout" | "stderr"): Promise<Finished> {
  return new Promise((done, fail) => {
    const child = spawn(file, args, { env: options.env, cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"] });
    const kept = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const) {
      if (name === closed) child[name].destroy();
      else child[name].setEncoding("utf8").on("data", (chunk: string) => (kept[name] += chunk));
    }
    child.once("error", fail);
    child.once("close", (code) => done({ code, ...kept }));
  });
}
