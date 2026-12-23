import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, stripAnsi } from "../test-harness.js";
import { renderPayload } from "../../src/render.js";
import { resolveArrangement } from "../../src/arrangement.js";
import { resolveLayout } from "../../src/config.js";
import * as registry from "../../src/segments.js";
import { displayWidth } from "../../src/theme.js";
import { CACHES, WIDTHS, activity, baselineSessions, busy, chipsOf, drawLines, rawChipsOf, session, textOf } from "./fixtures/info-sessions.js";
import { emptySources } from "./fixtures/sources.js";

// specs/083-statusline-info: agents and shells apart, the session's name, and
// the cache ratio without credits. Run alone, a failure prints `FAIL` and the
// exit code stays 0; `npm test` is what counts them.

const BASELINE = JSON.parse(readFileSync(new URL("./fixtures/info-baseline.json", import.meta.url), "utf8"));
const RAW_BASELINE = JSON.parse(readFileSync(new URL("./fixtures/info-baseline-raw.json", import.meta.url), "utf8"));

/** What the code before the feature drew for a session at a width, as chips. */
const before = (name, width, baseline = BASELINE) => baseline[name].find(([from, to]) => width >= from && width <= to)[2];
const chips = (target, width, env, options) => drawLines(renderPayload, target, width, env, options).map(chipsOf);
const plain = (target, width, env, options) => drawLines(renderPayload, target, width, env, options).map(stripAnsi);

// Foundation ------------------------------------------------------------------

await test("a spare rule is in force only for the account it names, and `unless` is the layout's to judge", () => {
  const { spareFor } = registry;
  assert.equal(spareFor({ key: "a" }, { credits: true }), null);
  const always = { key: "a", spare: { as: "widen" } };
  assert.deepEqual(spareFor(always, { credits: true }), always.spare);
  assert.deepEqual(spareFor(always, { credits: false }), always.spare);
  const withCredits = { key: "a", spare: { as: "mark", when: "withCredits", unless: "b" } };
  assert.deepEqual(spareFor(withCredits, { credits: true }), withCredits.spare, "`unless` travels, it is not evaluated");
  assert.equal(spareFor(withCredits, { credits: false }), null);
  const without = { key: "a", spare: { as: "enter", when: "withoutCredits" } };
  assert.equal(spareFor(without, { credits: true }), null);
  assert.deepEqual(spareFor(without, { credits: false }), without.spare);
  assert.equal(spareFor(undefined, { credits: true }), null);
});

await test("a row that is off by default stays off until an arrangement turns it on", () => {
  const rows = [
    { key: "x", line: 1, order: 1, priority: 50 },
    { key: "y", line: 1, order: 2, priority: 51, on: false },
  ];
  const on = (arrangement) => resolveArrangement(rows, arrangement).placements.map((p) => p.on);
  assert.deepEqual(on(null), [true, false]);
  assert.deepEqual(on({ version: 1 }), [true, false]);
  assert.deepEqual(on({ segments: { y: { on: true }, x: { on: false } } }), [false, true]);
  assert.deepEqual(on({ segments: { y: { line: 2 } } }), [true, false], "a placement alone does not turn it on");
});

/**
 * FR-001 and FR-004: every chip drawn before is still drawn, with its text and
 * its colours, in the same order. The activity chip may carry its counts
 * apart, and a pick of this feature may stand between the old chips.
 */
const BEFORE_BG = / · (\d+) bg$/;
const sameActivity = (was, now) => {
  const [wasText, ...wasLook] = was.split("|");
  const [nowText, ...nowLook] = now.split("|");
  const total = wasText.match(BEFORE_BG);
  const split = nowText.match(/ working( · (\d+) agents?)?( · (\d+) shells?)?$/);
  return Boolean(total && split && Number(split[2] ?? 0) + Number(split[4] ?? 0) === Number(total[1]) && wasLook.join() === nowLook.join());
};
const survives = (was, now) => {
  let at = 0;
  for (const chip of was) {
    while (at < now.length && now[at] !== chip && !sameActivity(chip, now[at])) at++;
    if (at === now.length) return chip;
    at++;
  }
  return null;
};

