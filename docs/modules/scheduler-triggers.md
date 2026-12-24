---
doc: docs/modules/scheduler-triggers.md
audience: engineers, product
holds: the scheduler's triggers in full — schedules, hooks and firing them, chains, a run's context, the loop guard
kind: reference
---

# Module: scheduler — Triggers

Detail of the [`scheduler`](scheduler.md) module: triggers. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

**Schedules:**
- **Shapes:**
  - once at
  - every N minutes or hours (optionally within hours)
  - daily at one or more times
  - weekly on chosen days
  - monthly on one or more days (the last day, the first Monday…)
- **Weekdays only / Weekends only** filter.
- **Clock:** local time, following the Mac's clock.
- **Engine:** the format and next-occurrence engine are `pomade-kit`'s `schedule-format`.
- **No raw cron syntax.**
- **UI:** shows every schedule in words ("weekdays at 7:00").
- **Firing** (`src/scheduler/triggers.ts`, `runs.ts`). Every tick the scheduler takes each enabled,
  valid scheduled job's occurrences since its previous look (`occurrencesBetween`; a look over
  more than 1,000 keeps the earliest and always the latest):
  - the latest one runs when it is at most 5 minutes old (`ON_TIME_MS`) — a tick, a short stall or
    a wake within 5 minutes still runs it, at once;
  - every other one is **missed**: the Mac slept through it, was off, the clock jumped past it, or
    the switch held it. Missed runs go to the job's missed-run policy ("Missed runs and load");
  - the previous look is kept as the scheduler's last alive time, so a scheduler started after
    being stopped — the Mac off — sees what it missed; nothing before the scheduler's first start
    ever is due. A clock set back is a fresh start, so the next occurrence after the new time runs;
  - while the keeper is not followed nothing is due: the look waits for it, so a short keeper
    outage delays a run instead of losing it.
- **Once at** runs once; after its time it has no next run and shows as **finished**.
- Script, agent and git jobs fire on schedules, hooks and chains. A manual job fires on none: the
  scheduler never starts it, it has no next run and never shows in Next up; Run now runs it with
  trigger `manual`, and a run of it that ends done or failed fires its chains like any run.

**Hooks:**

| Hook | In the file | Source | Note |
|---|---|---|---|
| Mac login | `hook: { event: login }` | Runner | one-shot scripts, once per login, after the warm-up |
| Pomade started | `event: pomade-started` | platform event bus (`pomade.ready`) | once per Pomade start, when Pomade is ready (tabs restored) |
| First open of project X since Pomade started | `event: project-first-open` | platform event bus (`project.opened`) | `project` filter, none = any project; the Workspace project is no project here |
| Project X opened (every time) | `event: project-opened` | platform event bus (`project.changed`) | every time a project becomes the active one, its first open included; `project` filter as above |
| Project created | `event: project-created` | platform event bus (`project.created`) | — |
| Agent session finished | `event: session-finished` | `pomade-agents` event B | `started-by` picks whose sessions fire it: the person's (default) and Runner's; the loop guard stops an agent job that follows Runner's sessions from firing another |
| Session status changed to X | `event: session-status` | `pomade-agents` event C | fires for every session, Runner's too; the Agents app tells of no status a run's end sets, so an agent job cannot fire itself |
| Another job finished (done / failed / any) | `after: { job, result }` | Runner | a **chain** |

**Firing hooks** (`src/scheduler/hooks.ts`, `runs.ts`):
- An event fires every valid, enabled script, agent and git job whose `hook` names it and whose filters it passes; a
  filter left out takes any value. Every event comes through one firing path, `hook()`, with the
  context its runs get in their environment and the name of its project, which the run's cause
  keeps.
