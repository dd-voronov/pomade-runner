---
doc: docs/modules/scheduler-runs.md
audience: engineers, product
holds: runs in full — states and execution, a script's run, agent runs, git runs, History
kind: reference
---

# Module: scheduler — Runs

Detail of the [`scheduler`](scheduler.md) module: runs. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

**States:** `missed · waiting for you` (a `wait-for-me` job's missed run) → `queued` → `running` ⇄
`waiting for you` → `done` · `failed` (a time limit too: "stopped: time limit, 45 min") · `stopped by
you`. A run that never started is `skipped` or `missed`, with a reason ("missed · skipped"). A run
that stands for more than one missed run says how many ("Missed runs and load", **Counted**); a run
of a Run all says which of them it is ("Missed runs and load", **Run all**).

**Execution:**
- Every run and every service is a keeper session, in the job's folder — a git run's in the
  workspace root — in the user's login-shell environment (same PATH and keys as the Owner's
  terminals).
- Low-priority runs start with macOS background priority (`taskpolicy -b`).

**A script's run** (`src/scheduler/runs.ts`, the model in `model.ts`):
- **Start.** A due run, a hook or chain run, or Run now, joins the queue ("Missed runs and load"),
  and when the queue lets it start, starts the session `run:<job>:<run id>`: the job's `command` by the login shell, in
  its `folder`, with low priority as the job says and the context above in its environment. Its run
  id is made from the time it was due, so ids sort by due time.
- **End.** The keeper's exit reason says how it ended: `exited` (status 0) → **done**; `crashed`
  (any other status, or a signal) → **failed**; `stopped-by-you` (Ctrl+C or Stop in its tab) →
  **stopped by you**; `lost-in-keeper-crash`, `stopped` (by Runner) and `time-limit` → **failed**
  with the reason. A session gone from the keeper is **failed** ("its session is gone"); a start
  the keeper refuses is **failed** ("cannot start — …") and never started. Past the job's
  `time-limit` Runner stops the run (reason `time-limit`): **failed**, "stopped: time limit, 45 min"
  — the job's limit, which the record keeps (`limitHit`, minutes). A run is recorded once its
  session's end is half a second old (`LOG_SETTLE_MS`): the keeper reports an exit while its last
  output may still be on its way into the log.
  Once its record is written the session is forgotten.
- **Overlap**, when the job has a run going or queued: `skip` (default) records the new one
  **skipped · previous run still going** · `parallel` queues it too · `queue` holds one **queued**
  run that starts when the job has none running; while one is held, a further one is **skipped · a
  run is already queued**. A queued run whose job meanwhile is disabled, invalid or gone is skipped
  when its turn comes. An on-time run covers a caught-up run of its job still queued: that one is
  **missed · skipped · the 09:00 run covers it**.
- **Run now** runs a script, agent or git job now, trigger `manual`, under the same overlap: refused with `skip`
  while a run goes and with `queue` while one is held, as it is for a disabled, invalid or unknown
  job. The switch never holds it; it takes a low-priority slot like any
  run, so it may wait as `queued · 1 ahead`. For a service it is Start.
- **Attach.** A running run opens as an attached tab like a service
  (`tabs.openAttached({ session: { app: "pomade-runner", session: "run:…" } })`).
- **Records.** The runs going (missed runs waiting for you, queued and running), each job's latest
  record, the last look and the looks the switch holds are in `runs.json` in Runner's records
  folder in the workspace, written on every change and at least once a minute (`ALIVE_EVERY_MS`). A restarted
  scheduler picks the runs going up from it, records the ends that came while it was down, and
  never writes a record twice.

