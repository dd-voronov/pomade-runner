---
doc: docs/modules/scheduler-notifications.md
audience: engineers, product
holds: notifications in full — Notify me, Needs you, notices and the badge, macOS notifications while Pomade is closed
kind: reference
---

# Module: scheduler — Notifications

Detail of the [`scheduler`](scheduler.md) module: notifications. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

- **Notify me** per job: always · on failure · never. A run that ended is noticed as its job says:
  `always` every run that started, `on-failure` a failed one, `never` none; a skipped or missed run
  never.
  The notice names the job and the result ("Backup failed", "exit 3 · <its last line>"); its click
  opens the run's result card (`openApp`, route `run/<job>/<run>`). A failed agent run's line is
  its screen's error, not its goodbye to the exit command (`agentErrorLine`, `agent-runs.ts`): the
  screen is cut at the input box Runner typed the command into — the last line showing the command
  or the box's frame, since the log's plain lines lose a box redrawn in place — and the line is the
  last above it, frame and blank lines skipped
  ("the agent's turn ended without an answer · ⎿ API Error: Not logged in · Please run /login").
- **"Needs you" items always notify:**
  - a failed run
  - waiting for approval
  - wait-for-me missed runs
  - a crash loop that gave up
  - a loop-guard pause
  - a long-run warning
- **The Needs-you model** (`src/scheduler/needs-you.ts`; `NeedsYouItem`):
  - **A failed run** is its job's item — one per job, the latest failure and how many since the
    item came — unless the job says `notify: never`. It goes when the person opens the run's result
    card or dismisses it (`needsYou.dismiss`), when a run of the job is done, or when the job's file
    is gone. Actions: Open (its result card) · Run now · Dismiss.
  - **A service that gave up** after a crash loop is an item while it stays `failed`; Start, a
    fixed or disabled file, or its removal end it. It is noticed once per giving-up. It carries why
    its last start failed (`problem`: the keeper refused it — a folder that does not exist) and
    whether the service has a session (`session`). Actions: Start · View output (the service's
    attached tab with its last output) — View output only with a session; a service that never got
    one (its command could not start) has Start alone, its name opens the job in Jobs, and the card
    and the notice say why it could not start.
  - **A missed run that waits for you** (`missed:<job>`, one per job) is an item while it waits;
    noticed when it comes ("Tidy drafts · missed Sun 03:00"), its click opening the run's card.
    Actions: Run now · Run at… · Skip (`runs.missed`); for more than one missed run Run once · Run
    all N · Run at… · Skip. Its notice's body names them: "It waits for you: Run once, Run all 4,
    Run at… or Skip."
  - **An agent run waiting for you** (`waiting:<job>:<run>`) at a permission or trust prompt, or
    whose agent has not started working, is an item while it waits; it cannot be dismissed.
    Noticed when the wait begins: "<job> needs your approval" ("<job> has not started"), what it
    waits at and that the time limit is paused; the notice's action is `openAttached`: one click
    opens the run's terminal tab at the prompt, in its job's project, and the Runner tab stays as
    it is. While it waits, the run's session carries the status "Waiting for you"
    (`WAITING_STATUS`), which the attached tab's header shows in place of "Running"; it is cleared
    when the run goes on, and the keeper clears it when the session ends. Action: Open at the
    prompt (its terminal tab).
  - **A long-run warning** (`long-run:<job>:<run>`) is an item while its run runs, until dismissed;
    noticed once. Actions: Open · Stop (`runs.stop`) · Dismiss (`needsYou.dismiss`).
  - **A job the loop guard paused** (`loop-paused:<job>`) is an item while it is paused and its file
    is there: *"Paused: triggered 10× in 10 min — looks like a loop"*; noticed once, when it
    pauses. Actions: Resume (`jobs.resume`) · Edit job (its form). It cannot be dismissed.
  - The failed runs' items, and the giving-ups already noticed, are in `needs-you.json` in Runner's
    records folder; the missed runs, the waits, the warnings and the loop guard's pauses are the runs' own, in
    `runs.json`: a restarted scheduler neither forgets an item nor notices one twice.
- **Posting:** the scheduler posts every notice: over its connection while Pomade runs, into
  Pomade's closed-Pomade queue (`<userData>/notices/queue/`) otherwise — and when posting over the
  connection fails.
- **While Pomade runs:** Pomade notices with a click action, and a red badge on the Runner icon
  with the Needs-you count while Needs you is non-empty. Pomade keeps a badge only while it runs:
  the scheduler sets it on every connection, when Pomade is ready (`pomade.ready`) and on every
  change.

## While Pomade is closed

Notices wait in the platform queue and show on the next launch. One about a Needs-you item is shown as
a macOS notification instead (`native-notices.ts`): an agent run waiting for you, a wait-for-me missed
run, a service that gave up, a loop-guard pause, a long-run warning. A failed run's waits in the queue.
How the notification helper is reached is in [integrations](integrations.md) "Native notifications".

- **Queue first.** The notice goes into the queue with a key of its own and is **due** while its item is
  open. Once the helper says macOS took it, it is **posted** and withdrawn from the queue. Whatever goes
  wrong before — no helper, a refused permission, a question nobody answers — leaves it in the queue:
  nothing is lost, and nothing is shown twice.
- **Closed** means Pomade's quit grace (15 s) is over and its socket does not answer, asked again right
  before the orders to post. An item noticed within the grace is posted at its end.
- **Orders.** The scheduler wakes the helper when there is something new to post or remove; the helper
  reports and gets what holds then. So an "Allow" given hours later posts only what still needs the
  person.
- **Permission:** asked the first time something is due. Refused, Settings says how to turn it on
  (`environment.get`); opening Settings makes the helper report it again, and asks the person nothing.
- **Removal:** a notification goes when its item is resolved, and all of them go once Pomade is up.
- **A click** opens what the notice's click opens (`itemAction`), as the item is once Pomade is ready: a
  waiting run's terminal tab, the card of a missed or long run, the Runner tab for a service that gave
  up, a paused job, or an item that is gone.
- What is due, what is shown and the permission last heard are in `notifications.json` in the state
  folder: a restarted scheduler still removes what an earlier one posted.

Known limits: an item Pomade already noticed is not posted when Pomade quits. A permission allowed later
in System Settings posts an earlier notice only once something new is due.