- **Mac login** is a scheduler start at another **login session** than the one the scheduler last
  acted on (`src/scheduler/login-session.ts`). The login session is the Mac's own GUI session of
  the user, named by its `loginwindow` process — the session's leader, the process macOS records
  in `utmpx` on the line `console` and that creates the user's launchd GUI domain: its pid and
  start time, read with `ps` (no permission needed). macOS starts a new one at every log-out and at
  startup, and it lives as long as the session. So a log-out and log-in and a Mac restart are each a
  login, whether or not the keeper outlived them (the keeper is a detached process and survives a
  log-out); an update of Runner, a restart of the scheduler after a crash, sleep and fast user
  switching away and back are none. The login session acted on is kept in `login.json` in the state
  folder, written once a login's hooks fired (at once at a start that is no login). With none kept —
  the first start after Runner is installed, or updated to a Runner that keeps it — or a login
  session that cannot be told, the keeper decides: a start that had to start the keeper
  (`startedKeeper` in `src/keeper/sessions.ts`) is a login, one that found it running is none; so an
  install is a login and an update is not. The decision is made once per scheduler, when it first
  follows the keeper, and said in the log (`login: a new login session (loginwindow 76407, since
  2026-11-25T12:46:11.000Z) — …`, `start: the same login session (…) — no login …`); a login fires
  the login hooks once, in a known workspace, and the services' supervision asks the same decision
  for the cause of the services its first look starts (`login` or `runner-started`, "Service
  events"). The keeper that outlived a log-out is kept: its services and runs go on.
- **Pomade's events** (`src/integrations/pomade.ts`, `src/integrations/pomade-start.ts`,
  `scheduler.ts`) are heard while the scheduler is connected to Pomade. One that came while Pomade
  or the scheduler was not listening does not exist: nothing catches it up.
  - **Pomade started** fires on the first `pomade.ready` of a Pomade start. The event is sticky — a
    scheduler that connects, or connects again, while the same Pomade runs hears it at once — so a
    Pomade start is named by the `startId` it carries: Pomade's id of this launch, new at every
    start, the same over reconnects (`host.info().startId` answers it too). The start each workspace
    fired for is kept in `pomade-started.json` in the state folder: a reconnect, a scheduler
    restarted or updated, fires nothing again. A workspace switch starts the scheduler again on the
    new workspace, which fires its own Pomade started hooks once for that Pomade start; switching
    back fires nothing. A Pomade older than 0.3.9 names no start: its `host.info` has no `startId`
    and its `pomade.ready` never reaches the app (`pomade-kit` drops a ready without one). Asked
    at every connection, such a Pomade counts as ready at once: the services run with it, the
    project in front and every later `project.opened` count as opens — kept in memory over
    reconnects until the scheduler finds Pomade closed — and the Pomade-started hooks are skipped,
    logged at each connection ("Pomade 0.3.8 names no Pomade start (older than 0.3.9): …").
  - **First open of a project** fires once per project and Pomade start, on `project.opened` for a
    project (not the Workspace project). The project in front at the first ready of a Pomade start
    counts as opened then — its own `project.opened` came right after `pomade.ready`, possibly
    before the scheduler listened; heard as well, it fires nothing twice. A project this workspace
    does not have is ignored: Pomade switched workspace and this scheduler has yet to follow. The
    projects opened are kept with the start in `pomade-started.json`: a scheduler restarted while
    the same Pomade runs fires no first open again, and a new Pomade start forgets them. An open
    heard on a connection before its ready named the Pomade start waits for it. A hook job made or
    enabled after its project's open does not run for it: it runs on the next Pomade start's first
    open. The open also starts the services that start on that project ("Services").
  - **A project opened** fires on `project.changed` (subscribed in the manifest) whenever the
    project in front becomes another project — not the Workspace project; the same project again
    (renamed or moved) fires nothing. The project in front at the first ready of a Pomade start
    counts as opened then. A ready heard again on the same Pomade start (a reconnect, a restarted
    scheduler), and a change heard before the connection's ready named the Pomade start, only set
    the project in front.
  - **Project created** fires on `project.created`, with the new project; it is this workspace's
    from then on.
  - Pomade's projects are read as soon as the scheduler connects, and again on `project.created`
    and `project.renamed`: `project.list` answers only once Pomade's workspace is loaded, complete.
    The connection's `pomade.ready` is acted on once that first list is in.
