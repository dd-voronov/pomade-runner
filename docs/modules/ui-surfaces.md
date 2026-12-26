---
doc: docs/modules/ui-surfaces.md
audience: engineers, product
holds: the ui's surfaces in full — the side panel, the Runner tab and its routes, the output tab, frames and the design system, the result card, Open in Git, deleting a job, help, theme
kind: reference
---

# Module: ui — Surfaces

Detail of the [`ui`](ui.md) module: its surfaces. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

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
    permission; blocked, its note says how to turn it on.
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
full output — the route of the run's output tab (below) · `new` the job form for a new job
that starts in the tab's own project, none in the Workspace (the manifest's page New job; `NEW_JOB_PAGE`),
`new/<encoded project id>` for one that starts in that project and `new/_none` for one that starts in none (what
**New job** opens; `newRoute`) · `edit/<encoded job id>` the job form editing a job (`editRoute`).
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
