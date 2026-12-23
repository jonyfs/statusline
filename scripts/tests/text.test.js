import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, stripAnsi } from "../test-harness.js";
import { cutToWidth, plainText, withoutBidi } from "../../src/text.js";
import { displayWidth } from "../../src/theme.js";
import { abbreviateBranch } from "../../src/names.js";

// specs/083-statusline-info: a title is cut at its end, where a path is cut at its start.

await test("a text that fits is returned as it is", () => {
  assert.equal(cutToWidth("abcd", 4), "abcd");
  assert.equal(cutToWidth("漢字", 4), "漢字");
});

await test("a longer one keeps its start and ends in a mark, the mark counted", () => {
  assert.equal(cutToWidth("abcdef", 4), "abc…");
  // Cutting after a space would leave one hanging before the mark.
  assert.equal(cutToWidth("abc def", 5), "abc…");
});

await test("the cut is by columns and never through a character", () => {
  const cut = cutToWidth("漢字漢字漢字", 6);
  assert.equal(cut, "漢字…");
  assert.ok(displayWidth(cut) <= 6);
  assert.equal(cutToWidth("👩‍🚀👩‍🚀👩‍🚀", 5).includes("\u200d…"), false, "no joiner is left dangling");
});

await test("a control character is a space, and a text of nothing else is absent", () => {
  assert.equal(plainText("a\u001b\u0007b"), "a b");
  assert.equal(plainText("\u0000\u009b"), null);
});

await test("a mark that reorders the text beside it is not drawn", () => {
  const marks = [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
  for (const code of marks) assert.equal(withoutBidi(`ab${String.fromCodePoint(code)}cd`), "abcd", code.toString(16));
  // The joiners stay: an emoji and some scripts are spelled with them.
  assert.equal(withoutBidi("👩\u200d🚀 می\u200cخواهم"), "👩\u200d🚀 می\u200cخواهم");
});

await test("a link's target keeps its marks, and so does a value in hand", () => {
  for (const end of ["\x07", "\x1b\\"]) {
    const open = `\x1b]8;;https://example.com/tree/a\u200eb${end}`;
    assert.equal(withoutBidi(`${open}a\u200eb\x1b]8;;${end}`), `${open}ab\x1b]8;;${end}`);
  }
  // A branch or a path is compared and opened by the name it really has.
  assert.equal(plainText("feat/a\u200eb"), "feat/a\u200eb");
});

await test("the bar draws no mark from a name, a todo or a directory", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bidi-"));
  const transcript = path.join(dir, "t.jsonl");
  const todos = [{ content: "fix\u001b[2J\nnext \u202eit", status: "in_progress" }];
  writeFileSync(transcript, `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos } }] } })}\n`);
  const cwd = path.join(dir, "a\u202eb");
  mkdirSync(cwd);
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/cli.js", import.meta.url))], {
    input: JSON.stringify({ model: { display_name: "Op\u202eus" }, cwd, session_name: "my\u2066name", transcript_path: transcript }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_STATUSLINE_NO_REFRESH: "1", CLAUDE_STATUSLINE_SESSION_NAME: "on", COLUMNS: "200" },
  });
  rmSync(dir, { recursive: true, force: true });
  const seen = stripAnsi(run.stdout);
  for (const text of ["myname", "Opus", "next it", " ab "]) assert.ok(seen.includes(text), `${text} in ${seen}`);
  assert.equal(withoutBidi(seen), seen);
  assert.ok(!run.stdout.includes("\x1b[2J"));
});

await test("a mark takes no column", () => {
  assert.equal(displayWidth("a\u200f\u061c\u202e\u2069b"), 2);
});

await test("a task row keeps its id and draws no mark", () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/cli.js", import.meta.url)), "task-rows"], {
    input: JSON.stringify({ session_id: "bidi", columns: 120, tasks: [{ id: "a\u200fb", name: "na\u202eme", status: "running" }] }),
    encoding: "utf8",
  });
  const [row] = run.stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(row.id, "a\u200fb", run.stderr);
  assert.ok(stripAnsi(row.content).includes("name"), row.content);
});

await test("a repository's files put no escape sequence on the bar or in doctor", () => {
  assert.equal(abbreviateBranch("feat/x", { "feat/": "\u001b[2J\n" }), " [2J x");
  const dir = mkdtempSync(path.join(os.tmpdir(), "escapes-"));
  const config = { flavor: "z\u001b[2Jq", layout: { name: "x\u001b]0;owned\u0007y", segments: {} } };
  writeFileSync(path.join(dir, ".statusline.json"), JSON.stringify(config));
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/cli.js", import.meta.url)), "doctor"], {
    input: JSON.stringify({ cwd: dir }),
    encoding: "utf8",
    cwd: dir,
    env: { ...process.env, CLAUDE_STATUSLINE_NO_REFRESH: "1" },
  });
  rmSync(dir, { recursive: true, force: true });
  assert.ok(run.stdout.includes("owned"), "the arrangement name is reported");
  assert.doesNotMatch(run.stdout, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
});

// specs/079, FR-005: building the segmenter costs about 15 ms, and every redraw imports this module.
await test("importing the module builds no segmenter", () => {
  const probe = `
    let built = 0;
    const Real = Intl.Segmenter;
    Intl.Segmenter = class extends Real { constructor(...a) { super(...a); built++; } };
    const { cutToWidth } = await import(${JSON.stringify(new URL("../../src/text.js", import.meta.url).href)});
    const atImport = built;
    cutToWidth("abcdef", 4);
    cutToWidth("abcdef", 4);
    console.log(atImport, built);
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" });
  assert.equal(run.stdout.trim(), "0 1", run.stderr);
});