- **The Agents app's events** (`src/integrations/agent-events.ts`, `pomade.ts`, `scheduler.ts`) —
  `pomade-agents:session.closed` (B) and `pomade-agents:session.statusChanged` (C), subscribed in
  the manifest, as `../pomade-agents/docs/CONTRACTS.md` "Published events" defines them. Each
  payload is checked against the contract before Runner trusts it; one that is not the contract's
  is logged and ignored. Like Pomade's, they are heard only while the scheduler is connected; the
  Agents app replays none.
  - **Agent session finished** fires on B, whatever its `reason` — one Runner does not know is an
    end too. The hook's `started-by` picks the sessions it fires for: `manual` — a session with
    `startedByRunner: false` — and `runner` — one with `startedByRunner: true` (the Agents app's
    record keeps the mark, so a session an agent run started and the person resumed in a tab stays
    Runner's); without it the hook takes `manual` alone.
    - **Loop guard for B.** A Runner session's end fires the hooks that take `runner`; if one is
      an agent job, its own session's end would fire it, or the next such job, over and over. So
      a session of an agent job that itself follows Runner's sessions (a `session-finished` hook
      with `runner` picked) fires no agent job: neither itself nor another that follows. Scripts
      and git jobs fire as always: they start no session. The session's job is found by the
      event's `job` (the job's name, unique among jobs). The 10-in-10-minutes safety net
      stays behind it.
  - **Session status changed to X** fires on C when its `status` is the event's `to`. It fires
    for a session Runner started too, whoever changed the status: the user, or the Agents app itself —
    an Active session whose tab closed or whose agent quit becomes Finished, a new turn makes a
    Finished, On hold or Done one Active, a provider's closed task makes one Done.
    - **No loop guard for C.** The Agents app publishes no change that the end of a Runner run makes
      (its CONTRACTS "Published events", C, "Not told"), and a run's session starts Active, which is no change.
      So the run of an agent job fired by a status tells of no status by itself: the job cannot
      start itself. A change the user causes later in that run's session — a new turn, the closed tab,
      a status set by hand — fires the job once, and that run again tells nothing. So does a run whose end the Agents app
      did not hear: its session, still Active, becomes Finished after 3 quiet days. A job
      whose own work changes a status is left to the 10-in-10-minutes safety net.
  - Both filter on the session's project (its stable id; a session in the Workspace bucket has none,
    and the scheduler gives it `WORKSPACE_PROJECT_ID`: a hook without a project filter takes it, so
    does one with `project: __workspace__`, no other project filter does) and its agent (roster id).
