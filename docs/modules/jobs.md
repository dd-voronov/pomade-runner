---
doc: docs/modules/jobs.md
audience: engineers, product
holds: the jobs module — the job file in full: fields by kind, format rules, a git job's repos, validation, the jobs on the UI; the agent skill's copy
kind: reference
---

# Module: jobs

The job file format, loading and watching the jobs folder, validation, field-only writes, a trigger in words, the
`pomade-runner` command, and the agent skill's copy in the skills folder. Its file map is in [`index.md`](index.md);
the job file's summary — location, why Markdown, readers and writers, an example — is in
[ARCHITECTURE](../ARCHITECTURE.md) "Job files". This page is the rest in full.

## Design


**Fields by kind:**

| Field | Kinds | Values (default first) |
|---|---|---|
| `kind` | all | `service` · `script` · `agent` · `git`; required |
| `name` | all | required; unique across the workspace, ignoring case — History, notices, `pomade-runner run` and git's commit wording name jobs by it; a git job's at most 100 characters, as `pomade-git --job` takes it |
| `description` | all | optional: free text saying what the job is for, any length, line breaks kept (a literal block `\|-`, each line indented — an empty one too), trimmed; empty is none. The Jobs view shows it as the tooltip on the job's name |
| `project` | all | the stable project id; required in a project's sub-folder, absent at the top level |
| `enabled` | all | `true` · `false` |
| `folder` | service · script · agent | required; workspace-relative, `.` is the root; never outside the workspace or in `.pomade` |
| `command` | service · script | required; run by the login shell |
| `start` | service | when it starts and how long it lives: `login` — on Mac startup, outliving Pomade · `pomade-started` — when Pomade starts, until it quits · `project-first-open` — on the first open of a project since Pomade started, until Pomade quits |
| `start-project` | service | with `start: project-first-open`: the project whose first open starts it — default the job's `project`, so a workspace service needs it; refused with the other starts |
| `ready` | service | empty (alive after 5 s) · `{ port: 1–65535 }` · `{ url: http(s)://… }` |
| `schedule` | script · agent · git | a `pomade-kit` schedule-format block (schema owned by `pomade-kit:E-003`), resolution `time`; `always` is refused (a service is always on by itself) |
| `hook` | script · agent · git | `{ event, …filters }` (see Triggers) |
| `after` | script · agent · git · service | `{ job: <id>, result: done \| failed \| any }` (chains); a service also takes `action: restart \| start \| stop` |
| `agent`, `mode` | agent | `agent` (required): a roster id from `pomade-agents`; `mode`: one of that agent's modes, default `normal`; the file **body is the prompt**: not empty, at most 16,384 characters (`AGENT_PROMPT_MAX`), no NUL — its errors name the field `body` |
| `git` | git | required: `{ operation: commit-push \| pull \| push \| fetch, repos: [...] }`; repos by name or path ("Repos of a git job", below), each once, none starting with `-` (the command would read it as an option); one repo may be written without the list |
| `missed` | scheduled jobs only; a hook, chain or manual job refuses it | `run-on-wake` (agent, script) · `wait-for-me` · `skip` (git) — what a missed run becomes ("Missed runs and load") |
| `worth-until` | with `missed: run-on-wake` | `next-run` (default) or a time of day (`12:00`): until when a caught-up run is worth starting |
| `overlap` | non-service jobs | `skip` · `parallel` · `queue` |
| `low-priority` | all | `true` for agent and script; `false` for service and git — macOS background priority; a low-priority run takes one of the low-priority slots and is held by Pause low-priority |
| `time-limit` | non-service jobs | empty (none) or a duration: hours and/or minutes (`45m`, `2h`, `1h30m`); a run past it is stopped |
| `notify` | all | `always` for agent; `on-failure` otherwise; `never` |

