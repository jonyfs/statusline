import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, chmodSync, symlinkSync, lstatSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { test, stripAnsi } from "../test-harness.js";
import { ompPayload } from "../../src/ompPayload.js";
import { detectHarness } from "../../src/harness.js";
import { renderPayload } from "../../src/render.js";
import { installHarness, uninstallHarness, harnessStatus } from "../../src/install.js";
import { OMP_EXTENSION_PATH, ompAgentDir, isOurEntry, withEntry, withoutEntry, scanExtensions } from "../../src/ompConfig.js";
import { harnessLine } from "../../src/doctor.js";
import { makeHome, withHome } from "./fixtures/home.js";

// The snapshot has the shape the extension takes from omp
// 19.8.9 on this machine: gpt-oss:20b through ollama, 8039 tokens of 131072.

const NOW = Date.parse("2026-12-23T12:00:00Z");
const SNAPSHOT = {
  version: "19.8.9",
  cwd: "/Users/dev/proj",
  sessionId: "01a2a47f",
  model: { id: "gpt-oss:20b", name: "gpt-oss:20b", provider: "ollama", contextWindow: 131072 },
  thinking: "high",
  usage: { tokens: 8039, contextWindow: 131072, percent: 6.13 },
  stats: { cost: 0.42 },
  startedAt: NOW - 90_000,
  working: true,
};

const NO_SOURCES = {};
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

await test("the payload carries omp's own model, effort, context, cost and duration", () => {
  const p = ompPayload(SNAPSHOT, { now: NOW });
  assert.equal(detectHarness(p, {}), "omp");
  assert.equal(p.cwd, "/Users/dev/proj");
  assert.equal(p.session_id, "omp-01a2a47f");
  assert.deepEqual(p.model, { id: "gpt-oss:20b", display_name: "gpt-oss:20b" });
  assert.deepEqual(p.effort, { level: "high" });
  assert.equal(p.context_window.context_window_size, 131072);
  assert.equal(p.context_window.used_percentage, 6.13);
  assert.equal(p.cost.total_cost_usd, 0.42);
  assert.equal(p.cost.total_duration_ms, 90_000);
  assert.equal(p.omp.activity.working, true);
  assert.equal(p.rate_limits, undefined, "omp reports no usage windows");
});

await test("a snapshot with nothing in it still gives a payload that names omp", () => {
  assert.equal(detectHarness(ompPayload(null), {}), "omp");
  assert.equal(detectHarness(ompPayload({ thinking: "off" }), {}), "omp");
  assert.equal(ompPayload({ thinking: "off" }).effort, undefined);
});

await test("the bar under omp: model, context and working, and no window chips", () => {
  const out = draw(ompPayload(SNAPSHOT, { now: NOW }));
  assert.match(out, /gpt-oss:20b/);
  assert.match(out, /working/);
  assert.doesNotMatch(out, /5h |7d /);
});

await test("before the first answer the model chip says omp, never Claude", () => {
  const out = draw(ompPayload({ cwd: "/Users/dev/x" }, { now: NOW }));
  assert.match(out, /omp/);
  assert.doesNotMatch(out, /Claude/);
});

// Config ---------------------------------------------------------------------

function ompHome(yml) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "statusline-084-"));
  const file = path.join(dir, "config.yml");
  if (yml !== undefined) writeFileSync(file, yml);
  return { env: { PI_CODING_AGENT_DIR: dir }, dir, file };
}

