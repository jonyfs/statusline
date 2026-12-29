import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { test } from "../test-harness.js";
import { createBarHost, nodeBinary } from "../../src/barHost.js";
import { statuslineExtension } from "../../src/omp/extension.js";

// specs/084-omp. The widget's life inside a host that stays open: one render at
// a time, a deadline, and nothing from one session drawn in the next.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await sleep(5);
  }
  assert.fail(`never happened: ${what}`);
};

/** A renderer that answers when the test says so. */
function fakeSpawn() {
  const children = [];
  const spawnChild = (command, args, options) => {
    const child = new EventEmitter();
    child.command = command;
    child.args = args;
    child.options = options;
    child.killed = false;
    child.stdout = new EventEmitter();
    child.stdout.setEncoding = () => {};
    child.stdin = new EventEmitter();
    child.stdin.end = (text) => (child.payload = JSON.parse(text));
    child.kill = () => (child.killed = true);
    child.answer = (text, code = 0) => {
      child.stdout.emit("data", text);
      child.emit("close", code);
    };
    children.push(child);
    return child;
  };
  return { children, spawnChild };
}

const FAST = { debounceMs: 5, deadlineMs: 60, clockMs: 60_000, node: "/bin/node" };

function hostOn(over = {}) {
  const fake = fakeSpawn();
  const drawn = [];
  const state = { key: "a" };
  const host = createBarHost({
    payload: () => ({ cwd: "/", session: state.key }),
    key: () => state.key,
    columns: () => 80,
    draw: (text) => drawn.push(text),
    spawnChild: fake.spawnChild,
    ...FAST,
    ...over,
  });
  return { ...fake, drawn, state, host };
}

await test("bar host: a burst is one render, and what arrives during a render gives one more", async () => {
  const h = hostOn();
  h.host.start();
  for (let i = 0; i < 5; i++) h.host.refresh();
  await until("first render", () => h.children.length === 1);
  h.host.refresh();
  h.host.refresh();
  await sleep(25);
  assert.equal(h.children.length, 1, "one at a time");
  h.children[0].answer("one\n");
  await until("second render", () => h.children.length === 2);
  h.children[1].answer("two\n");
  await sleep(25);
  assert.equal(h.children.length, 2);
  assert.deepEqual(h.drawn, ["one", "two"]);
  assert.equal(h.children[0].options.env.COLUMNS, "80");
  h.host.stop();
});

await test("bar host: a render past its deadline is killed, the last bar stays, and the next one runs", async () => {
  const h = hostOn();
  h.host.start();
  await until("render", () => h.children.length === 1);
  h.children[0].answer("good");
  h.host.refresh();
  await until("slow render", () => h.children.length === 2);
  await until("the kill", () => h.children[1].killed);
  h.children[1].answer("late");
  h.host.refresh();
  await until("a third render", () => h.children.length === 3);
  h.children[2].answer("broken", 1);
  assert.deepEqual(h.drawn, ["good"], "late and failed output is not drawn");
  h.host.stop();
});

await test("bar host: a session change clears the bar and drops the render under way", async () => {
  const h = hostOn();
  h.host.start();
  await until("render", () => h.children.length === 1);
  h.children[0].answer("session a");
  h.host.refresh();
  await until("second render", () => h.children.length === 2);
  h.state.key = "b";
  h.host.refresh();
  assert.equal(h.drawn.at(-1), null, "the old rows go at once");
  assert.equal(h.children[1].killed, true);
  h.children[1].answer("session a again");
  await until("render for b", () => h.children.length === 3);
  assert.equal(h.children[2].payload.session, "b");
  h.children[2].answer("session b");
  assert.deepEqual(h.drawn, ["session a", null, "session b"]);
  h.host.stop();
});

await test("bar host: a session that changed with no event is noticed when the render answers", async () => {
  const h = hostOn();
  h.host.start();
  await until("render", () => h.children.length === 1);
  h.state.key = "b";
  h.children[0].answer("session a");
  assert.equal(h.drawn.includes("session a"), false);
  await until("render for b", () => h.children.length === 2);
  assert.equal(h.children[1].payload.session, "b");
  h.host.stop();
});

await test("bar host: stop kills the child and its timers, clears the bar, and refresh cannot wake it", async () => {
  const h = hostOn({ clockMs: 10 });
  h.host.start();
  await until("render", () => h.children.length === 1);
  h.host.refresh();
  h.host.stop();
  assert.equal(h.children[0].killed, true);
  assert.equal(h.drawn.at(-1), null);
  h.children[0].answer("late");
  h.host.refresh();
  await sleep(60);
  assert.equal(h.children.length, 1);
  assert.deepEqual(h.drawn, [null]);
  h.host.start();
  await until("a restart renders", () => h.children.length === 2);
  h.host.stop();
});

