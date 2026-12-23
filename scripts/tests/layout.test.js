import assert from "node:assert/strict";
import { test } from "../test-harness.js";
import {
  terminalWidth,
  terminalHeight,
  fitToWidth,
  alignColumns,
  layLines,
  DEFAULT_WIDTH,
} from "../../src/layout.js";

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === null) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const seg = (key, priority, text) => ({ key, priority, text, color: "yellow" });

await test("width comes from COLUMNS, and falls back when it is absent", () => {
  // Claude Code sets COLUMNS before running the command, as of v2.1.153.
  // Before that it does not, and 120 is what this project assumed for
  // everyone.
  withEnv({ COLUMNS: "97" }, () => assert.equal(terminalWidth(), 97));
  withEnv({ COLUMNS: null }, () => assert.equal(terminalWidth(), DEFAULT_WIDTH));
  withEnv({ COLUMNS: "not a number" }, () => assert.equal(terminalWidth(), DEFAULT_WIDTH));
  withEnv({ COLUMNS: "0" }, () => assert.equal(terminalWidth(), DEFAULT_WIDTH));
});

await test("height comes from LINES, and an absent one means unlimited", () => {
  withEnv({ LINES: "24" }, () => assert.equal(terminalHeight(), 24));
  withEnv({ LINES: null }, () => assert.equal(terminalHeight(), Infinity));
});

await test("a line that fits keeps everything", () => {
  const row = [seg("a", 90, " aaa "), seg("b", 50, " bbb ")];
  assert.deepEqual(fitToWidth(row, 200).map((s) => s.key), ["a", "b"]);
});

await test("what survives a narrow line is what the priority table says", () => {
  const row = [
    seg("dir", 96, " 📁 statusline "),
    seg("branch", 98, " ⎇ some-long-branch-name "),
    seg("state", 86, " ● 3  ✚ 7 "),
    seg("pr", 82, " PR #12 approved "),
    seg("rtk", 40, " 🦀 rtk 80% saved "),
  ];
  // Wide: everything.
  assert.equal(fitToWidth(row, 200).length, 5);
  // Narrow: the lowest priority goes first, whatever its position.
  const tight = fitToWidth(row, 60).map((s) => s.key);
  assert.ok(!tight.includes("rtk"), "the lowest priority is the first to go");
  assert.ok(tight.includes("branch") && tight.includes("dir"), "the top band survives");
  // Narrower still: the two top-band segments, still in position order
  // rather than priority order.
  const tighter = fitToWidth(row, 44).map((s) => s.key);
  assert.deepEqual(tighter, ["dir", "branch"], "in position order, not priority order");

  // Narrower than either pair: the single highest priority.
  assert.deepEqual(fitToWidth(row, 30).map((s) => s.key), ["branch"]);
});

await test("a segment never moves because a neighbour disappeared", () => {
  // Priority decides presence, position decides place. Mixing them would
  // make the bar rearrange itself as values change, which is the churn
  // Principle X exists to prevent.
  const row = [seg("a", 60, " aaaa "), seg("b", 99, " bbbb "), seg("c", 50, " cccc ")];
  assert.deepEqual(fitToWidth(row, 200).map((s) => s.key), ["a", "b", "c"]);
  assert.deepEqual(fitToWidth(row, 14).map((s) => s.key), ["a", "b"]);
  assert.deepEqual(fitToWidth(row, 7).map((s) => s.key), ["b"]);
});

await test("nothing fits: the highest priority still renders", () => {
  // A bar with nothing on it is worse than a bar with one thing on it that
  // overflows by a column.
  const row = [seg("a", 10, " a very long segment indeed "), seg("b", 99, " the important one ")];
  assert.deepEqual(fitToWidth(row, 4).map((s) => s.key), ["b"]);
});

await test("column alignment pads the first segment to the widest across lines", () => {
  const lines = [
    [seg("dir", 96, " statusline ")],
    [seg("model", 92, " Opus 5 ")],
  ];
  const aligned = alignColumns(lines, 200);
  const widths = aligned.map((l) => l[0].text.length);
  assert.equal(widths[0], widths[1], "the first boundary lines up down the bar");
});

