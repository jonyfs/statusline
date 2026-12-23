import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "../test-harness.js";
import { buildReport, formatReport, offReason } from "../../src/doctor.js";
import { segment } from "../../src/segments.js";
import { emptySources, gitSources, fullPayload } from "./fixtures/sources.js";

const CLI = fileURLToPath(new URL("../../bin/cli.js", import.meta.url));
const NOW = Date.parse("2026-08-25T12:00:00.000Z");

const probe = {
  ...gitSources({ changed: 2 }),
  getRemoteUrl: () => "https://github.com/owner/repo",
  getPrInfo: () => ({ number: 4, state: "OPEN", isDraft: false, url: "https://x/y/pull/4" }),
  getActiveSkills: () => ["alpha"],
  getRtkSavings: () => 50,
  getDirUrl: () => null,
};

const payload = fullPayload({
  cwd: "/tmp/project",
  rate_limits: {
    five_hour: { used_percentage: 20, resets_at: Math.floor(NOW / 1000) + 3600 },
    seven_day: { used_percentage: 60, resets_at: Math.floor(NOW / 1000) + 2 * 86400 },
  },
});

await test("every segment on the line appears in the report", () => {
  // SC-007: nothing on screen may be missing from the diagnostic.
  const report = buildReport(payload, { now: NOW, live: false, probe });
  const keys = report.segments.map((s) => s.key);
  // Feature 002 merged effort with the output style, and the two reset
  // countdowns into one segment, so the names moved.
  for (const key of [
    "dir", "branch", "worktree", "pr", "skills", "model",
    "effort", "context", "fiveHour", "sevenDay", "rtk",
  ]) {
    assert.ok(keys.includes(key), `${key} is missing from the report`);
  }
});

await test("each row carries value, source, age and cost", () => {
  const report = buildReport(payload, { now: NOW, live: false, probe });
  for (const row of report.segments) {
    assert.equal(typeof row.value, "string");
    assert.equal(typeof row.source, "string");
    assert.equal(typeof row.ageMs, "number");
    assert.equal(typeof row.tookMs, "number");
    assert.equal(typeof row.fresh, "boolean");
    assert.ok(row.ageMs >= 0, "an age is never negative");
  }
});

await test("an absent segment says why, and the reasons are distinguishable", () => {
  // FR-017: "not applicable here" and "the source failed" are different
  // answers, and a blank cell says neither.
  const report = buildReport({}, {
    now: NOW,
    live: false,
    probe: {
      ...emptySources,
      getRtkSavings: () => {
        throw new Error("rtk exploded");
      },
    },
  });
  const by = Object.fromEntries(report.segments.map((s) => [s.key, s]));

  assert.equal(by.branch.rendered, false);
  assert.match(by.branch.reason, /not a git repository/);

  assert.equal(by.skills.rendered, false);
  assert.match(by.skills.reason, /activity window/);

  assert.equal(by.rtk.rendered, false);
  assert.match(by.rtk.reason, /source failed: rtk exploded/, "a failure must not read like an absence");

  for (const row of report.segments) {
    if (!row.rendered) assert.ok(row.reason && row.reason.length > 0, `${row.key} has no reason`);
  }
});

