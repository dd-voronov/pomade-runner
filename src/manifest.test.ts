import { parseManifest } from "pomade-kit/protocol";
import { describe, expect, it } from "vitest";

import manifest from "../app/manifest.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { APP_ID, STRIP_ICON } from "./app";
import type { HostClient } from "pomade-kit/sdk";

import { offerRunner, type RunnerOffer } from "./integrations/pomade";
import { NEW_JOB_PAGE, OUTPUT_TAB_KIND, parseRoute, QUICK_ACTION_JOBS_METHOD, QUICK_ACTION_RUN_METHOD } from "./integrations/runner-api";

describe("manifest.json", () => {
  it("is a valid Pomade manifest", () => {
    const result = parseManifest(manifest);
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("declares what Runner is hosted as", () => {
    const result = parseManifest(manifest);
    if (!result.ok) throw new Error(result.message);
    const { id, name, strip, tabKinds, backend, commands } = result.manifest;
    expect({ id, name }).toEqual({ id: "pomade-runner", name: "Runner" });
    expect(strip).toEqual([expect.objectContaining({ id: STRIP_ICON, title: "Runner", action: "panel" })]);
    expect(tabKinds).toEqual({ [OUTPUT_TAB_KIND]: { title: "Output", icon: "output.svg" } });
    expect(backend).toMatchObject({ entry: "backend/scheduler.mjs", mode: "always-on", restartOnUpdate: true });
    expect(commands).toEqual([expect.objectContaining({ name: APP_ID, entry: "cli/pomade-runner.mjs" })]);
  });

  it("names the pages of its tab, each a view of its own, and the quick action Run a job", () => {
    const result = parseManifest(manifest);
    if (!result.ok) throw new Error(result.message);
    const { tabViews = [], quickActions } = result.manifest;
    expect(tabViews.map(({ title, route }) => ({ title, view: parseRoute(route).view }))).toEqual([
      { title: "Jobs", view: "jobs" },
      { title: "History", view: "history" },
      { title: "Services", view: "services" },
      { title: "New job", view: "new" },
    ]);
    expect(tabViews.at(-1)?.route).toBe(NEW_JOB_PAGE);
    // None has a tab of its own.
    expect(tabViews.filter((view) => view.tab !== undefined)).toEqual([]);
    expect(quickActions).toEqual([{ id: "run-job", title: "Run a job", action: "run", method: QUICK_ACTION_RUN_METHOD, detail: { title: "Job", choices: QUICK_ACTION_JOBS_METHOD } }]);
  });

  it("carries the package's version", () => {
    expect(manifest.version).toBe(pkg.version);
  });

  it("lists in its api every method the scheduler serves, so Pomade lets the frames call each", async () => {
    let served: string[] = [];
    const logged: string[] = [];
    // A host that records what is served, accepts every subscription and publish, has no projects
    // and names its start.
    const host = {
      info: () => Promise.resolve({ pomadeVersion: "0.3.9", startId: "start-1" }),
      project: { list: () => Promise.resolve({ workspace: null, groups: [], projects: [] }) },
      api: {
        serve: (handlers: Record<string, unknown>) => {
          served = Object.keys(handlers);
          return Promise.resolve();
        },
      },
      events: { subscribe: () => Promise.resolve({ close: () => Promise.resolve() }), publish: () => Promise.resolve() },
    } as unknown as HostClient;
    const offer = new Proxy({ log: (line: string) => logged.push(line) }, { get: (target, key) => (key in target ? target[key as "log"] : () => undefined) }) as unknown as RunnerOffer;
    await offerRunner(host, offer);
    expect(logged).toEqual([]);
    expect(served.length).toBeGreaterThan(0);
    const result = parseManifest(manifest);
    if (!result.ok) throw new Error(result.message);
    expect(served.filter((method) => !(result.manifest.api ?? []).includes(method))).toEqual([]);
  });
});