await test("alignment yields when padding would break the width limit", () => {
  // D8 and the width limit can disagree, and the width limit is the one with
  // a consequence: a padded line that overflows wraps, and a wrapped bar
  // costs a whole terminal row.
  const lines = [
    [seg("a", 90, " a-very-wide-first-segment-here ")],
    [seg("b", 90, " b "), seg("c", 50, " cccccccccccccccccc ")],
  ];
  // Alignment only ever adds padding; making a line fit is fitToWidth's job.
  // So what this checks is that no padding was added where it would push a
  // line past the limit.
  const aligned = alignColumns(lines, 24);
  for (const [i, line] of aligned.entries()) {
    const before = lines[i].reduce((n, s) => n + s.text.length, 0);
    const after = line.reduce((n, s) => n + s.text.length, 0);
    assert.equal(after, before, `alignment padded a line that was already at ${before} columns`);
  }

  // With room, it pads.
  const roomy = alignColumns(lines, 200);
  assert.ok(
    roomy[1][0].text.length > lines[1][0].text.length,
    "given the width, the shorter first segment is padded to match"
  );
});

// Priority is not arrangeable, and this is why: what a narrow terminal drops
// has to stay a decision taken once in the registry, even on a bar somebody
// rearranged. Moving a low-priority segment onto a crowded line makes it the
// first thing to go there, not the last.
await test("an arranged bar still drops by priority", async () => {
  const { renderPayload } = await import("../../src/render.js");
  const { PAYLOAD, SOURCES, FIXED_NOW, SAMPLES } = await import("../composer-fixture.js");
  const { stripAnsi } = await import("../test-harness.js");

  const draw = (arrangement, width) =>
    stripAnsi(
      renderPayload(PAYLOAD, {
        sources: { ...SOURCES },
        trackChanges: false,
        now: FIXED_NOW * 1000,
        samples: SAMPLES,
        maxWidth: width,
        maxHeight: 40,
        layout: { arrangement, origin: "test", path: null, error: null },
      })
    );

  // rtk carries the lowest priority on the bar and context the highest.
  // Put both on line 3 and squeeze it: the savings figure goes first.
  const moved = { version: 1, segments: { rtk: { line: 3, order: 5 }, context: { line: 3, order: 6 } } };
  // 340: the fixture draws every harness's chips at once and grew with
  // specs/071 (the account, the cache hit ratio, the credits' reset).
  const roomy = draw(moved, 340);
  assert.ok(/\u{F1679} 81%/u.test(roomy), "the savings figure is missing before the squeeze");
  assert.ok(/󰧑\s+(?:[\uEE00-\uEE05]{5}\s+|[|.]{5}\s+)?[\uF40C!]?46%/.test(roomy), "the context figure is missing before the squeeze");

  // Narrow enough that the four segments on that line cannot all fit: at 60
  // columns they still do, which is the whole point of measuring rather than
  // assuming.
  const tight = draw(moved, 36);
  assert.ok(/46%/.test(tight), "the highest-priority segment was dropped");
  assert.ok(!/\u{F1679} 81%/u.test(tight), "the lowest-priority segment survived a 60-column window");
});

// specs/025-prompt-cache-chip: a segment's shorter forms.
await test("a segment with variants shortens before it is dropped, after lower priorities go", async () => {
  const { fitToWidth, rowWidth } = await import("../../src/layout.js");
  const seg = (key, text, priority, extra = {}) => ({ key, text, priority, color: "red", ...extra });
  const row = [
    seg("top", " top ", 100),
    seg("low", " low-priority ", 10),
    seg("chip", " chip · aaaa · bbbb ", 50, { variants: [" chip · aaaa ", " chip "] }),
  ];
  const fullWidth = rowWidth(row);
  const lowWidth = rowWidth([row[1]]) - rowWidth([]);
  const at = (w) => fitToWidth(row, w).map((s) => s.text.trim());

  assert.deepEqual(at(fullWidth), ["top", "low-priority", "chip · aaaa · bbbb"]);
  // One column short: the lower-priority neighbour goes first, untouched chip stays whole.
  assert.deepEqual(at(fullWidth - 1), ["top", "chip · aaaa · bbbb"]);
  // Tighter: the chip gives up its last words, then the next, then itself.
  const noLow = fullWidth - lowWidth;
  assert.deepEqual(at(noLow - 1), ["top", "chip · aaaa"]);
  assert.deepEqual(at(noLow - 8), ["top", "chip"]);
  assert.deepEqual(at(rowWidth([row[0]])), ["top"]);
});

