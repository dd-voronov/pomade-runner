// Who listens to one of Runner's own events (`hearSubscribers`): the subscriber a new connection
// finds, those that come after, and the two told at the same moment.

import { createFakeHost } from "pomade-kit/fake-host";
import { connect, type HostClient } from "pomade-kit/sdk";
import { describe, expect, it, vi } from "vitest";

import manifest from "../../app/manifest.json" with { type: "json" };
import { hearSubscribers } from "./pomade";
import { RUN_WAITING_EVENT, RUNS_CHANGED_EVENT } from "./runner-api";

const noLog = (line: string): void => {
  throw new Error(`logged: ${line}`);
};

/** A host whose answer to `hasSubscribers` and whose news the test gives by hand. */
function byHand(): { host: HostClient; news: (name: string, subscribed: boolean) => void; answer: (subscribed: boolean) => void; fail: (err: Error) => void } {
  let changed: (name: string, subscribed: boolean) => void = () => undefined;
  let settle: { resolve: (subscribed: boolean) => void; reject: (err: Error) => void } | undefined;
  const events = {
    onSubscribersChange: (callback: typeof changed) => ((changed = callback), () => undefined),
    hasSubscribers: () => new Promise<boolean>((resolve, reject) => (settle = { resolve, reject })),
  };
  return { host: { events } as unknown as HostClient, news: (name, subscribed) => changed(name, subscribed), answer: (subscribed) => settle?.resolve(subscribed), fail: (err) => settle?.reject(err) };
}

describe("hearSubscribers", () => {
  it("hears a subscriber there already, and one that comes back after it left", async () => {
    const fake = createFakeHost({ manifest });
    const leave = fake.subscribeAs("pomade-agents", RUN_WAITING_EVENT);
    const backend = await connect({ transport: fake.createTransport({ surface: "backend" }), keySource: null });
    if (backend.status !== "connected") throw new Error(backend.status);
    const heard = vi.fn();
    await hearSubscribers(backend.host, RUN_WAITING_EVENT, heard, noLog);
    expect(heard).toHaveBeenCalledTimes(1);
    leave();
    fake.subscribeAs("pomade-agents", RUN_WAITING_EVENT);
    await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
  });

  it("hears nothing with no subscriber, nor of another event's", async () => {
    const { host, news, answer } = byHand();
    const heard = vi.fn();
    const asked = hearSubscribers(host, RUN_WAITING_EVENT, heard, noLog);
    news(RUNS_CHANGED_EVENT, true);
    answer(false);
    await asked;
    expect(heard).not.toHaveBeenCalled();
  });

  it("a subscriber that comes or goes while the answer is on its way counts over the answer", async () => {
    const came = byHand();
    const heard = vi.fn();
    const asked = hearSubscribers(came.host, RUN_WAITING_EVENT, heard, noLog);
    came.news(RUN_WAITING_EVENT, true);
    expect(heard).toHaveBeenCalledTimes(1);
    came.answer(true);
    await asked;
    expect(heard).toHaveBeenCalledTimes(1);

    const left = byHand();
    const unheard = vi.fn();
    const askedToo = hearSubscribers(left.host, RUN_WAITING_EVENT, unheard, noLog);
    left.news(RUN_WAITING_EVENT, false);
    left.answer(true);
    await askedToo;
    expect(unheard).not.toHaveBeenCalled();
  });

  it("a Pomade that cannot answer is logged; a later subscriber is still heard", async () => {
    const { host, news, fail } = byHand();
    const heard = vi.fn();
    const lines: string[] = [];
    const asked = hearSubscribers(host, RUN_WAITING_EVENT, heard, (line) => lines.push(line));
    fail(new Error("closed"));
    await asked;
    expect(lines).toEqual(["cannot ask who listens to run.waiting: Error: closed"]);
    news(RUN_WAITING_EVENT, true);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