for (const [name, target] of Object.entries(baselineSessions())) {
  await test(`every chip drawn before is drawn after, from 60 to 240 columns: ${name}`, () => {
    for (const env of [{}, { CLAUDE_STATUSLINE_SESSION_NAME: "on" }]) {
      const named = env.CLAUDE_STATUSLINE_SESSION_NAME ? { ...target, payload: { ...target.payload, session_name: "Tidy the release notes" } } : target;
      for (const width of WIDTHS) {
        const lines = drawLines(renderPayload, named, width, env);
        const now = lines.map(chipsOf);
        const was = before(name, width);
        assert.equal(now.length, was.length, `${width}: the bar has ${was.length} lines`);
        was.forEach((line, i) => {
          const lost = survives(line, now[i]);
          assert.equal(lost, null, `${width}: line ${i + 1} lost ${lost}`);
        });
        for (const line of lines) assert.ok(displayWidth(stripAnsi(line)) <= width, `${width}: a line overflows`);
      }
    }
  });
}

/**
 * The same scan with every space kept: `chipsOf` trims, so a first chip that
 * lost the padding lining it up with the other lines looks unchanged there.
 * A chip may only gain padding, and only where line 2 opens with the activity
 * chip, whose longer form moves the column the lines meet at.
 */
const paddedAsBefore = (was, now, mayGrow) =>
  now === was ||
  (mayGrow && now.startsWith(was) && !now.slice(was.length).trim()) ||
  (sameActivity(was.trim(), now.trim()) && displayWidth(now) >= displayWidth(was));

for (const [name, target] of Object.entries(baselineSessions())) {
  await test(`no chip loses the padding it had before, from 60 to 240 columns: ${name}`, () => {
    const mayGrow = name.endsWith("/jobs");
    const lost = [];
    for (const width of WIDTHS) {
      const now = drawLines(renderPayload, target, width).map(rawChipsOf);
      before(name, width, RAW_BASELINE).forEach((line, i) => {
        let at = 0;
        for (const chip of line) {
          const found = now[i].findIndex((c, k) => k >= at && paddedAsBefore(chip, c, mayGrow));
          if (found === -1) lost.push(`${width}: line ${i + 1} "${chip}"`);
          else at = found + 1;
        }
      });
    }
    assert.deepEqual(lost, []);
  });
}

await test("the ratio leaves line 3's first chip at the width it had, in every cache state", () => {
  const first = (lines) => displayWidth(lines[2][0]);
  for (const cache of Object.keys(CACHES)) {
    const target = session({ cache });
    for (const width of WIDTHS) {
      const now = first(drawLines(renderPayload, target, width).map(rawChipsOf));
      assert.equal(now, first(before(`windows/${cache}/busy`, width, RAW_BASELINE)), `${cache} at ${width}`);
    }
  }
  // Where the review saw it: 37 columns at 186, 25 from 187 to 204, 37 again at 205.
  const warm = session();
  const at = [186, 187, 196, 204, 205].map((width) => first(drawLines(renderPayload, warm, width).map(rawChipsOf)));
  assert.equal(new Set(at).size, 1, at.join());
});

// Agents and shells apart (FR-003, FR-004) -------------------------------------

const chipWith = (lines, pattern) => lines.flat().map(textOf).find((t) => pattern.test(t)) ?? null;
const working = (background, width = 240, over = {}) => chipWith(chips(session({ work: busy({ background, ...over }) }), width), /working|your turn|idle|sleeping/);

await test("background agents and shells are counted apart, singular at one, a kind at zero left out", () => {
  assert.match(working({ agents: 1, shells: 1 }), /working · 1 agent · 1 shell$/);
  assert.match(working({ agents: 3, shells: 2 }), /working · 3 agents · 2 shells$/);
  assert.match(working({ agents: 0, shells: 2 }), /working · 2 shells$/);
  assert.match(working({ agents: 1, shells: 0 }), /working · 1 agent$/);
  assert.match(working({ agents: 0, shells: 0 }), /working$/);
  assert.match(working({ agents: 1, shells: 1 }, 240, { awaiting: true }), /your turn$/);
  assert.doesNotMatch(working({ agents: 1, shells: 1 }, 240, { working: false }), /agent|shell|bg/);
});

/** The narrowest width from which a condition holds up to 240 columns. */
const threshold = (holds) => {
  let from = null;
  for (let width = 240; width >= 60 && holds(width); width--) from = width;
  return from;
};

