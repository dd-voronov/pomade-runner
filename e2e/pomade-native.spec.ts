// An agent run that comes to wait for you while Pomade is closed, with a real Pomade — the Pomade
// checkout's built app (`POMADE_REPO`) in test mode on a temp workspace, user data and home, with the
// built `dist/` and the fixture Agents app — and a stand-in for the notification helper
// (`support/notifier.ts`), so nothing reaches the screen. A run started in Pomade reaches its permission
// prompt after Pomade quit: one macOS notification, and one for a service that gave up. Its click opens Pomade through the launch Pomade
// recorded, with the run's terminal tab at the prompt, in front; the notifications go, the item stays
// in Needs you, and Pomade shows no notice of what the notification told. A failed run, which posts no
// notification, shows in Pomade then. With Pomade up a wait is noticed there alone. The test reaches the
// Pomade the scheduler opened over the DevTools protocol, as `pomade-open.spec.ts` does.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

import { _electron as electron, chromium, expect, test, type Browser, type ElectronApplication, type Page } from "@playwright/test";

import manifest from "../app/manifest.json" with { type: "json" };
import { callScheduler } from "../src/scheduler/control/client";
import type { RunsReport } from "../src/scheduler/model";
import { AGENTS_APP, fakeAgents } from "./support/agents";
import { DIST, cleanEnv, removeDir, run, tempDir } from "./support/env";
import { expectNothingLeft, stopKeeper } from "./support/keeper";
import { fakeNotifier, type FakeNotifier } from "./support/notifier";
import { closePomade, pomadeCheckout, pomadeEnv, type PomadeFolders } from "./support/pomade";
import { startSchedulerProcess, type SchedulerProcess } from "./support/scheduler";

const SHOTS = process.env.RUNNER_SHOTS;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}

