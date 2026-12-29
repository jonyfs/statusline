import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, statSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { test, stripAnsi } from "../test-harness.js";
import { opencodePayload, opencodeActivity, opencodeSnapshotV2, opencodeSessionV2 } from "../../src/opencodePayload.js";
import { parseAnsi } from "../../src/opencode/ansi.js";
import { createPlugin } from "../../src/opencode/plugin.js";
import { sleep, until, fakeSpawn } from "./fixtures/fakeSpawn.js";
import { makeHome, withHome } from "./fixtures/home.js";
import { detectHarness } from "../../src/harness.js";
import { renderPayload } from "../../src/render.js";
import { installHarness, uninstallHarness, harnessStatus } from "../../src/install.js";
import { harnessLine } from "../../src/doctor.js";
import { OPENCODE_PLUGIN_PATH, isOurEntry } from "../../src/opencodeConfig.js";

// specs/038-opencode. The snapshot below has the shape the plugin takes from
// OpenCode 1.18.35's api.state, with the figures of a real session on this
// machine: Kimi K2.7 Code through OpenCode Go, 149.7K tokens of a 262144
// window, which OpenCode's own sidebar showed as 57%.

const NOW = Date.parse("2026-10-06T12:00:00Z");

const PROVIDERS = [
  {
    id: "opencode-go",
    models: {
      "kimi-k2.7-code": { id: "kimi-k2.7-code", name: "Kimi K2.7 Code", limit: { context: 262144, output: 32768 } },
      "no-limit": { id: "no-limit", name: "No Limit" },
    },
  },
];

const assistant = (tokens, extra = {}) => ({
  id: "msg_a",
  role: "assistant",
  providerID: "opencode-go",
  modelID: "kimi-k2.7-code",
  tokens: { input: 1200, output: 800, reasoning: 0, cache: { read: 147700, write: 0 }, ...tokens },
  cost: 0.01,
  ...extra,
});

const SNAPSHOT = {
  version: "1.18.35",
  directory: "/Users/dev/projects/statusline",
  worktree: "/Users/dev/projects/statusline",
  branch: "feat/opencode",
  providers: PROVIDERS,
  session: {
    id: "ses_abc",
    cost: 3.25,
    time: { created: NOW - 65 * 60_000, updated: NOW },
    summary: { additions: 12, deletions: 3, files: 2 },
  },
  messages: [
    { id: "msg_u", role: "user", model: { providerID: "opencode-go", modelID: "kimi-k2.7-code", variant: "high" } },
    assistant({}),
    assistant({ output: 0 }, { id: "msg_streaming" }),
  ],
  status: { type: "busy" },
  todos: [
    { content: "Write the spec", status: "completed" },
    { content: "Run tests to verify changes", status: "in_progress" },
    { content: "Ship", status: "pending" },
  ],
};

// The payload (T001) ---------------------------------------------------------

await test("a session maps to Claude Code's payload, with OpenCode's own figures", () => {
  const p = opencodePayload(SNAPSHOT, { now: NOW });
  assert.equal(detectHarness(p), "opencode");
  assert.equal(p.session_id, "opencode-ses_abc");
  assert.equal(p.cwd, "/Users/dev/projects/statusline");
  assert.deepEqual(p.model, { id: "kimi-k2.7-code", display_name: "Kimi K2.7 Code" });
  assert.equal(p.context_window.context_window_size, 262144);
  // The last message with output, as OpenCode's sidebar counts it.
  assert.equal(Math.round(p.context_window.used_percentage), Math.round((149700 / 262144) * 100));
  assert.equal(p.cost.total_cost_usd, 3.25);
  assert.equal(p.cost.total_duration_ms, 65 * 60_000);
  assert.equal(p.cost.total_lines_added, 12);
  assert.equal(p.cost.total_lines_removed, 3);
  assert.equal(p.rate_limits, undefined, "OpenCode reports no usage windows");
});

await test("the effort is the message's variant", () => {
  const withVariant = opencodePayload(
    { ...SNAPSHOT, messages: [assistant({}, { variant: "max" })] },
    { now: NOW }
  );
  assert.deepEqual(withVariant.effort, { level: "max" });
  const fromUser = opencodePayload({ ...SNAPSHOT, messages: [SNAPSHOT.messages[0]] }, { now: NOW });
  assert.deepEqual(fromUser.effort, { level: "high" });
  assert.deepEqual(fromUser.model, { id: "kimi-k2.7-code", display_name: "Kimi K2.7 Code" });
  assert.equal(fromUser.context_window, undefined, "no answer yet, so no context figure");
});

