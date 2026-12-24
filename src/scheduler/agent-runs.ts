// An agent run's own rules (docs/modules/scheduler-runs.md "Agent runs"), pure: what its session runs, how its end
// reads — a turn that ended without an answer included — and which session the lookup by folder and
// start time picks.
// The launch itself — the roster, the launch spec, the keeper session — is in `runs.ts`; following
// the agent's turns in `src/keeper/agent-turns.ts`.

import type { FoundSession } from "../integrations/agents";
import type { AgentRun } from "./model";
import type { SessionEnd } from "./git-runs";

/** The rows of Claude's question form that take the person's own words, not an option the agent
 *  wrote, as its versions word them: Runner never answers with them. */
export const FREE_TEXT_OPTIONS: ReadonlySet<string> = new Set(["Type something.", "Type something else", "Chat about this"]);

/** How long the agent has to end once Runner typed its exit command; past it, Runner stops the
 *  session — the turn was done, so the run is done all the same. */
export const AGENT_EXIT_WAIT_MS = 15_000;

/** How long an agent run's agent has, counted as its time limit counts, to start working: past it,
 *  at a screen the scanner does not name — a login, an onboarding step — the run waits
 *  for the person, `not-started`. */
export const NOT_STARTED_MS = 20_000;

/** The env var that overrides `NOT_STARTED_MS` (tests). */
export const NOT_STARTED_ENV = "POMADE_RUNNER_NOT_STARTED_MS";

/** How long an agent has to start working: `POMADE_RUNNER_NOT_STARTED_MS` when it is a positive
 *  integer of milliseconds; unset, empty or invalid means the production value. */
export function notStartedMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env[NOT_STARTED_ENV]?.trim() ?? "";
  if (!/^[1-9]\d*$/.test(raw)) return NOT_STARTED_MS;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : NOT_STARTED_MS;
}

/** Why an agent run fails when even a fresh keeper fails the keychain check. */
export const KEYCHAIN_LOST = "cannot start — the keeper cannot reach the macOS keychain, so the agent would have no login";

/** How often the session of a run whose provider cannot pre-assign one is looked up while it runs. */
export const SESSION_LOOKUP_EVERY_MS = 5_000;

/** How far around the session's start the lookup reaches: the agent's own record of its start and
 *  the keeper's spawn are a moment apart. */
export const SESSION_LOOKUP_SLACK_MS = 10_000;

/** What an agent run's session runs: the launch spec's line in the user's shell, interactive — the
 *  agent's command may be an alias its rc file defines — and a login shell, for the user's `PATH`. */
export function agentArgv(shell: string, line: string): string[] {
  return [shell, "-l", "-i", "-c", line];
}

/** The window `sessions.find` searches for a session started at `startedAt` (ISO 8601). */
export function lookupWindow(startedAt: string, now: Date): { startedFrom: string; startedTo: string } {
  const start = Date.parse(startedAt);
  return { startedFrom: new Date(start - SESSION_LOOKUP_SLACK_MS).toISOString(), startedTo: new Date(Math.max(now.getTime(), start) + SESSION_LOOKUP_SLACK_MS).toISOString() };
}

/** The session a lookup found for a run started at `startedAt`: the one whose start is nearest it;
 *  `null` for none. Two sessions started together in one folder are told apart by that alone. */
export function pickSession(found: readonly FoundSession[], startedAt: string): FoundSession | null {
  const start = Date.parse(startedAt);
  let best: FoundSession | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const session of found) {
    const off = Math.abs(Date.parse(session.startedAt) - start);
    if (Number.isNaN(off) || off >= distance) continue;
    best = session;
    distance = off;
  }
  return best;
}

/** Why an agent run stopped after the exit wait at its background-work question failed. */
export const BACKGROUND_LEFT_REASON = "the agent still had background work when Runner ended it";

/** An agent run's end, from its session's end as a script's reads (`endOf`): once its turn was done
 *  and Runner typed the exit command, the agent's exit — or Runner's stop when it did not exit in
 *  time — is **done**, but a stop while the agent's background-work question was still up is
 *  **failed**, `BACKGROUND_LEFT_REASON`; an end before the exit command is **failed**, an exit with
 *  status 0 included. A stop by you, a time limit and a lost session read as for a script. */
export function agentEnd(end: SessionEnd, agent: AgentRun, exitReason: string | null): SessionEnd {
  if (end.state === "stopped-by-you" || end.limitHit !== null || exitReason === null || exitReason === "lost-in-keeper-crash") return end;
  if (agent.exitSentAt !== null) {
    if (exitReason === "stopped" && agent.background === "asked") return { ...end, state: "failed", reason: BACKGROUND_LEFT_REASON };
    if (exitReason === "exited" || exitReason === "stopped") return { ...end, state: "done", reason: null };
    return end;
  }
  if (exitReason === "exited") return { ...end, state: "failed", reason: "the agent exited before its turn was done" };
  return end;
}

/** Whether the agent answered in the session whose turn ended, as the Agents app's
 *  `sessions.lastMessage` says: a message (`answered`), none (`none` — an API error such as "Not
 *  logged in" ends a turn with none), or it could not be asked (`unknown`: the app not answering,
 *  Pomade gone, no session id). */
export type TurnAnswer = "answered" | "none" | "unknown";

/** Why an agent run whose turn ended without an answer failed. */
export const NO_ANSWER_REASON = "the agent's turn ended without an answer";

/** An agent run's end once its answer is known: a run `agentEnd` read as done whose agent never
 *  answered is **failed**, `NO_ANSWER_REASON`; an unknown answer leaves it as it was. */
export function answeredEnd(end: SessionEnd, answer: TurnAnswer): SessionEnd {
  if (end.state !== "done" || answer !== "none") return end;
  return { ...end, state: "failed", reason: NO_ANSWER_REASON };
}

/** Where an agent run's last lines end in its output log (bytes); `null` for its end. A run that
 *  failed because its turn ended without an answer shows the agent's screen at the turn's end,
 *  which says why — the log as it was when Runner typed the exit command — not the agent's
 *  goodbye to that command (Claude's "Resume this session with: claude --resume …" over what is
 *  left of its screen). Any other run shows its log's end. */
export function lastLinesEnd(end: SessionEnd, agent: AgentRun | null): number | null {
  return agent !== null && end.state === "failed" && end.reason === NO_ANSWER_REASON ? agent.exitLogBytes : null;
}

/** A line of the agent's input box or a rule: nothing but its frame, a prompt sign and blanks. */
const FRAME = /^[\s─━═│┃╭╮╰╯┌┐└┘>›❯]*$/u;

/** The line of a failed agent run's screen that says what went wrong — the agent's error, as its
 *  notice says it. Once Runner typed the exit command (`exit`; `null` when it typed none), what the
 *  agent wrote after it is its goodbye: the screen is cut at the input box Runner typed it into —
 *  the last line that shows the command or the box's frame — and the error is the last line above
 *  it, blank lines and other frame lines skipped. The log's plain lines cannot always show the
 *  command (the box is redrawn in place), so the frame marks the cut too. Without the command, the
 *  last line that is no frame. `undefined` for none. */
export function agentErrorLine(lines: readonly string[], exit: string | null): string | undefined {
  let end = lines.length;
  if (exit !== null) {
    const box = lines.map((line) => line.includes(exit) || (line.trim() !== "" && FRAME.test(line))).lastIndexOf(true);
    if (box !== -1) end = box;
  }
  return lines
    .slice(0, end)
    .reverse()
    .find((line) => !FRAME.test(line))
    ?.trim();
}
