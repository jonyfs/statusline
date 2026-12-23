import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "../test-harness.js";
import { renderReadings, gather } from "../../src/render.js";
import { resolveLayout, omittedKeys } from "../../src/config.js";
import { resolveArrangement } from "../../src/arrangement.js";
import { SEGMENTS } from "../../src/segments.js";
import { displayWidth } from "../../src/theme.js";
import { PAYLOAD, SOURCES, FIXED_NOW, RENDER_OPTIONS } from "../composer-fixture.js";
import { pinned } from "./ansi-fixtures.js";

const strip = (s) => s.replace(/\x1b\[[0-9;:]*m/g, "").replace(/\x1b\]8;[^;\x07]*;[^\x07\x1b]*(?:\x07|\x1b\\)/g, "");

/** The fixture bar with `omit` applied, as the command would read it. */
function bar(width, omit) {
  return pinned(() => {
    const layout = resolveLayout(process.cwd(), { ...process.env, ...(omit ? { CLAUDE_STATUSLINE_OMIT: omit } : {}) });
    const now = FIXED_NOW * 1000;
    return strip(
      renderReadings(gather(PAYLOAD, { ...SOURCES }, { now }), PAYLOAD, {
        ...RENDER_OPTIONS,
        maxWidth: width,
        maxHeight: 40,
        arrangement: layout.arrangement,
        arrangementOrigin: layout.origin,
      })
    );
  });
}

await test("the list is read as names, without blanks or repeats", () => {
  assert.deepEqual(omittedKeys({ CLAUDE_STATUSLINE_OMIT: " dir, branch ,,dir" }), ["dir", "branch"]);
  assert.deepEqual(omittedKeys({}), []);
  assert.deepEqual(omittedKeys({ CLAUDE_STATUSLINE_OMIT: " , " }), []);
});

/** The segments off in this arrangement, less the ones the registry itself leaves off. */
const turnedOff = (resolved) =>
  resolved.placements
    .filter((p) => !p.on && SEGMENTS.find((s) => s.key === p.key).on !== false)
    .map((p) => p.key)
    .sort();

await test("an omitted segment is off, and nothing else in the arrangement moves (FR-001, FR-003)", () => {
  const env = { CLAUDE_STATUSLINE_OMIT: "dir,branch" };
  const layout = resolveLayout(process.cwd(), env);
  const resolved = resolveArrangement(SEGMENTS, layout.arrangement, layout.origin);
  const off = turnedOff(resolved);
  assert.deepEqual(off, ["branch", "dir"]);
  const plain = resolveArrangement(SEGMENTS, null);
  for (const p of resolved.placements) {
    const was = plain.placements.find((q) => q.key === p.key);
    assert.equal(p.line, was.line);
    assert.equal(p.order, was.order);
  }
});

await test("it wins over an arrangement that says on, and keeps that arrangement's other entries", () => {
  const dir = process.cwd();
  const layoutEnvFile = fileURLToPath(new URL("./fixtures/omit-layout.json", import.meta.url));
  const layout = resolveLayout(dir, { CLAUDE_STATUSLINE_LAYOUT: layoutEnvFile, CLAUDE_STATUSLINE_OMIT: "model" });
  const resolved = resolveArrangement(SEGMENTS, layout.arrangement, layout.origin);
  const by = new Map(resolved.placements.map((p) => [p.key, p]));
  assert.equal(by.get("model").on, false, "omit wins over on: true");
  assert.equal(by.get("effort").line, 2, "the arrangement's own placement stays");
});

const PUA = /[\ue000-\uf8ff\u{f0000}-\u{ffffd}]/gu;
const firstLine = (s) => s.split("\n")[0].replace(PUA, " ").replace(/\s+/g, " ").trim();

await test("the fixture bar loses the omitted chips and keeps every other one (SC-001)", () => {
  // 300 columns: the fixture's line 1 grew with specs/074 (the request's
  // merge state, checks, reviewers, size, the alerts and the branch's age),
  // and this case is about omission, not about what width sheds.
  const full = firstLine(bar(300));
  const cut = firstLine(bar(300, "dir,branch"));
  assert.ok(full.startsWith("statusline "), `the directory leads the full bar: ${full}`);
  assert.ok(!cut.startsWith("statusline "), `and is gone from the cut one: ${cut}`);
  assert.ok(full.includes("004-statuslin"), "the branch chip is in the full bar");
  assert.ok(!cut.includes("004-statuslin"), "and gone from the cut one");
  for (const kept of ["projects", "jonyfs/statusline", "PR #128", "CI", "2 gates"]) {
    assert.ok(cut.includes(kept), `${kept} stays`);
  }
});

