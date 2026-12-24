// Agent runs on the run lifecycle's stand-ins (`runs-fixture.ts`): the launch — the roster, the mode,
// the launch spec's line in the user's interactive login shell in the job's folder — the turn
// followed and the exit typed, every way such a run ends, the session looked up when the provider
// cannot pre-assign it, why one cannot start, and the run events as `pomade-agents` reads them
// (`../pomade-agents/docs/CONTRACTS.md` "Subscribed events").

process.env.TZ = "Europe/Madrid";

import { appendFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { NoticeParams } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentsError } from "../integrations/agents";
import type { RunFinishedPayload, RunStartedPayload, RunWaitingPayload } from "../integrations/runner-api";
import { checkJobs } from "../jobs/check";
import type { JobsSnapshot } from "../jobs/model";
import { recordsFolderOf, runsRecordPath, stateFolderOf } from "../locations";
import { AGENT_EXIT_WAIT_MS, agentArgv, agentEnd, answeredEnd, lastLinesEnd, lookupWindow, NOT_STARTED_MS, notStartedMs, pickSession } from "./agent-runs";
import { createHistory, keepOutputLog } from "./history";
import { parseRunRecord, type ActiveRun, type AgentRun, type RunRecord } from "./model";
import { runFinishedPayload, runStartedPayload, runWaitingPayload } from "./run-events";
import { createRuns, fileRunsStore, type Runs } from "./runs";
import { FakeAgents, FakeLogins, FakePomade, FakeSessions, FakeTurns, memoryStore, memorySwitch, script } from "./runs-fixture";
import { DEFAULT_SETTINGS, type Settings } from "./settings";

const agentFile = (extra = "", body = "Write my morning summary."): string => `---\nkind: agent\nname: Morning summary\nfolder: Projects/x\nagent: claude\n${extra}schedule:\n  daily: { at: 7:00 }\n---\n${body}\n`;

/** A waiting run's notice action: it opens the run's terminal tab, in its job's project. */
const opensTab = (session: string): NoticeParams["action"] => ({ kind: "openAttached", session: { app: "pomade-runner", session }, title: "Morning summary", projectId: "__workspace__" });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Every rule `pomade-agents` reads an agent run's events by; the problems, empty when it passes. */
function contractProblems(started: RunStartedPayload, finished: RunFinishedPayload): string[] {
  const problems: string[] = [];
  const nonEmpty = (name: string, value: unknown): void => {
    if (typeof value !== "string" || value === "") problems.push(`${name} is not a non-empty string`);
  };
  for (const payload of [started, finished]) {
    nonEmpty("job", payload.job);
    nonEmpty("name", payload.name);
    nonEmpty("run", payload.run);
    nonEmpty("agent", payload.agent);
    nonEmpty("mode", payload.mode);
    if (payload.kind !== "agent") problems.push("kind is not agent");
    if (typeof payload.folder !== "string") problems.push("folder is not a string");
    if (payload.project !== null && (typeof payload.project !== "string" || payload.project === "")) problems.push("project is neither null nor non-empty");
    if (typeof payload.trigger !== "string") problems.push("trigger is not a string");
    if (payload.sessionId !== null && (typeof payload.sessionId !== "string" || payload.sessionId === "")) problems.push("sessionId is neither null nor non-empty");
    if (typeof payload.cwd !== "string" || !payload.cwd.startsWith("/")) problems.push("cwd is not absolute");
    if (payload.startedByRunner !== true) problems.push("startedByRunner is not true");
    if (typeof payload.terminal !== "string" || !/^run:[A-Za-z0-9._-]+:\d{8}-\d{6}-[0-9a-f]{6}$/.test(payload.terminal)) problems.push("terminal is not a run's keeper session id");
    if (typeof payload.startedAt !== "string" || !ISO_WITH_ZONE.test(payload.startedAt)) problems.push("startedAt is not ISO 8601 with a zone");
  }
  if (finished.job !== started.job || finished.run !== started.run) problems.push("run.finished names another run");
  for (const [key, value] of Object.entries(started)) {
    if (key !== "sessionId" && JSON.stringify((finished as unknown as Record<string, unknown>)[key]) !== JSON.stringify(value)) problems.push(`run.finished does not repeat ${key}`);
  }
  nonEmpty("result", finished.result);
  if (finished.exitCode !== null && !Number.isInteger(finished.exitCode)) problems.push("exitCode is not an integer");
  return problems;
}