await test("a model without a context limit has a name but no share", () => {
  const p = opencodePayload({ ...SNAPSHOT, messages: [assistant({}, { modelID: "no-limit" })] }, { now: NOW });
  assert.equal(p.model.display_name, "No Limit");
  assert.equal(p.context_window, undefined);
  const unknown = opencodePayload({ ...SNAPSHOT, messages: [assistant({}, { modelID: "gone" })] }, { now: NOW });
  assert.deepEqual(unknown.model, { id: "gone", display_name: "gone" });
  assert.equal(unknown.context_window, undefined);
});

await test("the home screen, with no session, is a directory and nothing invented", () => {
  const p = opencodePayload({ version: "1.18.35", directory: "/Users/dev/x", worktree: "/", providers: PROVIDERS }, { now: NOW });
  assert.equal(p.session_id, undefined);
  assert.equal(p.model, undefined);
  assert.equal(p.cost, undefined);
  assert.equal(p.workspace.project_dir, undefined, "a worktree of / is no project");
  assert.equal(p.opencode.activity.working, false);
  assert.equal(p.opencode.activity.todos, null);
  assert.deepEqual(opencodePayload(null).opencode.activity.skills, []);
});

await test("working means busy or retrying, and the todo list reads as the bar's", () => {
  assert.equal(opencodeActivity({ status: { type: "busy" } }).working, true);
  assert.equal(opencodeActivity({ status: { type: "retry", attempt: 2 } }).working, true);
  assert.equal(opencodeActivity({ status: { type: "idle" } }).working, false);
  assert.deepEqual(opencodeActivity(SNAPSHOT).todos, { done: 1, total: 3, current: "Run tests to verify changes" });
});

// The bar (T004) -------------------------------------------------------------

const NO_SOURCES = {
  getGitInfo: () => null,
  getPrInfo: () => null,
  getRemoteUrl: () => null,
  getCiStatus: () => null,
  getActiveSkills: () => [],
  getActiveSkillsTrueCount: () => 0,
  subagentActivity: () => [],
  getSessionActivity: () => ({ skills: ["from-claude"], todos: null, working: false }),
  getRtkSavings: () => null,
  getDirUrl: () => null,
  maybeStartUpdateCheck: () => false,
  getUpdateNotice: () => null,
  getGateRuns: () => null,
  isRepo: () => false,
  readTty: () => null,
  copilotSettings: () => ({}),
  getCopilotQuota: () => null,
};
const draw = (payload) =>
  stripAnsi(
    renderPayload(payload, {
      sources: NO_SOURCES,
      trackChanges: false,
      now: NOW,
      maxWidth: 200,
      maxHeight: 10,
      layout: { arrangement: null, origin: "default", path: null, error: null },
      samples: [],
    })
  );

await test("the bar under OpenCode: model, context, todo and working, and no window chips", () => {
  const out = draw(opencodePayload(SNAPSHOT, { now: NOW }));
  assert.match(out, /Kimi K2\.7 Code/);
  assert.match(out, /󰧑\s+(?:[\uEE00-\uEE05]{5}\s+|[|.]{5}\s+)?[\uF40C!]?57%/);
  assert.match(out, /Run tests to verify changes \(1\/3\)/);
  assert.match(out, /working/);
  assert.doesNotMatch(out, /5h |7d |\?%/);
  assert.doesNotMatch(out, /from-claude/, "the activity is OpenCode's, not the probe's");
});

await test("before the first answer the model chip says the model, or OpenCode, never Claude", () => {
  const home = draw(opencodePayload({ directory: "/Users/dev/x", version: "1.18.35" }, { now: NOW }));
  assert.match(home, /OpenCode/);
  assert.doesNotMatch(home, /Claude/);
});

// ANSI (T002) ----------------------------------------------------------------

