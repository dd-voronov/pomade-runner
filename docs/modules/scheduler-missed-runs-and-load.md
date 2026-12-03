---
doc: docs/modules/scheduler-missed-runs-and-load.md
audience: engineers, product
holds: missed runs and load in full — last alive, wake, missed-run policies, the queue and slots, the switch, warm-up, time limits
kind: reference
---

# Module: scheduler — Missed runs and load

Detail of the [`scheduler`](scheduler.md) module: missed runs and load. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

The run lifecycle (`src/scheduler/runs.ts`) with what it hands to: the missed-run policies
(`missed.ts`), the queue (`queue.ts`), the switch (`switch.ts`), the settings (`settings.ts`).

- **Last alive.** The scheduler keeps its latest look at the schedules — its last alive time — in
  `runs.json`: at once when a look fires, misses or holds something, otherwise at least every
  minute (`ALIVE_EVERY_MS`). Started after a power-off, it knows within a minute since when it
  missed, and never runs again what it fired before.
- **Wake.** A gap of more than a minute between two ticks on the scheduler's clock (`WAKE_GAP_MS`;
  a tick is a second) is a wake: the Mac slept — the scheduler did not run while time went on — or
  the clock jumped ahead. The gap needs no system API and sees every way the scheduler stops
  running while time passes; a stall of a busy Mac is far shorter, and a wake that was none only
  starts a warm-up, which holds nothing but missed runs.
