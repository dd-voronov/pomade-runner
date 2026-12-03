---
name: pomade-runner-jobs
description: Write, change or remove Pomade Runner jobs — always-on services, scheduled or hook-triggered scripts, unattended agent runs, and scheduled git commit/pull/push — as job files in <workspace>/Apps/pomade-runner/jobs/. Use when asked to keep a server running, run something on a schedule ("every morning", "daily at 13:00", "every 30 min"), run something when Pomade starts, a project opens or an agent session ends, chain one job after another, keep a job the user starts only by hand, or schedule an agent prompt or a git commit-push. Always finish with `pomade-runner check`.
---

# Runner jobs

Runner (the Pomade app `pomade-runner`) runs jobs without the user. It keeps **services** up and
runs **scripts**, **agents** and **git** operations on schedules, hooks and chains — or only when
the user starts them. A job is one Markdown file; Runner picks up a new, changed or deleted file
within a second. You never start, restart or register anything: write the file, then check it.

This file covers what most jobs need. Open a reference file only when the task needs it:

| Read | When the job… |
|---|---|
| [reference/schedules.md](reference/schedules.md) | runs on a schedule beyond the shapes below: every N days or weeks, certain months, the nth weekday, start and end dates, limits |
| [reference/hooks-and-chains.md](reference/hooks-and-chains.md) | runs on an event (Mac login, Pomade started, a project opened, an agent session ended…) or after another job |
| [reference/runtime.md](reference/runtime.md) | depends on what a run gets and does: environment variables, how a service, an agent run or a git run behaves, missed runs, load, Runner's settings, a project that moves |
| [reference/commands.md](reference/commands.md) | needs a `pomade-runner` command beyond `check` and `projects`: run, list, history, services, pause… |

## Steps

1. **Pick the kind** — `service` (keep a command running), `script` (run a command once per
   trigger), `agent` (run an agent with a prompt), `git` (commit-push, pull, push or fetch repos).
2. **Pick where it goes.** A workspace job: `Apps/pomade-runner/jobs/<slug>.md`. A project job:
   `Apps/pomade-runner/jobs/<project folder>/<slug>.md` with `project: <id>`. `pomade-runner
   projects` prints each project's id and its jobs sub-folder; it needs Pomade running. The file
   name is the job's slug — lower-case letters, digits and single dashes — and the job's id is its
   path without `.md`: `backup`, `blog/pull`.
3. **Write the file** — the fields below in the frontmatter, the body after the closing `---`
   (notes, or an agent job's prompt). To change a job, edit only the fields you mean to change and
   keep the rest, comments included. To remove a job, delete its file.
4. **Run `pomade-runner check <file>`** and fix every line it prints until it says `no problems`.
   Each line is `path:line: field — problem. Fix: what to do.`; the fix is worded to act on.
   Exit 0 = valid, 1 = problems, 2 = no workspace or wrong arguments. An invalid job is listed in
   Runner with its error and never runs. `check` does not know the agents' roster or the
   workspace's repos: a wrong `agent`, `mode` or git repo fails only when the job runs.

## Fields

Every job:

| Field | Value | Default |
|---|---|---|
| `kind` | `service` · `script` · `agent` · `git` | required |
| `name` | what Runner shows; unique across the workspace, ignoring case | required |
| `description` | what the job is for; Runner shows it on the job's name. Several lines as a literal block: `description: \|-`, then each line indented, an empty one too | none |
| `project` | the project's id (`pomade-runner projects`); only in a project's sub-folder | none = workspace job |
| `enabled` | `true` · `false` (not `yes` or `no`) | `true` |
| `notify` | `always` · `on-failure` · `never` | `always` for agent, else `on-failure` |
| `low-priority` | `true` · `false` — macOS background priority; such a run also waits for a free low-priority slot | `true` for script and agent, `false` for service and git |

By kind:

| Field | Kinds | Value |
|---|---|---|
| `folder` | service · script · agent (required) | working folder, relative to the workspace root; `.` is the root |
| `command` | service · script (required) | what the login shell runs, e.g. `./start.sh` |
| `start` | service | `login` (default) — from Mac startup, outliving Pomade · `pomade-started` — while Pomade runs · `project-first-open` — from the first open of a project since Pomade started, until Pomade quits |
| `start-project` | service, with `start: project-first-open` | the project whose first open starts it; default: the job's own `project` (a workspace service needs it) |
| `ready` | service | `{ port: 5173 }` or `{ url: http://localhost:5173/ }`; default: up = alive after 5 s |
| `agent` | agent (required) | the agent's id, e.g. `claude` |
| `mode` | agent | one of the agent's modes; default `normal` (`full-autonomy` skips every approval) |
| `git` | git (required) | `{ operation: commit-push \| pull \| push \| fetch, repos: [notes, …] }` — repos by the name Pomade's Git panel shows, or by path from the workspace root when two share a name (`Projects/blog/private`, `./notes`, `.` for the root's own repo); run one at a time in the order listed. A git job's `name` is at most 100 characters (its commits carry it) |