await test("the bar's escapes become coloured runs, and links keep only their text", () => {
  const lines = parseAnsi(
    "\x1b[48;2;69;71;90m\x1b[38;2;205;214;244m\x1b]8;;file:///x\x07 dir \x1b]8;;\x07\x1b[0m plain\n" +
      "\x1b[38;2;166;227;161mgreen\x1b[39m default\x1b[1m\x1b[2K\n\n"
  );
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], [
    { text: " dir ", fg: "#cdd6f4", bg: "#45475a" },
    { text: " plain", fg: null, bg: null },
  ]);
  assert.deepEqual(lines[1], [
    { text: "green", fg: "#a6e3a1", bg: null },
    { text: " default", fg: null, bg: null },
  ]);
});

await test("control characters and unknown escapes never reach the screen as text", () => {
  const lines = parseAnsi("a\x07b\x1b[5Ac\x1b(Bd\re\x1b]0;title\x1b\\f");
  assert.equal(lines.map((l) => l.map((r) => r.text).join("")).join("|"), "abcdef");
});

// Install (T008, T010) -------------------------------------------------------

function ocHome() {
  const root = mkdtempSync(path.join(os.tmpdir(), "statusline-038-"));
  const dir = path.join(root, "opencode");
  mkdirSync(dir);
  return { env: { XDG_CONFIG_HOME: root }, dir, file: path.join(dir, "tui.json") };
}

await test("install creates tui.json with one entry, and uninstall removes the file it created", () => {
  const h = ocHome();
  const r = installHarness("opencode", { env: h.env });
  assert.equal(r.ok, true);
  assert.equal(r.entry, "added");
  const cfg = JSON.parse(readFileSync(h.file, "utf8"));
  assert.deepEqual(cfg.plugin, [OPENCODE_PLUGIN_PATH]);
  assert.equal(installHarness("opencode", { env: h.env }).entry, "present", "a second install changes nothing");
  assert.equal(harnessStatus({ env: { ...h.env, CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }).find((x) => x.harness === "opencode").configured, true);
  const u = uninstallHarness("opencode", { env: h.env });
  assert.equal(u.changed, true);
  assert.equal(existsSync(h.file), false);
});

await test("install keeps every other entry, and uninstall restores the same bytes", () => {
  const h = ocHome();
  const original = '{\n  "$schema": "https://opencode.ai/tui.json",\n  "theme": "tokyonight",\n  "plugin": [["@renjfk/opencode-voice", { "model": "x" }]]\n}\n';
  writeFileSync(h.file, original);
  const r = installHarness("opencode", { env: h.env });
  assert.ok(r.backupPath && existsSync(r.backupPath));
  const cfg = JSON.parse(readFileSync(h.file, "utf8"));
  assert.equal(cfg.theme, "tokyonight");
  assert.deepEqual(cfg.plugin, [["@renjfk/opencode-voice", { model: "x" }], OPENCODE_PLUGIN_PATH]);
  uninstallHarness("opencode", { env: h.env });
  assert.equal(readFileSync(h.file, "utf8"), original);
});

/** The entry of a clone at a release up to 1.70, which had no manifest beside the .tsx file. */
function oldCloneEntry() {
  const clone = mkdtempSync(path.join(os.tmpdir(), "statusline-old-"));
  writeFileSync(path.join(clone, "package.json"), '{"name": "@jonfys/statusline"}');
  return path.join(clone, "src", "opencode", "tui.tsx");
}

await test("an entry from another clone is replaced, and one edited after install is removed alone", () => {
  const h = ocHome();
  writeFileSync(h.file, JSON.stringify({ plugin: [oldCloneEntry(), "other"] }));
  assert.equal(installHarness("opencode", { env: h.env }).entry, "updated");
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")).plugin, ["other", OPENCODE_PLUGIN_PATH]);
  const cfg = JSON.parse(readFileSync(h.file, "utf8"));
  cfg.theme = "added later";
  writeFileSync(h.file, JSON.stringify(cfg));
  uninstallHarness("opencode", { env: h.env });
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")), { plugin: ["other"], theme: "added later" });
});

await test("install refuses without OpenCode, on invalid JSON, or on a plugin key that is not a list", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "statusline-038-"));
  assert.match(installHarness("opencode", { env: { XDG_CONFIG_HOME: root } }).reason, /OpenCode is not set up here/);
  const h = ocHome();
  writeFileSync(h.file, "{ not json");
  assert.equal(installHarness("opencode", { env: h.env }).ok, false);
  assert.equal(readFileSync(h.file, "utf8"), "{ not json");
  writeFileSync(h.file, '{ "plugin": "x" }');
  assert.match(installHarness("opencode", { env: h.env }).reason, /not a list/);
});

