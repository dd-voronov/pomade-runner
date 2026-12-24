// The stand-in for the notification helper (`fixtures/fake-notifier.mjs`) in a test's user data: what
// macOS would have been asked, shown and cleared, and the person's part — the permission, a click.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { NOTIFIER_ENV } from "../../src/integrations/notifier";
import { callScheduler } from "../../src/scheduler/control/client";
import type { ClickTaken } from "../../src/scheduler/control/protocol";
import { REPO } from "./env";

/** `refuse`: allowed, but macOS refuses each notification. */
export type FakePermission = "allowed" | "denied" | "not-asked" | "refuse";

export interface FakeNotifier {
  /** What makes a scheduler start the stand-in. */
  env: Record<string, string>;
  /** The person's answer to macOS, or their switch in System Settings. */
  permission(value: FakePermission): Promise<void>;
  /** Every notification posted, in order, by its title. */
  posted(): Promise<string[]>;
  /** The items whose notifications are shown now. */
  shown(): Promise<string[]>;
  /** How often macOS asked the person for the permission. */
  asked(): Promise<number>;
  /** The person clicks an item's notification: what the helper then does. */
  click(item: string): Promise<ClickTaken>;
}

export async function fakeNotifier(userData: string, socketPath: string, first: FakePermission): Promise<FakeNotifier> {
  const dir = join(userData, "fake-notifier");
  await mkdir(dir, { recursive: true });
  const permission = async (value: FakePermission): Promise<void> => {
    await writeFile(join(dir, "permission.tmp"), value);
    await rename(join(dir, "permission.tmp"), join(dir, "permission"));
  };
  await permission(first);
  const shown = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(dir, "shown.json"), "utf8").catch(() => "{}")) as Record<string, unknown>;
  const log = async (): Promise<{ did: string; title?: string }[]> =>
    (await readFile(join(dir, "log.jsonl"), "utf8").catch(() => ""))
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as { did: string; title?: string });
  return {
    env: { [NOTIFIER_ENV]: join(REPO, "e2e/fixtures/fake-notifier.mjs") },
    permission,
    posted: async () => (await log()).filter((entry) => entry.did === "posted").map((entry) => entry.title ?? ""),
    shown: async () => Object.keys(await shown()).sort(),
    asked: async () => (await log()).filter((entry) => entry.did === "asked").length,
    async click(item) {
      // macOS takes a clicked notification off the screen itself.
      const { [item]: _, ...others } = await shown();
      await writeFile(join(dir, "shown.json"), JSON.stringify(others));
      const answer = await callScheduler(socketPath, "notificationClicked", { item });
      if (answer.status !== "ok") throw new Error(`click: ${answer.status}`);
      return answer.value;
    },
  };
}
