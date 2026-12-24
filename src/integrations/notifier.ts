// The notification helper, as the scheduler starts it (`notifier/`, a small macOS app): it asks the
// scheduler over the control socket what to post and remove (`src/scheduler/native-notices.ts`), so
// starting it is all there is to do here. One that runs already is made to ask again by the same step.
//
// The real helper posts on the person's screen and makes macOS ask them for permission, so it is
// reached only from a scheduler that is an installed Runner's: started by launchd, as Pomade's login
// item is, on the user data of a stable or dev Pomade under the account's own home. Every other
// scheduler — a test's, whatever it sets or forgets — has no helper, or the stand-in
// `POMADE_RUNNER_NOTIFIER` names. The helper itself refuses to run from any other place too
// (`notifier/place.swift`).

import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

import { userDataDir, type Env, type StateFolder } from "../locations";
import type { Log } from "../scheduler/log";
import { placeNotifier } from "./notifier-place";

/** The env var that names a program to start in place of the helper (tests); it gets the control
 *  socket's path as its argument. */
export const NOTIFIER_ENV = "POMADE_RUNNER_NOTIFIER";

export interface Notifier {
  /** Start the helper, or make the running one ask the scheduler again. */
  wake(): Promise<void>;
}

/** What tells an installed Runner's scheduler from any other. */
export interface SchedulerOrigin {
  env: Env;
  /** The parent process: 1, launchd, for a login item. */
  ppid: number;
  /** The account's home folder, from the account (`os.userInfo()`), not from `HOME`. */
  accountHome: string;
}

/** Why this scheduler must not reach the real helper; `null` for an installed Runner's. */
export function realNotifierRefusal({ env, ppid, accountHome }: SchedulerOrigin): string | null {
  if (env.NODE_ENV === "test") return "a test run";
  if (ppid !== 1) return "this scheduler was not started by launchd as Pomade's login item";
  const userData = userDataDir(env)?.toLowerCase();
  const installed = ["Pomade", "pomade-dev"].map((name) => `${accountHome}/Library/Application Support/${name}`.toLowerCase());
  if (accountHome === "" || userData === undefined || !installed.includes(userData)) return "its user data is not an installed Pomade's";
  return null;
}

export interface NotifierOptions extends SchedulerOrigin {
  /** The helper's bundle in the build (`notifier/` beside `backend/`). */
  source: string;
  state: StateFolder;
  socketPath: string;
  log: Log;
}

/** The helper this scheduler uses: the stand-in when one is named, else the real one when this is an
 *  installed Runner's scheduler, else none. */
export function notifierFor(options: NotifierOptions): Notifier | null {
  const { env, socketPath, state, source, log } = options;
  const standIn = env[NOTIFIER_ENV];
  if (standIn) {
    return {
      wake: () =>
        new Promise((resolve, reject) => {
          const child = spawn(standIn, [socketPath], { stdio: "ignore" });
          child.once("error", reject);
          child.once("spawn", resolve);
        }),
    };
  }
  const refusal = realNotifierRefusal(options);
  if (refusal !== null) {
    log(`macOS notifications: off — ${refusal}`);
    return null;
  }
  return {
    async wake() {
      const { app, placed } = await placeNotifier(source, state);
      if (placed) log(`macOS notifications: helper placed at ${app}`);
      // `-g`: in the background, the app in front stays there.
      await promisify(execFile)("/usr/bin/open", ["-g", app]);
    },
  };
}