await test("bar host: a renderer that cannot start does not wedge the next render", async () => {
  let calls = 0;
  const h = hostOn({
    spawnChild: () => {
      calls++;
      throw new Error("ENOENT");
    },
  });
  h.host.start();
  await until("first try", () => calls === 1);
  h.host.refresh();
  await until("second try", () => calls === 2);
  h.host.stop();
});

await test("the renderer's node is an absolute path, never one the project folder supplies", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "statusline-084-node-"));
  const name = process.platform === "win32" ? "node.EXE" : "node";
  writeFileSync(path.join(dir, name), "");
  chmodSync(path.join(dir, name), 0o755);
  const PATH = [".", "bin", "", dir].join(path.delimiter);
  assert.equal(nodeBinary({ PATH }), path.join(dir, name));
  assert.equal(nodeBinary({ PATH: "." }), null);
  assert.equal(nodeBinary({ PATH, CLAUDE_STATUSLINE_NODE: "/opt/node" }), "/opt/node");
});

// The omp extension over a fake omp -------------------------------------------

function fakeOmp({ hasUI = true } = {}) {
  const fake = fakeSpawn();
  const handlers = new Map();
  const widgets = [];
  const session = { id: "s1" };
  const ctx = {
    hasUI,
    cwd: "/",
    model: { id: "m", name: "m" },
    getContextUsage: () => undefined,
    sessionManager: { getSessionId: () => session.id, getUsageStatistics: () => ({ cost: 0 }) },
    ui: { setWidget: (key, rows, options) => widgets.push({ key, rows, options }) },
  };
  statuslineExtension({ on: (type, fn) => handlers.set(type, fn), getThinkingLevel: () => "off" }, { ...FAST, spawnChild: fake.spawnChild });
  const emit = (type, event = {}) => handlers.get(type)?.({ type, ...event }, ctx);
  return { ...fake, handlers, widgets, session, ctx, emit };
}

await test("omp extension: the bar goes under the editor, one row per line", async () => {
  const o = fakeOmp();
  await o.emit("session_start");
  await until("render", () => o.children.length === 1);
  o.children[0].answer("row 1\nrow 2\n");
  assert.deepEqual(o.widgets.at(-1), { key: "statusline-plugin", rows: ["row 1", "row 2"], options: { placement: "belowEditor" } });
  await o.emit("session_shutdown");
});

await test("omp extension: a session with no UI starts no process and draws nothing", async () => {
  const o = fakeOmp({ hasUI: false });
  for (const type of ["session_start", "agent_start", "turn_end", "session_shutdown"]) await o.emit(type);
  await sleep(40);
  assert.equal(o.children.length, 0);
  assert.equal(o.widgets.length, 0);
});

await test("omp extension: shutdown during a render cancels it, and a late event does not bring the bar back", async () => {
  const o = fakeOmp();
  await o.emit("session_start");
  await until("render", () => o.children.length === 1);
  const listeners = process.stdout.listenerCount("resize");
  await o.emit("session_shutdown");
  assert.equal(process.stdout.listenerCount("resize"), listeners - 1);
  assert.equal(o.children[0].killed, true);
  o.children[0].answer("late");
  await o.emit("agent_end");
  await sleep(40);
  assert.equal(o.children.length, 1);
  assert.equal(o.widgets.some((w) => w.rows), false);
  await o.emit("session_start");
  await until("a new session draws again", () => o.children.length === 2);
  await o.emit("session_shutdown");
});

await test("omp extension: a new session starts its own clock and is not working", async () => {
  const o = fakeOmp();
  await o.emit("session_start");
  await o.emit("agent_start");
  await until("render", () => o.children.length === 1);
  assert.equal(o.children[0].payload.omp.activity.working, true);
  o.children[0].answer("s1");
  await sleep(60);
  o.session.id = "s2";
  await o.emit("session_switch", { reason: "new" });
  assert.equal(o.widgets.at(-1).rows, undefined, "the rows of s1 are gone");
  await until("render for s2", () => o.children.length === 2);
  const { payload } = o.children[1];
  assert.equal(payload.session_id, "omp-s2");
  assert.equal(payload.omp.activity.working, false);
  assert.ok(payload.cost.total_duration_ms < 60, `duration ${payload.cost.total_duration_ms}`);
  await o.emit("session_shutdown");
});
