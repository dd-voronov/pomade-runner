// The agent skill (`app/skills/pomade-runner-jobs/`: `SKILL.md` and its reference files) against the
// code. Its examples are real job files, checked by the validator; its links resolve; and every name
// an agent may write or call — a field, a value, a hook event and filter, a schedule shape, a
// setting, a command — is mentioned in it, so a feature added to the format or the command fails
// here until the skill teaches it.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { readFrontmatter, WORKSPACE_PROJECT_ID } from "pomade-kit/protocol";
import { SHAPE_KEYS } from "pomade-kit/schedule";
import { describe, expect, it } from "vitest";

import manifest from "../../app/manifest.json" with { type: "json" };
import { RUN_TRIGGERS } from "../scheduler/model";
import { SETTINGS_FIELDS } from "../scheduler/settings";
import { checkJobs } from "./check";
import { MISSED_CHOICES, USAGE } from "./cli/cli";
import { formatJobError } from "./format";
import {
  CHAIN_RESULTS,
  GIT_OPERATIONS,
  HOOK_EVENTS,
  HOOK_FILTERS,
  JOB_KINDS,
  JOBS_FOLDER,
  MISSED_POLICIES,
  NOTIFY_VALUES,
  OVERLAP_POLICIES,
  SERVICE_ACTIONS,
  SERVICE_STARTS,
  SESSION_STATUSES,
  STARTED_BY,
} from "./model";
import { FIELD_KINDS } from "./parse";

const SKILL_FOLDER = manifest.skills[0] ?? "";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../app", SKILL_FOLDER);

/** Every file of the skill, by its path inside the skill's folder. */
function skillFiles(base = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(join(ROOT, base), { withFileTypes: true })) {
    const path = base === "" ? entry.name : `${base}/${entry.name}`;
    if (entry.isDirectory()) for (const [inner, text] of skillFiles(path)) files.set(inner, text);
    else files.set(path, readFileSync(join(ROOT, path), "utf8"));
  }
  return files;
}

const FILES = skillFiles();
const SKILL = FILES.get("SKILL.md") ?? "";
const ALL = [...FILES.values()].join("\n");

/** Every `File: \`<path>\`` line followed by a ```markdown block, in every file of the skill. */
function examples(): Array<{ path: string; text: string }> {
  return [...ALL.matchAll(/^File: `([^`]+)`\n\n```markdown\n([\s\S]*?)```$/gm)].map((m) => ({ path: m[1] ?? "", text: m[2] ?? "" }));
}

/** Every word the skill writes as code — in a code span or a fenced block — so prose such as
 *  "done" or "skip" in a sentence never counts as teaching the value. */
const CODE_WORDS = new Set(
  [...ALL.matchAll(/```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/g)].flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^\w-]+/)).filter((word) => word !== ""),
);
const mentioned = (name: string): boolean => CODE_WORDS.has(name);

describe("the pomade-runner-jobs skill", () => {
  it("is the skill the manifest ships, named after its folder, with a description", () => {
    expect(SKILL_FOLDER).toBe("skills/pomade-runner-jobs");
    const read = readFrontmatter(SKILL);
    expect("frontmatter" in read ? read.frontmatter : read).toMatchObject({ name: "pomade-runner-jobs", description: expect.stringContaining("pomade-runner check") as string });
    const description = "frontmatter" in read ? String(read.frontmatter?.description) : "";
    expect(description.length).toBeLessThanOrEqual(1024);
  });

  it("links from SKILL.md to every reference file, and every link inside it resolves", () => {
    const others = [...FILES.keys()].filter((path) => path !== "SKILL.md" && path !== ".DS_Store");
    for (const path of others) expect(SKILL, `SKILL.md links ${path}`).toContain(`](${path})`);
    for (const [path, text] of FILES) {
      for (const [, target] of text.matchAll(/\]\(([^)#\s]+\.md)\)/g)) {
        expect(FILES.has(normalize(join(dirname(path), target ?? ""))), `${path} links ${target}`).toBe(true);
      }
    }
  });

  it("has one example per kind, and its examples together are a valid jobs folder where they say they live", () => {
    const files = examples();
    expect(files.length).toBeGreaterThanOrEqual(JOB_KINDS.length);
    for (const { path } of files) expect(path.startsWith(`${JOBS_FOLDER}/`)).toBe(true);
    const snapshot = checkJobs(
      files.map(({ path, text }) => ({ path: path.slice(JOBS_FOLDER.length + 1), text })),
      { workspace: null, projects: [{ id: "V1StGXR8_Z5jdHi6B-myT", name: "Blog Helper", root: "Projects/blog" }] },
    );
    const problems = snapshot.jobs.flatMap((entry) => (entry.valid ? [] : entry.invalid.errors.map((e) => formatJobError(e))));
    expect(problems).toEqual([]);
    const kinds = new Set(snapshot.jobs.map((entry) => (entry.valid ? entry.job.kind : null)));
    expect([...kinds].sort()).toEqual([...JOB_KINDS].sort());
    const triggers = new Set(snapshot.jobs.flatMap((entry) => (entry.valid && entry.job.kind !== "service" ? [entry.job.trigger.kind] : [])));
    expect([...triggers].sort()).toEqual(["chain", "hook", "manual", "schedule"]);
  });

  it("shows one example of every kind in SKILL.md itself", () => {
    for (const kind of JOB_KINDS) expect(SKILL).toMatch(new RegExp(`^kind: ${kind}$`, "m"));
  });

  it("tells the agent to run pomade-runner check", () => {
    expect(SKILL).toContain("pomade-runner check");
  });
});

describe("the skill keeps up with the code", () => {
  /** The schedule shapes a job takes: the format's, less the ones a job refuses. */
  const JOB_SHAPES = SHAPE_KEYS.filter((shape) => shape !== "after-completion" && shape !== "always");
  const vocabulary: Record<string, readonly string[]> = {
    "job field": Object.keys(FIELD_KINDS),
    "job kind": JOB_KINDS,
    "notify value": NOTIFY_VALUES,
    "service start": SERVICE_STARTS,
    "chain result": CHAIN_RESULTS,
    "chain action of a service": SERVICE_ACTIONS,
    "missed policy": MISSED_POLICIES,
    "overlap policy": OVERLAP_POLICIES,
    "git operation": GIT_OPERATIONS,
    "hook event": HOOK_EVENTS,
    "hook filter": [...new Set(Object.values(HOOK_FILTERS).flatMap((f) => [...f.optional, ...f.required]))],
    "session status": SESSION_STATUSES,
    "started-by value": STARTED_BY,
    "Workspace project id": [WORKSPACE_PROJECT_ID],
    "schedule shape": JOB_SHAPES,
    "run trigger (POMADE_TRIGGER)": RUN_TRIGGERS,
    "setting": Object.keys(SETTINGS_FIELDS),
    "missed choice": MISSED_CHOICES,
  };

  for (const [what, names] of Object.entries(vocabulary)) {
    it(`mentions every ${what}`, () => {
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((name) => !mentioned(name))).toEqual([]);
    });
  }

  it("mentions every command the help lists", () => {
    const commands = [...USAGE.matchAll(/^ {2}pomade-runner (\S+)/gm)].map((m) => m[1] ?? "").filter((c) => c !== "--help");
    expect(commands.length).toBeGreaterThan(10);
    expect(commands.filter((command) => !ALL.includes(`pomade-runner ${command}`))).toEqual([]);
  });
});
