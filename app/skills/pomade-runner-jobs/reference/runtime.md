# How runs behave

## What every run gets

A script, agent or git run has, beyond the login shell's environment:

- `POMADE_JOB` — the job's id; `POMADE_RUN_ID` — this run's id;
- `POMADE_TRIGGER` — `scheduled`, `caught-up` (a missed run run late), `manual`, `hook` or `chain`;
- `POMADE_PROJECT` and `POMADE_PROJECT_PATH` (absolute) — the job's project, for a project job;
  a project or session hook sets them to the event's project instead
  ([hooks-and-chains.md](hooks-and-chains.md), with the session variables);
- a chain's run: `POMADE_PARENT_JOB`, `POMADE_PARENT_RUN_ID`, `POMADE_PARENT_RESULT`;
- a git run: `POMADE_WORKSPACE`, the workspace root.

## Scripts

Run in the job's `folder` by the login shell. Exit 0 is **done**, anything else **failed**; a run
past its `time-limit` is stopped and fails. `pomade-runner history [job]` prints the latest runs
with their output log.

## Agent runs

- The job fires on time with Pomade open or closed. The run itself needs Pomade: with Pomade
  closed it waits, queued, while Runner opens Pomade, then the agent starts in a Pomade tab.
- Runner starts the agent of the job's `agent` and `mode` from the Agents app's roster in the
  job's `folder`, with the body as its prompt. An agent or mode not on the roster, or a folder that
  does not exist, fails the run.
- The agent works interactively. When its turn is done, Runner types the agent's exit command:
  the run is **done**. An agent that exits before that is **failed**.
- A permission, trust or question prompt makes the run wait for the user (a notice says so); its
  time limit pauses while it waits. `mode: full-autonomy` skips approvals.

## Git runs

- A git job runs Pomade's `pomade-git` on its repos, one at a time, from the workspace root, with
  Pomade open or closed.
- A commit it makes reads `Committed automatically · job "<name>" · <date time>`, with a
  `Pomade-Job:` trailer.
- `commit-push` and `pull` skip a repo while an agent works in it or in a folder that holds it. A
  repo busy with another git operation is waited for, then skipped. A skipped repo still leaves the
  run **done**.
- `pull` runs only on a repo with nothing uncommitted. A conflict is aborted and the run fails,
  the repo left as it was. A push that fails keeps the commit for the next run.
- `pomade-runner history` prints a git run's result per repo.

## Services

- A valid, enabled `start: login` service starts within seconds of being written and keeps running
  when Pomade quits. Services start one at a time, each given up to 30 s to be up, so several new
  ones take longer.
- `start: pomade-started` starts with Pomade (at once when Pomade runs); `start:
  project-first-open` on that project's first open since Pomade started (at once when it was
  opened already). Both stop when Pomade quits, and the next Pomade start begins them fresh. Pick
  `login` for what must be up without Pomade, the others for what is only needed while working in
  Pomade.
- A service that crashes is restarted after a back-off (1 s up to 60 s); 5 crashes within a minute
  make a crash loop, and it gives up as failed.
- Stopped by the user (`pomade-runner stop`, Stop in Runner, Ctrl+C in its tab), a service stays
  stopped until `pomade-runner run`; a Pomade-bound one also starts again on the next Pomade start.
- Disabling a service in its file stops it; deleting the file stops it. An edited `command` or
  `folder` applies on its next restart (`pomade-runner restart <service>`).
- `pomade-runner services` shows every service and where it stands — running, restarting, failed
  after a crash loop, stopped by you, waiting for first open, waiting for Pomade.

## Load and the pause switch

- Low-priority runs share slots: at most 2 run at once (`max-low-priority-runs`), the rest wait
  "queued · N ahead". A job with `low-priority: false` neither waits for nor takes a slot.
- After Runner starts, hook and catch-up runs wait out a warm-up (`warm-up`, 2 minutes).
- `pomade-runner pause [low|all]` holds every run Runner starts by itself — on a schedule, a hook,
  a chain, a catch-up — of low-priority jobs or of all; a run the user starts still goes and
  services keep running. `pomade-runner resume` lets them go; the late ones follow their `missed`
  policy. The switch is the user's: leave it alone unless asked.

## Runner's settings

`Apps/pomade-runner/settings.yaml`, each field optional; change one only when asked, then run
`pomade-runner check`.

| Setting | Range | Default |
|---|---|---|
| `max-low-priority-runs` | 1–16 | `2` |
| `warm-up` | 0–60m | `2m` |
| `long-run-warning` | 1m–24h | `3h` |
| `history-days` | 1–365 | `30` |
| `skills-folder` | a folder inside the workspace, relative to its root — where Runner keeps this skill | `Knowledge/_skills/apps/` |

## When a project moves

When a project is renamed or moved in Pomade, Runner rewrites the `folder:` of the jobs inside it
and renames its jobs sub-folder after the folder's new name — don't. Its jobs' ids change with the
sub-folder (`blog/pull` → `blog-2/pull`), but nothing else is rewritten: another job's `after: {
job: blog/pull }`, and git repos written as paths, still name the old ones. Run `pomade-runner
check` after a move and fix what it prints; a path in `git.repos` fails only when it runs.
