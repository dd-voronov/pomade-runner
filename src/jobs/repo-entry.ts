// How a git job's `repos` name the workspace's repos (docs/ARCHITECTURE.md "Job files"). Pure, shared
// by the form, the Jobs view and `jobs.forRepo`. An entry is one of two things, as `pomade-git` reads
// it: a **name** — the repo's folder name, as Pomade's Git panel shows it — or a **path**: anything
// with a `/` in it, or `.`. A name two repos share names neither (`pomade-git` refuses it), so such a
// repo is written by its path from the workspace root.

/** A repo as Pomade's git state lists it: its name, its workspace-relative root (`""` = the
 *  workspace root) and its absolute path. */
export interface WorkspaceRepo {
  name: string;
  root: string;
  absPath: string;
}

export function isRepoPath(entry: string): boolean {
  return entry.includes("/") || entry === "." || entry === ".." || entry === "~";
}

const trimSlashes = (path: string): string => path.replace(/(?<=.)\/+$/, "");

/** The workspace root a relative path entry leads to (`./notes/` → `notes`, `.` → `""`); `null` for a
 *  name, an absolute or `~` path, and one that climbs out of the workspace. */
export function relativeRoot(entry: string): string | null {
  if (!isRepoPath(entry) || entry.startsWith("/") || entry === "~" || entry.startsWith("~/")) return null;
  const parts: string[] = [];
  for (const part of entry.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join("/");
}

/** Whether a job's repo entry names the repo whose name and absolute path these are; `workspaces` are
 *  the spellings of the workspace root a relative path starts from. */
export function entryNames(entry: string, repo: { name: string; path: string }, workspaces: readonly string[]): boolean {
  if (!isRepoPath(entry)) return entry === repo.name;
  if (entry.startsWith("/")) return trimSlashes(entry) === repo.path;
  const root = relativeRoot(entry);
  return root !== null && workspaces.some((workspace) => repo.path === (root === "" ? workspace : `${workspace}/${root}`));
}

/** The repos an entry names: one for an entry that will run; none for a repo the workspace lacks (or
 *  a path outside it); several for a name they share. */
export function reposNamed<R extends WorkspaceRepo>(entry: string, repos: readonly R[]): R[] {
  if (!isRepoPath(entry)) return repos.filter((repo) => repo.name === entry);
  if (entry.startsWith("/")) return repos.filter((repo) => trimSlashes(repo.absPath) === trimSlashes(entry));
  const root = relativeRoot(entry);
  return repos.filter((repo) => repo.root === root);
}

/** How a job file names `repo`: by its name when no other repo of the workspace has it, else by its
 *  path from the workspace root — with `./` where the path alone would read as a name. */
export function repoEntry(repo: WorkspaceRepo, repos: readonly WorkspaceRepo[]): string {
  if (repos.every((other) => other.root === repo.root || other.name !== repo.name)) return repo.name;
  if (repo.root === "") return ".";
  return isRepoPath(repo.root) ? repo.root : `./${repo.root}`;
}
