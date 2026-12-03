---
doc: docs/design/interfaces.md
audience: engineers, product
holds: Runner's interfaces in full — what it offers through the broker and the bus, and the scheduler's control socket
kind: reference
---

# Runner design — Interfaces

Part of Runner's design; [ARCHITECTURE](../ARCHITECTURE.md) is the map and says which design page holds what. A
name in quotes ("Sessions") is a section of ARCHITECTURE or a bold heading of a design page.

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
  when a run that started ends (a skipped run, or one that never started, publishes neither). Live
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
  - `pomade-agents` subscribes (its "agent live here?" and event B use them), and never calls
    Runner.
- **The `pomade-runner` command.**

**The scheduler's control socket.** The command reaches the scheduler over the scheduler's own
unix socket, `<userData>/app-state/pomade-runner/scheduler.sock`, so it works with Pomade closed:
- **Protocol:** one JSON object per line, request → response; `src/scheduler/control/protocol.ts`
  is the one definition both sides import. A request names the protocol version it speaks and
  every response carries the scheduler's; a mismatch is answered with an error that says both. An
  older scheduler answers a method it does not have with `unknown-method`.
- **Methods:** `status` (the scheduler: version, pid, start, last tick on its clock, Pomade link) ·
  `sessions` (the keeper's state and every session with its job, run and output log;
  `pomade-runner sessions` prints it) · `services` (the keeper's state and every service: its
  `ServiceStatus`; `pomade-runner services` prints it) · `run { job }` (Run now: a script's run,
  or a service's Start — `RunStarted`) · `stop { job }` · `restart { job }` (Stop, Restart a
  service, answering its status after) · `enable { job }` · `disable { job }` (`enabled:` written
  into the job's file) · `list` (every job: `JobListing`; `pomade-runner list`) · `history { job,
  limit }` (`HistoryPage`; `pomade-runner history`) · `runs` (`RunsReport`; `pomade-runner runs`) ·
  `switch { position }` (sets the switch, or — `position: null` — reads it: `SwitchState`;
  `pomade-runner pause`, `resume`) · `resumeJob { job }` (lifts the loop guard's pause of a job:
  `JobResumed`; `pomade-runner resume-job`) · `missed { job, choice }` (a missed-run choice —
  `MissedChoice`: `run-now`, `run-at` with `at`, `skip`, `run-all`, `run-others` with `run` — answered
  `MissedSettled`: the job, when it runs and how many runs; `pomade-runner missed`). A job is named by its id or name; what cannot be done is
  `refused`, with the reason — "Runs" and "Services" say what.
- **Location:** found from `POMADE_APP_KEY_FILE` (`<userData>/app-keys/pomade-runner`), which
  Pomade gives the scheduler and the command alike — each Pomade (dev, stable, a test run) has its
  own scheduler.
- **One scheduler per Pomade:** a second one finds the first answering on the socket and exits
  cleanly, never touching the keeper; the socket file of a killed scheduler is replaced.
- **Starting needs** `POMADE_APP_KEY_FILE` (a readable key) and `POMADE_KEEPER_SOCKET`; without
  them the scheduler logs why and exits with 1.
