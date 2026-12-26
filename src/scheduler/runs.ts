// The run lifecycle (docs/ARCHITECTURE.md "Runs", "Missed runs and load"): every tick the scheduler looks
// at the schedules, fires what is due on time, hands what was missed to each job's missed-run
// policy, starts queued runs as keeper sessions as far as the switch, the warm-up and the slots let
// it, stops a run past its time limit, warns of a long one, and records every run that ends in the
// history — then forgets its session. Run now does the same on a click.
//
// - **The look.** A tick looks at each enabled, valid script or git job's schedule since the previous look
//   (`dueOccurrences`): an occurrence at most `ON_TIME_MS` old runs; the others are missed and go to
//   the job's policy (`missed.ts`): one caught-up run, a missed run that waits for the person, or a
//   missed record. The previous look is the scheduler's last alive time, kept in `runs.json`, so a
//   scheduler started after the Mac was off — or after any stop — sees what it missed. Nothing is
//   due while the keeper is not followed: the look waits for it.
// - **Wake** is a gap between two ticks longer than `WAKE_GAP_MS` on the scheduler's clock: the Mac
//   slept (or the clock jumped ahead). It, like a login, begins the staged start:
//   once the services are up (`servicesSettled`), a warm-up (a setting) before caught-up runs start.
//   On-time runs never wait for it.
// - **The switch** holds a job's schedule while it holds the job: its look stays where it was, so
//   on release every occurrence that passed while it held the job is missed and goes, counted, to
//   its policy. A queued run it held goes to its job's policy on release when it is late by then.
//   While it holds a job nothing is decided for it: no record, no Needs-you item.
// - **Counted.** However many occurrences a job missed, it gets one decision; the run or record the
//   decision makes keeps how many and the first and last missed time (`missed`), and a later miss
//   adds to a caught-up run still queued or a missed run still waiting.
// - **Run all.** The person can run every run a job missed: Run all N on the missed run that waits
//   for them, Run the other N on a caught-up run that stood for more than one. One run of the
//   series (`series`: the n-th of N) is in the queue at a time, waiting for the job's previous run
//   whatever its overlap; when it ends `done` or `failed` the next joins the queue, so the series
//   lives in `runs.json` and survives a restart. A run stopped by you, or one that never started
//   (its job disabled, invalid or gone, a start refused), drops the rest with one skipped record
//   that says why. No policy makes a series on its own.
// - **The queue** (`queue.ts`) starts what it can, oldest first; the rest wait — for Run at…'s time,
//   the switch, the warm-up, the job's previous run, Pomade (an agent run), or a low-priority slot.
//   An agent run that waits for Pomade has Runner open it (`pomade-open.ts`), one opening for every
//   run that waits; when Pomade cannot be opened, those runs fail with why.
// - **The keychain check.** An agent run starts only in a keeper that reaches the macOS login
//   keychain (`Sessions.checkKeychain`): one that fails the check is replaced — a fresh keeper, its
//   services started again — and checked again; while runs are going it waits for them to end,
//   queued for a fresh keeper, since replacing the keeper ends them. A fresh keeper that fails it
//   too fails the run (`KEYCHAIN_LOST`). A check that cannot run does not hold the run back.
// - **Overlap**, when the job has a run going: `skip` records a skipped run ("previous run still
//   going") · `parallel` queues another · `queue` holds one queued run; while one is held, a further
//   one is skipped ("a run is already queued"). An on-time run covers a caught-up one still queued.
// - **A run** is a keeper session `run:<job>:<run id>`: a script's command in the job's folder, a
//   git job's `pomade-git` in the workspace root (`git-runs.ts`), run by the login shell, with low
//   priority as the job says and its context in the environment (`runEnv`). Its end comes from the
//   keeper's list: exit 0 is `done`, any other end `failed`, Ctrl+C or Stop `stopped-by-you`; a git
//   run's is read with the result `pomade-git` wrote. Past its job's `time-limit` Runner stops it
//   (`failed`, "stopped: time limit, 45 min"). Going longer than the long-run warning (a setting) makes
//   it a Needs-you item, once — it keeps running. The record keeps the last lines of the output log,
//   a git run's result per repo.
// - **Hooks and chains.** An event fires the jobs whose hook it matches (`hooks.ts`): Runner's own
//   `login` once per login session (`login-session.ts`) — and the platform's
//   events through `hook()`. A run that ends `done` or `failed` fires the jobs that follow it (`chains.ts`):
//   a script, agent or git job runs (trigger `chain`, linked to its parent), a service gets its action through the
//   supervisor, recorded in the history. Every such firing passes the loop guard (`loop-guard.ts`)
//   first: one too many within its window pauses the job until Resume. Hook and chain runs join the
//   queue like any run; a hook run waits for the warm-up, a chain run does not.
// - **Records.** The runs going, each job's latest record, the last look, the held looks and the
//   loop guard live in `runs.json` in Runner's records folder in the workspace, written on every change and at least
//   every `ALIVE_EVERY_MS`, so a restarted scheduler picks up the runs that are going — and the ends
//   that came while it was down, firing their chains once — where the last one left them.
//
// Every action — a tick, Run now, a hook, the switch, a missed run's choice, Resume — runs in one
// lane, one after another. Time comes from the clock given, so every rule is tested without
// waiting.

