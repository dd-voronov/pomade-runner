// The real helper is out of reach of anything but an installed Runner's scheduler: the guard here, the
// helper's own refusal of any other place — its check compiled alone, never the helper — and the build's
// bundle, which macOS does not take for an app. And the stable copy: made once, made anew when the
// build's differs, removed.

import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { stateFolderOf } from "../locations";
import { CONTROL_PROTOCOL } from "../scheduler/control/protocol";
import { NOTIFIER_ENV, notifierFor, realNotifierRefusal } from "./notifier";
import { NOTIFIER_APP, placeNotifier, removeNotifier } from "./notifier-place";

const HOME = "/Users/me";
const keyFile = (userData: string): string => `${userData}/app-keys/pomade-runner`;
const installed = { env: { POMADE_APP_KEY_FILE: keyFile(`${HOME}/Library/Application Support/Pomade`) }, ppid: 1, accountHome: HOME };
const NOTIFIER_SOURCES = resolve(import.meta.dirname, "../../notifier");

describe("who reaches the real helper", () => {
  it("an installed Runner's scheduler, stable or dev, started by launchd", () => {
    expect(realNotifierRefusal(installed)).toBeNull();
    expect(realNotifierRefusal({ ...installed, env: { POMADE_APP_KEY_FILE: keyFile(`${HOME}/Library/Application Support/pomade-dev`) } })).toBeNull();
    // The Mac's disk does not tell cases apart, and Electron names the folder in lower case.
    expect(realNotifierRefusal({ ...installed, env: { POMADE_APP_KEY_FILE: keyFile(`${HOME}/Library/Application Support/pomade`) } })).toBeNull();
  });

  it("no other: a test run, another parent, or user data that is not an installed Pomade's", () => {
    expect(realNotifierRefusal({ ...installed, env: { ...installed.env, NODE_ENV: "test" } })).toBe("a test run");
    expect(realNotifierRefusal({ ...installed, ppid: 4242 })).toContain("not started by launchd");
    for (const userData of ["/private/tmp/pr-1/ud", `${HOME}/Library/Application Support/Pomade/old`, `${HOME}/Library/Application Support/pomade-test`, "/Users/other/Library/Application Support/Pomade"])
      expect(realNotifierRefusal({ ...installed, env: { POMADE_APP_KEY_FILE: keyFile(userData) } })).toContain("not an installed Pomade's");
    expect(realNotifierRefusal({ ...installed, env: {} })).toContain("not an installed Pomade's");
  });

  it("a scheduler with a test's folders that sets nothing gets no helper, even as launchd's child; a stand-in is started instead of the real one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pr-"));
    try {
      const lines: string[] = [];
      const base = { source: "/nowhere", state: stateFolderOf(join(dir, "ud")), socketPath: join(dir, "s.sock"), log: (line: string) => lines.push(line), ppid: 1, accountHome: userInfo().homedir };
      expect(notifierFor({ ...base, env: { POMADE_APP_KEY_FILE: keyFile(join(dir, "ud")) } })).toBeNull();
      expect(lines).toEqual(["macOS notifications: off — its user data is not an installed Pomade's"]);
      const standIn = join(dir, "stand-in");
      await writeFile(standIn, `#!/bin/sh\necho "$1" > "${dir}/started"\n`);
      await chmod(standIn, 0o755);
      await notifierFor({ ...base, env: { [NOTIFIER_ENV]: standIn, POMADE_APP_KEY_FILE: keyFile(join(dir, "ud")) } })?.wake();
      await expect.poll(() => readFile(join(dir, "started"), "utf8").catch(() => "")).toBe(`${join(dir, "s.sock")}\n`);
      expect(existsSync(join(dir, "ud"))).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("the helper itself runs from an installed Runner's state folder only, before it touches notifications", async () => {
    const main = await readFile(join(NOTIFIER_SOURCES, "main.swift"), "utf8");
    const firstCode = main.split("\n").filter((line) => line !== "" && !line.startsWith("//") && !line.startsWith("import "));
    expect(firstCode[0]).toBe("guard isInstalledCopy(Bundle.main.bundlePath, home: accountHome()) else {");
    expect(firstCode[2]).toBe("  exit(78)");
    // The check alone, as a program that prints its answers: the helper is not started.
    const dir = await mkdtemp(join(tmpdir(), "pr-"));
    try {
      await writeFile(join(dir, "main.swift"), "for path in CommandLine.arguments.dropFirst(2) { print(isInstalledCopy(path, home: CommandLine.arguments[1])) }\n");
      execFileSync("/usr/bin/xcrun", ["swiftc", "-o", join(dir, "check"), join(dir, "main.swift"), join(NOTIFIER_SOURCES, "place.swift")]);
      const answers = (home: string, ...paths: string[]): string[] => execFileSync(join(dir, "check"), [home, ...paths], { encoding: "utf8" }).trim().split("\n");
      const own = (name: string): string => `${HOME}/Library/Application Support/${name}/app-state/pomade-runner/Runner.app`;
      expect(answers(HOME, own("Pomade"), own("pomade"), own("pomade-dev"))).toEqual(["true", "true", "true"]);
      expect(answers(HOME, own("pomade-test"), "/tmp/pr-1/ud/app-state/pomade-runner/Runner.app", "/Users/me/pomade-runner/dist/notifier", `${own("Pomade")}/x`)).toEqual(["false", "false", "false", "false"]);
      expect(answers("", "/Library/Application Support/Pomade/app-state/pomade-runner/Runner.app")).toEqual(["false"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("the helper speaks the scheduler's control protocol", async () => {
    expect(await readFile(join(NOTIFIER_SOURCES, "control.swift"), "utf8")).toContain(`let controlProtocol = ${CONTROL_PROTOCOL}\n`);
  });
});

describe("the helper's stable copy", () => {
  let dir: string;
  let source: string;
  let state: string;

  /** A bundle like the build's, whose program is a script: nothing here is the helper. */
  async function writeSource(text: string): Promise<void> {
    await mkdir(join(source, "Contents/MacOS"), { recursive: true });
    await writeFile(join(source, "Contents/Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.stand-in</string><key>CFBundleExecutable</key><string>Runner</string></dict></plist>');
    await writeFile(join(source, "Contents/MacOS/Runner"), text);
    await chmod(join(source, "Contents/MacOS/Runner"), 0o755);
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pr-"));
    source = join(dir, "build/notifier");
    state = join(dir, "state");
    await writeSource("#!/bin/sh\necho one\n");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("is made once, stays as it is while the build's is the same, and is made anew when it differs", async () => {
    const app = join(state, NOTIFIER_APP);
    const program = join(app, "Contents/MacOS/Runner");
    expect(await placeNotifier(source, state)).toEqual({ app, placed: true });
    expect((await stat(program)).mode & 0o111).toBe(0o111);
    // The unsigned bundle was signed on the way.
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", app], { stdio: "ignore" });
    const { ino } = await stat(program);
    expect(await placeNotifier(source, state)).toEqual({ app, placed: false });
    expect((await stat(program)).ino).toBe(ino);
    await writeSource("#!/bin/sh\necho two\n");
    expect(await placeNotifier(source, state)).toEqual({ app, placed: true });
    expect(await readFile(program, "utf8")).toContain("echo two");
    await rm(app, { recursive: true });
    expect((await placeNotifier(source, state)).placed).toBe(true);
  });

  it("is removed, with its record; none there is no error", async () => {
    await placeNotifier(source, state);
    await writeFile(join(state, "skill.json"), "{}");
    expect(await removeNotifier(state)).toBe(join(state, NOTIFIER_APP));
    expect(existsSync(join(state, NOTIFIER_APP))).toBe(false);
    expect(existsSync(join(state, "notifier.json"))).toBe(false);
    expect(existsSync(join(state, "skill.json"))).toBe(true);
    expect(await removeNotifier(state)).toBeNull();
  });
});
