---
doc: docs/design/ui.md
audience: engineers, product
holds: the side panel, the Runner tab and its routes, the output tab, frames and the design system, the job form, the result card, Open in Git, help, theme
kind: reference
---

# Runner design — UI

Part of Runner's design; [ARCHITECTURE](../ARCHITECTURE.md) is the map and says which design page holds what. A
name in quotes ("Sessions") is a section of ARCHITECTURE or a bold heading of a design page.

**Result card** (`src/ui/RunCard.tsx`, its look in `src/ui/runLook.ts`). One per run, a dialog
over History. Its head: the kind icon, the job's name, the result as a pill with its help
("Done", "Failed", "Stopped: time limit", "Waiting for you", "Missed · waiting for you"), then when it ran (or was due), how long and what
started it — with its help — an agent run's agent and mode ("claude · Normal"), and a why line: a hook's event ("Mac login"), a caught-up run's
missed time ("Missed 7:00 — caught up after wake"; for more than one, "Missed 4 runs, 17:40–17:46 —
caught up once"; a run of a Run all "… — caught up 2 of 4"), a chain's "After Pull: done" whose name opens the run it followed. A failed run's
head is red, a run that waits for you amber. Its body, by what the run left:

| Run | Card body | Card foot |
|---|---|---|
| Script, ended | exit code (red when failed) or the reason it failed — a time limit as "Stopped: Time limit, 45 min — the job's time limit" — and the last lines | **View output** · **Run again**; a caught-up run that ran for more than one missed run, while it is its job's latest and no Run all of the job goes (`otherMissedRuns`), **Run the other N** between them — on every ended run's card |
| Git, ended | each repo: its commit hash and its steps (✓ done, ✗ failed, faint skipped), and a reason a step does not say; a failed repo's top line ends with **Open in Git** (below) | **View output** · **Run again** |
| Agent, ended | a failed run's reason in red; the agent's last message (`sessions.lastMessage` by the run's session, its Markdown drawn as text: paragraphs, lists, bold, emphasis, code), or why it cannot be read — no session known, none written yet, the Agents app not running; "The agent never started a session." when the Agents app has no such session (`not-found`), its raw error not shown; a run whose turn ended without an answer: the last lines in its place | **Open session** (not for a session the agent never started) (a Pomade agent tab resuming the session — `agentTabs.resume` in the job's project and folder — or the live tab already on it) · **View output** · **Run again** |
| Running | the latest output, followed while it runs | **Open terminal** · **Stop run** |
| Agent, waiting for you | what it waits at ("The agent stopped at a permission prompt and waits for your answer."; for Claude's consent, 'Claude asks you to accept its Bypass Permissions mode — Full autonomy — for this agent profile, once. Pick "Yes, I accept" in its terminal and the run goes on; "No, exit" ends it.'; for an agent that has not started, that it stopped at a screen Runner does not know — a login, a first-run step — and to look at its terminal), **Waiting at**: the prompt as the agent's screen shows it (the wait's `lines`; no box while there are none), and that the time limit is paused | **Open at the prompt** (its terminal tab) · **Stop run** |
| Queued | what it waits for, in a sentence — waiting for a slot, the low-priority runs holding the slots by name ("Two low-priority runs are going (Wiki lint, Photo backup). This one starts when one of them finishes.") | **Run now** |
| Missed, waiting for you | when it was due — for more than one missed run, "This job missed 4 runs, 17:40–17:46." — and that its policy waits for you; **Run at…** opens a field that reads the time as it is typed | **Run now** · **Run at…** · **Skip**; for more than one **Run once** · **Run all N** · **Run at…** · **Skip** |
| Skipped or missed | why it never started ("Missed 4 runs, 17:40–17:46 · skipped." for more than one) | **Run now** (scripts and git jobs) |
| A service event (`EventCard.tsx`, words in `eventWords.ts`) | its head: the pill ("Started", "Stopped", "Restarted", "Restarted after a crash" amber, "Gave up" red), the time and the cause ("by you", "first open of shop", "chain · after Pull: done" whose name opens Pull's run); **Cause** in a sentence with the cause's help, **Exit code** of a crash, **Session**: "still going · up 3h 48m" (or "starting, waiting for port 4000") while the session it started runs, else "ended 11:20 — it crashed" from the event that ended it; no duration, no View output | **Open terminal** while that session runs; a service that gave up and does not run, **Start** |

**A run's output in its colours** (`src/scheduler/terminal-text.ts`, drawn by `src/ui/OutputText.tsx`).
The last lines and the latest output on a card, and the output tab, show the text colours and bold
the program printed, in the terminal palette of `src/ui/tokens.css`: the basic colours red, green,
yellow (`--term-amber`), blue, magenta and cyan, each with its bright one, in their `--term-*`
tokens; black and default in the text colour; white and bright black in `--term-dim`. A 256-colour
or 24-bit colour shows in the palette colour nearest it — a grey by its lightness (dark: the text
colour, light: dim), any other by its hue. Bold is bold; faint text without a colour is dim. A
coloured background — a badge such as " FAIL " on red — and inverse text show as text in that
colour, a grey background as nothing. Italic, underline, blink and the rest are left out, as is
every other terminal code (cursor moves, window titles, links, screen clearing); a line rewritten
with `\r` is the line it ended as, and a colour runs on across lines until the program changes it.
The spans are React elements, never HTML. **Copy**, the notices and `pomade-runner history` take the
text alone (`plainLines`, `plainLine`).

**Open in Git** (`src/ui/RunCard.tsx`, the project in `src/ui/gitReveal.ts`) takes the person to
a failed repo's row in Pomade's Git panel, where the conflict is resolved: Host API `git.reveal`
(`pomade:T-320`) with the repo's root (`GitRunResult.path`) and a project that holds it — the
job's own when its folder holds the repo; else the first project, by id, whose folder holds it;
else the Workspace. A repo Pomade has no row for, or a project gone, answers `not-found`, and the
card toasts "Could not open notes in Git: Pomade has no such repo or project now". The button is
there only while Pomade serves the call, which the SDK cannot tell beforehand: the first card with
a failed repo in a UI session probes `host.git.reveal` once with an empty path
(`useGitRevealServed`) — `invalid-params` or `not-found` means the
call is served, `unknown-method` or `capability-denied` that it is not; nothing moves in Pomade
either way. An answer that says neither is not kept, so the next card asks again.

Every card ends with **Edit job**. **View output** opens the run's **output tab** beside the
Runner tab — a Pomade tab of its own, one per run — with the full captured log (a git run's holds
what `pomade-git` wrote to its standard error — nothing, when all went well). Stop and the missed
run's choices close the card and toast the outcome ("Weekly 3 runs queued, one after another"); Run
again toasts it. Run all and Run the other N above 20 runs (`RUN_ALL_CONFIRM_ABOVE`) first open the
confirm "Run 25 runs?" — Runner runs the job 25 times, one after another; stopping one drops the rest
— whose button is the one clicked; Cancel or Esc closes it alone and runs nothing.

**Side panel** (the Runner icon on the left strip):
1. the three-position switch (`src/ui/SwitchControl.tsx`), pinned above the scroll: Running · Pause
   low-priority · Pause all, the chosen one with its dot (green, amber) and, in a panel narrower
   than 268 px, the middle one reading "Pause low". A pause says what it holds under the control —
   "Low-priority jobs are held. Services keep running." / "Every scheduled job is held. Services
   keep running." — and, once it has held a run, how many so far ("Low-priority jobs are held · 4
   runs so far. Services keep running.", `heldRunsWords`), with the (i) of what becomes of a held run.
   The count is a link: it opens the Runner tab on History with **Skipped & missed** on
   (`history/missed`), where each held job has its held row;
2. **Needs you** (`src/ui/NeedsYou.tsx`): a card per item (`PanelCard`) — the status dot (red: a failed
   run, a service that gave up · amber: a missed run, a run waiting for you, a paused job · accent: a long run), the
   job's name, the (i) help of that kind, the time at the card's end, one line of text, and the
   actions inline, the first one primary (`needLook`, `src/ui/panelWords.ts`):

   | Item | Time | Text | Actions |
   |---|---|---|---|
   | failed run | when it failed | "Failed: exit 1 · 2×" (the count when more than one) | Open · Run now · Dismiss |
   | service gave up | its last crash | "Crashed 5× in 1 min — gave up."; when its last start failed, "Gave up — could not start: <why>" | Start · View output (only when the service has a terminal session) |
   | missed run waits | when it was missed | "Missed — it waits for you to pick a time." ("Missed 4 runs, 17:40–17:46 — …" for more than one) | Run now · Run at… · Skip; for more than one Run once · Run all N · Run at… · Skip, wrapping to a second row in the panel |
   | agent run waits for you | how long it has waited ("17m") | "Waiting for approval at a permission prompt." / "Waiting for you to trust its folder." / "Waiting for you to accept Full autonomy for its agent profile." / "Has not started — look at its terminal." | Open at the prompt |
   | long run | how long it has gone ("3h 02m") | "Running 3h — still expected?" | Open (its terminal) · Stop · Dismiss |
   | job paused by the loop guard | when it paused | "Paused: triggered 10× in 10 min." | Resume · Edit job |

   The time reads "11:20" today, "yesterday", "Sun 3:00" within the week, else "13 Nov". The
   job's name is a link to what the card is about: the run's result card (a failed run, a missed
   run, a run waiting for you, a long run), the service's terminal tab (the job in the Jobs view when the service never got a session), the job in the Jobs view (a paused job). **Run
   at…** opens a field below the buttons, filled with "tonight 23:00" and focused; under it what the
   text comes to ("→ today 23:00") or "Try: tonight 23:00 · tomorrow 7:00 · +2h"; Set (or Enter)
   sends it as typed, Esc closes it. Every outcome is a toast ("<job> started", "<job> will run
   today 23:00", "<job> stopped by you", "<job> resumed"); a refusal is "Could not <do it> <job>:
   <why>". The section's count is a red badge while any item waits, a grey 0 and "Nothing needs
   you." otherwise;
3. **Running now** (`src/ui/RunningNow.tsx`): the services that are up or starting, in start
   order, then the runs going, as one list of rows (`PanelRow`): the status dot, the name and at
   its end where it stands with its help ("up 3d 4h", "starting", "running 3m", "queued · 1
   ahead", an agent run at a prompt amber "waiting for you · 17m"); project · folder below ("workspace · my-workspace" for the workspace root); a third line
   only for news ("waiting for port 5173", "restarted 3× · last crash 14:02", "restart to apply
   its file"). A row's status words explain themselves on hover (no (i) in rows). A service's row
   opens its attached tab, titled with its name; a running run's row its terminal (the run's
   attached session); a queued run's row — it has no session yet — its result card;
4. **Next up** (`src/ui/NextUp.tsx`): the next five runs (`NEXT_UP_RUNS`), soonest first — a job
   as many times as it comes among them — "in 40 min" within the hour ("in 56 s" under a minute,
   "now" from the run's moment; the countdown below), then the time ("13:00",
   "tmrw 7:00", "Thu 7:00", a later date cut short with "…"; the full moment on hover), the job's kind icon and its name, and on a
   run the switch holds (`held`) its name faint and the amber **held** tag with the switch's help;
   a row opens the job in the Jobs view (`jobs/<encoded job id>`); "Nothing is scheduled." when
   none;
5. **Open Runner**.

**Runner tab:**
- **Jobs** (`src/ui/JobsView.tsx`): the job files grouped by project — workspace jobs first, then each
  project in Pomade's order — each group headed by its name (the Workspace's with its help), its
  jobs sub-folder (`jobs/blog/`) and its count; the files of a group by path. The filter row
  has the "This project" chip with its help and the "N jobs" summary ("· N invalid" when a file is
  invalid); the table head carries the helps on **Last result** and **Next run**. The chip is the
  tab's: on in Jobs, it is on in Services; it keeps the open project's jobs ("No jobs in <project>"
  and **New job** when none), and **New job** then starts in that project (`new/<encoded project
  id>`, `newJobRoute`).
  - **A row:** the kind icon (the kind as its tooltip), the name — an agent job in Full autonomy with
    the amber **Full autonomy** tag and its help beside it; a job with a `description` shows it as
    the name's tooltip, its line breaks kept, and over the name only the description shows (no
    description: no tooltip on the name) — over the trigger in words
    (`jobTriggerWords`, a chain's job and a hook's project by name, "manual" for a manual job; the tooltip is the full text, and
    a git job's adds its operation and repos — a repo the workspace lacks, and a name several repos
    have, are said in red), **Last
    result**, **Next run**, the actions, and the **Disable** toggle. A disabled row is dimmed.
  - **Last result** (`lastLook`, `src/ui/jobWords.ts`): a chip with the status's help over a sub line.
    A service shows its state as the Services view does (`serviceLook`, with its start project's name
    for "starts on first open of blog"; none while the scheduler has not reported it). Any other job shows the run
    going — "running" over how long so far ("3m", "3h 02m · manual"), amber "waiting for you" over
    "started 12:31 · 17m" for an agent run at a prompt, "queued · 1 ahead" over "since 12:46",
    "missed · waiting for you" over when it was due — else the loop guard's pause, amber "paused ·
    looks like a loop" over "yesterday 18:40 · 10× in 10 min" — else its latest finished one:
    "done" — a done pull's what it got, "done · 2 commits pulled", "done · up to date" (`pulledWords`) —,
    "failed · exit 1", "stopped: time limit, 45 min", "skipped · …", "missed · …", "stopped
    by you", over when it started (or, one that never did, was due) and how long it took, "today
    8:32 · 4m 12s" — a done git run's commit in place of the duration, "yesterday 20:00 · a1b2c3d" —
    and a trigger that is not the job's own, "· caught up" or "· manual"; "never ran" for none. A
    click on a job's cell opens that run's result card (`run/<job>/<run>`); a service's, a paused
    job's and a never-ran job's cell has none.
  - **Next run** (`nextLook`): "disabled", "paused" (the loop guard's), "always on" (a service on Mac startup), "with Pomade" (a Pomade-bound one), "on
    event" (a hook or a chain), "not scheduled" (a manual job), "finished" (a schedule with nothing ahead), else the next time —
    "Today 13:00", "Tomorrow 7:00", "Wed 7:00", "Wed 25 Nov 7:00" — with the countdown under it
    within the hour. A job the switch holds (`JobRuns.held`) shows its time faint and Next up's
    amber **held** tag, with the switch's help, under it after the countdown.
  - **The countdown** (`soonWords`, `src/ui/runWords.ts`): one function, read by Next run and by the
    panel's Next up, so the two always say the same. Minutes are counted as a clock reader does —
    at 17:49:10 a run at 17:51:00 is "in 2 min" until 17:50:00 — under a minute it counts whole
    seconds ("in 56 s"), and "now" shows from the run's moment until the row turns to running.
    The view reads the clock again the moment the words change (`useCountdownNow`): each second
    while a shown run is under a minute away, else each minute; with none under a minute nothing
    redraws per second.
  - **Actions**, always visible icon buttons, right-aligned: **Run now**, **Edit**
    (`edit/<encoded job id>`), **Delete** — the bin in the row's icon colour, red under the pointer
    and on focus — which opens the confirm of "Deleting a job". A service's row has in Run now's place
    **Stop service** (the stop square) while it is running or starting, **Start service** (the play
    triangle) while it does not run and Start would start it, and neither while it is disabled,
    invalid or gone (`serviceActions`, `src/ui/serviceWords.ts`); before it, **Open terminal** (its
    attached tab) once it has a session — the running one, or the last that ended with its output.
    Start and Stop call `services.start` and `services.stop` as the Services view does
    (`useServiceAction`). Run now, Start, Stop, a refused one or toggle and Delete report as toasts —
    Run now's "<job> started · trigger “manual”". The toggle writes `enabled:` (`jobs.setEnabled`).
    A script, agent or git job with a run going has, before Run now, **Open terminal** (the run's
    attached tab) and **Stop run** (`runs.stop`, "<job> stopped by you"), the same actions as the
    run's result card (`useOpenRunTerminal`, `useStopRun`); with several runs going they act on the
    latest started (`latestGoing`, `src/ui/rowRun.ts`); a run waiting at a prompt names its terminal
    **Open at the prompt**, as the card does. Run now stays. A queued run has no terminal and nothing
    to stop, so it adds neither. The two icons' places stay empty while the job has no run going,
    so the row's other icons keep their columns (the actions column is five icons wide).
  - **An invalid file** is a red row with its file name, its help, its first error and **Open file**.
  - **The route `jobs/<job>`** marks that job's row — the accent bar and wash — and scrolls to it.
- **History** (`src/ui/HistoryView.tsx`): the runs going (`runs.list`'s `active`: running — an
  agent run at a prompt amber, "waiting for you" — queued with what they wait for, missed and
  waiting for you), the held rows (`history.list`'s `held`: amber, "held · 2 runs so far,
  17:40–17:42", at the latest held run, no duration, trigger "scheduled", kept by **Skipped &
  missed**; one opens its job in Jobs) and every record — service events too — one list newest
  first by when each started — or, one that has not, was due — under day heads (Today, Yesterday,
  "Sun 15 Nov"). Each row: the time, the kind icon, the job, the result (`runLook`: dot and words
  — "failed · exit 1", "done · restarted", a done git run's commit and what it pulled ("done ·
  a1b2c3d", "done · 2 commits pulled", "done · 1 commit pulled", "done · a1b2c3d · up to date" —
  summed over its repos, plain "done" when any repo's count is unknown), "queued · 1 ahead",
  "running · 3h — still expected?", "waiting for you" —
  explaining itself on hover), the duration (a running run's so far) and what started it
  (scheduled · caught up · "missed 4 runs, 17:40–17:46 · caught up once" · manual · hook: Mac
  login · chain: after Pull), with its help. The
  result chips — All · Active · Failed · Skipped & missed, each but All with its count — and
  "This project" filter the list; **Service events** after it (with its help), on by default and
  counting the events in scope, shows or hides the event rows — the result chips' counts follow it.
  The tab keeps **Service events** and "This project" while the person visits other views.
  An event row (`eventLook`): no duration, its cause as Trigger with that cause's help, and its
  result — "started" green, "stopped" a grey ring, "restarted" a green ring, after a crash
  "restarted 4× · exit 1, 137" with an amber dot in plain words, "gave up after 5 crashes" red and
  kept by **Failed**; a chain's skipped action by **Skipped & missed**. A record the newest page
  brings again (a crash window's) takes the place of the one loaded. The summary says how many days
  History keeps. History loads a
  page of 100 records, the newest page again on every `runs.changed`, and the next older page
  each time the list's end comes into sight (`useHistoryPages`); while older pages remain, a
  count is of the runs loaded and says so ("3+"). A row — click, Enter or Space — opens the run's
  result card. The route `history/missed` turns **Skipped & missed** on, then goes back to
  `history`, so the next ask turns it on again. With no runs at all, the view says "Nothing here yet" with **New job**.
  - **The columns** are resized as Services' are ("Resizable tables"): a grip on the head of Job,
    Result, Duration and Trigger; the Time and the kind icon are fixed. At the default layout the
    Job, Result and Trigger columns share the tab (0.8 : 1.1 : 1, Trigger at least 86 px) and
    Duration is 62 px. A Job, Result or Trigger a column cuts with "…" shows whole in its tooltip —
    above the help the Result and Trigger carry — on hover. A day head spans the whole table, stays
    under the table's head while its runs scroll beneath it — the next day's head pushes it up — and
    keeps its title at the left edge while the table is scrolled sideways.
- **Services** (`src/ui/ServicesView.tsx`): the "This project" chip (the tab's, as in Jobs) with
  the open project's name, and the summary "Services on Mac startup outlive Pomade · the switch
  never pauses them"; the table head **Service · project · folder**, **Command** and **Status**, each with a grip; then
  every service file in start order — a valid one's row: the kind icon, the name over project ·
  folder, the command, the status (`serviceLook`, `src/ui/serviceWords.ts`) — "running · up 3d 4h" over "no
  crashes" or "restarted 3× · last crash 14:02" (and "restart to apply its file" after an edit of
  its command or folder), "starting" over what it waits for ("waiting for port 4000", "up once it
  has run 5 s"), "failed · gave up" over "crashed 5× in 1 min · today 11:20", "stopped by you" over
  when, "queued" over "starts when the one before it is up", "restarting" over its crashes or
  "again at 14:03", "waiting for first open" over "starts on first open of blog", "waiting for
  Pomade" over "starts when Pomade starts" or "starts on first open of blog", "disabled",
  "stopping" over "its file is gone" — each with its help; an enabled service the scheduler has not
  reported yet says no state at all (a disabled file's own "disabled" is known without it) and
  offers neither Start nor Stop; **Restart · Stop** while it is up or
  starting, **Start** while Start would start it (its job enabled — the file's word, so a report a
  tick behind never offers it — and not invalid or gone; a service waiting for Pomade has none, since
  Start would be refused); then the icon
  buttons **Open terminal** (its attached tab, once it has a session; its place kept empty
  otherwise), **Edit** (the `edit/<encoded job id>` route) and **Open file**. Each action toasts its outcome or
  why it was refused. An invalid service file is a red row with its file name, its help, "Invalid:
  line N: …" and **Open file**. The chip keeps the open project's services ("No services in this
  project." when none); with no service files, the view says what a service is and offers **New
  job**, as History does with no runs.
  - **The Command column** (`CommandCell.tsx`): the command in the mono type, one line cut with
    "…", on the name's line; 260 px by default. A command that is cut is focusable and shows whole,
    wrapped in the mono type, in the tooltip on hover and on keyboard focus; one that fits has no
    tooltip — measured, and again on every resize of the column or the tab. The column's width is
    changed as every column's ("Resizable tables"). In a tab narrower than 800 px the column gives
    way: the head drops Command, the command goes under the name across the Service and Status
    columns (same cut and tooltip), Service and Status share what the actions leave, no grips show
    and the table does not scroll sideways whatever widths are kept. An invalid file's row spans the
    middle columns in both.
- **Resizable tables** (`src/ui/kit/ResizableTable.tsx`, `columnWidths.ts`): the Services and
  History tables, and no other. A view lists its columns once — a fixed one (the kind icon, the
  Services actions, History's time) has its px width, a sized one its least width (`min`) and its
  default CSS track — and wraps its head and rows in `ResizableTable`. Every sized column's head
  cell has a grip on its right edge, in the gap before the next column: a faint line while the head
  cell is hovered, the accent while the grip is hovered or dragged, a ring while it is focused (the
  grip is a focusable `separator`, `col-resize` cursor, and nothing moves for hover or focus).
  Dragging it changes that column's width and no other column's; Left and Right on the focused grip
  do the same by 16 px, with Shift by 64 px; a double click puts the table back to its default
  layout. A column is never narrower than its `min` (Service, Command and Status 120 px; Job and
  Result 80; Duration 62; Trigger 86) nor wider than 2000 px.
  - **Default and resized layouts.** Until a column is resized, the table lays out by the columns'
    default tracks, flexible ones included, and fits the tab. The first resize fixes every sized
    column at the width it has that moment (whole px), then changes the dragged one; from then on
    every column has its own width, no column gives room to another, and what is left of the tab is
    empty at the table's right while the columns are narrower than the tab.
  - **Scrolling.** The table scrolls in its own area under the view's filter row: as tall as its
    rows, at most down to 12 px above the tab's bottom edge. A list longer than that scrolls inside
    the area; the head stays at its top — a hairline under it while the list is scrolled down —
    and History's day head under it, so the area's sideways scrollbar is always at the bottom of the
    view and a row that takes focus comes into sight below them. When the columns, the gaps between
    them and the row padding together are wider than the tab, the table scrolls sideways in the same
    area — head, rows, invalid rows and day heads together, so every cell stays under its head cell
    at every scroll position; the page itself never scrolls, down or sideways. A day head's title
    stays at the table's left edge.
  - **Kept widths.** Each table's widths are kept on this Mac per viewer (`localStorage`: Services
    under `pomade-runner.services.column-widths`, History under `pomade-runner.history.column-widths`,
    one JSON object of column id to px) and are the same after the tab is closed and opened again.
    Widths that miss a sized column or do not read leave the default layout; without storage the
    table renders at the default layout and still resizes for the view's life.
  - **Cut text.** `data-tip-cut` on an element tells the tooltip that its text may be cut with "…":
    while it is cut, its whole text leads the tip, above the element's own help or line;
    while it fits, the tip is as without it. (The Services command has its own measuring, since a
    cut one is also a tab stop.)
- **Settings** (`src/ui/SettingsView.tsx`): cards of rows — a name with its (i), a line under it, the
  control at the end.
  - **Load** and **History:** the four settings ("Settings"), each a stepper (− number +, its unit
    beside it) over the engine's whole range. A step shows at once; once the steps stop
    (`STEPPER_SETTLED_MS`, a held button's run included) it is written field-only (`settings.set`),
    even when the person has left the view meanwhile. The long-run warning steps by whole hours and reads
    in minutes under an hour. A refusal puts the value back and says why under the row. The
    settings file's own problems are listed over the cards.
  - **Notifications:** a read-only row with a status (`environment.get`) — the macOS notification
    permission.
  - **Agents:** **Skills folder** — the `skills-folder` setting in a one-line text field, written
    field-only (`settings.set`) on Enter or when the field is left; Escape puts the file's value
    back, empty writes the default, a refusal puts the value back and says why under the row.
    **Job skill for agents** — where the skill's file is (`environment.get`), that Runner gives it
    to no agent, a status ("In place", or "Not written" with the reason under the row) and **Show in
    Files**, which shows the file in Pomade's Files panel.
  - **Files:** `settings.yaml` with Open file (once it exists), and the jobs folder with Show in
    Files, which shows it in Pomade's Files panel (`files.reveal`).

**Routes of the Runner tab** (`parseRoute`, `src/integrations/runner-api.ts`): `""` Jobs ·
`jobs/<encoded job id>` Jobs at one job, its row marked and scrolled to (what a repo row's Scheduled
line opens) · `history` · `history/missed` History with **Skipped & missed** on (what the count
under the switch opens; `HISTORY_MISSED_ROUTE`) · `services` · `settings` · `run/<encoded job id>/<run id>` a run's result
card, a dialog over History (what a run's notice opens) · `output/<encoded job id>/<run id>` its
full output — the route of the run's output tab (below) · `new` the job form for a new job (what
**New job** opens; `newRoute`), `new/<encoded project id>` for one that starts in that project · `edit/<encoded job id>` the job form editing a job (`editRoute`).
An unknown route is Jobs. The tab follows Pomade's `route.changed`, and tells Pomade each route it
goes to by itself — a view picked, a card closed — with `tabs.setRoute`, so a reload opens there and
the same notice clicked again opens its card again.

**A run's output tab** (`src/ui/OutputPage.tsx`): a keyed Pomade tab (`tabs.openApp` with `key`,
`title`, `kind`) of the manifest's tab kind `output` (title "Output", a terminal icon), one per run —
key `out:<encoded job id>:<run id>` (`outputTab`, `src/integrations/runner-api.ts`) — titled
"<job> · output", at the run's `output/…` route. **View output** opens it, or focuses it when it is
open. A head with the job's name, "Captured log · <when> · read-only" and **Copy**, which puts the
log on the clipboard as plain text (`navigator.clipboard.writeText`); then the log in its colours, followed while
the run runs. A tab Pomade restores whose run is gone from the history (pruned) closes itself
(`tabs.close`).

**Frames and the design system.** Runner draws only inside the two frames Pomade hosts; Pomade's
chrome around them (the panel's header with its title and collapse, the tab bar) is Pomade's.
- **Runner tab shell** (`src/ui/shell/TabShell.tsx`): a 44 px header — the views Jobs · History ·
  Services · Settings, a count beside Jobs and Services, the current one underlined in the accent;
  the view's actions ("New job") at its right end — then the page in its own scroll region, 1040 px
  at most. A view opens with its filter row (chips, a faint summary at the right). History's and
  Services' pages fill the region instead: the filter row stays, and their table scrolls in its own
  area under it ("Resizable tables"), so the region itself never scrolls. Runner's version is at the
  foot of Settings.
- **Side panel shell** (`src/ui/shell/PanelShell.tsx`): the switch pinned on top; Needs you ·
  Running now · Next up in the scroll region, each a collapsible section with its count (Needs
  you's a red badge while anything waits); Open Runner pinned at the bottom. With no jobs it says
  what a service is. The panel is the switch's container: below 268 px it takes the short labels.
- **The kit** (`src/ui/kit/`): the shared primitives every surface is built from, each a React
  component over a CSS module and the tokens — icons, buttons, chips, tags and pills, status dots,
  the toggle, the segmented control and the switch, inputs and fields with inline errors, the
  tooltip, the (i) Help, dialogs and the confirm, menus, toasts, panel sections, cards and Running now's rows, group
  heads, the empty block, the view table. A view extends one rather than forking it.
- **Tooltips:** one per surface (`TooltipLayer`): any element with `data-tip` (a plain text, its line breaks kept) or
  `data-help` (a key of `src/ui/help.ts`) shows it on hover and on keyboard focus; `data-tip-cut`
  adds an element's whole text to its tip while a column cuts it ("Resizable tables"). A tip is as wide
  as its text up to 280 px (480 px for a command); a text wider wraps onto further lines, and a word
  wider than the tip breaks, so no text leaves the box.

**Job form** (`src/ui/form/`). Creating and editing a job happens in a form, never by hand-editing
md. A full page in the Runner tab: its head (back to Jobs, "Jobs / <name>", **Enabled**, and —
editing — **Open file** and **Delete**), the sections, and the Save bar ("Saves to <path>",
**Cancel**, **Create and start** for a service that starts as it is created (`startsOnCreate` in
`state.ts`: enabled, and On Mac startup, While Pomade is running — the form is in a running
Pomade — or on the first open of a project in `ServicesReport`'s `openedProjects`) / **Create job** / **Save**, **Saved** while nothing changed; the toast after a
create says "· started" on the same test). Order: kind → trigger → folder and project (agent: agent → folder → mode; git: operation →
repositories → project) → policies; the
policies show as one sentence, non-defaults in bold, until **Change**.
- **Description** (every kind, under Name): the one line **Add a description (optional)**, a link
  button, until a click opens the **Description** box (· optional, any text, line breaks kept). A
  job that has one opens with the box filled; the box stays while the person empties it, and an
  empty box leaves `description` out of the file. It is written trimmed, a text of several lines as a
  literal block (`edit.ts`).
- **State** (`state.ts`, pure): the values the form shows, the fields the person set (`touched`),
  and the file as last read (`base`). Switching kind keeps what the person set and resets the
  kind-dependent defaults they left alone (missed-run policy, overlap, low priority, notify). A folder inside a project
  fills in that project.
- **Kinds**: each kind is registered in `FORM_KINDS` (`state.ts`: the file's fields — and the body,
  for an agent job — from the values, and which form field each file field's errors belong to) and
  in `KIND_UI` (`kinds.tsx`: its sections between Kind and Policies, its policy rows, its Create
  button). A file the form cannot read — broken frontmatter, a kind Runner does not have — opens a
  page saying so, with **Open file**.
- **Trigger** (script, agent and git; `TriggerSection.tsx`, the values in `schedule.ts` and `state.ts`, the words
  in `triggerWords.ts`, pure). A choice of **On a schedule** · **When something happens** ·
  **Manually**; back to When something happens, the hook or the chain shown last returns. A file
  with none of `schedule`, `hook` and `after` opens on Manually. **Manually** has one line under it,
  "It runs only when you press Run now — never by itself.", and no controls; it removes `schedule`,
  `hook`, `after` and the missed-run policy from the file, field-only. A schedule has the schedule editor:
  - **Repeats**: Once (a date of the coming week and a time, or a phrase typed in words — `tonight
    23:00`, `tomorrow 7:00`, `+2h` — read by `pomade-kit/dates`, which fills in the date and time) ·
    Every N minutes or hours, optionally only between two times · Daily at one or more times ·
    Weekly on chosen days · Monthly on days of the 1–31 grid, the last day, and nth weekdays added
    as "the [first] [Monday]";
  - **Days**: Every day · Weekdays only · Weekends only, for every and daily (the format's `only:`);
  - the schedule in words (`scheduleWords`: the kit's, except a once on today's or tomorrow's date,
    which reads "once, today at 23:00" / "once, tomorrow at 7:00"; the Jobs view says it the same way)
    and its next three runs (`nextOccurrence`), live, from
    the text the form would write; "Fix the schedule to see it in words" while the checker finds a
    problem with it.

  The editor's values are kept as typed and written as the format's canonical lines (`schedule:` one
  entry per line, a shape's mapping in flow style); what the file's schedule has that the editor has
  no control for (`monthly.months`, `start`, `end`, an unknown key) is kept. A schedule the person
  left alone is never written. Each schedule error the checker names lands on its control by its
  path (`schedule.daily.at[1]` → the second time), and the error shows under the box.

  When something happens has the **Event** list — the seven hooks the engine fires (`EVENT_CHOICES`:
  Mac login, Pomade started, First open of a project since Pomade started, Project opened (every
  time), Project created, Agent session finished, Session status changed to…), then **Another job
  finished**, a chain, always last — its (i) following the event. The first open and Project
  opened pick, in a box under them, the **Project**:
  Any project, then Pomade's projects by name (one the file names that Pomade lacks stays, by its
  id). The two agent session hooks pick, in a box under them, a status change's **Status** (the
  Agents app's statuses by its names, Done for a new hook), then **Only in project** (Any project
  first, then **Workspace** — the sessions with no project, written as the Workspace project id —
  then Pomade's projects by name, with its (i)) and **Only agent** (Any agent first, then the roster's ids; one the roster lacks stays,
  with a red line under it); the Agent session finished hook adds **Started by**, two checks —
  **Manual** and **Runner**, the last one picked cannot be cleared ("Pick at least one"), with its
  (i) — and Manual alone, the default, is not written (`started-by`); without the Agents app the box says so. A chain picks, in a box under
  it, the **Job** (every valid job but services and the job itself, by name; one the file names
  that is not among them stays, by its id) and **When it**: Is done · Fails · Finishes either way (the one result wording, `RESULT_WORDS` in `jobs/words.ts`, which the service's sentence, the line under the editor, Jobs and History also use; one help text explains the three and the ends that start nothing). Under them,
  the trigger in words: "Runs at Mac login · Once per login, after the 2-minute warm-up" (the
  warm-up as the settings say it); "Runs when Pomade starts", "Runs on first open of blog", "Runs whenever blog is opened",
  "Runs when a project is created", "Runs after a claude session finishes in Pomade" (a hook that takes Runner's sessions says it:
  "after a claude session finishes (started by you or Runner)", `startedByWords` in `jobs/words.ts`), "Runs when a
  session is marked Done" · "Fires only while Pomade is running, so there are no missed runs."; or
  "Runs after Pull is done · A chain. History will show “chain: after Pull”". The file gets
  `hook: { event: login }`, `hook: { event: project-first-open, project: <id> }` (no `project` for
  any), `hook: { event: session-status, status: done, project: <id>, agent: <id> }` or
  `hook: { event: session-finished, started-by: [manual, runner] }` (a filter left at Any is not written) or `after: { job, result }`, as a hand-written one has them; the filters the form does not
  edit are not the form's, so an edit that keeps the hook writes no hook. A chain's errors show under its picker in the
  checker's words — a chain that leads back to itself names the loop's jobs ("the chain loops
  back: a → b → a"), with the (i) on why — and keep Save from writing. A hook on an event the form
  does not offer is said in words (`jobTriggerWords`) with **Open file**, and stays as the file
  has it.
- **A service's Trigger** (`ServiceSections` in `kinds.tsx`), always on: **Starts** — On Mac
  startup (default) · While Pomade is running · On first open of a project, with its project
  picker beside it (Pomade's projects by name; the job's own project until another is picked;
  "Choose a project…" for a workspace service with none) and under it the chosen start's lifetime
  in a line (`STARTS_HINT`: "Up before you open Pomade, and it outlives Pomade. …", "Starts when
  Pomade starts and stops when Pomade quits. …", "Starts on the project's first open since Pomade
  started — at once if it is open already — and stops when Pomade quits. …"); then when it counts
  as up, and its chain line.
  A picked project is `start-project:`; errors on either show under Starts.
- **Git** (`GitSections` in `kinds.tsx`): the Trigger section as a script's, then **Git** —
  **Operation** (Commit & push · Pull · Push · Fetch), **Repositories** and **Project**, no folder
  (`pomade-git` works in the repos). Repositories (`RepoPicker.tsx`, its order math in
  `repoList.ts`) is the workspace's repos from Pomade's git state (`git.read`, followed live), named as
  its Git panel names them, as a list of checkboxes in a box, a row per repo (two of one name are
  two rows, told apart by their paths; selection and counts go by row): grouped by top folder — **Top level**
  first for the repos directly under the workspace root (the root's own repo reads "workspace root"),
  then the folders by name — each group by name with the repo's workspace-relative path, and a head
  with a checkbox for the whole group (mixed while some are picked) and "n of m". Above the list: "N of
  M selected", Select all · Clear, and from 10 repos up a filter by name or path, with which the list
  keeps its 292 px height and the actions read Select N shown · Clear shown. A repo the file names
  that the workspace lacks stays picked, in a red **Not in this workspace** group at the bottom, and a
  name that several repos have in a red **Name shared by several repos** group, each with a red line
  under the box that does not keep Save from writing. The file gets
  `git: { operation, repos }`, each repo by name or path ("Repos of a git job"), in the list's order
  whatever order they were ticked in —
  `pomade-git` runs them one at a time in the file's order, so "Runs one repo at a time, top to bottom
  in this list" holds. A file that lists them in another order says so in place of that line, with
  "Use this list's order". Its policies are a script's, with the kind's defaults (Skip, normal
  priority, On failure).
- **Agent** (`AgentSections` in `kinds.tsx`, `pomade-agents` read through `src/ui/useAgents.ts`): the
  Trigger section as a script's, then **Agent** — who · where · how:
  - **Agent**: a choice of the roster's agents (`roster.list`), by name; one the file names that the
    roster lacks stays, with a red line saying so that does not keep Save from writing;
  - **Folder** and **Project** as a script's, the Folder's (i) its own. Its **Choose…** menu groups
    the choices: **Workspace** (the workspace root), **Connected projects** (the projects connected
    to the agent, `roster.projectsFor`, in the Projects panel's order), **Other projects** (the
    rest, in Pomade's order), then Other folder…; a pick sets the folder, and its project. With
    the agent not in the roster, or the Agents app not answering, there is no Connected projects
    group and the rest are **Projects**, as in a script's menu;
  - **Mode**: Normal and Full autonomy, then the agent's other modes; one the agent lacks is faded,
    its tooltip "claude-pm has no full autonomy mode"; Normal tagged default. Picking an agent that
    lacks the mode set goes back to Normal. Full autonomy shows the amber warning under it: "Skips
    every approval. … The job shows a “Full autonomy” mark in the list.";
  - **Prompt**: a text area, "Saved as the body of the job file." — the file's body, trimmed, with
    a closing line break. An edit writes it only when it changed (`bodyChange`), the fields
    field-only as for every kind; the checker's errors on the body (`body`) show on it.
  - Without the Agents app — absent, not answering, or answering what Runner cannot read — a notice
    stands in place of the Agent and Mode pickers, saying so and that the job keeps the file's
    agent and mode; a run due meanwhile fails. Folder, Project and Prompt stay.

  Its policies are a script's, with the kind's defaults (Run on wake, low priority, Always).
- **A service's chain** (`ServiceChainLine` in `TriggerSection.tsx`) ends the service's Trigger
  section: **+ Restart, start or stop it after another job**, then the line "**Also** [restart it ·
  start it · stop it] after [job] [is done · fails · finishes either way]" with **×** to remove it; the file
  gets `after: { job, result, action }`.
- **Policies** (`policies.ts` their words, pure; `kinds.tsx` their rows). Each kind lists its
  policies in the sentence's order; a policy's words come from the values, a non-default's in bold.
  A script's, in that order:
  - **If a run is missed**: Run on wake · Wait for me · Skip, each with its own help; with Run on
    wake, **Still worth it until** the next scheduled run or a time of day (`worth-until`, the time
    typed). For a script whose trigger is a hook, a chain or Manually the row says it does not apply
    ("Doesn’t apply — a manual job runs only when you start it."), and the sentence leaves it out. `worth-until` is written only with Run on wake and a time; choosing
    another policy takes it out of the file.
  - **If still running**: Skip · Run in parallel · Queue after;
  - **Low priority**: a switch;
  - **Time limit**: a duration typed (`45m`, `2h`, `1h30m`), empty for none;
  - **Notify me**.

  A git job's are a script's. A service's are low priority and notify: the engine applies a missed-run policy, an overlap and
  a time limit to jobs that run once per trigger only. A policy at its default is left out of the
  file. Each policy's error lands on its row; an error about a control the form does not draw
  (`worth-until` beside another policy, a missed-run policy on a hook) shows in the note about the
  file's problems and does not keep Save from writing.
- **The file it writes.** A new job: its kind's fields, defaults left out (`enabled` always
  written), in the project's sub-folder (`projectJobsFolder`) or at the top for the Workspace,
  under the first free slug of its name (`createJobFile`). An edit writes only the fields whose
  value differs from the file as last read (`fieldChanges` → `updateJobFile`), so comments,
  unknown fields and the body stay — a mapping on one flow line (`after: { job: pull } # nightly`)
  keeps its comment while it stays on one line; a field the file lacked is added at the end of its block. A
  new name keeps the file name (the id stays). A new project moves the file to that project's
  sub-folder under the same file name (`files.move`), after writing the fields.
- **Validation.** The text the form would write is checked by the one validator, among the other
  jobs (`checkJobAmong`, `src/jobs/check.ts`): the file on its own, names and chains against the
  snapshot, project ids against Pomade's projects. Each error shows on its field in
  `describeJobError`'s words — `pomade-runner check`'s — the field in bold; one the form has no
  field for shows in a note at the top with its line. An invalid job in the snapshot still names the
  job it follows (`InvalidJob.after`), so a chain loop the snapshot already refused is seen. A new job's errors show once Save was
  pressed, or at once on a field the person filled in; an edit's, at once. Save with errors shows
  "N things to fix before saving" and focuses the first field in error. A new job's errors all
  block Save; an edit's block it only on the form's fields — the file's own other problems stay
  as they are.
- **Following the file.** Editing, the form follows its file on disk (`followJobFile`): a field
  the person left alone takes the file's value; one they set keeps their edit, and when the file
  changed it too a note says so — Save writes theirs. The file gone: the form says so, Save and
  Open file are off, and the file coming back lifts the note. Open file, from the form, the
  Trigger section or the page of a job the form cannot edit, toasts a refusal.

**Deleting a job.** Delete is on a job's row in the Jobs view and in the form, next to Open file.
One confirm (`DeleteJobDialog`, `src/ui/DeleteJobDialog.tsx`) serves both; it names the file; on it the scheduler's `jobs.delete` (`src/scheduler/delete.ts`):
- a running service is stopped first, as Stop does, and its session's end waited for (up to
  `STOP_WAIT_MS`, 8 s); one that does not end keeps its file, and the confirm says why;
- a run of the job that is going refuses the delete — stop it first — so a run is never cut off
  and its result never lost; queued runs and missed runs waiting for you settle as "its job file
  is gone";
- then the file is removed — a linked one's link, never its target — and the jobs are read again.
  The service's supervision record goes with the file, after its 2 s grace.

**Help.** Every non-obvious field, policy and status carries an (i) tooltip with a one-line
example. This is a product requirement, not polish. Every text is in `src/ui/help.ts`, keyed
`<area>.<what>` (`st.*` statuses, `f.*` form fields, `p.*` policies, `s.*` settings, `c.*` result
cards, `need.*` Needs-you cards); `Help` shows one by its key.

**Theme.** Light only: `src/ui/tokens.css` carries the light token set —
Pomade's names and light values — and `color-scheme: light`, whatever the system's colour scheme.
