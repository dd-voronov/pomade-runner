---
doc: docs/modules/integrations.md
audience: engineers, product
holds: the integrations module — what Runner offers through the broker and the bus, in full
kind: reference
---

# Module: integrations

Everything that crosses the app boundary: agent jobs (`pomade-agents`), git jobs (`pomade-git`), platform events and
notifications, Runner's published API and events, Pomade opened for an agent run. Its file map is in
[`index.md`](index.md); the summary and what Runner uses are in [ARCHITECTURE](../ARCHITECTURE.md) "Interfaces".
This page is what Runner offers, in full.

## Design


**Runner offers:**
- **`jobs.list`** through the broker, to Runner's own frames: the checked jobs (see "Job files").
  **`jobs.changed`** on the platform bus tells them to ask again.
- **`services.list`** through the broker, to Runner's own frames: every service and where it
  stands, and the projects opened since Pomade started (`ServicesReport`, check
  `isServicesReport`); **`services.changed`** tells them to ask again. **`services.start`**, **`services.stop`**, **`services.restart`** with `{ job }` (its id or
  name), from Runner's own frames only, answer `ServiceActionResult` — the service's status after,
  or why it was refused. A start or restart may wait for a running session to end: callers give it
  `SERVICE_ACTION_TIMEOUT_MS` (`src/integrations/runner-api.ts`).
- **Runs**, through the broker:
  - **`runs.list`** → `RunsReport` (`isRunsReport`): the runs going (missed runs waiting for you,
    queued ones with what each waits for, running ones), Next up (`NextRun`: the next
    `NEXT_UP_RUNS` runs of the enabled scheduled jobs and the Run at… ones, soonest first, each
    `held` when the switch's position holds it), each run job's next and latest run and whether
    the switch holds it (`JobRuns.held`), Needs you, the switch, and how many scheduled runs it has
    held so far (`heldRuns`); every run and record carries the missed runs it stands for (`missed`);
    **`runs.changed`** tells Runner's frames to ask again — on every change, and when the scheduler
    connects.
  - **`history.list`** `{ job?, before?, limit? }` → `HistoryPage` (`isHistoryPage`): the records,
    newest first, and the cursor of the next older page; the newest page (no `before`) leads with
    the held rows (`held: HeldRun[]` — of `job` when one is asked for; `[]` on older pages);
    **`history.sessionEnd`** `{ job, run }` → `RunRecord` or `null`: the service event that ended
    the session the event `run` started; **`runs.get`** `{ job, run }` →
    `RunView` or `null`; **`runs.output`** `{ job, run }` → `RunOutput`: the end of its log, at
    most 1 MiB.
  - From Runner's own frames only: **`jobs.run`** `{ job }` → `RunActionResult` (Run now) ·
    **`jobs.setEnabled`** `{ job, enabled }` → `EnableResult`: writes `enabled:` into the job's file,
    field-only · **`needsYou.dismiss`** `{ id }` → `{ resolved }` · **`runs.missed`** `{ job, choice:
    "run-now" | "run-at" | "skip" | "run-all" | "run-others", at?, run? }` → `MissedChoiceResult`
    (when it runs and how many runs it made, or why not; `run-others` names the caught-up `run`) ·
    **`runs.stop`** `{ job, run }` → `RunStopResult` · **`switch.set`** `{ position }` →
    `SwitchState` · **`jobs.resume`** `{ job }` → `ResumeResult`: the loop guard's pause lifted, or
    why not. · **`jobs.delete`** `{ job }` → `DeleteResult` (`isDeleteResult`): the job
    deleted as "Deleting a job" says — its id, its file's path, and whether its service was stopped
    first — or why not; callers give it `DELETE_JOB_TIMEOUT_MS`.
- **Settings**, through the broker: **`settings.get`** → `SettingsReport` (`isSettingsReport`);
  from Runner's own frames only **`settings.set`** `{ field, value }` → `SettingsWriteResult`;
  **`settings.changed`** tells Runner's frames to ask again. **`environment.get`** →
  `EnvironmentReport` (`isEnvironmentReport`, `src/scheduler/environment.ts`): what the Settings
  view shows read-only about the Mac — `notifications` (`allowed`, `denied`, `not-asked`, or
  `unavailable`: the scheduler posts no native notification) and `skill` (`folder`: the skill's
  copy, workspace-relative, `<skills-folder>/pomade-runner-jobs`; `problem`: why it could not be
  written there, or `null`).
- **`jobs.forRepo`** through the broker, to any caller — Pomade's Git panel asks as `pomade`
  (PLATFORM rule 7): the jobs that target a repo (`repoJobs`, `src/scheduler/git-runs.ts`). The
  contract is `pomade-kit/protocol`'s (`REPO_JOBS_METHOD`, `RepoJobsParams`, `RepoJobsResult`,
  `RepoJob`). Params `{ repo: { name, path } }`; a job targets the repo when one of its `repos` is
  the name, or a path that leads to it — absolute, or from the workspace root as recorded or resolved
  ("Repos of a git job" under "Job files"). A bare name that two repos share is listed on both:
  `pomade-git` refuses it, and the run's failure shows there. The answer, by id: every valid, enabled git job that targets it,
  with its operation, `schedule` — its trigger in words, as the Jobs view shows it ("daily at 13:00
  and 20:00", "at Mac login", "manual") — `nextRun` (ISO 8601, or `null`), `lastResult` (the repo's own
  result in the latest run when it has one — told by its path, as names repeat — else the run's: a missed run is `skipped`, one stopped
  by you `failed`; `at` its end) and `route` (`jobs/<encoded job id>`). Answered from the snapshot
  in memory, in milliseconds.
