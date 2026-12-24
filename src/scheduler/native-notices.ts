// macOS notifications for Needs-you items while Pomade is closed (docs/modules/scheduler-notifications.md
// "While Pomade is closed"). What is posted and removed is decided here; the notification helper
// (`src/integrations/notifier.ts`) carries it out: woken, it reports the permission and what is shown,
// and gets its orders in the answer (the control protocol's `notifier`).
//
// - A notice about a Needs-you item goes into Pomade's queue first, with a key, and is **due** here
//   while the item is open and Pomade is closed. Once the helper says macOS took it, it is taken back
//   from the queue: whatever goes wrong before — no helper, a refused permission, a question nobody
//   answers — leaves it in the queue, so nothing is lost and nothing is shown twice.
// - A notification goes when its item is resolved, and all of them once Pomade is up.
// - The helper waits for the permission as long as the person takes; the scheduler waits for nothing.
//   When it asks again, the orders are what holds then.
//
// What is shown, what is due and the permission last heard are in `notifications.json` in Runner's state
// folder: a restarted scheduler still removes what an earlier one posted.

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { NoticeParams } from "pomade-kit/protocol";

import type { Notifier } from "../integrations/notifier";
import { notificationsRecordPath, type StateFolder } from "../locations";
import type { NotifierOrders, NotifierReport } from "./control/protocol";
import type { NotificationState } from "./environment";
import type { Log } from "./log";

/** How long Settings waits for the helper's first report of the permission. */
export const PERMISSION_WAIT_MS = 3000;

/** How soon after a report Settings does not ask the helper again. */
const REPORT_FRESH_MS = 2000;

/** A notice due as a notification. */
interface Due {
  item: string;
  /** The notice's key in Pomade's queue. */
  key: string;
  title: string;
  body: string;
}

interface Kept {
  permission: NotifierReport["permission"] | null;
  due: Due[];
  shown: string[];
}

export interface NativeNoticesOptions {
  state: StateFolder;
  log: Log;
  /** The helper; `null`: this scheduler posts no notification. */
  notifier: Notifier | null;
  /** The ids of the Needs-you items open now. */
  open(): ReadonlySet<string>;
  /** Whether Pomade is closed now, asked afresh: not a link that dropped for a moment. */
  closed(): Promise<boolean>;
  /** Take a notice back from Pomade's queue. */
  withdraw(key: string): Promise<void>;
  /** The permission is another than last heard. */
  onPermission(): void;
}