await test("comments are noted, and only entries for this plugin's file count as ours", () => {
  const h = ocHome();
  writeFileSync(h.file, '// mine\n{ "plugin": [] }\n');
  const r = installHarness("opencode", { env: h.env });
  assert.match(r.notes[0], /had comments/);
  assert.equal(isOurEntry(["file://" + OPENCODE_PLUGIN_PATH, {}]), true);
  assert.equal(isOurEntry("./plugins/demo.tsx"), false);
  assert.equal(isOurEntry(42), false);
  assert.equal(uninstallHarness("opencode", { env: ocHome().env }).changed, false);
});

await test("edits made between two installs survive the uninstall, and the file keeps its permissions", () => {
  const h = ocHome();
  writeFileSync(h.file, JSON.stringify({ theme: "dark" }));
  if (process.platform !== "win32") chmodSync(h.file, 0o600);
  installHarness("opencode", { env: h.env });
  const cfg = JSON.parse(readFileSync(h.file, "utf8"));
  writeFileSync(h.file, JSON.stringify({ ...cfg, plugin: [oldCloneEntry()], added: "later" }));
  assert.equal(installHarness("opencode", { env: h.env }).entry, "updated");
  uninstallHarness("opencode", { env: h.env });
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")), { theme: "dark", added: "later", plugin: [] });
  if (process.platform !== "win32") assert.equal(statSync(h.file).mode & 0o777, 0o600);
});

// OpenCode 2.x (specs/084-omp) --------------------------------------------------
//
// The shapes below are what OpenCode 2.5.1 hands a TUI plugin's setup(ctx).

const LOCATION = { directory: "/Users/dev/projects/statusline", project: { id: "p", directory: "/Users/dev/projects/statusline" } };
const MODEL = { id: "kimi-k2.7-code", providerID: "opencode-go", name: "Kimi K2.7 Code", limit: { context: 262144, output: 32768 } };
const answered = (tokens, extra = {}) => ({
  id: "msg_a",
  type: "assistant",
  model: { id: "kimi-k2.7-code", providerID: "opencode-go", variant: "high" },
  tokens: { input: 1200, output: 800, reasoning: 0, cache: { read: 147700, write: 0 }, ...tokens },
  ...extra,
});

function v2Context({ route = { type: "session", sessionID: "ses_abc" }, messages = [], status = "running", session = {} } = {}) {
  const info = {
    id: "ses_abc",
    cost: 1,
    model: { id: "kimi-k2.7-code", providerID: "opencode-go", variant: "default" },
    time: { created: NOW - 65 * 60_000, updated: NOW },
    location: { directory: LOCATION.directory },
    ...session,
  };
  return {
    app: { version: "2.5.1" },
    location: LOCATION,
    ui: { router: { current: () => route } },
    data: {
      session: { get: (id) => (id === "ses_abc" ? info : undefined), cost: () => 3.25, status: () => status, message: { list: () => messages } },
      location: { info: () => LOCATION, model: { list: () => [MODEL] } },
    },
  };
}

await test("OpenCode 2: a session maps to the same payload, with the cost its sidebar shows", () => {
  const p = opencodePayload(opencodeSnapshotV2(v2Context({ messages: [{ id: "u", type: "user" }, answered({}), { id: "i", type: "idle" }] })), { now: NOW });
  assert.equal(p.version, "2.5.1");
  assert.equal(p.session_id, "opencode-ses_abc");
  assert.equal(p.cwd, LOCATION.directory);
  assert.equal(p.workspace.project_dir, LOCATION.directory);
  assert.deepEqual(p.model, { id: "kimi-k2.7-code", display_name: "Kimi K2.7 Code" });
  assert.deepEqual(p.effort, { level: "high" });
  assert.equal(Math.round(p.context_window.used_percentage), 57);
  assert.equal(p.cost.total_cost_usd, 3.25);
  assert.equal(p.cost.total_duration_ms, 65 * 60_000);
  assert.equal(p.opencode.activity.working, true);
});

await test("OpenCode 2: before the first answer the session's model is named, and its default variant is no effort", () => {
  const p = opencodePayload(opencodeSnapshotV2(v2Context({ status: "idle" })), { now: NOW });
  assert.equal(p.model.display_name, "Kimi K2.7 Code");
  assert.equal(p.effort, undefined);
  assert.equal(p.context_window, undefined);
  assert.equal(p.opencode.activity.working, false);
});