// specs/083-statusline-info: what the fit leaves over is offered, and only that.

/** One line, fitted and then offered what is left. */
const fitAndOffer = (row, width) => layLines([{ row, fitted: fitToWidth(row, width) }], width)[0];
const keys = (row) => row.map((s) => s.key);
const texts = (row) => row.map((s) => s.text);

await test("a row with no spare rule fits as it always did", () => {
  const row = [seg("a", 90, "aaaaaaaaaa"), seg("b", 50, "bbbbbbbbbb"), seg("c", 70, "cccccccccc")];
  assert.deepEqual(keys(fitAndOffer(row, 33)), ["a", "b", "c"]);
  assert.deepEqual(keys(fitAndOffer(row, 32)), ["a", "c"]);
});

await test("a chip offered a place enters only when every other chip keeps the form it had", () => {
  const a = { ...seg("a", 80, "aaaaaaaaaa"), variants: ["aaaa"] };
  const extra = { ...seg("x", 99, "xxxxxxxxxx"), variants: ["xxxx"], spare: { as: "enter" } };
  const row = [extra, a];
  assert.deepEqual(texts(fitAndOffer(row, 22)), ["xxxxxxxxxx", "aaaaaaaaaa"]);
  assert.deepEqual(texts(fitAndOffer(row, 21)), ["xxxx", "aaaaaaaaaa"], "the offered chip takes its own shorter form");
  assert.deepEqual(texts(fitAndOffer(row, 16)), ["xxxx", "aaaaaaaaaa"]);
  // Priority 99 buys it nothing: it leaves before the other chip shortens.
  assert.deepEqual(texts(fitAndOffer(row, 15)), ["aaaaaaaaaa"]);
  assert.deepEqual(texts(fitAndOffer(row, 9)), ["aaaa"]);
});

await test("an offer never opens a row, and a chip with only a mark never enters the base fit", () => {
  const extra = { ...seg("x", 99, "xx"), spare: { as: "enter" } };
  assert.deepEqual(fitAndOffer([extra], 80), []);
  const bare = { key: "m", priority: 80, color: "blue", mark: " * ", spare: { as: "mark" } };
  assert.deepEqual(fitAndOffer([bare], 80), []);
  assert.deepEqual(texts(fitAndOffer([seg("a", 50, "aa"), bare], 80)), ["aa", " * "]);
  assert.deepEqual(texts(fitAndOffer([seg("a", 50, "aa"), bare], 6)), ["aa"]);
});

await test("the wider text is taken only by a chip that kept today's full text", () => {
  const w = { ...seg("w", 60, "wwwwww"), variants: ["ww"], wide: "wwwwwwwwwwww", spare: { as: "widen" } };
  const row = [seg("a", 80, "aaaaaa"), w, seg("b", 50, "bbbb")];
  assert.deepEqual(texts(fitAndOffer(row, 25)), ["aaaaaa", "wwwwwwwwwwww", "bbbb"]);
  assert.deepEqual(texts(fitAndOffer(row, 24)), ["aaaaaa", "wwwwww", "bbbb"]);
  // `b` left first, and the room its leaving made is still too little.
  assert.deepEqual(texts(fitAndOffer(row, 18)), ["aaaaaa", "wwwwww"]);
  assert.deepEqual(texts(fitAndOffer(row, 10)), ["aaaaaa", "ww"], "a shortened chip is offered nothing");
  assert.deepEqual(texts(fitAndOffer([{ ...w, wide: undefined }], 40)), ["wwwwww"]);
});

