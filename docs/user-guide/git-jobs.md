---
doc: docs/user-guide/git-jobs.md
audience: users
holds: git jobs — the Git section of the job form and its repository list, how a job file names its repos (by name or by path), what a run does and how it ends, what a pull got, the result card and Open in Git, how Pomade's Git panel shows the jobs
kind: reference
---

# Git jobs

A **git job** runs a git operation on one or more repos of your workspace — for example **Commit & push**
on `notes` at 13:00 and 20:00. Pomade's `pomade-git` does the work and keeps Pomade's safety
rails. It works with Pomade open or closed, on schedules, hooks and chains.

## The Git section

**New job** → **Git**: **Trigger** (as a script's — [Schedules](schedules.md), [Hooks and
chains](hooks-and-chains.md)), then **Git**:

- **Operation** — `Commit & push` · `Pull` · `Push` · `Fetch`.
- **Repositories** — the workspace's git repos as a list of checkboxes, named as Pomade's Git panel names
  them. Each repo is one row, so two repos with the same name are two rows, told apart by their paths,
  and are ticked and cleared one by one. The list is grouped by top folder: **Top level** first (the repos directly under the workspace
  root; the root's own repo reads "workspace root"), then the folders by name; each group has a head
  with a checkbox for the whole group (mixed while some of it is picked) and "n of m", each repo its
  name and path. Above the list: "N of M selected", **Select all** and **Clear**, and, from 10 repos up,
  a filter by name or path — with it, the actions read **Select N shown** and **Clear shown**. An
  entry of the file that is no one repo stays in a red group at the bottom, with a red line under the
  list; it does not stop you saving, and unticking its row removes it. **Not in this workspace** holds a
  repo the workspace lacks. **Name shared by several repos** holds a name that two or more repos have —
  "Several repos are called private — clear the name, then tick the repos you mean." — which picks none of
  them until you clear it. With no repos, "The workspace has no git repos."
- **Order** — a run goes through the picked repos one at a time, top to bottom in the list, whatever
  order you ticked them in: the form writes them into the file in the list's order. The line under the
  list says so ("Runs one repo at a time, top to bottom in this list."). A file that names its repos in
  another order says "Runs one repo at a time, in the job file's order" and lists them, with **Use this
  list's order** to rewrite them.
- **Project** — the project the job is grouped under. A git job has no folder: `pomade-git` works in the
  repos.

A git job's policies default to `Skip` if missed, normal priority (it neither takes nor waits for a
low-priority slot) and `On failure` notify. The job's name is at most 100 characters: it goes into the
commits.

## What a run does

For each repo, in the job file's order, `pomade-git` does the operation with its rails:

- A commit it makes reads `Committed automatically · job "<name>" · <date time>`, with a `Pomade-Job:`
  trailer.
- A repo where an agent is working is **skipped**, not touched.
- A conflict is aborted and the run **fails**, the repo left as it was.

The run is **done** when every repo is done or skipped, and **failed** when a repo failed (the reason is
the repo's: "notes: Their changes conflict with yours in notes.md. …"), when the command line was
wrong, or when `pomade-git` gave no result. It fails without starting when `pomade-git` is not in
Pomade's command folder; open Pomade once. A failed run is a notice and a Needs-you item as the job's
**Notify me** says.

## The result card

A git run's card lists each repo with its commit hash and its steps — a tick for done, a cross for
failed, faint for skipped: "notes · committed a1b2c3d · pulled · 2 commits · pushed", "notes · pulled · up to
date", "skipped · agent working". A pull says what it got when the Pomade that ran it reports it, else plain
"pulled".
A failed repo's line ends with **Open in Git**: it takes you to that repo in Pomade's Git panel, where
you resolve the conflict — in the job's project when its folder holds the repo, else the first project
whose folder holds it, else the Workspace. The button shows only when your Pomade supports it; if
Pomade has no such repo or project any more, a toast says "Could not open notes in Git: Pomade has no
such repo or project now". The card ends with **View output** (what `pomade-git` wrote to standard error — nothing when all went well),
**Run again** and **Edit job**. In the Jobs view a done git run's Last result shows its commit in place
of the duration; `pomade-runner history` prints the result per repo.

## What a pull got

A done pull says how many commits it got when the Pomade that ran it reports it: "done · 2 commits
pulled", "done · 1 commit pulled", "done · up to date" for none — summed over the run's repos. A run
that committed adds its commit: "done · a1b2c3d · 2 commits pulled". The words are in the job's Last
result, History's result column and `pomade-runner list` and `history`. When any repo's count is
unknown — an older Pomade, or no pull step done — the run reads plain "done" (a commit still shows).

## In Pomade's Git panel

When Runner is installed, Pomade's Git panel lists the jobs that target a repo on its row ("Scheduled:
Commit & push · 13:00, 20:00 — edit in Runner"); clicking it opens the job in Runner's Jobs view. Only
valid, enabled git jobs that name the repo count.

## The job file

```markdown
---
kind: git
name: Commit notes
git: { operation: commit-push, repos: [notes] }   # commit-push | pull | push | fetch
schedule:
  daily: { at: [13:00, 20:00] }
---
```

Repos are named as `pomade-git` accepts them, each once, none starting with `-`. An entry is either:

- a **name** — the repo's folder name, as Pomade's Git panel shows it: `notes`;
- a **path** — anything with a `/` in it, or `.`: from the workspace root (`Projects/blog`, `./notes`,
  `.` for the root's own repo) or absolute.

A name that two repos share names neither: `pomade-git` refuses it, and the run fails. Write those repos
by their paths. The form does so for you: it writes a repo by its name when no other repo has it, else by
its path from the workspace root — `./blog` for a repo directly under the root, so it reads as a path.
A path does not follow a folder you rename or move.

```markdown
git: { operation: pull, repos: [notes, ./blog, Archive/blog, Projects/shop/private] }
```

In the Jobs view a git job's row says it in red: "<repo> is not in this workspace", "repos not in this
workspace" or "several repos are called private" under the trigger; its tooltip marks the entry "(several
repos)". An absolute path the workspace lacks is not called missing: it may be a repo elsewhere.

In Pomade's Git panel a job shows on a repo's row when one of its entries names that repo — by its name,
or by a path that leads to it. A name shared by two repos shows on both.

Tickets: T-011, T-049, T-050, T-051, T-059.