- **Events** on the platform bus: **`run.started`** when a run's session starts, **`run.finished`**
  when a run that started ends (a skipped run, or one that never started, publishes neither), and
  **`run.waiting`** as an agent run's wait for the person comes, changes and goes. Live
  only: published while the scheduler is connected to Pomade.
  - Payload (`RunStartedPayload`, `RunFinishedPayload`): `job` (id), `name`, `run`, `kind`,
    `folder` (workspace-relative), `project` (id or `null`), `trigger`; on run finished also
    `result` (`done` · `failed` · `stopped-by-you`) and `exitCode`.
  - An agent run's also carry what `pomade-agents` reads them by (`../pomade-agents/docs/CONTRACTS.md`
    "Subscribed events"; `src/scheduler/run-events.ts`): `sessionId` (`null` while not known —
    `run.finished` carries one found after the start), `agent`, `mode`, `cwd` (absolute, symlinks
    resolved), `startedByRunner: true`, `startedAt` (ISO 8601 with a zone: the session's start,
    at or before the transcript's first record) and `terminal` (the run's session in Runner's
    keeper, `run:<encoded job id>:<run id>`, or `null` when the run has no keeper session: what
    the Agents app's Live now row and **Open run terminal** attach to with `tabs.openAttached`).
    A script, git or service run's events carry none of these. `run.finished` repeats every field
    of `run.started` for the same `job` and `run`.
  - **`run.waiting`** (`RunWaitingPayload`), agent runs only: every field of `run.started`, with
    `sessionId` as it is known by then, plus `waiting: { prompt, since } | null`. `prompt` is one of
    `AGENT_WAIT_KINDS`; `since` (ISO 8601) is when the wait began, kept when it turns into another
    kind; `null`: the agent is at work. Published again for every agent run going when the event gains
    a subscriber, and on Runner's connection when it has one (`hearSubscribers`), so a payload may
    repeat or name a run whose start the listener never heard. Nothing follows a run's
    `run.finished`, and a run Runner stops tells no `waiting: null` before it. Finding a Codex run's
    session publishes nothing by itself. Pomade tells of an event's first subscriber only: a second
    app that starts listening beside another hears of a wait at its next change.
  - `pomade-agents` subscribes (its "agent live here?" and event B use them), and never calls
    Runner.
- **The `pomade-runner` command.**