// SC-002. The full line 2 is `busy()` with one agent and one shell.
const FULL_LINE = { agents: 1, shells: 1 };
await test("on a full line 2 the counts are apart from 128 columns up, and together below", () => {
  const at = (width) => working(FULL_LINE, width);
  assert.equal(threshold((w) => /1 agent · 1 shell$/.test(at(w))), 128);
  assert.match(at(127), /working · 2 bg$/);
  assert.equal(threshold((w) => /1 agent · 1 shell$/.test(working(FULL_LINE, w, { todos: null }))), 102, "an emptier line has the room earlier");
});

// The session's name (FR-005 to FR-008) ----------------------------------------

const NAME = "Tidy the release notes";
const ON = { CLAUDE_STATUSLINE_SESSION_NAME: "on" };
const named = (target, name = NAME) => ({ ...target, payload: { ...target.payload, session_name: name } });
const nameOn = (lines) => chipWith(lines, /^[\u{F04F9}] /u);

await test("the setting turns the name on, an arrangement beats the setting, and the omit list beats both", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "info-layout-"));
  const file = (arrangement) => {
    const at = path.join(dir, `${Math.random()}.json`);
    writeFileSync(at, JSON.stringify(arrangement));
    return at;
  };
  const on = (env) => {
    const { arrangement, origin } = resolveLayout(dir, env);
    return resolveArrangement(registry.SEGMENTS, arrangement, origin).placements.find((p) => p.key === "sessionName").on;
  };
  const off = file({ version: 1, segments: { sessionName: { on: false } } });
  const yes = file({ version: 1, segments: { sessionName: { on: true } } });
  const silent = file({ version: 1, segments: { sessionName: { line: 1 }, vim: { on: false } } });
  const unknown = file({ version: 9, segments: {} });
  assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: silent }), false, "the registry default");
  for (const value of ["on", "ON", "On"]) assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: silent, CLAUDE_STATUSLINE_SESSION_NAME: value }), true, value);
  for (const value of ["", "off", "1", "true"]) assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: silent, CLAUDE_STATUSLINE_SESSION_NAME: value }), false, value);
  assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: yes }), true);
  assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: off, ...ON }), false);
  assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: yes, ...ON, CLAUDE_STATUSLINE_OMIT: "sessionName" }), false);
  assert.equal(on({ CLAUDE_STATUSLINE_LAYOUT: unknown, ...ON }), true, "a file the bar steps aside from does not take the setting with it");
  const kept = resolveLayout(dir, { CLAUDE_STATUSLINE_LAYOUT: silent, ...ON });
  assert.deepEqual(kept.arrangement.segments, { sessionName: { line: 1, on: true }, vim: { on: false } }, "the rest of the file still applies");
  assert.equal(kept.origin, "env");
});

await test("the name is drawn last on line 2 when it is on, and nowhere when it is off or absent", () => {
  const target = session({ work: activity() });
  assert.equal(textOf(chips(named(target), 200, ON)[1].at(-1)), `\u{F04F9} ${NAME}`);
  assert.equal(nameOn(chips(named(target), 200)), null, "off by default");
  assert.equal(nameOn(chips(target, 200, ON)), null, "no name reported");
  for (const empty of ["", "  ", "\u001b\u0007", 42, null]) assert.equal(nameOn(chips(named(target, empty), 200, ON)), null, JSON.stringify(empty));
});

await test("a long name is cut to 24 columns with a mark, and no control character reaches the terminal", () => {
  const drawn = (name) => nameOn(chips(named(session({ work: activity() }), name), 240, ON)).replace(/^[\u{F04F9}] /u, "");
  assert.equal(drawn("abcdefghijklmnopqrstuvwxyz0123456789ABCD"), "abcdefghijklmnopqrstuvw…");
  assert.equal(drawn("abcdefghijklmnopqrstuvwx"), "abcdefghijklmnopqrstuvwx", "24 columns are not cut");
  const wide = drawn("漢字".repeat(20));
  assert.match(wide, /^(漢字)+漢?…$/);
  assert.ok(displayWidth(wide) <= 24, `${displayWidth(wide)} columns`);
  const lines = drawLines(renderPayload, named(session({ work: activity() }), "Tidy\u001b[2J\nnotes"), 240, ON);
  assert.equal(lines.length, 3);
  assert.ok(!lines.join("").includes("\u001b[2J"));
});

