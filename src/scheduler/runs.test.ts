// The run lifecycle on a clock the tests set, against sessions that stand in for the keeper and a
// real history on a temp folder: schedules firing, each overlap policy, Run now, every way a run
// ends, its environment, a scheduler restart, and what the UI reads — without waiting. Missed runs,
// the queue, the switch, the warm-up, time limits and long-run warnings are in `load.test.ts`,
// on the same stand-ins (`runs-fixture.ts`).

process.env.TZ = "Europe/Madrid";

import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { ExitReason, GitRunOutput, NoticeParams } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkJobs } from "../jobs/check";
import { keptOutputLogPath, liveOutputLogPath, recordsFolderOf, runsRecordPath, stateFolderOf } from "../locations";
import type { JobsSnapshot } from "../jobs/model";
import { createHistory, keepOutputLog, type History } from "./history";
import type { ActiveRun, RunRecord } from "./model";
import { createRuns, fileRunsStore, runEnv, type Runs } from "./runs";
import { FakeLogins, FakeSessions, FakeTurns, memoryStore, memorySwitch, script } from "./runs-fixture";
import { DEFAULT_SETTINGS } from "./settings";
import { ON_TIME_MS } from "./triggers";

const WS = "/ws";

describe("runs", () => {
  let dir: string;
  let now: Date;
  let files: Record<string, string>;
  let snapshot: JobsSnapshot;
  let sessions: FakeSessions;
  let logins: FakeLogins;
  let store: ReturnType<typeof memoryStore>;
  let switchStore: ReturnType<typeof memorySwitch>;
  let notices: NoticeParams[];
  let history: History;
  let lines: string[];
  let started: ActiveRun[];
  let finished: RunRecord[];
  let changes: number;
  let runs: Runs;
  let randoms: number;
  /** Why keeping a finished run's log fails; `null` for a move that works. */
  let keepFails: string | null;

  function load(): void {
    snapshot = checkJobs(
      Object.entries(files).map(([path, text]) => ({ path, text })),
      { workspace: WS, projects: [{ id: "p1", name: "One", root: "Projects/one" }] },
    );
  }

  async function open(): Promise<Runs> {
    const created = createRuns({
      sessions,
      jobs: () => snapshot,
      settings: () => DEFAULT_SETTINGS,
      servicesSettled: () => true,
      loginSession: logins.current,
      logins,
      clock: { now: () => now },
      log: (line) => lines.push(line),
      history,
      store,
      switchStore,
      post: (notice) => notices.push(notice),
      projectPath: (project) => (project === "p1" ? "/ws/Projects/one" : null),
      agents: () => null,
      pomade: { up: () => false, open: () => Promise.resolve({ up: false, why: "Pomade could not be opened: not in this test" }) },
      openRunTab: () => undefined,
      turns: new FakeTurns(),
      shell: "/bin/sh",
      pomadeGit: join(dir, "bin", "pomade-git"),
      gitResult: (job, run) => join(dir, "output", job, `${run}.json`),
      keepLog: (job, run) => (keepFails === null ? keepOutputLog(recordsFolderOf(dir), stateFolderOf(dir), job, run) : Promise.reject(new Error(keepFails))),
      serviceAction: () => Promise.reject(new Error("no services here")),
      onStarted: (run) => started.push(structuredClone(run)),
      onWaiting: () => undefined,
      onFinished: (record) => finished.push(record),
      onChange: () => changes++,
      random: () => (++randoms).toString(16).padStart(6, "0"),
    });
    await created.load();
    runs = created;
    return created;
  }

  /** A scheduler started for the first time at a local time. */
  async function fresh(local: string): Promise<void> {
    await runs.close();
    store.saved.lookedAt = null;
    now = new Date(local);
    await open();
  }

  /** Set the clock to a local time on Madrid's clock and tick. */
  async function at(local: string): Promise<void> {
    now = new Date(local);
    await runs.tick();
  }

  /** Tick every minute from now to `local`. */
  async function minutes(local: string): Promise<void> {
    const end = new Date(local).getTime();
    while (now.getTime() < end) {
      now = new Date(Math.min(end, now.getTime() + 60_000));
      await runs.tick();
    }
  }

  /** A run's output log while it goes, in the state folder, and once it ended, in the records folder. */
  const logOf = (job: string, run: string): string => liveOutputLogPath(stateFolderOf(dir), job, run);
  const keptLog = (job: string, run: string): string => keptOutputLogPath(recordsFolderOf(dir), job, run);
  async function writeLog(job: string, run: string, text: string): Promise<void> {
    await mkdir(dirname(logOf(job, run)), { recursive: true });
    await writeFile(logOf(job, run), text);
  }

  async function page(): Promise<RunRecord[]> {
    return (await history.page({ job: null, before: null, limit: 200 })).records;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "prr-"));
    now = new Date("2026-11-18T12:00:00");
    files = { "backup.md": script("Backup") };
    load();
    sessions = new FakeSessions(() => now.getTime(), dir);
    logins = new FakeLogins();
    store = memoryStore();
    switchStore = memorySwitch();
    notices = [];
    history = createHistory(recordsFolderOf(dir), stateFolderOf(dir), () => undefined);
    lines = [];
    started = [];
    finished = [];
    changes = 0;
    randoms = 0;
    keepFails = null;
    await open();
  });

  afterEach(async () => {
    await runs.close();
    await rm(dir, { recursive: true, force: true });
  });

  describe("schedules", () => {
    it("a daily 13:00 runs at 13:00 as a keeper session in its folder, and lands in History with its output when it ends", async () => {
      await at("2026-11-18T12:59:59");
      expect(sessions.spawned).toEqual([]);
      await at("2026-11-18T13:00:00");
      expect(sessions.spawned).toEqual([
        {
          owner: { kind: "run", job: "backup", run: "20261118-120000-000001" },
          command: {
            title: "Backup",
            command: "./backup.sh",
            cwd: "/ws/Projects/x",
            env: { POMADE_JOB: "backup", POMADE_RUN_ID: "20261118-120000-000001", POMADE_TRIGGER: "scheduled" },
            background: true,
          },
        },
      ]);
      const id = "run:backup:20261118-120000-000001";
      expect(runs.active()).toEqual([
        {
          job: "backup",
          name: "Backup",
          kind: "script",
          project: null,
          cause: null,
          folder: "Projects/x",
          run: "20261118-120000-000001",
          trigger: "scheduled",
          dueAt: now.getTime(),
          agent: null,
          missed: null,
          series: null,
          state: "running",
          lowPriority: true,
          runAt: null,
          deadline: null,
          waits: null,
          startedAt: now.getTime(),
          session: id,
          log: logOf("backup", "20261118-120000-000001"),
          limitHit: null,
          warnedAt: null,
          warningDismissed: false,
        },
      ]);
      expect(started).toHaveLength(1);
      expect(store.saved.active).toHaveLength(1);

      await writeLog("backup", "20261118-120000-000001", "\x1b[32mcopying\x1b[0m\r\nbacked up 3 files\r\n");
      sessions.end(id, "exited", 0, 2500);
      await at("2026-11-18T13:00:03");
      const record: RunRecord = {
        job: "backup",
        name: "Backup",
        kind: "script",
        project: null,
        folder: "Projects/x",
        run: "20261118-120000-000001",
        trigger: "scheduled",
        cause: null,
        dueAt: Date.parse("2026-11-18T12:00:00.000Z"),
        agent: null,
        missed: null,
        series: null,
        state: "done",
        event: null,
        reason: null,
        startedAt: Date.parse("2026-11-18T12:00:00.000Z"),
        endedAt: Date.parse("2026-11-18T12:00:02.500Z"),
        durationMs: 2500,
        exitCode: 0,
        signal: null,
        log: keptLog("backup", "20261118-120000-000001"),
        lastLines: ["\x1b[32mcopying\x1b[0m", "backed up 3 files"],
        git: null,
        limitHit: null,
      };
      expect(await page()).toEqual([record]);
      // Its log moved into the records folder before the record was written.
      expect(await readFile(keptLog("backup", "20261118-120000-000001"), "utf8")).toContain("backed up 3 files");
      await expect(access(logOf("backup", "20261118-120000-000001"))).rejects.toThrow();
      expect(finished).toEqual([record]);
      expect(runs.active()).toEqual([]);
      expect(sessions.forgotten).toEqual([id]);
      // The last look that fired something, written at once.
      expect(store.saved).toEqual({ active: [], last: { backup: record }, lookedAt: Date.parse("2026-11-18T12:00:00.000Z"), held: {}, guard: { fired: {}, paused: {} } });
      expect(lines).toContain("run backup 20261118-120000-000001: done — exit 0");
      // The next day, again.
      await minutes("2026-11-19T13:00:00");
      expect(sessions.spawned).toHaveLength(2);
    });

    it("every 30 min, 9:00–19:00, weekdays only: runs on a Wednesday at 9:00, 9:30…, never on a Saturday", async () => {
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 30, from: 9:00, to: 19:00 }\n  only: weekdays\noverlap: parallel\nlow-priority: false\nmissed: skip\n") };
      load();
      await at("2026-11-18T08:00:00");
      await minutes("2026-11-18T10:00:00");
      expect(sessions.spawned.map((spawn) => spawn.owner.run.slice(9, 13))).toEqual(["0800", "0830", "0900"]);
      await at("2026-11-21T08:00:00");
      await minutes("2026-11-21T20:00:00");
      expect(sessions.spawned).toHaveLength(3);
    });

    it("once at runs once, then shows as finished", async () => {
      files = { "tonight.md": script("Tonight", "schedule:\n  once: 2026-11-18 23:00\n") };
      load();
      expect(runs.jobRuns()).toEqual([{ job: "tonight", next: Date.parse("2026-11-18T22:00:00.000Z"), finished: false, last: null, held: false }]);
      expect(runs.nextUp()).toEqual([{ job: "tonight", name: "Tonight", project: null, at: Date.parse("2026-11-18T22:00:00.000Z"), held: false }]);
      await at("2026-11-18T22:59:00");
      await minutes("2026-11-18T23:05:00");
      expect(sessions.spawned).toHaveLength(1);
      sessions.end(sessions.latest("tonight"), "exited", 0);
      await minutes("2026-11-19T23:05:00");
      expect(sessions.spawned).toHaveLength(1);
      expect(runs.jobRuns()).toEqual([{ job: "tonight", next: null, finished: true, last: expect.objectContaining({ state: "done" }) as RunRecord, held: false }]);
      expect(runs.nextUp()).toEqual([]);
    });

    it("nothing before the scheduler's first start is due; an occurrence seen too late is missed, and goes to its policy", async () => {
      await fresh("2026-11-18T13:00:30");
      await runs.tick();
      expect(sessions.spawned).toEqual([]);
      files = { "backup.md": script("Backup", "schedule:\n  daily: { at: [13:30, 14:00] }\nmissed: skip\n") };
      load();
      await at("2026-11-18T13:20:00");
      now = new Date(Date.parse("2026-11-18T14:00:00") + ON_TIME_MS + 1000);
      await runs.tick();
      expect(sessions.spawned).toEqual([]);
      expect(lines).toContain("job backup: missed 2 runs, 13:30–14:00 — missed · skipped");
      const missed = { count: 2, first: Date.parse("2026-11-18T12:30:00.000Z"), last: Date.parse("2026-11-18T13:00:00.000Z") };
      expect(await page()).toEqual([expect.objectContaining({ job: "backup", state: "missed", reason: "skipped", trigger: "scheduled", dueAt: Date.parse("2026-11-18T13:00:00.000Z"), startedAt: null, missed })]);
    });

    it("waits for the keeper: nothing is due while it is not followed, and a short outage only delays the run", async () => {
      sessions.following = false;
      await at("2026-11-18T13:00:00");
      await at("2026-11-18T13:01:00");
      expect(sessions.spawned).toEqual([]);
      sessions.following = true;
      await at("2026-11-18T13:02:00");
      expect(sessions.spawned).toHaveLength(1);
    });

    it("never fires a disabled job, an invalid one, a service, or a script on a hook no event fired", async () => {
      files = {
        "off.md": script("Off", "schedule:\n  daily: { at: 13:00 }\nenabled: false\n"),
        "bad.md": script("Bad", "schedule:\n  daily: { at: 25:00 }\n"),
        "hooked.md": script("Hooked", "hook: { event: project-created }\n"),
        "web.md": "---\nkind: service\nname: Web\nfolder: .\ncommand: ./web.sh\n---\n",
      };
      load();
      await at("2026-11-18T12:59:00");
      await minutes("2026-11-18T13:05:00");
      expect(sessions.spawned).toEqual([]);
      expect(runs.nextUp()).toEqual([]);
      expect(runs.jobRuns().map((info) => [info.job, info.next, info.finished])).toEqual([
        ["hooked", null, false],
        ["off", null, false],
      ]);
    });

    it("lists the next runs soonest first — a job as often as it fires among them — at most five", async () => {
      files = { "a.md": script("A", "schedule:\n  daily: { at: 18:00 }\n"), "b.md": script("B", "schedule:\n  daily: { at: 14:00 }\n"), "c.md": script("C") };
      load();
      await at("2026-11-18T13:30:00");
      expect(runs.nextUp().map((next) => [next.job, new Date(next.at).getDate(), new Date(next.at).getHours()])).toEqual([
        ["b", 18, 14],
        ["a", 18, 18],
        ["c", 19, 13],
        ["b", 19, 14],
        ["a", 19, 18],
      ]);
    });

    it("lists a job that fires often once per run, up to five", async () => {
      files = { "ping.md": script("Ping", "schedule:\n  every: { minutes: 10 }\n"), "a.md": script("A", "schedule:\n  daily: { at: 14:00 }\n") };
      load();
      await at("2026-11-18T13:31:00");
      expect(runs.nextUp().map((next) => [next.job, new Date(next.at).getMinutes()])).toEqual([
        ["ping", 40],
        ["ping", 50],
        ["a", 0],
        ["ping", 0],
        ["ping", 10],
      ]);
    });
  });

  describe("how a run ends", () => {
    async function oneRun(): Promise<string> {
      await at("2026-11-18T12:59:59");
      await at("2026-11-18T13:00:00");
      return sessions.latest("backup");
    }

    it("exit ≠ 0 is failed, with its code; a signal is failed with the signal", async () => {
      const id = await oneRun();
      sessions.end(id, "crashed", 3);
      await at("2026-11-18T13:00:05");
      expect(finished.at(-1)).toMatchObject({ state: "failed", exitCode: 3, reason: null, lastLines: [] });
      await minutes("2026-11-19T13:00:00");
      sessions.end(sessions.latest("backup"), "crashed", null, 10, "SIGKILL");
      await at("2026-11-19T13:00:05");
      expect(finished.at(-1)).toMatchObject({ state: "failed", exitCode: null, signal: "SIGKILL" });
    });

    it("Ctrl+C or Stop in its tab is stopped by you; a keeper crash, a stop by Runner or a time limit are failed with the reason", async () => {
      const cases: [ExitReason, string, string | null][] = [
        ["stopped-by-you", "stopped-by-you", null],
        ["lost-in-keeper-crash", "failed", "lost in a keeper crash"],
        ["stopped", "failed", "stopped by Runner"],
        ["time-limit", "failed", "stopped: time limit"],
      ];
      for (const [reason, state, why] of cases) {
        await runs.runNow("backup");
        sessions.end(sessions.latest("backup"), reason, 130);
        await runs.tick();
        expect(finished.at(-1)).toMatchObject({ state, reason: why, trigger: "manual" });
      }
    });

    it("a session that is gone from the keeper ends the run as failed", async () => {
      const id = await oneRun();
      sessions.sessions.delete(id);
      await at("2026-11-18T13:00:05");
      expect(finished.at(-1)).toMatchObject({ state: "failed", reason: "its session is gone", durationMs: null, endedAt: now.getTime(), log: logOf("backup", id.slice(-22)) });
    });

    it("a log that cannot move stays where the keeper wrote it, and the record names it there", async () => {
      const id = await oneRun();
      await writeLog("backup", id.slice(-22), "done\n");
      keepFails = "disk full";
      sessions.end(id, "exited", 0);
      await at("2026-11-18T13:00:05");
      expect(finished.at(-1)).toMatchObject({ state: "done", log: logOf("backup", id.slice(-22)), lastLines: ["done"] });
      expect(lines).toContain(`run backup ${id.slice(-22)}: cannot keep its output log — disk full; it stays at ${logOf("backup", id.slice(-22))}`);
    });

    it("a start the keeper refuses is a failed run that never started", async () => {
      sessions.refuse = "no such folder: /ws/Projects/x";
      await oneRun().catch(() => undefined);
      expect(runs.active()).toEqual([]);
      expect(finished).toEqual([expect.objectContaining({ state: "failed", reason: "cannot start — no such folder: /ws/Projects/x", startedAt: null, durationMs: null, log: null })]);
      expect(started).toEqual([]);
    });

    it("forgets an ended run session no run claims", async () => {
      await sessions.spawn({ kind: "run", job: "stray", run: "20261118-110000-abcdef" }, { title: "Stray", command: "x", cwd: "/", background: false });
      await runs.tick();
      expect(sessions.forgotten).toEqual([]);
      sessions.end("run:stray:20261118-110000-abcdef", "exited", 0);
      await runs.tick();
      expect(sessions.forgotten).toEqual(["run:stray:20261118-110000-abcdef"]);
      expect(finished).toEqual([]);
    });
  });

  describe("overlap", () => {
    it("skip (the default): a run due while one goes is recorded skipped · previous run still going", async () => {
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 1 }\n") };
      load();
      await fresh("2026-11-18T12:59:30");
      await at("2026-11-18T13:00:00");
      await at("2026-11-18T13:01:00");
      expect(sessions.spawned).toHaveLength(1);
      expect(finished).toEqual([expect.objectContaining({ state: "skipped", reason: "previous run still going", startedAt: null, run: "20261118-120100-000002" })]);
      expect(lines).toContain("run check 20261118-120100-000002: skipped — previous run still going");
      expect(runs.jobRuns()[0]?.last).toMatchObject({ state: "skipped" });
    });

    it("parallel: another run starts beside it, as far as the low-priority slots go", async () => {
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 1 }\noverlap: parallel\nlow-priority: false\n") };
      load();
      await fresh("2026-11-18T12:59:30");
      await minutes("2026-11-18T13:02:00");
      expect(sessions.spawned).toHaveLength(3);
      expect(runs.active().map((run) => run.state)).toEqual(["running", "running", "running"]);
      files = { "low.md": script("Low", "schedule:\n  every: { minutes: 1 }\noverlap: parallel\n") };
      load();
      await minutes("2026-11-18T13:05:00");
      expect(runs.active().filter((run) => run.job === "low").map((run) => [run.state, run.waits])).toEqual([
        ["running", null],
        ["running", null],
        ["queued", { kind: "slot", ahead: 1 }],
      ]);
    });

    it("queue: one run waits and starts when the run going ends; a further one is skipped", async () => {
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 1 }\noverlap: queue\n") };
      load();
      await fresh("2026-11-18T12:59:30");
      await at("2026-11-18T13:00:00");
      await at("2026-11-18T13:01:00");
      expect(runs.active().map((run) => [run.run, run.state, run.session])).toEqual([
        ["20261118-120000-000001", "running", "run:check:20261118-120000-000001"],
        ["20261118-120100-000002", "queued", null],
      ]);
      expect(lines).toContain("run check 20261118-120100-000002: queued · after the previous run");
      await at("2026-11-18T13:02:00");
      expect(finished).toEqual([expect.objectContaining({ state: "skipped", reason: "a run is already queued" })]);
      sessions.end(sessions.latest("check"), "exited", 0);
      await at("2026-11-18T13:02:30");
      expect(runs.active().map((run) => [run.run, run.state])).toEqual([["20261118-120100-000002", "running"]]);
      expect(sessions.spawned.map((spawn) => spawn.owner.run)).toEqual(["20261118-120000-000001", "20261118-120100-000002"]);
      expect(started.map((run) => run.dueAt)).toEqual([Date.parse("2026-11-18T12:00:00.000Z"), Date.parse("2026-11-18T12:01:00.000Z")]);
    });

    it("a queued run whose job was disabled or removed meanwhile is skipped when its turn comes", async () => {
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 1 }\noverlap: queue\n") };
      load();
      await fresh("2026-11-18T12:59:30");
      await minutes("2026-11-18T13:01:00");
      files = { "check.md": script("Check", "schedule:\n  every: { minutes: 1 }\noverlap: queue\nenabled: false\n") };
      load();
      sessions.end(sessions.latest("check"), "exited", 0);
      await at("2026-11-18T13:01:10");
      expect(finished.map((record) => [record.state, record.reason])).toEqual([
        ["done", null],
        ["skipped", "its job is disabled"],
      ]);
    });
  });

  describe("Run now", () => {
    it("runs a script now (trigger manual), by id or name, as the job's overlap allows", async () => {
      now = new Date("2026-11-18T10:00:00");
      const result = await runs.runNow("BACKUP");
      expect(result).toMatchObject({ ok: true, run: { job: "backup", trigger: "manual", state: "running", dueAt: now.getTime() } });
      expect(sessions.spawned[0]?.command.env).toMatchObject({ POMADE_TRIGGER: "manual" });
      expect(await runs.runNow("backup")).toEqual({ ok: false, reason: '"Backup" is running, and its overlap is skip', going: "running" });
      expect(lines).toContain("job backup: Run now");
    });

    it("queues behind the run going with overlap queue, once", async () => {
      files = { "q.md": script("Q", "schedule:\n  daily: { at: 13:00 }\noverlap: queue\n") };
      load();
      await runs.runNow("q");
      expect(await runs.runNow("q")).toMatchObject({ ok: true, run: { state: "queued" } });
      expect(await runs.runNow("q")).toEqual({ ok: false, reason: '"Q" has a run queued already', going: "queued" });
    });

    it("a manual job never runs by itself, has no next run, and runs on Run now — its end fires the jobs that follow it", async () => {
      files = { "by-hand.md": script("By hand", ""), "then.md": script("Then", "after: { job: by-hand }\n") };
      load();
      await at("2026-11-18T12:59:00");
      await minutes("2026-11-19T13:05:00");
      expect(sessions.spawned).toEqual([]);
      expect(runs.nextUp()).toEqual([]);
      expect(runs.jobRuns().find((info) => info.job === "by-hand")).toMatchObject({ next: null, finished: false });
      expect(await runs.runNow("by-hand")).toMatchObject({ ok: true, run: { job: "by-hand", trigger: "manual", state: "running" } });
      sessions.end(sessions.latest("by-hand"), "exited", 0);
      await runs.tick();
      expect(finished.at(-1)).toMatchObject({ job: "by-hand", trigger: "manual", state: "done" });
      expect(runs.active()).toMatchObject([{ job: "then", trigger: "chain", cause: { kind: "chain", job: "by-hand", result: "done" } }]);
    });

    it("refuses what it cannot run, and says why", async () => {
      files = {
        "off.md": script("Off", "enabled: false\nschedule:\n  daily: { at: 13:00 }\n"),
        "bad.md": "---\nkind: script\n---\n",
        "agent.md": "---\nkind: agent\nname: Agent\nfolder: .\nagent: claude\nschedule:\n  daily: { at: 7:00 }\n---\nHi\n",
        "backup.md": script("Backup"),
      };
      load();
      expect(await runs.runNow("nope")).toEqual({ ok: false, reason: 'no job "nope"' });
      expect(await runs.runNow("off")).toEqual({ ok: false, reason: '"Off" is disabled in its file; enable it first' });
      expect(await runs.runNow("bad")).toMatchObject({ ok: false, reason: expect.stringContaining('the job "bad" is invalid') as string });
      // An agent job is queued behind the opening of Pomade (`agent-runs.test.ts`).
      expect(await runs.runNow("agent")).toMatchObject({ ok: true, run: { state: "queued", waits: { kind: "pomade" } } });
      sessions.following = false;
      expect(await runs.runNow("backup")).toEqual({ ok: false, reason: "the keeper is not connected" });
      sessions.following = true;
      sessions.refuse = "no such folder: /ws/Projects/x";
      expect(await runs.runNow("backup")).toEqual({ ok: false, reason: "cannot start — no such folder: /ws/Projects/x" });
      expect(sessions.spawned).toEqual([]);
    });
  });

  describe("records", () => {
    it("a restarted scheduler picks up the runs going and the ends that came while it was down, writing each record once", async () => {
      await at("2026-11-18T12:59:59");
      await at("2026-11-18T13:00:00");
      const id = sessions.latest("backup");
      await runs.close();
      sessions.end(id, "exited", 0);
      await open();
      expect(runs.active().map((run) => run.session)).toEqual([id]);
      await runs.tick();
      expect(await page()).toHaveLength(1);

      // A record already written by a scheduler that died before it updated its records.
      const done = store.saved.last.backup;
      if (done === undefined) throw new Error("no record");
      await runs.runNow("backup");
      const second = sessions.latest("backup");
      const before = structuredClone(store.saved);
      sessions.end(second, "exited", 0);
      await runs.tick();
      store.saved = before;
      await open();
      await runs.tick();
      expect((await page()).map((record) => record.run)).toEqual([second.slice(-22), done.run]);
      expect(runs.active()).toEqual([]);
    });

    it("finds a run going, the latest, or one in the history", async () => {
      await at("2026-11-18T12:59:59");
      await at("2026-11-18T13:00:00");
      const going = runs.active()[0];
      expect(await runs.find("backup", going?.run ?? "")).toEqual(going);
      sessions.end(sessions.latest("backup"), "exited", 0);
      await runs.tick();
      await runs.runNow("backup");
      sessions.end(sessions.latest("backup"), "crashed", 1);
      await runs.tick();
      expect(await runs.find("backup", going?.run ?? "")).toMatchObject({ state: "done" });
      expect(await runs.find("backup", "20000101-000000-000000")).toBeNull();
      expect(runs.logsInUse()).toEqual(new Set());
    });

    it("keeps its records in runs.json, and starts empty from a missing or broken file", async () => {
      const file = fileRunsStore(recordsFolderOf(dir), stateFolderOf(dir), (line) => lines.push(line));
      expect(await file.load()).toEqual({ active: [], last: {}, lookedAt: null, held: {}, guard: { fired: {}, paused: {} } });
      store.saved = { active: [], last: {}, lookedAt: null, held: {}, guard: { fired: {}, paused: {} } };
      await at("2026-11-18T12:59:59");
      await at("2026-11-18T13:00:00");
      file.save(store.saved);
      await file.flush();
      // The run going names its output log by job and run, and reads back with this Mac's path.
      expect(store.saved.active[0]?.log).toBe(logOf("backup", store.saved.active[0]?.run ?? ""));
      expect(await readFile(runsRecordPath(recordsFolderOf(dir)), "utf8")).toContain(`"log": "output/backup/${store.saved.active[0]?.run ?? ""}.log"`);
      expect(await file.load()).toEqual(store.saved);
      await writeFile(runsRecordPath(recordsFolderOf(dir)), "{ not json");
      expect(await file.load()).toEqual({ active: [], last: {}, lookedAt: null, held: {}, guard: { fired: {}, paused: {} } });
      expect(lines.at(-1)).toContain("is not readable JSON");
      await writeFile(runsRecordPath(recordsFolderOf(dir)), JSON.stringify({ active: [{ job: 1 }], last: { a: { nope: true } }, lookedAt: "soon", held: { a: "x" } }));
      expect(await file.load()).toEqual({ active: [], last: {}, lookedAt: null, held: {}, guard: { fired: {}, paused: {} } });
      // A run going as an older build kept it: what it lacks gets its default.
      const { lowPriority: _priority, cause: _cause, runAt: _at, deadline: _deadline, waits: _waits, limitHit: _limit, warnedAt: _warned, warningDismissed: _dismissed, missed: _missed, series: _series, ...older } = store.saved.active[0] ?? ({} as ActiveRun);
      await writeFile(runsRecordPath(recordsFolderOf(dir)), JSON.stringify({ active: [older], last: {} }));
      expect((await file.load()).active).toEqual(store.saved.active);
    });

    it("tells of every change", async () => {
      await at("2026-11-18T12:59:59");
      const before = changes;
      await at("2026-11-18T13:00:00");
      expect(changes).toBeGreaterThan(before);
    });
  });

  it("gives a run its context in the environment: the job, run, trigger, its project, a hook's context, a chain's parent", () => {
    files = { "one/web.md": "---\nkind: script\nname: Web\nproject: p1\nfolder: Projects/one\ncommand: ./x\nhook: { event: project-created }\n---\n" };
    load();
    const entry = snapshot.jobs[0];
    if (entry?.valid !== true) throw new Error("invalid");
    expect(runEnv(entry.job, "r1", "manual", "/ws/Projects/one", null)).toEqual({ POMADE_JOB: "one/web", POMADE_RUN_ID: "r1", POMADE_TRIGGER: "manual", POMADE_PROJECT: "p1", POMADE_PROJECT_PATH: "/ws/Projects/one" });
    expect(runEnv(entry.job, "r1", "manual", null, null)).toEqual({ POMADE_JOB: "one/web", POMADE_RUN_ID: "r1", POMADE_TRIGGER: "manual", POMADE_PROJECT: "p1" });
    expect(runEnv(entry.job, "r1", "hook", null, { kind: "hook", event: "session-finished", context: { POMADE_SESSION_ID: "s1", POMADE_AGENT: "claude" } })).toEqual({
      POMADE_JOB: "one/web",
      POMADE_RUN_ID: "r1",
      POMADE_TRIGGER: "hook",
      POMADE_PROJECT: "p1",
      POMADE_SESSION_ID: "s1",
      POMADE_AGENT: "claude",
    });
    expect(runEnv(entry.job, "r1", "chain", null, { kind: "chain", job: "pull", name: "Pull", run: "r0", result: "failed" })).toEqual({
      POMADE_JOB: "one/web",
      POMADE_RUN_ID: "r1",
      POMADE_TRIGGER: "chain",
      POMADE_PROJECT: "p1",
      POMADE_PARENT_JOB: "pull",
      POMADE_PARENT_RUN_ID: "r0",
      POMADE_PARENT_RESULT: "failed",
    });
  });

  it("runs a project job with its project's path", async () => {
    files = { "one/web.md": "---\nkind: script\nname: Web\nproject: p1\nfolder: Projects/one\ncommand: ./x\nhook: { event: project-created }\nlow-priority: false\n---\n" };
    load();
    await runs.runNow("web");
    expect(sessions.spawned[0]?.command).toMatchObject({ background: false, env: { POMADE_PROJECT: "p1", POMADE_PROJECT_PATH: "/ws/Projects/one" } });
  });

  describe("git runs", () => {
    const NOTES = "---\nkind: git\nname: Commit notes\ngit: { operation: commit-push, repos: [notes] }\nschedule:\n  daily: { at: [13:00, 20:00] }\n---\n";
    const RUN = "20261118-120000-000001";
    const ID = `run:notes:${RUN}`;
    /** A run started at 12:00 local (Run now, a hook): its id is in UTC. */
    const NOW = "20261118-110000-000001";
    const NOW_ID = `run:notes:${NOW}`;
    const result = (status: "done" | "failed", reason: string | null = null): GitRunOutput => ({
      op: "commit-push",
      job: "Commit notes",
      at: "2026-11-18T12:00:01.000Z",
      results: [
        {
          repo: "notes",
          path: "/ws/notes",
          op: "commit-push",
          status,
          reason,
          steps: [{ step: "commit", outcome: "done", detail: "committed a1b2c3d (1 file)" }],
          commit: status === "done" ? "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678" : null,
        },
      ],
    });
    const resultFile = (run = RUN): string => join(dir, "output", "notes", `${run}.json`);

    beforeEach(async () => {
      await mkdir(join(dir, "bin"), { recursive: true });
      await writeFile(join(dir, "bin", "pomade-git"), "#!/bin/sh\n", { mode: 0o755 });
      files = { "notes.md": NOTES, "backup.md": script("Backup", "after: { job: notes, result: failed }\n") };
      load();
    });

    it("runs pomade-git in the workspace root at normal priority, its JSON into the run's file, and records the result per repo", async () => {
      await at("2026-11-18T12:59:59");
      await at("2026-11-18T13:00:00");
      expect(sessions.spawned).toEqual([
        {
          owner: { kind: "run", job: "notes", run: RUN },
          command: {
            title: "Commit notes",
            command: `'${join(dir, "bin", "pomade-git")}' 'commit-push' 'notes' '--json' '--job' 'Commit notes' > '${resultFile()}'`,
            cwd: WS,
            env: { POMADE_JOB: "notes", POMADE_RUN_ID: RUN, POMADE_TRIGGER: "scheduled", POMADE_WORKSPACE: WS },
            background: false,
          },
        },
      ]);
      expect(runs.active()).toMatchObject([{ kind: "git", folder: "", state: "running" }]);
      expect(runs.logsInUse()).toEqual(new Set([logOf("notes", RUN), resultFile()]));
      await writeFile(resultFile(), JSON.stringify(result("done")));
      sessions.end(ID, "exited", 0);
      await at("2026-11-18T13:00:03");
      expect(await page()).toEqual([
        expect.objectContaining({ kind: "git", state: "done", reason: null, exitCode: 0, git: result("done"), lastLines: ["notes · committed a1b2c3d"] }),
      ]);
      await expect(access(resultFile())).rejects.toThrow();
      // Its skip default: a missed 20:00 is missed · skipped, never caught up.
      await at("2026-11-18T21:00:00");
      expect(sessions.spawned).toHaveLength(1);
      expect((await page())[0]).toMatchObject({ state: "missed", reason: "skipped", dueAt: new Date("2026-11-18T20:00:00").getTime() });
    });

    it("a failed repo fails the run with its reason, and fires the chains that follow a failure", async () => {
      await runs.runNow("notes");
      await writeFile(resultFile(NOW), JSON.stringify(result("failed", "Their changes conflict with yours in notes.md.")));
      sessions.end(NOW_ID, "crashed", 1);
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "failed", reason: "notes: Their changes conflict with yours in notes.md.", exitCode: 1, trigger: "manual" });
      expect(sessions.spawned.map((spawn) => spawn.owner.job)).toEqual(["notes", "backup"]);
      expect(sessions.spawned[1]?.command.env).toMatchObject({ POMADE_PARENT_JOB: "notes", POMADE_PARENT_RESULT: "failed" });
    });

    it("no result file is a failed run that says so, its output's last lines kept", async () => {
      await runs.runNow("notes");
      await writeLog("notes", NOW, "pomade-git: something broke\r\n");
      sessions.end(NOW_ID, "crashed", 1);
      await runs.tick();
      expect(finished[0]).toMatchObject({ state: "failed", reason: "pomade-git gave no result (exit 1)", git: null, lastLines: ["pomade-git: something broke"] });
    });

    it("without pomade-git in Pomade's command folder, the run fails without starting", async () => {
      await rm(join(dir, "bin", "pomade-git"));
      expect(await runs.runNow("notes")).toEqual({ ok: false, reason: `cannot start — pomade-git is not in Pomade's command folder (${join(dir, "bin", "pomade-git")}); Pomade puts it there when it starts` });
      expect(finished[0]).toMatchObject({ job: "notes", state: "failed", startedAt: null });
      // A start that failed is a failure: the chains that follow one fire.
      expect(sessions.spawned.map((spawn) => spawn.owner.job)).toEqual(["backup"]);
    });

    it("fires from a hook and from a chain like a script", async () => {
      files = {
        "notes.md": NOTES.replace("schedule:\n  daily: { at: [13:00, 20:00] }", "hook: { event: login }"),
        "push.md": "---\nkind: git\nname: Push\ngit: { operation: push, repos: [notes] }\nafter: { job: notes }\n---\n",
      };
      load();
      sessions.keeperStarted = false;
      await runs.hook({ event: "login", project: null, agent: null, status: null, context: {} });
      expect(runs.active()).toMatchObject([{ job: "notes", trigger: "hook", state: "running" }]);
      await writeFile(resultFile(NOW), JSON.stringify(result("done")));
      sessions.end(NOW_ID, "exited", 0);
      await runs.tick();
      expect(runs.active()).toMatchObject([{ job: "push", trigger: "chain", kind: "git", cause: { kind: "chain", job: "notes", result: "done" } }]);
    });

    it("a scheduler restarted mid-run records the run once, from the result pomade-git left", async () => {
      await runs.runNow("notes");
      await runs.close();
      await writeFile(resultFile(NOW), JSON.stringify(result("done")));
      sessions.end(NOW_ID, "exited", 0);
      await open();
      await runs.tick();
      await runs.close();
      await open();
      await runs.tick();
      expect(await page()).toEqual([expect.objectContaining({ run: NOW, state: "done", git: result("done") })]);
    });
  });
});