describe("agent runs", () => {
  let dir: string;
  let workspace: string;
  let now: Date;
  let files: Record<string, string>;
  let snapshot: JobsSnapshot;
  let sessions: FakeSessions;
  let logins: FakeLogins;
  let turns: FakeTurns;
  let agents: FakeAgents;
  let connected: boolean;
  let pomade: FakePomade;
  let started: ActiveRun[];
  /** The runs whose tab Runner opened in Pomade: job and run state when it did. */
  let tabs: [string, string][];
  let finished: RunRecord[];
  /** The `run.waiting` payloads, in order. */
  let waits: RunWaitingPayload[];
  let lines: string[];
  let runs: Runs;
  let store: ReturnType<typeof memoryStore>;
  let notices: NoticeParams[];
  let settings: Settings;

  function load(): void {
    snapshot = checkJobs(
      Object.entries(files).map(([path, text]) => ({ path, text })),
      { workspace, projects: [] },
    );
  }

  async function open(): Promise<void> {
    runs = createRuns({
      sessions,
      jobs: () => snapshot,
      settings: () => settings,
      servicesSettled: () => true,
      loginSession: logins.current,
      logins,
      clock: { now: () => now },
      log: (line) => lines.push(line),
      history: createHistory(recordsFolderOf(dir), stateFolderOf(dir), () => undefined),
      store,
      switchStore: memorySwitch(),
      post: (notice) => notices.push(notice),
      projectPath: () => null,
      agents: () => (connected ? agents : null),
      pomade,
      openRunTab: (run) => tabs.push([run.job, run.state]),
      turns,
      shell: "/bin/zsh",
      pomadeGit: join(dir, "bin", "pomade-git"),
      gitResult: (job, run) => join(dir, "output", job, `${run}.json`),
      keepLog: (job, run) => keepOutputLog(recordsFolderOf(dir), stateFolderOf(dir), job, run),
      serviceAction: () => Promise.reject(new Error("no services here")),
      onStarted: (run) => started.push(structuredClone(run)),
      onWaiting: (run) => waits.push(runWaitingPayload(run)),
      onFinished: (record) => finished.push(record),
      onChange: () => undefined,
    });
    await runs.load();
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pra-"));
    workspace = join(dir, "ws");
    await mkdir(join(workspace, "Projects/x"), { recursive: true });
    now = new Date("2026-11-18T12:00:00");
    files = { "summary.md": agentFile() };
    load();
    sessions = new FakeSessions(() => now.getTime(), dir);
    logins = new FakeLogins();
    turns = new FakeTurns();
    store = memoryStore();
    agents = new FakeAgents();
    agents.agents = [
      { id: "claude", name: "Claude", command: "claude", provider: "claude", modes: [{ id: "normal", name: "Normal", args: [] }, { id: "full-autonomy", name: "Full autonomy", args: ["--dangerously-skip-permissions"] }] },
      { id: "claude-pm", name: "claude-pm", command: "claude-pm", provider: "claude", modes: [{ id: "normal", name: "Normal", args: [] }] },
      { id: "codex", name: "Codex", command: "codex", provider: "codex" },
    ];
    connected = true;
    pomade = new FakePomade();
    started = [];
    tabs = [];
    finished = [];
    waits = [];
    lines = [];
    notices = [];
    settings = DEFAULT_SETTINGS;
    await open();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await runs.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function runNow(): Promise<ActiveRun> {
    const result = await runs.runNow("summary");
    if (!result.ok || !("run" in result)) throw new Error(`not started: ${JSON.stringify(result)}`);
    return result.run;
  }

  it("launches the launch spec's line in the user's interactive login shell, in the job's folder, with a session id Runner made", async () => {
    const run = await runNow();
    expect(agents.launches).toEqual([{ agent: "claude", mode: "normal", sessionId: expect.stringMatching(UUID) as string, prompt: "Write my morning summary." }]);
    const sessionId = agents.launches[0]?.sessionId ?? "";
    const spawn = sessions.spawned[0];
    const cwd = await realpath(join(workspace, "Projects/x"));
    const line = `claude '--session-id' '${sessionId}' 'Write my morning summary.'`;
    expect(spawn?.command).toMatchObject({ title: "Morning summary", argv: ["/bin/zsh", "-l", "-i", "-c", line], cwd, background: true });
    expect(run.agent).toEqual({ agent: "claude", name: "Claude", provider: "claude", mode: "normal", modeName: "Normal", sessionId, cwd, startedAt: new Date(now).toISOString(), exit: "/exit", exitSentAt: null, exitLogBytes: null, worked: true, waiting: null, waitedMs: 0, background: null, answered: [], workedOn: false });
    expect(turns.watched()).toEqual([run.session]);
  });

  it("types the exit command once the turn is done; the agent's exit is done, with its session on run.finished", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toHaveLength(1);
    sessions.end(session, "exited", 0);
    await runs.tick();
    const record = finished[0];
    expect(record).toMatchObject({ state: "done", reason: null, exitCode: 0, agent: { agent: "claude", sessionId: run.agent?.sessionId, exitSentAt: now.getTime() } });
    expect(turns.watched()).toEqual([]);
    if (record === undefined || started[0] === undefined) throw new Error("no run");
    expect(contractProblems(runStartedPayload(started[0]), runFinishedPayload(record))).toEqual([]);
  });

  it("types the exit command in the step that hears of the turn's end, the log's size read with it: nothing awaited in between, the agent's screen has not moved on", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    const log = sessions.sessions.get(session)?.log ?? "";
    await mkdir(dirname(log), { recursive: true });
    await writeFile(log, "● Done.\n❯ \n");
    turns.done(session);
    // The lane's own steps, and no I/O: a read of the disk would take a turn of the event loop.
    for (let step = 0; step < 5; step++) await Promise.resolve();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
    expect(runs.active()[0]?.agent?.exitLogBytes).toBe(Buffer.byteLength("● Done.\n❯ \n"));
  });

  it("an agent run's run.started and run.finished name its keeper session as the terminal; a script run's events carry none", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    expect(session).toMatch(/^run:summary:/);
    const [event] = started;
    if (event === undefined) throw new Error("no run.started");
    expect(runStartedPayload(event).terminal).toBe(session);
    sessions.end(session, "exited", 0);
    await runs.tick();
    const record = finished[0];
    if (record === undefined) throw new Error("no run.finished");
    expect(runFinishedPayload(record).terminal).toBe(session);
    expect(runStartedPayload({ ...event, kind: "script", agent: null })).not.toHaveProperty("terminal");
  });

  it("fails a run whose turn ended without an answer: the agent still gets its exit command, its last lines keep its screen as the turn ended", async () => {
    agents.message = null;
    const run = await runNow();
    const session = run.session ?? "";
    const log = sessions.sessions.get(session)?.log ?? "";
    await mkdir(dirname(log), { recursive: true });
    const screen = "● Write the digest.\n  ⎿  API Error: Not logged in · Please run /login\n────\n❯ \n────\n";
    await writeFile(log, screen);
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
    expect(runs.active()[0]?.agent?.exitLogBytes).toBe(Buffer.byteLength(screen));
    expect(agents.asked).toEqual([]);
    // Its goodbye to the exit command, as Claude Code leaves it once its screen is gone.
    await appendFile(log, "> /exit\nBye.\n  ⏵⏵ bypass permissions on\n\nResume this session with:\nclaude --resume s1\n");
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(agents.asked).toEqual([run.agent?.sessionId]);
    const record = finished[0];
    expect(record).toMatchObject({ state: "failed", reason: "the agent's turn ended without an answer", exitCode: 0 });
    expect(record?.lastLines).toEqual(["● Write the digest.", "  ⎿  API Error: Not logged in · Please run /login", "────", "❯ ", "────"]);
    if (record === undefined) throw new Error("no run");
    expect(runFinishedPayload(record)).toMatchObject({ result: "failed" });
  });

  it("records a turn as done when the Agents app cannot say whether the agent answered: not answering, Pomade gone, no session id", async () => {
    agents.message = null;
    const turnDone = async (): Promise<void> => {
      const run = await runNow();
      turns.done(run.session ?? "");
      await runs.tick();
      sessions.end(run.session ?? "", "exited", 0);
    };
    await turnDone();
    agents.fail = new AgentsError("absent", "the Agents app (pomade-agents) is not answering");
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "done", reason: null });
    expect(lines).toContainEqual(expect.stringContaining("cannot ask whether the agent answered — the Agents app (pomade-agents) is not answering"));
    agents.fail = null;
    await turnDone();
    connected = false;
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "done", reason: null });
    connected = true;
    files = { "summary.md": agentFile().replace("agent: claude", "agent: codex") };
    load();
    agents.preassigns = false;
    const asked = agents.asked.length;
    await turnDone();
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "done", reason: null, agent: { sessionId: null } });
    expect(agents.asked).toHaveLength(asked);
    expect(finished).toHaveLength(3);
  });

  it("asks nothing of a run that did not end on its exit command", async () => {
    agents.message = null;
    const run = await runNow();
    sessions.end(run.session ?? "", "exited", 0);
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "failed", reason: "the agent exited before its turn was done" });
    expect(agents.asked).toEqual([]);
  });

  it("reads an exit before the turn was done, or a crash after the exit command, as failed", async () => {
    let run = await runNow();
    sessions.end(run.session ?? "", "exited", 0);
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "failed", reason: "the agent exited before its turn was done", exitCode: 0 });
    run = await runNow();
    turns.done(run.session ?? "");
    await runs.tick();
    sessions.end(run.session ?? "", "crashed", 3);
    await runs.tick();
    expect(finished.at(-1)).toMatchObject({ state: "failed", reason: null, exitCode: 3 });
  });

  it("stops an agent that did not end after its exit command: the run is done, its turn was", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const run = await runNow();
    turns.done(run.session ?? "");
    await runs.tick();
    clock += AGENT_EXIT_WAIT_MS - 1;
    await runs.tick();
    expect(sessions.stops).toEqual([]);
    clock += 1;
    await runs.tick();
    expect(sessions.stops).toEqual([{ id: run.session, reason: "stopped" }]);
    await runs.tick();
    expect(sessions.stops).toHaveLength(1);
    sessions.end(run.session ?? "", "stopped", null, 2000, "SIGTERM");
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "done", reason: null });
  });

  it("looks up a session the provider could not pre-assign, by its folder and start time, and puts it on run.finished", async () => {
    files = { "summary.md": agentFile("mode: full-autonomy\n").replace("agent: claude", "agent: codex") };
    load();
    agents.preassigns = false;
    const run = await runNow();
    expect(run.agent).toMatchObject({ sessionId: null, provider: "codex", mode: "full-autonomy", modeName: "Full autonomy" });
    expect(sessions.spawned[0]?.command.argv?.at(-1)).toBe("codex '--dangerously-bypass-approvals-and-sandbox' 'Write my morning summary.'");
    const cwd = run.agent?.cwd ?? "";
    agents.found = [
      { id: "other", provider: "codex", agent: "codex", cwd, startedAt: new Date(now.getTime() - 8_000).toISOString(), lastActiveAt: now.toISOString() },
      { id: "019a-ours", provider: "codex", agent: "codex", cwd, startedAt: new Date(now.getTime() + 400).toISOString(), lastActiveAt: now.toISOString() },
    ];
    turns.done(run.session ?? "");
    await runs.tick();
    expect(runs.active()[0]?.agent?.sessionId).toBe("019a-ours");
    sessions.end(run.session ?? "", "exited", 0);
    await runs.tick();
    const record = finished[0];
    if (record === undefined || started[0] === undefined) throw new Error("no run");
    expect(runStartedPayload(started[0]).sessionId).toBeNull();
    expect(runFinishedPayload(record)).toMatchObject({ sessionId: "019a-ours", result: "done", agent: "codex", mode: "full-autonomy", cwd, startedByRunner: true });
    expect(contractProblems(runStartedPayload(started[0]), runFinishedPayload(record))).toEqual([]);
  });

  it("does not start without Pomade, without the Agents app, without the agent or its mode, or without its folder — and says why", async () => {
    const reason = async (): Promise<string> => {
      const result = await runs.runNow("summary");
      return result.ok ? "started" : result.reason;
    };
    connected = false;
    expect(await reason()).toBe("cannot start — Runner is not connected to Pomade, and an agent run needs it");
    connected = true;
    agents.fail = new AgentsError("absent", "the Agents app (pomade-agents) is not running");
    expect(await reason()).toBe("cannot start — the Agents app (pomade-agents) is not running");
    agents.fail = null;
    files = { "summary.md": agentFile().replace("agent: claude", "agent: claude-editor") };
    load();
    expect(await reason()).toBe('cannot start — the Agents app has no agent "claude-editor"');
    files = { "summary.md": agentFile("mode: full-autonomy\n").replace("agent: claude", "agent: claude-pm") };
    load();
    expect(await reason()).toBe("cannot start — claude-pm has no Full autonomy mode");
    files = { "summary.md": agentFile().replace("folder: Projects/x", "folder: Projects/gone") };
    load();
    expect(await reason()).toBe("cannot start — its folder Projects/gone does not exist");
    expect(finished.map((record) => [record.state, record.startedAt])).toEqual(Array.from({ length: 5 }, () => ["failed", null]));
    expect(sessions.spawned).toEqual([]);
  });

  const minutes = (n: number): void => {
    now = new Date(now.getTime() + n * 60_000);
  };

  /** Let an opening that was settled reach the lane, and the lane run it. */
  async function settled(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await runs.tick();
  }

  describe("Pomade opened for a run", () => {
    beforeEach(async () => {
      await mkdir(join(workspace, "Projects/x"), { recursive: true });
      files = {
        "summary.md": agentFile(),
        "inbox.md": agentFile().replace("name: Morning summary", "name: Tidy drafts").replace("at: 7:00", "at: 7:01"),
        "backup.md": script("Backup", "schedule:\n  daily: { at: 7:00 }\n").replace("folder: Projects/x", "folder: ."),
      };
      load();
      pomade.isUp = false;
      now = new Date("2026-11-18T06:59:30");
      await runs.tick();
    });

    const kinds = (): string[] => sessions.spawned.map((spawn) => spawn.owner.job);

    it("an agent run due while Pomade is not up waits while Runner opens it; one due meanwhile waits for the same opening; up, they start in their order — a script never waits", async () => {
      minutes(1);
      await runs.tick();
      expect(pomade.opened).toBe(1);
      expect(kinds()).toEqual(["backup"]);
      expect(runs.active().find((run) => run.job === "summary")).toMatchObject({ state: "queued", waits: { kind: "pomade" } });
      expect(lines).toContainEqual(expect.stringMatching(/^run summary \S+: queued · opening Pomade$/));
      minutes(1);
      await runs.tick();
      expect(pomade.opened).toBe(1);
      expect(runs.active().filter((run) => run.kind === "agent").map((run) => [run.job, run.state, run.waits?.kind])).toEqual([
        ["summary", "queued", "pomade"],
        ["inbox", "queued", "pomade"],
      ]);
      expect(finished).toEqual([]);
      pomade.settle(null);
      await settled();
      // The script and the first agent run take the two low-priority slots; the second agent run is
      // next, first come first served.
      expect(kinds()).toEqual(["backup", "summary"]);
      expect(runs.active().find((run) => run.job === "inbox")).toMatchObject({ state: "queued", waits: { kind: "slot", ahead: 1 } });
      sessions.end(sessions.list().find((session) => session.job === "backup")?.id ?? "", "exited", 0);
      await runs.tick();
      expect(kinds()).toEqual(["backup", "summary", "inbox"]);
      expect(pomade.opened).toBe(1);
      // Only the run that made Runner open Pomade has its tab opened, once it runs.
      expect(tabs).toEqual([["summary", "running"]]);
    });

    it("the run that opened Pomade has its tab opened once it starts, also when a pass of the queue starts it before the opening's end reaches the lane", async () => {
      minutes(1);
      await runs.tick();
      const settle = pomade.upBeforeSettled();
      // A tick that sees Pomade up starts the run before the opening's end is told.
      await runs.tick();
      expect(kinds()).toEqual(["backup", "summary"]);
      expect(tabs).toEqual([]);
      settle();
      await settled();
      expect(tabs).toEqual([["summary", "running"]]);
    });

    it("a run the opening found Pomade running for, a run while Pomade is up and a run whose opening failed open no tab", async () => {
      minutes(1);
      await runs.tick();
      pomade.settle(null, false);
      await settled();
      expect(kinds()).toEqual(["backup", "summary"]);
      minutes(1);
      await runs.tick();
      expect(kinds()).toEqual(["backup", "summary"]);
      sessions.end(sessions.list().find((session) => session.job === "backup")?.id ?? "", "exited", 0);
      await runs.tick();
      expect(kinds()).toEqual(["backup", "summary", "inbox"]);
      expect(tabs).toEqual([]);
    });

    it("an opening that fails opens no tab, and the next opening's first run is the one whose tab opens", async () => {
      minutes(1);
      await runs.tick();
      pomade.settle("Pomade could not be opened: Pomade did not become ready in time");
      await settled();
      minutes(1);
      await runs.tick();
      expect(pomade.opened).toBe(2);
      pomade.settle(null);
      await settled();
      expect(kinds()).toEqual(["backup", "inbox"]);
      expect(tabs).toEqual([["inbox", "running"]]);
    });

    it("Run now of an agent job while Pomade is not up queues it behind the opening", async () => {
      const result = await runs.runNow("summary");
      expect(result).toMatchObject({ ok: true, run: { state: "queued", waits: { kind: "pomade" } } });
      expect(pomade.opened).toBe(1);
      pomade.settle(null);
      await settled();
      expect(kinds()).toEqual(["summary"]);
    });

    it("an opening that fails fails every run waiting for it with why; the next one due opens Pomade again", async () => {
      minutes(2);
      await runs.tick();
      expect(pomade.opened).toBe(1);
      pomade.settle("Pomade could not be opened: Pomade did not become ready in time");
      await settled();
      expect(finished.filter((record) => record.kind === "agent").map((record) => [record.job, record.state, record.reason, record.startedAt]).sort()).toEqual([
        ["inbox", "failed", "cannot start — Pomade could not be opened: Pomade did not become ready in time", null],
        ["summary", "failed", "cannot start — Pomade could not be opened: Pomade did not become ready in time", null],
      ]);
      expect(runs.active().filter((run) => run.kind === "agent")).toEqual([]);
      expect(kinds()).toEqual(["backup"]);
      await runs.runNow("summary");
      expect(pomade.opened).toBe(2);
    });

    it("a scheduler restarted while a run waits for Pomade opens it again, and the run starts once it is up", async () => {
      minutes(1);
      await runs.tick();
      await runs.close();
      pomade = new FakePomade();
      pomade.isUp = false;
      await open();
      await runs.tick();
      expect(runs.active().find((run) => run.job === "summary")).toMatchObject({ state: "queued", waits: { kind: "pomade" } });
      expect(pomade.opened).toBe(1);
      pomade.settle(null);
      await settled();
      expect(kinds()).toEqual(["backup", "summary"]);
      expect(tabs).toEqual([["summary", "running"]]);
    });
  });

  describe("the keeper's reach to the keychain", () => {
    const LOST = { status: "unreachable", detail: "exit 50" } as const;

    it("a healthy keeper: one check, no replacement, the run starts; script and git runs are not checked", async () => {
      files = { ...files, "backup.md": script("Backup").replace("folder: Projects/x", "folder: .") };
      load();
      await runs.runNow("backup");
      expect(sessions.checks).toEqual([]);
      await runNow();
      expect(sessions.checks).toEqual([1]);
      expect(sessions.replaced).toEqual([]);
      expect(sessions.spawned.map((spawn) => spawn.owner.job)).toEqual(["backup", "summary"]);
    });

    it("a keeper that fails the check with nothing going is replaced, checked again, and the run starts", async () => {
      sessions.keychain.push(LOST);
      const run = await runNow();
      expect(sessions.replaced).toEqual(["it cannot reach the macOS keychain"]);
      expect(sessions.checks).toEqual([1, 2]);
      expect(run.state).toBe("running");
      expect(sessions.spawned.map((spawn) => spawn.owner.job)).toEqual(["summary"]);
    });

    it("with a run going, the agent run waits queued for a fresh keeper; once the run ends the keeper is replaced and it starts", async () => {
      files = { ...files, "backup.md": script("Backup").replace("folder: Projects/x", "folder: .") };
      load();
      await runs.runNow("backup");
      sessions.keychain.push(LOST);
      const result = await runs.runNow("summary");
      expect(result).toMatchObject({ ok: true, run: { state: "queued", waits: { kind: "keeper" } } });
      expect(lines).toContainEqual(expect.stringMatching(/^run summary \S+: queued · a fresh keeper, after the runs going$/));
      expect(sessions.replaced).toEqual([]);
      // Ticks while the run goes check nothing more.
      await runs.tick();
      expect(sessions.checks).toEqual([1]);
      expect(runs.active().find((run) => run.job === "summary")).toMatchObject({ state: "queued", waits: { kind: "keeper" } });

      sessions.keychain.push(LOST);
      sessions.end(sessions.latest("backup"), "exited", 0);
      await runs.tick();
      expect(sessions.replaced).toEqual(["it cannot reach the macOS keychain"]);
      expect(sessions.checks).toEqual([1, 1, 2]);
      expect(runs.active().find((run) => run.job === "summary")).toMatchObject({ state: "running" });
      expect(finished.map((record) => [record.job, record.state])).toEqual([["backup", "done"]]);
    });

    it("a keeper replaced meanwhile — it crashed — is checked afresh: no second replacement", async () => {
      files = { ...files, "backup.md": script("Backup").replace("folder: Projects/x", "folder: .") };
      load();
      await runs.runNow("backup");
      sessions.keychain.push(LOST);
      await runs.runNow("summary");
      sessions.link = { state: "connected", version: "v1", pid: 7 };
      await runs.tick();
      expect(sessions.checks).toEqual([1, 7]);
      expect(sessions.replaced).toEqual([]);
      expect(runs.active().find((run) => run.job === "summary")).toMatchObject({ state: "running" });
    });

    it("a fresh keeper that fails the check too fails the run, with why; a check that could not run holds nothing back", async () => {
      sessions.keychain.push(LOST, LOST);
      expect(await runs.runNow("summary")).toEqual({ ok: false, reason: "cannot start — the keeper cannot reach the macOS keychain, so the agent would have no login" });
      expect(sessions.checks).toEqual([1, 2]);
      expect(finished.map((record) => [record.state, record.reason, record.startedAt])).toEqual([["failed", "cannot start — the keeper cannot reach the macOS keychain, so the agent would have no login", null]]);
      expect(sessions.spawned).toEqual([]);

      sessions.keychain.push({ status: "unknown", detail: "it did not end within 5 s" });
      await runNow();
      expect(sessions.replaced).toHaveLength(1);
      expect(sessions.spawned.map((spawn) => spawn.owner.job)).toEqual(["summary"]);
    });
  });

  it("waits for you at a permission prompt — a Needs-you item, one notice that opens its terminal tab, the tab saying \"Waiting for you\" — and goes on once answered", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    minutes(2);
    turns.waits(session, "permission");
    await runs.tick();
    const waitingSince = now.getTime();
    expect(runs.active()[0]?.agent?.waiting).toEqual({ prompt: "permission", since: waitingSince, lines: [] });
    expect(runs.needsYou()).toEqual([{ id: `waiting:summary:${run.run}`, kind: "waiting", job: "summary", name: "Morning summary", project: null, run: run.run, prompt: "permission", at: waitingSince, detail: "waiting for approval" }]);
    expect(notices).toEqual([
      {
        title: "Morning summary needs your approval",
        body: "The agent waits at a permission prompt. Open it to answer; the time limit is paused meanwhile.",
        action: opensTab(session),
      },
    ]);
    await vi.waitFor(() => expect(sessions.list()[0]?.info.status).toBe("Waiting for you"));
    // The same prompt read again — a resync, a restart — is the same wait: no second notice, the status set once.
    turns.waits(session, "permission");
    await runs.tick();
    expect(notices).toHaveLength(1);
    expect(sessions.statuses).toEqual([{ id: session, status: "Waiting for you" }]);
    minutes(5);
    turns.waits(session, null);
    await runs.tick();
    expect(runs.active()[0]?.agent).toMatchObject({ waiting: null, waitedMs: 5 * 60_000 });
    await vi.waitFor(() => expect(sessions.list()[0]?.info.status).toBeNull());
    expect(sessions.statuses).toEqual([
      { id: session, status: "Waiting for you" },
      { id: session, status: null },
    ]);
    expect(runs.needsYou()).toEqual([]);
    expect(turns.typed).toEqual([]);
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "done", agent: { waiting: null, waitedMs: 5 * 60_000 } });
  });

  it("waits for you at a question form in Normal — its own words, one notice — and goes on once answered", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    turns.waits(session, "question", "Yes, append (Recommended)");
    await runs.tick();
    expect(turns.pressed).toEqual([]);
    expect(runs.active()[0]?.agent).toMatchObject({ waiting: { prompt: "question", since: now.getTime() }, answered: [], workedOn: false });
    expect(runs.needsYou()).toMatchObject([{ kind: "waiting", prompt: "question", detail: "waiting for your answer to its question" }]);
    expect(notices).toEqual([
      {
        title: "Morning summary asks you a question",
        body: "The agent asks you to pick an option. Open it to answer; the time limit is paused meanwhile.",
        action: opensTab(session),
      },
    ]);
    // The form's next question is the same wait: no second notice.
    turns.waits(session, "question", "notes.md");
    await runs.tick();
    expect(notices).toHaveLength(1);
    turns.waits(session, null);
    turns.done(session);
    await runs.tick();
    expect(runs.active()[0]?.agent?.waiting ?? null).toBeNull();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
  });

  it("in Full autonomy answers a question form itself — Enter on the highlighted option, kept on the run and its record — and waits for no one", async () => {
    files = { "summary.md": agentFile("mode: full-autonomy\n") };
    load();
    const run = await runNow();
    const session = run.session ?? "";
    turns.waits(session, "question", "Yes, append (Recommended)");
    await runs.tick();
    turns.waits(session, "question", "notes.md");
    await runs.tick();
    expect(turns.pressed).toEqual([
      { session, data: "\r" },
      { session, data: "\r" },
    ]);
    expect(runs.active()[0]?.agent).toMatchObject({ waiting: null, answered: ["Yes, append (Recommended)", "notes.md"] });
    expect(runs.needsYou()).toEqual([]);
    expect(notices).toEqual([]);
    expect(lines).toContain(`run summary ${run.run}: the agent asks a question; Runner answered: Yes, append (Recommended)`);
    turns.done(session);
    await runs.tick();
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "done", agent: { answered: ["Yes, append (Recommended)", "notes.md"] } });
  });

  it("in Full autonomy a question form with no option highlighted, or at its free-text rows, waits for you; so does a screen Runner does not know", async () => {
    files = { "summary.md": agentFile("mode: full-autonomy\n") };
    load();
    const run = await runNow();
    const session = run.session ?? "";
    for (const highlighted of [null, "Type something.", "Type something else", "Chat about this"]) {
      turns.waits(session, "question", highlighted);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting?.prompt).toBe("question");
      turns.waits(session, null);
      await runs.tick();
    }
    turns.waits(session, "unknown");
    await runs.tick();
    expect(turns.pressed).toEqual([]);
    expect(runs.active()[0]?.agent).toMatchObject({ waiting: { prompt: "unknown" }, answered: [], workedOn: false });
    expect(runs.needsYou()).toMatchObject([{ kind: "waiting", prompt: "unknown", detail: "waiting at a screen Runner does not know — look at its terminal" }]);
    expect(notices.map((notice) => notice.title)).toEqual([
      "Morning summary asks you a question",
      "Morning summary asks you a question",
      "Morning summary asks you a question",
      "Morning summary asks you a question",
      "Morning summary waits at a screen Runner does not know",
    ]);
  });

  it("an agent that works on after its exit command is not stopped after the exit wait: its turn's next end types the command again, and its exit then is done", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const run = await runNow();
    const session = run.session ?? "";
    turns.done(session);
    await runs.tick();
    expect(runs.active()[0]?.agent?.exitSentAt).toBe(now.getTime());
    turns.worksAgain(session);
    await runs.tick();
    expect(runs.active()[0]?.agent).toMatchObject({ exitSentAt: now.getTime(), workedOn: true });
    clock += AGENT_EXIT_WAIT_MS * 2;
    await runs.tick();
    expect(sessions.stops).toEqual([]);
    expect(runs.active()[0]?.state).toBe("running");
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toEqual([
      { session, text: "/exit" },
      { session, text: "/exit" },
    ]);
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "done" });
  });

  it("an agent that works on after its exit command and then exits by itself — no idle, no prompt since — is done: a slow exit", async () => {
    let clock = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const run = await runNow();
    const session = run.session ?? "";
    turns.done(session);
    await runs.tick();
    turns.worksAgain(session, "working");
    clock += AGENT_EXIT_WAIT_MS * 2;
    await runs.tick();
    expect(sessions.stops).toEqual([]);
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(turns.typed).toEqual([{ session, text: "/exit" }]);
    expect(finished[0]).toMatchObject({ state: "done", reason: null, exitCode: 0, agent: { workedOn: true } });
  });

  it("an agent that waits at a prompt after its exit command did not take it: answered, its turn's end types the command again and the run is done; an exit of its own before that fails", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    turns.done(session);
    await runs.tick();
    turns.worksAgain(session, "prompt");
    turns.waits(session, "permission");
    await runs.tick();
    expect(runs.active()[0]?.agent).toMatchObject({ exitSentAt: null, workedOn: false, waiting: { prompt: "permission" } });
    turns.waits(session, null);
    turns.done(session);
    await runs.tick();
    expect(turns.typed).toEqual([
      { session, text: "/exit" },
      { session, text: "/exit" },
    ]);
    sessions.end(session, "exited", 0);
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "done", reason: null });

    const second = await runNow();
    const other = second.session ?? "";
    turns.done(other);
    await runs.tick();
    turns.worksAgain(other, "prompt");
    turns.waits(other, "permission");
    turns.waits(other, null);
    await runs.tick();
    sessions.end(other, "exited", 0);
    await runs.tick();
    expect(finished[1]).toMatchObject({ state: "failed", reason: "the agent exited before its turn was done" });
  });

  it("pauses the time limit while it waits for you", async () => {
    files = { "summary.md": agentFile("time-limit: 10m\n") };
    load();
    const run = await runNow();
    const session = run.session ?? "";
    minutes(4);
    turns.waits(session, "permission");
    await runs.tick();
    minutes(30);
    await runs.tick();
    expect(sessions.stops).toEqual([]);
    turns.waits(session, null);
    await runs.tick();
    minutes(5);
    await runs.tick();
    expect(sessions.stops).toEqual([]);
    minutes(1);
    await runs.tick();
    expect(sessions.stops).toEqual([{ id: session, reason: "time-limit" }]);
  });

  it("keeps a trust prompt that follows a permission prompt as one wait, and a run that ends at a prompt keeps how long it waited", async () => {
    const run = await runNow();
    const session = run.session ?? "";
    turns.waits(session, "trust");
    await runs.tick();
    const since = now.getTime();
    minutes(1);
    turns.waits(session, "permission");
    await runs.tick();
    expect(runs.active()[0]?.agent?.waiting).toEqual({ prompt: "permission", since, lines: [] });
    expect(notices).toHaveLength(1);
    minutes(2);
    sessions.end(session, "stopped-by-you", 130, 180_000, "SIGINT");
    await runs.tick();
    expect(finished[0]).toMatchObject({ state: "stopped-by-you", agent: { waiting: null, waitedMs: 3 * 60_000 } });
    expect(runs.needsYou()).toEqual([]);
  });

  describe("run.waiting", () => {
    const waitsOf = (job: string): RunWaitingPayload["waiting"][] => waits.filter((payload) => payload.job === job).map((payload) => payload.waiting);

    it("is told when a wait begins, turns into another kind — since kept — and ends, with every field of run.started; the same prompt read again tells nothing", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      if (started[0] === undefined) throw new Error("no run.started");
      const fields = runStartedPayload(started[0]);
      expect(waits).toEqual([]);
      minutes(1);
      const since = new Date(now).toISOString();
      turns.waits(session, "trust");
      await runs.tick();
      minutes(1);
      turns.waits(session, "permission");
      turns.waits(session, "permission");
      await runs.tick();
      minutes(1);
      turns.waits(session, null);
      await runs.tick();
      expect(waits).toEqual([
        { ...fields, waiting: { prompt: "trust", since } },
        { ...fields, waiting: { prompt: "permission", since } },
        { ...fields, waiting: null },
      ]);
      expect(since).toMatch(ISO_WITH_ZONE);
    });

    it("carries the session found after the start", async () => {
      agents.preassigns = false;
      files = { "summary.md": agentFile().replace("agent: claude", "agent: codex") };
      load();
      const run = await runNow();
      expect(started[0]?.agent?.sessionId).toBeNull();
      agents.found = [{ id: "019a-found", provider: "codex", agent: "codex", cwd: "/ws", startedAt: new Date(now).toISOString(), lastActiveAt: new Date(now).toISOString() }];
      await vi.waitFor(async () => {
        await runs.tick();
        expect(runs.active()[0]?.agent?.sessionId).toBe("019a-found");
      }, 5000);
      turns.waits(run.session ?? "", "permission");
      await runs.tick();
      expect(waits).toMatchObject([{ sessionId: "019a-found", startedAt: started[0]?.agent?.startedAt, waiting: { prompt: "permission" } }]);
    });

    it("told again, says the wait of a run that waits and null of one at work, as they are at that moment; nothing of a script run", async () => {
      files = { ...files, "other.md": agentFile().replace("name: Morning summary", "name: Other"), "backup.md": script("Backup") };
      load();
      const run = await runNow();
      expect(await runs.runNow("other")).toMatchObject({ ok: true });
      expect(await runs.runNow("backup")).toMatchObject({ ok: true });
      const since = new Date(now).toISOString();
      turns.waits(run.session ?? "", "question");
      await runs.tick();
      waits = [];
      minutes(3);
      runs.tellWaits();
      expect(waits.map((payload) => [payload.job, payload.waiting])).toEqual([
        ["summary", { prompt: "question", since }],
        ["other", null],
      ]);
    });

    it("is told no more once Runner stops the run: not when the stop clears the prompt, nor to a new listener, before or after the run's end is recorded", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      turns.waits(session, "permission");
      await runs.tick();
      waits = [];
      expect(await runs.stop("summary", run.run)).toEqual({ ok: true });
      turns.waits(session, null);
      await runs.tick();
      runs.tellWaits();
      sessions.end(session, "stopped-by-you", 130, 2000, "SIGINT");
      runs.tellWaits();
      await runs.tick();
      expect(finished).toHaveLength(1);
      runs.tellWaits();
      expect(waits).toEqual([]);
    });

    it("says nothing of a run whose session ended and is not recorded yet: its prompt gone with it is no answer", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      turns.waits(session, "permission");
      await runs.tick();
      waits = [];
      // The end is under LOG_SETTLE_MS old: the run is recorded at a later tick.
      const held = sessions.sessions.get(session);
      if (held === undefined) throw new Error("no session");
      sessions.sessions.set(session, { ...held, info: { ...held.info, state: "exited", exit: { code: 1, signal: null, reason: "crashed", at: Date.now() } } });
      turns.waits(session, null);
      await runs.tick();
      runs.tellWaits();
      expect(finished).toEqual([]);
      expect(waits).toEqual([]);
    });

    it("a stop the keeper refuses leaves the run going: its wait is told, and its later changes", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      turns.waits(session, "permission");
      await runs.tick();
      waits = [];
      vi.spyOn(sessions, "stop").mockRejectedValueOnce(new Error("the keeper is not connected"));
      expect(await runs.stop("summary", run.run)).toEqual({ ok: false, reason: "the keeper is not connected" });
      turns.waits(session, null);
      await runs.tick();
      expect(waitsOf("summary")).toEqual([{ prompt: "permission", since: expect.any(String) as string }, null]);
    });

    it("says nothing of a run whose session is still starting: run.started comes first", async () => {
      await runs.tick();
      const spawn = sessions.spawn.bind(sessions);
      let go = (): void => undefined;
      vi.spyOn(sessions, "spawn").mockImplementationOnce(async (owner, command) => {
        await new Promise<void>((resolve) => (go = resolve));
        return spawn(owner, command);
      });
      const starting = runNow();
      await vi.waitFor(() => expect(runs.active()[0]?.state).toBe("running"));
      runs.tellWaits();
      expect(waits).toEqual([]);
      go();
      await starting;
      expect(started).toHaveLength(1);
      runs.tellWaits();
      expect(waitsOf("summary")).toEqual([null]);
    });

    it("asked for before a restarted scheduler looked at its runs, is told once those that ended meanwhile are recorded, and only of those going", async () => {
      files = { ...files, "other.md": agentFile().replace("name: Morning summary", "name: Other") };
      load();
      const run = await runNow();
      expect(await runs.runNow("other")).toMatchObject({ ok: true });
      for (const session of [run.session ?? "", sessions.latest("other")]) turns.waits(session, "permission");
      await runs.tick();
      await runs.close();
      turns.close();
      sessions.end(run.session ?? "", "exited", 0);
      waits = [];
      await open();
      runs.tellWaits();
      expect(waits).toEqual([]);
      await runs.tick();
      expect(finished.map((record) => record.job)).toEqual(["summary"]);
      expect(waits.map((payload) => [payload.job, payload.waiting?.prompt])).toEqual([["other", "permission"]]);
      await runs.tick();
      expect(waits).toHaveLength(1);
    });
  });

  it("frees its low-priority slot while it waits, and goes on past the cap once answered", async () => {
    settings = { ...DEFAULT_SETTINGS, maxLowPriorityRuns: 1 };
    files = { ...files, "other.md": agentFile().replace("name: Morning summary", "name: Other") };
    load();
    const run = await runNow();
    const other = await runs.runNow("other");
    expect(other.ok && "run" in other && other.run.state).toBe("queued");
    turns.waits(run.session ?? "", "permission");
    await runs.tick();
    expect(runs.active().map((candidate) => [candidate.job, candidate.state])).toEqual([
      ["summary", "running"],
      ["other", "running"],
    ]);
    turns.waits(run.session ?? "", null);
    await runs.tick();
    expect(runs.active().filter((candidate) => candidate.state === "running")).toHaveLength(2);
  });

  it("still waits for you after a restart, with no second notice", async () => {
    const run = await runNow();
    turns.waits(run.session ?? "", "permission");
    await runs.tick();
    await runs.close();
    turns = new FakeTurns();
    await open();
    await runs.tick();
    expect(turns.watched()).toEqual([run.session]);
    turns.waits(run.session ?? "", "permission");
    await runs.tick();
    expect(runs.needsYou().map((item) => item.kind)).toEqual(["waiting"]);
    expect(notices).toHaveLength(1);
  });

  describe("an agent whose turn ends with background work going", () => {
    it("keeps the run running — no exit command, no wait for the person — until the agent's further turn ends without it; then one exit command", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      turns.background(session, true);
      await runs.tick();
      expect(runs.active()[0]).toMatchObject({ state: "running", agent: { background: "idle", waiting: null, exitSentAt: null } });
      expect(turns.typed).toEqual([]);
      expect(runs.needsYou()).toEqual([]);
      expect(notices).toEqual([]);
      expect(lines).toContain(`run summary ${run.run}: the agent's turn ended with background work going; waiting for that work`);
      turns.background(session, false);
      await runs.tick();
      expect(runs.active()[0]?.agent?.background).toBeNull();
      turns.done(session);
      await runs.tick();
      expect(turns.typed).toEqual([{ session, text: "/exit" }]);
      sessions.end(session, "exited", 0);
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "done", reason: null, agent: { background: null } });
    });

    it("counts its time limit and keeps its low-priority slot meanwhile", async () => {
      settings = { ...DEFAULT_SETTINGS, maxLowPriorityRuns: 1 };
      files = { "summary.md": agentFile("time-limit: 10m\n"), "other.md": agentFile().replace("name: Morning summary", "name: Other") };
      load();
      const run = await runNow();
      const session = run.session ?? "";
      turns.background(session, true);
      await runs.tick();
      const other = await runs.runNow("other");
      expect(other.ok && "run" in other && other.run.state).toBe("queued");
      minutes(9);
      await runs.tick();
      expect(sessions.stops).toEqual([]);
      minutes(1);
      await runs.tick();
      expect(sessions.stops).toEqual([{ id: session, reason: "time-limit" }]);
      sessions.end(session, "time-limit", null, 600_000, "SIGTERM");
      await runs.tick();
      expect(finished[0]).toMatchObject({ job: "summary", state: "failed", reason: "stopped: time limit, 10 min", limitHit: 10 });
      expect(turns.typed).toEqual([]);
    });

    it("declines the background-work question that answers its exit command with Escape — no wait for the person — and once the agent is idle again, waits for the turn's end afresh", async () => {
      let clock = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => clock);
      const run = await runNow();
      const session = run.session ?? "";
      turns.done(session);
      await runs.tick();
      expect(turns.typed).toEqual([{ session, text: "/exit" }]);
      turns.asks(session);
      await runs.tick();
      expect(turns.pressed).toEqual([{ session, data: "\x1b" }]);
      expect(runs.active()[0]).toMatchObject({ state: "running", agent: { background: "asked", waiting: null } });
      expect(runs.needsYou()).toEqual([]);
      expect(notices).toEqual([]);
      expect(lines).toContain(`run summary ${run.run}: the agent answered /exit with its background-work question; declining it (Escape)`);
      turns.background(session, true);
      await runs.tick();
      expect(runs.active()[0]?.agent).toMatchObject({ background: "idle", exitSentAt: null });
      expect(lines).toContain(`run summary ${run.run}: the agent stays with its background work; waiting for its turn's end`);
      // The exit wait is cleared: the agent is not stopped while its work goes.
      clock += AGENT_EXIT_WAIT_MS * 4;
      await runs.tick();
      expect(sessions.stops).toEqual([]);
      turns.background(session, false);
      turns.done(session);
      await runs.tick();
      expect(turns.typed).toEqual([
        { session, text: "/exit" },
        { session, text: "/exit" },
      ]);
      sessions.end(session, "exited", 0);
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "done", reason: null });
    });

    it("fails a run whose agent is stopped after the exit wait with its background-work question still up", async () => {
      let clock = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => clock);
      const run = await runNow();
      const session = run.session ?? "";
      turns.done(session);
      await runs.tick();
      turns.asks(session);
      await runs.tick();
      clock += AGENT_EXIT_WAIT_MS;
      await runs.tick();
      expect(sessions.stops).toEqual([{ id: session, reason: "stopped" }]);
      expect(lines).toContain(`run summary ${run.run}: the agent did not end after /exit, its background-work question still up; stopping its session`);
      sessions.end(session, "stopped", null, 2000, "SIGTERM");
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "failed", reason: "the agent still had background work when Runner ended it" });
    });

    it("still waits for the background work after a restart", async () => {
      const run = await runNow();
      turns.background(run.session ?? "", true);
      await runs.tick();
      await runs.close();
      turns = new FakeTurns();
      await open();
      await runs.tick();
      expect(runs.active()[0]?.agent).toMatchObject({ background: "idle", exitSentAt: null });
      turns.done(run.session ?? "");
      await runs.tick();
      expect(turns.typed).toEqual([{ session: run.session, text: "/exit" }]);
      expect(runs.active()[0]?.agent?.background).toBeNull();
    });
  });

  describe("an agent that has not started working", () => {
    const seconds = (n: number): void => {
      now = new Date(now.getTime() + n * 1000);
    };

    beforeEach(() => {
      turns.workAtOnce = false;
    });

    it("waits for you 20 s into its run — a Needs-you item and one notice that opens it at the prompt — its time limit paused, and goes on once the agent works", async () => {
      files = { "summary.md": agentFile("time-limit: 1m\n") };
      load();
      const run = await runNow();
      const session = run.session ?? "";
      seconds(19);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toBeNull();
      seconds(1);
      await runs.tick();
      const since = now.getTime();
      expect(runs.active()[0]?.agent).toMatchObject({ worked: false, waiting: { prompt: "not-started", since } });
      expect(runs.needsYou()).toEqual([{ id: `waiting:summary:${run.run}`, kind: "waiting", job: "summary", name: "Morning summary", project: null, run: run.run, prompt: "not-started", at: since, detail: "has not started — look at its terminal" }]);
      expect(notices).toEqual([
        {
          title: "Morning summary has not started",
          body: "The agent stopped at a screen before it began working. Look at its terminal; the time limit is paused meanwhile.",
          action: opensTab(session),
        },
      ]);
      // The screen shows no prompt — a snapshot, a resync: the agent still has not started.
      turns.waits(session, null);
      minutes(10);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting?.prompt).toBe("not-started");
      expect(sessions.stops).toEqual([]);
      expect(notices).toHaveLength(1);
      turns.works(session);
      await runs.tick();
      expect(runs.active()[0]?.agent).toMatchObject({ worked: true, waiting: null, waitedMs: 10 * 60_000 });
      expect(runs.needsYou()).toEqual([]);
      seconds(39);
      await runs.tick();
      expect(sessions.stops).toEqual([]);
      seconds(1);
      await runs.tick();
      expect(sessions.stops).toEqual([{ id: session, reason: "time-limit" }]);
    });

    it("does not wait when the agent works within 20 s", async () => {
      const run = await runNow();
      seconds(10);
      turns.works(run.session ?? "");
      await runs.tick();
      minutes(5);
      await runs.tick();
      expect(runs.active()[0]?.agent).toMatchObject({ worked: true, waiting: null, waitedMs: 0 });
      expect(runs.needsYou()).toEqual([]);
      expect(notices).toEqual([]);
    });

    it("a wait carries the rows its screen shows — taken before it comes, as they change while it lasts, the not-started one's too", async () => {
      files = { "summary.md": agentFile() };
      load();
      const run = await runNow();
      const session = run.session ?? "";
      turns.shows(session, ["Select login method:", "❯ 1. Claude account"]);
      seconds(25);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toMatchObject({ prompt: "not-started", lines: ["Select login method:", "❯ 1. Claude account"] });
      turns.shows(session, ["Do you want to proceed?", "❯ 1. Yes"]);
      turns.waits(session, "permission");
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toMatchObject({ prompt: "permission", lines: ["Do you want to proceed?", "❯ 1. Yes"] });
      turns.shows(session, ["Do you want to proceed?", "  1. Yes"]);
      await runs.tick();
      expect(runs.needsYou()).toEqual([expect.objectContaining({ id: `waiting:summary:${run.run}`, prompt: "permission" })]);
      expect(runs.active()[0]?.agent?.waiting?.lines).toEqual(["Do you want to proceed?", "  1. Yes"]);
    });

    it("a prompt the scanner names keeps its own words: before 20 s no not-started wait follows it, after it the wait turns into it", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      seconds(2);
      turns.waits(session, "trust");
      await runs.tick();
      minutes(1);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting?.prompt).toBe("trust");
      // Answered, it has its 20 s to start working: the time it waited does not count.
      turns.waits(session, null);
      await runs.tick();
      seconds(17);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toBeNull();
      seconds(1);
      await runs.tick();
      const since = now.getTime();
      expect(runs.active()[0]?.agent?.waiting).toEqual({ prompt: "not-started", since, lines: [] });
      seconds(5);
      turns.waits(session, "permission");
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toEqual({ prompt: "permission", since, lines: [] });
      expect(runs.needsYou().map((item) => item.kind === "waiting" && item.prompt)).toEqual(["permission"]);
      expect(notices.map((notice) => notice.title)).toEqual(["Morning summary needs your approval", "Morning summary has not started"]);
    });

    it("waits at Claude's consent to Bypass Permissions mode at once, in Normal and in Full autonomy — its own words, one notice — never answers it, and no not-started wait follows; the agent's exit at it ends the wait", async () => {
      for (const mode of ["", "mode: full-autonomy\n"]) {
        files = { "summary.md": agentFile(mode) };
        load();
        notices.length = 0;
        const run = await runNow();
        const session = run.session ?? "";
        seconds(1);
        turns.waits(session, "consent", "No, exit");
        await runs.tick();
        const since = now.getTime();
        expect(runs.active()[0]?.agent).toMatchObject({ worked: false, waiting: { prompt: "consent", since } });
        expect(runs.needsYou()).toEqual([{ id: `waiting:summary:${run.run}`, kind: "waiting", job: "summary", name: "Morning summary", project: null, run: run.run, prompt: "consent", at: since, detail: "waiting for you to accept Full autonomy for its agent profile" }]);
        expect(notices).toEqual([
          {
            title: "Morning summary needs your consent",
            body: 'Claude asks you to accept its Bypass Permissions mode for this agent profile, once. Open it and pick "Yes, I accept"; the time limit is paused meanwhile.',
            action: opensTab(session),
          },
        ]);
        minutes(3);
        await runs.tick();
        expect(runs.active()[0]?.agent?.waiting).toEqual({ prompt: "consent", since, lines: [] });
        expect(turns.pressed).toEqual([]);
        expect(turns.typed).toEqual([]);
        expect(notices).toHaveLength(1);
        // "No, exit": the screen stays as drawn; the agent's exit ends the run and its wait.
        sessions.end(session, "exited", 1);
        await runs.tick();
        expect(finished.at(-1)).toMatchObject({ run: run.run, state: "failed", agent: { worked: false, waiting: null, waitedMs: 3 * 60_000 } });
        expect(runs.needsYou().filter((item) => item.kind === "waiting")).toEqual([]);
      }
    });

    it("frees its low-priority slot while it waits", async () => {
      settings = { ...DEFAULT_SETTINGS, maxLowPriorityRuns: 1 };
      files = { ...files, "other.md": agentFile().replace("name: Morning summary", "name: Other") };
      load();
      await runNow();
      expect((await runs.runNow("other")).ok).toBe(true);
      expect(runs.active().map((candidate) => candidate.state)).toEqual(["running", "queued"]);
      seconds(20);
      await runs.tick();
      expect(runs.active().map((candidate) => candidate.state)).toEqual(["running", "running"]);
    });

    it("a scheduler restarted before the agent was seen working gives it 20 s from then to be seen working", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      seconds(1);
      await runs.close();
      turns = new FakeTurns();
      turns.workAtOnce = false;
      minutes(5);
      await open();
      await runs.tick();
      seconds(19);
      await runs.tick();
      expect(runs.active()[0]?.agent?.waiting).toBeNull();
      turns.works(session);
      seconds(5);
      await runs.tick();
      expect(runs.active()[0]?.agent).toMatchObject({ worked: true, waiting: null });
      expect(notices).toEqual([]);
    });

    it("still waits after a restart, with no second notice, though the screen shows no prompt; the agent working ends it", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      seconds(20);
      await runs.tick();
      await runs.close();
      turns = new FakeTurns();
      turns.workAtOnce = false;
      await open();
      await runs.tick();
      turns.waits(session, null);
      minutes(1);
      await runs.tick();
      expect(runs.needsYou().map((item) => item.kind === "waiting" && item.prompt)).toEqual(["not-started"]);
      expect(notices).toHaveLength(1);
      turns.works(session);
      await runs.tick();
      expect(runs.needsYou()).toEqual([]);
    });

    it("ends with the run: stopped at that screen, its record keeps how long it waited and Needs you is clear", async () => {
      const run = await runNow();
      const session = run.session ?? "";
      seconds(20);
      await runs.tick();
      minutes(3);
      sessions.end(session, "stopped-by-you", 130, 200_000, "SIGINT");
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "stopped-by-you", agent: { worked: false, waiting: null, waitedMs: 3 * 60_000 } });
      expect(runs.needsYou()).toEqual([]);
    });
  });

  it("gives an agent 20 s to start working unless POMADE_RUNNER_NOT_STARTED_MS gives a positive whole number of milliseconds", () => {
    expect(NOT_STARTED_MS).toBe(20_000);
    for (const value of [undefined, "", "x", "0", "-5", "1.5"]) expect(notStartedMs({ POMADE_RUNNER_NOT_STARTED_MS: value })).toBe(NOT_STARTED_MS);
    expect(notStartedMs({ POMADE_RUNNER_NOT_STARTED_MS: " 3000 " })).toBe(3000);
  });

  it("reads a run going and a record of an older build, with no wait or background fields, as ones that never waited, whose agent started working and has no background work", async () => {
    const run = await runNow();
    const { waiting: _waiting, waitedMs: _waitedMs, worked: _worked, background: _background, ...older } = run.agent ?? ({} as AgentRun);
    const records = recordsFolderOf(dir);
    await mkdir(dirname(runsRecordPath(records)), { recursive: true });
    await writeFile(runsRecordPath(records), JSON.stringify({ active: [{ ...run, agent: older }], last: {} }));
    const [going] = (await fileRunsStore(records, stateFolderOf(dir), () => undefined).load()).active;
    expect(going?.agent).toEqual({ ...older, worked: true, waiting: null, waitedMs: 0, background: null, answered: [], workedOn: false });
    const record = parseRunRecord({ ...run, state: "done", event: null, reason: null, endedAt: 1, durationMs: 1, exitCode: 0, signal: null, lastLines: [], git: null, agent: older });
    expect(record?.agent).toEqual({ ...older, worked: true, waiting: null, waitedMs: 0, background: null, answered: [], workedOn: false });
  });

  it("follows a running agent run's turns again after a restart", async () => {
    const run = await runNow();
    await runs.close();
    turns = new FakeTurns();
    await open();
    expect(runs.active()).toHaveLength(1);
    await runs.tick();
    expect(turns.watched()).toEqual([run.session]);
  });
});

