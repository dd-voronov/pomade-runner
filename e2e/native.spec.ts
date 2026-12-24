// macOS notifications while Pomade is closed, as processes (`support/runner.ts`), with the stand-in
// helper (`support/notifier.ts`): nothing reaches the screen. A missed run that waits for you, a service
// that gave up, a loop-guard pause and a long-run warning post one notification each — an agent run
// that waits is in `pomade-native.spec.ts` — and leave Pomade's queue, a failed run waits in the
// queue alone; a resolved item's notification goes; a restarted scheduler posts nothing twice and
// still removes. A permission not answered, refused, or a notification macOS refuses leaves the notice
// in the queue, and a late "allow" posts what still holds. A scheduler started with nothing set never
// reaches the real helper.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { callScheduler } from "../src/scheduler/control/client";
import { fakeNotifier } from "./support/notifier";
import { createRunnerWorld, serviceFile, type RunnerWorld } from "./support/runner";

/** Twenty minutes a minute; Pomade counts as closed at the first tick. */
const clock = (local: string): Record<string, string> => ({ TZ: "Europe/Madrid", POMADE_RUNNER_CLOCK: `${local}+01:00`, POMADE_RUNNER_CLOCK_RATE: "20", POMADE_RUNNER_QUIT_GRACE_MS: "0" });
const script = (name: string, command: string, extra: string): string => `---\nkind: script\nname: ${name}\nfolder: .\ncommand: ${JSON.stringify(command)}\n${extra}---\n`;
const manual = "hook: { event: project-created }\nlow-priority: false\n";

