---
doc: docs/modules/keeper.md
audience: engineers, product
holds: the keeper module — what it does, sessions, the keychain check, attached tabs, service supervision and service events
kind: reference
---

# Module: keeper

Runner's side of the keeper (`pomade-kit/keeper`): its entry, starting and owning it from the scheduler, run and
service sessions, per-run output logs, header actions, service supervision, the keychain check and replacing the
keeper, following an agent run's turns, process priority. Its file map is in [`index.md`](index.md); the summary
is in [ARCHITECTURE](../ARCHITECTURE.md) "Runs". This page is the design in full.

## Design


**Sessions.** The scheduler owns the keeper's sessions (`src/keeper/sessions.ts`): it starts the
keeper (`startKeeper` from `pomade-kit/node`, the entry `backend/keeper.mjs` next to its own) and
stays connected to it as the owner (`connectKeeper`, with the app's key), at
`POMADE_KEEPER_SOCKET`:
- **Following.** Every tick the scheduler makes sure the keeper runs — starting it again when it
  died — and reads its `list`. A restarted scheduler rebuilds its view from that list, with no
  effect on any session.
- **Ids** (`src/keeper/ids.ts`) say whose session it is:
  - a service's one session: `svc:<job>`, the same across restarts (`svc:blog.dev-server`);
  - one run of a job: `run:<job>:<run id>`.
  - `<job>` is the job id encoded into the characters a session id allows: letters, digits and `-`
    stay; `/` becomes `.`; every other character becomes `_` and two hex digits per UTF-8 byte
    (`Café/web` → `Caf_c3_a9.web`). `.` and `_` never stand for themselves, so the encoding is
    reversible and two jobs never share an id. A session id is at most 128 characters, so the
    encoded job id is at most 101 — room for `run:`, `:` and a run id.
- **Run ids** name each start: `YYYYMMDD-HHMMSS-` (UTC) and six random hex digits
  (`20261117-080509-a1b2c3`), so they sort by start time. A service gets a new run id on every
  start; its session id stays.
- **Records.** What `list` does not carry — each session's job, run and output log — is in
  `sessions.json` in Runner's state folder (machine-local), with the session's end (code, signal, reason, time)
  once it is reported. Every end is reported once, an end while the scheduler was down included. A session with no record (the file lost) is
  read from its id, without a run or log; an id Runner does not make is skipped.
- **Spawn:** the job's folder as `cwd`, the `command` run by the user's login shell, `env`, and
  `background` for low priority. A service's session carries its header actions (below).
- **Stop:** SIGTERM, then SIGKILL after a grace period (default 3 s), with the reason Runner names:
  `stopped`, `stopped-by-you` or `time-limit`. **Forget** drops an ended session from the keeper
  and the records.
- **Restart** stops a running session (reason `stopped`), waits for its end and spawns the same id
  with the job file as it is now; attached tabs follow the new session.
- **Exit reasons** the keeper reports: `exited` · `crashed` · `stopped` (by Runner) ·
  `stopped-by-you` · `time-limit` · `lost-in-keeper-crash`. The scheduler logs each end
  (`session svc:web: ended: crashed — code 137, SIGKILL`).
- **Output.** The keeper keeps ~1,000 lines of scrollback per session. The full history is the
  output log, which the keeper appends to: `output/<encoded job id>/<run id>.log` in Runner's state
  folder, while the run goes — nothing under the workspace grows with a run's output. When the
  scheduler records a run's end (an end that came while it was down too), it first moves the log
  into the records folder beside the record: one rename (across volumes a copy, flushed, then the
  source removed), safe to repeat after an interruption; a log that cannot move stays where it is,
  said in the scheduler's log. A service never ends as a run: its output stays in the state folder.
- **Keeper updates.** The keeper's version is a digest of its bundled entry and the versions of the
  packages it loads (`src/keeper/version.ts`); the build computes it and builds the scheduler with
  it. When the running keeper reports another version — older or newer — the scheduler calls
  `upgrade` with the shipped entry, once per scheduler start: the keeper hands its PTYs to the new
  process and the sessions keep running, with the same pids. While a hand-off may be under way
  (20 s) the scheduler only reconnects and never starts a keeper, which would take the socket from
  the one holding the sessions. A hand-off that fails leaves the old keeper running, and the
  scheduler works with it.
- **Keychain check** (`src/keeper/keychain.ts`, `checkKeychain` and `replaceKeeper` in
  `sessions.ts`). A keeper can lose its reach to the macOS login keychain while it runs: every
  process it starts then fails `security list-keychains`, and an agent started there has no login.
  Before an agent run starts, the scheduler runs `/usr/bin/security list-keychains` as a short
  session in the keeper (`check:keychain-<6 hex>`, an id Runner makes for no job, so it is in no
  view or record), reads it by its exit status — 0 reachable, any other end not — and forgets it.
  It knows no provider and no credential's name. A check that cannot run — no keeper connected, the
  session refused, no end within 5 s — counts as passed: the run goes on and says for itself what it
  lacks. Each failed check and each one that could not run is a line in the scheduler's log with the
  keeper's pid and start time (`keeper: the keychain check failed in keeper pid 16722, started
  2026-11-23T12:46:05.000Z — exit 50`). `POMADE_RUNNER_KEYCHAIN_CHECK` names a command line that runs
  by `/bin/sh -c` in its place: the e2e's stand-in for a keeper that lost the keychain.
- **Keeper replacement.** A keeper that failed the check is replaced: the scheduler sends SIGTERM
  to the pid the keeper reported in its hello (the kit has no request to end a keeper), SIGKILL
  after 5 s, waits for the process to be gone, and then starts a fresh keeper the way a tick starts
  one that died (`startKeeper`) — never by the keeper's own update hand-off, whose successor the
  old keeper spawns and which would inherit the fault. The fresh keeper reports what the old one
  held as `lost-in-keeper-crash`, so the services start again with no crash counted ("Services").
  The scheduler logs the replacement with both keepers' pids and start times
  (`keeper: replacing pid …, started … — it cannot reach the macOS keychain`, `keeper: replaced pid …
  with pid …, started …`).

**Attached tabs.** Any session opens as a Pomade terminal tab attached to the keeper
(`pomade:E-034`), with `tabs.openAttached({ session: { app: "pomade-runner", session } })`. Pomade
attaches at the keeper's socket directly and never calls Runner to do it:
- the tab shows earlier and live output and takes input;
- closing the tab only detaches;
- Ctrl+C typed through a tab followed by an exit within 5 s, or the tab's Stop, ends the process as
  **stopped by you**;
- a stopped or failed service's tab keeps its last output, with **Start** as its header action;
- a service's header actions are set by Runner on its session (`RESTART_ACTION`, `START_ACTION`,
  `src/keeper/services.ts`): **Restart** while it runs — Pomade adds its own **Stop** beside it —
  and **Start** once it ended, when Start would start it (its file valid and enabled); none
  otherwise. Supervision keeps them in step every tick (the keeper's `update`), so an open tab
  changes with the service. A click arrives as the platform event `attachedTab.action`, delivered
  to Runner only — the scheduler subscribes while connected to Pomade and restarts or starts the
  service, as Restart and Start do;
- a service's ended session stays in the keeper until the service is removed, so its tab, opened
  again, shows its last output;
- an agent run's session carries the status "Waiting for you" while the run waits for you — any
  wait, the not-started and consent waits included — so the tab's header says so in place of
  "Running"; Runner sets it with the keeper's `update { status }` when the wait comes, clears it
  (`status: null`) when the run goes on, and checks it every tick, so a keeper not connected at
  that moment, or a restarted scheduler, catches up.

**Services** (`src/keeper/supervisor.ts`). The scheduler supervises every service job: each tick,
after it follows the keeper, it compares each service with its session and acts; each session end
the keeper reports updates the service's record.
- **Starts and lifetimes.** A service's `start` says both when it starts and how long it lives:

  | Starts (form) | `start:` | Starts when | Stops when |
  |---|---|---|---|
  | **On Mac startup** (default) | `login` | Mac login | never — it outlives Pomade |
  | **While Pomade is running** | `pomade-started` | Pomade starts | Pomade quits |
  | **On first open of a project** | `project-first-open` | its project's first open since Pomade started — at once when the project was opened already | Pomade quits |

  The two later ones are **Pomade-bound** (`pomadeBound` in `src/jobs/model.ts`).
- **What keeps running.** A valid, enabled `login` service runs all the time. Every scheduler
  start — the scheduler is the login item — starts each such service that is not running and
  reattaches the running ones, never restarting one: after a Mac restart (the keeper ended with
  it) that is all of them; at a log-out and log-in, whose keeper lives on ("Firing hooks"), and at a
  scheduler restarted after a crash or an update, the ones that run go on. A new service file, or
  one enabled again, starts the same way within a tick.
- **Where Pomade stands** (`PomadeState` in `supervisor.ts`, told by the scheduler): `running` once
  Pomade is ready on the current connection and its start is known; `closed` once Pomade quit;
  `unsure` in between — the scheduler just started, Pomade is starting, or the link dropped and the
  quit grace is not over. **Pomade quit** = the link to Pomade dropped and Pomade's socket does not
  answer (`pomadeRuns`: the socket gone, or nothing listening on it — a crashed Pomade's) for the quit
  grace, 15 s on the scheduler's clock (`QUIT_GRACE_MS`, `POMADE_RUNNER_QUIT_GRACE_MS` in tests).
  A reconnect within it, to the same Pomade start, stops nothing. A scheduler starts with the link
  down: started while Pomade is closed, it finds Pomade quit after the grace; started while Pomade
  runs, it connects first and stops nothing.
- **A Pomade-bound service** runs only while Pomade is `running`. A `pomade-started` one is due
  then; a `project-first-open` one once its start project is among the projects opened since
  Pomade started too (the scheduler's, kept with the Pomade start). Due, a valid, enabled one that
  is not running joins the staged start at once: at Pomade's start or at the open, and one made,
  enabled, or changed to that start or that project afterwards within a tick. While Pomade is not
  running it is `waiting-for-pomade` ("waiting for Pomade · starts when Pomade starts" or "· starts
  on first open of blog") and Start is refused ("starts with Pomade; Pomade is not running" while
  Pomade is closed or not connected, "…; Pomade is not ready yet" while connected to a Pomade not
  ready) — its rows offer none;
  a restart due after a crash waits too: `waiting-for-pomade` with its `retryAt` ("· restarts once
  Pomade is ready"), logged once per wait ("service web: its restart waits — it starts with Pomade;
  Pomade is not ready yet"), made at the first tick Pomade runs;
  with Pomade running, a first-open one before its project's open is `waiting` ("waiting for first
  open · starts on first open of blog"), and Start runs it until Pomade quits. **When Pomade
  quits** (`pomadeEnded`), every Pomade-bound service is stopped (reason `stopped`) and its record
  starts fresh: no `stopped by you`, no `failed`, no crash count — the next Pomade start begins
  fresh, each waiting for its trigger. While Pomade is closed, supervision stops any bound service
  it finds running — one a scheduler started while Pomade is closed finds left over. A new Pomade
  start found while a service of an earlier start still runs (its quit unheard, the scheduler down
  then) ends that start the same way first. A `login` service is untouched by all this: stopped by
  you, it stays stopped over any Pomade restart until Start. An end that is not its own fault
  (`lost-in-keeper-crash`) starts a service again when it is due, and leaves it waiting otherwise.
- **Staged start.** Services start one at a time, in a stable order: workspace jobs first, then
  each project's (by sub-folder), each by id. The next starts when the current one is up, or after
  30 s; one not up by then stays `starting` and keeps being checked. Restarts after a crash take
  their turn the same way. Start, Stop and Restart act at once, out of turn.
- **One timebase.** Supervision measures every age, back-off and crash window on the scheduler's
  clock. The keeper stamps a session's start and end on the system clock; each stamp is taken onto
  the scheduler's clock once, when supervision first hears of it — the clock's now, less how long
  ago it was on the system clock. In production both are the system clock and a stamp stays as it
  is; under a test clock a session started a moment ago is a moment old, whatever the real date. A
  session found running by a restarted scheduler keeps its age, so it is up at once.
- **Up.** By default a service is up once it has run 5 s. `ready: { port }` is up once the port
  accepts a connection on this Mac's loopback (IPv4 or IPv6); `ready: { url }` once the URL gives
  any HTTP answer, an error status or a redirect included — the server is there. Checked every tick.
- **Session ends:**

  | Exit reason | The service |
  |---|---|
  | `crashed`, and `exited` with status 0 | a crash: a service is meant to stay up, so ending at all is a failure. It starts again after a back-off of 1 s, 2 s, 5 s, 10 s, 30 s, then 60 s on every further crash |
  | 5 crashes within 1 minute | `failed`: no more restarts until Start |
  | `stopped-by-you` (Ctrl+C in its tab, its tab's Stop, Stop) | stays stopped until Start (a Pomade-bound one: until Start or the next Pomade start); an end heard after Pomade quit holds nothing |
  | `lost-in-keeper-crash` | not its fault: it starts again at once, through the staged start, and no crash is counted |
  | `stopped` (Runner's own: disable, removal, Restart), `time-limit` | nothing of its own |

  A start the keeper refuses (a folder that does not exist…) counts as a crash, and the reason
  shows as the service's `problem`.
- **"restarted 3× · last crash 14:02"** counts the restarts after a crash. It resets after 10
  minutes of uptime, and on Start; Restart is not counted.
- **Start** starts a service now: it clears `stopped by you` or `failed` and the crash count. It is
  refused for a running, disabled, invalid or unknown service, for a job of another kind, and for a
  Pomade-bound service while Pomade is not running; a chain's `start` or `restart` on such a
  service is skipped for the same reason.
  **Stop** stops it as stopped by you (SIGTERM, then SIGKILL after 3 s): it stays stopped, and a
  restart due is called off. **Restart** stops a running service (reason `stopped`) and starts it
  again with its job file as it is now, keeping the crash count; one that does not run is started.
  They reach the scheduler from the `pomade-runner` command (`run`, `stop`, `restart`), from
  Runner's frames through the broker, from a chain on the service (`after`, "Chains") and —
  Restart and Start — from an attached tab's header.
- **Job file changes:**
  - disabled (`enabled: false`) → a running service is stopped (reason `stopped`), and its
    `stopped by you`, `failed` and crash count are cleared, in every start mode: enabled again, it
    follows its trigger — it starts when the trigger already happened (login; Pomade runs; its
    project opened since Pomade started), else it waits;
  - the file deleted, or no longer a service → stopped once it has been gone 2 s, then dropped with
    its session and record (an editor that saves by deleting and writing again stops nothing);
  - its `command` or `folder` edited → it keeps running with what it started with and says it
    needs a restart (`needsRestart`); a restart applies the file;
  - the file invalid → nothing starts or stops it until the file is fixed: a half-written edit
    never takes a running server down.
- **States** (`ServiceState` in `src/keeper/model.ts`, the one model of the services view, the
  broker API and the command): `queued` · `starting` · `running` · `restarting` · `failed` ·
  `stopped-by-you` · `waiting` · `waiting-for-pomade` · `disabled` · `invalid` · `removed`.
- **Records.** What the keeper does not know is written on every change, so a restarted scheduler
  carries on where the last one stopped, in two files by what each field describes:
  - the services the Owner stopped (`stopped by you`) — an intent, which holds on any Mac — in
    `services.json` in the records folder (`{ "stoppedByYou": [...] }`), written only when that
    list changes;
  - what describes this Mac's processes — crash counts, a restart due, a service given up on
    (`failed`), the last start's problem, the crash window going (`window`: its History row's id,
    first restart, restarts, crash ends, the sessions they ended and the one its latest restart
    started) — in `services.json` in the state folder. A service that crash-looped on one Mac is
    started afresh on another.
- Without a known workspace, or while the scheduler does not follow the keeper, supervision does
  nothing.

**Service events** (`src/keeper/supervisor.ts` `onEvent`, the record in `src/scheduler/model.ts`
`ServiceEvent`). Every start, stop, restart and give-up of a service is a History record of its
own: what happened (`what`: `started` · `stopped` · `restarted` · `gave-up`) and its cause, the
Trigger History shows:

| Cause (`cause`) | Trigger | When |
|---|---|---|
| `login` | Mac startup | a `login` service started by the scheduler's first supervision when that scheduler start is a Mac login ("Firing hooks", **Mac login**); a service that outlived a log-out keeps running and writes nothing |
| `runner-started` | Runner started | a `login` service started by the scheduler's first supervision when that start is no Mac login — a crash-restart of the scheduler, an update of Runner, the first start after an update with the keeper running, or a login session that cannot be told while the keeper ran — and the service was not running |
| `pomade-started` | Pomade started | a `pomade-started` service started once Pomade runs |
| `first-open` | first open | a first-open service started at its project's first open (`detail`: the project's name) |
| `pomade-quit` | Pomade quit | a Pomade-bound service stopped when Pomade quit, or found running while Pomade is closed |
| `you` | you | Start, Stop, Restart — from Runner, its tab's header, Needs you, the command — or Ctrl+C or Stop in its tab (`detail` `tab`) |
| `chain` | chain | a chain's action ("Chains") |
| `crash` | crash | the restarts of a crash window, and giving up |
| `keeper` | keeper | the keeper that held its session ended (crashed, or replaced): restarted when it is due, else stopped |
| `job-file` | job file | its file made or turned on (started, `created`), turned off (`disabled`) or deleted (`removed`) — stopped —, or its project moved (`moved`: restarted under its new id) |

A Runner update writes nothing: the scheduler reattaches the services and the keeper hands their
sessions on. The cause of a staged start is taken when the service becomes due and kept until it
starts.
- **The record** is a `RunRecord` with `event` (`ServiceEvent`: `what`, `cause`, `detail`, the
  session it started by the keeper's start stamp (`session`), the sessions it ended (`ended`), a
  crash window's `restarts` and distinct crash `ends`); `startedAt` and `durationMs` `null`;
  `dueAt` when it happened, `endedAt` when it was last written; `state` `done`, `failed` for giving
  up and a chain's action the keeper refused, `skipped` for a chain's with nothing to do; `trigger`
  `chain` for a chain's, else `manual`; `exitCode` and `signal` a crash's; `reason` a chain's skip
  or failure, or why the last start of one that gave up failed. A record an older build wrote for a
  chain's action (`action`) reads as its event.
- **A crash window** is one row: its first restart writes it ("restarted · exit 1"), each further
  restart writes it again in place ("restarted 4× · exit 1, 137" — each distinct exit code, signal,
  or "could not start" once). The window is kept in the service's supervision record, so a
  scheduler restarted mid-window goes on updating the same row. It ends when the crash count
  resets — 10 minutes up, Start, turned off, its Pomade start over — or when the service gives up,
  which is its own row ("gave up after 5 crashes", **failed**). A crash then Stop before the restart
  writes the stop alone.
- **The session's end.** The card of an event that started a session finds the event that ended it
  (`history.sessionEnd`): the one whose `ended` holds that session.
