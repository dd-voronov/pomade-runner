---
doc: docs/ARCHITECTURE.md
audience: engineers, product
holds: the map of Runner — what it is, the stack, its parts, the repo layout and the docs map, its interfaces, the job file, settings, data and locations, and the design in summary, each area's detail on its design page
kind: reference
---

# Runner — Architecture

`pomade-runner` ("Runner" in the UI) is the Pomade app that runs things without the Owner. It runs:
- **always-on services**: from Mac startup, outliving Pomade, or only while Pomade runs;
- **scripts, git operations and unattended agent runs**, on schedules, hooks and chains.

It keeps runs going when the Mac sleeps or Pomade is closed, and keeps the Mac responsive while
they run. Every result reaches the Owner as a notification and a result card. It is a
workspace-level app: one list of every job, filterable to the current project.

This page is the map: the stack, the parts, where things live in code, Runner's interfaces, the job
file, the settings, where data is kept, and the design of each area in a few lines. Each area in
full — states, rules, numbers, files, invariants, tests and limits — is on its module's pages in
[`modules/`](modules/index.md); how to use Runner is in the [user guide](user-guide/index.md). The platform's rules are in
`../Pomade/docs/PLATFORM.md`; what an app codes against is `../Pomade/docs/HOST-API.md`.

## Stack

TypeScript (strict) everywhere, on `pomade-kit` (`github:dd-voronov/pomade-kit#v0.32.0`; the pinned
tag is in `package.json`). It is built for Pomade 0.3.9 or later (`engines.pomade` in
`package.json`): `./install` refuses while an older Pomade runs, one updated on disk and not yet
reopened. Met all the same — a Runner already installed — an older Pomade names no start
(`host.info` has no `startId`): it counts as ready at once, and only the Pomade-started hooks are
skipped.

| Part | Built with | Why |
|---|---|---|
| UI | React 19, CSS modules over `src/ui/tokens.css`, bundled by Vite | the tab grows into several views and a form with many dependent fields: component state and composition carry that; Pomade's renderer is React with CSS modules and tokens, so the look and the habits are shared; no UI framework on top |
| Scheduler, keeper, command | Node programs on Pomade's runtime (Electron in Node mode), each bundled by esbuild into one `.mjs` file with everything it imports; the four packages the keeper loads at run time ship beside them | an installed copy has no `node_modules` of the repo; one file per entry runs from the build folder alone |
| Notification helper | Swift, compiled with `swiftc` from Apple's command line tools and signed ad hoc by `npm run build`; Apple silicon | macOS shows a notification, and gives its click back, only for an app, which a Node program is not |
| Tests | vitest for logic; Playwright for the built app — the UI in `pomade-kit`'s fake host, the scheduler and command as processes, Runner hosted by a real Pomade, the install script | the family's split: input matrices in vitest, behavior through the real thing in e2e |
| Lint | ESLint flat config, type-aware typescript-eslint with hand-picked rules, React's hook rules, Playwright's rules | the platform's approach: silent bug classes, not style |

## Parts