await test("the mark stands in for its chip, unless the chip it names is drawn", () => {
  const state = { ...seg("s", 80, "ssssssssss"), mark: "s", spare: { as: "mark", unless: "r" } };
  const ratio = seg("r", 60, "rrr");
  const a = seg("a", 95, "aaaaaaaa");
  assert.deepEqual(texts(fitAndOffer([a, state], 20)), ["aaaaaaaa", "ssssssssss"]);
  assert.deepEqual(texts(fitAndOffer([a, state], 19)), ["aaaaaaaa", "s"]);
  assert.deepEqual(texts(fitAndOffer([a, { ...state, text: undefined }, ratio], 40)), ["aaaaaaaa", "rrr"]);
});

await test("offers go to the highest priority first, and count the pinned chip and the group gaps", () => {
  const hi = { ...seg("hi", 60, "hhhh"), spare: { as: "enter" } };
  const lo = { ...seg("lo", 41, "llll"), spare: { as: "enter" } };
  const a = seg("a", 80, "aaaa");
  assert.deepEqual(keys(fitAndOffer([lo, a, hi], 10)), ["a", "hi"]);
  assert.deepEqual(keys(fitAndOffer([lo, a, hi], 15)), ["lo", "a", "hi"]);
  const pin = { ...seg("p", 40, "pp"), pinned: true };
  assert.deepEqual(keys(fitAndOffer([a, hi, pin], 13)), ["a", "hi", "p"]);
  assert.deepEqual(keys(fitAndOffer([a, hi, pin], 12)), ["a", "p"]);
  const grouped = [{ ...a, group: "one" }, { ...hi, group: "two" }];
  assert.deepEqual(keys(fitAndOffer(grouped, 12)), ["a"]);
  assert.deepEqual(keys(fitAndOffer(grouped, 13)), ["a", "hi"]);
});

/** Several lines the way the bar lays them, as their texts. */
const lay = (rows, width) => layLines(rows.map((row) => ({ row, fitted: fitToWidth(row, width) })), width).map(texts);
const FIRST = seg("f", 90, "ffffffffff");

await test("an offer leaves a line the padding its first chip has", () => {
  const extra = { ...seg("x", 60, "xxxx"), spare: { as: "enter" } };
  const line = [seg("a", 80, "aaaa"), extra];
  // 11 columns padded, 5 for the offer: 15 is one short of both.
  assert.deepEqual(lay([[FIRST], line], 16)[1], ["aaaa      ", "xxxx"]);
  assert.deepEqual(lay([[FIRST], line], 15)[1], ["aaaa      "], "the padding stays and the offer goes");
  assert.deepEqual(lay([[FIRST], line], 11)[1], ["aaaa      "]);
  assert.deepEqual(lay([[FIRST], line], 10)[1], ["aaaa", "xxxx"], "no padding fitted, so none is held back");
});

await test("a first chip's longer form uses its own padding, and costs no other line the padding it had", () => {
  const w = (wide) => ({ ...seg("w", 60, "www"), wide, spare: { as: "widen" } });
  assert.deepEqual(lay([[FIRST], [w("wwwwww")]], 11)[1], ["wwwwww    "]);
  // The longer form is now the widest first chip: a line with room follows it,
  // and one without keeps the padding it already had.
  const full = [seg("a", 80, "aaaa"), seg("b", 70, "bbbb")];
  assert.deepEqual(lay([[FIRST], [w("wwwwwwwwwwwwww")], full], 16), [["ffffffffff    "], ["wwwwwwwwwwwwww"], ["aaaa      ", "bbbb"]]);
});

await test("an offered chip that opens its line takes the padding over", () => {
  const extra = { ...seg("x", 60, "xx"), spare: { as: "enter" } };
  assert.deepEqual(lay([[FIRST], [extra, seg("a", 80, "aaaa")]], 30)[1], ["xx        ", "aaaa"]);
});
