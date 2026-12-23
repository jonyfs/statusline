import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "../test-harness.js";
import { cutToWidth, plainText } from "../../src/text.js";
import { displayWidth } from "../../src/theme.js";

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

await test("a mark that reorders the text beside it is removed", () => {
  const marks = [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
  for (const code of marks) assert.equal(plainText(`ab${String.fromCodePoint(code)}cd`), "abcd", code.toString(16));
  assert.equal(plainText("\u202e\u2066"), null);
  // The joiners stay: an emoji and some scripts are spelled with them.
  assert.equal(plainText("👩\u200d🚀 می\u200cخواهم"), "👩\u200d🚀 می\u200cخواهم");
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
