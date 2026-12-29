import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { test, stripAnsi } from "../test-harness.js";
import { ompPayload } from "../../src/ompPayload.js";
import { detectHarness } from "../../src/harness.js";
import { renderPayload } from "../../src/render.js";
import { installHarness, uninstallHarness, harnessStatus } from "../../src/install.js";
import { OMP_EXTENSION_PATH, isOurEntry, withEntry, withoutEntry } from "../../src/ompConfig.js";

// specs/084-omp. The snapshot has the shape the extension takes from omp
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

await test("an entry from another clone is replaced, and a flow list is left alone", () => {
  const other = "/old/clone/src/omp/extension.js";
  assert.equal(isOurEntry(other), true);
  const h = ompHome(`extensions:\n  - ${other}\n`);
  const r = installHarness("omp", { env: h.env });
  assert.equal(r.entry, "updated");
  assert.equal(readFileSync(h.file, "utf8"), `extensions:\n  - ${OMP_EXTENSION_PATH}\n`);
  const flow = ompHome("extensions: [/a/b.js]\n");
  const f = installHarness("omp", { env: flow.env });
  assert.equal(f.ok, false);
  assert.equal(readFileSync(flow.file, "utf8"), "extensions: [/a/b.js]\n");
});

await test("install refuses when omp has never run here", () => {
  const r = installHarness("omp", { env: { PI_CODING_AGENT_DIR: path.join(os.tmpdir(), "statusline-084-missing") } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Run omp once/);
});
