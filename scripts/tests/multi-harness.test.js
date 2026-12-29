import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { test, stripAnsi } from "../test-harness.js";
import { renderPayload } from "../../src/render.js";
import { detectHarness } from "../../src/harness.js";
import { copilotSessionActivity } from "../../src/copilotEvents.js";
import { setCodexStatusLine, removeCodexStatusLine, CODEX_ITEMS } from "../../src/codexConfig.js";
import { installHarness, uninstallHarness, harnessStatus } from "../../src/install.js";
import { emptySources, fullPayload } from "./fixtures/sources.js";
import { G, PLAIN, re } from "./glyphs.js";

// specs/029-multi-harness. The Copilot payload here is the one Copilot CLI
// 1.0.80 sent to a capture script on 2026-10-01, with figures filled in.

const NOW = Date.parse("2026-10-01T12:00:00.000Z");
const WIDE = { maxWidth: 400, maxHeight: 40 };
const fixture = JSON.parse(readFileSync(new URL("./fixtures/copilot-payload.json", import.meta.url), "utf8"));

function eventsDir(events) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "statusline-copilot-session-"));
  writeFileSync(path.join(dir, "events.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return dir;
}
const at = (secondsAgo) => new Date(NOW - secondsAgo * 1000).toISOString();
const copilot = (over = {}, events = []) => ({ ...fixture, transcript_path: eventsDir(events), ...over });
const render = (payload, opts = {}) =>
  stripAnsi(renderPayload(payload, { sources: emptySources, trackChanges: false, now: NOW, ...WIDE, ...opts }));

// Detection -------------------------------------------------------------

await test("Copilot is recognised by its loader's variable or by its payload, and nothing else is", () => {
  assert.equal(detectHarness({}, { COPILOT_CLI_BINARY_VERSION: "1.0.80" }), "copilot");
  assert.equal(detectHarness({ ai_used: { total_nano_aiu: 0 } }, {}), "copilot");
  assert.equal(detectHarness({ allow_all_enabled: false }, {}), "claude", "a field alone is not a harness");
  assert.equal(detectHarness(fullPayload({ now: NOW }), {}), "claude");
  assert.equal(detectHarness({}, {}), "claude");
});

await test("a block this plugin built wins over an inherited Copilot variable", () => {
  const inherited = { COPILOT_CLI_BINARY_VERSION: "1.0.117" };
  for (const name of ["codex", "opencode", "omp"]) assert.equal(detectHarness({ [name]: {} }, inherited), name);
  for (const bad of [null, true, "x", []]) assert.equal(detectHarness({ codex: bad, opencode: bad, omp: bad }, {}), "claude");
  for (const partial of [null, undefined, "x", 3, []]) assert.equal(detectHarness(partial, {}), "claude");
});

await test("Claude Code started from Copilot's shell is still Claude Code", () => {
  const inherited = { COPILOT_CLI_BINARY_VERSION: "1.0.117" };
  assert.equal(detectHarness(fullPayload({ now: NOW }), inherited), "claude");
  assert.equal(detectHarness({ output_style: { name: "default" } }, inherited), "claude");
  assert.equal(detectHarness({ rate_limits: {} }, inherited), "claude");
  assert.equal(detectHarness(fixture, inherited), "copilot");
  assert.equal(detectHarness({ ...fixture, output_style: { name: "default" } }, inherited), "copilot", "ai_used is Copilot's alone");
});

await test("a payload with only its harness block invents no limit, cost or Claude model", () => {
  for (const name of ["codex", "opencode", "omp"]) {
    const out = render({ [name]: {} });
    assert.doesNotMatch(out, /Claude| 5h | 7d |\$|limit ~/, `${name}: ${out}`);
  }
});

// Story 1: rendering under Copilot ------------------------------------------

await test("under Copilot there are no chips for limits Copilot does not have", () => {
  const out = render(copilot());
  assert.doesNotMatch(out, / 5h | 7d |spend|%\/h|limit ~/, out);
  assert.match(out, /Auto/, "the model");
  assert.match(out, /󰧑\s+(?:[\uEE00-\uEE05]{5}\s+|[|.]{5}\s+)?[\uF40C!]?31%/, "the context figure");
  assert.doesNotMatch(out, /12m/, "a session under half an hour draws no duration");
});

await test("Copilot's premium requests and allow-all show only when they say something", () => {
  const out = render(copilot({ allow_all_enabled: true }));
  assert.match(out, re`${G.premium} 3 premium`);
  assert.match(out, re`${G.allowAll} allow all`);
  const quiet = render(copilot({ allow_all_enabled: false, cost: { ...fixture.cost, total_premium_requests: 0 } }));
  assert.doesNotMatch(quiet, /premium|allow all/);
  assert.equal(PLAIN.premium, "✦");
  assert.equal(PLAIN.allowAll, "⊘");
});

await test("Copilot's events give the skills and the working state", () => {
  const events = [
    { type: "session.start", data: {}, timestamp: at(600) },
    { type: "skill.invoked", data: { name: "code-review", source: "user" }, timestamp: at(120) },
    { type: "skill.invoked", data: { name: "humanizer", source: "user" }, timestamp: at(60) },
    { type: "assistant.turn_start", data: { turnId: "3" }, timestamp: at(40) },
  ];
  const activity = copilotSessionActivity(eventsDir(events), { now: NOW, limit: 3 });
  assert.deepEqual(activity.skills, ["humanizer", "code-review"]);
  assert.equal(activity.working, true, "an open turn is work in progress");
  const out = render(copilot({}, events));
  assert.match(out, /humanizer(?:, | \uE0B5 )code-review/);
  assert.match(out, /working/);
});

await test("a closed turn long ago reads idle, and an old skill has left the window", () => {
  const events = [
    { type: "skill.invoked", data: { name: "ancient" }, timestamp: at(6 * 3600) },
    { type: "assistant.turn_start", data: {}, timestamp: at(300) },
    { type: "assistant.turn_end", data: {}, timestamp: at(290) },
  ];
  const activity = copilotSessionActivity(eventsDir(events), { now: NOW });
  assert.deepEqual(activity.skills, []);
  assert.equal(activity.working, false);
  assert.equal(copilotSessionActivity(path.join(os.tmpdir(), "no-such-session"), { now: NOW }), null);
});

await test("a Claude payload renders exactly as it did", () => {
  const claude = fullPayload({ now: NOW });
  const a = render(claude);
  assert.match(a, / 5h\s+(?:[\uEE00-\uEE05]{5}\s+|[|.]{5}\s+)?[\uF40C!]?20%/);
  assert.doesNotMatch(a, /premium|allow all/);
});

// Story 1: install for Copilot -------------------------------------------------

const tempDir = (prefix) => mkdtempSync(path.join(os.tmpdir(), prefix));

await test("install for Copilot writes only statusLine, keeps the rest, and backs up", () => {
  const home = tempDir("statusline-copilot-home-");
  writeFileSync(path.join(home, "settings.json"), '// managed by me\n{\n  "theme": "dark",\n  "statusLine": {"command": "old"}\n}\n');
  const r = installHarness("copilot", { env: { COPILOT_HOME: home } });
  assert.equal(r.ok, true, r.reason);
  const written = JSON.parse(readFileSync(path.join(home, "settings.json"), "utf8"));
  assert.equal(written.theme, "dark");
  assert.match(written.statusLine.command, /^\S+ "[^"]+cli\.js" render$/, "the specs/028 form");
  assert.equal(written.statusLine.refreshInterval, 10, "Copilot redraws on its own events only (specs/033)");
  assert.ok(r.backupPath && existsSync(r.backupPath));
  assert.match(r.notes.join(" "), /comments/);

  const u = uninstallHarness("copilot", { env: { COPILOT_HOME: home } });
  assert.equal(u.changed, true);
  assert.equal(JSON.parse(readFileSync(path.join(home, "settings.json"), "utf8")).statusLine, undefined);
});

// Audit #20. Without this guard the install created ~/.copilot itself and
// reported success, and doctor then said Copilot CLI was found.
await test("install for Copilot refuses when Copilot is not set up, and creates nothing", () => {
  const home = path.join(os.tmpdir(), `statusline-no-copilot-here-${process.pid}`);
  const r = installHarness("copilot", { env: { COPILOT_HOME: home } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Copilot CLI is not set up/);
  assert.equal(existsSync(home), false, "no directory was made for it");
  assert.deepEqual(harnessStatus({ env: { COPILOT_HOME: home, CODEX_HOME: path.join(os.tmpdir(), "nope-2") } }), []);
});

await test("uninstall for Copilot leaves another tool's statusLine alone", () => {
  const home = tempDir("statusline-copilot-home-");
  writeFileSync(path.join(home, "settings.json"), JSON.stringify({ statusLine: { command: "other-tool" } }));
  assert.equal(uninstallHarness("copilot", { env: { COPILOT_HOME: home } }).changed, false);
  assert.equal(JSON.parse(readFileSync(path.join(home, "settings.json"), "utf8")).statusLine.command, "other-tool");
});

// Story 2: Codex ------------------------------------------------------------------

const OURS = `status_line = [${CODEX_ITEMS.map((i) => JSON.stringify(i)).join(", ")}]`;

// specs/034-codex-items reordered and extended the list; its own test file
// pins it item by item.
await test("Codex items are the ones Codex 0.160.1 draws, in the Claude bar's order", () => {
  assert.deepEqual(CODEX_ITEMS, [
    "project-name", "git-branch", "branch-changes", "pull-request-number",
    "task-progress", "run-state", "model-with-reasoning", "fast-mode", "permissions",
    "context-used", "five-hour-limit", "weekly-limit",
  ]);
});

await test("the Codex writer appends a [tui] table when there is none, and removes it cleanly", () => {
  const before = 'model = "gpt-5.5"\n\n[projects."/x"]\ntrust_level = "trusted"\n';
  const after = setCodexStatusLine(before);
  assert.ok(after.startsWith(before), "nothing before it changed");
  assert.match(after, new RegExp(`\\n\\[tui\\]\\n${OURS.replace(/[[\]]/g, "\\$&")}\\n$`));
  assert.equal(removeCodexStatusLine(after), before, "round trip");
});

await test("the Codex writer replaces a status_line inside [tui] and nowhere else", () => {
  const one = '[tui]\nstatus_line = ["model-name"]\ntheme = "dark"\n\n[other]\nstatus_line = "untouched"\n';
  const out = setCodexStatusLine(one);
  assert.equal(out, `[tui]\n${OURS}\ntheme = "dark"\n\n[other]\nstatus_line = "untouched"\n`);
  const multi = '[tui]\nstatus_line = [\n  "a",\n  "b",\n]\ntheme = "dark"\n';
  assert.equal(setCodexStatusLine(multi), `[tui]\n${OURS}\ntheme = "dark"\n`);
  const noKey = '[tui] # mine\ntheme = "dark"\n';
  assert.equal(setCodexStatusLine(noKey), `[tui] # mine\n${OURS}\ntheme = "dark"\n`);
});

// Finding #15: TOML spells the table and the key more than one way. A writer
// that only knew `[tui]` and a bare key appended a second table or a second
// key, and Codex 0.160.1 then refused to load the file ("duplicate key").
await test("the Codex writer edits a quoted or spaced [tui] header and a quoted key in place", () => {
  assert.equal(setCodexStatusLine('["tui"]\ntheme = "dark"\n'), `["tui"]\n${OURS}\ntheme = "dark"\n`);
  assert.equal(setCodexStatusLine("[ 'tui' ] # x\ntheme = \"dark\"\n"), `[ 'tui' ] # x\n${OURS}\ntheme = "dark"\n`);
  assert.equal(setCodexStatusLine('[ tui ]\ntheme = "dark"\n'), `[ tui ]\n${OURS}\ntheme = "dark"\n`);
  assert.equal(setCodexStatusLine('[tui]\n"status_line" = ["model"]\ntheme = "dark"\n'), `[tui]\n${OURS}\ntheme = "dark"\n`);
  const quoted = `[tui]\n"status_line" = ${OURS.slice(OURS.indexOf("["))}\n`;
  assert.equal(removeCodexStatusLine(quoted), "", "our list under a quoted key is still ours");
});

await test("the Codex writer refuses, rather than append, when the root table defines tui", () => {
  for (const text of [
    'tui.status_line = ["model"]\n',
    'model = "o3"\ntui = { theme = "dark" }\n\n[projects."/x"]\ntrust_level = "trusted"\n',
    '"tui".theme = "dark"\n',
    "'tui' = { theme = \"dark\" }\n",
  ]) {
    assert.equal(setCodexStatusLine(text), null, text);
    assert.equal(removeCodexStatusLine(text), text, text);
  }
  // Under another table the same spelling is that table's key, not the root's.
  const nested = '[profiles.x]\ntui.theme = "dark"\n';
  assert.equal(setCodexStatusLine(nested), `${nested}\n[tui]\n${OURS}\n`);
});

await test("install for Codex leaves a config it cannot edit untouched and says why", () => {
  const codexHome = tempDir("statusline-codex-home-");
  const text = 'tui = { theme = "dark" }\n';
  writeFileSync(path.join(codexHome, "config.toml"), text);
  const r = installHarness("codex", { env: { CODEX_HOME: codexHome } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /does not edit.*by hand: status_line = \[/);
  assert.equal(readFileSync(path.join(codexHome, "config.toml"), "utf8"), text);
  assert.deepEqual(readdirSync(codexHome), ["config.toml"], "no backup for a file left alone");
});

// Finding #16: a multi-line array may close on its last item's line, and a
// `]` may sit inside a quoted item. The array ends where its brackets balance.
await test("the Codex writer finds a multi-line status_line's end by its brackets", () => {
  const closesOnItem = '[tui]\nstatus_line = [\n  "model",\n  "git-branch"]\ntheme = "dark"\nanimations = false\n\n[profiles.x]\nmodel = "o3"\n';
  assert.equal(setCodexStatusLine(closesOnItem), `[tui]\n${OURS}\ntheme = "dark"\nanimations = false\n\n[profiles.x]\nmodel = "o3"\n`);
  const bracketInString = '[tui]\nstatus_line = ["a]b",\n "c"] # mine\ntheme = "dark"\n';
  assert.equal(setCodexStatusLine(bracketInString), `[tui]\n${OURS}\ntheme = "dark"\n`);
  const commented = '[tui]\nstatus_line = [ # pick\n  "a", # ] not this\n  \'b]\',\n  "c\\"]",\n]\ntheme = "dark"\n';
  assert.equal(setCodexStatusLine(commented), `[tui]\n${OURS}\ntheme = "dark"\n`);
  const ours = `[tui]\nstatus_line = [\n${CODEX_ITEMS.map((i) => `  "${i}"`).join(",\n")}]\ntheme = "dark"\n`;
  assert.equal(removeCodexStatusLine(ours), '[tui]\ntheme = "dark"\n');
  // An array that never closes is not this writer's to guess at.
  const open = '[tui]\nstatus_line = [\n  "a",\ntheme = "dark"\n';
  assert.equal(setCodexStatusLine(open), null);
  assert.equal(removeCodexStatusLine(open), open);
});

await test("removing Codex's status_line touches only ours", () => {
  const theirs = '[tui]\nstatus_line = ["model-name"]\n';
  assert.equal(removeCodexStatusLine(theirs), theirs);
});

await test("install for Codex backs up, writes, and refuses when Codex is not set up", () => {
  const codexHome = tempDir("statusline-codex-home-");
  writeFileSync(path.join(codexHome, "config.toml"), 'model = "gpt-5.5"\n');
  const r = installHarness("codex", { env: { CODEX_HOME: codexHome } });
  assert.equal(r.ok, true, r.reason);
  const text = readFileSync(path.join(codexHome, "config.toml"), "utf8");
  assert.ok(text.includes(OURS));
  assert.ok(existsSync(r.backupPath));
  assert.equal(uninstallHarness("codex", { env: { CODEX_HOME: codexHome } }).changed, true);
  assert.equal(readFileSync(path.join(codexHome, "config.toml"), "utf8"), 'model = "gpt-5.5"\n');
  const missing = installHarness("codex", { env: { CODEX_HOME: path.join(os.tmpdir(), "statusline-no-codex-here") } });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /Codex is not set up/);
});

// Story 3: doctor -------------------------------------------------------------------

await test("harness status reports each harness found, and whether this plugin is set up there", () => {
  const copilotHome = tempDir("statusline-copilot-home-");
  const codexHome = tempDir("statusline-codex-home-");
  writeFileSync(path.join(codexHome, "config.toml"), "");
  const env = { COPILOT_HOME: copilotHome, CODEX_HOME: codexHome };
  let s = harnessStatus({ env });
  assert.deepEqual(s.map((h) => [h.harness, h.configured]), [["copilot", false], ["codex", false]]);
  installHarness("copilot", { env });
  installHarness("codex", { env });
  s = harnessStatus({ env });
  assert.deepEqual(s.map((h) => [h.harness, h.configured]), [["copilot", true], ["codex", true]]);
  const none = harnessStatus({ env: { COPILOT_HOME: path.join(os.tmpdir(), "nope-1"), CODEX_HOME: path.join(os.tmpdir(), "nope-2") } });
  assert.deepEqual(none, []);
});

// All five in one HOME (specs/084-omp) ----------------------------------------

await test("five agents in one HOME: installed twice, removed in reverse, and each removal leaves the others working", () => {
  const home = tempDir("statusline-five-");
  const cli = fileURLToPath(new URL("../../bin/cli.js", import.meta.url));
  const files = {
    claude: [".claude/settings.json", '{\n  "model": "opus"\n}\n'],
    codex: [".codex/config.toml", 'model = "gpt-5"\n\n[tui]\nnotifications = true\n'],
    copilot: [".copilot/settings.json", '{\n  "theme": "dark"\n}\n'],
    opencode: [".config/opencode/tui.json", '{\n  "theme": "system",\n  "plugin": ["other"]\n}\n'],
    omp: [".omp/agent/config.yml", "modelRoles:\n  default: x\nextensions:\n  - /other.js\n"],
  };
  const read = (name) => readFileSync(path.join(home, files[name][0]), "utf8");
  for (const [file, text] of Object.values(files)) {
    mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    writeFileSync(path.join(home, file), text);
  }
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, COLUMNS: "120" };
  const run = (...args) => {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: home, env, encoding: "utf8", input: "" });
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}${r.stdout}`);
    return r.stdout;
  };
  const flags = (name) => (name === "claude" ? [] : ["--harness", name]);
  const names = Object.keys(files);
  const label = { claude: /install: statusLine.* intact/, codex: /install: Codex found.*set up with this plugin/, copilot: /install: Copilot CLI found.*set up with this plugin/, opencode: /install: OpenCode found.*set up with this plugin/, omp: /install: oh-my-pi \(omp\) found.*set up with this plugin/ };

  for (const name of names) {
    run("install", ...flags(name));
    const once = read(name);
    run("install", ...flags(name));
    assert.equal(read(name), once, `a second install changes nothing for ${name}`);
  }
  const installed = Object.fromEntries(names.map((n) => [n, read(n)]));
  const left = [...names];
  while (left.length) {
    const doctor = run("doctor");
    for (const name of names) assert.equal(label[name].test(doctor), left.includes(name), `doctor on ${name} with ${left} installed:\n${doctor.split("\n").filter((l) => l.startsWith("install")).join("\n")}`);
    const gone = left.pop();
    run("uninstall", ...flags(gone));
    assert.equal(read(gone), files[gone][1], `${gone} is back as it was`);
    for (const name of left) assert.equal(read(name), installed[name], `${name} is untouched by removing ${gone}`);
  }
});

await test("Copilot's log with a line half written, or not JSON, still gives what the whole lines say", () => {
  const dir = eventsDir([
    { type: "skill.invoked", data: { name: "humanizer" }, timestamp: at(60) },
    { type: "assistant.turn_start", timestamp: at(30) },
  ]);
  const file = path.join(dir, "events.jsonl");
  writeFileSync(file, `not json\nnull\n[]\n{"type":"skill.invoked"}\n${readFileSync(file, "utf8")}{"type":"assistant.turn_e`);
  const activity = copilotSessionActivity(dir, { now: NOW });
  assert.deepEqual(activity.skills, ["humanizer"]);
  assert.equal(activity.working, true);
});

await test("before Copilot names a model the chip says Copilot, never another vendor's model", () => {
  const out = render({ cwd: "/tmp/x", ai_used: { formatted: "0" } });
  assert.match(out, /Copilot/);
  assert.doesNotMatch(out, /Claude/);
});
