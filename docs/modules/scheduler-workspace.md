---
doc: docs/modules/scheduler-workspace.md
audience: engineers, product
holds: the workspace the scheduler runs on, the one-time move of the records, a project renamed or moved, the scheduler's control socket
kind: reference
---

# Module: scheduler — Workspace, records and the control socket

Detail of the [`scheduler`](scheduler.md) module: the workspace, the records and the control socket. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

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

**The scheduler's control socket.** The command and the notification helper reach the scheduler
over its own unix socket, `<userData>/app-state/pomade-runner/scheduler.sock`, so it works with Pomade closed:
- **Protocol:** one JSON object per line, request → response; `src/scheduler/control/protocol.ts`
  is the one definition both sides import. A request names the protocol version it speaks and
  every response carries the scheduler's; a mismatch is answered with an error that says both. An
  older scheduler answers a method it does not have with `unknown-method`.
- **Methods:** `notifier` (the notification helper's report, answered with its orders) ·
  `notificationClicked { item }` (a click; answers Pomade's app) · `status` (the scheduler: version, pid, start, last tick on its clock, Pomade link) ·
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