- **Missed runs.** Each look takes every job's occurrences since its previous look; those more than
  5 minutes old are missed — after sleep, after power-off (the look starts at the last alive
  time), after a clock jump — and so is every occurrence the switch held, however recent. However
  many, a job gets one decision, about the latest missed time, by its `missed` policy:
  - **`run-on-wake`** (agent, script): one **caught-up** run (trigger `caught-up`, due at the latest
    missed time) while it is still worth it — until the job's next occurrence after that time
    (`worth-until: next-run`, the default), or until a time of day (`worth-until: 12:00`: the first
    12:00 after it). Past that it is **missed · skipped · past 12:00** (or **· past its next run**);
    a caught-up run still queued when its moment passes goes the same way. An on-time run of the
    job in the same look covers it: **missed · skipped · the 09:00 run covers it**. A `once`
    schedule has no next run: its catch-up is always worth it.
  - **`wait-for-me`**: the run waits as **missed · waiting for you**, a Needs-you item *"Tidy drafts
    · missed Sun 3:00"* with a notice; one per job — a later miss moves it to the later time and
    adds to its count. It never starts on its own:
    - **Run now** — a run of yours (trigger `manual`) takes its place, under the job's overlap; for
      a run that stands for more than one it reads **Run once**, and the others are not run;
    - **Run all N** — for a run that stands for more than one: **Run all**, below;
    - **Run at…** — it waits, queued, until that time (trigger `caught-up`) and shows in Next up. The
      time is typed as a time (`23:00`: the next one), a day and a time (`tomorrow 9:00`,
      `2026-11-20 23:00`, or a date-time picker's `2026-11-20T23:00`) or elapsed time (`+2h`) —
      `pomade-kit`'s date phrases, read on the scheduler's clock. A time that has passed, or a day
      without a time, is refused with the reason. It is kept in `runs.json`, so it survives restarts;
    - **Skip** — **missed · skipped by you**.
    - A job disabled, invalid or gone while its run waits: **missed · skipped · its job is
      disabled** (or why else).
  - **`skip`** (git): **missed · skipped**.
  - Hook and chain jobs have no missed-run policy: a run the switch held runs late.
  - Missed runs are history records (state `missed`), never noticed but a `wait-for-me` one.
  - **Run all** — the person's choice, never a policy's: **Run all N** on a missed run waiting for
    them (`runs.missed` choice `run-all`), **Run the other N** on a caught-up run that ran for more
    than one, while it is its job's latest run and no Run all of the job goes (`run-others`;
    `otherMissedRuns`), and `pomade-runner missed <job> run-all` (the waiting run's, else the
    latest caught-up run's others). Its runs are a **series** (`series`: the n-th of N; the Run the
    other N series starts at 2), trigger `caught-up`, each carrying the job's `missed`:
    - one run of the series is active at a time — the waiting run itself becomes run 1; when a run
      that ran ends `done` or `failed`, the next joins the queue in the same save that records it
      (`carryOn`, `runs.ts`), so the series lives in `runs.json`: a scheduler restarted mid-series —
      the Mac off, an update — finds the run going or queued, records an end that came while it was
      down, and goes on;
    - a series run waits for the job's previous run whatever its overlap, so the runs never go at
      once; otherwise it waits like any caught-up run — the switch, the warm-up, a slot. The
      switch's release leaves it queued (the person decided already); an on-time run never covers
      it;
    - a run stopped by you, a run that never started (its job disabled, invalid or gone, a start
      refused) or a job gone after a run drops the rest: one `skipped` record, "2 dropped: you
      stopped run 2 of 4" ("… run 2 of 4 did not start", "… its job file is gone or invalid"),
      trigger `caught-up`, no `missed` or `series`. Its run id is made from the run it follows, so a
      scheduler that died after writing it writes it once;
    - words: a series run's trigger is "caught up 2 of 4" (`caughtUpWords`) — it stands for one of
      the missed runs; its card's why line keeps the span ("Missed 4 runs, 17:40–17:46 — caught up 2
      of 4").
    - Above `RUN_ALL_CONFIRM_ABOVE` (20) runs the UI asks once more; the command does not.
  - **Counted.** The occurrences are counted, every one, however long the absence
    (`passedOccurrences`, `triggers.ts`). The decision keeps the count and the first and last missed
    time (`MissedRuns`: `count`, `first`, `last`), and the run or record it makes carries them as
    `missed` — the caught-up run (in `runs.json` while it goes, then its history record), the missed
    run waiting for you (and its Needs-you item, `missed`), the missed record. A later miss adds to
    a caught-up run still queued or a missed run still waiting (`addMissed`). The words
    (`missedRunsWords`, `model.ts`) are one function: "missed 4 runs, 17:40–17:46" ("missed 2 runs,
    Sun 23:00–Mon 07:00" across days) — a caught-up run's trigger "missed 4 runs, 17:40–17:46 ·
    caught up once", a record "missed 4 runs, 17:40–17:46 · skipped", a run waiting "missed 4 runs,
    17:40–17:46 · waiting for you"; one missed run reads "caught up", "missed · skipped", "missed ·
    waiting for you". History, the result card, the missed-run card, Needs you, the notice and
    `pomade-runner history` and `runs` say them.
- **The queue** (`queue.ts`). Every run joins it, oldest first, and starts when nothing holds it;
  each queued run waits for the first of:
  1. its **time** — Run at…;
  2. the **switch**;
  3. the **warm-up**, for a caught-up run — a Run at… one included — and a hook run;
  4. the job's **previous run**, unless its overlap is `parallel` — a run of a Run all waits for it whatever the overlap;
  5. **Pomade**, for an agent run, while Pomade is not up for it — Runner opens it ("Agent runs",
     **Pomade opened for a run**); such a run holds no slot;
  6. a **fresh keeper**, for an agent run, while the keeper failed the keychain check and runs are
     going ("Agent runs", **The keeper's reach to the keychain**); such a run holds no slot;
  7. a **slot**: at most `max-low-priority-runs` (default 2) low-priority runs run at once.
  - **What takes a slot:** a running run of a low-priority job. A job with `low-priority: false` —
    git, by default — neither takes nor waits for one; neither does a missed run waiting for you.
    An agent run waiting for you at a permission prompt holds no slot: it is idle, and a
    forgotten prompt must not hold back every low-priority job; once answered it goes on, past the
    cap if need be.
  - **"queued · N ahead"**: N runs have to end before it starts — the slot-waiting runs ahead of it
    and the one whose slot it takes. Three low-priority runs due at once: two run, the third is
    "queued · 1 ahead", a fourth would be "2 ahead". The others: "queued · at Wed 23:00", "queued ·
    held · Pause all", "queued · warm-up until 08:32", "queued · after the previous run", "queued ·
    opening Pomade", "queued · a fresh keeper, after the runs going".
  - Run now joins the queue too: the switch never holds it, a slot may.
- **Staged start after login or wake.** A login — a scheduler start at a new login session
  ("Firing hooks") — and every wake begin a staged start; a scheduler restarted within one login
  begins none, so its caught-up runs need no warm-up:
  1. the services start one by one (the supervisor's staged start, "Services"; at a wake they run
     already);
  2. once no service waits for its turn or is starting (`servicesSettled`), the **warm-up**
     (`warm-up`, default 2 minutes);
  3. then the caught-up runs and the hook runs — the login hooks among them — go through the
     queue; chain runs never wait for it.
  - A scheduled run due on time during the warm-up runs on time: it is what was asked for at that
    time, and the slots keep it from storming the Mac. A wake during a warm-up starts it over.
- **The switch**, three positions: **Running · Pause low-priority · Pause all**.
  - Pause all holds every run but Run now; Pause low-priority holds the runs of low-priority jobs.
    Running runs go on; services keep running in every position.
  - A held job's look stays where the switch caught it (`held` in `runs.json`). While it holds a
    job, nothing is decided for it — no record, no Needs-you item, no notice — and the report counts
    its occurrences since then (`RunsReport.heldRuns`: the note under the switch, `pomade-runner
    runs`) and marks it held (`JobRuns.held`: the Jobs view). History shows each held job with a
    run held so far as one **held row** (`HeldRun`: "held · 2 runs so far, 17:40–17:42"; the rows'
    counts add up to `heldRuns`), under **Skipped & missed** and in `pomade-runner history`. A held
    row is derived — from the job's look in `runs.json`, its schedule and the clock — never
    written to the history, so a restarted scheduler, or one on another Mac reading the same
    records folder, shows the same row; it makes no Needs-you item and no notice. On release it is
    gone, and what the job's policy makes takes its place: the record ("missed 3 runs, … · caught
    up once", "… · skipped") or the missed run that waits for you — and, run with Run all or Run
    the other N, the runs they became ("caught up 2 of 3"). On release every occurrence it held is
    missed, the latest too however recent, and goes, counted, to the job's policy: one decision. A
    queued run the switch held goes to its job's policy on release when it is more than 5 minutes
    late, or a caught-up one: a `run-on-wake` job keeps it while it is worth it, a `wait-for-me` one
    waits for you, a `skip` one records it missed. A release is no wake: no warm-up.
  - Kept in `switch.json` in Runner's records folder, written before the switch answers; it
    survives restarts and goes with the workspace.
  - Set from the panel (`switch.set`, Runner's frames only), by `pomade-runner pause [low|all]`
    (`all` when left out) and `pomade-runner resume`, and the control method `switch`.
- **Time limit**, per job (`time-limit`), none by default. A run counts from its start
  (`ranFor`); at the limit Runner stops it, once (SIGTERM, then SIGKILL after 3 s; reason
  `time-limit`): **failed**, and it reads **stopped: time limit, 45 min** — the job's limit — in
  History, on its card, in its notice and in `pomade-runner history`; red, and noticed as a failure.
  The job file as it is now sets the limit. An agent run's waits for you are left out of
  `ranFor`, so the limit pauses while it waits; so does the long-run warning.
- **Long-run warning**, always on, never stops a run. A run going longer than `long-run-warning`
  (default 3h) becomes a Needs-you item *"Wiki lint has been running 3 h — still expected?"* with
  Open (its attached tab) · Stop (stopped by you) · Dismiss (gone for this run), noticed once. Its
  warning is kept with the run in `runs.json`: a restart neither forgets nor notices it again.
