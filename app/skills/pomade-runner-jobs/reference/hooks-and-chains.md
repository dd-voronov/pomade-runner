# Hooks and chains

## Hooks

`hook: { event: <event>, …filters }` runs a script, agent or git job on an event. Pomade's and the
Agents app's events fire only while Pomade runs; one that happened while Pomade or Runner was not
listening is not caught up.

| Event | Fires | Filters |
|---|---|---|
| `login` | once after each Mac login, after a warm-up (an update or restart of Runner is no login) | — |
| `pomade-started` | when Pomade is ready (tabs restored) | — |
| `project-first-open` | the first open of a project since Pomade started; a job made or enabled after that open does not run for it — it runs on the next Pomade start's first open | `project` (none = any project) |
| `project-opened` | every time a project becomes the active one in Pomade, its first open included | `project` (none = any project) |
| `project-created` | a project is created in Pomade | — |
| `session-finished` | an agent session ends: the user's (default) and, with `started-by`, an agent job's | `project`, `agent` (a roster id), `started-by` |
| `session-status` | a session's status changes to `status` in the Agents app (Runner's sessions too): the user changes it, or the app does — a closed tab makes an Active session `finished`, a new turn makes it `active`; not at the end of an agent job's run | `status` (required: `active` · `on-hold` · `finished` · `done` · `done-skip`), `project`, `agent` |

- **`project`** on the two session hooks may also be `__workspace__`: the hook then fires only for
  sessions with no project (the Workspace).
- **`started-by`** — a list of who started the sessions a `session-finished` hook fires for:
  `manual` (the user) and `runner` (an agent job, a resumed run included); default `[manual]`.
  A single word is a list of one.
- **`session-finished` or `status: finished`?** `session-finished` fires at every end of an agent's
  process, a crash and (with `runner`) a job's run included. `status: finished` fires when the
  session is marked Finished, by the app or the user; a crash and a run's end do not fire it.
- **No loops through sessions:** the end of the run of an agent job that itself follows Runner's
  sessions (`started-by` with `runner`) fires no agent job — itself or another; scripts and git
  jobs still fire.

**What a hook's run gets**, beyond every run's variables ([runtime.md](runtime.md)):

- `project-first-open`, `project-opened`, `project-created` — `POMADE_PROJECT` and
  `POMADE_PROJECT_PATH` of the event's project, a workspace job's run too;
- `session-finished`, `session-status` — `POMADE_SESSION_ID`, `POMADE_AGENT`,
  `POMADE_SESSION_STATUS`, `POMADE_SESSION_TRANSCRIPT` (the session's transcript file, absolute)
  and, for a session in a project, `POMADE_PROJECT` and `POMADE_PROJECT_PATH`.

## Chains

`after: { job: <id>, result: done | failed | any }` (default `done`) runs a job when another one's
run ends. `<id>` is the other job's path inside the jobs folder without `.md`: `backup`,
`blog/pull`.

- `failed` is any failure — an exit code, a signal, a time limit. A run the user stopped fires no
  chain.
- A **service** may have `after:` too, with `action: restart | start | stop` (default `restart`;
  `restart` leaves a service that is not running alone). A service is never followed: it never
  finishes.
- Chains must not loop back (A → B → A); `check` refuses every job in the loop.
- The chained run gets `POMADE_PARENT_JOB`, `POMADE_PARENT_RUN_ID` and `POMADE_PARENT_RESULT`
  (`done` or `failed`).

**Loop guard:** a job fired more than 10 times in 10 minutes by hooks or chains is paused until the
user resumes it (`pomade-runner resume-job <job>` — fix the loop first, and resume only when
asked).

## Examples

A **chain** — clean up when the backup fails.
File: `Apps/pomade-runner/jobs/backup-cleanup.md`

```markdown
---
kind: script
name: Backup cleanup
folder: .
command: ./scripts/cleanup-backup.sh
after: { job: photo-backup, result: failed }
---
```

A **service restarted by a chain** — the dev server after each pull of its repo.
File: `Apps/pomade-runner/jobs/blog/pull.md`

```markdown
---
kind: git
name: Pull
project: V1StGXR8_Z5jdHi6B-myT
git: { operation: pull, repos: [blog] }
schedule:
  every: { hours: 1, from: 8:00, to: 20:00 }
  only: weekdays
---
```

File: `Apps/pomade-runner/jobs/blog/preview-server.md`

```markdown
---
kind: service
name: Preview server
project: V1StGXR8_Z5jdHi6B-myT
folder: Projects/blog
command: ./preview.sh
start: login
ready: { port: 4173 }
after: { job: blog/pull, result: done, action: restart }
---
```

A **hook** — prepare every new project.
File: `Apps/pomade-runner/jobs/init-project.md`

```markdown
---
kind: script
name: Init new project
folder: .
command: ./scripts/init-project.sh
hook: { event: project-created }
---
The script gets POMADE_PROJECT and POMADE_PROJECT_PATH.
```

An **agent session** hook — analyze a session once the user marks it Done.
File: `Apps/pomade-runner/jobs/session-analyzer.md`

```markdown
---
kind: script
name: Session Analyzer
folder: .
command: ./scripts/analyze-session.sh "$POMADE_SESSION_TRANSCRIPT"
hook: { event: session-status, status: done }
---
```

A **login** one-shot — mount a drive once after each Mac login.
File: `Apps/pomade-runner/jobs/mount-drive.md`

```markdown
---
kind: script
name: Mount drive
folder: .
command: ./scripts/mount-drive.sh
hook: { event: login }
low-priority: false
---
```