await test("install adds one extension entry to a config with none, and uninstall restores the same bytes", () => {
  const original = "modelRoles:\n  default: x\nskills:\n  enabled: false\n";
  const h = ompHome(original);
  const r = installHarness("omp", { env: h.env });
  assert.equal(r.ok, true);
  assert.equal(r.entry, "added");
  assert.ok(r.backupPath && existsSync(r.backupPath));
  assert.equal(readFileSync(h.file, "utf8"), `${original}extensions:\n  - ${OMP_EXTENSION_PATH}\n`);
  assert.equal(installHarness("omp", { env: h.env }).entry, "present", "a second install changes nothing");
  const status = harnessStatus({ env: { ...h.env, CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }).find((x) => x.harness === "omp");
  assert.equal(status.configured, true);
  assert.equal(uninstallHarness("omp", { env: h.env }).changed, true);
  assert.equal(readFileSync(h.file, "utf8"), original);
});

await test("install creates config.yml when absent, and uninstall removes the file it created", () => {
  const h = ompHome();
  assert.equal(installHarness("omp", { env: h.env }).ok, true);
  assert.equal(readFileSync(h.file, "utf8"), `extensions:\n  - ${OMP_EXTENSION_PATH}\n`);
  uninstallHarness("omp", { env: h.env });
  assert.equal(existsSync(h.file), false);
});

await test("install keeps the entries already in a block list, and an empty list is filled", () => {
  assert.equal(withEntry("extensions:\n  - /a/b.js\nother: 1\n"), `extensions:\n  - /a/b.js\n  - ${OMP_EXTENSION_PATH}\nother: 1\n`);
  assert.equal(withEntry("extensions: []\nother: 1\n"), `extensions:\n  - ${OMP_EXTENSION_PATH}\nother: 1\n`);
  assert.equal(withoutEntry(`extensions:\n  - /a/b.js\n  - ${OMP_EXTENSION_PATH}\nother: 1\n`), "extensions:\n  - /a/b.js\nother: 1\n");
  assert.equal(withoutEntry(`extensions:\n  - ${OMP_EXTENSION_PATH}\nother: 1\n`), "other: 1\n");
});

const recordPath = () => path.join(os.homedir(), ".claude", "statusline", "omp-config.json");
const OLD = "/old/clone/src/omp/extension.js";
const posix = process.platform !== "win32";
const modeOf = (file) => statSync(file).mode & 0o777;

/** Makes the record say `file`'s entry was written by a clone at `extension`. */
function registerAs(file, extension) {
  const text = readFileSync(file, "utf8").replaceAll(OMP_EXTENSION_PATH, extension);
  writeFileSync(file, text);
  const record = JSON.parse(readFileSync(recordPath(), "utf8"));
  record.installs[file].extension = extension;
  record.installs[file].written = createHash("sha256").update(text).digest("hex");
  writeFileSync(recordPath(), JSON.stringify(record));
}

await test("a third party's extension with the same ending is not ours: install keeps it and says so, uninstall leaves it", () => {
  const original = `extensions:\n  - ${OLD}\n`;
  assert.equal(isOurEntry(OLD), false);
  assert.equal(isOurEntry(OLD, OLD), true, "a registered path is ours");
  const h = ompHome(original);
  const r = installHarness("omp", { env: h.env });
  assert.equal(r.entry, "added");
  assert.match(r.notes.join(" "), /\/old\/clone\/src\/omp\/extension\.js/);
  assert.equal(readFileSync(h.file, "utf8"), `extensions:\n  - ${OLD}\n  - ${OMP_EXTENSION_PATH}\n`);
  uninstallHarness("omp", { env: h.env });
  assert.equal(readFileSync(h.file, "utf8"), original);
  assert.equal(uninstallHarness("omp", { env: h.env }).changed, false, "only the third party's entry is left");
});

await test("an entry a registered install of another clone wrote is replaced, and uninstall still restores the first bytes", () => {
  const original = "theme: dark\n";
  const h = ompHome(original);
  installHarness("omp", { env: h.env });
  registerAs(h.file, OLD);
  assert.equal(installHarness("omp", { env: h.env }).entry, "updated");
  assert.equal(readFileSync(h.file, "utf8"), `${original}extensions:\n  - ${OMP_EXTENSION_PATH}\n`);
  uninstallHarness("omp", { env: h.env });
  assert.equal(readFileSync(h.file, "utf8"), original);
});

await test("edits made after an install survive a second install and the uninstall", () => {
  const h = ompHome("theme: dark\n");
  installHarness("omp", { env: h.env });
  registerAs(h.file, OLD);
  writeFileSync(h.file, readFileSync(h.file, "utf8") + "added: later\n");
  installHarness("omp", { env: h.env });
  uninstallHarness("omp", { env: h.env });
  assert.equal(readFileSync(h.file, "utf8"), "theme: dark\nadded: later\n");
  // The entry taken out by hand, the file edited, then installed again.
  const g = ompHome("theme: dark\n");
  installHarness("omp", { env: g.env });
  writeFileSync(g.file, "theme: light\n");
  installHarness("omp", { env: g.env });
  uninstallHarness("omp", { env: g.env });
  assert.equal(readFileSync(g.file, "utf8"), "theme: light\n");
});

await test("a shape that could be read two ways is refused and nothing is written", () => {
  for (const text of [
    "extensions: [/a/b.js]\n",
    "extensions: /a/b.js\n",
    "extensions: &x\n  - /a/b.js\n",
    "extensions: *x\n",
    '"extensions":\n  - /a/b.js\n',
    "'extensions': []\n",
    "extensions:\n  - /a/b.js\nextensions:\n  - /c.js\n",
    "extensions:\n  - /a/b\n    more\n",
    "extensions:\n  - path: /a/b.js\n",
    "extensions:\n  - |\n    /a/b.js\n",
    "extensions:\n  -\n    /a/b.js\n",
    "extensions:\n  - /a/b.js\n    - /c.js\n",
    "extensions:\n  path: /a/b.js\n",
    "extensions:\n  - *x\n",
    '{ "extensions": [] }\n',
    "- a\n- b\n",
    "just text\n",
    "a: 1\n---\nb: 2\n",
    "a: 1\n...\n",
    "<<: *base\n",
    "? extensions\n: []\n",
    "\textensions: []\n",
  ]) {
    assert.equal(scanExtensions(text).kind, "unsupported", JSON.stringify(text));
    assert.equal(withEntry(text), null, JSON.stringify(text));
    const h = ompHome(text);
    const r = installHarness("omp", { env: h.env });
    assert.equal(r.ok, false, JSON.stringify(text));
    assert.ok(r.reason.includes(OMP_EXTENSION_PATH), "the reason says what to add by hand");
    assert.equal(readFileSync(h.file, "utf8"), text);
    assert.deepEqual(readdirSync(h.dir), ["config.yml"]);
  }
});

await test("install edits quotes, comments, CRLF and a list at the margin without touching the rest", () => {
  const line = (indent = "  ") => `${indent}- ${OMP_EXTENSION_PATH}`;
  assert.equal(withEntry("---\na: 1\n"), `---\na: 1\nextensions:\n${line()}\n`);
  assert.equal(withEntry("extensions: [] # none yet\nb: 1\n"), `extensions: # none yet\n${line()}\nb: 1\n`);
  assert.equal(withEntry("a: 1\r\nextensions:\r\n  - /a/b.js\r\nb: 1\r\n"), `a: 1\r\nextensions:\r\n  - /a/b.js\r\n${line()}\r\nb: 1\r\n`);
  assert.equal(withEntry("extensions:\n- '/a # b.js' # mine\n"), `extensions:\n- '/a # b.js' # mine\n${line("")}\n`);
  assert.equal(scanExtensions("extensions:\n- '/a # b.js' # mine\n").entries[0].value, "/a # b.js");
  assert.equal(scanExtensions(`extensions:\n  - "${OMP_EXTENSION_PATH.replaceAll("\\", "\\\\")}"\n`).entries[0].value, OMP_EXTENSION_PATH);
  assert.equal(withEntry("text: |\n  extensions: [x]\n"), `text: |\n  extensions: [x]\nextensions:\n${line()}\n`);
  assert.equal(withEntry("extensions:\n"), `extensions:\n${line()}\n`);
  assert.equal(
    withoutEntry(`extensions:\n  # why\n${line()}\nb: 1\n`),
    "  # why\nb: 1\n",
    "a comment in the list is the person's"
  );
});

await test("the config keeps its permissions and its symlink; the backup and the record are private and hold no secret", () => {
  const secret = "sk-fictitious-084";
  const h = ompHome(`apiKey: ${secret}\n`);
  if (posix) chmodSync(h.file, 0o600);
  const r = installHarness("omp", { env: h.env });
  const record = readFileSync(recordPath(), "utf8");
  assert.doesNotMatch(record, /sk-fictitious|apiKey/);
  const status = harnessStatus({ env: { ...h.env, CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }).find((x) => x.harness === "omp");
  assert.doesNotMatch(JSON.stringify(status) + harnessLine(status) + JSON.stringify(r), /sk-fictitious/);
  assert.match(readFileSync(r.backupPath, "utf8"), /sk-fictitious/, "the backup is a copy");
  if (posix) {
    assert.equal(modeOf(h.file), 0o600);
    assert.equal(modeOf(r.backupPath), 0o600);
    assert.equal(modeOf(recordPath()), 0o600);
    uninstallHarness("omp", { env: h.env });
    assert.equal(modeOf(h.file), 0o600);
    const fresh = ompHome();
    installHarness("omp", { env: fresh.env });
    assert.equal(modeOf(fresh.file), 0o600, "a file install creates is private");
    const real = ompHome("a: 1\n");
    const linked = ompHome();
    symlinkSync(real.file, linked.file);
    installHarness("omp", { env: linked.env });
    assert.equal(lstatSync(linked.file).isSymbolicLink(), true);
    assert.ok(readFileSync(real.file, "utf8").includes(OMP_EXTENSION_PATH));
  }
});

await test("each omp profile has its own record, and a missing backup falls back to taking the entry out", () => {
  const a = ompHome("# a\nx: 1");
  const b = ompHome("# b\ny: 1");
  const first = installHarness("omp", { env: a.env });
  installHarness("omp", { env: b.env });
  rmSync(first.backupPath);
  uninstallHarness("omp", { env: b.env });
  assert.equal(readFileSync(b.file, "utf8"), "# b\ny: 1", "byte for byte, no newline added");
  uninstallHarness("omp", { env: a.env });
  assert.equal(readFileSync(a.file, "utf8"), "# a\nx: 1\n");
});

await test("two backups taken in the same millisecond are two files", () => {
  const a = ompHome("# a\nx: 1");
  const b = ompHome("# b\ny: 1");
  const real = Date.prototype.toISOString;
  Date.prototype.toISOString = () => "2026-12-29T00:00:00.000Z";
  try {
    const first = installHarness("omp", { env: a.env });
    const second = installHarness("omp", { env: b.env });
    assert.notEqual(first.backupPath, second.backupPath);
    assert.equal(readFileSync(first.backupPath, "utf8"), "# a\nx: 1");
    assert.equal(readFileSync(second.backupPath, "utf8"), "# b\ny: 1");
    if (process.platform !== "win32") assert.equal(statSync(second.backupPath).mode & 0o777, 0o600);
    for (const h of [a, b]) uninstallHarness("omp", { env: h.env });
    assert.equal(readFileSync(a.file, "utf8"), "# a\nx: 1");
    assert.equal(readFileSync(b.file, "utf8"), "# b\ny: 1");
  } finally {
    Date.prototype.toISOString = real;
  }
});

await test("a record in the first format, which held the whole config, is read and rewritten without it", async () => {
  await withHome(makeHome(), () => {
    const h = ompHome();
    const original = "apiKey: sk-fictitious-084\n";
    const written = `${original}extensions:\n  - ${OMP_EXTENSION_PATH}\n`;
    writeFileSync(h.file, written);
    mkdirSync(path.dirname(recordPath()), { recursive: true });
    writeFileSync(recordPath(), JSON.stringify({ file: h.file, created: false, original, written }));
    assert.equal(installHarness("omp", { env: h.env }).entry, "present");
    assert.doesNotMatch(readFileSync(recordPath(), "utf8"), /sk-fictitious/);
    uninstallHarness("omp", { env: h.env });
    assert.equal(readFileSync(h.file, "utf8"), original);
  });
});

await test("install refuses when omp has never run here", () => {
  const r = installHarness("omp", { env: { PI_CODING_AGENT_DIR: path.join(os.tmpdir(), "statusline-084-missing") } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Run omp once/);
});

// omp's own rules for its folder and file, read from 19.8.16 with `omp config path`.

await test("a config.yaml is edited where it is, since a new config.yml would hide its settings", () => {
  const h = ompHome();
  const yaml = path.join(h.dir, "config.yaml");
  const original = "modelRoles:\n  default: yaml-model\n";
  writeFileSync(yaml, original);
  const r = installHarness("omp", { env: h.env });
  assert.equal(r.file, yaml);
  assert.equal(existsSync(h.file), false);
  assert.ok(readFileSync(yaml, "utf8").startsWith(original));
  const status = harnessStatus({ env: { ...h.env, CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }).find((x) => x.harness === "omp");
  assert.deepEqual([status.file, status.configured], [yaml, true]);
  uninstallHarness("omp", { env: h.env });
  assert.equal(readFileSync(yaml, "utf8"), original);
  writeFileSync(h.file, "a: 1\n");
  assert.equal(installHarness("omp", { env: h.env }).file, h.file, "with both, omp reads config.yml");
});

await test("the agent folder follows omp's profile and folder variables", async () => {
  const home = makeHome();
  await withHome(home, () => {
    const base = path.join(os.homedir(), ".omp");
    const work = path.join(base, "profiles", "work", "agent");
    assert.equal(ompAgentDir({}), path.join(base, "agent"));
    assert.equal(ompAgentDir({ PI_CODING_AGENT_DIR: "/alt" }), "/alt");
    assert.equal(ompAgentDir({ OMP_PROFILE: "work", PI_CODING_AGENT_DIR: "/alt" }), work);
    assert.equal(ompAgentDir({ PI_PROFILE: "work" }), work);
    assert.equal(ompAgentDir({ OMP_PROFILE: "", PI_PROFILE: "work" }), path.join(base, "agent"));
    assert.equal(ompAgentDir({ OMP_PROFILE: "default", PI_CODING_AGENT_DIR: "/alt" }), "/alt");
    assert.equal(ompAgentDir({ PI_CONFIG_DIR: ".foo", OMP_PROFILE: "work" }), path.join(os.homedir(), ".foo", "profiles", "work", "agent"));
    mkdirSync(path.join(base, "agent"), { recursive: true });
    mkdirSync(work, { recursive: true });
    assert.equal(installHarness("omp", { env: { OMP_PROFILE: "work" } }).file, path.join(work, "config.yml"));
    assert.equal(existsSync(path.join(base, "agent", "config.yml")), false);
    const bad = installHarness("omp", { env: { OMP_PROFILE: "../x" } });
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /profile/);
    assert.equal(uninstallHarness("omp", { env: { OMP_PROFILE: "../x" } }).changed, false);
    assert.doesNotThrow(() => harnessStatus({ env: { OMP_PROFILE: "../x", CODEX_HOME: "/nonexistent", COPILOT_HOME: "/nonexistent" } }));
  });
});
