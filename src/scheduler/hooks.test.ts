// Hook matching: an event fires the jobs whose hook names it and whose filters it passes.

import { describe, expect, it } from "vitest";

import { WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";

import { checkJobs } from "../jobs/check";
import { hooked, LOGIN, POMADE_STARTED, projectFiring, sessionFiring, type HookFiring } from "./hooks";
import { runTriggerWords } from "./model";

const script = (name: string, hook: string, extra = ""): string => `---\nkind: script\nname: ${name}\nfolder: .\ncommand: ./x.sh\nhook: ${hook}\n${extra}---\n`;

const snapshot = checkJobs(
  Object.entries({
    "login.md": script("Login", "{ event: login }"),
    "login-off.md": script("Login off", "{ event: login }", "enabled: false\n"),
    "started.md": script("Started", "{ event: pomade-started }"),
    "created.md": script("Created", "{ event: project-created }"),
    "first-any.md": script("First any", "{ event: project-first-open }"),
    "first-p1.md": script("First p1", "{ event: project-first-open, project: p1 }"),
    "finished-any.md": script("Finished any", "{ event: session-finished }"),
    "finished-claude-p1.md": script("Finished claude p1", "{ event: session-finished, project: p1, agent: claude }"),
    "finished-workspace.md": script("Finished workspace", `{ event: session-finished, project: ${WORKSPACE_PROJECT_ID} }`),
    "status-done-workspace.md": script("Status done workspace", `{ event: session-status, status: done, project: ${WORKSPACE_PROJECT_ID} }`),
    "status-done.md": script("Status done", "{ event: session-status, status: done }"),
    "status-done-codex.md": script("Status done codex", "{ event: session-status, status: done, agent: codex }"),
    "scheduled.md": "---\nkind: script\nname: Scheduled\nfolder: .\ncommand: ./x.sh\nschedule:\n  daily: { at: 7:00 }\n---\n",
    "agent.md": "---\nkind: agent\nname: Agent\nfolder: .\nagent: claude\nhook: { event: login }\n---\nGo.\n",
    "pull.md": "---\nkind: git\nname: Pull\ngit: { operation: pull, repos: [notes] }\nhook: { event: login }\n---\n",
  }).map(([path, text]) => ({ path, text })),
  { workspace: "/ws", projects: [{ id: "p1", name: "One", root: "Projects/one" }] },
);

const event = (firing: Partial<HookFiring> & Pick<HookFiring, "event">): string[] => hooked(snapshot, { project: null, agent: null, status: null, context: {}, ...firing }).map((job) => job.id);

describe("hooks", () => {
  it("every file is valid", () => {
    expect(snapshot.jobs.filter((entry) => !entry.valid)).toEqual([]);
  });

  it("login fires the enabled scripts, agent and git jobs on login, and nothing else", () => {
    expect(hooked(snapshot, LOGIN).map((job) => job.id)).toEqual(["agent", "login", "pull"]);
    expect(LOGIN).toEqual({ event: "login", project: null, agent: null, status: null, context: {} });
  });

  it("an event without filters fires its jobs", () => {
    expect(event({ event: "pomade-started" })).toEqual(["started"]);
    expect(event({ event: "project-created", project: "p9" })).toEqual(["created"]);
  });

  it("a project filter takes its project; none takes any", () => {
    expect(event({ event: "project-first-open", project: "p1" })).toEqual(["first-any", "first-p1"]);
    expect(event({ event: "project-first-open", project: "p2" })).toEqual(["first-any"]);
  });

  it("project and agent filters must both pass", () => {
    expect(event({ event: "session-finished", project: "p1", agent: "claude" })).toEqual(["finished-any", "finished-claude-p1"]);
    expect(event({ event: "session-finished", project: "p1", agent: "codex" })).toEqual(["finished-any"]);
    expect(event({ event: "session-finished", project: null, agent: "claude" })).toEqual(["finished-any"]);
  });

  it("an agent session hook's Workspace filter takes the sessions with no project and no session in a project", () => {
    expect(event({ event: "session-finished", project: WORKSPACE_PROJECT_ID })).toEqual(["finished-any", "finished-workspace"]);
    expect(event({ event: "session-finished", project: "p1" })).toEqual(["finished-any"]);
    expect(event({ event: "session-status", status: "done", project: WORKSPACE_PROJECT_ID })).toEqual(["status-done-workspace", "status-done"]);
    expect(event({ event: "session-status", status: "done", project: "p1" })).toEqual(["status-done"]);
  });

  it("a status hook fires on its status only", () => {
    expect(event({ event: "session-status", status: "done", agent: "codex" })).toEqual(["status-done-codex", "status-done"]);
    expect(event({ event: "session-status", status: "done", agent: "claude" })).toEqual(["status-done"]);
    expect(event({ event: "session-status", status: "on-hold" })).toEqual([]);
  });

  it("Pomade's events as the firing path takes them: the project's id for the filter, its id and folder for the runs, its name for the cause", () => {
    expect(hooked(snapshot, POMADE_STARTED).map((job) => job.id)).toEqual(["started"]);
    const one = { id: "p1", name: "One", root: "Projects/one" };
    const opened = projectFiring("project-first-open", one, "/ws");
    expect(opened).toEqual({ event: "project-first-open", project: "p1", agent: null, status: null, context: { POMADE_PROJECT: "p1", POMADE_PROJECT_PATH: "/ws/Projects/one" }, projectName: "One" });
    expect(hooked(snapshot, opened).map((job) => job.id)).toEqual(["first-any", "first-p1"]);
    expect(projectFiring("project-created", one, null).context).toEqual({ POMADE_PROJECT: "p1" });
    expect(hooked(snapshot, projectFiring("project-created", one, "/ws")).map((job) => job.id)).toEqual(["created"]);
  });

  it("a hook run's cause in words: the event, and its project by the name it had", () => {
    const hook = (event: HookFiring["event"], projectName?: string): string => runTriggerWords({ trigger: "hook", cause: { kind: "hook", event, context: {}, ...(projectName === undefined ? {} : { projectName }) } });
    expect(hook("login")).toBe("hook: Mac login");
    expect(hook("pomade-started")).toBe("hook: Pomade started");
    expect(hook("project-first-open", "blog")).toBe("hook: first open of blog");
    expect(hook("project-first-open")).toBe("hook: first open of a project");
    expect(hook("project-created", "blog")).toBe("hook: project blog created");
    expect(hook("project-created")).toBe("hook: project created");
    expect(hook("session-finished", "One")).toBe("hook: agent session finished");
    expect(hook("session-status")).toBe("hook: session status changed");
    const marked = (status: string): string => runTriggerWords({ trigger: "hook", cause: { kind: "hook", event: "session-status", context: { POMADE_SESSION_STATUS: status } } });
    expect(["done", "on-hold", "finished", "done-skip", "active", "parked"].map(marked)).toEqual(["hook: session marked Done", "hook: session marked On hold", "hook: session marked Finished", "hook: session marked Done–skip/Failed", "hook: session marked Active", "hook: session status changed"]);
  });

  it("the agents' events as the firing path takes them: the session's project, agent and new status for the filters, the session for the runs", () => {
    const session = { sessionId: "s-1", agent: "claude", project: { id: "p1", root: "Projects/one" }, transcript: "/t/s-1.jsonl", status: "done" as const, startedByRunner: false, job: null };
    const finished = sessionFiring("session-finished", session, "/ws", "One");
    expect(finished).toEqual({
      event: "session-finished",
      project: "p1",
      agent: "claude",
      status: null,
      context: { POMADE_PROJECT: "p1", POMADE_PROJECT_PATH: "/ws/Projects/one", POMADE_SESSION_ID: "s-1", POMADE_AGENT: "claude", POMADE_SESSION_STATUS: "done", POMADE_SESSION_TRANSCRIPT: "/t/s-1.jsonl" },
      projectName: "One",
      startedBy: "manual",
    });
    expect(hooked(snapshot, finished).map((job) => job.id)).toEqual(["finished-any", "finished-claude-p1"]);
    const status = sessionFiring("session-status", { ...session, agent: "codex", project: null }, "/ws", null);
    expect(status).toEqual({ event: "session-status", project: WORKSPACE_PROJECT_ID, agent: "codex", status: "done", context: { POMADE_SESSION_ID: "s-1", POMADE_AGENT: "codex", POMADE_SESSION_STATUS: "done", POMADE_SESSION_TRANSCRIPT: "/t/s-1.jsonl" } });
    expect(hooked(snapshot, status).map((job) => job.id)).toEqual(["status-done-codex", "status-done-workspace", "status-done"]);
    expect(hooked(snapshot, sessionFiring("session-finished", { ...session, project: null }, "/ws", null)).map((job) => job.id)).toEqual(["finished-any", "finished-workspace"]);
    expect(sessionFiring("session-status", session, null, null).context.POMADE_PROJECT_PATH).toBeUndefined();
    expect(sessionFiring("session-status", session, null, null).projectName).toBeUndefined();
  });
});

describe("Agent session finished: who started the session", () => {
  const agent = (name: string, hook: string): string => `---\nkind: agent\nname: ${name}\nfolder: .\nagent: claude\nhook: ${hook}\n---\nGo.\n`;
  const jobs = checkJobs(
    Object.entries({
      "manual.md": script("Manual", "{ event: session-finished }"),
      "runner-script.md": script("Runner script", "{ event: session-finished, started-by: [runner] }"),
      "both-script.md": script("Both script", "{ event: session-finished, started-by: [manual, runner] }"),
      "follower.md": agent("Follower", "{ event: session-finished, started-by: [runner] }"),
      "follower-two.md": agent("Follower two", "{ event: session-finished, started-by: [manual, runner] }"),
      "person-agent.md": agent("Person agent", "{ event: session-finished }"),
      "plain.md": agent("Plain", "{ event: login }"),
      "status.md": script("Status", "{ event: session-status, status: done }"),
    }).map(([path, text]) => ({ path, text })),
    { workspace: "/ws", projects: [] },
  );
  const session = { sessionId: "s-1", agent: "claude", project: null, transcript: "/t/s-1.jsonl", status: "done" as const };
  const fired = (startedByRunner: boolean, job: string | null, event: "session-finished" | "session-status" = "session-finished"): string[] =>
    hooked(jobs, sessionFiring(event, { ...session, startedByRunner, job }, "/ws", null)).map((one) => one.id).sort();

  it("every file is valid", () => {
    expect(jobs.jobs.filter((entry) => !entry.valid)).toEqual([]);
  });

  it("a session the person started fires the hooks that take Manual — the default", () => {
    expect(fired(false, null)).toEqual(["both-script", "follower-two", "manual", "person-agent"]);
  });

  it("a session Runner started fires only the hooks that take Runner", () => {
    expect(fired(true, "Plain")).toEqual(["both-script", "follower", "follower-two", "runner-script"]);
  });

  it("a session of an agent job that follows Runner's sessions fires no agent job: neither itself nor another that follows", () => {
    expect(fired(true, "Follower")).toEqual(["both-script", "runner-script"]);
    expect(fired(true, "Follower two")).toEqual(["both-script", "runner-script"]);
  });

  it("a session of an agent job the person's sessions fire, or of a job that follows nothing, still fires the followers", () => {
    expect(fired(true, "Person agent")).toEqual(["both-script", "follower", "follower-two", "runner-script"]);
    expect(fired(true, "A job that is gone")).toEqual(["both-script", "follower", "follower-two", "runner-script"]);
    expect(fired(true, null)).toEqual(["both-script", "follower", "follower-two", "runner-script"]);
  });

  it("a status change fires whoever started the session", () => {
    expect(fired(true, "Follower", "session-status")).toEqual(["status"]);
    expect(fired(false, null, "session-status")).toEqual(["status"]);
  });

  it("the firing names the origin and, for Runner's, the job", () => {
    expect(sessionFiring("session-finished", { ...session, startedByRunner: true, job: "Plain" }, null, null)).toMatchObject({ startedBy: "runner", startedByJob: "Plain" });
    expect(sessionFiring("session-finished", { ...session, startedByRunner: false, job: null }, null, null)).toMatchObject({ startedBy: "manual" });
    expect(sessionFiring("session-status", { ...session, startedByRunner: true, job: "Plain" }, null, null).startedBy).toBeUndefined();
  });
});
