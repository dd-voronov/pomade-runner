import { describe, expect, it } from "vitest";

import { filterRepos, inListOrder, isListOrder, pickedRepos, repoGroups, repoPath, topFolder, type RepoRef } from "./repoList";

const repo = (name: string, root: string): RepoRef => ({ name, root, absPath: root === "" ? "/ws" : `/ws/${root}` });

/** A workspace as Pomade's Git panel lists its repos: by path. */
const REPOS: RepoRef[] = [
  repo("my-workspace", ""),
  repo("Knowledge", "Knowledge"),
  repo("notes", "notes"),
  repo("AI Lab", "Projects/AI Lab"),
  repo("blog", "Projects/blog"),
  repo("ai-book-club", "Projects/Book-Club/ai-book-club"),
  repo("Pomade", "Projects/Pomade"),
  repo("pomade-kit", "Projects/pomade-kit"),
  repo("mcp-gateway", "Services/mcp-gateway"),
  repo("archive", "attic/archive"),
];

const view = (repos: readonly RepoRef[]): [string, string[]][] => repoGroups(repos).map((group) => [group.top, group.repos.map((repo) => repo.name)]);

describe("the repository list", () => {
  it("a repo's top folder is its root's first part; one directly under the workspace root, or the root itself, has none", () => {
    expect(topFolder("")).toBe("");
    expect(topFolder("Knowledge")).toBe("");
    expect(topFolder("Projects/blog")).toBe("Projects");
    expect(topFolder("Projects/Book-Club/cv")).toBe("Projects");
  });

  it("the workspace root's repo reads 'workspace root'; the others, their root", () => {
    expect(repoPath(repo("my-workspace", ""))).toBe("workspace root");
    expect(repoPath(repo("cv", "Projects/Book-Club/cv"))).toBe("Projects/Book-Club/cv");
  });

  it("groups: Top level first, then the top folders by name, case aside; in each, the repos by name, case aside", () => {
    expect(view(REPOS)).toEqual([
      ["", ["Knowledge", "my-workspace", "notes"]],
      ["attic", ["archive"]],
      ["Projects", ["AI Lab", "ai-book-club", "blog", "Pomade", "pomade-kit"]],
      ["Services", ["mcp-gateway"]],
    ]);
  });

  it("no Top level group when every repo sits in a folder; no group at all for no repos", () => {
    expect(view(REPOS.filter((repo) => repo.root.includes("/")))[0]?.[0]).toBe("attic");
    expect(view([])).toEqual([]);
  });

  it("two repos of one name keep a stated order: by root", () => {
    expect(repoGroups([repo("docs", "Projects/b/docs"), repo("docs", "Projects/a/docs")])[0]?.repos.map((repo) => repo.root)).toEqual(["Projects/a/docs", "Projects/b/docs"]);
  });

  it("the filter matches the name or the path, case aside; blank shows all", () => {
    expect(filterRepos(REPOS, "POMADE").map((repo) => repo.name)).toEqual(["Pomade", "pomade-kit"]);
    expect(filterRepos(REPOS, "book-club").map((repo) => repo.name)).toEqual(["ai-book-club"]);
    expect(filterRepos(REPOS, "workspace root").map((repo) => repo.name)).toEqual(["my-workspace"]);
    expect(filterRepos(REPOS, "  ")).toHaveLength(REPOS.length);
    expect(filterRepos(REPOS, "nothing-like-it")).toEqual([]);
  });

  it("picked repos are written in the list's order, not the order they were picked; names the workspace lacks follow, as they were", () => {
    expect(inListOrder(["pomade-kit", "notes", "old-site", "Knowledge", "gone", "AI Lab"], REPOS)).toEqual(["Knowledge", "notes", "AI Lab", "pomade-kit", "old-site", "gone"]);
    expect(inListOrder(new Set(["blog", "blog"]), REPOS)).toEqual(["blog"]);
    expect(inListOrder([], REPOS)).toEqual([]);
    expect(inListOrder(["notes"], [])).toEqual(["notes"]);
  });

  const SHARED: RepoRef[] = [repo("notes", "notes"), repo("private", "Projects/a/private"), repo("private", "Projects/b/private"), repo("private", "Projects/c/private")];

  it("picks rows by root: two repos of one name are two picks, written by path in the list's order", () => {
    const all = inListOrder(["Projects/c/private", "notes", "Projects/a/private", "Projects/b/private"], SHARED);
    expect(all).toEqual(["notes", "Projects/a/private", "Projects/b/private", "Projects/c/private"]);
    expect(pickedRepos(all, SHARED).roots.size).toBe(SHARED.length);
    expect(pickedRepos(["Projects/b/private"], SHARED)).toEqual({ roots: new Set(["Projects/b/private"]), missing: [], shared: [] });
  });

  it("an entry that is no one repo — missing, or a shared name — picks nothing, and follows the picked ones as it was", () => {
    expect(pickedRepos(["private", "gone", "notes"], SHARED)).toEqual({ roots: new Set(["notes"]), missing: ["gone"], shared: ["private"] });
    expect(inListOrder(["private", "gone", "Projects/a/private", "notes"], SHARED)).toEqual(["notes", "Projects/a/private", "private", "gone"]);
  });

  it("reads a name or a path, and writes each repo once: its name when unique, else its path", () => {
    expect(inListOrder(["/ws/notes", "./Projects/a/private/", "notes"], SHARED)).toEqual(["notes", "Projects/a/private"]);
  });

  it("the file's order is the list's whatever way it names each repo", () => {
    expect(isListOrder(["./notes", "Projects/a/private"], SHARED)).toBe(true);
    expect(isListOrder(["Projects/b/private", "Projects/a/private"], SHARED)).toBe(false);
    expect(isListOrder(["gone", "notes"], SHARED)).toBe(false);
    expect(isListOrder(["notes", "private", "gone"], SHARED)).toBe(true);
  });
});
