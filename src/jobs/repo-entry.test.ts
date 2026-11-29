import { describe, expect, it } from "vitest";

import { entryNames, isRepoPath, relativeRoot, repoEntry, reposNamed, type WorkspaceRepo } from "./repo-entry";

const repo = (name: string, root: string): WorkspaceRepo => ({ name, root, absPath: root === "" ? "/ws" : `/ws/${root}` });
/** A workspace where `private` is two nested repos, `notes` one at the top and one nested, and the
 *  root's own repo shares its name too. */
const ROOT = repo("ws", "");
const NOTES = repo("notes", "notes");
const OLD_NOTES = repo("notes", "attic/notes");
const A = repo("private", "Projects/a/private");
const B = repo("private", "Projects/b/private");
const BLOG = repo("blog", "Projects/blog");
const COPY = repo("ws", "backup/ws");
const REPOS = [ROOT, NOTES, OLD_NOTES, A, B, BLOG, COPY];

describe("a git job's repo entries", () => {
  it("a path has a slash, or is a dot; the rest is a name", () => {
    expect(["Projects/a/private", "./notes", "/ws/notes", "~/notes", ".", "..", "~"].map(isRepoPath)).toEqual([true, true, true, true, true, true, true]);
    expect(["notes", "AI Lab", ".config", "a.b"].map(isRepoPath)).toEqual([false, false, false, false]);
  });

  it("a relative path leads to a workspace root; names, absolute and ~ paths and ones that climb out, to none", () => {
    expect(relativeRoot("Projects/a/private")).toBe("Projects/a/private");
    expect(relativeRoot("./notes/")).toBe("notes");
    expect(relativeRoot("Projects/a/../b/./private")).toBe("Projects/b/private");
    expect(relativeRoot(".")).toBe("");
    expect(relativeRoot("./")).toBe("");
    for (const none of ["notes", "/ws/notes", "~", "~/notes", "..", "../notes", "a/../../notes"]) expect(relativeRoot(none)).toBeNull();
  });

  it("a name unique in the workspace is written as the name; a shared one as its path, which never reads as a name", () => {
    expect(REPOS.map((each) => repoEntry(each, REPOS))).toEqual([".", "./notes", "attic/notes", "Projects/a/private", "Projects/b/private", "blog", "backup/ws"]);
    expect(repoEntry(A, [A, BLOG])).toBe("private");
  });

  it("every repo's entry names that repo and no other", () => {
    for (const each of REPOS) expect(reposNamed(repoEntry(each, REPOS), REPOS)).toEqual([each]);
  });

  it("reads a name or a path: relative, ./, absolute; a shared name names several, an unknown one none", () => {
    expect(reposNamed("blog", REPOS)).toEqual([BLOG]);
    expect(reposNamed("Projects/blog", REPOS)).toEqual([BLOG]);
    expect(reposNamed("./Projects/blog/", REPOS)).toEqual([BLOG]);
    expect(reposNamed("/ws/Projects/blog/", REPOS)).toEqual([BLOG]);
    expect(reposNamed("private", REPOS)).toEqual([A, B]);
    expect(reposNamed("notes", REPOS)).toEqual([NOTES, OLD_NOTES]);
    for (const none of ["gone", "Projects/gone", "/elsewhere/blog", "~/blog", "../blog"]) expect(reposNamed(none, REPOS)).toEqual([]);
  });

  it("matches a repo told by name and path, from any spelling of the workspace", () => {
    const asked = { name: "private", path: "/real/ws/Projects/a/private" };
    const workspaces = ["/link/ws", "/real/ws"];
    for (const yes of ["private", "Projects/a/private", "./Projects/a/private", "/real/ws/Projects/a/private/"]) expect(entryNames(yes, asked, workspaces)).toBe(true);
    for (const no of ["Projects/b/private", "a/private", "/link/ws/Projects/b/private", ".", "notes"]) expect(entryNames(no, asked, workspaces)).toBe(false);
    expect(entryNames(".", { name: "ws", path: "/real/ws" }, workspaces)).toBe(true);
    expect(entryNames("Projects/a/private", asked, [])).toBe(false);
  });
});