test.describe("macOS notifications while Pomade is closed", () => {
  let world: RunnerWorld;

  test.beforeEach(async () => {
    world = await createRunnerWorld();
  });

  test.afterEach(async () => {
    await world.dispose();
  });

  const settings = async (text: string): Promise<void> => {
    await mkdir(join(world.workspace, "Apps/pomade-runner"), { recursive: true });
    await writeFile(join(world.workspace, "Apps/pomade-runner/settings.yaml"), text);
  };
  const queued = async (): Promise<string[]> => (await world.queuedNotices()).map((notice) => notice.title).sort();

  test("each Needs-you kind posts once and leaves the queue, a failed run only waits in the queue; a resolved item's notification goes, after a scheduler restart too", async () => {
    test.setTimeout(90_000);
    const mac = await fakeNotifier(world.userData, world.socketPath, "allowed");
    await settings("warm-up: 0m\nlong-run-warning: 1m\n");
    await world.writeJob("wait.md", script("Wait", "echo wait", "schedule:\n  daily: { at: 8:10 }\nmissed: wait-for-me\n"));
    const before = world.startScheduler({ ...clock("2026-11-18T08:00:00"), ...mac.env });
    await world.ready(before);
    await expect.poll(async () => (await callScheduler(world.socketPath, "list", null)).status).toBe("ok");
    await before.kill();

    await world.writeJob("ghost.md", serviceFile("Ghost", "true").replace("folder: .", "folder: nowhere"));
    await world.writeJob("slow.md", script("Slow", "sleep 600", manual));
    await world.writeJob("bad.md", script("Bad", "exit 3", manual));
    await world.writeJob("ping.md", script("Ping", "true", manual));
    await world.writeJob("pong.md", script("Pong", "true", "after: { job: ping }\nlow-priority: false\n"));
    const second = world.startScheduler({ ...clock("2026-11-18T08:20:00"), ...mac.env });
    await world.ready(second);
    expect((await world.command("run", "slow")).code).toBe(0);
    expect((await world.command("run", "bad")).code).toBe(0);
    for (let i = 1; i <= 11; i++) {
      expect((await world.command("run", "ping")).code).toBe(0);
      await expect.poll(() => world.history("ping")).toHaveLength(i);
    }
    const [slow] = (await callScheduler(world.socketPath, "runs", null).then((answer) => (answer.status === "ok" ? answer.value.active : []))).filter((run) => run.job === "slow");
    const items = ["loop-paused:pong", `long-run:slow:${slow?.run ?? ""}`, "missed:wait", "service-failed:ghost"].sort();
    await expect.poll(() => mac.shown(), { timeout: 30_000 }).toEqual(items);
    const titles = ["Ghost gave up", "Pong paused: triggered 10× in 10 min — looks like a loop", "Slow has been running 1 min — still expected?", "Wait · missed Wed 08:10"];
    expect((await mac.posted()).sort()).toEqual(titles);
    // Pomade's next launch shows the failure alone.
    await expect.poll(queued).toEqual(["Bad failed"]);

    // Resolved: their notifications go, the others stay.
    expect((await world.command("resume-job", "pong")).code).toBe(0);
    await expect.poll(() => mac.shown()).toEqual(items.filter((item) => item !== "loop-paused:pong"));
    await second.kill();
    const third = world.startScheduler({ ...clock("2026-11-18T08:40:00"), ...mac.env });
    await world.ready(third);
    expect((await world.command("missed", "wait", "skip")).code).toBe(0);
    await expect.poll(() => mac.shown()).not.toContain("missed:wait");
    expect((await mac.posted()).filter((title) => title !== "Slow has been running 1 min — still expected?").sort()).toEqual(titles.filter((title) => !title.startsWith("Slow")));
    expect(await queued()).toEqual(["Bad failed"]);
  });

  test("a permission nobody answers holds nothing up and leaves the notice in the queue; allowed late, what still holds is posted; blocked or refused by macOS, it stays queued", async () => {
    test.setTimeout(60_000);
    const mac = await fakeNotifier(world.userData, world.socketPath, "not-asked");
    await world.writeJob("ghost.md", serviceFile("Ghost", "true").replace("folder: .", "folder: nowhere"));
    await world.writeJob("wraith.md", serviceFile("Wraith", "true").replace("folder: .", "folder: nowhere"));
    const scheduler = world.startScheduler({ ...clock("2026-11-18T08:00:00"), ...mac.env });
    await world.ready(scheduler);
    await expect.poll(() => mac.asked(), { timeout: 20_000 }).toBe(1);
    await expect.poll(queued).toEqual(["Ghost gave up", "Wraith gave up"]);
    // Resolved while macOS asks: its file is gone, and so is its item.
    await world.writeJob("wraith.md", serviceFile("Wraith", "true", "enabled: false\n").replace("folder: .", "folder: nowhere"));
    await expect.poll(async () => (await world.service("wraith"))?.state).not.toBe("failed");
    expect(await mac.posted()).toEqual([]);
    await mac.permission("allowed");
    await expect.poll(() => mac.posted()).toEqual(["Ghost gave up"]);
    await expect.poll(queued).toEqual(["Wraith gave up"]);
    expect(await mac.asked()).toBe(1);

    for (const [answer, name] of [["denied", "Shade"], ["refuse", "Spook"]] as const) {
      await mac.permission(answer);
      await world.writeJob(`${name.toLowerCase()}.md`, serviceFile(name, "true").replace("folder: .", "folder: nowhere"));
      await expect.poll(queued, { timeout: 20_000 }).toContain(`${name} gave up`);
      await expect.poll(() => scheduler.output()).toContain(answer === "denied" ? "macOS notifications: denied\n" : `macOS notification "${name} gave up": not posted — macOS refused it; it waits for Pomade's next launch\n`);
      expect(await mac.posted()).toEqual(["Ghost gave up"]);
    }
    expect(await queued()).toContain("Shade gave up");
  });

  test("a scheduler started with nothing set has no helper: the real one is not placed, and the notice waits in the queue", async () => {
    await world.writeJob("ghost.md", serviceFile("Ghost", "true").replace("folder: .", "folder: nowhere"));
    const scheduler = world.startScheduler(clock("2026-11-18T08:00:00"));
    await world.ready(scheduler);
    // The build has the real helper beside it: only the guard keeps the scheduler from it.
    expect(existsSync(join(world.build, "notifier/Contents/MacOS/Runner"))).toBe(true);
    expect(scheduler.output()).toContain("macOS notifications: off — ");
    await expect.poll(queued, { timeout: 20_000 }).toEqual(["Ghost gave up"]);
    await expect.poll(() => scheduler.output()).toContain("Pomade is not running: the services that run with it stop\n");
    expect(scheduler.output()).not.toContain("helper placed");
    expect((await readdir(join(world.userData, "app-state/pomade-runner"))).filter((name) => /notif|\.app/.test(name))).toEqual([]);
    expect(await readFile(join(world.build, "notifier/Contents/Info.plist"), "utf8")).toContain("<string>Runner</string>");
  });
});