| Part | What it does | Lifecycle |
|---|---|---|
| **UI** | the Runner side panel and the Runner tab, in Pomade (`pomade-app://pomade-runner/`) | hidden-not-unmounted, like every pane |
| **Scheduler** | the always-on backend: loads job files; supervises the services; evaluates triggers; applies missed-run, queue and load policies; starts the keeper and starts runs through it as its owner; writes history; posts notices; publishes events; serves Runner's API | a login item (launchd) that keeps running when Pomade quits; updated and restarted freely; reconnects to the keeper and its running sessions on restart |
| **Keeper** | `pomade-kit/keeper`, run as Runner's own detached process (`backend/keeper.mjs`): holds every service's and run's terminal session (PTY); serves the attach protocol Pomade tabs use; reports exits | started by the scheduler (`startKeeper`), and started again when it dies; does not notice a scheduler restart or update; a keeper update hands the open PTYs to the new keeper process, so sessions keep running |
| **Notification helper** | a small background app named "Runner", no window and no Dock icon: posts and removes Runner's macOS notifications while Pomade is closed, and passes their clicks back; it decides nothing | the scheduler keeps a copy in the state folder and opens it; it asks the scheduler over the control socket what to do and quits when there is nothing left; a click starts it again |
| **`pomade-runner` command** | checks job files; lists jobs, projects, runs, history, services and sessions; runs, stops, restarts, enables and disables a job; sets the switch; settles missed runs — every subcommand in [`user-guide/command.md`](user-guide/command.md) | on `PATH` via `~/.pomade/bin`; reads the job files and the settings and talks to the scheduler directly, so it works with Pomade closed |
| **Skill** | `pomade-runner-jobs` teaches agents the job format and location | master in `app/skills/pomade-runner-jobs/` — a short `SKILL.md` and the reference files it links (`reference/`) — shipped in the build at `skills/pomade-runner-jobs` (the manifest's `skills`); the scheduler keeps a copy in the workspace's skills folder, and gives it to no agent |

**Placement:** an app (`../Pomade/docs/PLATFORM.md` rule 1). The UI runs in a Pomade tab or side
panel; a backend and commands only where the hosting model allows them (PLATFORM "How an app lives
inside Pomade").

**What Runner tracks:** only jobs created in Runner. A terminal opened by hand, inside Pomade or
outside it, is just a terminal.

**Pomade is never required for a run to keep going.** Services, scripts and git jobs run while
Pomade is closed. An agent run needs Pomade to start — its launch spec comes from `pomade-agents`
through Pomade's broker: one due while Pomade is closed has Runner open Pomade first ([runs](modules/scheduler-runs.md) "Agent runs",
**Pomade opened for a run**). Once started it runs in the keeper like any run.

## Repo layout

A module is a real area of Runner with a home in the code; every non-test file under `src/` belongs
to exactly one. The full map — each module's files, the e2e support and the e2e specs — is
[`modules/index.md`](modules/index.md); each module has a page of its own, and a large one sub-pages
beside it.

| Module | Covers | Where in code |
|---|---|---|
| `keeper` | Runner's side of the keeper (`pomade-kit/keeper`): its entry, starting and owning it from the scheduler, run and service sessions, per-run output logs, header actions, service supervision, the keychain check and replacing the keeper, following an agent run's turns, process priority | `src/keeper/` — [`modules/keeper.md`](modules/keeper.md) |
| `scheduler` | the always-on backend (login item): triggers (schedules, hooks, chains), the loop guard, missed-run policies, the start queue and load control, the run lifecycle for scripts, agents and git (an agent run's keychain check, its waits for you and for its background work, how its end reads), history and captured output (a run's output with the program's colours and bold, `terminal-text.ts`), Needs you, the workspace settings, project moves, deleting a job, the control socket | `src/scheduler/` — [`modules/scheduler.md`](modules/scheduler.md) |
| `jobs` | the job file format (the `description` field included), loading and watching the jobs folder, validation, writing job files field-only (a multi-line description as a literal block), a trigger in words, the `pomade-runner` command, the agent skill's copy in the skills folder | `src/jobs/` — [`modules/jobs.md`](modules/jobs.md); the command in `src/jobs/cli/`; the skill's master copy in `app/skills/pomade-runner-jobs/` |
| `ui` | the side panel, the Runner tab (Jobs · History · Services · Settings), the job form, result cards, the output tab (a run's output in the program's colours, `OutputText.tsx`), the help tooltips, the design-system kit | `src/ui/` — [`modules/ui.md`](modules/ui.md) |
| `integrations` | everything that crosses the app boundary: agent jobs (`pomade-agents`), git jobs (`pomade-git`), platform events and notifications, Runner's published API and events, Pomade opened for an agent run, native macOS notifications | `src/integrations/`, `notifier/` (Swift) — [`modules/integrations.md`](modules/integrations.md) |
| `meta` | the app's static files, the build and install scripts, what every module shares, the test suites | `app/`; `scripts/`; `install`, `uninstall`; the configs at the root; `src/app.ts`, `src/locations.ts`; `e2e/` |

**The build folder** (`dist/`, what `pomade apps install` copies):

| Path | What |
|---|---|
| `manifest.json`, `icon.svg` | the static files of `app/` |
| `index.html`, `assets/` | the UI — one bundle for the panel, the tab and a plain browser |
| `backend/scheduler.mjs` | the scheduler, the manifest's always-on `backend` (`restartOnUpdate`: an update restarts it) |
| `backend/keeper.mjs` | the keeper's entry, which the scheduler starts with the keeper's version as its argument |
| `node_modules/` | what the keeper loads with `require` at run time, which a bundle cannot carry: `node-pty` (`package.json`, `lib/`, `prebuilds/darwin-*` — its binary is N-API, so it loads in any Pomade runtime with no rebuild; the build sets its helper's executable bit), `@xterm/headless`, `@xterm/addon-serialize`, `@xterm/addon-unicode11` — the versions `pomade-kit` resolves |
| `cli/pomade-runner.mjs` | the `pomade-runner` command |
| `notifier/` | the notification helper's app bundle, under a name without `.app`: it runs only as the scheduler's copy |
| `skills/pomade-runner-jobs/` | the agent skill, from `app/skills/` (the manifest's `skills`; the build checks each folder has its `SKILL.md`) |

**The docs** (`docs/`, and `README.md` at the root — what is in the box, develop, test, install, the
dev link):

| Doc | Holds |
|---|---|
| [`modules/index.md`](modules/index.md) | the module map — each module's scope and where it lives in code, with every non-test file under `src/`, the e2e support and the build accounted for |
| [`modules/scheduler.md`](modules/scheduler.md) | the scheduler module (with the keeper's supervision and turn-following it drives) — what it does and its rules, the file map of `src/scheduler/`, invariants, tests, known limits |
| [`modules/ui.md`](modules/ui.md) | the ui module — what it does and its rules, the file map of `src/ui/`, invariants, tests, known limits |
| [`modules/integrations.md`](modules/integrations.md) | the integrations module — what Runner offers through the broker and the bus, in full |
| [`modules/jobs.md`](modules/jobs.md) | the jobs module — the job file in full: fields by kind, format rules, a git job's repos, validation, the jobs on the UI; the agent skill's copy |
| [`modules/keeper.md`](modules/keeper.md) | the keeper module — sessions, the keychain check, attached tabs, service supervision, service events |
| [`modules/scheduler-triggers.md`](modules/scheduler-triggers.md) | schedules, hooks and firing them, chains, a run's context, the loop guard |
| [`modules/scheduler-runs.md`](modules/scheduler-runs.md) | a run's states and execution, a script's run, agent runs, git runs, History |
| [`modules/scheduler-missed-runs-and-load.md`](modules/scheduler-missed-runs-and-load.md) | last alive, wake, missed-run policies, the queue and slots, the switch, warm-up, time limits |
| [`modules/scheduler-notifications.md`](modules/scheduler-notifications.md) | Notify me, Needs you, notices and the badge, macOS notifications while Pomade is closed |
| [`modules/scheduler-workspace.md`](modules/scheduler-workspace.md) | the scheduler's workspace, the one-time move of the records, Project renamed, the control socket |
| [`modules/ui-surfaces.md`](modules/ui-surfaces.md) | the ui's surfaces — the side panel, the Runner tab and its routes, the output tab, frames, the result card, Open in Git, help, theme |
| [`modules/ui-job-form.md`](modules/ui-job-form.md) | the job form in full |
| [`user-guide/index.md`](user-guide/index.md) | the Runner user guide's map — what Runner is for and a summary of each guide page |
| [`user-guide/getting-started.md`](user-guide/getting-started.md) | installing Runner, the side panel, the Runner tab and its views, the switch, the scheduler that runs with Pomade closed |
| [`user-guide/jobs.md`](user-guide/jobs.md) | the four kinds of job, the job file (the description included), the Jobs view, creating and editing a job in the form, Enabled, Open file, Delete, policies |
| [`user-guide/schedules.md`](user-guide/schedules.md) | the schedule shapes of the job form, the weekdays filter, typing a time in words, how a schedule fires, the schedule in the job file |
| [`user-guide/hooks-and-chains.md`](user-guide/hooks-and-chains.md) | every hook event and its filters, chains, the environment a run gets, the loop guard and Resume |
| [`user-guide/services.md`](user-guide/services.md) | services — creating one, when it starts and counts as up, crashes and restarts, Start, Stop and Restart, services that wait for a project or for Pomade, when Pomade quits, the Services view, the service's terminal tab, its starts and stops in History |
| [`user-guide/agent-jobs.md`](user-guide/agent-jobs.md) | agent jobs — the Agent section of the job form, modes and Full autonomy, how a run starts and finishes (an agent's background work, a turn without an answer), a run that waits for you (a prompt, a question, Claude's consent to Full autonomy, a screen Runner does not know, an agent that has not started), the keeper's keychain, Open session, Pomade opened for a run, what needs the Agents app |
| [`user-guide/git-jobs.md`](user-guide/git-jobs.md) | git jobs — the Git section of the job form and its repository list, what a run does and how it ends, what a pull got, the result card and Open in Git, how Pomade's Git panel shows the jobs |
| [`user-guide/missed-runs-and-load.md`](user-guide/missed-runs-and-load.md) | missed runs and their policies, Wait for me and Run at…, overlap, the switch, low priority and the slots, the warm-up, time limits, the long-run warning, the Settings view |
| [`user-guide/results.md`](user-guide/results.md) | History and its filters, service events, the result card (a turn without an answer, background work, Runner's answers, Open in Git), a run's output tab, Needs you and its items, notices and the badge, Next up and Running now |
| [`user-guide/command.md`](user-guide/command.md) | the pomade-runner command — every subcommand, what it prints, exit codes, what needs the scheduler or Pomade running |
| [`user-guide/known-limits.md`](user-guide/known-limits.md) | what Runner does not do or does only in part |

## Interfaces

Runner talks to Pomade only through the platform: the broker, the bus, notices and attached tabs.
Its full interfaces are in [`modules/integrations.md`](modules/integrations.md).

- **What Runner offers.** Through the broker, to its own frames:
  - `jobs.*`, `services.*`, `runs.*`, `history.*`, `needsYou.dismiss`, `settings.*` and
    `environment.get`;
  - to any caller, `jobs.forRepo`, which Pomade's Git panel asks;
  - to Pomade itself, `quickAction.jobs` and `quickAction.runJob`: the quick action **Run a job**, a
    button in Pomade's icon strip that runs one job.

  Its manifest names the tab's pages Pomade can open: Jobs, History, Services and New job.

  On the platform bus, `run.started` and `run.finished` for every run that started, and `run.waiting`
  for agent runs: when a wait for the person begins, turns into another kind or ends with the run going
  on, told again for every agent run going when the event gains a subscriber and when Runner connects
  to a Pomade where it has one. An agent run's
  events carry what `pomade-agents` reads them by. The names, checks and payloads are in
  `src/integrations/runner-api.ts`.
- **The scheduler's control socket.** The `pomade-runner` command reaches the scheduler over its own
  unix socket, so it works with Pomade closed. Both sides import one protocol,
  `src/scheduler/control/protocol.ts`. There is one scheduler per Pomade.

**Runner uses:**

| Source | What |
|---|---|
| Platform (`pomade:E-027`) | app hosting |
| Platform (`pomade:E-028`) | always-on backend, commands, broker, launching Pomade |
| Platform (`pomade:E-029`) | side panel and badge |
| Platform (`pomade:E-030`) | projects, stable ids, repos (`git.read`: the names git jobs take), open file, folder picker |
| Platform (`pomade:E-031`) | events: `pomade.ready` with its `startId` (`pomade:T-288`), `project.opened`, `project.created`, `project.renamed` (hooks, projects); `project.list`, complete once it answers (`pomade:T-288`) |
| Platform (`pomade:E-032`) | notices and the closed-Pomade queue; the `openAttached` notice action (`pomade:T-286`) |
| Platform (`pomade:E-033`) | Open session |
| Platform (`pomade:E-034`) | attached terminals: the pane, `tabs.openAttached`, `attachedTab.action`; a session's `status` in the tab's header (`pomade:T-286`) |
| `pomade-git` (`pomade:E-042`) | git operations, structured results; a done pull's `commits` (`pomade:T-321`) |
| Platform (`pomade:T-320`) | `git.reveal`: Open in Git on a failed repo (`git.read`) |
| `pomade-kit` (v0.32.0) | SDK, schedule format, date phrases, agent scanners, the keeper library and attach protocol, the git runs contract |
| `pomade-agents` (`calls`) | `roster.list`, `roster.launchSpec`, `roster.projectsFor`, `sessions.lastMessage`, `sessions.find` (`src/integrations/agents.ts`); events B `session.closed` and C `session.statusChanged` (`src/integrations/agent-events.ts`, the agents' hooks) |

## Jobs

A job has a **kind**, a **trigger**, a **folder** and **policies**.

| Kind | Does | Trigger |
|---|---|---|
| **Service** | keeps a command running; restarts it on crash | always on: from Mac startup; while Pomade is running; or from the first open of a project until Pomade quits |
| **Script** | runs a command once per trigger | schedule · hook · chain · manual |
| **Agent** | runs an agent with a prompt, unattended | schedule · hook · chain · manual |
| **Git** | runs `pomade-git <operation> <repo>` for one or more repos | schedule · hook · chain · manual |

### Job files

**Location.** One md file per job, in `<workspace>/Apps/pomade-runner/jobs/`:
- workspace jobs at the top level;
- project jobs in a sub-folder named after the project's folder — the last segment of its root
  (`Projects/blog` → `jobs/blog/dev-server.md`); nothing sits deeper.
- The file name is the job's slug: lower-case letters, digits and single dashes. Other files —
  not `.md`, or hidden (`.x.md`, an editor's swap file) — are not job files.
- A job's **id** is its path inside the jobs folder without `.md`: `backup`,
  `blog/dev-server`. Chains name jobs by id. It names the job's terminal sessions too (see
  "Sessions"), so it is at most 101 characters once encoded — a character other than a letter, a
  digit or `-` counts 3 or more; a longer one is refused.
- A job is bound to its project by the stable project id, so renaming the project doesn't orphan
  it; Runner renames the sub-folder to match. `pomade-runner projects` prints each project's id and
  sub-folder.

**Why md with YAML frontmatter, not JSON.** People and agents both write and read these files:
- an agent job's prompt is prose, and it is the file body: multi-line and diff-friendly, where
  JSON would hold it as one escaped string;
- YAML keeps comments (`# runs at 3:00 — after the backup`), and the form's field-only writes
  keep them in place; JSON has no comments;
- it is the Pomade family's item format (Planner, Board, the editor's properties): one parser
  and one format-preserving writer, `pomade-kit/frontmatter`, and the file opens in Pomade's
  editor or Obsidian as properties plus notes;
- agents already write md with frontmatter across the workspace, so the skill teaches fields,
  not a format.

The costs are YAML's ambiguous values, answered by reading YAML 1.2 core (see "Format rules"),
and nested fields (`git`, `hook`, `schedule`) that are plainer in JSON; Runner's own validation
stands in for an editor-side JSON Schema.

**Readers and writers.** The file is the agents' interface. The Owner edits through the form, which
writes field-only changes, so comments and the body survive. The file on disk is the truth:
- an edit by hand or by an agent applies within a second;
- an invalid file is shown with its error and never runs.

```markdown
---
kind: service                    # service | script | agent | git
name: Dev server
description: |-                  # optional: what the job is for; Jobs shows it on the name
  Serves the blog on :5173.
  Restarted after each pull.
project: <stable project id>     # omit for a workspace job
folder: Projects/blog     # working folder, workspace-relative
enabled: true
command: ./start.sh              # service, script
start: login                     # service: login | pomade-started | project-first-open
start-project: <project id>      # with project-first-open: whose first open; default: project
ready: { port: 5173 }            # service, optional: up = port open / url answers; default: alive after 5 s
notify: on-failure               # on-failure | always | never
---
Notes for humans and agents.
```

**In full** — the fields by kind, the format rules, a git job's repos, validation, and how the UI
reads the jobs — on [`modules/jobs.md`](modules/jobs.md). The agent skill teaches the same
format.

## Settings

The workspace's Runner settings, in `<workspace>/Apps/pomade-runner/settings.yaml` (synced with the
workspace): plain YAML, one field per setting.

```yaml
max-low-priority-runs: 2   # low-priority runs at once; the rest wait "queued · N ahead"
warm-up: 2m                # after login or wake, before caught-up runs
long-run-warning: 3h       # a run going this long asks "still expected?"
history-days: 30           # run history and output logs kept
skills-folder: Knowledge/_skills/apps/   # where Runner keeps its agent skill
```

| Field | Value | Default |
|---|---|---|
| `max-low-priority-runs` | a whole number, 1–16 | 2 |
| `warm-up` | a duration, `0m`–`1h` | `2m` |
| `long-run-warning` | a duration, `1m`–`24h` | `3h` |
| `history-days` | a whole number, 1–365 | 30 |
| `skills-folder` | a folder inside the workspace, relative to its root (an absolute path, `~` or one that climbs out with `..` is a problem) | `Knowledge/_skills/apps/` |

- A missing file, a field left out or an empty one means its default.
- **Checked like a job file** (`src/scheduler/settings.ts`, with the job files' YAML reader): every
  problem is one line, `path:line: field — problem. Fix: …`, a misspelled field gets the closest
  one; a field with a problem counts as its default until it is fixed. `pomade-runner check` checks
  it with the job files, or alone when it is the file named.
- **Followed live:** the scheduler reads it on every tick, so an edit applies within a second, and
  tells Runner's frames (`settings.changed`); `settings.get` answers what applies and the problems.
- **Written field-only** by the scheduler (`settings.set { field, value }`: a count, a duration in
  minutes, a folder, or `null` for the default): only the field's line changes, comments and the rest stay
  byte for byte. A value out of range, or a file that is not readable YAML, is refused with the
  reason. The scheduler is the one writer, with the one validator, Pomade open or closed.

## Data and locations

**App data:** the Owner's job files and settings, and what Runner records, in
`<workspace>/Apps/pomade-runner/`; machine-local state in Pomade's user data
(`app-state/pomade-runner/`); the agent skill's copy in the workspace's skills folder.

Runner writes in two folders, both named only in `src/locations.ts`, each with its own type
(`RecordsFolder`, `StateFolder`) so a path in one is never taken for the other:

- **The records folder**, `<workspace>/Apps/pomade-runner/records/` (`RECORDS_FOLDER`): what is part
  of the Owner's working process — what ran, what failed, what waits, where the switch stands — so
  a copy of the workspace carries it to another Mac. It sits beside the Owner's `jobs/` and
  `settings.yaml`, never inside `jobs/`, so the jobs watcher and `pomade-runner check` never read a
  record as a job. Nothing in it grows while a run goes: a run's output log moves in at the run's
  end.
- **The state folder**, `<userData>/app-state/pomade-runner/` of the Pomade that hosts Runner: what
  describes this Mac's processes — the control socket, the keeper, the output being written, crash
  counts, Pomade's projects as last heard, the login session last acted on.

| What | Where |
|---|---|
| Job files | `<workspace>/Apps/pomade-runner/jobs/` (synced with the workspace) |
| Workspace settings (max low-priority runs 2, warm-up 2 min, long-run warning 3h, history 30 days, skills folder `Knowledge/_skills/apps/`) | `<workspace>/Apps/pomade-runner/settings.yaml` |
| The agent skill's copy | `<workspace>/<skills-folder>/pomade-runner-jobs/` (`SKILL.md`, `reference/`) |
| Run history (one file per day, JSON Lines) | `<workspace>/Apps/pomade-runner/records/history/YYYY-MM-DD.jsonl` |
| A finished run's output log, moved in when the run ends | `<workspace>/Apps/pomade-runner/records/output/<encoded job id>/<run id>.log` |
| Runs going (missed runs waiting for you, queued, running), each job's latest record, the last alive time, the looks the switch holds, the loop guard's firings and pauses | `<workspace>/Apps/pomade-runner/records/runs.json` |
| The switch's position | `<workspace>/Apps/pomade-runner/records/switch.json` |
| Needs-you items, the giving-ups noticed | `<workspace>/Apps/pomade-runner/records/needs-you.json` |
| The services the Owner stopped | `<workspace>/Apps/pomade-runner/records/services.json` |
| Jobs whose id changed when their project moved (old id → new id) | `<workspace>/Apps/pomade-runner/records/renamed.json` |
| The output a live run or a service is writing | `<userData>/app-state/pomade-runner/output/<encoded job id>/<run id>.log` |
| A git run's result while it runs (`pomade-git --json`'s output) | `<userData>/app-state/pomade-runner/output/<encoded job id>/<run id>.json` |
| Session records (job, run, output log, end) | `<userData>/app-state/pomade-runner/sessions.json` |
| Service supervision on this Mac (crash counts, a restart due, a service given up on, the last start's problem) | `<userData>/app-state/pomade-runner/services.json` |
| Pomade's projects as last heard (for `POMADE_PROJECT_PATH`, and to tell a project moved) | `<userData>/app-state/pomade-runner/projects.json` |
| The Pomade start each workspace's Pomade started hooks fired for, and the projects opened in it | `<userData>/app-state/pomade-runner/pomade-started.json` |
| The login session the scheduler last acted on (a Mac login is a start at another) | `<userData>/app-state/pomade-runner/login.json` |
| Where this Mac put the agent skill's copy last | `<userData>/app-state/pomade-runner/skill.json` |
| The notification helper's copy, and the digest of the build's helper it was made from | `<userData>/app-state/pomade-runner/Runner.app`, `notifier.json` beside it |
| macOS notifications: the permission last heard, what is due and what is shown | `<userData>/app-state/pomade-runner/notifications.json` |
| The keeper's own state (session records, exit statuses, `keeper.log`) and its stdout and stderr (`keeper.out`) | `<userData>/app-state/pomade-runner/keeper/` |
| Scheduler log (its stdout and stderr) | `<userData>/app-logs/pomade-runner/backend.log` |
| Scheduler control socket | `<userData>/app-state/pomade-runner/scheduler.sock` |
| Keeper socket (`POMADE_KEEPER_SOCKET`) | `<userData>/run/keepers/pomade-runner.sock` |
| Installed build (the scheduler's login item path) | `<userData>/apps/pomade-runner/` |

How the scheduler follows the workspace Pomade records, the one-time move of the records into the
workspace, and a project renamed or moved (its jobs' folders and sub-folder follow it) are on
[`modules/scheduler-workspace.md`](modules/scheduler-workspace.md). So is **Project renamed**.

## Triggers

A script, agent or git job runs on a **schedule**, a **hook** or a **chain**, or only by hand
(manual). A service has its start instead.
- **Schedules** are `pomade-kit`'s `schedule-format` in local time, shown in words, with no cron.
  Every tick, an occurrence at most 5 minutes old runs; older ones are missed and go to the job's
  policy ("Missed runs and load").
- **Hooks** fire on events:
  - Runner's own: the Mac login;
  - the platform's: Pomade started, a project's first open, project opened, project created;
  - the Agents app's: session finished, status changed.
- **Chains:** a job that follows another runs when that one's run ends done or failed.
- **The loop guard** pauses a job fired too often within its window, until Resume.

Full design: [`modules/scheduler-triggers.md`](modules/scheduler-triggers.md) — schedules, hooks, **Firing hooks**,
**Chains**, **Context for scripts**, **Loop guards**.

## Runs

**A run is a keeper session:**
- it runs in the job's folder, in the user's login-shell environment;
- it goes `queued` → `running` ⇄ `waiting for you` → `done` · `failed` · `stopped by you`;
- low-priority runs start at macOS background priority.

**Kinds of run:**
- **Scripts:** the base case.
- **Agent runs:** take their launch spec, session id and exit from `pomade-agents`, and have Runner
  open Pomade first when it is closed. They wait for you at a prompt and end when the agent's turn
  is done.
- **Git runs:** run Pomade's `pomade-git` and keep its structured result.

**Sessions and services:**
- The scheduler owns the keeper's sessions. Any session opens as an attached Pomade tab.
- Services are supervised: a staged start, crash back-off, and lifetimes tied to Pomade or to a
  project. Each start and stop is a service event.

**History** keeps one record per run that ended, in the records folder.

Full design:
- [`modules/scheduler-runs.md`](modules/scheduler-runs.md): states, execution, a script's run, **Agent runs**, **Git
  runs**, **History**;
- [`modules/keeper.md`](modules/keeper.md): **Sessions**, **Attached
  tabs**, **Services**, **Service events**.

## Missed runs and load

The scheduler keeps its last alive time, so it knows what it missed across sleep, power-off and
clock jumps.
- **Missed runs:** each job's missed runs get one decision by its policy: run on wake, wait for me,
  or skip.
- **Load:**
  - **Low-priority runs** share the slots (`max-low-priority-runs`).
  - **The switch** holds low-priority runs, or every run.
  - **A warm-up** after login or wake holds caught-up runs.
  - **Time limits** stop runs that go on too long; **a long-run warning** asks whether a long run is
    expected.

Full design: [`modules/scheduler-missed-runs-and-load.md`](modules/scheduler-missed-runs-and-load.md).

## Notifications

Each run's notice follows the job's **Notify me**: always, on failure, or never. A notice opens the
run's result card, or a waiting agent run's terminal tab. **Needs you** holds what waits for the
Owner — a failed run, a run waiting for you, a missed run waiting for a choice, a long run — with
the badge counting it. While Pomade is closed every notice waits in Pomade's queue; one about a
Needs-you item, except a failed run, is shown as a macOS notification instead, and its click opens
Pomade at the item. Full design: [`modules/scheduler-notifications.md`](modules/scheduler-notifications.md).

## UI

Runner draws only inside Pomade's frames, on the design-system kit:
- **the side panel:** the switch, Needs you, Running now, Next up;
- **the Runner tab:** Jobs · History · Services · Settings, with routes;
- **the job form;**
- **result cards,** with Open in Git for a failed git run;
- **a run's output tab;**
- **help tooltips.**

Full design: [`modules/ui-surfaces.md`](modules/ui-surfaces.md) and
[`modules/ui-job-form.md`](modules/ui-job-form.md).

The test hooks — the injected clock, a simulated wake and login — are in
[`modules/index.md`](modules/index.md) "Test hooks".
