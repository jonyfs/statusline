import assert from "node:assert/strict";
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