**Format rules:**
- A script, agent or git job has at most one trigger: `schedule`, `hook` or `after`. One with none
  is a **manual job**: it never runs by itself — only on Run now and `pomade-runner run` — and other
  jobs may chain after it; `missed` and `worth-until` in its file are errors ("a manual job never
  misses a run"). A service has none of `schedule` and `hook`; its `after` acts on it.
- An empty field (`notify:`) means its default; in a mapping the form writes, an entry it leaves
  empty is left out.
- Values are read as YAML 1.2 core: `7:00` and `2026-11-20` are text, `yes` is not `true`.
- Hook filters by event: `project-first-open` and `project-opened` take `project` (none = any project);
  `session-finished` takes `project`, `agent` and `started-by`; `session-status` needs `status` (`active` ·
  `on-hold` · `finished` · `done` · `done-skip`, the statuses of `pomade-agents`) and takes `project` and `agent`;
  the other events take none. On the two agent session hooks `project` may also be Pomade's
  Workspace project id (`WORKSPACE_PROJECT_ID`, `__workspace__`): the hook then fires only for
  sessions with no project.
  `started-by` is a list of who started the sessions the `session-finished` hook fires for,
  `manual` (a session the person started) and `runner` (a session an agent job started, a resumed
  one included); left out it is `[manual]`, and it names at least one. A single word is a list of
  one; the list is read in that order, each once.
- A chain names an existing job, never itself and never a service (a service never finishes).

**Repos of a git job** (`src/jobs/repo-entry.ts`). An entry of `git.repos` is what `pomade-git`
takes, and the run passes it as written:
- a **name** — the repo's folder name, as Pomade's Git panel shows it;
- a **path** — anything with a `/` in it, or `.`: from the workspace root (`Projects/blog`,
  `./notes`, `.` for the root's own repo) or absolute. A name two repos share names neither
  (`pomade-git` refuses it), so such a repo takes its path. A path does not follow a folder that
  is renamed or moved.

The form writes a repo by its name when that is unique in the workspace, else by its path from the
workspace root — `./name` for a repo directly under the root, which would otherwise read as a name
(`repoEntry`). A file may write either.

**Validation.** `pomade-runner check`, the scheduler and the form share one validator
(`src/jobs/check.ts`). Every error names:
- the file, field (a path for nested ones: `schedule.weekly.days[1]`) and line;
- the fix, worded so an agent or the Owner can act on it without the docs — a misspelled field or
  value gets the closest correct one.

Errors are one line each: `path:line: field — problem. Fix: …`. Every problem of a file is
reported, not only the first. Across files:
- chains that loop back (A → B → A) are refused on every job in the loop, naming it;
- a chain to a job that does not exist, or to a service, is refused;
- two jobs with the same name are refused.

Project ids are checked against Pomade's projects whenever they are known — the scheduler keeps
the last list it read; the command asks Pomade when it runs — and say so when they are not: an
unknown id, a project job in another project's sub-folder, a hook filter or a start project on an
unknown project.

**The jobs on the UI.** The scheduler owns the loaded jobs. It reads and watches the jobs folder
itself, from disk, so it works with Pomade closed, and follows the workspace through Pomade's
workspace pointer ("Data and locations": a new workspace starts the scheduler again on it). While connected to Pomade it serves Runner's own API method `jobs.list` (the
whole checked snapshot: valid jobs, and invalid ones with their errors) through the broker and
publishes `jobs.changed` on every change and when it connects. Runner's frames call `jobs.list` on
Runner itself and call again on `jobs.changed`; no answer means the scheduler is not running, and
the frame says so. The form writes job files through the Host API (`src/ui/jobFiles.ts`): new
files under a free slug in the right folder, field-only changes, and a re-read on every change on
disk.

**The agent skill** (`src/jobs/skill/place.ts`). The skill is a short `SKILL.md` — what most jobs
need — and reference files it links, which an agent opens only when the task needs them
(`reference/`: schedules, hooks and chains, how runs behave, the command). Runner keeps a copy of
its build's skill folder at `<workspace>/<skills-folder>/pomade-runner-jobs/` — real files, not a
link, since the skills folder may be its own git repository synced to other Macs — and gives it to
no agent: which agents get it is the person's choice, made by hand or in the Agents app.
- **When:** the scheduler places it at every start — an install, a bundled install and an update
  all start or restart it (`restartOnUpdate`) — when `skills-folder` changes, and when Settings asks
  (`environment.get`). The copy mirrors the installed folder: a file is written (a temporary file
  renamed, `SKILL.md` last) only when its text differs from the installed one, and a file or folder
  the installed skill no longer has is removed.
- **Moving:** where this Mac placed it last is recorded in the state folder (`skill.json`); once the
  copy is written in a new folder, the old `pomade-runner-jobs/` folder is removed.
- **Only its own copy:** Runner writes into or removes a `pomade-runner-jobs/` folder only when it
  is missing, empty, or Runner's copy — a real folder whose `SKILL.md` names `pomade-runner-jobs` in
  its frontmatter. The folder is Runner's whole: what else is in it goes with the next mirror or
  removal. Anything else at that name is left, and said; nothing beside the folder is touched.
- **A problem** — a skills folder Runner cannot write, the name taken by something else — is one
  line in the scheduler's log (once, until it changes) and the reason in Settings' skill row,
  never a crash; the copy placed before stays until a new one is written.
- **Uninstall:** `./uninstall` removes the app, then the copy recorded in that Pomade's state
  folder (`node src/jobs/skill/place.ts remove [--stable]`) — an uninstalled app's skill would
  describe a command that is gone. Links someone made to the copy are theirs and stay.
