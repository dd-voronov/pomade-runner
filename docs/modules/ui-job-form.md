---
doc: docs/modules/ui-job-form.md
audience: engineers, product
holds: the job form in full
kind: reference
---

# Module: ui — The job form

Detail of the [`ui`](ui.md) module: the job form. The summary is in
[ARCHITECTURE](../ARCHITECTURE.md); a name in quotes ("Sessions") is a section there or a bold heading of a module page.

**Job form** (`src/ui/form/`). Creating and editing a job happens in a form, never by hand-editing
md. A full page in the Runner tab: its head (back to Jobs, "Jobs / <name>", **Enabled**, and —
editing — **Open file** and **Delete**), the sections, and the Save bar ("Saves to <path>",
**Cancel**, **Create and start** for a service that starts as it is created (`startsOnCreate` in
`state.ts`: enabled, and On Mac startup, While Pomade is running — the form is in a running
Pomade — or on the first open of a project in `ServicesReport`'s `openedProjects`) / **Create job** / **Save**, **Saved** while nothing changed; the toast after a
create says "· started" on the same test). A new job's form with something set in it is kept by the tab
(`newJobDraft` in `RunnerTab.tsx`) while the tab shows another page, and New job brings it back; Back, Cancel,
Create and a reload of the tab empty it. An edit form is not kept. Order: kind → trigger → folder and project (agent: agent → folder → mode; git: operation →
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
