---
doc: docs/user-guide/hooks-and-chains.md
audience: users
holds: every hook event and its filters (Started by and the Workspace included), chains, the environment a run gets, the loop guard and Resume
kind: reference
---

# Hooks and chains

A job starts on a **schedule**, a **hook** or a **chain** — or, a manual job, only when you start it
([Jobs](jobs.md)). A hook fires when something happens in
Pomade or on the Mac; a chain fires when another job finishes. In the job form's **Trigger** section,
choose `When something happens`, then pick from the **Event** list.

## Events

| Event (the list's label) | Fires | Filters in the form |
|---|---|---|
| `Mac login` | once per login to the Mac — after a log-out and log-in or a Mac restart — after the warm-up | none |
| `Pomade started` | when Pomade is ready (tabs restored), once per Pomade start | none |
| `First open of a project since Pomade started` | the first time you open the project after Pomade starts; later opens do not. A job made after that open waits for the next Pomade start | **Project**: `Any project`, or one of Pomade's projects |
| `Project opened (every time)` | every time the project becomes the one in front in Pomade, its first open since Pomade started included | **Project**: `Any project`, or one of Pomade's projects |
| `Project created` | when you create a project in Pomade | none |
| `Agent session finished` | when an agent session ends: one you started (**Manual**, the default) and, if you pick **Runner**, one an agent job's run started — a session you resumed in a tab included | **Only in project**, **Only agent**, **Started by** — `Manual` · `Runner` |
| `Session status changed to…` | when a session's status changes in the Agents app, by you or by the app itself | **Status** — `Active` · `On hold` · `Finished` · `Done` · `Done–skip/Failed` — **Only in project**, **Only agent** |
| `Another job finished` | a chain: when another job finishes with the result you pick | **Job**, **When it** |

**Only in project** on the two agent session hooks lists `Any project`, `Workspace` — the sessions with
no project — and Pomade's projects. **Started by** is two chips, **Manual** and **Runner**; at least one
stays picked.

**The Agents app changes a status by itself too:** an Active session becomes Finished when you close its tab or
its agent quits, or after 3 quiet days when it runs outside Pomade, and a Finished, On hold or Done one becomes Active when it gets a new turn. The hook fires for
these as for your own changes, about 5 seconds later. It does not fire for the status a session gets when an agent job's run ends.

**`Agent session finished` or `Session status changed to…` with `Finished`?** The first fires every time an agent
ends in a session, after a crash too, and with **Runner** picked after an agent job's run. The second fires when the session is
marked Finished: a crash and a job's run do not fire it, and marking a session Finished by hand does.
An Agents app that has no status Finished never fires the second.

Under the picker the form says what the trigger comes to, e.g. "Runs at Mac login · Once per login,
after the 2-minute warm-up.", "Runs when Pomade starts", "Runs on first open of blog", "Runs whenever
blog is opened", "Runs when a project is created", "Runs after an agent session finishes (started by you or Runner)", "Runs after Pull is done · A chain. History will show “chain: after Pull”".

- Pomade's and the Agents app's events fire only while Pomade runs. One that happens while Pomade or
  Runner is not listening is not caught up. The form says so: "Fires only while Pomade is running, so
  there are no missed runs."
- `Mac login` is a new login to the Mac — a log-out and log-in, or a restart of the Mac — not an
  update or restart of Runner, sleep, or switching to another user and back. Runner tells it by the
  Mac's own login session, which a new login replaces, so a log-out counts even though Runner's keeper
  and the services in it live on. The first start after Runner is installed is a login too. It fires
  the login hooks once, after the services are up and the warm-up has passed.
- `Pomade started` fires once for each Pomade start; a restart of Pomade fires it again, a restart of
  the scheduler does not.
- A session in the Workspace bucket has no project: a hook with `Any project` takes it, and so does one
  limited to `Workspace`; a hook limited to a project does not. Its run gets no `POMADE_PROJECT`.
- A hook run has no missed-run policy: while the switch holds it, it waits and runs late.

History shows a hook run as "hook: Mac login", "hook: Pomade started", "hook: first open of blog",
"hook: blog opened", "hook: project <name> created", "hook: agent session finished", "hook: session marked Done".

## Chains

`Another job finished` picks a **Job** — any valid job but a service and the job itself — and **When
it**: `Is done` · `Fails` · `Finishes either way`. Is done: the run ended without an error. Fails: an
exit code, a signal, the time limit or a keeper crash. Finishes either way: both. A run you stopped,
a skipped run and a missed run start nothing; the (i) beside the choice says so.
The three results read the same everywhere — the form, the line under it ("Runs after Pull finishes
either way"), Jobs, the command's `list` ("after Pull finishes either way") and the service chain's line.

- Every follower fires, in id order, and joins the queue like any run: overlap applies and the switch
  holds it. A chain run never waits for the warm-up.
- History shows "chain: after Pull"; its result card names the parent run and opens it.
- A chain that leads back to itself is refused when you save ("the chain loops back: a → b → a"),
  with an (i) on why.
- A **service** can follow a job: **+ Restart, start or stop it after another job** adds the line
  "**Also** [restart it · start it · stop it] after [job] [is done · fails · finishes either way]". Restart
  restarts a running service and leaves one that is not running alone; start starts one that is not
  running; stop stops it until you Start it. A service acts at once: the switch and the warm-up never
  hold it. Each action is a service event in History, with the chain as its cause ([Services](services.md)). A service is never followed.

## What a run gets

A script or git job's run has these in its environment:

| Variable | When |
|---|---|
| `POMADE_JOB` | always — the job's id (`backup`, `blog/nightly`) |
| `POMADE_RUN_ID` | always |
| `POMADE_TRIGGER` | always — `scheduled` · `caught-up` · `manual` · `hook` · `chain` |
| `POMADE_PROJECT`, `POMADE_PROJECT_PATH` | a project job: its project's id and absolute folder. A `First open`, `Project opened` or `Project created` hook gives the event's project; a session hook gives the session's project, if it has one |
| `POMADE_SESSION_ID`, `POMADE_AGENT`, `POMADE_SESSION_STATUS`, `POMADE_SESSION_TRANSCRIPT` | `Agent session finished` and `Session status changed to…`: the session, its agent's id, its status then (for a change, the new one) and the session's transcript file, absolute |
| `POMADE_PARENT_JOB`, `POMADE_PARENT_RUN_ID`, `POMADE_PARENT_RESULT` | a chain: the parent job's id and run, and `done` or `failed` |
| `POMADE_WORKSPACE` | a git job: the workspace whose repos it names |

`Mac login` and `Pomade started` give no extra variables. `POMADE_PROJECT_PATH` is known once Runner has
heard Pomade's projects.

## The loop guard

A job that hooks or chains fire **more than 10 times in 10 minutes** is paused — almost always a loop,
such as a `Session status changed` hook whose script changes a session's status. The firing and every
later one by a hook or chain is dropped. The job shows `Paused` under Next run, and Needs you shows
"Paused: triggered 10× in 10 min" with **Resume** and **Edit job**; it is noticed once. **Resume**
lifts the pause with a fresh count; so does `pomade-runner resume-job <job>`. **Run now** still runs a
paused job and never counts. A pause survives a restart of Runner.

An `Agent session finished` hook with **Runner** picked would loop through an agent job: the end of the
job's own session fires it again. So the end of a session of an agent job that itself follows Runner's
sessions fires no agent job — not itself and not another that follows. Scripts and git jobs fire as
usual, since they start no session. A session you resumed in a tab is still the agent job's, so its
end follows the same rule. The 10-in-10-minutes pause above stays behind it. A `Session status changed
to…` hook fires for Runner's own sessions too. An agent job on it does not start itself: the end of its run
fires no status hook. If you then continue that run's session, close its tab or set its status, the hook fires once for that.

## In the job file

```yaml
hook: { event: login }
hook: { event: project-first-open, project: <project id> }     # no project = any
hook: { event: project-opened, project: <project id> }         # every open; no project = any
hook: { event: session-finished, project: <id>, agent: claude, started-by: [manual, runner] }
hook: { event: session-finished, project: __workspace__ }      # sessions with no project
hook: { event: session-status, status: done }                  # active · on-hold · finished · done · done-skip
after: { job: photo-backup, result: failed }                   # done · failed · any
after: { job: blog/pull, result: done, action: restart }   # on a service
```

`started-by` is `manual`, `runner` or both, one at least; left out it is `[manual]`, and the form leaves
it out for Manual alone. `__workspace__` is the Workspace's id, valid as `project` on the two agent
session hooks only. Events are `login`, `pomade-started`, `project-first-open`, `project-opened`, `project-created`,
`session-finished` and `session-status`. The form writes the filters it offers and leaves the others as the file has them.

Tickets: T-010, T-013, T-014, T-046, T-047, T-048, T-064, T-065.
