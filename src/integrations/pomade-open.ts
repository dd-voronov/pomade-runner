// Pomade opened for agent runs (docs/modules/scheduler-runs.md "Agent runs"): an agent run's launch spec comes from
// the Agents app through Pomade's broker, so one due while Pomade is not up for it waits while
// Runner opens Pomade — `pomade-kit/node`'s `launchPomade()`, which runs the launch Pomade recorded
// in `host.json` and waits for its socket to answer — and then waits, within a bound, until
// Runner's own connection is back, Pomade is ready (`pomade.ready`) and the Agents app answers its
// roster. One launch at a time: every agent run that comes due meanwhile waits for the same one, and so
// does a click on a macOS notification, which needs Pomade ready and no roster.

import type { LaunchResult } from "pomade-kit/node";

import type { AgentsApi } from "./agents";

/** How long Runner waits, once Pomade's socket answered, for its connection, Pomade's ready and the
 *  Agents app's roster: Pomade loads its apps after it answers. */
export const POMADE_UP_WAIT_MS = 60_000;

/** How often it looks while it waits. */
export const POMADE_UP_POLL_MS = 250;

/** How an opening ended: Pomade up for agent runs — `launched` when this opening started it, not a
 *  Pomade that was running already — or why it is not, words that follow "cannot start — ". */
export type PomadeOpening = { up: true; launched: boolean } | { up: false; why: string };

/** Pomade for agent runs, as the run lifecycle sees it. */
export interface PomadeForRuns {
  /** Whether an agent run can start now: Runner is connected to Pomade, Pomade is ready, and no
   *  launch of it is under way. */
  up(): boolean;
  /** Open Pomade, or join the opening under way; resolves once it is up for agent runs, or with
   *  why it is not. */
  open(): Promise<PomadeOpening>;
}

/** Pomade for a click on a macOS notification too. */
export interface PomadeOpener extends PomadeForRuns {
  /** Open Pomade, or join the launch under way; resolves once it is ready, or with why it is not. */
  show(): Promise<PomadeOpening>;
}

export interface PomadeOpenOptions {
  /** Start Pomade the way it recorded, and wait for its socket to answer (`launchPomade`). */
  launch(): Promise<LaunchResult>;
  /** Whether Runner's own connection to Pomade is up. */
  connected(): boolean;
  /** The Agents app through Runner's connection once Pomade is ready; `null` before. */
  agents(): AgentsApi | null;
  /** Connect at once, rather than at the connection's next retry. */
  reconnect(): void;
  log(message: string): void;
  /** Default `POMADE_UP_WAIT_MS`. */
  upWaitMs?: number;
  /** Default `POMADE_UP_POLL_MS`. */
  pollMs?: number;
  /** A monotonic clock (ms); default `performance.now()` — Pomade's own time, whatever the
   *  scheduler's clock says. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** The app a recorded launch starts: the bundle `open -a` names (a packaged Pomade), else the program
 *  itself; `null` for none. */
export function launchedApp(argv: readonly string[]): string | null {
  const named = argv.indexOf("-a");
  return (named === -1 ? argv[0] : argv[named + 1]) ?? null;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Pomade running, its socket answering — `launched` when this launch started it — or why it is not. */
type Launch = { ok: true; launched: boolean } | { ok: false; why: string };

/** Opens Pomade for agent runs and for clicks. */
export function pomadeOpener(options: PomadeOpenOptions): PomadeOpener {
  const upWaitMs = options.upWaitMs ?? POMADE_UP_WAIT_MS;
  const pollMs = options.pollMs ?? POMADE_UP_POLL_MS;
  const now = options.now ?? ((): number => performance.now());
  const sleep = options.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  let opening: Promise<PomadeOpening> | null = null;
  let launching: Promise<Launch> | null = null;

  /** Wait until Runner is connected, Pomade ready and, for agent runs, the Agents app answers; why
   *  not, at the bound. */
  async function untilUp(opened: string, forRuns: boolean): Promise<string | null> {
    const deadline = now() + upWaitMs;
    const after = `after ${Math.round(upWaitMs / 1000)} s`;
    for (;;) {
      let why: string;
      const api = options.agents();
      if (api !== null) {
        if (!forRuns) return null;
        try {
          await api.roster();
          return null;
        } catch (err) {
          why = `${opened}, but ${after} ${errorText(err)}`;
        }
      } else {
        why = options.connected() ? `${opened}, but ${after} it has not finished starting` : `${opened}, but ${after} Runner cannot connect to it`;
      }
      if (now() >= deadline) return why;
      await sleep(pollMs);
    }
  }

  async function launchNow(forWhat: string): Promise<Launch> {
    options.log(`Pomade: opening it for ${forWhat}`);
    const launched = await options.launch();
    if (launched.status === "failed") return { ok: false, why: `Pomade could not be opened: ${launched.reason}` };
    if (launched.status === "rejected") return { ok: false, why: `Pomade refused Runner (${launched.reason})` };
    // Runner's own connection serves its API; this one only told that Pomade answers.
    launched.host.close();
    options.log(launched.launched ? `Pomade: opened${launched.pid === undefined ? "" : ` (pid ${launched.pid})`}; waiting until it is ready` : "Pomade: it was running; waiting until it is ready");
    if (!options.connected()) options.reconnect();
    return { ok: true, launched: launched.launched };
  }

  async function openNow(forRuns: boolean): Promise<PomadeOpening> {
    let launched = false;
    if (!options.connected()) {
      launching ??= launchNow(forRuns ? "an agent run" : "a click on a notification").finally(() => {
        launching = null;
      });
      const launch = await launching;
      if (!launch.ok) return { up: false, why: launch.why };
      launched = launch.launched;
    }
    const why = await untilUp(launched ? "Pomade opened" : "Pomade is running", forRuns);
    return why === null ? { up: true, launched } : { up: false, why };
  }

  const failed = (err: unknown): PomadeOpening => ({ up: false, why: `Pomade could not be opened: ${errorText(err)}` });

  return {
    up: () => opening === null && options.agents() !== null,
    open() {
      opening ??= openNow(true)
        .catch(failed)
        .finally(() => {
          opening = null;
        });
      return opening;
    },
    show: () => openNow(false).catch(failed),
  };
}