await test("a name alone does not open line 2, and on line 1 it does not shorten the directory", () => {
  const quiet = session({ work: null, sources: { getMcpServers: () => null, getSessionTotals: () => null } });
  assert.equal(chips(named(quiet), 200, ON).length, chips(quiet, 200).length);
  assert.equal(nameOn(chips(named(quiet), 200, ON)), null);
  const deep = session();
  deep.payload.cwd = `/fixtures/${"a-long-directory-name-".repeat(4)}end`;
  const layout = { arrangement: { version: 1, segments: { sessionName: { on: true, line: 1 } } }, origin: "env", path: null, error: null };
  let drawnWithIt = 0;
  for (const width of WIDTHS) {
    const [first] = chips(named(deep), width, {}, { layout });
    assert.equal(first[0], chips(deep, width)[0][0], `${width}: the directory changed`);
    if (first.length > 1) drawnWithIt++;
  }
  assert.ok(drawnWithIt > 0, "and the name is drawn there when it fits");
});

await test("two sessions are told apart by name from 155 columns on a full line, earlier on an emptier one", () => {
  const from = (work) => threshold((w) => nameOn(chips(named(session({ work })), w, ON)) !== null);
  assert.equal(from(busy({ background: FULL_LINE })), 155);
  assert.equal(from(busy({ background: { agents: 0, shells: 0 } })), 135, "nothing in the background");
  assert.equal(from(activity()), 72);
  const told = (name) => nameOn(chips(named(session({ work: busy({ background: FULL_LINE }) }), name), 155, ON));
  assert.notEqual(told("Tidy the release notes"), told("Fix the login page"));
});

// The cache ratio without credits (FR-009 to FR-013) ---------------------------

const ratioOf = (lines) => chipWith(lines, / cache .*\d+%/) ?? chipWith(lines, /^\S+ cache \d+%/);
const TRACK = /[\u{EE00}-\u{EE05}]/u;

await test("without credits the ratio is drawn with its word, gives up its track first, then leaves", () => {
  for (const cache of Object.keys(CACHES)) {
    const target = session({ cache });
    assert.match(ratioOf(chips(target, 240)), /^\u{F078C} cache [\u{EE00}-\u{EE05}]+\s+82%$/u, cache);
    const from = threshold((w) => ratioOf(chips(target, w)) !== null);
    const tracked = threshold((w) => TRACK.test(ratioOf(chips(target, w)) ?? ""));
    assert.ok(tracked > from, `${cache}: the short form comes in at ${from}, the track at ${tracked}`);
    assert.match(ratioOf(chips(target, from)), /^\u{F078C} cache\s+82%$/u);
  }
});

// SC-007. The full line 3 of `session()`, then the shared fixture `cache`.
await test("the ratio comes in at the widths the spec states", () => {
  const from = (target) => threshold((w) => ratioOf(chips(target, w)) !== null);
  const full = Object.fromEntries(Object.keys(CACHES).map((cache) => [cache, from(session({ cache }))]));
  assert.deepEqual(full, { warm: 199, closing: 219, cold: 214, coldTokens: 221 });
  // A quiet line 2 has no wide first chip, so line 3 has no padding to keep.
  const quiet = Object.fromEntries(Object.keys(CACHES).map((cache) => [cache, from(session({ cache, work: activity() }))]));
  assert.deepEqual(quiet, { warm: 187, closing: 207, cold: 202, coldTokens: 209 });
  const file = new URL("../../fixtures/host/payloads/cache.json", import.meta.url);
  assert.equal(from({ payload: JSON.parse(readFileSync(file, "utf8")), sources: emptySources }), 133);
  // No narrower width draws it either: it does not come and go as a window is resized.
  for (const [cache, width] of Object.entries(full)) {
    for (let w = 60; w < width; w++) assert.equal(ratioOf(chips(session({ cache }), w)), null, `${cache} at ${w}`);
  }
});

await test("the renderer asks the registry which accounts only offer the ratio spare columns", () => {
  const rule = registry.segment("cacheHit").spare;
  const { when } = rule;
  try {
    rule.when = "withCredits";
    assert.match(ratioOf(chips(session({ account: "credits" }), 240)) ?? "", /cache .*82%$/, "with credits it now waits for spare columns, with its word");
    assert.equal(ratioOf(chips(session(), 240)), null, "without credits it has the form of the base fit, no word");
    assert.ok(chipWith(chips(session(), 240), /82%$/), "and it is drawn");
  } finally {
    rule.when = when;
  }
});

