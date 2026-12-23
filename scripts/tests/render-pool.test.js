/**
 * The segment pool, and the promise that asking for it changed nothing.
 *
 * The pool is what the composer page is built from, so two things have to
 * hold. Every segment this session draws has to be in it, or the page is
 * missing a lever for a reason the person moving things cannot see. And the
 * ordinary render has to be exactly what it was before the pool existed,
 * because a diagnostic option that quietly changes the bar is worse than no
 * option at all.
 */

import { readFileSync } from "node:fs";

import { test } from "../test-harness.js";
import { gather, renderReadings } from "../../src/render.js";
import { SEGMENTS } from "../../src/segments.js";
import { PAYLOAD, SOURCES, FIXED_NOW, RENDER_OPTIONS } from "../composer-fixture.js";

const assert = (cond, message) => {
  if (!cond) throw new Error(message);
};

const strip = (s) =>
  s.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;;[^\x07]*\x07/g, "");

const readings = () => gather(PAYLOAD, { ...SOURCES }, { now: FIXED_NOW * 1000 });
// Wide enough for every segment the fixture draws: this file checks that the
// pool's text is the bar's text, and a narrower line would drop some of them.
// 700: the fixture draws every harness's chips at once, and grew again with
// specs/073 to 076; the pool's text must be the bar's long form.
const opts = { ...RENDER_OPTIONS, maxWidth: 700, maxHeight: 40 };

await test("the pool holds one entry per segment the fixture draws", () => {
  const pool = renderReadings(readings(), PAYLOAD, { ...opts, asPool: true });
  const keys = pool.map((p) => p.key);
  assert(new Set(keys).size === keys.length, "a segment was pooled twice");

  // Every row in the registry has to be here. There is no exception list:
  // a row the renderer never builds is a row nobody can arrange, and one
  // used to exist until it was removed on 2026-09-02.
  for (const row of SEGMENTS) {
    assert(keys.includes(row.key), `${row.key} is missing from the pool`);
  }
});

await test("every pooled entry carries text and a palette colour", () => {
  for (const entry of renderReadings(readings(), PAYLOAD, { ...opts, asPool: true })) {
    // A state that only spare columns show has a mark and no text (specs/083).
    const drawn = entry.text ?? entry.mark;
    assert(typeof drawn === "string" && drawn.length, `${entry.key} has no text`);
    assert(typeof entry.color === "string" && entry.color.length, `${entry.key} has no colour`);
    assert(!/^#/.test(entry.color), `${entry.key} carries a raw hex instead of a token`);
  }
});

await test("the pool's text is the text the bar renders", () => {
  const pool = renderReadings(readings(), PAYLOAD, { ...opts, asPool: true });
  // The pool also holds what is off by default, so the page can offer it.
  const arrangement = { version: 1, segments: Object.fromEntries(SEGMENTS.filter((s) => s.on === false).map((s) => [s.key, { on: true }])) };
  const drawn = strip(renderReadings(readings(), PAYLOAD, { ...opts, arrangement, arrangementOrigin: "test" }));
  for (const entry of pool) {
    assert(drawn.includes((entry.text ?? entry.mark).trim()), `${entry.key}'s text is not on the bar`);
  }
});

await test("the pool says what a chip may do with spare columns, resolved for the account (specs/083)", () => {
  const poolOf = (sources, payload = PAYLOAD) => {
    const pool = renderReadings(gather(payload, { ...SOURCES, ...sources }, { now: FIXED_NOW * 1000 }), payload, { ...opts, asPool: true });
    return (key) => pool.find((p) => p.key === key);
  };
  const working = { getSessionActivity: () => ({ ...SOURCES.getSessionActivity(), background: { agents: 1, shells: 2 } }) };
  const credits = poolOf(working);
  assert(credits("activity").spare?.as === "widen" && / 1 agent · 2 shells $/.test(credits("activity").wide), "the longer activity text is not pooled");
  assert(credits("promptCache").spare?.as === "mark" && credits("promptCache").mark, "the cache mark is not pooled for a credits account");
  assert(credits("cacheHit").spare === undefined, "the ratio takes part in the fit on a credits account");
  assert(credits("sessionName").spare?.as === "enter", "the name's rule is not pooled");
  // Copilot's fields leave, since the ratio without credits is Claude Code's.
  const { ai_used, ...claude } = PAYLOAD;
  const plain = poolOf({ getUsageCredits: () => null }, claude);
  assert(plain("cacheHit").spare?.as === "enter", "the ratio takes only spare columns without credits");
  assert(plain("promptCache").spare === undefined, "the mark is for credits accounts only");
});

await test("the pull request keeps its link in the pool", () => {
  const pool = renderReadings(readings(), PAYLOAD, { ...opts, asPool: true });
  const pr = pool.find((p) => p.key === "pr");
  assert(pr.url === PAYLOAD.pr.url, "the pull request lost its url");
});

await test("asking for the pool does not change the ordinary render", () => {
  const before = renderReadings(readings(), PAYLOAD, opts);
  renderReadings(readings(), PAYLOAD, { ...opts, asPool: true });
  const after = renderReadings(readings(), PAYLOAD, opts);
  assert(before === after, "the bar changed between renders");
  assert(before.split("\n").length === 3, "the fixture no longer draws three lines");
});

await test("the fixture pins its timezone", () => {
  // The failure this guards against passed on a laptop in UTC-3 and failed on
  // every CI runner: clock faces and reset labels come from local time, so
  // the committed golden bar is only a fact if the timezone is one too.
  assert(process.env.TZ === "UTC", `the fixture is rendering in ${process.env.TZ}`);
});

await test("the fixture's bar is the golden one", () => {
  // The expected bar lives beside this file rather than inside it: it is
  // full of private-use glyphs, and a string nobody can read in a diff is a
  // string that gets "fixed" by accident. Regenerate it deliberately when a
  // change is meant to move the bar, and the diff shows what moved.
  const golden = readFileSync(
    new URL("./fixtures/composer-bar.txt", import.meta.url),
    "utf8"
  )
    // CRLF on a Windows checkout, whatever the file was committed as.
    .replace(/\r\n/g, "\n")
    .replace(/\n$/, "");
  const drawn = strip(renderReadings(readings(), PAYLOAD, opts));
  // Name the first line that moved: a bare "changed" sends the reader to a
  // file of private-use glyphs with nothing to look for.
  const first = drawn.split("\n").findIndex((l, i) => l !== golden.split("\n")[i]);
  assert(drawn === golden, `the fixture's bar changed at line ${first + 1}:\n got: ${drawn.split("\n")[first]}\n exp: ${golden.split("\n")[first]}`);
});

await test("a sample history can be supplied instead of read from disk", () => {
  const withSamples = strip(renderReadings(readings(), PAYLOAD, opts));
  const withoutSamples = strip(
    renderReadings(readings(), PAYLOAD, { ...opts, samples: null })
  );
  assert(/%\/h/.test(withSamples), "the burn rate did not render from the supplied history");
  assert(!/%\/h/.test(withoutSamples), "the burn rate rendered with no history at all");
});