An agent job's **body is its prompt**: not empty, at most 16,384 characters — for more, point the
agent at a file.

Quote a `name`, `description`, `project` or `command` that YAML would read as a number or as
`true`/`false`.

## Triggers

A service runs all the time its `start` says. A script, agent or git job has **at most one** of:

- **`schedule`** — on the Mac's local clock; times are `H:MM`, 24-hour; no cron syntax:

  ```yaml
  # one of these shapes per job
  schedule:
    once: 2026-11-20 23:00
  schedule:
    every: { minutes: 30, from: 9:00, to: 19:00 }   # or { hours: 2 }; from/to optional
    only: weekdays                                  # or weekends; with every and daily
  schedule:
    daily: { at: [13:00, 20:00] }                   # one time or a list
  schedule:
    weekly: { days: [mon, wed, fri], at: 7:00 }
  schedule:
    monthly: { days: [1, 15, last, first mon], at: 9:00 }
  ```

  More shapes and options: [reference/schedules.md](reference/schedules.md).
- **`hook`** — on an event: `hook: { event: project-opened, project: <id> }`. Events: `login`,
  `pomade-started`, `project-first-open`, `project-opened`, `project-created`, `session-finished`,
  `session-status`. Their filters, and what a hook's run gets:
  [reference/hooks-and-chains.md](reference/hooks-and-chains.md).
- **`after`** — after another job: `after: { job: backup, result: failed }` (`done` · `failed` ·
  `any`; default `done`). A service may have `after` too, to be restarted after a job. Details:
  [reference/hooks-and-chains.md](reference/hooks-and-chains.md).

With **none** it is a **manual** job: it never runs by itself, only when the user starts it (Run
now in Runner, `pomade-runner run <job>`); other jobs may chain `after` it. Write one when the user
wants a command, a prompt or a git operation kept ready to run by hand.

## Policies (script, agent, git)

| Field | Value | Default |
|---|---|---|
| `missed` | scheduled jobs only — a run the Mac slept through or was off for: `run-on-wake` (one catch-up run after wake) · `wait-for-me` (the user decides) · `skip` | `run-on-wake` for script and agent, `skip` for git |
| `worth-until` | with `run-on-wake`: a time (`12:00`) after which the catch-up is skipped, or `next-run` | `next-run` |
| `overlap` | the previous run is still going: `skip` · `parallel` · `queue` | `skip` |
| `time-limit` | `45m`, `2h`, `1h30m` — a unit is required; a run past it is stopped and fails | none |

## Examples

One complete file per kind, plus a manual job; hooks and chains have theirs in
[reference/hooks-and-chains.md](reference/hooks-and-chains.md).

A **service** — a project's web server while Pomade runs.
File: `Apps/pomade-runner/jobs/blog/dev-server.md`

```markdown
---
kind: service
name: Dev server
project: V1StGXR8_Z5jdHi6B-myT   # the id from `pomade-runner projects`
folder: Projects/blog
command: ./start.sh
start: pomade-started
ready: { port: 5173 }
---
The local dev server of the blog.
```

A **script** — a daily backup with a time limit.
File: `Apps/pomade-runner/jobs/photo-backup.md`

```markdown
---
kind: script
name: Photo backup
folder: .
command: ./scripts/backup-photos.sh
schedule:
  daily: { at: 12:45 }
missed: run-on-wake
worth-until: 18:00
time-limit: 45m
---
```

An **agent** job — a morning summary on weekdays; the body is the prompt.
File: `Apps/pomade-runner/jobs/morning-summary.md`

```markdown
---
kind: agent
name: Morning summary
folder: .
agent: claude
mode: normal
schedule:
  weekly: { days: [mon, tue, wed, thu, fri], at: 7:00 }
worth-until: 12:00
---
Summarize today's plan and what ran overnight. Keep it to ten lines.
```

A **git** job — commit and push the notes repo at 13:00 and 20:00.
File: `Apps/pomade-runner/jobs/commit-notes.md`

```markdown
---
kind: git
name: Commit notes
git: { operation: commit-push, repos: [notes] }
schedule:
  daily: { at: [13:00, 20:00] }
---
```

A **manual** job — no `schedule`, `hook` or `after`: it runs only when the user starts it.
File: `Apps/pomade-runner/jobs/clear-cache.md`

```markdown
---
kind: script
name: Clear cache
folder: .
command: ./scripts/clear-cache.sh
---
Runs on Run now or `pomade-runner run clear-cache`.
```

## Then

Run `pomade-runner check` (all files) or `pomade-runner check <file>` and fix what it prints. With
Pomade closed it checks everything but project ids, and says so. `pomade-runner list` then shows
each job with its trigger in words and its next run.

A script runs in its folder, by the login shell; exit 0 is done, anything else failed. A job fires
on time with Pomade open or closed; an agent run needs Pomade, so Runner opens Pomade first and the
agent works in a Pomade tab. Pausing Runner and enabling or disabling a job are the user's
switches: leave them alone unless asked.