export interface NativeNotices {
  load(): Promise<void>;
  /** The notice as it is posted for item `item`: with a key of its own, so it can be taken back. */
  keyed(notice: NoticeParams, item: string): NoticeParams;
  /** A keyed notice went into Pomade's queue: it is due as a notification. */
  queued(notice: NoticeParams, item: string): void;
  /** Follow Pomade and the items, on every tick once the items are known: wake the helper when there
   *  is something to post or remove that it was not woken for yet. */
  follow(pomade: "up" | "closed" | "unsure"): void;
  /** The helper reported: its orders. */
  report(report: NotifierReport): Promise<NotifierOrders>;
  /** The person clicked an item's notification: macOS took it away. */
  clicked(item: string): void;
  /** The permission, for Settings: as last heard, the helper asked again meanwhile; the first time,
   *  once it says. */
  permission(): Promise<NotificationState>;
  close(): Promise<void>;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const isText = (value: unknown): value is string => typeof value === "string";

function parseKept(text: string): Kept {
  const data = JSON.parse(text) as Partial<Record<keyof Kept, unknown>> | null;
  const { permission, due, shown } = data ?? {};
  return {
    permission: permission === "allowed" || permission === "denied" || permission === "not-asked" ? permission : null,
    due: Array.isArray(due) ? (due as Partial<Due>[]).filter((one): one is Due => isText(one.item) && isText(one.key) && isText(one.title) && isText(one.body)).map(({ item, key, title, body }) => ({ item, key, title, body })) : [],
    shown: Array.isArray(shown) ? shown.filter(isText) : [],
  };
}

export function nativeNotices(options: NativeNoticesOptions): NativeNotices {
  const { log, notifier } = options;
  const file = notificationsRecordPath(options.state);
  let permission: Kept["permission"] = null;
  /** By item: an item noticed again replaces what was due for it. */
  let due = new Map<string, Due>();
  let shown = new Set<string>();
  /** Where Pomade stands, once the items are known; `null` before. */
  let pomade: "up" | "closed" | "unsure" | null = null;
  /** What the helper was last woken for. */
  let wokenFor = "";
  let reportedAt = Number.NEGATIVE_INFINITY;
  const heard = new Set<() => void>();

  let saved = "";
  let writing: Promise<void> = Promise.resolve();
  const save = (): void => {
    const data = `${JSON.stringify({ permission, due: [...due.values()], shown: [...shown] } satisfies Kept, null, 2)}\n`;
    if (data === saved) return;
    saved = data;
    writing = writing
      .then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, data);
        await rename(`${file}.tmp`, file);
      })
      .catch((err: unknown) => log(`macOS notifications: cannot write ${file}: ${errorText(err)}`));
  };

  const wake = (): Promise<void> => (notifier === null ? Promise.resolve() : notifier.wake().catch((err: unknown) => log(`macOS notifications: cannot start the helper — ${errorText(err)}`)));

  const withdraw = (key: string, title: string): Promise<void> =>
    options.withdraw(key).catch((err: unknown) => log(`notice "${title}": cannot take it back from Pomade's queue — ${errorText(err)}`));

  /** Drop what no longer holds, and what is shown and must go. */
  const settle = (): string[] => {
    if (pomade === null) return [];
    if (pomade === "up") {
      // Pomade shows what waits in its queue.
      due = new Map();
      return [...shown];
    }
    const open = options.open();
    for (const item of [...due.keys()]) if (!open.has(item)) due.delete(item);
    return [...shown].filter((item) => !open.has(item));
  };

  return {
    async load() {
      try {
        const kept = parseKept(await readFile(file, "utf8"));
        permission = kept.permission;
        due = new Map(kept.due.map((one) => [one.item, one]));
        shown = new Set(kept.shown);
      } catch {
        // None yet, or unreadable: nothing is due and nothing known to be shown.
      }
    },

    // The key is new for each notice: Pomade ignores a second post of a key with the same words, and
    // an item noticed again is news.
    keyed: (notice, item) => (notifier === null ? notice : { ...notice, key: `${item.slice(0, 160)}#${randomBytes(8).toString("hex")}` }),

    queued(notice, item) {
      if (notifier === null || notice.key === undefined) return;
      const before = due.get(item);
      if (before !== undefined) void withdraw(before.key, before.title);
      due.set(item, { item, key: notice.key, title: notice.title, body: notice.body ?? "" });
      save();
    },

    follow(now) {
      if (notifier === null) return;
      pomade = now;
      const remove = settle();
      save();
      const post = pomade === "closed" ? [...due.values()].map((one) => one.key) : [];
      const work = post.length === 0 && remove.length === 0 ? "" : JSON.stringify([post, remove]);
      if (work === wokenFor) return;
      wokenFor = work;
      if (work !== "") void wake();
    },

    async report(report) {
      const notRunning = await options.closed();
      for (const { item, key } of report.posted) {
        shown.add(item);
        const one = due.get(item);
        // Noticed again since: the newer one is still due.
        if (one?.key === key) due.delete(item);
        // Told also to a scheduler that just started and knows no more yet. Pomade came up meanwhile:
        // it shows the queued one, and the notification goes.
        if (notRunning) {
          log(`macOS notification "${one?.title ?? item}": posted`);
          await withdraw(key, one?.title ?? item);
        }
      }
      for (const { item, key, error } of report.failed) {
        const one = due.get(item);
        if (one?.key !== key) continue;
        due.delete(item);
        log(`macOS notification "${one.title}": not posted — ${error}; it waits for Pomade's next launch`);
      }
      for (const item of report.shown) shown.add(item);
      const remove = settle();
      for (const item of remove) shown.delete(item);
      if (remove.length > 0) log(`macOS notifications: removed ${remove.join(", ")}`);
      const changed = report.permission !== permission;
      permission = report.permission;
      reportedAt = performance.now();
      save();
      if (changed) {
        log(`macOS notifications: ${permission}`);
        options.onPermission();
      }
      for (const done of [...heard]) done();
      const wanted = pomade === "closed" && notRunning ? [...due.values()] : [];
      return { ask: permission === "not-asked" && wanted.length > 0, post: permission === "allowed" ? wanted : [], remove };
    },

    clicked(item) {
      if (shown.delete(item)) save();
    },

    async permission() {
      if (notifier === null) return "unavailable";
      if (performance.now() - reportedAt < REPORT_FRESH_MS) return permission ?? "unavailable";
      const first = permission === null;
      const said = new Promise<void>((resolve) => {
        const done = (): void => {
          clearTimeout(timer);
          heard.delete(done);
          resolve();
        };
        const timer = setTimeout(done, PERMISSION_WAIT_MS);
        timer.unref();
        heard.add(done);
      });
      const woken = wake();
      if (first) await Promise.all([woken, said]);
      return permission ?? "unavailable";
    },

    close: () => writing,
  };
}