- A hook run has trigger `hook` and its event in `cause` (History: "hook: Mac login", "hook: first
  open of blog", "hook: agent session finished", "hook: session marked Done"; its card: "First
  open of blog"). It joins the queue and waits for the
  warm-up while a staged start is under way ("Missed runs and load"). It has no missed-run policy:
  the switch holds it, and it runs late on release.

**Chains** (`src/scheduler/chains.ts`, `runs.ts`):
- A run that ends **done** or **failed** fires every valid, enabled job whose `after` names its job
  and takes its result (`any` takes both). Failed is any failure: an exit code, a signal, a time
  limit, a start the keeper refused, a lost session. A run stopped by you, skipped or missed fires
  nothing: the person stepped in, or nothing ran.
- Every follower fires, in id order. A script's, agent's or git job's run has trigger `chain` and its parent in `cause` —
  the parent's job, name, run and result — so History shows "chain: after Pull" and its card opens
  the parent's run; `POMADE_PARENT_*` are in its environment. It joins the queue like any run: its
  overlap applies, the switch holds it and it runs late on release, and it never waits for the
  warm-up — it follows a run that already ran.
- A **service** follows with its `action`, through the supervisor, at once — the switch and the
  warm-up never hold a service:
  - `restart` (default) restarts a running service with its job file as it is now, and skips one
    that is not running;
  - `start` starts one that is not running — clearing stopped by you or failed, as Start does —
    and skips a running one;
  - `stop` stops it as Stop does: it stays stopped until Start.
  - Each action is a service event of the service ("Service events"), cause `chain`, with trigger
    `chain` and its parent in `cause`: **done** ("restarted", with the session it started and the
    one it ended, which the supervisor's outcome names), **skipped** with the reason ("restart
    skipped · it is not running"), or **failed** with the keeper's. The runs write it; the
    supervisor writes none for a chain's action. A failed one is noticed and is a Needs-you item as
    the service's `notify` says. An action is no run: it never started (`startedAt` is `null`),
    publishes no `run.started` or `run.finished`, and fires no chain.
- A run that ended while the scheduler was down fires its chains when the next scheduler records
  it. A record already in the history fired them then, and fires nothing again.

**Context for scripts.** Scripts receive the context as environment variables:
- `POMADE_JOB` (the job's id: `backup`, `blog/nightly`), `POMADE_RUN_ID`, `POMADE_TRIGGER`
  (`scheduled` · `caught-up` · `manual` · `hook` · `chain`)
- `POMADE_PROJECT` (a project job's stable id), `POMADE_PROJECT_PATH` (its project's folder,
  absolute — from Pomade's projects as the scheduler last heard them, `projects.json`; absent until
  it has heard them once)
- a hook's context, as its event gives it: `project-first-open`, `project-opened` and `project-created` give
  `POMADE_PROJECT` and `POMADE_PROJECT_PATH` of the event's project (over a project job's own);
  `login` and `pomade-started` give none; the agents' events give `POMADE_SESSION_ID`,
  `POMADE_AGENT` (roster id), `POMADE_SESSION_STATUS` (the session's status then — for a status
  change, the new one), `POMADE_SESSION_TRANSCRIPT` (the session's latest transcript file,
  absolute) and, for a session in a project, `POMADE_PROJECT` and `POMADE_PROJECT_PATH` of its
  project (over a project job's own)
- `POMADE_PARENT_JOB` (the parent's id), `POMADE_PARENT_RUN_ID`, `POMADE_PARENT_RESULT` (`done` ·
  `failed`) (chains)
- a git run gets the same, and `POMADE_WORKSPACE`: `pomade-git` resolves repo names in the
  workspace whose jobs these are

**Loop guards** (`src/jobs/check.ts`, `src/scheduler/loop-guard.ts`):
- **Cycle refusal.** The validator refuses a chain that leads back to itself on every job in the
  loop, naming it: "the chain loops back: a → b → a". A service is never followed, so no loop
  passes through one.
- **Safety net.** A job fired more than 10 times in 10 minutes by hooks or chains — counted per job
  on the scheduler's clock, whatever became of each firing: a run, a skipped run, a service's
  action — is **paused**: that firing and every later one by a hook or a chain is dropped, and
  logged. It is a Needs-you item, *"Paused: triggered 10× in 10 min — looks like a loop"*, with
  Resume, and is noticed once. Run now still runs it, and never counts.
- **Resume** lifts the pause with a fresh count: from Runner's frames (`jobs.resume`), the control
  method `resumeJob`, and `pomade-runner resume-job <job>` — `resume` alone is the switch's.
- The pause and the firings within the window are kept in `runs.json`: a restart neither forgets
  a pause nor starts the count over. A paused job's item shows while its file is there; the pause
  lasts until Resume.
- Every firing passes the guard, Pomade's hooks included. A service's start — at login, with
  Pomade, on a project's first open — is the service's own, and is no firing.
