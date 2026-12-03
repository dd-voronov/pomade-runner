// The Pomade checkout the specs run Runner in: `POMADE_REPO`, default the sibling repo `../Pomade`.
// It is used as it stands — its built Electron app (`out/`), its Electron runtime and its `pomade`
// command — and never built or changed from here.

import { once } from "node:events";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import type { ElectronApplication } from "@playwright/test";

import { REPO, cleanEnv } from "./env";

export interface PomadeCheckout {
  root: string;
  /** Pomade's runtime: the Electron binary, which also runs backends and commands in Node mode. */
  runtime: string;
  /** The built main-process entry. */
  main: string;
  /** The `pomade` command. */
  bin: string;
}

export function pomadeCheckout(): PomadeCheckout {
  const root = resolve(REPO, process.env.POMADE_REPO ?? "../Pomade");
  const checkout: PomadeCheckout = {
    root,
    runtime: join(root, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"),
    main: join(root, "out/main/index.js"),
    bin: join(root, "bin/pomade"),
  };
  const missing = [checkout.runtime, checkout.main, checkout.bin].filter((path) => !existsSync(path));
  if (missing.length > 0) {
    throw new Error(
      `No usable Pomade checkout at ${root} (missing ${missing.join(", ")}). ` +
        "Point POMADE_REPO at a Pomade checkout with dependencies installed and `npm run build` done.",
    );
  }
  return checkout;
}

export interface PomadeFolders {
  workspace: string;
  userData: string;
  home: string;
}

/** The environment of a test Pomade and of its `pomade` command: test mode — an unobtrusive window,
 *  no login items — on its own workspace, user data and home, so nothing of a Pomade the user runs
 *  is read or written. Pomade main reads the `POMADE_MAIN_*` inputs; the command reads the others. */
export function pomadeEnv(folders: PomadeFolders, extra: Record<string, string> = {}): Record<string, string> {
  return cleanEnv({
    NODE_ENV: "test",
    POMADE_MAIN_WORKSPACE: folders.workspace,
    POMADE_MAIN_USER_DATA: folders.userData,
    POMADE_MAIN_HOME: folders.home,
    POMADE_WORKSPACE: folders.workspace,
    POMADE_USER_DATA: folders.userData,
    POMADE_HOME: folders.home,
    ...extra,
  });
}

/** How long a scheduler may take to be back with a relaunched Pomade: pomade-kit's `stayConnected`
 *  retries a Pomade that is not there with a back-off that grows to 5 s, so the try that finds the
 *  new Pomade can come 5 s after its launch, and Pomade's own start comes on top. */
export const RECONNECT_TIMEOUT_MS = 15_000;

/** How long a test Pomade may take to quit in teardown before it is killed. */
const QUIT_TIMEOUT_MS = 10_000;

/** Quit a test Pomade in teardown, killing it when its quit does not end within
 *  `QUIT_TIMEOUT_MS`: on a loaded Mac a quit can hang past the hook's whole budget, and a hook that
 *  times out skips the rest of the teardown — the keeper's stop with it, so the keeper and its
 *  sessions outlive the run. */
export async function closePomade(app: ElectronApplication | null): Promise<void> {
  if (app === null) return;
  const child = app.process();
  const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, "exit").then(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), QUIT_TIMEOUT_MS)));
  const quit = await Promise.race([app.close().then(() => "quit" as const, () => "quit" as const), late]);
  clearTimeout(timer);
  if (quit === "late") {
    console.warn(`Pomade pid ${child.pid ?? "?"} did not quit within ${QUIT_TIMEOUT_MS} ms; killing it`);
    child.kill("SIGKILL");
  }
  await exited;
}