await test("a cached segment reports the cached reading and a live probe separately", () => {
  // The renderer never waits on `gh`. A single column would have to claim
  // the live result is what the line shows, which it is not.
  const report = buildReport(payload, { now: NOW, live: true, probe });
  const pr = report.segments.find((s) => s.key === "pr");
  // The probe returns gh's shape and the renderer normalizes it, so the
  // diagnostic reports the normalized review state rather than gh's wording.
  assert.match(pr.value, /^#4 open/, "the cached reading is what the line shows");
  assert.match(pr.value, /\(gh\)/, "and the diagnostic says which source answered");
  assert.ok("live" in pr, "the live probe must be reported alongside it");
  assert.equal(typeof pr.liveTookMs, "number");

  const context = report.segments.find((s) => s.key === "context");
  assert.equal("live" in context, false, "a payload segment has nothing to probe");
});

// specs/083-statusline-info -----------------------------------------------------

const rowOf = (over, key, { sources = {}, env = {} } = {}) => {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const report = buildReport({ ...payload, ...over }, { now: NOW, live: false, probe: { ...probe, ...sources } });
    return { row: report.segments.find((s) => s.key === key), report };
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
};
const NAME = "Quiet harbour notes";
const cacheBlock = (over = {}) => ({ prompt_cache: { caching_observed: true, warm: true, ttl: "1h", expires_at: null, hit_ratio: 0.82, ...over } });
const CREDITS = { getUsageCredits: () => ({ enabled: true, pct: 40, daily: null, weekly: null, reached: false, fetchedAt: NOW }) };

await test("the background jobs' source is named, and so is what only takes spare columns", () => {
  const { row, report } = rowOf({}, "activity");
  assert.match(row.note, /agents and shells .*transcript/);
  assert.match(row.note, /spare columns/);
  assert.match(formatReport(report), /^activity: .*transcript/m);
  assert.equal(report.segments.find((s) => s.key === "model").note, undefined);
});

await test("the session name says it is off by default and which setting turns it on, without printing the name", () => {
  const { row, report } = rowOf({ session_name: NAME }, "sessionName");
  assert.equal(row.rendered, false);
  assert.match(row.reason, /off by default/);
  assert.match(row.reason, /CLAUDE_STATUSLINE_SESSION_NAME=on/);
  assert.ok(!JSON.stringify(report).includes(NAME), "a name that is switched off is not in the report either");
});

await test("the session name says so when it is on and the payload has none, or something else switched it off", () => {
  const on = { CLAUDE_STATUSLINE_SESSION_NAME: "on" };
  assert.match(rowOf({}, "sessionName", { env: on }).row.reason, /no name in the payload/);
  const shown = rowOf({ session_name: NAME }, "sessionName", { env: on }).row;
  assert.equal(shown.value, NAME);
  assert.match(shown.note, /session_name/);
  const omitted = rowOf({ session_name: NAME }, "sessionName", { env: { ...on, CLAUDE_STATUSLINE_OMIT: "sessionName" } });
  assert.equal(omitted.row.reason, "switched off by the arrangement");
  assert.ok(!JSON.stringify(omitted.report).includes(NAME));
});

await test("the cache ratio names its source, and each reason it can be missing", () => {
  const drawn = rowOf(cacheBlock(), "cacheHit").row;
  assert.match(drawn.value, /82%/);
  assert.match(drawn.note, /prompt_cache\.hit_ratio/);
  assert.match(drawn.note, /spare columns/);
  assert.match(rowOf(cacheBlock({ hit_ratio: null }), "cacheHit").row.reason, /no prompt_cache\.hit_ratio/);
  assert.match(rowOf({}, "cacheHit").row.reason, /no prompt_cache\.hit_ratio/);
  assert.match(rowOf(cacheBlock({ caching_observed: false }), "cacheHit").row.reason, /caching has not been observed/);
  assert.match(rowOf({ ...cacheBlock(), codex: { plan_type: "pro" } }, "cacheHit").row.reason, /Claude Code only/);
  const credits = rowOf(cacheBlock(), "cacheHit", { sources: CREDITS }).row;
  assert.match(credits.value, /82%/);
  assert.doesNotMatch(credits.note, /spare columns/);
  assert.match(rowOf(cacheBlock(), "promptCache", { sources: CREDITS }).row.note, /spare columns/);
});

await test("the doctor asks the registry which accounts only offer the ratio spare columns", () => {
  const rule = segment("cacheHit").spare;
  const { when } = rule;
  const unseen = cacheBlock({ caching_observed: false });
  try {
    rule.when = "withCredits";
    assert.match(rowOf(unseen, "cacheHit").row.value, /82%/, "without credits the ratio is in the base fit, so nothing bars it");
    assert.match(rowOf(unseen, "cacheHit", { sources: CREDITS }).row.reason, /caching has not been observed/);
  } finally {
    rule.when = when;
  }
});

await test("a segment that is off by default names its own setting, or none when it has none", () => {
  const row = (over) => ({ key: "x", on: false, ...over });
  assert.match(offReason(row({ setting: "SOME_SETTING=1" }), null), /^off by default; SOME_SETTING=1 draws it/);
  const without = offReason(row(), null);
  assert.match(without, /^off by default; .*arrangement/);
  assert.doesNotMatch(without, /CLAUDE_STATUSLINE|undefined/);
  assert.equal(offReason(row(), { segments: { x: { on: false } } }), "switched off by the arrangement");
  assert.equal(offReason({ key: "x" }, null), "switched off by the arrangement");
  assert.equal(segment("sessionName").setting, "CLAUDE_STATUSLINE_SESSION_NAME=on");
});

await test("the report states the redraw cost and each rendered row's width", () => {
  const report = buildReport(payload, { now: NOW, live: false, probe });
  assert.equal(typeof report.elapsedMs, "number");
  assert.equal(report.budgets.redrawMs, 300);
  assert.ok(report.rows.length >= 3);
  // The diagnostic renders at the terminal's width, like the bar does, so
  // that is what its rows are measured against.
  const limit = Number(process.env.COLUMNS) || 120;
  for (const row of report.rows) {
    assert.ok(row.width > 0 && row.width <= limit, `row ${row.row} is ${row.width} columns`);
  }
});

await test("the table form prints one line per segment", () => {
  const report = buildReport(payload, { now: NOW, live: false, probe });
  const text = formatReport(report);
  for (const row of report.segments) {
    assert.ok(text.includes(row.key), `${row.key} is missing from the printed table`);
  }
});

await test("--json parses, and doctor exits 0 whatever it found", () => {
  const r = spawnSync(process.execPath, [CLI, "doctor", "--json"], {
    input: "{}",
    encoding: "utf8",
    env: { ...process.env, CLAUDE_STATUSLINE_NO_REFRESH: "1" },
  });
  assert.equal(r.status, 0);
  const parsed = JSON.parse(r.stdout);
  assert.ok(Array.isArray(parsed.segments));
  assert.ok(parsed.segments.length >= 15);
});

// A diagnostic that prints nothing forever is worse than no diagnostic. The
// TTY guard in `readStdin` misses the case that actually bit: stdin is a pipe
// or socket that is open and idle, which is what a wrapper script, a CI step,
// `nohup` or an editor's task runner hands it. One `doctor` was found asleep
// on that for eight hours. The payload is optional, so the wait is bounded.
await test("doctor answers even when stdin is open and never closes", async () => {
  const child = spawn(process.execPath, [CLI, "doctor"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CLAUDE_STATUSLINE_NO_REFRESH: "1" },
  });
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  // stdin is deliberately left open: nothing is written and nothing is ended.

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("doctor was still waiting on stdin after 10s"));
    }, 10_000);
    child.on("close", (c) => {
      clearTimeout(timer);
      resolve(c);
    });
  });
  assert.equal(code, 0);
  assert.match(stdout, /working directory/, "it reported without the payload it never got");
});