/** Pomade's window, once it is there. */
async function windowOf(browser: Browser): Promise<Page> {
  const find = (): Page | undefined => browser.contexts().flatMap((context) => context.pages()).find((candidate) => candidate.url().endsWith("/index.html"));
  await expect.poll(() => find() !== undefined).toBe(true);
  const page = find();
  if (page === undefined) throw new Error("no Pomade window");
  return page;
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test.describe("a run that waits for you while Pomade is closed", () => {
  const pomade = pomadeCheckout();
  let tmp: string;
  let user: string;
  let folders: PomadeFolders;
  let keeperSocket: string;
  let socket: string;
  let mac: FakeNotifier;
  let app: ElectronApplication | null = null;
  let scheduler: SchedulerProcess | null = null;
  let opened: { pid: number; browser: Browser | null } | null = null;

  test.beforeAll(async () => {
    tmp = await tempDir();
    user = join(tmp, "user");
    folders = { workspace: join(tmp, "ws"), userData: join(tmp, "ud"), home: join(tmp, "home") };
    keeperSocket = join(folders.userData, "run", "keepers", `${manifest.id}.sock`);
    socket = join(folders.userData, "app-state", manifest.id, "scheduler.sock");
    await mkdir(join(folders.workspace, "Apps/pomade-runner/jobs"), { recursive: true });
    await mkdir(join(folders.workspace, "Projects/notes"), { recursive: true });
    await fakeAgents(user, join(tmp, "bin"));
    mac = await fakeNotifier(folders.userData, socket, "allowed");
    app = await electron.launch({ executablePath: pomade.runtime, args: [pomade.main], env: pomadeEnv(folders, { POMADE_DEV_APPS: `${DIST};${AGENTS_APP}`, HOME: user }) });
    const page = await app.firstWindow();
    await page.waitForURL("**/index.html");
    await expect(page.getByTestId("app-shell")).toBeVisible();
    await expect.poll(() => readFile(join(folders.home, "host.json"), "utf8").catch(() => "")).toContain('"launch"');
  });

  test.afterAll(async () => {
    await scheduler?.kill();
    await closePomade(app);
    if (opened !== null) {
      const { pid, browser } = opened;
      await browser?.close().catch(() => undefined);
      if (alive(pid)) process.kill(pid, "SIGTERM");
      await expect.poll(() => alive(pid), { timeout: 15_000 }).toBe(false);
    }
    await stopKeeper(keeperSocket);
    await expectNothingLeft(tmp);
    await removeDir(tmp);
  });

  async function runs(): Promise<RunsReport> {
    const answer = await callScheduler(socket, "runs", null);
    if (answer.status !== "ok") throw new Error(`runs: ${answer.status}`);
    return answer.value;
  }

  const command = (...args: string[]) => run(join(folders.home, "bin", "pomade-runner"), args, { env: cleanEnv({ HOME: user }), cwd: tmp });

  test("E-008 1 + 2 · one notification, and its click opens Pomade at the run's tab, shown nowhere twice; a failed run shows in Pomade only", async () => {
    test.setTimeout(150_000);
    const jobs = join(folders.workspace, "Apps/pomade-runner/jobs");
    await writeFile(join(jobs, "tidy.md"), "---\nkind: agent\nname: Tidy drafts\nfolder: Projects/notes\nagent: claude\nschedule:\n  once: 2099-01-01 7:00\n---\nTidy the drafts. [ask-late]\n");
    await writeFile(join(jobs, "bad.md"), "---\nkind: script\nname: Backup\nfolder: .\ncommand: exit 3\nschedule:\n  once: 2099-01-01 7:00\n---\n");
    const hostFile = join(folders.home, "host.json");
    const host = JSON.parse(await readFile(hostFile, "utf8")) as { socket: string; launch: { argv: string[]; env: Record<string, string> } };
    const started = startSchedulerProcess(
      pomade.runtime,
      join(DIST, manifest.backend.entry),
      cleanEnv({
        ELECTRON_RUN_AS_NODE: "1",
        POMADE_APP_ID: manifest.id,
        POMADE_APP_KEY_FILE: join(folders.userData, "app-keys", manifest.id),
        POMADE_CLIENT: "backend",
        POMADE_SOCKET: host.socket,
        POMADE_KEEPER_SOCKET: keeperSocket,
        POMADE_HOME: folders.home,
        POMADE_RUNNER_TICK_MS: "50",
        POMADE_RUNNER_QUIT_GRACE_MS: "300",
        HOME: user,
        SHELL: "/bin/sh",
        ...mac.env,
      }),
    );
    scheduler = started;
    await expect.poll(() => started.output()).toContain("connected to Pomade");
    expect((await command("run", "tidy")).stderr).toBe("");
    await expect.poll(async () => (await runs()).active.find((one) => one.job === "tidy")?.state, { timeout: 15_000 }).toBe("running");
    const going = (await runs()).active.find((one) => one.job === "tidy");
    const item = `waiting:tidy:${going?.run ?? ""}`;

    // Pomade quits before the agent asks.
    await closePomade(app);
    app = null;
    await expect.poll(async () => (await runs()).needsYou.map((one) => one.id), { timeout: 15_000 }).toEqual([item]);
    await expect.poll(() => mac.shown(), { timeout: 15_000 }).toEqual([item]);
    expect((await command("run", "bad")).stderr).toBe("");
    await expect.poll(() => started.output()).toContain('notice "Backup failed": queued');
    await expect.poll(() => started.output()).toContain('macOS notification "Tidy drafts needs your approval": posted');
    await writeFile(join(jobs, "ghost.md"), "---\nkind: service\nname: Ghost\nfolder: nowhere\ncommand: \"true\"\n---\n");
    await expect.poll(() => mac.shown(), { timeout: 15_000 }).toEqual(["service-failed:ghost", item]);
    await expect.poll(() => started.output()).toContain('macOS notification "Ghost gave up": posted');
    const posted = ["Tidy drafts needs your approval", "Ghost gave up"];
    expect(await mac.posted()).toEqual(posted);

    const port = await freePort();
    await writeFile(hostFile, JSON.stringify({ ...host, launch: { ...host.launch, argv: [pomade.runtime, `--remote-debugging-port=${port}`, pomade.main] } }));
    expect(await mac.click(item)).toEqual({ app: pomade.runtime });
    await expect.poll(() => started.output(), { timeout: 60_000 }).toMatch(/Pomade: opened \(pid \d+\); waiting until it is ready\n/);
    opened = { pid: Number(/Pomade: opened \(pid (\d+)\)/.exec(started.output())?.[1]), browser: null };
    await expect.poll(() => started.output(), { timeout: 60_000 }).toContain(`notification ${item}: clicked; its run's tab opened\n`);

    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    opened.browser = browser;
    const page = await windowOf(browser);
    await expect(page.locator('[data-testid^="attached-title-"]')).toHaveText("Tidy drafts");
    await expect(page.locator('[data-testid^="attached-status-"]')).toHaveText("Waiting for you");
    await expect(page.locator('[data-testid^="attached-xterm-"]')).toBeVisible();

    // The other notification went too, the items did not, and Pomade's notices are the failure alone.
    await expect.poll(() => mac.shown()).toEqual([]);
    expect((await runs()).needsYou.map((one) => one.id).sort()).toEqual(["run-failed:bad", "service-failed:ghost", item]);
    await page.getByTestId("strip-notices").click();
    const notices = page.getByTestId("notices-panel").locator('[data-testid="notice-row"][data-source="pomade-runner"] [data-testid="notice-row-title"]');
    await expect(notices).toHaveText(["Backup failed"]);
    await shoot(page, "pomade-native-clicked");

    // With Pomade up, another wait is noticed there, and macOS shows nothing.
    await writeFile(join(jobs, "sort.md"), (await readFile(join(jobs, "tidy.md"), "utf8")).replace("Tidy drafts", "Sort drafts").replace("[ask-late]", "[ask]"));
    await expect.poll(async () => (await command("run", "sort")).code).toBe(0);
    await expect(notices.filter({ hasText: "Sort drafts needs your approval" })).toHaveCount(1, { timeout: 20_000 });
    expect(await mac.posted()).toEqual(posted);
  });
});
