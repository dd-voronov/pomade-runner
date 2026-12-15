import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkRunningPomade, minimumPomade, olderThan } from "./running-pomade";

describe("olderThan", () => {
  it("compares x.y.z; a pre-release counts below its release; anything else is not compared", () => {
    expect(olderThan("0.3.8", "0.3.9")).toBe(true);
    expect(olderThan("0.3.9", "0.3.9")).toBe(false);
    expect(olderThan("0.3.10", "0.3.9")).toBe(false);
    expect(olderThan("0.4.0", "0.3.9")).toBe(false);
    expect(olderThan("0.3.9-rc.1", "0.3.9")).toBe(true);
    expect(olderThan("dev", "0.3.9")).toBeNull();
  });
});

describe("minimumPomade", () => {
  it("reads engines.pomade's >= version", () => {
    expect(minimumPomade({ engines: { pomade: ">=0.3.9" } })).toBe("0.3.9");
    expect(minimumPomade({ engines: { node: ">=22" } })).toBeNull();
    expect(minimumPomade({ engines: { pomade: "^0.3.9" } })).toBeNull();
  });
});

describe("checkRunningPomade", () => {
  let dir: string;
  let server: Server | null;

  /** A Pomade on `<userData>/run/pomade.sock` that welcomes every hello as `version`. */
  async function pomade(version: string): Promise<void> {
    await mkdir(join(dir, "run"), { recursive: true });
    server = createServer((socket) => {
      socket.once("data", () => {
        const welcome = { channel: "pomade", type: "welcome", hostApi: 0, pomadeVersion: version, appId: "pomade-runner", surface: "command", route: "", project: { id: "__workspace__", kind: "workspace", name: "Workspace", root: "" }, theme: "light" };
        socket.write(`${JSON.stringify(welcome)}\n`);
      });
    });
    const listening = server;
    await new Promise<void>((resolve) => listening.listen(join(dir, "run", "pomade.sock"), resolve));
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pr-pomade-"));
    server = null;
    await mkdir(join(dir, "app-keys"));
    await writeFile(join(dir, "app-keys", "pomade-runner"), "key");
  });

  afterEach(async () => {
    const open = server;
    if (open !== null) await new Promise((resolve) => open.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  it("refuses a running Pomade older than the minimum, with what to do", async () => {
    await pomade("0.3.8");
    expect(await checkRunningPomade(dir, "pomade-runner", "0.3.9")).toEqual({
      ok: false,
      message: "Pomade 0.3.8 is running; this Runner needs Pomade 0.3.9 or later. Quit and reopen Pomade, then install again.",
    });
  });

  it("lets a new enough Pomade, a Pomade not running, and a first install (no key) through", async () => {
    await pomade("0.3.9");
    expect(await checkRunningPomade(dir, "pomade-runner", "0.3.9")).toEqual({ ok: true, note: null });
    const open = server;
    if (open !== null) await new Promise((resolve) => open.close(resolve));
    server = null;
    expect(await checkRunningPomade(dir, "pomade-runner", "0.3.9")).toEqual({ ok: true, note: null });
    await rm(join(dir, "app-keys", "pomade-runner"));
    await pomade("0.3.8");
    expect(await checkRunningPomade(dir, "pomade-runner", "0.3.9")).toEqual({ ok: true, note: null });
  });
});