await test("the ratio is a Claude Code figure, drawn only while caching is observed, zero included", () => {
  const block = CACHES.warm;
  assert.match(ratioOf(chips(session({ cache: { ...block, hit_ratio: 0 } }), 240)), /\s0%$/);
  assert.equal(ratioOf(chips(session({ cache: { ...block, caching_observed: false } }), 240)), null);
  assert.equal(ratioOf(chips(session({ cache: { ...block, hit_ratio: null } }), 240)), null);
  for (const other of [{ codex: { plan_type: "pro" } }, { ai_used: { total_nano_aiu: 0 } }, { opencode: {} }]) {
    assert.equal(ratioOf(chips(session({ payload: other }), 240)), null, Object.keys(other)[0]);
  }
});

await test("a low ratio costs no other chip a character, a colour or its red", () => {
  const low = (over) => ({ ...CACHES.cold, recache_tokens_if_cold: 184000, ...over });
  for (const used of [41, 93]) {
    const payload = { context_window: { used_percentage: used } };
    for (const width of WIDTHS) {
      const without = chips(session({ cache: low({ hit_ratio: null }), payload }), width);
      const having = chips(session({ cache: low({ hit_ratio: 0.1 }), payload }), width);
      having.forEach((line, i) => assert.deepEqual(line.filter((c) => !/ cache .*10%$/.test(textOf(c))), without[i], `${used}% at ${width}`));
    }
  }
  const at = (used) => chips(session({ cache: low({ hit_ratio: 0.1 }), payload: { context_window: { used_percentage: used } } }), 240)[2].find((c) => / cache .*10%\|/.test(c));
  const RED = "#f38ba8";
  assert.equal(at(41).split("|")[1], RED, "the only critical gauge takes the red");
  assert.notEqual(at(93).split("|")[1], RED, "with the context critical, the ratio does not");
});

// SC-005 and FR-013: the widths where the bar was silent about a cache that
// needs attention, and the ones among them that now draw its mark.
const CACHE_STATE = /^[\u{F0717}\u{F078C}\u{F06AD}\u{F0996}]/u;
const MARKED = {
  "cold/plain": { silent: [60, 78], marked: [60, 69, 74, 75, 76, 77, 78] },
  "closing/plain": { silent: [60, 67], marked: [60, 65, 66, 67] },
  "coldTokens/plain": { silent: [60, 69], marked: [60, 65, 66, 67, 68, 69] },
  // A 12-column directory: the padding it gives line 3 takes 69 and 74 to 77.
  "cold/directory": { silent: [60, 78], marked: [60, 78] },
};
await test("a credits account that was silent about a cold or closing cache shows its mark where it fits", () => {
  const says = (line) => line.some((chip) => CACHE_STATE.test(textOf(chip)));
  for (const [which, { silent, marked }] of Object.entries(MARKED)) {
    const name = `credits/${which}`;
    const target = baselineSessions()[name];
    const was = WIDTHS.filter((width) => !says(before(name, width)[2]));
    assert.deepEqual([was[0], was.at(-1), was.length], [...silent, silent[1] - silent[0] + 1], `${name}: silent before`);
    assert.deepEqual(was.filter((width) => says(chips(target, width)[2])), marked, `${name}: said now`);
    assert.ok(says(chips(target, 125)[2]), `${name}: still said at 125`);
  }
});

await test("on a credits account the only addition is the bare mark, where the bar was silent about the cache", () => {
  let marks = 0;
  for (const cache of Object.keys(CACHES)) {
    const name = `credits/${cache}/plain`;
    const target = baselineSessions()[name];
    for (const width of WIDTHS) {
      const was = before(name, width);
      const now = chips(target, width);
      assert.deepEqual(now.slice(0, 2), was.slice(0, 2), `${name} at ${width}`);
      const added = now[2].filter((c) => !was[2].includes(c));
      if (!added.length) {
        assert.deepEqual(now[2], was[2], `${name} at ${width}`);
        continue;
      }
      marks++;
      assert.notEqual(cache, "warm", "a warm cache adds nothing");
      assert.equal(added.length, 1, `${name} at ${width}: ${added}`);
      assert.equal([...textOf(added[0])].length, 1, "one glyph");
      assert.match(textOf(added[0]), CACHE_STATE);
      assert.ok(!was[2].some((c) => CACHE_STATE.test(textOf(c))), "only where no chip said it");
      assert.deepEqual(now[2].filter((c) => c !== added[0]), was[2], `${name} at ${width}: nothing left`);
    }
  }
  assert.ok(marks > 0, "the mark is drawn somewhere");
});
