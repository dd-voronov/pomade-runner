// Whether the running Pomade is new enough for this Runner, asked before an install
// (`scripts/check-pomade.mjs`): a Pomade updated on disk keeps running its old version until it is
// reopened, and a Runner that needs the newer one would meet the old. The version is the one the
// running Pomade's socket says in `welcome`; the minimum is `engines.pomade` in `package.json`.
// Runs under Node's type stripping, outside the bundle: it imports nothing of Runner's own, so the
// app's id comes in.

import { existsSync } from "node:fs";
import { join } from "node:path";

import { connectSocket } from "pomade-kit/node";

export type RunningPomadeCheck =
  /** Fine to install: new enough, not running, or the check could not ask (`note` says why). */
  | { ok: true; note: string | null }
  | { ok: false; message: string };

/** `x.y.z` as numbers; a pre-release (`0.3.9-rc.1`) counts below its release. */
function parts(version: string): number[] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(version.trim());
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? 1 : 0];
}

/** Whether `version` is older than `need`; `null` when either is not a version. */
export function olderThan(version: string, need: string): boolean | null {
  const have = parts(version);
  const want = parts(need);
  if (have === null || want === null) return null;
  for (let i = 0; i < have.length; i += 1) if (have[i] !== want[i]) return (have[i] ?? 0) < (want[i] ?? 0);
  return false;
}

/** The minimum Pomade of a `package.json`'s `engines.pomade` (`>=0.3.9`); `null` when it names none. */
export function minimumPomade(pkg: unknown): string | null {
  const engines = typeof pkg === "object" && pkg !== null ? (pkg as { engines?: unknown }).engines : undefined;
  const pomade = typeof engines === "object" && engines !== null ? (engines as { pomade?: unknown }).pomade : undefined;
  if (typeof pomade !== "string") return null;
  const match = /^>=\s*(\S+)$/.exec(pomade.trim());
  return match === null ? null : (match[1] ?? null);
}

const restart = (have: string, need: string): string =>
  `Pomade ${have} is running; this Runner needs Pomade ${need} or later. Quit and reopen Pomade, then install again.`;

/** Ask the Pomade of `userData`, if it runs, for its version, as the command of app `appId`. */
export async function checkRunningPomade(userData: string, appId: string, need: string): Promise<RunningPomadeCheck> {
  const keyFile = join(userData, "app-keys", appId);
  // A first install: Pomade has issued Runner no key yet, so it cannot be asked.
  if (!existsSync(keyFile)) return { ok: true, note: null };
  const result = await connectSocket({ socketPath: join(userData, "run", "pomade.sock"), appId, keyFile, role: "command", env: {}, timeoutMs: 3000 });
  switch (result.status) {
    case "not-running":
      return { ok: true, note: null };
    case "rejected":
      if (result.reason === "needs-newer-pomade") return { ok: false, message: restart("that is older", need) };
      return { ok: true, note: `could not ask the running Pomade its version (${result.reason})` };
    case "connected": {
      const have = result.host.welcome.pomadeVersion;
      result.host.close();
      const older = olderThan(have, need);
      if (older === null) return { ok: true, note: `could not compare Pomade ${have} with ${need}` };
      return older ? { ok: false, message: restart(have, need) } : { ok: true, note: null };
    }
  }
}
