import { checkQuickActionChoices, checkQuickActionRun } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import { checkJobs } from "../jobs/check";
import type { JobsSnapshot } from "../jobs/model";
import type { ActiveRun, Waits } from "./model";
import { quickActionAnswer, quickActionJob, quickActionJobs } from "./quick-actions";

const PROJECTS = [
  { id: "p1", name: "Blog", root: "Projects/blog" },
  { id: "p2", name: "Shop", root: "Projects/shop" },
];
const script = (name: string, project?: string): string =>
  `---\nkind: script\nname: ${name}\n${project === undefined ? "" : `project: ${project}\n`}folder: .\ncommand: ./x.sh\nschedule:\n  daily: { at: 3:00 }\n---\n`;
const snapshotOf = (files: Record<string, string>): JobsSnapshot =>
  checkJobs(Object.entries(files).map(([path, text]) => ({ path, text })), { workspace: "/ws", projects: PROJECTS });

const run = (state: "running" | "queued", waits: Waits | null = null): ActiveRun => ({
  job: "backup",
  name: "Backup",
  kind: "script",
  project: null,
  folder: "",
  run: "20261117-120000-abcdef",
  trigger: "manual",
  cause: null,
  dueAt: 1,
  agent: null,
  missed: null,
  series: null,
  state,
  lowPriority: true,
  runAt: null,
  deadline: null,
  waits,
  startedAt: null,
  session: null,
  log: null,
  limitHit: null,
  warnedAt: null,
  warningDismissed: false,
});

describe("quickActionJobs", () => {
  it("lists every job by its name, in the names' order, a broken one too; none is an empty list", () => {
    const choices = quickActionJobs(snapshotOf({ "z.md": script("Backup"), "blog/a.md": script("Tidy drafts", "p1"), "broken.md": "---\nkind: service\n---\n" }), PROJECTS);
    expect(choices).toEqual([
      { value: "z", label: "Backup" },
      { value: "broken", label: "broken" },
      { value: "blog/a", label: "Tidy drafts" },
    ]);
    expect(checkQuickActionChoices(choices)).toEqual({ ok: true, choices });
    expect(quickActionJobs(snapshotOf({}), PROJECTS)).toEqual([]);
  });

  it("tells jobs of one name apart by their project, and by their id within one project", () => {
    const labels = (files: Record<string, string>): string[] => quickActionJobs(snapshotOf(files), PROJECTS).map((choice) => choice.label);
    expect(labels({ "backup.md": script("Backup"), "blog/backup.md": script("backup", "p1"), "note.md": script("Note") })).toEqual(["backup · Blog", "Backup · Workspace", "Note"]);
    expect(labels({ "shop/a.md": script("Backup", "p2"), "shop/b.md": script("Backup", "p2"), "backup.md": script("Backup") })).toEqual(["Backup · shop/a", "Backup · shop/b", "Backup · Workspace"]);
  });
});

describe("quickActionJob", () => {
  const snapshot = snapshotOf({ "backup.md": script("Backup"), "blog/nightly.md": script("Old", "p1") });
  const formerIds = (job: string): string[] => (job === "blog/nightly" ? ["site/nightly"] : []);

  it("finds the job by its id, or by the id it had before its project moved", () => {
    expect(quickActionJob(snapshot, "backup", formerIds)).toEqual({ id: "backup", name: "Backup" });
    expect(quickActionJob(snapshot, "site/nightly", formerIds)).toEqual({ id: "blog/nightly", name: "Old" });
  });

  it("finds none once the job is gone, even when another job has that id as its name", () => {
    expect(quickActionJob(snapshot, "old", formerIds)).toBeNull();
  });
});

describe("quickActionAnswer", () => {
  const said = (result: Parameters<typeof quickActionAnswer>[1]): unknown => {
    const answer = quickActionAnswer("Backup", result);
    expect(checkQuickActionRun(answer)).toEqual({ ok: true, answer });
    return answer.message;
  };

  it("says started, queued and what for, or already going", () => {
    expect(said({ ok: true, run: run("running") })).toBe("Backup started");
    expect(said({ ok: true, run: run("queued", { kind: "previous-run" }) })).toBe("Backup queued · after the previous run");
    expect(said({ ok: true, run: run("queued", { kind: "slot", ahead: 2 }) })).toBe("Backup queued · 2 ahead");
    expect(said({ ok: false, reason: '"Backup" is running, and its overlap is skip', going: "running" })).toBe("Backup is already running");
    expect(said({ ok: false, reason: '"Backup" has a run queued already', going: "queued" })).toBe("Backup is already queued");
  });

  it("throws any other refusal, in words", () => {
    expect(() => quickActionAnswer("Backup", { ok: false, reason: "the keeper is not connected" })).toThrow("Could not run Backup: the keeper is not connected");
  });
});
