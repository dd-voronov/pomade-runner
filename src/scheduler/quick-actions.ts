// The quick action Run a job (the manifest's `quickActions`): the jobs a button can be set to, and
// what a click on one did, in words for Pomade's confirmation or error. Pure.

import type { QuickActionChoice, QuickActionRunAnswer } from "pomade-kit/protocol";

import { entryId, type JobEntry, type JobsSnapshot, type ProjectRecord } from "../jobs/model";
import { runWords, type RunActionResult } from "./model";

/** A job's name: its file's, or its id while the file gives none. */
const nameOf = (entry: JobEntry): string => (entry.valid ? entry.job.name : (entry.invalid.name ?? entry.invalid.id));

/** Every job by its name, in the names' order — one whose file has errors too: a button set to it
 *  works again once the file is fixed. Jobs that share a name (an error the checker reports on each)
 *  carry their project, and their ids when that is the same too. */
export function quickActionJobs(snapshot: JobsSnapshot, projects: readonly ProjectRecord[]): QuickActionChoice[] {
  const jobs = snapshot.jobs.map((entry) => {
    const project = entry.valid ? entry.job.project : entry.invalid.project;
    const projectName = project === null ? "Workspace" : (projects.find((candidate) => candidate.id === project)?.name ?? project);
    return { value: entryId(entry), name: nameOf(entry), withProject: `${nameOf(entry)} · ${projectName}` };
  });
  const shared = (key: "name" | "withProject", text: string): boolean => jobs.filter((job) => job[key].toLowerCase() === text.toLowerCase()).length > 1;
  return jobs
    .map(({ value, name, withProject }) => ({ value, label: !shared("name", name) ? name : !shared("withProject", withProject) ? withProject : `${name} · ${value}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The job a button is set to: by its id alone, or by an id it had before its project moved
 *  (`formerIds`). Never by a name: a button whose job is gone runs no other job. */
export function quickActionJob(snapshot: JobsSnapshot, id: string, formerIds: (job: string) => readonly string[]): { id: string; name: string } | null {
  const entry = snapshot.jobs.find((candidate) => entryId(candidate) === id) ?? snapshot.jobs.find((candidate) => formerIds(entryId(candidate)).includes(id));
  return entry === undefined ? null : { id: entryId(entry), name: nameOf(entry) };
}

/** What Run now did, as the button's confirmation: started, queued — and what for — or already going.
 *  Any other refusal is thrown, its reason in words. */
export function quickActionAnswer(name: string, result: RunActionResult): QuickActionRunAnswer {
  if (!result.ok) {
    if (result.going === undefined) throw new Error(`Could not run ${name}: ${result.reason}`);
    return { message: `${name} is already ${result.going}` };
  }
  return { message: "run" in result && result.run.state === "queued" ? `${name} ${runWords(result.run)}` : `${name} started` };
}
