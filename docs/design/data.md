---
doc: docs/design/data.md
audience: engineers, product
holds: which workspace the scheduler runs on, the one-time move of the records, and a project renamed or moved
kind: reference
---

# Runner design — The workspace and the records

Part of Runner's design; [ARCHITECTURE](../ARCHITECTURE.md) is the map and says which design page holds what. A
name in quotes ("Sessions") is a section of ARCHITECTURE or a bold heading of a design page.

**The workspace.** The scheduler, the keeper it starts and the command learn the workspace the one
way the platform gives: `POMADE_WORKSPACE`, else the workspace pointer in Pomade's home
(`pomade-kit`'s `resolveWorkspace()`). The scheduler runs on one workspace at a time
(`src/scheduler/workspace-follow.ts`), looking again every tick:
- **None known** — Pomade never recorded one: the scheduler waits. It serves no control socket,
  starts no keeper and writes nothing anywhere; its log says once that it waits. With no workspace
  there are no jobs, so waiting loses nothing. It starts once one is recorded.
- **Another one recorded:** the scheduler stops — the keeper and its sessions keep running — and
  starts again on the new workspace, with that workspace's records; the time since that
  workspace's last alive time is missed and goes to each job's policy. A pointer that goes away
  leaves the scheduler where it is.

**The one-time move** (`src/scheduler/records-move.ts`). At every start, before its records load,
the scheduler moves what the state folder still holds of the records — history, `runs.json`,
`switch.json`, `needs-you.json`, the services the Owner stopped, and the output logs of the runs
already finished — into the workspace's records folder:
- every file reaches its place whole (a temporary file renamed, a log renamed) before its source
  goes, so a move stopped at any point loses nothing and the next start finishes it; with nothing
  left to move it only looks;
- a moved record names its log by job and run; a run going at that moment keeps writing its log in
  the state folder and moves it at its end; services' logs and git results stay;
- what the workspace already holds stays: a day of history both have gets the lines it lacks; a
  `runs.json`, `switch.json` or `needs-you.json` already there is the workspace's own, and this
  Mac's is left in the state folder, unread; the stopped services are read out of the state
  folder's `services.json`, which stays for its crash counts, unless the workspace has its list;
- a file that cannot move is said in the scheduler's log and tried again at the next start.

Two Macs running the same workspace at once is not handled here (`P-008`).

A project renamed or moved in Pomade (`project.renamed`; `src/scheduler/project-moves.ts`): its jobs
are bound to it by the stable id, so they keep working, and what names its folder follows it. The
scheduler compares Pomade's projects as it reads them with the ones it read before — on
`project.renamed`, and on every connection, so a move made while it was down is followed too — and
for each project whose folder changed, one after another:
- every job file whose `folder` is the project's folder or inside it gets the new one, field-only;
- its jobs' sub-folder is renamed after the folder's new last segment, when that changed. A
  sub-folder of that name already there keeps the jobs where they are, said in the log. A new
  name alone changes nothing on disk.
- The sub-folder's jobs change id with it (`blog/scrape` → `blog-2/scrape`); their state goes with
  them. Each running service of them is stopped and its session forgotten before its file moves,
  and starts again under its new id in the new folder — a first-open one too. Their supervision
  records, latest runs, runs not started yet, looks the switch holds and the loop guard's counts
  take the new id; a run going keeps its old id until it ends, and is the new id's latest then.
  History is never rewritten: the old id → new id is kept in `renamed.json` in the records folder,
  and a job's history takes in every id it had.