import { randomBytes, randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { access, constants, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { isGitRunOutput, type GitRunOutput, type NoticeParams } from "pomade-kit/protocol";
import { nextOccurrence } from "pomade-kit/schedule";

import { agentMode, FULL_AUTONOMY_MODE, modeWords, type AgentsApi } from "../integrations/agents";
import type { PomadeForRuns } from "../integrations/pomade-open";
import { entryId, type AgentJob, type GitJob, type Job, type JobsSnapshot, type ScriptJob, type ServiceAction, type ServiceJob } from "../jobs/model";
import { KIND_DEFAULTS } from "../jobs/parse";
import type { AgentTurns } from "../keeper/agent-turns";
import { newRunId, sessionIdOf } from "../keeper/ids";
import type { ChainActionOutcome, RunnerSession } from "../keeper/model";
import { jobIdOf } from "../keeper/services";
import type { Sessions, StopReason } from "../keeper/sessions";
import { liveOutputLogPath, runsRecordPath, type RecordsFolder, type StateFolder } from "../locations";
import { AGENT_EXIT_WAIT_MS, agentArgv, FREE_TEXT_OPTIONS, agentEnd, answeredEnd, KEYCHAIN_LOST, lastLinesEnd, lookupWindow, NOT_STARTED_MS, pickSession, SESSION_LOOKUP_EVERY_MS, type TurnAnswer } from "./agent-runs";
import { chainCause, followers, parentResult } from "./chains";
import type { Clock } from "./clock";
import { decideStart as decideLogin, type LoginSession, type LoginRecord } from "./login-session";
import { gitCommandLine, gitRunEnd, type SessionEnd } from "./git-runs";
import { foundRecord, keptRecord, lastLines, type History } from "./history";
import { hooked, LOGIN, type HookFiring } from "./hooks";
import type { Log } from "./log";
import { createLoopGuard, FIRING_LIMIT, FIRING_WINDOW_MS, parseLoopGuard, type LoopGuardRecords } from "./loop-guard";
import { addMissed, decideMissed, missedOnce, parseRunAt, pastWords, type MissedDecision } from "./missed";
import {
  clockTime,
  chainEvent,
  dayTime,
  durationWords,
  isActiveRun,
  LAST_LINES,
  limitWords,
  missedRunsWords,
  NEXT_UP_RUNS,
  otherMissedRuns,
  parseRunRecord,
  runTriggerWords,
  SWITCH_WORDS,
  waitsWords,
  withAgentDefaults,
  type ActiveRun,
  type AgentRun,
  type AgentWait,
  type HeldRun,
  type JobRuns,
  type MissedChoice,
  type MissedChoiceResult,
  type MissedRuns,
  type NeedsYouItem,
  type NextRun,
  type ResumeResult,
  type RunActionResult,
  type RunCause,
  type RunRecord,
  type RunStopResult,
  type RunTrigger,
  type RunView,
  type SwitchPosition,
  type SwitchState,
} from "./model";
import { longRunNotice, loopNotice, missedNotice, waitingNotice, WAIT_WORDS, WAITING_STATUS } from "./needs-you";
import { holds, planQueue } from "./queue";
import type { Settings } from "./settings";
import type { SwitchStore } from "./switch";
import { dueOccurrences, ON_TIME_MS, passedOccurrences, type Due } from "./triggers";

/** A gap between two ticks longer than this on the scheduler's clock is a wake: the Mac slept, or
 *  the clock jumped ahead. A tick is a second; a busy moment stalls it far less. */
export const WAKE_GAP_MS = 60_000;
/** The last look is written at least this often, so a scheduler started after a power-off knows,
 *  within this much, since when it missed. A look that fires or misses something is written at
 *  once. */
export const ALIVE_EVERY_MS = 60_000;
/** How old a session's end (this Mac's clock) is before its run is recorded: the keeper may still be
 *  appending the program's last output to the log when it reports the exit. */
export const LOG_SETTLE_MS = 500;

/** What `runs.json` keeps. Plain JSON. */
export interface RunsRecords {
  /** Missed runs waiting for the person, queued and running runs, oldest first. */
  active: ActiveRun[];
  /** Each job's latest record, by job id. */
  last: Record<string, RunRecord>;
  /** The scheduler's latest look at the schedules — its last alive time (epoch ms); `null` before
   *  the first. */
  lookedAt: number | null;
  /** The jobs the switch holds: the look their schedule waits at (epoch ms), by job id. */
  held: Record<string, number>;
  /** The loop guard: recent hook and chain firings, and the jobs it paused. */
  guard: LoopGuardRecords;
}

export interface RunsStore {
  load(): Promise<RunsRecords>;
  /** Keep the records; writes happen in order and never overlap. */
  save(records: RunsRecords): void;
  /** Resolves once every save has been written. */
  flush(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A run going as `runs.json` keeps it; a field a record of an older build lacks gets its default. */
function parseActiveRun(value: unknown): ActiveRun | null {
  if (!isRecord(value)) return null;
  const kind = typeof value.kind === "string" && Object.hasOwn(KIND_DEFAULTS, value.kind) ? (value.kind as keyof typeof KIND_DEFAULTS) : "script";
  const run = { lowPriority: KIND_DEFAULTS[kind].lowPriority, cause: null, missed: null, series: null, runAt: null, deadline: null, waits: null, limitHit: null, warnedAt: null, warningDismissed: false, ...value, agent: withAgentDefaults(value.agent) };
  return isActiveRun(run) ? run : null;
}

/** The records in `<records>/runs.json`, replaced whole on every save; a run's output log is kept
 *  by name (`keptRecord`) and read back where it is: a run going's in the state folder, a finished
 *  one's where a reader finds it (`foundRecord`). */
export function fileRunsStore(records: RecordsFolder, state: StateFolder, log: Log): RunsStore {
  const file = runsRecordPath(records);
  let writing: Promise<void> = Promise.resolve();
  return {
    async load() {
      const empty: RunsRecords = { active: [], last: {}, lookedAt: null, held: {}, guard: { fired: {}, paused: {} } };
      let text: string;
      try {
        text = await readFile(file, "utf8");
      } catch {
        return empty;
      }
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        log(`runs: ${file} is not readable JSON; starting with no runs going`);
        return empty;
      }
      if (!isRecord(data)) return empty;
      const active = Array.isArray(data.active)
        ? data.active.flatMap((value) => {
            const run = parseActiveRun(value);
            return run === null ? [] : [run.log === null ? run : { ...run, log: liveOutputLogPath(state, run.job, run.run) }];
          })
        : [];
      const last: Record<string, RunRecord> = {};
      if (isRecord(data.last)) {
        for (const [job, value] of Object.entries(data.last)) {
          const record = parseRunRecord(value);
          if (record !== null) last[job] = await foundRecord(records, state, record);
        }
      }
      const lookedAt = typeof data.lookedAt === "number" && Number.isFinite(data.lookedAt) ? data.lookedAt : null;
      const held: Record<string, number> = {};
      if (isRecord(data.held)) for (const [job, at] of Object.entries(data.held)) if (typeof at === "number" && Number.isFinite(at)) held[job] = at;
      return { active, last, lookedAt, held, guard: parseLoopGuard(data.guard) };
    },
    save(next) {
      const kept: RunsRecords = { ...next, active: next.active.map(keptRecord), last: Object.fromEntries(Object.entries(next.last).map(([job, record]) => [job, keptRecord(record)])) };
      const data = `${JSON.stringify(kept, null, 2)}\n`;
      writing = writing
        .then(async () => {
          await mkdir(dirname(file), { recursive: true });
          await writeFile(`${file}.tmp`, data);
          await rename(`${file}.tmp`, file);
        })
        .catch((err: unknown) => log(`runs: cannot write ${file}: ${err instanceof Error ? err.message : String(err)}`));
    },
    flush: () => writing,
  };
}

/** A run's environment, beyond the login shell's (docs/ARCHITECTURE.md "Triggers", "Context for
 *  scripts"): the job, the run and its trigger; the job's project; a hook's context; a chain's
 *  parent. */
export function runEnv(job: Job, run: string, trigger: RunTrigger, projectPath: string | null, cause: RunCause | null): Record<string, string> {
  const env: Record<string, string> = { POMADE_JOB: job.id, POMADE_RUN_ID: run, POMADE_TRIGGER: trigger };
  if (job.project !== null) env.POMADE_PROJECT = job.project;
  if (projectPath !== null) env.POMADE_PROJECT_PATH = projectPath;
  if (cause?.kind === "hook") Object.assign(env, cause.context);
  if (cause?.kind === "chain") Object.assign(env, { POMADE_PARENT_JOB: cause.job, POMADE_PARENT_RUN_ID: cause.run, POMADE_PARENT_RESULT: cause.result });
  return env;
}

/** How long a run has counted toward its time limit and its long-run warning: an agent run leaves
 *  out the time it waited for the person at a prompt, so the limit pauses while it waits. */
export function ranFor(run: ActiveRun, now: number): number {
  if (run.startedAt === null) return 0;
  const wait = run.agent?.waiting ?? null;
  const waited = (run.agent?.waitedMs ?? 0) + (wait === null ? 0 : Math.max(0, now - wait.since));
  return Math.max(0, now - run.startedAt - waited);
}

/** The missed runs a run stands for: those it carries, else the one it is. */
const missedOf = (run: ActiveRun): MissedRuns => run.missed ?? missedOnce(run.dueAt);

/** The jobs that run once per trigger: scripts, git jobs and agent jobs. */
export type RunJob = ScriptJob | GitJob | AgentJob;

/** The working folder of a job's runs, workspace-relative: a git job's is the workspace root. */
const runFolder = (job: RunJob): string => (job.kind === "git" ? "" : job.folder);

/** What `pomade-git` wrote to a run's result file; `null` when there is no such file or it is not a
 *  `GitRunOutput`. */
async function readGitResult(file: string): Promise<GitRunOutput | null> {
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    return isGitRunOutput(value) ? value : null;
  } catch {
    return null;
  }
}

export interface RunsOptions {
  sessions: Sessions;
  /** The checked jobs now. */
  jobs(): JobsSnapshot;
  /** The workspace settings now. */
  settings(): Settings;
  /** Whether the services' staged start is done: none waits for its first start or is starting. */
  servicesSettled(): boolean;
  /** The Mac's login session now (`loginSessionOf`). */
  loginSession(): Promise<LoginSession>;
  /** The login session the scheduler last acted on. */
  logins: LoginRecord;
  clock: Clock;
  log: Log;
  history: History;
  store: RunsStore;
  switchStore: SwitchStore;
  /** A project's root folder (absolute); `null` when it is not known. */
  projectPath(project: string): string | null;
  /** The `pomade-git` command: in the command folder of the Pomade Runner belongs to. */
  pomadeGit: string;
  /** Where a git run's result goes (absolute): `pomade-git --json`'s output. */
  gitResult(job: string, run: string): string;
  /** Move a finished run's output log to where it is kept; where that is, or `null` when there is
   *  no log. */
  keepLog(job: string, run: string): Promise<string | null>;
  /** Post a notice: a missed run that waits for the person, a long-run warning, a loop-guard pause. */
  /** `item`: the Needs-you item it is about (`needs-you.ts`). */
  post(notice: NoticeParams, item?: string): void;
  /** A chain's action on a service, through the supervisor; `why` names the chain, for its log. */
  serviceAction(job: string, action: ServiceAction, why: string): Promise<ChainActionOutcome>;
  /** The Agents app through Pomade's broker while Runner is connected to Pomade; `null` while it
   *  is not. */
  agents(): AgentsApi | null;
  /** Pomade for agent runs: whether it is up for them, and opening it when it is not. */
  pomade: PomadeForRuns;
  /** Open a started agent run's tab in Pomade, in its job's project, in front — for the run that
   *  made Runner launch Pomade. */
  openRunTab(run: ActiveRun): void;
  /** Following agent runs' turns in their sessions. */
  turns: AgentTurns;
  /** The user's login shell: an agent run's line runs in it, interactive. */
  shell: string;
  /** How long an agent has to start working before its run waits for the person; default
   *  `NOT_STARTED_MS`. */
  notStartedMs?: number;
  /** A run's session started. */
  onStarted(run: ActiveRun): void;
  /** An agent run's wait for the person came, turned into another kind or went, or it is told again
   *  (`tellWaits`): the run as it is now. Never between a run's end and `onFinished`. */
  onWaiting(run: ActiveRun): void;
  /** A run ended, could not start, was skipped or missed: its record is in the history. */
  onFinished(record: RunRecord): void;
  /** The runs going, a job's latest record, the switch or the runs' Needs-you items changed. */
  onChange(): void;
  /** The six hex digits of a run id; random by default. */
  random?: () => string;
}

export interface Runs {
  /** Read the records and the switch. Whether this start is a login is decided once the keeper is
   *  followed. */
  load(): Promise<void>;
  /** Whether this scheduler start is a Mac login (`login-session.ts`), decided once, on the first
   *  ask after the keeper is followed: the services due at the first look start for it, or for
   *  Runner's own start. */
  startIsLogin(): Promise<boolean>;
  /** Record the runs that ended, look at the schedules, enforce the limits, start what may start.
   *  A tick asked for while one is due is dropped. */
  tick(): Promise<void>;
  /** Run a script, git or agent job now (trigger `manual`), by its id or name, under its overlap policy. */
  runNow(ref: string): Promise<RunActionResult>;
  /** An event: fire every job whose hook it matches, through the loop guard and the queue. Runner
   *  fires `login` itself, once per login; Pomade's and the agents' events come here (E-007). */
  hook(firing: HookFiring): Promise<void>;
  /** Lift the loop guard's pause of a job, by its id or name. */
  resume(ref: string): Promise<ResumeResult>;
  /** Jobs' ids change (`ids`, old → new) once `work` moves their files (`true` when it did): their
   *  latest records, the runs not started yet, the looks the switch holds and the loop guard's
   *  counts go to the new ids. A run going keeps its id until it ends; its record is the new id's
   *  latest. */
  move(ids: ReadonlyMap<string, string>, work: () => Promise<boolean>): Promise<void>;
  /** The person's choice for the missed run of `ref` that waits for them. */
  missed(ref: string, choice: MissedChoice): Promise<MissedChoiceResult>;
  /** Stop a running run as stopped by you. */
  stop(job: string, run: string): Promise<RunStopResult>;
  /** Tell the wait of every agent run going (`onWaiting`), waiting or not: for a listener that heard
   *  none before. Told once the runs that ended while the scheduler was down are recorded. */
  tellWaits(): void;
  /** Dismiss a run's long-run warning; whether there was one. */
  dismissWarning(job: string, run: string): boolean;
  switch(): SwitchState;
  /** The scheduled runs the switch has held so far: every occurrence of the jobs it holds since it
   *  caught each — the held rows' counts added up. */
  heldRuns(): number;
  /** History's held rows: one per job the switch holds that has a run held so far, by job id. */
  heldRows(): HeldRun[];
  /** Set the switch, once it is written: held runs wait; on release, held runs that are late go to
   *  their policy. */
  setSwitch(position: SwitchPosition): Promise<SwitchState>;
  /** Missed runs waiting for the person, queued and running runs, oldest first. */
  active(): ActiveRun[];
  /** Missed runs waiting for the person, long-run warnings and the jobs the loop guard paused. */
  needsYou(): NeedsYouItem[];
  /** Every enabled scheduled job's next run, and the runs set with Run at…, soonest first. */
  nextUp(): NextRun[];
  /** Each run job's next and latest run. */
  jobRuns(): JobRuns[];
  /** A run going or finished; `null` when there is none. */
  find(job: string, run: string): Promise<RunView | null>;
  /** The output logs and git result files runs write now. */
  logsInUse(): Set<string>;
  /** Resolves once the lane is idle, the service actions under way are recorded and the records
   *  are written. */
  close(): Promise<void>;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const MINUTE_MS = 60_000;

/** A loop-guard pause in words. */
export const LOOP_WORDS = `triggered ${FIRING_LIMIT}× in ${FIRING_WINDOW_MS / MINUTE_MS} min — looks like a loop`;

/** Whether a job runs once per trigger: a script, a git or an agent job. */
const isRunJob = (job: Job): job is RunJob => job.kind !== "service";

/** The jobs a schedule fires: valid, enabled, scheduled. */
function scheduledRuns(snapshot: JobsSnapshot): RunJob[] {
  return snapshot.jobs.flatMap((entry) => (entry.valid && isRunJob(entry.job) && entry.job.enabled && entry.job.trigger.kind === "schedule" ? [entry.job] : []));
}

/** What a run's session runs: a command line by the login shell, or — an agent run — a program and
 *  its arguments; in `cwd`. An agent run's agent, mode and session. */
interface Launch {
  command: string;
  argv?: string[];
  cwd: string;
  agent: AgentRun | null;
}

/** How a run's session ended, as its record says it. */
function endOf(session: RunnerSession | undefined, run: ActiveRun): SessionEnd {
  const exit = session?.info.exit ?? null;
  if (exit === null) return { state: "failed", reason: "its session is gone", exitCode: null, signal: null, limitHit: null };
  const { code: exitCode, signal } = exit;
  switch (exit.reason) {
    case "exited":
      return { state: "done", reason: null, exitCode, signal, limitHit: null };
    case "crashed":
      return { state: "failed", reason: null, exitCode, signal, limitHit: null };
    case "stopped-by-you":
      return { state: "stopped-by-you", reason: null, exitCode, signal, limitHit: null };
    case "stopped":
      return { state: "failed", reason: "stopped by Runner", exitCode, signal, limitHit: null };
    case "time-limit":
      return { state: "failed", reason: run.limitHit === null ? "stopped: time limit" : limitWords(run.limitHit), exitCode, signal, limitHit: run.limitHit };
    case "lost-in-keeper-crash":
      return { state: "failed", reason: "lost in a keeper crash", exitCode, signal, limitHit: null };
  }
}

export function createRuns(options: RunsOptions): Runs {
  const { sessions, clock, log, history, store } = options;
  const random = options.random ?? ((): string => randomBytes(3).toString("hex"));
  let active: ActiveRun[] = [];
  let last = new Map<string, RunRecord>();
  let held = new Map<string, number>();
  let switchState: SwitchState = { position: "running", since: null };
  /** Runs that were going when the scheduler started: their record may be in the history already. */
  const recovered = new Set<string>();
  /** The scheduler's previous look at the schedules. */
  let lookedAt = clock.now().getTime();
  /** When the look was last written. */
  let savedAt = Number.NEGATIVE_INFINITY;
  /** The previous tick (epoch ms); `null` before the first. */
  let tickedAt: number | null = null;
  /** The staged start after a login or a wake: when the services were up; `null` while they still
   *  start. `null` as a whole when there is none, or once the warm-up is over. */
  let stage: { settledAt: number | null } | null = null;
  let lane: Promise<unknown> = Promise.resolve();
  let tickQueued = false;
  let guard = createLoopGuard();
  /** Jobs whose ids changed while this scheduler ran, old → new: a run going under its old id
   *  ends as the new id's latest. */
  const movedTo = new Map<string, string>();
  /** Whether this start is a login, decided once the keeper is followed; `null` before. */
  let startDecision: Promise<boolean> | null = null;
  /** A login: its hooks fire on the first reconcile that can run them. */
  let login = false;
  /** The login session this start acts on, kept once its login hooks fired (at a login). */
  let actedOn: string | null = null;
  /** Chain actions on services under way: each records its outcome in the lane when it answers. */
  const acting = new Set<Promise<void>>();
  /** Agent runs whose exit command was typed: by session, when Runner stops it if it has not ended
   *  (`performance.now()` — the agent's own time, whatever the scheduler's clock). */
  const exitDeadlines = new Map<string, number>();
  /** Agent runs whose session is looked up: by session, when it was last asked (`performance.now()`). */
  const lookedUp = new Map<string, number>();
  /** Agent runs followed by this scheduler: by session, since when (epoch ms, the scheduler's clock). */
  const followedSince = new Map<string, number>();
  /** By session: the rows of the screen its agent is stopped at, as its following last told them. */
  const promptLines = new Map<string, string[]>();
  /** By session: the status being set on it, until the keeper answered. */
  const statusSetting = new Map<string, string | null>();
  /** Sessions of agent runs Runner is stopping: their waits are told no more. */
  const stopping = new Set<string>();
  /** Whether the runs the previous scheduler left are looked at: those that ended are recorded. */
  let caughtUp = false;
  /** Whether the waits were asked for (`tellWaits`) before that. */
  let waitsAsked = false;
  /** Whether Runner is opening Pomade for the agent runs that wait for it. */
  let opening = false;
  /** The run that made Runner launch Pomade, while it has not started: its tab opens once it does. */
  let tabFor: ActiveRun | null = null;
  /** Set by `close()`: an opening that ends later changes nothing. */
  let closed = false;
  /** The pid of the keeper that failed the keychain check while runs were going: agent runs wait
   *  until they end, then it is replaced. `null` when no keeper waits to be replaced. */
  let lostKeeper: number | null = null;

  const now = (): Date => clock.now();
  const key = (job: string, run: string): string => `${job}\n${run}`;
  const save = (): void => {
    savedAt = now().getTime();
    store.save({ active, last: Object.fromEntries(last), lookedAt, held: Object.fromEntries(held), guard: guard.records(savedAt) });
  };

  function inLane<T>(work: () => Promise<T>): Promise<T> {
    const result = lane.then(work);
    lane = result.catch(() => undefined);
    return result;
  }

  /** Write a finished run's record, once, and fire the jobs that follow it — once: a record a
   *  previous scheduler wrote fired them then. */
  async function record(entry: RunRecord): Promise<void> {
    const runKey = key(entry.job, entry.run);
    const written = recovered.delete(runKey) && (await history.find(entry.job, entry.run)) !== null;
    if (!written) await history.append(entry);
    active = active.filter((run) => run.job !== entry.job || run.run !== entry.run);
    last.set(movedTo.get(entry.job) ?? entry.job, entry);
    // The next run of a Run all joins the queue in the same save that ends this one.
    const dropped = carryOn(entry);
    save();
    options.onChange();
    options.onFinished(entry);
    if (!written) await chain(entry);
    // A restarted scheduler that finds this run's record written may find the drop's too.
    if (dropped !== null && !(written && (await history.find(dropped.job, dropped.run)) !== null)) await record(dropped);
  }

  /** A run of a Run all ended: when it ran and ended done or failed, the next run of the series
   *  joins the queue; when you stopped it or it never started, the rest are dropped — the record
   *  that says so, to write. */
  function carryOn(entry: RunRecord): RunRecord | null {
    const { series } = entry;
    if (series === null || series.n >= series.of) return null;
    const job = movedTo.get(entry.job) ?? entry.job;
    const left = series.of - series.n;
    const ran = entry.startedAt !== null && (entry.state === "done" || entry.state === "failed");
    // A job disabled or changed meanwhile: the next run is skipped at its start, and drops the rest.
    const found = runJobOf(job);
    if (ran && found !== null) {
      const next: ActiveRun = { ...newRun(found, "caught-up", now()), missed: entry.missed, series: { n: series.n + 1, of: series.of } };
      active.push(next);
      log(`run ${job} ${next.run}: Run all — run ${series.n + 1} of ${series.of} queued`);
      return null;
    }
    const why = entry.state === "stopped-by-you" ? `you stopped run ${series.n} of ${series.of}` : ran ? "its job file is gone or invalid" : `run ${series.n} of ${series.of} did not start`;
    const reason = `${left} dropped: ${why}`;
    log(`run ${job} ${entry.run}: Run all — ${reason}`);
    // Its id comes from the run it follows, so a restart that writes it again finds it written.
    const run = newRunId(new Date(entry.endedAt), () => flipHex(entry.run.slice(-6)));
    return { ...entry, job, run, trigger: "caught-up", cause: null, dueAt: entry.endedAt, agent: null, missed: null, series: null, state: "skipped", reason, startedAt: null, durationMs: null, exitCode: null, signal: null, log: null, lastLines: [], git: null, limitHit: null };
  }

  /** A finished run fires the jobs that follow it. */
  async function chain(entry: RunRecord): Promise<void> {
    const result = parentResult(entry);
    if (result === null) return;
    const at = now();
    for (const job of followers(options.jobs(), entry)) await triggered(job, chainCause(entry, result), at);
  }

  /** An event fires the jobs whose hook it matches. */
  async function fireHook(firing: HookFiring): Promise<void> {
    const jobs = hooked(options.jobs(), firing);
    if (jobs.length === 0) return;
    log(`hook ${firing.event}: fires ${jobs.map((job) => job.id).join(", ")}`);
    const at = now();
    const cause: RunCause = { kind: "hook", event: firing.event, context: firing.context };
    if (firing.projectName !== undefined) cause.projectName = firing.projectName;
    for (const job of jobs) await triggered(job, cause, at);
  }

  /** A hook or a chain fires a job: past the loop guard, a script's or git job's run joins the
   *  queue; a service gets its chain's action. */
  async function triggered(job: RunJob | ServiceJob, cause: RunCause, at: Date): Promise<void> {
    const verdict = guard.fire(job, at.getTime());
    const why = runTriggerWords({ trigger: cause.kind, cause });
    if (verdict === "paused") {
      log(`job ${job.id}: paused by the loop guard; ${why} does not fire it`);
    } else if (verdict === "pause") {
      log(`job ${job.id}: fired more than ${FIRING_LIMIT} times in ${durationWords(FIRING_WINDOW_MS)} by hooks or chains — looks like a loop; paused until Resume`);
      options.onChange();
      options.post(loopNotice(job.name), loopPausedId(job.id));
    } else if (job.kind === "service") {
      if (cause.kind === "chain" && job.after !== null) act(job, job.after.action, cause, at);
    } else {
      await fire(job, cause.kind, at, null, cause);
    }
    save();
  }

  /** A chain's action on a service, through the supervisor; its outcome is recorded once it
   *  answers, without holding the lane while a restart waits for the old session to end. */
  function act(job: ServiceJob, action: ServiceAction, cause: Extract<RunCause, { kind: "chain" }>, at: Date): void {
    const run = newRunId(at, random);
    const why = runTriggerWords({ trigger: "chain", cause });
    const work = options
      .serviceAction(job.id, action, why)
      .catch((err: unknown): ChainActionOutcome => ({ result: "failed", reason: errorText(err) }))
      .then((outcome) =>
        inLane(async () => {
          log(`service ${job.id}: ${action} (${why}) — ${outcome.result === "done" ? "done" : `${outcome.result}: ${outcome.reason}`}`);
          await record({
            job: job.id,
            name: job.name,
            kind: job.kind,
            project: job.project,
            folder: job.folder,
            run,
            trigger: "chain",
            cause,
            dueAt: at.getTime(),
            agent: null,
            missed: null,
            series: null,
            state: outcome.result,
            event: outcome.result === "done" ? chainEvent(action, outcome.session, outcome.ended) : chainEvent(action),
            reason: outcome.result === "done" ? null : outcome.reason,
            startedAt: null,
            endedAt: now().getTime(),
            durationMs: null,
            exitCode: null,
            signal: null,
            log: null,
            lastLines: [],
            git: null,
            limitHit: null,
          });
        }),
      );
    acting.add(work);
    void work.finally(() => acting.delete(work));
  }

  function newRun(job: RunJob, trigger: RunTrigger, dueAt: Date, cause: RunCause | null = null): ActiveRun {
    return {
      job: job.id,
      name: job.name,
      kind: job.kind,
      project: job.project,
      folder: runFolder(job),
      run: newRunId(dueAt, random),
      trigger,
      cause,
      dueAt: dueAt.getTime(),
      state: "queued",
      lowPriority: job.lowPriority,
      runAt: null,
      deadline: null,
      waits: null,
      startedAt: null,
      session: null,
      log: null,
      limitHit: null,
      warnedAt: null,
      warningDismissed: false,
      agent: null,
      missed: null,
      series: null,
    };
  }

  /** A run's record: what it was, and how it ended. */
  const ended = (run: ActiveRun, end: Omit<RunRecord, keyof Omit<ActiveRun, "state" | "startedAt" | "log" | "limitHit"> | "event">): RunRecord => ({
    job: run.job,
    name: run.name,
    kind: run.kind,
    project: run.project,
    folder: run.folder,
    run: run.run,
    trigger: run.trigger,
    cause: run.cause,
    dueAt: run.dueAt,
    agent: run.agent,
    missed: run.missed,
    series: run.series,
    event: null,
    ...end,
  });

  /** The record of a run that never started. */
  const notStarted = (run: ActiveRun, state: "failed" | "skipped" | "missed", reason: string): RunRecord =>
    ended(run, { state, reason, startedAt: null, endedAt: now().getTime(), durationMs: null, exitCode: null, signal: null, log: null, lastLines: [], git: null, limitHit: null });

  async function skip(run: ActiveRun, reason: string): Promise<void> {
    log(`run ${run.job} ${run.run}: skipped — ${reason}`);
    await record(notStarted(run, "skipped", reason));
  }

  async function miss(run: ActiveRun, reason: string): Promise<void> {
    log(`run ${run.job} ${run.run}: missed — ${reason}`);
    await record(notStarted(run, "missed", reason));
  }

  /** The valid job that runs once per trigger `id` names now, enabled or not. */
  function runJobOf(id: string): RunJob | null {
    const entry = options.jobs().jobs.find((candidate) => entryId(candidate) === id);
    return entry?.valid === true && isRunJob(entry.job) ? entry.job : null;
  }

  /** The valid job of `kind` that `id` names now, or why it cannot run. */
  function runnable(id: string, kind: ActiveRun["kind"]): { job: RunJob; workspace: string } | string {
    const snapshot = options.jobs();
    const entry = snapshot.jobs.find((candidate) => entryId(candidate) === id);
    if (snapshot.workspace === null) return "no workspace is known";
    if (entry === undefined) return "its job file is gone";
    if (!entry.valid) return "its job file is invalid";
    if (entry.job.kind !== kind || !isRunJob(entry.job)) return `it is ${entry.job.kind === "agent" ? "an" : "a"} ${entry.job.kind} job now`;
    if (!entry.job.enabled) return "its job is disabled";
    return { job: entry.job, workspace: snapshot.workspace };
  }

  /** What a run's session runs: a script's command in its folder; for a git job, `pomade-git` in the
   *  workspace root with its result into the run's result file; for an agent job, its launch spec's
   *  line — or why it cannot start. */
  async function commandOf(job: RunJob, run: ActiveRun, workspace: string): Promise<Launch | string> {
    if (job.kind === "script") return { command: job.command, cwd: join(workspace, job.folder), agent: null };
    if (job.kind === "agent") return agentLaunch(job, workspace);
    try {
      await access(options.pomadeGit, constants.X_OK);
    } catch {
      return `cannot start — pomade-git is not in Pomade's command folder (${options.pomadeGit}); Pomade puts it there when it starts`;
    }
    const result = options.gitResult(run.job, run.run);
    await mkdir(dirname(result), { recursive: true });
    await rm(result, { force: true });
    return { command: gitCommandLine(options.pomadeGit, job, result), cwd: workspace, agent: null };
  }

  /** An agent run's launch: the agent and its mode from the roster, the launch spec for a session id
   *  Runner makes and the job's prompt, in the job's folder — or why it cannot start. */
  async function agentLaunch(job: AgentJob, workspace: string): Promise<Launch | string> {
    const api = options.agents();
    if (api === null) return "cannot start — Runner is not connected to Pomade, and an agent run needs it";
    let cwd: string;
    try {
      cwd = await realpath(join(workspace, job.folder));
    } catch {
      return `cannot start — its folder ${job.folder === "" ? "the workspace root" : job.folder} does not exist`;
    }
    try {
      const agent = (await api.roster()).find((candidate) => candidate.id === job.agent);
      if (agent === undefined) return `cannot start — the Agents app has no agent "${job.agent}"`;
      const mode = agentMode(agent, job.mode);
      if (mode === undefined) return `cannot start — ${agent.name} has no ${modeWords(job.mode)} mode`;
      const spec = await api.launchSpec({ agent: agent.id, mode: mode.id, sessionId: randomUUID(), prompt: job.prompt });
      return {
        command: spec.line,
        argv: agentArgv(options.shell, spec.line),
        cwd,
        agent: { agent: agent.id, name: agent.name, provider: agent.provider, mode: mode.id, modeName: mode.name, sessionId: spec.sessionId, cwd, startedAt: new Date().toISOString(), exit: spec.exit, exitSentAt: null, exitLogBytes: null, workedOn: false, worked: false, waiting: null, waitedMs: 0, background: null, answered: [] },
      };
    } catch (err) {
      return `cannot start — ${errorText(err)}`;
    }
  }

  /** Whether the keeper may start an agent run: it reaches the keychain (`go`); it does not and
   *  runs are going (`wait`: the run stays queued, the keeper is replaced once they have ended); or
   *  why the run cannot start. A keeper that fails the check with no run going is replaced and
   *  checked again. */
  async function keeperForAgent(run: ActiveRun): Promise<"go" | "wait" | string> {
    const check = await sessions.checkKeychain();
    if (check.status !== "unreachable") return "go";
    const link = sessions.keeper();
    if (active.some((candidate) => candidate !== run && candidate.state === "running")) {
      lostKeeper = link.state === "connected" ? link.pid : null;
      return lostKeeper === null ? "go" : "wait";
    }
    lostKeeper = null;
    try {
      await sessions.replaceKeeper("it cannot reach the macOS keychain");
    } catch (err) {
      return `cannot start — the keeper cannot reach the macOS keychain, and replacing it failed: ${errorText(err)}`;
    }
    const again = await sessions.checkKeychain();
    return again.status === "unreachable" ? KEYCHAIN_LOST : "go";
  }

  /** Start a queued run's session. */
  async function start(run: ActiveRun): Promise<void> {
    const found = runnable(run.job, run.kind);
    if (typeof found === "string") {
      await skip(run, found);
      return;
    }
    if (run.kind === "agent") {
      const keeper = await keeperForAgent(run);
      if (keeper === "wait") return;
      if (keeper !== "go") {
        log(`run ${run.job} ${run.run}: ${keeper}`);
        await record(notStarted(run, "failed", keeper));
        return;
      }
    }
    const { job, workspace } = found;
    const session = sessionIdOf({ kind: "run", job: run.job, run: run.run });
    if (session === null) {
      await record(notStarted(run, "failed", "the job id is too long to name a session"));
      return;
    }
    let what: Awaited<ReturnType<typeof commandOf>>;
    try {
      what = await commandOf(job, run, workspace);
    } catch (err) {
      what = `cannot start — ${errorText(err)}`;
    }
    if (typeof what === "string") {
      log(`run ${run.job} ${run.run}: ${what}`);
      await record(notStarted(run, "failed", what));
      return;
    }
    // The run is recorded as running before its session starts: a scheduler that dies in between
    // finds the session's end later.
    Object.assign(run, { state: "running", lowPriority: job.lowPriority, waits: null, startedAt: now().getTime(), session, agent: what.agent });
    save();
    try {
      const env = runEnv(job, run.run, run.trigger, job.project === null ? null : options.projectPath(job.project), run.cause);
      const started = await sessions.spawn(
        { kind: "run", job: run.job, run: run.run },
        {
          title: job.name,
          command: what.command,
          ...(what.argv === undefined ? {} : { argv: what.argv }),
          cwd: what.cwd,
          // `pomade-git` resolves repo names in the workspace whose jobs these are.
          env: job.kind === "git" ? { ...env, POMADE_WORKSPACE: workspace } : env,
          background: job.lowPriority,
        },
      );
      run.log = started.log;
      // The session lookup goes by the agent's own record of its start: this Mac's clock.
      if (run.agent !== null) run.agent.startedAt = new Date(started.info.startedAt).toISOString();
      save();
      if (run.agent !== null) follow(run, run.agent);
      log(`run ${run.job} ${run.run}: started (${run.trigger})`);
      options.onChange();
      options.onStarted(run);
      if (tabFor === run) {
        tabFor = null;
        options.openRunTab(run);
      }
    } catch (err) {
      const reason = `cannot start — ${errorText(err)}`;
      log(`run ${run.job} ${run.run}: ${reason}`);
      await record(notStarted(run, "failed", reason));
    }
  }

  /** A run is due: queue it, or apply the job's overlap policy. The run, whatever became of it. An
   *  on-time run covers a caught-up run of its job still queued. A caught-up run carries the missed
   *  runs it stands for. */
  async function fire(job: RunJob, trigger: RunTrigger, dueAt: Date, deadline: number | null = null, cause: RunCause | null = null, missed: MissedRuns | null = null): Promise<ActiveRun> {
    const run = newRun(job, trigger, dueAt, cause);
    run.deadline = deadline;
    run.missed = missed;
    if (trigger === "scheduled") {
      for (const late of active.filter((candidate) => candidate.job === job.id && candidate.state === "queued" && candidate.trigger === "caught-up" && candidate.runAt === null && candidate.series === null)) {
        await miss(late, `skipped · the ${clockTime(dueAt.getTime())} run covers it`);
      }
    }
    const going = active.filter((candidate) => candidate.job === job.id && candidate.state !== "missed-waiting");
    if (going.length > 0 && job.overlap === "skip") {
      await skip(run, "previous run still going");
    } else if (going.length > 0 && job.overlap === "queue" && going.some((candidate) => candidate.state === "queued")) {
      await skip(run, "a run is already queued");
    } else {
      active.push(run);
      save();
      options.onChange();
    }
    return run;
  }

  /** The staged start: over, or what it waits for. Begun at a login and on wake: it waits for the
   *  services, then the warm-up. */
  function warmUp(at: number): { over: true } | { over: false; until: number | null } {
    if (stage === null) return { over: true };
    if (stage.settledAt === null) {
      if (!options.servicesSettled()) return { over: false, until: null };
      stage.settledAt = at;
      log(`warm-up: the services are up; caught-up and hook runs wait until ${clockTime(at + options.settings().warmUpMinutes * MINUTE_MS)}`);
    }
    const until = stage.settledAt + options.settings().warmUpMinutes * MINUTE_MS;
    if (at < until) return { over: false, until };
    stage = null;
    log("warm-up: over");
    return { over: true };
  }

  /** Caught-up runs still queued past their deadline are missed. */
  async function expire(at: number): Promise<void> {
    for (const run of active.filter((candidate) => candidate.state === "queued" && candidate.deadline !== null && at >= candidate.deadline)) {
      const job = runJobOf(run.job);
      await miss(run, job === null ? "skipped · past its worth-until" : pastWords({ missed: job.missed, worthUntil: job.worthUntil, schedule: null }));
    }
  }

  /** Start what the queue lets start, and keep what every other queued run waits for. */
  async function advance(): Promise<void> {
    const at = now().getTime();
    await expire(at);
    const snapshot = options.jobs();
    const overlap = (job: string): RunJob["overlap"] | undefined => {
      const entry = snapshot.jobs.find((candidate) => entryId(candidate) === job);
      return entry?.valid === true && entry.job.kind !== "service" ? entry.job.overlap : undefined;
    };
    // A keeper replaced or ended meanwhile is no longer the one that failed the check.
    const link = sessions.keeper();
    if (lostKeeper !== null && (link.state !== "connected" || link.pid !== lostKeeper)) lostKeeper = null;
    for (;;) {
      const plan = planQueue(active, {
        now: at,
        maxLowPriority: options.settings().maxLowPriorityRuns,
        position: switchState.position,
        warmUp: warmUp(at),
        overlap,
        pomadeUp: options.pomade.up(),
        keeperLost: lostKeeper !== null,
      });
      if (plan.start.length === 0) {
        let changed = false;
        for (const run of active) {
          const waits = plan.waits.get(run) ?? null;
          if (JSON.stringify(waits) === JSON.stringify(run.waits)) continue;
          run.waits = waits;
          changed = true;
          if (waits !== null) log(`run ${run.job} ${run.run}: queued · ${waitsWords(waits)}`);
        }
        if (changed) {
          save();
          options.onChange();
        }
        if ([...plan.waits.values()].some((waits) => waits.kind === "pomade")) openPomade();
        return;
      }
      for (const run of plan.start) await start(run);
    }
  }

  /** Open Pomade for the agent runs that wait for it, unless that is under way. Once it is up, they
   *  start as the queue lets them; when it cannot be, the runs waiting for it then fail with why.
   *  When this opening launched Pomade, the first of them — the run that made Runner open it — has
   *  its tab opened in front once it starts; the runs queued behind it open none. */
  function openPomade(): void {
    if (opening) return;
    opening = true;
    const first = active.find((run) => run.state === "queued" && run.waits?.kind === "pomade") ?? null;
    void options.pomade.open().then((opened) => {
      // Decided at once, not in the lane: a pass of the queue may start the run before the lane
      // gets here, or be starting it now.
      if (!closed && opened.up && opened.launched && first !== null && first.kind === "agent") {
        if (first.state === "running" && first.log !== null) options.openRunTab(first);
        else if (first.state === "queued" || first.state === "running") tabFor = first;
      }
      return inLane(async () => {
        opening = false;
        if (closed) return;
        if (opened.up) {
          log("Pomade: up for agent runs");
          if (sessions.followed() && options.jobs().workspace !== null) await advance();
          return;
        }
        const reason = `cannot start — ${opened.why}`;
        for (const run of active.filter((candidate) => candidate.state === "queued" && candidate.waits?.kind === "pomade")) {
          log(`run ${run.job} ${run.run}: ${reason}`);
          await record(notStarted(run, "failed", reason));
        }
      });
    });
  }

  /** A missed run of a `wait-for-me` job waits for the person: one per job, at its latest missed
   *  time, counting every run missed since it began to wait. */
  function waitForMe(job: RunJob, missed: MissedRuns, run: ActiveRun | null = null): void {
    const waiting = active.find((candidate) => candidate.job === job.id && candidate.state === "missed-waiting");
    if (waiting !== undefined) {
      waiting.missed = addMissed(missedOf(waiting), missed);
      waiting.dueAt = waiting.missed.last;
      if (run !== null) active = active.filter((candidate) => candidate !== run);
      log(`run ${waiting.job} ${waiting.run}: ${missedRunsWords(waiting.missed) ?? `missed ${dayTime(waiting.dueAt)}`}; waits for you`);
      save();
      options.onChange();
      return;
    }
    const next = run ?? newRun(job, "scheduled", new Date(missed.last));
    Object.assign(next, { state: "missed-waiting", trigger: "scheduled", dueAt: missed.last, missed, runAt: null, deadline: null, waits: null });
    if (!active.includes(next)) active.push(next);
    log(`run ${next.job} ${next.run}: ${missedRunsWords(missed) ?? `missed ${dayTime(next.dueAt)}`}; waits for you`);
    save();
    options.onChange();
    options.post(missedNotice(next), missedId(next.job));
  }

  /** Apply a job's missed-run decision; `run` is a held queued run it is about, when there is one. */
  async function applyMissed(job: RunJob, decision: MissedDecision, run: ActiveRun | null): Promise<void> {
    const { missed } = decision;
    switch (decision.action) {
      case "catch-up": {
        if (run !== null) {
          Object.assign(run, { trigger: "caught-up", runAt: null, deadline: decision.deadline, missed });
          return;
        }
        const queued = active.find((candidate) => candidate.job === job.id && candidate.state === "queued" && candidate.trigger === "caught-up" && candidate.series === null);
        if (queued !== undefined) {
          queued.missed = addMissed(missedOf(queued), missed);
          log(`job ${job.id}: a caught-up run is queued already; it stands for ${queued.missed.count} missed runs`);
          save();
          options.onChange();
          return;
        }
        await fire(job, "caught-up", new Date(missed.last), decision.deadline, null, missed);
        return;
      }
      case "record": {
        const missedRun = run ?? newRun(job, "scheduled", new Date(missed.last));
        missedRun.missed = missed;
        await miss(missedRun, decision.reason);
        return;
      }
      case "wait":
        waitForMe(job, missed, run);
        return;
    }
  }

  /** Fire every scheduled job whose occurrence came since its look; hand the missed ones to their
   *  policy. A job the switch holds keeps its look where it was; when the switch lets it go, every
   *  occurrence it held is missed. */
  async function look(at: Date): Promise<void> {
    const since = lookedAt;
    lookedAt = at.getTime();
    let handled = false;
    let heldMore = false;
    const jobs = scheduledRuns(options.jobs());
    for (const job of jobs) {
      if (job.trigger.kind !== "schedule") continue;
      if (holds(switchState.position, { trigger: "scheduled", lowPriority: job.lowPriority })) {
        if (!held.has(job.id)) {
          held.set(job.id, since);
          handled = true;
        }
        // An occurrence it holds now: the count of held runs went up.
        if (passedOccurrences(job.trigger.schedule, new Date(since), at) !== null) heldMore = true;
        continue;
      }
      const heldSince = held.get(job.id);
      if (held.delete(job.id)) handled = true;
      const due: Due =
        heldSince === undefined ? dueOccurrences(job.trigger.schedule, new Date(since), at) : { fire: null, missed: passedOccurrences(job.trigger.schedule, new Date(heldSince), at) };
      if (due.missed !== null) {
        handled = true;
        const decision = decideMissed({ missed: job.missed, worthUntil: job.worthUntil, schedule: job.trigger.schedule }, due.missed, at, due.fire);
        log(`job ${job.id}: ${missedRunsWords(due.missed) ?? `missed ${dayTime(due.missed.last)}`}${heldSince === undefined ? "" : " (held by the switch)"} — ${decisionWords(decision)}`);
        await applyMissed(job, decision, null);
      }
      if (due.fire !== null) {
        handled = true;
        await fire(job, "scheduled", due.fire);
      }
    }
    const scheduled = new Set(jobs.map((job) => job.id));
    for (const job of [...held.keys()]) {
      if (scheduled.has(job)) continue;
      held.delete(job);
      handled = true;
    }
    if (handled || lookedAt - savedAt >= ALIVE_EVERY_MS) save();
    if (heldMore) options.onChange();
  }

  /** The held rows: each job the switch holds now, with every occurrence of it since the switch
   *  caught it — derived from the look its schedule waits at, so a restarted scheduler, or one on
   *  another Mac reading the same records, shows the same rows. */
  function heldRows(): HeldRun[] {
    const at = now();
    const rows: HeldRun[] = [];
    for (const job of scheduledRuns(options.jobs())) {
      const since = held.get(job.id);
      if (since === undefined || job.trigger.kind !== "schedule" || !holds(switchState.position, { trigger: "scheduled", lowPriority: job.lowPriority })) continue;
      const missed = passedOccurrences(job.trigger.schedule, new Date(since), at);
      if (missed !== null) rows.push({ state: "held", job: job.id, name: job.name, kind: job.kind, project: job.project, folder: runFolder(job), missed });
    }
    return rows.sort((a, b) => a.job.localeCompare(b.job));
  }

  /** The scheduled runs the switch has held so far: the held rows' counts added up. */
  function heldRuns(): number {
    return heldRows().reduce((sum, row) => sum + row.missed.count, 0);
  }

  /** Stop a run past its job's time limit; warn of a run going longer than the long-run warning. */
  async function enforce(at: number): Promise<void> {
    const warnAfter = options.settings().longRunWarningMinutes * MINUTE_MS;
    for (const run of active.filter((candidate) => candidate.state === "running")) {
      const ran = ranFor(run, at);
      const limit = runJobOf(run.job)?.timeLimitMinutes ?? null;
      if (limit !== null && run.limitHit === null && run.session !== null && ran >= limit * MINUTE_MS) {
        run.limitHit = limit;
        save();
        log(`run ${run.job} ${run.run}: ran over its time limit of ${durationWords(limit * MINUTE_MS)}; stopping it`);
        try {
          await stopSession(run, run.session, "time-limit");
        } catch (err) {
          run.limitHit = null;
          save();
          log(`run ${run.job} ${run.run}: cannot stop — ${errorText(err)}`);
        }
      }
      if (run.warnedAt === null && ran >= warnAfter) {
        run.warnedAt = at;
        save();
        log(`run ${run.job} ${run.run}: running ${durationWords(warnAfter)}; still expected?`);
        options.onChange();
        options.post(longRunNotice(run, minutesOf(ran)), longRunId(run));
      }
    }
  }

  /** Follow a running agent run's turns: a prompt it waits at makes it wait for the person; a turn
   *  that ends with background work going waits for that work; once the turn is done, its exit
   *  command is typed, and the background-work question that may answer it is declined. */
  function follow(run: ActiveRun, agent: AgentRun): void {
    if (run.session === null || (agent.exitSentAt !== null && !agent.workedOn)) return;
    const { job, run: id } = run;
    if (!followedSince.has(run.session)) followedSince.set(run.session, now().getTime());
    options.turns.watch(run.session, agent.provider, {
      onWorking: () => void inLane(async () => working(job, id)),
      onTurnDone: () => void inLane(async () => endTurn(job, id)),
      onWaiting: (prompt, highlighted) => void inLane(async () => (prompt === "question" && answer(job, id, highlighted) ? undefined : waitAt(job, id, prompt))),
      onPromptLines: (lines) => void inLane(async () => showPrompt(job, id, lines)),
      onBackground: (going) => void inLane(async () => backgroundWork(job, id, going)),
      onBackgroundQuestion: () => void inLane(async () => declineExit(job, id)),
      onWorksAgain: (by) => void inLane(async () => (by === "working" ? worksOn(job, id) : notTaken(job, id))),
    });
  }

  /** In Full autonomy Runner answers the agent's question form itself: Enter picks the option the
   *  form highlights, kept on the run's agent (`answered`). Whether it did: it does not in another
   *  mode, with no option highlighted, or at the form's own free-text rows — those wait for you. */
  function answer(job: string, id: string, highlighted: string | null): boolean {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    const agent = run?.agent;
    if (agent == null || run?.session == null || agent.mode !== FULL_AUTONOMY_MODE || highlighted === null || FREE_TEXT_OPTIONS.has(highlighted)) return false;
    agent.answered.push(highlighted);
    save();
    options.onChange();
    log(`run ${job} ${id}: the agent asks a question; Runner answered: ${highlighted}`);
    options.turns.press(run.session, "\r");
    return true;
  }

  /** The agent works on after the exit command, past its own moment of work: no stop after the exit
   *  wait. The command stays typed — an exit of its own, before any idle or prompt, is still the
   *  command's (a slow exit hook) — and the turn's next end types it again (`workedOn`). */
  function worksOn(job: string, id: string): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null || run.agent.exitSentAt === null || run.agent.workedOn) return;
    run.agent.workedOn = true;
    exitDeadlines.delete(run.session);
    save();
    options.onChange();
    log(`run ${job} ${id}: the agent works on after ${run.agent.exit}; following its turn`);
  }

  /** The agent waits at a prompt for the person after the exit command: it did not take it. The
   *  command's time and exit wait are cleared; it is typed again once the turn is done. */
  function notTaken(job: string, id: string): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null || run.agent.exitSentAt === null) return;
    run.agent.exitSentAt = null;
    run.agent.workedOn = false;
    run.agent.background = null;
    exitDeadlines.delete(run.session);
    save();
    options.onChange();
    log(`run ${job} ${id}: the agent did not take ${run.agent.exit}: it waits at a prompt; following its turn`);
  }

  /** The rows of the screen an agent run's agent is stopped at, as they are now: kept for a wait
   *  still to come, and put on the one the run is in. */
  function showPrompt(job: string, id: string, lines: string[]): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null) return;
    promptLines.set(run.session, lines);
    const wait = run.agent.waiting;
    if (wait === null || wait.lines.join("\n") === lines.join("\n")) return;
    wait.lines = lines;
    save();
    options.onChange();
  }

  /** An agent run's wait for the person came (`prompt`) or went (`null`): it waits for you — a
   *  Needs-you item and a notice — or goes on, its wait left out of its time limit. A wait that
   *  turns into another is one wait. A screen without a prompt does not end a `not-started` wait:
   *  only the agent working does. */
  function waitAt(job: string, id: string, prompt: AgentWait["prompt"] | null): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null) return;
    const agent = run.agent;
    const at = now().getTime();
    const wait = agent.waiting;
    if (prompt === null) {
      if (wait === null || (wait.prompt === "not-started" && !agent.worked)) return;
      agent.waitedMs += Math.max(0, at - wait.since);
      agent.waiting = null;
      log(`run ${job} ${id}: ${wait.prompt === "not-started" ? "the agent started working" : "answered"}; the agent goes on`);
    } else {
      if (wait?.prompt === prompt) return;
      agent.waiting = { prompt, since: wait?.since ?? at, lines: promptLines.get(run.session ?? "") ?? [] };
      log(`run ${job} ${id}: waiting for you — ${WAIT_WORDS[prompt]}`);
      if (wait === null) options.post(waitingNotice(run, prompt), waitingId(run));
    }
    showStatus(run);
    save();
    options.onChange();
    tellWait(run);
  }

  /** Tell an agent run's wait as it is now — not once its session ended or is being stopped: how the
   *  run ended is told next, and a screen torn down by the stop is no answer. A session still
   *  starting is not in the list yet: its run is told as started first. */
  function tellWait(run: ActiveRun): void {
    if (run.state !== "running" || run.agent === null || run.session === null || stopping.has(run.session)) return;
    const session = sessions.list().find((candidate) => candidate.id === run.session);
    if (session === undefined || session.info.exit !== null) return;
    options.onWaiting(run);
  }

  function tellWaits(): void {
    if (!caughtUp) {
      waitsAsked = true;
      return;
    }
    for (const run of active) tellWait(run);
  }

  /** Stop a run's session. Once asked, its waits are told no more; a stop refused leaves the run
   *  going, and tells its wait to a listener that came meanwhile. */
  async function stopSession(run: ActiveRun, session: string, reason: StopReason): Promise<void> {
    stopping.add(session);
    try {
      await sessions.stop(session, reason);
    } catch (err) {
      stopping.delete(session);
      tellWait(run);
      throw err;
    }
  }

  /** An agent run's attached tabs say "Waiting for you" in place of "Running" while it waits for the
   *  person, and "Running" again once it goes on: its session's status follows its wait. Set when the
   *  wait comes or goes, and on every tick until the keeper's session says it — a keeper that was
   *  not connected then, or a scheduler restarted, catches up. An ended session takes none. */
  function showStatus(run: ActiveRun): void {
    const id = run.session;
    if (id === null || run.agent === null) return;
    const want = run.agent.waiting === null ? null : WAITING_STATUS;
    const session = sessions.list().find((candidate) => candidate.id === id);
    if (session === undefined || session.info.exit !== null) return;
    const shown = statusSetting.has(id) ? statusSetting.get(id) : (session.info.status ?? null);
    if (shown === want) return;
    statusSetting.set(id, want);
    sessions
      .setStatus(id, want)
      .then(
        () => log(`run ${run.job} ${run.run}: its tab says ${want === null ? '"Running"' : `"${want}"`}`),
        (err: unknown) => log(`run ${run.job} ${run.run}: cannot set its tab's status — ${errorText(err)}`),
      )
      .finally(() => {
        if (statusSetting.get(id) === want) statusSetting.delete(id);
      });
  }

  /** An agent run's agent works: it has started, and a `not-started` wait ends. */
  function working(job: string, id: string): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.agent.worked) return;
    run.agent.worked = true;
    save();
    if (run.agent.waiting?.prompt === "not-started") waitAt(job, id, null);
  }

  /** An agent run whose agent has not started working `notStartedMs` into its run — its waits left
   *  out — and waits at no prompt waits for the person: it stopped at a screen no scanner names. A
   *  scheduler that follows the run afresh (a restart) gives the scanner as long to see it work:
   *  the agent may have started while it was down. */
  function waitIfNotStarted(run: ActiveRun, agent: AgentRun, session: string, at: number): void {
    if (agent.worked || agent.waiting !== null || agent.exitSentAt !== null) return;
    const since = followedSince.get(session) ?? at;
    const grace = options.notStartedMs ?? NOT_STARTED_MS;
    if (ranFor(run, at) < grace || at - since < grace) return;
    waitAt(run.job, run.run, "not-started");
  }

  /** An agent run's turn is done: type its exit command, once — again only after the agent declined
   *  it for its background work and went idle (`backgroundWork`). It is typed in the step that hears
   *  of the turn's end, with nothing awaited before: the agent is at the prompt its turn ended at
   *  only for now — once its background work ends, it works on by itself, and a command typed late
   *  lands on a screen that moved on. */
  function endTurn(job: string, id: string): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null || (run.agent.exitSentAt !== null && !run.agent.workedOn)) return;
    // The log as the agent's screen left it at the turn's end, before any goodbye to the command.
    run.agent.exitLogBytes = run.log === null ? null : logBytes(run.log);
    run.agent.exitSentAt = now().getTime();
    run.agent.workedOn = false;
    run.agent.background = null;
    exitDeadlines.set(run.session, performance.now() + AGENT_EXIT_WAIT_MS);
    save();
    log(`run ${job} ${id}: the agent's turn is done; typing ${run.agent.exit}`);
    options.turns.type(run.session, run.agent.exit);
  }

  /** How long an output log is now (bytes); `null` when it cannot be read, said in the log. Read at
   *  once (`statSync`): `endTurn` types the exit command in the same step. */
  function logBytes(file: string): number | null {
    try {
      return statSync(file).size;
    } catch (err) {
      log(`cannot read the size of ${file} — ${errorText(err)}`);
      return null;
    }
  }

  /** An agent run's agent is idle with background work going (`going`) — its turn ended so, or it
   *  stayed with that work after Runner declined its background-work question — or works again: the
   *  run stays running and waits for that work, its time limit counting and its slot kept. Idle
   *  again after the question, the run waits for the turn's end afresh: its exit command typed
   *  once more then, its exit wait cleared. */
  function backgroundWork(job: string, id: string, going: boolean): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null) return;
    const agent = run.agent;
    if (going) {
      if (agent.exitSentAt !== null) {
        agent.exitSentAt = null;
        agent.workedOn = false;
        exitDeadlines.delete(run.session);
        log(`run ${job} ${id}: the agent stays with its background work; waiting for its turn's end`);
      } else {
        log(`run ${job} ${id}: the agent's turn ended with background work going; waiting for that work`);
      }
      agent.background = "idle";
    } else {
      if (agent.background === null) return;
      agent.background = null;
      log(`run ${job} ${id}: the agent works again`);
    }
    save();
    options.onChange();
  }

  /** The agent answered the exit command with its background-work question: Runner declines it
   *  (Escape) and the agent stays. No wait for the person: the run waits for the turn's end. */
  function declineExit(job: string, id: string): void {
    const run = active.find((candidate) => candidate.job === job && candidate.run === id && candidate.state === "running");
    if (run?.agent == null || run.session === null || run.agent.exitSentAt === null) return;
    run.agent.background = "asked";
    save();
    options.onChange();
    log(`run ${job} ${id}: the agent answered ${run.agent.exit} with its background-work question; declining it (Escape)`);
    options.turns.press(run.session, "\x1b");
  }

  /** Look up the session of an agent run whose provider could not pre-assign one — by its folder and
   *  start time, at most every `SESSION_LOOKUP_EVERY_MS` unless `now` — and keep it on the run. */
  async function lookUp(run: ActiveRun, agent: AgentRun, now = false): Promise<void> {
    const api = options.agents();
    if (agent.sessionId !== null || api === null || run.session === null) return;
    const asked = lookedUp.get(run.session);
    if (!now && asked !== undefined && performance.now() - asked < SESSION_LOOKUP_EVERY_MS) return;
    lookedUp.set(run.session, performance.now());
    try {
      const found = pickSession(await api.findSessions({ cwd: agent.cwd, ...lookupWindow(agent.startedAt, new Date()), agent: agent.agent }), agent.startedAt);
      if (found === null) return;
      agent.sessionId = found.id;
      log(`run ${run.job} ${run.run}: its session is ${found.id}`);
      save();
      options.onChange();
    } catch (err) {
      log(`run ${run.job} ${run.run}: cannot look up its session — ${errorText(err)}`);
    }
  }

  /** Whether the agent of a run whose turn ended answered in its session, asked of the Agents app
   *  as the run is recorded: its transcript is whole once the agent has exited. */
  async function answerOf(run: ActiveRun, agent: AgentRun): Promise<TurnAnswer> {
    const api = options.agents();
    if (api === null || agent.sessionId === null) return "unknown";
    try {
      return (await api.lastMessage(agent.sessionId)) === null ? "none" : "answered";
    } catch (err) {
      log(`run ${run.job} ${run.run}: cannot ask whether the agent answered — ${errorText(err)}`);
      return "unknown";
    }
  }

  /** The agent runs going: follow their turns — after a restart too — make one whose agent has not
   *  started working wait for you, look up a session not known yet, and stop one that did not end
   *  after its exit command. */
  async function agentRuns(): Promise<void> {
    for (const run of active) {
      if (run.state !== "running" || run.agent === null || run.session === null) continue;
      follow(run, run.agent);
      waitIfNotStarted(run, run.agent, run.session, now().getTime());
      showStatus(run);
      await lookUp(run, run.agent);
      if (run.agent.exitSentAt === null || run.agent.workedOn) continue;
      const deadline = exitDeadlines.get(run.session);
      if (deadline === undefined) exitDeadlines.set(run.session, performance.now() + AGENT_EXIT_WAIT_MS);
      else if (performance.now() >= deadline) {
        exitDeadlines.set(run.session, Number.POSITIVE_INFINITY);
        log(`run ${run.job} ${run.run}: the agent did not end after ${run.agent.exit}${run.agent.background === "asked" ? ", its background-work question still up" : ""}; stopping its session`);
        try {
          await stopSession(run, run.session, "stopped");
        } catch (err) {
          log(`run ${run.job} ${run.run}: cannot stop — ${errorText(err)}`);
        }
      }
    }
  }

  /** Record every run whose session ended or is gone; forget ended run sessions no run claims. */
  async function collect(): Promise<void> {
    const byId = new Map(sessions.list().map((session) => [session.id, session]));
    for (const run of active.filter((candidate) => candidate.state === "running")) {
      const session = run.session === null ? undefined : byId.get(run.session);
      if (session !== undefined && session.info.exit === null) continue;
      // The keeper reports an end as soon as the program exits; its last output may still be on
      // its way into the log. A run is recorded once its end is `LOG_SETTLE_MS` old.
      const age = session?.info.exit == null ? null : Date.now() - session.info.exit.at;
      if (age !== null && age >= 0 && age < LOG_SETTLE_MS) continue;
      if (run.agent !== null) await lookUp(run, run.agent, true);
      if (run.agent?.waiting != null) {
        // A run that ended at a prompt: its record keeps how long it waited.
        run.agent.waitedMs += Math.max(0, now().getTime() - run.agent.waiting.since);
        run.agent.waiting = null;
      }
      const scriptEnd = endOf(session, run);
      const turnEnd = run.agent === null ? scriptEnd : agentEnd(scriptEnd, run.agent, session?.info.exit?.reason ?? null);
      const end = run.agent !== null && turnEnd.state === "done" ? answeredEnd(turnEnd, await answerOf(run, run.agent)) : turnEnd;
      const durationMs = session?.info.exit == null ? null : Math.max(0, session.info.exit.at - session.info.startedAt);
      const endedAt = durationMs !== null && run.startedAt !== null ? run.startedAt + durationMs : now().getTime();
      const output = run.log ?? session?.log ?? null;
      const lines = output === null ? [] : await lastLines(output, LAST_LINES, lastLinesEnd(end, run.agent));
      const result = run.kind === "git" ? options.gitResult(run.job, run.run) : null;
      const how = result === null ? { ...end, git: null, lastLines: lines } : gitRunEnd(end, await readGitResult(result), lines);
      log(`run ${run.job} ${run.run}: ${how.state}${how.exitCode === null ? "" : ` — exit ${how.exitCode}`}${how.reason === null ? "" : ` — ${how.reason}`}`);
      await record(ended(run, { ...how, startedAt: run.startedAt, endedAt, durationMs, log: output === null ? null : await keep(run, output) }));
      // The record holds the result now.
      if (result !== null) await rm(result, { force: true });
      if (run.session !== null) {
        options.turns.unwatch(run.session);
        exitDeadlines.delete(run.session);
        followedSince.delete(run.session);
        promptLines.delete(run.session);
        lookedUp.delete(run.session);
        stopping.delete(run.session);
      }
      if (session !== undefined) await forget(session.id);
    }
    for (const session of sessions.list()) {
      if (session.kind === "run" && session.info.exit !== null && !active.some((run) => run.session === session.id)) await forget(session.id);
    }
  }

  /** A finished run's output log moved to where it is kept, before its record is written; where a
   *  move that failed left it, said in the log. */
  async function keep(run: ActiveRun, output: string): Promise<string> {
    try {
      return (await options.keepLog(run.job, run.run)) ?? output;
    } catch (err) {
      log(`run ${run.job} ${run.run}: cannot keep its output log — ${errorText(err)}; it stays at ${output}`);
      return output;
    }
  }

  async function forget(id: string): Promise<void> {
    try {
      await sessions.forget(id);
    } catch (err) {
      log(`session ${id}: cannot forget — ${errorText(err)}`);
    }
  }

  /** A start is a login when the Mac's login session is another than the one last acted on
   *  (`login-session.ts`): a log-out and log-in, a Mac restart — whether or not the keeper outlived
   *  it. An update or a restart of the scheduler within one login is no login: no staged start, no
   *  login hooks. */
  function decideStart(): Promise<boolean> {
    startDecision ??= (async () => {
      const decision = decideLogin(await options.loginSession(), await options.logins.last(), sessions.startedKeeper());
      log(decision.line);
      if (decision.login) {
        stage = { settledAt: null };
        login = true;
      }
      actedOn = decision.record;
      return decision.login;
    })();
    return startDecision;
  }

  async function reconcile(): Promise<void> {
    if (!sessions.followed()) return;
    await decideStart();
    await collect();
    if (!caughtUp) {
      caughtUp = true;
      if (waitsAsked) tellWaits();
    }
    if (options.jobs().workspace === null) return;
    const at = now();
    if (at.getTime() < lookedAt) {
      // The clock was set back: a fresh start from here, with nothing due.
      lookedAt = at.getTime();
      held = new Map([...held].map(([job, since]) => [job, Math.min(since, lookedAt)]));
    }
    await settleOrphans();
    await agentRuns();
    if (login) {
      login = false;
      await fireHook(LOGIN);
    }
    if (actedOn !== null) {
      await options.logins.acted(actedOn);
      actedOn = null;
    }
    await look(at);
    await enforce(at.getTime());
    await advance();
  }

  /** A missed run waiting for the person whose job is gone, invalid or disabled waits no longer. */
  async function settleOrphans(): Promise<void> {
    for (const run of active.filter((candidate) => candidate.state === "missed-waiting")) {
      const found = runnable(run.job, run.kind);
      if (typeof found === "string") await miss(run, `skipped · ${found}`);
    }
  }

  /** Run now: the job's checks, then a run queued and started as far as the queue lets it. */
  async function runNowIn(ref: string): Promise<RunActionResult> {
    const snapshot = options.jobs();
    const id = jobIdOf(snapshot, ref);
    const entry = snapshot.jobs.find((candidate) => entryId(candidate) === id);
    if (entry === undefined) return { ok: false, reason: `no job "${ref}"` };
    if (!entry.valid) return { ok: false, reason: `the job "${entryId(entry)}" is invalid: ${entry.invalid.errors[0]?.problem ?? "see pomade-runner check"}` };
    const { job } = entry;
    if (job.kind === "service") return { ok: false, reason: `"${job.name}" is a service job; Run now runs scripts, git jobs, agent jobs and services` };
    if (!job.enabled) return { ok: false, reason: `"${job.name}" is disabled in its file; enable it first` };
    if (!sessions.followed()) return { ok: false, reason: "the keeper is not connected" };
    const going = active.filter((run) => run.job === job.id && run.state !== "missed-waiting");
    if (job.overlap === "skip" && going.length > 0) return { ok: false, reason: `"${job.name}" is running, and its overlap is skip`, going: going.some((run) => run.state === "running") ? "running" : "queued" };
    if (job.overlap === "queue" && going.some((run) => run.state === "queued")) return { ok: false, reason: `"${job.name}" has a run queued already`, going: "queued" };
    log(`job ${job.id}: Run now`);
    const run = await fire(job, "manual", now());
    await advance();
    if (active.includes(run)) return { ok: true, run };
    const ended = last.get(job.id);
    return { ok: false, reason: ended?.run === run.run && ended.reason !== null ? ended.reason : "the run did not start" };
  }

  /** Run the other N: the runs a caught-up run of job `id` stood for but itself, as a Run all whose
   *  first run is the second. */
  async function runOthers(id: string, ref: string, ranRun: string): Promise<MissedChoiceResult> {
    const latest = last.get(id) ?? null;
    const ran = latest?.run === ranRun ? latest : await history.find(id, ranRun);
    if (ran === null) return { ok: false, reason: `no run ${ranRun} of "${ref}"` };
    const others = otherMissedRuns(ran, latest, active);
    if (others === 0 || ran.missed === null) return { ok: false, reason: `run ${ranRun} of "${ref}" has no other missed runs to run — only the job's latest caught-up run that stood for more than one has` };
    const found = runnable(id, ran.kind);
    if (typeof found === "string") return { ok: false, reason: found };
    const run: ActiveRun = { ...newRun(found.job, "caught-up", now()), missed: ran.missed, series: { n: 2, of: ran.missed.count } };
    active.push(run);
    log(`run ${id} ${run.run}: Run the other ${others}`);
    save();
    options.onChange();
    await advance();
    return { ok: true, at: now().getTime(), runs: others };
  }

  const minutesOf = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

  return {
    async load() {
      const at = now().getTime();
      const loaded = await store.load();
      active = loaded.active;
      last = new Map(Object.entries(loaded.last));
      lookedAt = loaded.lookedAt ?? at;
      held = new Map(Object.entries(loaded.held));
      guard = createLoopGuard(loaded.guard);
      switchState = await options.switchStore.load();
      for (const run of active) recovered.add(key(run.job, run.run));
      if (loaded.lookedAt !== null && at - loaded.lookedAt > WAKE_GAP_MS) log(`runs: last alive ${new Date(loaded.lookedAt).toISOString()}; what was missed since goes to its policy`);
      if (switchState.position !== "running") log(`switch: ${SWITCH_WORDS[switchState.position]}`);
    },

    tick() {
      const at = now().getTime();
      if (tickedAt !== null && at - tickedAt > WAKE_GAP_MS) {
        log(`wake: ${durationWords(at - tickedAt)} since the previous tick; caught-up and hook runs wait for the warm-up`);
        stage = { settledAt: null };
      }
      tickedAt = at;
      if (tickQueued) return Promise.resolve();
      tickQueued = true;
      return inLane(async () => {
        tickQueued = false;
        await reconcile();
      });
    },

    runNow: (ref) => inLane(() => runNowIn(ref)),

    hook: (firing) =>
      inLane(async () => {
        await fireHook(firing);
        if (sessions.followed() && options.jobs().workspace !== null) await advance();
      }),

    move: (ids, work) =>
      inLane(async () => {
        if (!(await work())) return;
        const to = (job: string): string => ids.get(job) ?? job;
        for (const [from, next] of ids) movedTo.set(from, next);
        active = active.map((run) => (run.state === "running" ? run : { ...run, job: to(run.job) }));
        last = new Map([...last].map(([job, record]) => [to(job), record]));
        held = new Map([...held].map(([job, since]) => [to(job), since]));
        const kept = guard.records(now().getTime());
        guard = createLoopGuard({
          fired: Object.fromEntries(Object.entries(kept.fired).map(([job, at]) => [to(job), at])),
          paused: Object.fromEntries(Object.entries(kept.paused).map(([job, pause]) => [to(job), pause])),
        });
        save();
        options.onChange();
      }),

    resume: (ref) =>
      inLane(async (): Promise<ResumeResult> => {
        const id = jobIdOf(options.jobs(), ref) ?? ref;
        const pause = guard.paused().get(id);
        if (pause === undefined || !guard.resume(id)) return { ok: false, reason: `"${ref}" is not paused` };
        log(`job ${id}: Resume — hooks and chains fire it again`);
        save();
        options.onChange();
        return { ok: true, job: id, name: pause.name };
      }),

    missed: (ref, choice) =>
      inLane(async (): Promise<MissedChoiceResult> => {
        const id = jobIdOf(options.jobs(), ref) ?? ref;
        const waiting = active.find((run) => run.job === id && run.state === "missed-waiting");
        if (choice.kind === "run-others") return runOthers(id, ref, choice.run);
        if (waiting === undefined) {
          // Run all with no missed run waiting: the other runs of the job's latest, caught-up run.
          const latest = last.get(id);
          if (choice.kind === "run-all" && latest !== undefined && otherMissedRuns(latest, latest, active) > 0) return runOthers(id, ref, latest.run);
          return { ok: false, reason: `no missed run of "${ref}" waits for you` };
        }
        switch (choice.kind) {
          case "skip":
            log(`run ${waiting.job} ${waiting.run}: Skip`);
            await miss(waiting, "skipped by you");
            return { ok: true, at: null, runs: 0 };
          case "run-all": {
            const found = runnable(waiting.job, waiting.kind);
            if (typeof found === "string") return { ok: false, reason: found };
            const count = missedOf(waiting).count;
            Object.assign(waiting, { state: "queued", trigger: "caught-up", runAt: null, deadline: null, series: count > 1 ? { n: 1, of: count } : null });
            log(`run ${waiting.job} ${waiting.run}: Run all ${count}`);
            save();
            options.onChange();
            await advance();
            return { ok: true, at: now().getTime(), runs: count };
          }
          case "run-at": {
            const parsed = parseRunAt(choice.at, now());
            if (!parsed.ok) return parsed;
            Object.assign(waiting, { state: "queued", trigger: "caught-up", runAt: parsed.at, deadline: null });
            log(`run ${waiting.job} ${waiting.run}: Run at ${dayTime(parsed.at)}`);
            save();
            options.onChange();
            await advance();
            return { ok: true, at: parsed.at, runs: 1 };
          }
          case "run-now": {
            log(`run ${waiting.job} ${waiting.run}: Run now`);
            active = active.filter((run) => run !== waiting);
            const result = await runNowIn(waiting.job);
            if (result.ok) return { ok: true, at: now().getTime(), runs: 1 };
            active.push(waiting);
            save();
            options.onChange();
            return { ok: false, reason: result.reason };
          }
        }
      }),

    stop: (job, run) =>
      inLane(async (): Promise<RunStopResult> => {
        const going = active.find((candidate) => candidate.job === job && candidate.run === run && candidate.state === "running");
        if (going?.session == null) return { ok: false, reason: `run ${run} of "${job}" is not running` };
        log(`run ${job} ${run}: Stop`);
        try {
          await stopSession(going, going.session, "stopped-by-you");
        } catch (err) {
          return { ok: false, reason: errorText(err) };
        }
        return { ok: true };
      }),

    tellWaits,

    dismissWarning(job, run) {
      const warned = active.find((candidate) => candidate.job === job && candidate.run === run && candidate.warnedAt !== null && !candidate.warningDismissed);
      if (warned === undefined) return false;
      warned.warningDismissed = true;
      log(`run ${job} ${run}: long-run warning dismissed`);
      save();
      options.onChange();
      return true;
    },

    switch: () => switchState,

    heldRuns,

    heldRows,

    startIsLogin: decideStart,

    setSwitch: (position) =>
      inLane(async () => {
        const previous = switchState.position;
        if (position === previous) return switchState;
        const at = now().getTime();
        switchState = { position, since: at };
        options.switchStore.save(switchState);
        await options.switchStore.flush();
        log(`switch: ${SWITCH_WORDS[position]}`);
        for (const run of active.filter((candidate) => candidate.state === "queued" && (candidate.runAt === null || candidate.runAt <= at))) {
          // A run of a Run all is the person's decision already: it waits on, and goes on.
          if (!holds(previous, run) || holds(position, run) || run.series !== null) continue;
          if (run.trigger !== "caught-up" && at - (run.runAt ?? run.dueAt) <= ON_TIME_MS) continue;
          const job = runJobOf(run.job);
          if (job === null || job.trigger.kind !== "schedule") continue;
          const decision = decideMissed({ missed: job.missed, worthUntil: job.worthUntil, schedule: job.trigger.schedule }, missedOf(run), new Date(at));
          log(`run ${run.job} ${run.run}: held by the switch — ${decisionWords(decision)}`);
          await applyMissed(job, decision, run);
        }
        save();
        options.onChange();
        await advance();
        return switchState;
      }),

    active: () => [...active],

    needsYou() {
      const runs = active.flatMap((run): NeedsYouItem[] => {
        const base = { job: run.job, name: run.name, project: run.project, run: run.run };
        if (run.state === "missed-waiting") return [{ id: missedId(run.job), kind: "missed", ...base, at: run.dueAt, missed: run.missed, detail: missedRunsWords(run.missed) ?? `missed ${dayTime(run.dueAt)}` }];
        const wait = run.state === "running" ? (run.agent?.waiting ?? null) : null;
        const waiting: NeedsYouItem[] = wait === null ? [] : [{ id: waitingId(run), kind: "waiting", ...base, prompt: wait.prompt, at: wait.since, detail: WAIT_WORDS[wait.prompt] }];
        if (run.state !== "running" || run.warnedAt === null || run.warningDismissed || run.startedAt === null) return waiting;
        const words = durationWords(minutesOf(run.warnedAt - run.startedAt));
        return [...waiting, { id: longRunId(run), kind: "long-run", ...base, at: run.warnedAt, startedAt: run.startedAt, detail: `running ${words} — still expected?` }];
      });
      // A paused job's item shows while its file is there; the pause itself lasts until Resume.
      const present = new Set(options.jobs().jobs.map(entryId));
      const paused = [...guard.paused()].flatMap(([job, pause]): NeedsYouItem[] =>
        present.has(job) ? [{ id: loopPausedId(job), kind: "loop-paused", job, name: pause.name, project: pause.project, at: pause.at, detail: LOOP_WORDS }] : [],
      );
      return [...runs, ...paused];
    },

    nextUp() {
      const at = now();
      const held = (run: { trigger: RunTrigger; lowPriority: boolean }): boolean => holds(switchState.position, run);
      const next: NextRun[] = [];
      for (const job of scheduledRuns(options.jobs())) {
        if (job.trigger.kind !== "schedule") continue;
        // A job's own next runs, as many as could make the list.
        let when = nextOccurrence(job.trigger.schedule, at);
        for (let count = 0; when !== null && count < NEXT_UP_RUNS; count++) {
          next.push({ job: job.id, name: job.name, project: job.project, at: when.getTime(), held: held({ trigger: "scheduled", lowPriority: job.lowPriority }) });
          when = nextOccurrence(job.trigger.schedule, when);
        }
      }
      for (const run of active) if (run.state === "queued" && run.runAt !== null && run.runAt > at.getTime()) next.push({ job: run.job, name: run.name, project: run.project, at: run.runAt, held: held(run) });
      return next.sort((a, b) => a.at - b.at || a.job.localeCompare(b.job)).slice(0, NEXT_UP_RUNS);
    },

    jobRuns() {
      const at = now();
      return options.jobs().jobs.flatMap((entry): JobRuns[] => {
        if (!entry.valid || entry.job.kind === "service") return [];
        const { job } = entry;
        const ahead = job.trigger.kind === "schedule" ? nextOccurrence(job.trigger.schedule, at) : null;
        const next = job.enabled ? ahead : null;
        const isHeld = job.enabled && job.trigger.kind === "schedule" && holds(switchState.position, { trigger: "scheduled", lowPriority: job.lowPriority });
        return [{ job: job.id, next: next?.getTime() ?? null, finished: job.trigger.kind === "schedule" && ahead === null, last: last.get(job.id) ?? null, held: isHeld }];
      });
    },

    async find(job, run) {
      const going = active.find((candidate) => candidate.job === job && candidate.run === run);
      if (going !== undefined) return going;
      const latest = last.get(job);
      if (latest?.run === run) return latest;
      return history.find(job, run);
    },

    logsInUse() {
      return new Set(active.flatMap((run) => [...(run.log === null ? [] : [run.log]), ...(run.kind === "git" && run.state === "running" ? [options.gitResult(run.job, run.run)] : [])]));
    },

    async close() {
      closed = true;
      while (acting.size > 0) await Promise.all(acting);
      await lane;
      save();
      await store.flush();
      await options.switchStore.flush();
    },
  };
}

/** The ids of the runs' Needs-you items. */
const missedId = (job: string): string => `missed:${job}`;
const waitingId = (run: { job: string; run: string }): string => `waiting:${run.job}:${run.run}`;
const longRunId = (run: { job: string; run: string }): string => `long-run:${run.job}:${run.run}`;
const loopPausedId = (job: string): string => `loop-paused:${job}`;

/** Six hex digits turned into six others: the id of the record that drops the rest of a Run all,
 *  made from the id of the run it follows. */
const flipHex = (hex: string): string => [...hex].map((digit) => (15 - Number.parseInt(digit, 16)).toString(16)).join("");

/** A missed-run decision in words, for the log. */
function decisionWords(decision: MissedDecision): string {
  switch (decision.action) {
    case "catch-up":
      return decision.deadline === null ? "one caught-up run" : `one caught-up run, worth it until ${dayTime(decision.deadline)}`;
    case "record":
      return `missed · ${decision.reason}`;
    case "wait":
      return "waits for you";
  }
}
