// macOS notifications while Pomade is closed, against a helper that is only its reports: what is
// posted, what stays in Pomade's queue, what is removed, and what a restarted scheduler still knows.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { NoticeParams } from "pomade-kit/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { notificationsRecordPath, stateFolderOf } from "../locations";
import type { NotifierOrders, NotifierReport } from "./control/protocol";
import { nativeNotices, type NativeNotices } from "./native-notices";

const notice = (title: string): NoticeParams => ({ title, body: `${title}.`, action: { kind: "openApp", route: "" } });

describe("macOS notifications while Pomade is closed", () => {
  let dir: string;
  let open: Set<string>;
  let running: boolean;
  let wakes: number;
  let withdrawn: string[];
  let changes: number;
  let lines: string[];
  let wake: () => Promise<void>;
  let native: NativeNotices;

  const create = async (helper = true): Promise<NativeNotices> => {
    const made = nativeNotices({
      state: stateFolderOf(dir),
      log: (line) => lines.push(line),
      notifier: helper
        ? {
            wake: () => {
              wakes++;
              return wake();
            },
          }
        : null,
      open: () => open,
      closed: () => Promise.resolve(!running),
      withdraw: (key) => {
        withdrawn.push(key);
        return Promise.resolve();
      },
      onPermission: () => void changes++,
    });
    await made.load();
    return made;
  };

  /** A notice about an open item goes into the queue; its key. */
  const queue = (item: string, title = item): string => {
    open.add(item);
    const keyed = native.keyed(notice(title), item);
    native.queued(keyed, item);
    return keyed.key ?? "";
  };
  const says = (permission: NotifierReport["permission"], extra: Partial<NotifierReport> = {}): Promise<NotifierOrders> => native.report({ permission, shown: [], posted: [], failed: [], ...extra });
  /** The helper reports, posts what it is told and says so; the items posted. */
  const helperPosts = async (shown: string[] = []): Promise<string[]> => {
    const { post } = await says("allowed", { shown });
    if (post.length > 0) await says("allowed", { shown, posted: post.map(({ item, key }) => ({ item, key })) });
    return post.map(({ item }) => item);
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pr-"));
    open = new Set();
    running = false;
    wakes = 0;
    withdrawn = [];
    changes = 0;
    lines = [];
    wake = () => Promise.resolve();
    native = await create();
  });
  afterEach(async () => {
    await native.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("a notice queued while Pomade is closed is posted once, then taken back from the queue", async () => {
    const key = queue("waiting:a:1");
    native.follow("closed");
    native.follow("closed");
    expect(wakes).toBe(1);
    const orders = await says("allowed");
    expect(orders).toEqual({ ask: false, post: [{ item: "waiting:a:1", key, title: "waiting:a:1", body: "waiting:a:1." }], remove: [] });
    // In the queue until macOS took it.
    expect(withdrawn).toEqual([]);
    expect(await says("allowed", { posted: [{ item: "waiting:a:1", key }] })).toEqual({ ask: false, post: [], remove: [] });
    expect(withdrawn).toEqual([key]);
    native.follow("closed");
    expect(await helperPosts(["waiting:a:1"])).toEqual([]);
    expect(wakes).toBe(1);
  });

  it("nothing is posted before Pomade is known to be closed: a dropped link, or a Pomade that runs again", async () => {
    queue("missed:a");
    native.follow("unsure");
    expect(wakes).toBe(0);
    expect((await says("allowed")).post).toEqual([]);
    native.follow("closed");
    expect(wakes).toBe(1);
    running = true;
    expect((await says("allowed")).post).toEqual([]);
    // Pomade is up: its queue shows it, and a later close posts nothing old.
    native.follow("up");
    running = false;
    native.follow("closed");
    expect((await says("allowed")).post).toEqual([]);
    expect([wakes, withdrawn]).toEqual([1, []]);
  });

  it("posted while Pomade came up: the queue keeps the notice and the notification goes", async () => {
    const key = queue("missed:a");
    native.follow("closed");
    await says("allowed");
    running = true;
    native.follow("up");
    expect(await says("allowed", { posted: [{ item: "missed:a", key }] })).toEqual({ ask: false, post: [], remove: ["missed:a"] });
    expect(withdrawn).toEqual([]);
  });

  it("the permission is asked for only with something to post; allowed late, what still holds is posted", async () => {
    native.follow("closed");
    expect((await says("not-asked")).ask).toBe(false);
    queue("waiting:a:1");
    queue("waiting:b:1");
    native.follow("closed");
    expect(await says("not-asked")).toEqual({ ask: true, post: [], remove: [] });
    open.delete("waiting:a:1");
    expect((await says("allowed")).post.map(({ item }) => item)).toEqual(["waiting:b:1"]);
    // Pomade opened before the answer: nothing.
    native.follow("up");
    running = true;
    expect(await says("allowed")).toEqual({ ask: false, post: [], remove: [] });
  });

  it("a refused permission, a refused notification and a helper that does not start leave the notice in the queue", async () => {
    const key = queue("missed:a");
    native.follow("closed");
    expect(await says("denied")).toEqual({ ask: false, post: [], remove: [] });
    native.follow("closed");
    expect(wakes).toBe(1);
    await says("allowed");
    await says("allowed", { failed: [{ item: "missed:a", key, error: "no" }] });
    expect(lines).toContain('macOS notification "missed:a": not posted — no; it waits for Pomade\'s next launch');
    expect((await says("allowed")).post).toEqual([]);
    wake = () => Promise.reject(new Error("no such app"));
    queue("missed:b");
    native.follow("closed");
    await vi.waitFor(() => expect(lines).toContain("macOS notifications: cannot start the helper — no such app"));
    expect(withdrawn).toEqual([]);
  });

  it("a resolved item's notification is removed; Pomade up, all of them are", async () => {
    for (const item of ["missed:a", "missed:b", "missed:c"]) queue(item);
    native.follow("closed");
    await helperPosts();
    open.delete("missed:a");
    native.follow("closed");
    expect(wakes).toBe(2);
    expect((await says("allowed", { shown: ["missed:a", "missed:b", "missed:c"] })).remove).toEqual(["missed:a"]);
    native.follow("up");
    expect(wakes).toBe(3);
    expect((await says("allowed", { shown: ["missed:b", "missed:c"] })).remove).toEqual(["missed:b", "missed:c"]);
    native.follow("up");
    expect(wakes).toBe(3);
  });

  it("a clicked notification is gone: nothing to remove", async () => {
    queue("missed:a");
    native.follow("closed");
    await helperPosts();
    native.clicked("missed:a");
    native.follow("up");
    expect(wakes).toBe(1);
  });

  it("an item noticed again is posted again, its older queued notice taken back", async () => {
    const first = queue("waiting:a:1");
    const second = queue("waiting:a:1");
    expect(second).not.toBe(first);
    expect(withdrawn).toEqual([first]);
    native.follow("closed");
    expect((await says("allowed")).post.map(({ key }) => key)).toEqual([second]);
  });

  it("a restarted scheduler posts nothing twice, posts what was still due, and removes what the one before posted — once it knows the items", async () => {
    queue("missed:a");
    native.follow("closed");
    await helperPosts();
    queue("missed:b");
    native.follow("closed");
    await native.close();
    const items = open;
    open = new Set();
    native = await create();
    // The items are not known yet: nothing looks resolved.
    expect(await says("allowed", { shown: ["missed:a"] })).toEqual({ ask: false, post: [], remove: [] });
    open = items;
    native.follow("closed");
    expect((await says("allowed", { shown: ["missed:a"] })).post.map(({ item }) => item)).toEqual(["missed:b"]);
    open.delete("missed:a");
    native.follow("closed");
    expect((await says("allowed", { shown: ["missed:a"] })).remove).toEqual(["missed:a"]);
    await native.close();
    expect(JSON.parse(await readFile(notificationsRecordPath(stateFolderOf(dir)), "utf8"))).toMatchObject({ permission: "allowed", shown: [] });
  });

  it("posted while the scheduler restarted: the next one, told so before its first tick, takes the notice back from the queue", async () => {
    const key = queue("missed:a");
    native.follow("closed");
    await says("allowed");
    await native.close();
    native = await create();
    expect(await says("allowed", { shown: ["missed:a"], posted: [{ item: "missed:a", key }] })).toEqual({ ask: false, post: [], remove: [] });
    expect(withdrawn).toEqual([key]);
    native.follow("closed");
    expect((await says("allowed", { shown: ["missed:a"] })).post).toEqual([]);
  });

  it("Settings: the permission as the helper says it, told again when it changes; none without a helper", async () => {
    const asked = native.permission();
    expect(wakes).toBe(1);
    await says("not-asked");
    expect(await asked).toBe("not-asked");
    expect(changes).toBe(1);
    // Asked again right after a report: the answer is fresh, no helper is started.
    expect(await native.permission()).toBe("not-asked");
    expect(wakes).toBe(1);
    await says("denied");
    expect([await native.permission(), changes]).toEqual(["denied", 2]);
    await says("denied");
    expect(changes).toBe(2);

    const none = await create(false);
    expect(await none.permission()).toBe("unavailable");
    open.add("missed:a");
    expect(none.keyed(notice("A"), "missed:a").key).toBeUndefined();
    expect(wakes).toBe(1);
  });
});