**Agent runs** (`src/scheduler/runs.ts`, the rules in `agent-runs.ts`, the turns in
`src/keeper/agent-turns.ts`, the client of `pomade-agents` in `src/integrations/agents.ts`). Runner
keeps no table of providers: what runs, the session id and how to end the agent come from
`pomade-agents`' published API (`../pomade-agents/docs/CONTRACTS.md` "Roster", "Reads for Runner"),
through Pomade's broker (the manifest's `calls: ["pomade-agents"]`). Everything else is a script
run's: run id, queue (an agent job is low priority by default), overlap, switch, time limit, Run now,
hooks, chains, History, notices and Needs you.
- **Pomade opened for a run** (`src/integrations/pomade-open.ts`). An agent run starts only while
  Pomade is up for it: Runner connected, Pomade ready (`pomade.ready`) and no opening under way.
  Until then it is **queued · opening Pomade** (the queue's wait `pomade`) and Runner opens Pomade:
  when Runner is not connected, `pomade-kit/node`'s `launchPomade()` runs the launch Pomade recorded
  in `host.json` and waits for its socket to answer (60 s); Runner closes that probe connection and
  reconnects at once; then it waits, at most 60 s, until its connection is back, Pomade is ready and
  the Agents app answers `roster.list`. One opening at a time: every agent run due meanwhile — or
  Run now — waits for the same one, and once Pomade is up they start in the order they queued, as
  the slots let them. Scripts, git runs and services never wait for it. An opening that fails fails
  every run waiting for it, without starting, with why — "cannot start — Pomade could not be
  opened: this Pomade recorded no way to launch it (no host.json)", "…: Pomade did not become ready
  in time", "cannot start — Pomade opened, but after 60 s the Agents app (pomade-agents) is not
  running" — and each failure's notice goes where every notice goes: into Pomade's closed-Pomade
  queue while it is not connected, shown at its next start. The next agent run due opens Pomade
  again. Runner leaves the Pomade it opened running. When the opening launched Pomade — not one
  that was running already — the run that made Runner open it, the first queued for it, has its
  attached tab opened once it starts: the scheduler's `tabs.openAttached` over the socket, titled
  with the job's name, in its job's project (the Workspace project for a workspace job), which comes
  to the front with the tab in front in it; a failure to open it is logged only. The runs queued
  behind the same opening, and agent runs while Pomade is up, open no tab. A scheduler restarted while a run waits finds it queued in
  `runs.json` and opens Pomade again.
- **The keeper's reach to the keychain.** Before the launch the run's keeper passes the keychain
  check ("Sessions", **Keychain check**); script, git and service runs are not checked. A keeper
  that fails it with no run going is replaced ("Sessions", **Keeper replacement**) and checked
  again, and the run starts. With runs going — replacing the keeper would end them — the agent run
  stays **queued · a fresh keeper, after the runs going** (the queue's wait `keeper`), and so does
  every agent run due meanwhile; scripts and git runs go on. Once no run is going, the next agent
  run checks again and, still failing, replaces the keeper. A fresh keeper that fails the check too
  fails the run without starting: "cannot start — the keeper cannot reach the macOS keychain, so the
  agent would have no login". A keeper replaced meanwhile some other way (it crashed) is checked
  afresh.
- **Launch.** With Pomade up: the agent from `roster.list` (its name, provider and
  modes; none listed are the provider's — Normal, Full autonomy), the job's mode among them, then
  `roster.launchSpec({ agent, mode, sessionId, prompt })` — `mode` always, a UUID Runner makes as
  `sessionId`, the job's prompt. The session `run:<job>:<run id>` runs the spec's `line` — one
  POSIX-shell line, the profile's command (maybe an alias) and its quoted arguments — as
  `$SHELL -l -i -c <line>`: a login shell for the user's `PATH`, interactive for the aliases of the
  rc files; in the job's folder, its realpath kept as the run's `cwd`. It fails without starting,
  with the reason: Runner not connected to Pomade (it went away between the queue and the launch); the Agents app absent or not answering ("the Agents app
  (pomade-agents) is not running"); an agent not in the roster; a mode the agent lacks ("claude-pm
  has no Full autonomy mode"); a folder that does not exist.
- **The run's agent** (`AgentRun` on the run and its record): the agent's id and name, provider,
  mode and its name, the session id, `cwd`, `startedAt` — the session's start on this Mac's clock,
  ISO 8601 — the spec's `exit`, when Runner typed it, whether the agent has started working
  (`worked`: the scanner has seen it work once), and the options Runner answered its question
  forms with (`answered`, Full autonomy).
- **Session id.** The spec's `sessionId`: the one Runner made, when the provider pre-assigns it; when
  it is `null` (Codex) the run's session is looked up with `sessions.find` — `cwd`, the agent, and
  10 s around `startedAt` — every 5 s while it runs and once more at its end; of several, the one
  started nearest it. Kept on the run.
- **Finishing.** The agent runs interactively, so approvals and Open session work. The scheduler
  attaches to the session as a viewer and replays its output — text the keeper decoded as a stream,
  so a character split across two reads arrives whole — into the kit's agent-state scanner
  (`AgentStateScanner`, the provider's screen and window title), afresh on every snapshot — an
  attach, a reconnect after a keeper update, a scheduler restart. When the turn completes — working,
  then idle with no background work and no prompt pending — Runner types the spec's `exit` and,
  300 ms later, Enter (a CLI reads text and Enter in one chunk as a paste). The agent's exit then is
  **done**; an agent still there 15 s later is stopped (reason `stopped`) and the run is **done** all
  the same. An end before the exit was typed is **failed**, "the agent exited before its turn was
  done", a status 0 included; a crash after it **failed** with its exit code; Stop, the time limit
  and a lost session read as a script's. A permission, trust or question prompt, or a screen Runner
  does not know, is no finished turn: the run waits for you.
- **The exit command goes only into the agent's empty prompt.** Its Enter confirms whatever the
  screen highlights, so Runner types it only on positive evidence that the screen is the agent's
  empty prompt: the scanner reports `idle` only there — Claude's composer, its "❯" row with nothing
  typed in it alone between its two rules; Codex's "›" row with nothing but its faint placeholder
  — and the idle title over any other screen as a wait at prompt `unknown`. A turn ends on that
  `idle` alone. Claude's question form (its AskUserQuestion tool: "☐ <header>", numbered options,
  "Enter to select · ↑/↓ to navigate · Esc to cancel") is the scanner's wait at prompt `question`,
  with the option it highlights.
- **Claude's Bypass Permissions consent.** A profile that never accepted Bypass Permissions mode —
  the mode Full autonomy runs Claude in — starts at Claude's consent screen ("WARNING: Claude Code
  running in Bypass Permissions mode", "❯ No, exit" / "Yes, I accept", "Enter to confirm · Esc to
  cancel"), drawn before Claude sets any title: the scanner's wait at prompt `consent`, the first
  state such a run reports. It waits for you at once, in every mode, as a permission prompt does:
  its wait `consent`, "waiting for you to accept Full autonomy for its agent profile", the notice
  "<job> needs your consent", **Open at the prompt**. Runner never answers it. "Yes, I accept"
  replaces it with Claude's start screen, which ends the wait, and the agent starts. Enter on the
  highlighted "No, exit" ends the agent and leaves the screen as drawn, so the wait ends with the
  run, when the agent's process exits: **failed**, "the agent exited before its turn was done", its
  card "The agent never started a session". The acceptance is kept per agent profile
  (`skipDangerousModePermissionPrompt` in the profile's `settings.json`), so the profile's next run
  starts without it.
- **Question forms.** In Normal the form waits for you as a permission prompt does (**Waiting for
  you**), worded as a question: "waiting for your answer to its question", the notice "<job> asks
  you a question"; each further question of the same form is the same wait. In Full autonomy
  Runner answers it itself: it presses Enter on the option the agent highlights, each question
  once, keeps the option on the run's agent (`answered`, in order; a record of an older build has
  none) and in the scheduler's log ("Runner answered: <option>"), and the run's card says "Runner
  answered: <option>" — going and ended. No wait, no notice. A form with no option highlighted, or
  highlighting its own free-text rows ("Type something.", "Type something else", "Chat about this"), waits for you in Full
  autonomy too.
- **A screen Runner does not know** — the idle title over a screen that is neither the agent's
  empty prompt nor a prompt the scanner names: Claude's plan approval, a dialog a new version adds
  or rewords — once the agent has worked waits for you in every mode, as a permission prompt does:
  its wait `unknown`, "waiting at a screen Runner does not know", the notice "<job> waits at a
  screen Runner does not know", **Open at the prompt**. Before the agent worked such a screen is
  the not-started case (**An agent that has not started**); after the exit command it is the
  command's own (the agent exiting), left to the exit wait.
- **An agent that works on after the exit command** — 3 s (`WORKS_AGAIN_MS`) past the command's
  own moment of work — is not stopped after the exit wait (`workedOn` on its `AgentRun`): the run
  follows the turn afresh and types the command again once that turn is done. The command stays
  typed meanwhile, so an agent that then exits by itself — no idle and no prompt for the person seen
  since, as a slow exit hook does — is **done**. One that waits at a prompt for the person after the
  command did not take it: the command's time and its exit wait are cleared, an exit of its own
  before the turn's next end is **failed** as any early exit, and the command is typed again once
  the turn is done.
- **Background work.** A turn can end with work the agent put in the background still going — a
  shell it left running (the scanner's `idle` with `background`: Claude's footer counts it, "· 1
  shell"). That turn is not done: the run stays **running** and waits for that work —
  `background: "idle"` on its `AgentRun` — with no exit command, its time limit counting and its
  low-priority slot kept. It is no wait for you: no Needs-you item, no notice, no badge. Its state
  reads "running · waiting for the agent's background work" in History, Jobs and the CLI, Running
  now says "waiting for the agent's background work" on the row's news line, and its card says so in
  a sentence above its latest output. The agent goes on by itself when the work ends — a further
  turn, or idle without it — and once it is idle with no background work the turn is done and the
  exit command is typed. The moment of work an exit command causes (Claude sets its working title
  for it) is the command's, not a new turn. An exit command the agent answers with its
  "Background work is running" question (`waiting`, prompt `background` — work the footer does
  not count, a background sub-agent) is never a wait for you: Runner declines it with Escape
  (`background: "asked"`), and once the agent is idle again the run waits for the turn's end afresh
  — the exit command's time cleared, its exit wait with it — until the agent's next turn ends. An
  agent stopped after the exit wait with that question still up is **failed**, "the agent still
  had background work when Runner ended it". Each step is in the scheduler's log.
- **A turn without an answer.** A turn can end with no answer: an API error ("Not logged in ·
  Please run /login") ends it as any turn, and the Agents app leaves the error out of the session's
  messages. So a run read **done** is checked as it is recorded — the agent has exited by then, its
  transcript whole: Runner asks `sessions.lastMessage` for the run's session, and no message makes
  the run **failed**, "the agent's turn ended without an answer" (`answeredEnd`, `agent-runs.ts`).
  The agent got its exit command and ended as any agent; its last lines keep its screen as the
  turn ended, which shows the error: the output log as it was when Runner typed the exit command
  (its size then, `exitLogBytes` on the run's `AgentRun`; `lastLinesEnd`, `agent-runs.ts`), not the
  agent's goodbye to that command — Claude's "Resume this session with: claude --resume …" over
  what is left of its screen. Any other run's last lines are its log's end. Notices, Needs you,
  chains and hooks take it as any failed run. When the Agents app cannot be asked — not answering, Pomade gone — or the run has no session id, the answer is unknown,
  not missing: the run is recorded **done**, the reason in the scheduler's log. The result card of
  such a run shows the reason and the last lines in place of the last message.
- **Waiting for you.** A permission, trust, question or consent prompt, or a screen Runner does not know,
  on the agent's screen (the scanner's `waiting`) makes the running run wait for you: `waiting` on its `AgentRun` — the prompt and since
  when, and `lines`, the prompt as the screen shows it — a Needs-you item and a notice. It holds no low-priority slot and its time limit pauses:
  `waitedMs` adds up its waits, which `ranFor` leaves out. Answered — the agent works or idles
  again — the wait ends, the item goes, and the turn finishes as any turn. A prompt that turns into
  another is one wait, noticed once. A fresh snapshot — an attach, a reconnect, a scheduler
  restart — draws the screen and, last, the window title: a prompt on it is a wait (noticed when
  the run had none), a screen without one ends the wait the run had — the first snapshot of a run
  followed afresh too, so a prompt answered while the scheduler was down ends its wait. A turn is
  done only once the scheduler's following has seen the agent work, so a restarted scheduler learns
  a turn is done from the agent's next turn. A run that ends while it waits keeps the wait in
  `waitedMs`. A record or a run going of an older build reads as one that never waited, whose agent
  started working and has no background work; a wait it keeps without `lines` has none.
- **The prompt's rows** (`lines` on the wait) are the scanner's `waiting.lines`: a dialog from its
  top to its footer, the question first; a screen it does not name — the `unknown` and
  `not-started` waits — its last 12 rows. Runner takes them whenever they change, reading the
  scanner after every piece of output, so a moved highlight or a next dialog of the same kind shows,
  and output that leaves the prompt as it is (a blinking step mark above it) does not. There are
  none (`[]`) while the scanner reads no rows: Codex's "Action Required" title before its dialog is
  drawn, or an agent stopped at a screen before it set a window title.
- **An agent that has not started.** An agent can stop before it works at a screen the scanner
  does not name — a login, an onboarding step. A running run whose agent has not worked
  `NOT_STARTED_MS` (20 s) into its run — `ranFor`, so its waits are left out — and waits at no
  prompt waits for you as at a prompt, its wait `not-started`: the same item, notice, badge,
  paused time limit and slot given up. A scheduler that follows the run afresh — a restart — gives
  the agent the same 20 s from then to be seen working, since it may have started while the
  scheduler was down. A screen the scanner names keeps its own words: a permission or trust prompt
  — or the consent — that comes turns the wait into its own, since when it began; one before the 20 s is a prompt's
  wait, and once answered the agent has its remaining time to start. A screen without a prompt
  does not end a `not-started` wait; the agent working does, or the run's end. Such an agent made
  no session: the Agents app answers `not-found` for the run's session id, and its ended card says
  "The agent never started a session", with no Open session. `POMADE_RUNNER_NOT_STARTED_MS`
  shortens the 20 s for tests.

**Git runs** (`src/scheduler/git-runs.ts`, `runs.ts`) run Pomade's `pomade-git` and keep its
structured result. Everything else about the run is a script run's: run id, queue (a git job is
not low priority by default, so it neither takes nor waits for a slot), overlap, switch, time
limit, Run now, hooks, chains, History, notices and Needs you.
- **The command** is `<POMADE_HOME>/bin/pomade-git`: the shim the Pomade Runner belongs to writes
  into its command folder at every start (`pomadeGitPath`, `src/locations.ts`; the always-on
  scheduler gets `POMADE_HOME`). It runs with Pomade closed. Missing there, the run fails without
  starting: "cannot start — pomade-git is not in Pomade's command folder (…)".
- **Execution: a keeper session, its JSON into a file.** The session runs, by the login shell in
  the workspace root, `pomade-git <operation> <repo…> --json --job "<job name>" > <run id>.json`
  (every word shell-quoted), with `POMADE_WORKSPACE` set. The command's standard output — the
  `GitRunOutput` — goes to a file beside the run's output log
  (`output/<encoded job id>/<run id>.json`) and never through the terminal, so nothing a terminal
  does to text (a profile's greeting, escape sequences, line wrapping, CRLF) can garble it; its
  standard error stays the run's output log. The keeper holds the run like any other: a scheduler
  restarted or updated mid-run (`restartOnUpdate`) finds the session in the keeper's list, reads the
  result file when it ends and records the run once, as for scripts — a child process of the
  scheduler would die with it, and could leave a rebase half done. A run is attachable and
  stoppable like a script's.
- **The end.** The keeper's end, read with the result file (`isGitRunOutput` from
  `pomade-kit/protocol`):

  | Session ends | Result file | Run |
  |---|---|---|
  | exit 0 | a `GitRunOutput` | **done** — every repo done or skipped |
  | exit 1 | a `GitRunOutput` | **failed**, reason each failed repo's: "notes: Their changes conflict with yours in notes.md. …" |
  | exit 2 | — | **failed**: "the command line was wrong — <what the command said>"; nothing ran |
  | any other exit, a signal, or exit 0 / 1 | missing or not a `GitRunOutput` | **failed**: "pomade-git gave no result (exit 127)" |
  | Stop, time limit, a lost session | either | as for a script |

- **The record** keeps the `GitRunOutput` whole (`git`): per repo done / skipped / failed and the
  reason, the steps, the commit hash, and a done pull step's `commits` — the commits it got, 0 for
  up to date — when the Pomade that ran it prints one (`pomade:T-321`; absent means unknown, never
  0; summed by `pulledWords` in `src/scheduler/model.ts`). Its last lines are one line per repo: "notes · committed
  a1b2c3d · pulled · pushed", "notes · skipped · agent working", "notes · failed · <the
  reason>" — a done pull with a `commits` count says what it got ("pulled · 2 commits", "pulled ·
  1 commit", "pulled · up to date"), without one plain "pulled" (`gitRepoLine`); without a result, the output log's last lines. The result file goes once the record
  holds it. The run's folder is the workspace root (`""`).
- A failed run is noticed by Runner as its job's `notify` says (default on failure), the notice's
  body the reason, and is its job's Needs-you item.

The command decides the "agent working" skip and appends every run to Pomade's git run log, which
the Git panel's failure mark reads. It posts no notice: Runner notifies about a failed run.

**History** (`src/scheduler/history.ts`). One record per run that ended or never started
(`RunRecord`), and per service event ("Service events"): the job's id, name and kind, project, folder,
run id, trigger and — a hook or chain run — its cause, a service event (`event`), when it was due,
started and ended, how long it ran, the result and its reason, exit code and signal, the output
log, the last 20 lines of the output — each kept with its colours and bold as SGR codes of the palette
(`styledText`), every other terminal code removed — a git run's result (`git`), and — a run
stopped at its time limit — that limit in minutes (`limitHit`). A record of an older build reads with the
fields it lacks at their defaults.
- **The output log** is named in a record by job and run (`output/<encoded job id>/<run id>.log`),
  never by a path on a Mac. Read back, a record names it where it is found (`findOutputLog`): in
  the records folder, else still in the state folder (before its move, or after one that did not
  finish). A log in neither — removed, or a record whose log stayed on another Mac — reads as
  missing: the output tab says "This run's output is not on this Mac." and `pomade-runner history`
  says `output not on this Mac`; the record's last lines still show.
- **Format:** JSON Lines, one file per day of the runs' ends (UTC): `history/YYYY-MM-DD.jsonl`. A
  record is one line, appended once, when the run ends, so a crash can at worst leave a half line
  at a file's end. A reader skips a line that is not a record, and the first append to a file that
  ends mid-line starts a new line, so a half line never swallows the next record. A crash window's
  record is the one written again (`put`): its line is replaced where it stands — the day file
  written whole through a temporary file — so no line moves. A restarted scheduler reads it as it is.
- **Reading:** newest first, a page at a time (at most 200); a page ends at a cursor
  (`<day>:<line>`) the next page starts before, valid while new runs land.
- **Retention:** whole days, as many as the settings keep (`history-days`, default 30): a day's file
  and the output logs of the runs that started that day — in the records folder, and any left in
  the state folder — go once the day is that many days behind,
  checked at the scheduler's start and every hour; a log a session still writes stays, and so does
  a git result a running run still writes.