await test("OpenCode 2: context starts over after a compaction, and stops at a reverted message", () => {
  const compacted = v2Context({ messages: [answered({}), { id: "c", type: "compaction", status: "completed" }] });
  assert.equal(opencodePayload(opencodeSnapshotV2(compacted)).context_window, undefined);
  const running = v2Context({ messages: [answered({}), { id: "c", type: "compaction", status: "running" }] });
  assert.equal(Math.round(opencodePayload(opencodeSnapshotV2(running)).context_window.used_percentage), 57);
  const reverted = v2Context({ messages: [answered({}), { id: "u2", type: "user" }, answered({ input: 90000 }, { id: "msg_b" })], session: { revert: { messageID: "u2" } } });
  assert.equal(Math.round(opencodePayload(opencodeSnapshotV2(reverted)).context_window.used_percentage), 57);
});

await test("OpenCode 2: the home screen is a directory with nothing of the last session, and a missing call never throws", () => {
  const home = opencodePayload(opencodeSnapshotV2(v2Context({ route: { type: "home" }, messages: [answered({})] })));
  assert.equal(home.cwd, LOCATION.directory);
  for (const key of ["session_id", "model", "effort", "context_window", "cost"]) assert.equal(home[key], undefined, key);
  assert.equal(home.opencode.activity.working, false);
  assert.deepEqual(Object.keys(opencodePayload(opencodeSnapshotV2({}))), ["opencode"]);
  assert.equal(opencodeSessionV2({ ui: { router: { current: () => { throw new Error("gone"); } } } }), null);
});

await test("the plugin's folder says which file is its TUI entry, for both OpenCode versions", () => {
  const manifest = JSON.parse(readFileSync(path.join(OPENCODE_PLUGIN_PATH, "package.json"), "utf8"));
  assert.equal(manifest.type, "module");
  assert.ok(existsSync(path.join(OPENCODE_PLUGIN_PATH, manifest.exports["./tui"])));
});

await test("with OpenCode 2's cli.json, install edits it and uninstall restores the same bytes", () => {
  const h = ocHome();
  const cli = path.join(h.dir, "cli.json");
  const original = '{\n  "theme": {"name": "nord"},\n  "plugins": [{"package": "x", "options": {"a": 1}}, "-opencode.btw"]\n}\n';
  writeFileSync(cli, original);
  const r = installHarness("opencode", { env: h.env });
  assert.equal(r.file, cli);
  assert.equal(existsSync(h.file), false, "tui.json is not created beside it");
  assert.deepEqual(JSON.parse(readFileSync(cli, "utf8")).plugins, [{ package: "x", options: { a: 1 } }, "-opencode.btw", OPENCODE_PLUGIN_PATH]);
  assert.equal(installHarness("opencode", { env: h.env }).entry, "present");
  uninstallHarness("opencode", { env: h.env });
  assert.equal(readFileSync(cli, "utf8"), original);
});

