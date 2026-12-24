#!/usr/bin/env node
// A stand-in for Runner's notification helper (`notifier/`), started in its place through
// `POMADE_RUNNER_NOTIFIER` with the scheduler's control socket as its argument. It speaks to the
// scheduler as the helper does, and in place of macOS it keeps files in `<user data>/fake-notifier/`:
// `permission` (`allowed` · `denied` · `not-asked`, the test's to write; `refuse` makes macOS refuse
// what is posted), `shown.json` (the notifications shown: item → title and body) and `log.jsonl`
// (what it did: `asked`, `posted`, `removed`). Asked for the permission it waits, as the helper does
// at macOS's question, until the test answers by writing the file. Nothing reaches the screen.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";

const socket = process.argv[2];
const dir = join(dirname(socket), "../../fake-notifier");
const file = (name) => join(dir, name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const permission = () => readFileSync(file("permission"), "utf8").trim();
const shown = () => (existsSync(file("shown.json")) ? JSON.parse(readFileSync(file("shown.json"), "utf8")) : {});
const log = (entry) => appendFileSync(file("log.jsonl"), `${JSON.stringify(entry)}\n`);
const show = (items) => {
  writeFileSync(file("shown.json.tmp"), JSON.stringify(items));
  renameSync(file("shown.json.tmp"), file("shown.json"));
};

function ask(method, params) {
  return new Promise((resolve, reject) => {
    const connection = createConnection(socket);
    let text = "";
    connection.once("error", reject);
    connection.once("close", () => reject(new Error("no answer")));
    connection.once("connect", () => connection.write(`${JSON.stringify({ protocol: 1, id: "n", method, params })}\n`));
    connection.setEncoding("utf8").on("data", (chunk) => {
      text += chunk;
      if (!text.includes("\n")) return;
      const answer = JSON.parse(text);
      connection.destroy();
      if (answer.ok) resolve(answer.value);
      else reject(new Error(answer.error.message));
    });
  });
}

/** One at a time, as macOS runs one instance of the helper; one waiting for the permission holds
 *  another lock, so the reports go on beside it. */
async function locked(name, work) {
  for (;;) {
    try {
      mkdirSync(file(name));
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      await sleep(20);
    }
  }
  try {
    return await work();
  } finally {
    rmdirSync(file(name));
  }
}

async function report() {
  let posted = [];
  let failed = [];
  for (;;) {
    const state = permission();
    const orders = await ask("notifier", { permission: state === "refuse" ? "allowed" : state, shown: Object.keys(shown()), posted, failed });
    if (orders.remove.length > 0) {
      show(Object.fromEntries(Object.entries(shown()).filter(([item]) => !orders.remove.includes(item))));
      log({ did: "removed", items: orders.remove });
    }
    if (orders.post.length === 0) return orders.ask;
    posted = [];
    failed = [];
    for (const { item, key, title, body } of orders.post) {
      if (state === "refuse") {
        failed.push({ item, key, error: "macOS refused it" });
        continue;
      }
      show({ ...shown(), [item]: { title, body } });
      log({ did: "posted", item, title });
      posted.push({ item, key });
    }
  }
}

if ((await locked("reporting", report)) && !existsSync(file("asking"))) {
  mkdirSync(file("asking"));
  log({ did: "asked" });
  // The person's answer; the test's folder gone ends the wait.
  while (existsSync(file("permission")) && permission() === "not-asked") await sleep(50);
  if (existsSync(file("permission"))) {
    rmdirSync(file("asking"));
    await locked("reporting", report);
  }
}
