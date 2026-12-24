---
doc: docs/modules/index.md
audience: engineers, product
holds: the module map — each module's scope and where it lives in code, with every non-test file under `src/`, the e2e support and the build accounted for
kind: reference
---

# Modules

A module is a real area of Runner with a home in the code. Tickets name one in `module:`;
process and project-management items use `meta`. A new area
gets its row here first. Every non-test file under `src/` belongs to exactly one row; a test sits
beside the file it tests (`<file>.test.ts`). Every module has a page of its own — a large one
sub-pages beside it (`scheduler-runs.md`) — and its design in full there; this page is the map.

| Module | Covers | Where in code |
|---|---|---|
| `keeper` | Runner's side of the keeper (`pomade-kit/keeper`): its entry, starting and owning it from the scheduler, run and service sessions, per-run output logs, header actions, service supervision, the keychain check and replacing the keeper, following an agent run's turns, process priority | `src/keeper/` — design in [`keeper.md`](keeper.md): the entry `entry.ts` (the keeper's own process, started with the keeper version as its argument); the scheduler's hold on the keeper in `sessions.ts` (start, follow, upgrade, spawn, stop, restart, forget, the keychain check, replacing a keeper that failed it); the keychain check's command, verdict and process age in `keychain.ts` (`POMADE_RUNNER_KEYCHAIN_CHECK` replaces the command in tests); session and run ids in `ids.ts`; the keeper version digest in `version.ts`; a service as a session — its header actions, finding it by name — in `services.ts`; service supervision (staged start, crash back-off, Pomade-bound lifetimes, records) in `supervisor.ts`, its port and URL checks in `readiness.ts`; the shared model of sessions, services and their states in `model.ts`; an agent run's turns — the scheduler attached as a viewer, the kit's agent-state scanner, the agent working, waiting for you, its background work and its background-work question, typing the exit command and Escape — in `agent-turns.ts`. The build ships the keeper's run-time packages (`scripts/build.mjs`) |
| `scheduler` | the always-on backend (login item): triggers (schedules, hooks, chains), the loop guard, missed-run policies, the start queue and load control, the run lifecycle for scripts, agents and git (an agent run's keychain check, its waits for you and for its background work, how its end reads), history and captured output (a run's output with the program's colours and bold, `terminal-text.ts`), Needs you, the workspace settings, project moves, deleting a job, the control socket | `src/scheduler/` — file map, rules, invariants, tests and limits in [`scheduler.md`](scheduler.md), the design in full on its sub-pages: [triggers](scheduler-triggers.md), [runs](scheduler-runs.md), [missed runs and load](scheduler-missed-runs-and-load.md), [notifications](scheduler-notifications.md), [workspace, records and the control socket](scheduler-workspace.md). Entry `main.ts`, wiring in `scheduler.ts`, the run lifecycle in `runs.ts`, the command's control protocol in `control/` |
| `jobs` | the job file format (the `description` field included; a session hook's `project` that may be the Workspace and its `started-by`), loading and watching the jobs folder, validation, writing job files field-only (a multi-line description as a literal block), a trigger in words, the `pomade-runner` command, the agent skill's copy in the skills folder | `src/jobs/` — design in [`jobs.md`](jobs.md): the model of a checked job in `model.ts`; one file read against the format in `parse.ts`, its frontmatter with the line of every field in `document.ts`; every file checked together — chains, loops, names, project ids — in `check.ts`; an error as one line in `format.ts`; reading the jobs folder in `folder.ts`, watching it in `loader.ts`; field-only writes and new files in `edit.ts`; a trigger in words in `words.ts`; the command in `cli/` (`main.ts` the entry, `cli.ts` what each command prints and its exit codes, `output.ts` the command's stdout and stderr, which end the command quietly when their reader closes the pipe); the agent skill's copy in the workspace's skills folder — placed, mirrored, moved, linked to no agent — in `skill/place.ts`. `jobs` owns the agent skill, `app/skills/pomade-runner-jobs/`, and the docs sweep checks it with this module. Its master copy is that folder (`SKILL.md` and `reference/`); `skill.test.ts` checks its examples with the validator, its links, and that it mentions every field, value, hook event, schedule shape, setting and command the code has |
| `ui` | the side panel, the Runner tab (Jobs · History · Services · Settings), the job form, result cards, the output tab (a run's output in the program's colours, `OutputText.tsx`), the help tooltips, the design-system kit | `src/ui/` — file map, rules, invariants, tests and limits in [`ui.md`](ui.md), the design in full in [`ui-surfaces.md`](ui-surfaces.md) and [`ui-job-form.md`](ui-job-form.md). Entry `main.tsx` and `App.tsx`; the panel in `Panel.tsx`, the tab in `RunnerTab.tsx`, the job form in `form/`, the primitives in `kit/`, every help text in `help.ts` |
| `integrations` | everything that crosses the app boundary: agent jobs (`pomade-agents`), git jobs (`pomade-git`), platform events and notifications, Runner's published API and events, Pomade opened for an agent run, native macOS notifications | `src/integrations/` — design in [`integrations.md`](integrations.md): Runner's API names, checks, events (the payloads of `run.started`, `run.waiting` and `run.finished`, an agent run's `terminal` included) and tab routes (the output tab's key included) in `runner-api.ts`; the connection to Pomade and the API it serves — `jobs.forRepo` to Pomade's Git panel included — in `pomade.ts`; notices and the badge in `notices.ts`; the client of the Agents app (roster, launch spec, projects, session lookup, last message) in `agents.ts`; the Agents app's events `session.closed` and `session.statusChanged`, checked against the contract, in `agent-events.ts`; which Pomade start a workspace's Pomade-started hooks fired for, and the projects opened since it, in `pomade-start.ts`; opening Pomade for an agent run — one opening at a time, until Pomade is ready and the Agents app answers, and whether the opening launched Pomade, which decides that the run that caused it gets its tab (`openRunTab` in `src/scheduler/scheduler.ts`), and for a click on a notification — in `pomade-open.ts`; the notification helper as the scheduler starts it, and who may reach the real one, in `notifier.ts`, its stable copy in `notifier-place.ts`; the helper itself in `notifier/` (`main.swift`, `control.swift`, `place.swift`, `Info.plist`, `icon.svg`) |
| `meta` | process, docs, repo setup, the test suites | `app/` (`manifest.json`, `icon.svg`, `output.svg` the output tab's icon; the skill's folder, owned by `jobs`); `scripts/` (`build.mjs`); `install`, `uninstall`; the configs at the root. Shared by every module: `src/app.ts` (Runner's name and version, read from the manifest), `src/locations.ts` (Runner's two folders — the records folder in the workspace and the machine-local state folder — the paths in each, where a run's output log is found, and where `pomade-git` is). The e2e: `e2e/*.spec.ts` (below); `e2e/support/` — `env.ts` (the built app folder, throwaway folders, a clean environment, running a program to its end, also one whose stdout or stderr reader closes at once), `runner.ts` (Runner as processes with Pomade closed), `scheduler.ts` (a scheduler process under test), `keeper.ts` (asking the keeper over its socket, stopping it in teardown, and failing the teardown — killing the process group — when a process of the test world outlived it), `pomade.ts` (the Pomade checkout, `POMADE_REPO`), `frames.ts` (app frames in a real Pomade), `git.ts` (throwaway repos), `agents.ts` (the scripted fake agent CLI and the fixture Agents app), `notifier.ts` (the stand-in notification helper), `ports.ts` (the two e2e ports, `RUNNER_E2E_PORT_BASE`); `e2e/harness/` (the fake-host page the UI specs open, with stand-ins for the scheduler and the Agents app); `e2e/fixtures/` (`fake-agent.mjs` — its header lists the words a prompt scripts it with and how it ends on the exit command —, `fake-notifier.mjs`, `agents-app/`); `e2e/vite.config.ts` |

## The e2e specs

| Spec | Shows |
|---|---|
| `background.spec.ts` | the scheduler and the `pomade-runner` command as processes, Pomade closed; the command ending quietly when the reader of its stdout or stderr closes |
| `keeper.spec.ts` | the keeper as its own detached process owning the sessions |
| `services.spec.ts` | service supervision, and the command's `run`, `stop`, `restart` |
| `runs.spec.ts` | scheduled scripts, history and output, overlap, notices queued while Pomade is closed, the records the workspace carries |
| `load.spec.ts` | missed runs, the queue, warm-up and the switch, on the injected clock |
| `chains.spec.ts` | chains and the Mac login hook |
| `git.spec.ts` | git jobs through the real `pomade-git`, Pomade closed |
| `native.spec.ts` | macOS notifications while Pomade is closed, with a stand-in helper; with none set, the real one is refused and never placed |
| `install.spec.ts` | `./install` and `./uninstall`, the installed copy; rebuilds `dist/`, so it runs last |
| `pomade.spec.ts` | Runner hosted by a real Pomade (the scheduler started the way the login item starts it) |
| `pomade-git.spec.ts` | a git job made in the form, and Pomade's Git panel showing it |
| `pomade-load.spec.ts` | a missed run that waits for you, in a real Pomade |
| `pomade-hooks.spec.ts` | Pomade started, first open of a project, project opened, project created, a project moved |
| `pomade-lifetimes.spec.ts` | services that run with Pomade over a Pomade quit and restart: the three starts, Stop and Enabled, a scheduler restarted while Pomade runs or is closed, the project-opened hook |
| `pomade-agents.spec.ts` | agent runs against the fixture Agents app and the scripted fake agent: prompts and waiting for you, an agent that never starts, a turn ended without an answer (its screen as the turn ended on the card, not the goodbye to the exit command), background work, the keychain check and a replaced keeper |
| `pomade-agent-hooks.spec.ts` | session finished and status changed hooks: the Workspace project filter, `started-by` (a session Runner started, a resumed one included), the loop guard for agent jobs that follow Runner's sessions |
| `pomade-agents-real.spec.ts` | the same against the real Agents app, a click on a run's row in Live now opening its terminal tab (opt-in: skipped unless `AGENTS_APP_DIST` names its built `dist/`) |
| `pomade-open.spec.ts` | Pomade opened for an agent run, from closed: the first run's tab opens in its job's project, in front; the run behind it opens none |
| `pomade-native.spec.ts` | a waiting run noticed while a real Pomade is closed, with a stand-in helper: the click opens Pomade at the run's tab, and the notice is not repeated |
| `ui.spec.ts` | the UI in the fake host and in a plain browser (the job form — a session hook's Workspace and Started by picks included —, a job's description, result cards, tooltips); `RUNNER_SHOTS=<dir>` saves a screenshot of every state |

Every spec that starts processes tears down through `e2e/support/keeper.ts`: a process of the test
world that outlives its teardown fails the run, naming it.

## Test hooks

Every part of the scheduler reads the time from the `Clock` it is given
(`src/scheduler/clock.ts`). For a run of the real process, `POMADE_RUNNER_TICK_MS` shortens its
1 s tick, and `POMADE_RUNNER_CLOCK` (an ISO date-time; without an offset, local time) starts its
clock at another time, running `POMADE_RUNNER_CLOCK_RATE` times as fast (default 1) — so a day's
schedule plays out in seconds. Unset, empty or invalid values mean the production ones. A tick
due while the previous one still works is dropped. A wake is simulated the way it is detected:
the scheduler process stopped (`SIGSTOP`) while its clock runs on, then continued — its next tick
comes after a gap. A login is simulated the way it is detected too: `POMADE_RUNNER_LOGIN_SESSION`
names the login session in place of the Mac's; the scheduler stopped, that value changed — the
keeper kept, as at a log-out, or stopped too, as at a Mac restart — then the scheduler started. On a clock many times as fast a short stall of the machine is
a gap of minutes too; the specs with caught-up runs, which a wake holds for the warm-up, run their
clock at most 60 times as fast.