const ocStatus = (h) => harnessStatus({ env: { ...h.env, CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }).find((x) => x.harness === "opencode");

await test("after OpenCode 2 copies tui.json into cli.json, status reads cli.json and uninstall clears both", () => {
  const h = ocHome();
  const cli = path.join(h.dir, "cli.json");
  installHarness("opencode", { env: h.env });
  writeFileSync(cli, JSON.stringify({ plugins: [OPENCODE_PLUGIN_PATH, "other"] }));
  assert.equal(ocStatus(h).file, cli);
  assert.equal(ocStatus(h).current, true);
  assert.equal(uninstallHarness("opencode", { env: h.env }).changed, true);
  assert.equal(existsSync(h.file), false, "the tui.json install created is gone");
  assert.deepEqual(JSON.parse(readFileSync(cli, "utf8")).plugins, ["other"]);
  assert.equal(ocStatus(h).configured, false);
});

await test("an entry for the file, as releases up to 1.70 wrote it, is out of date and install points it at the folder", () => {
  const h = ocHome();
  const cli = path.join(h.dir, "cli.json");
  const old = path.join(OPENCODE_PLUGIN_PATH, "tui.tsx");
  writeFileSync(cli, JSON.stringify({ plugins: [{ package: old, options: { node: "/n" } }] }));
  writeFileSync(h.file, JSON.stringify({ plugin: [[old, { node: "/n" }]] }));
  assert.deepEqual([ocStatus(h).configured, ocStatus(h).current], [true, false]);
  assert.equal(installHarness("opencode", { env: h.env }).entry, "updated");
  assert.deepEqual(JSON.parse(readFileSync(cli, "utf8")).plugins, [{ package: OPENCODE_PLUGIN_PATH, options: { node: "/n" } }]);
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")).plugin, [[OPENCODE_PLUGIN_PATH, { node: "/n" }]]);
  assert.equal(ocStatus(h).current, true);
});

await test("a file install cannot edit stops it before either file changes", () => {
  const h = ocHome();
  writeFileSync(h.file, '{"plugin": []}');
  writeFileSync(path.join(h.dir, "cli.json"), '{"plugins": "x"}');
  assert.match(installHarness("opencode", { env: h.env }).reason, /cli\.json has a "plugins" key that is not a list/);
  assert.equal(readFileSync(h.file, "utf8"), '{"plugin": []}');
});

await test("someone else's src/opencode folder is not this plugin", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "statusline-084-"));
  const dir = path.join(root, "src", "opencode");
  mkdirSync(dir, { recursive: true });
  assert.equal(isOurEntry(dir), false);
  writeFileSync(path.join(dir, "package.json"), '{"name": "theirs"}');
  assert.equal(isOurEntry(dir), false);
  writeFileSync(path.join(dir, "package.json"), readFileSync(path.join(OPENCODE_PLUGIN_PATH, "package.json")));
  assert.equal(isOurEntry(dir), true, "another clone of this plugin");
});

await test("doctor says when OpenCode's entry is out of date", () => {
  const h = { harness: "opencode", home: "/c", configured: true };
  assert.doesNotMatch(harnessLine({ ...h, current: true }), /out of date/);
  assert.match(harnessLine({ ...h, current: false }), /entry is out of date.*install --harness opencode/);
});
await test("a string that holds comment marks is not a comment, and real comments still go", () => {
  const h = ocHome();
  const cli = path.join(h.dir, "cli.json");
  const options = { include: "src/**/x/*.ts", url: "https://x.dev/a", odd: 'a \\" // b' };
  writeFileSync(cli, JSON.stringify({ plugins: [{ package: "x", options }] }));
  assert.deepEqual(installHarness("opencode", { env: h.env }).notes, []);
  assert.deepEqual(JSON.parse(readFileSync(cli, "utf8")).plugins[0].options, options);
  writeFileSync(cli, `{\n  // one\n  "plugins": [ /* two */ {"package": "x", "options": ${JSON.stringify(options)}}] // three\n}\n`);
  assert.equal(installHarness("opencode", { env: h.env }).notes.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(cli, "utf8")).plugins[0].options, options);
});

await test("another plugin whose path ends the same way stays, and install names it", () => {
  const h = ocHome();
  const other = "/x/src/opencode/tui.tsx";
  writeFileSync(h.file, JSON.stringify({ plugin: [other] }));
  const r = installHarness("opencode", { env: h.env });
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")).plugin, [other, OPENCODE_PLUGIN_PATH]);
  assert.ok(r.notes.some((n) => n.includes(other)));
  writeFileSync(h.file, JSON.stringify({ plugin: [other, OPENCODE_PLUGIN_PATH], edited: true }));
  uninstallHarness("opencode", { env: h.env });
  assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")).plugin, [other]);
});

await test("the entry a 1.70 install recorded is ours even when its clone is gone", async () => {
  await withHome(makeHome(), () => {
    const h = ocHome();
    const old = "/gone/src/opencode/tui.tsx";
    const original = '{"theme": "nord"}';
    const written = JSON.stringify({ theme: "nord", plugin: [old] }, null, 2) + "\n";
    writeFileSync(h.file, written);
    const record = path.join(os.homedir(), ".claude", "statusline", "opencode-config.json");
    mkdirSync(path.dirname(record), { recursive: true });
    writeFileSync(record, JSON.stringify({ file: h.file, created: false, original, written }));
    const r = installHarness("opencode", { env: h.env });
    assert.equal(r.entry, "updated");
    assert.deepEqual(JSON.parse(readFileSync(h.file, "utf8")).plugin, [OPENCODE_PLUGIN_PATH]);
    uninstallHarness("opencode", { env: h.env });
    assert.equal(readFileSync(h.file, "utf8"), original);
  });
});