await test("the width goes to the others (SC-002)", () => {
  const omit = "dir,repo,projectDir,branch,worktree,worktreeState";
  // Somewhere the full bar has to drop the pull request chip and the shorter one keeps it.
  let found = null;
  for (let w = 200; w >= 60 && !found; w--) {
    if (!bar(w).includes("PR #128") && bar(w, omit).includes("PR #128")) found = w;
  }
  assert.ok(found, "some width shows the effect");
  for (const line of bar(found, omit).split("\n")) {
    assert.ok(displayWidth(line) <= found, `${found}: ${displayWidth(line)}`);
  }
});

await test("an unknown name is reported by the arrangement and draws the default bar (SC-003)", () => {
  const layout = resolveLayout(process.cwd(), { CLAUDE_STATUSLINE_OMIT: "nope" });
  const resolved = resolveArrangement(SEGMENTS, layout.arrangement, layout.origin);
  assert.ok(resolved.ignored.some((i) => i.key === "nope" && /no such segment/.test(i.reason)));
  assert.equal(bar(120, "nope"), bar(120));
});

await test("without the variable the layout is untouched (FR-005)", () => {
  const none = resolveLayout(process.cwd(), {});
  assert.deepEqual(resolveLayout(process.cwd(), { CLAUDE_STATUSLINE_OMIT: "" }), none);
  assert.deepEqual(resolveLayout(process.cwd(), { CLAUDE_STATUSLINE_OMIT: " , " }), none);
});

await test("a layout file the arrangement would reject does not take the omit list with it", () => {
  const file = fileURLToPath(new URL("./fixtures/omit-layout-v2.json", import.meta.url));
  const layout = resolveLayout(process.cwd(), { CLAUDE_STATUSLINE_LAYOUT: file, CLAUDE_STATUSLINE_OMIT: "dir" });
  const resolved = resolveArrangement(SEGMENTS, layout.arrangement, layout.origin);
  assert.deepEqual(turnedOff(resolved), ["dir"]);
  assert.match(String(layout.error), /not understood/);
});

await test("a name that is an object property is reported, not swallowed", () => {
  const layout = resolveLayout(process.cwd(), { CLAUDE_STATUSLINE_OMIT: "__proto__,constructor,dir" });
  const resolved = resolveArrangement(SEGMENTS, layout.arrangement, layout.origin);
  const names = resolved.ignored.map((i) => i.key).sort();
  assert.deepEqual(names, ["__proto__", "constructor"]);
  assert.deepEqual(turnedOff(resolved), ["dir"]);
  assert.equal(({}).on, undefined, "nothing leaked onto Object.prototype");
});

await test("an omitted segment's source is not read (FR-002)", async () => {
  const { gather } = await import("../../src/render.js");
  const calls = [];
  const probe = {
    ...SOURCES,
    getPrInfo: () => (calls.push("pr"), null),
    getCiStatus: () => (calls.push("ci"), null),
    getRtkSavings: () => (calls.push("rtk"), null),
    getUpdateNotice: () => (calls.push("update"), null),
    maybeStartUpdateCheck: () => calls.push("check"),
  };
  gather({ cwd: process.cwd(), session_id: "omit-1" }, probe, { now: FIXED_NOW * 1000, off: new Set(["pr", "ci", "rtk", "update"]) });
  // The update check itself is stopped by the omit list, not by `off` (see the test below).
  assert.deepEqual(calls.filter((c) => ["pr", "ci", "rtk", "update"].includes(c)), []);
  const control = [];
  gather({ cwd: process.cwd(), session_id: "omit-1" }, { ...probe, getRtkSavings: () => (control.push("rtk"), null) }, { now: FIXED_NOW * 1000 });
  assert.ok(control.includes("rtk"), "without the list it is read");
});

await test("a segment a layout file hides still has its update check; only the omit list stops it", async () => {
  const { gather } = await import("../../src/render.js");
  const run = (off, omit) => {
    const calls = [];
    const before = process.env.CLAUDE_STATUSLINE_OMIT;
    if (omit) process.env.CLAUDE_STATUSLINE_OMIT = omit;
    else delete process.env.CLAUDE_STATUSLINE_OMIT;
    try {
      gather({ cwd: process.cwd(), session_id: "omit-2" }, { ...SOURCES, maybeStartUpdateCheck: () => calls.push("check") }, { now: FIXED_NOW * 1000, off });
    } finally {
      if (before === undefined) delete process.env.CLAUDE_STATUSLINE_OMIT;
      else process.env.CLAUDE_STATUSLINE_OMIT = before;
    }
    return calls;
  };
  assert.deepEqual(run(new Set(["update"]), null), ["check"], "hidden by a layout: the check still runs");
  assert.deepEqual(run(new Set(["update"]), "update"), [], "omitted by the host: it does not");
});