describe("agent run rules", () => {
  const agent: AgentRun = { agent: "claude", name: "Claude", provider: "claude", mode: "normal", modeName: "Normal", sessionId: "s1", cwd: "/ws", startedAt: "2026-11-18T11:00:00.000Z", exit: "/exit", exitSentAt: null, exitLogBytes: null, worked: true, waiting: null, waitedMs: 0, background: null, answered: [], workedOn: false };
  const end = { state: "done" as const, reason: null, exitCode: 0, signal: null, limitHit: null };

  it("runs the line in the shell, interactive and login", () => {
    expect(agentArgv("/bin/zsh", "claude 'hi'")).toEqual(["/bin/zsh", "-l", "-i", "-c", "claude 'hi'"]);
  });

  it("reads an end by whether the exit command was typed", () => {
    expect(agentEnd(end, agent, "exited")).toEqual({ ...end, state: "failed", reason: "the agent exited before its turn was done" });
    expect(agentEnd(end, { ...agent, exitSentAt: 1 }, "exited")).toEqual(end);
    expect(agentEnd({ ...end, state: "failed", reason: "stopped by Runner" }, { ...agent, exitSentAt: 1 }, "stopped")).toEqual(end);
    const crashed = { ...end, state: "failed" as const, exitCode: 2 };
    expect(agentEnd(crashed, { ...agent, exitSentAt: 1 }, "crashed")).toEqual(crashed);
    const byYou = { ...end, state: "stopped-by-you" as const };
    expect(agentEnd(byYou, { ...agent, exitSentAt: 1 }, "stopped-by-you")).toEqual(byYou);
    const limit = { ...end, state: "failed" as const, reason: "stopped: time limit, 45 min", limitHit: 45 };
    expect(agentEnd(limit, agent, "time-limit")).toEqual(limit);
    const gone = { ...end, state: "failed" as const, reason: "its session is gone", exitCode: null };
    expect(agentEnd(gone, { ...agent, exitSentAt: 1 }, null)).toEqual(gone);
  });

  it("fails a run stopped after the exit wait at the agent's background-work question; stopped idle with background work after a declined question, it reads as any stop", () => {
    const stopped = { ...end, state: "failed" as const, reason: "stopped by Runner" };
    expect(agentEnd(stopped, { ...agent, exitSentAt: 1, background: "asked" }, "stopped")).toEqual({ ...stopped, reason: "the agent still had background work when Runner ended it" });
    expect(agentEnd(end, { ...agent, exitSentAt: 1, background: "asked" }, "exited")).toEqual(end);
    const limit = { ...end, state: "failed" as const, reason: "stopped: time limit, 2 min", limitHit: 2 };
    expect(agentEnd(limit, { ...agent, background: "idle" }, "time-limit")).toEqual(limit);
  });

  it("fails a done run whose agent never answered; an unknown answer or any other end stays as it was", () => {
    expect(answeredEnd(end, "none")).toEqual({ ...end, state: "failed", reason: "the agent's turn ended without an answer" });
    expect(answeredEnd(end, "answered")).toEqual(end);
    expect(answeredEnd(end, "unknown")).toEqual(end);
    const crashed = { ...end, state: "failed" as const, exitCode: 2 };
    expect(answeredEnd(crashed, "none")).toEqual(crashed);
    const byYou = { ...end, state: "stopped-by-you" as const };
    expect(answeredEnd(byYou, "none")).toEqual(byYou);
  });

  it("ends the last lines of a run failed for no answer where Runner typed the exit command; any other run's at its log's end", () => {
    const failed = { ...end, state: "failed" as const, reason: "the agent's turn ended without an answer" };
    const typed = { ...agent, exitSentAt: 1, exitLogBytes: 640 };
    expect(lastLinesEnd(failed, typed)).toBe(640);
    expect(lastLinesEnd(failed, { ...typed, exitLogBytes: null })).toBeNull();
    expect(lastLinesEnd(end, typed)).toBeNull();
    expect(lastLinesEnd({ ...failed, reason: "the agent still had background work when Runner ended it" }, typed)).toBeNull();
    expect(lastLinesEnd({ ...failed, reason: "the agent exited before its turn was done" }, { ...agent, exitSentAt: null })).toBeNull();
    expect(lastLinesEnd({ ...end, state: "failed", exitCode: 1 }, null)).toBeNull();
  });

  it("looks around the start, and picks the session that started nearest it", () => {
    expect(lookupWindow("2026-11-18T11:00:00.000Z", new Date("2026-11-18T11:00:30.000Z"))).toEqual({ startedFrom: "2026-11-18T10:59:50.000Z", startedTo: "2026-11-18T11:00:40.000Z" });
    const found = (id: string, startedAt: string) => ({ id, provider: "codex", agent: "codex", cwd: "/ws", startedAt, lastActiveAt: startedAt });
    expect(pickSession([found("a", "2026-11-18T10:59:55.000Z"), found("b", "2026-11-18T11:00:01.000Z"), found("c", "garbage")], "2026-11-18T11:00:00.000Z")?.id).toBe("b");
    expect(pickSession([], "2026-11-18T11:00:00.000Z")).toBeNull();
  });
});