await test("a config deleted between two installs can still be uninstalled", () => {
  const h = ocHome();
  writeFileSync(h.file, JSON.stringify({ plugin: [path.join(OPENCODE_PLUGIN_PATH, "tui.tsx")] }));
  installHarness("opencode", { env: h.env });
  rmSync(h.file);
  installHarness("opencode", { env: h.env });
  const r = uninstallHarness("opencode", { env: h.env });
  assert.equal(r.changed, true, r.reason);
  assert.equal(existsSync(h.file), false, "install created it the second time");
});

await test("a config that does not parse is refused without printing what it holds", () => {
  const h = ocHome();
  const cli = path.join(h.dir, "cli.json");
  writeFileSync(cli, `{"apiKey": 'sk-FAKE1'}`);
  const r = installHarness("opencode", { env: h.env });
  assert.equal(r.ok, false);
  assert.match(r.reason, /cli\.json.*not valid JSON/);
  assert.doesNotMatch(r.reason + uninstallHarness("opencode", { env: h.env }).reason, /apiKey|sk-/);
});

// The plugin inside each version. tui.tsx adds only the view, which needs
// OpenCode's own JSX runtime.

const pluginOn = () => {
  const fake = fakeSpawn();
  const shown = [];
  const view = () => "view";
  const plugin = createPlugin(() => ({ set: (rows) => shown.push(rows), view }), { spawnChild: fake.spawnChild, debounceMs: 1, watchMs: 5, node: "/bin/node" });
  return { ...fake, shown, view, plugin };
};
const textOf = (rows) => rows?.map((line) => line.map((run) => run.text).join("")).join("\n");

await test("OpenCode 2: setup draws in the app slot, follows its events and session, and cleans up", async () => {
  const p = pluginOn();
  const off = [];
  let listener, slot;
  const ctx = v2Context({ messages: [answered({})] });
  ctx.ui.slot = (s) => ((slot = s), () => off.push("slot"));
  ctx.data.listen = (fn) => ((listener = fn), () => off.push("events"));
  const cleanup = p.plugin.setup(ctx);
  try {
    assert.deepEqual([slot.append, slot.render], ["app", p.view]);
    await until("first render", () => p.children.length === 1);
    assert.equal(p.children[0].payload.session_id, "opencode-ses_abc");
    p.children[0].answer("one\n");
    assert.equal(textOf(p.shown.at(-1)), "one");
    listener({ details: { type: "session.message.delta" } });
    await sleep(30);
    assert.equal(p.children.length, 1, "a piece of an answer is no reason to draw");
    listener({ details: { type: "session.idle" } });
    await until("render after an event", () => p.children.length === 2);
    p.children[1].answer("two\n");
    ctx.ui.router.current = () => ({ type: "home" });
    await until("the old session's bar is gone", () => p.shown.at(-1).length === 0);
    await until("render of the home screen", () => p.children.length === 3);
  } finally {
    cleanup();
  }
  assert.equal(p.children[2].killed, true);
  assert.deepEqual(off.sort(), ["events", "slot"]);
  listener({ details: { type: "session.idle" } });
  await sleep(30);
  assert.equal(p.children.length, 3);
});

await test("OpenCode 1: tui draws in app_bottom, follows its events and stops on dispose", async () => {
  const p = pluginOn();
  const on = {};
  let dispose, slots;
  await p.plugin.tui({
    app: { version: "1.18.35" },
    route: { current: { name: "home" } },
    state: { path: { directory: "/", worktree: "/" }, provider: PROVIDERS },
    renderer: { width: 100 },
    event: { on: (type, fn) => (on[type] = fn) },
    lifecycle: { onDispose: (fn) => (dispose = fn) },
    slots: { register: (r) => (slots = r.slots) },
  }, {});
  try {
    assert.equal(slots.app_bottom, p.view);
    await until("first render", () => p.children.length === 1);
    assert.equal(p.children[0].options.env.COLUMNS, "98");
    p.children[0].answer("one\n");
    on["message.updated"]();
    await until("render after an event", () => p.children.length === 2);
  } finally {
    dispose();
  }
  assert.equal(p.children[1].killed, true);
});
