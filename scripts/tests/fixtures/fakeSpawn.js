import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (what, fn) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await sleep(5);
  }
  assert.fail(`never happened: ${what}`);
};

/** A renderer that answers when the test says so. */
export function fakeSpawn() {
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
