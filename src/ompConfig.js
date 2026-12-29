/**
 * oh-my-pi's `config.yml`, as install and uninstall edit it (specs/084-omp).
 *
 * omp loads the extensions listed under `extensions:` in `config.yml` of its
 * agent directory, `$PI_CODING_AGENT_DIR` or `~/.omp/agent`. This plugin's
 * entry is the absolute path of `src/omp/extension.js` in this clone.
 *
 * The file is YAML and this module has no YAML parser, so it edits text and
 * only handles the shapes it can edit without changing anything else: no
 * `extensions` key, a block list, or an empty `[]`. Any other shape (a flow
 * list with entries, anchors) is left alone and install says so.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync, unlinkSync, renameSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

export const OMP_EXTENSION_PATH = fileURLToPath(new URL("./omp/extension.js", import.meta.url));

export const ompAgentDir = (env = process.env) => env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".omp", "agent");
export const ompConfigFile = (env = process.env) => path.join(ompAgentDir(env), "config.yml");

const recordFile = (home = os.homedir()) => path.join(home, ".claude", "statusline", "omp-config.json");

function loadRecord() {
  try {
    return JSON.parse(readFileSync(recordFile(), "utf8"));
  } catch {
    return null;
  }
}

function saveRecord(record) {
  const file = recordFile();
  if (record === null) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
}

function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

const unquote = (value) => value.replace(/\s+#.*$/, "").trim().replace(/^(['"])(.*)\1$/, "$2");

/** An entry that points at this plugin's extension, in this clone or another. */
export function isOurEntry(entry) {
  return typeof entry === "string" && (entry === OMP_EXTENSION_PATH || /[\\/]src[\\/]omp[\\/]extension\.js$/.test(entry));
}

/**
 * Finds the top-level `extensions` key in the YAML text.
 * Returns { kind: "none" } | { kind: "empty", index } | { kind: "block", start, end, entries } | { kind: "unsupported" }.
 * `start..end` are line indexes of the list items under the key.
 */
export function scanExtensions(raw) {
  const lines = raw.split("\n");
  const at = lines.findIndex((l) => /^extensions\s*:/.test(l));
  if (at === -1) return { kind: "none", lines };
  const rest = lines[at].replace(/^extensions\s*:/, "").replace(/\s+#.*$/, "").trim();
  if (rest === "[]" || rest === "null" || rest === "~") return { kind: "empty", index: at, lines };
  if (rest !== "") return { kind: "unsupported", lines };
  const entries = [];
  let end = at;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*$/.test(l) || /^\s*#/.test(l)) continue;
    const m = /^(\s*)-\s+(.*)$/.exec(l);
    if (!m) break;
    entries.push({ line: i, value: unquote(m[2]), indent: m[1] });
    end = i;
  }
  return { kind: "block", index: at, end, entries, lines };
}

/** The text with this plugin's entry added, or null when the shape cannot be edited. */
export function withEntry(raw) {
  const scan = scanExtensions(raw);
  const item = `  - ${OMP_EXTENSION_PATH}`;
  if (scan.kind === "unsupported") return null;
  const lines = scan.lines;
  if (scan.kind === "none") {
    const base = raw === "" || raw.endsWith("\n") ? raw : raw + "\n";
    return `${base}extensions:\n${item}\n`;
  }
  if (scan.kind === "empty") {
    lines.splice(scan.index, 1, "extensions:", item);
    return lines.join("\n");
  }
  const indent = scan.entries[0]?.indent ?? "  ";
  const keep = lines.slice(scan.index + 1, scan.end + 1).filter((_, i) => !isOurEntry(scan.entries.find((e) => e.line === scan.index + 1 + i)?.value));
  lines.splice(scan.index + 1, scan.end - scan.index, ...keep, `${indent}- ${OMP_EXTENSION_PATH}`);
  return lines.join("\n");
}

/** The text without this plugin's entries; an emptied list goes away with its key. */
export function withoutEntry(raw) {
  const scan = scanExtensions(raw);
  if (scan.kind !== "block") return raw;
  const lines = scan.lines;
  const ours = new Set(scan.entries.filter((e) => isOurEntry(e.value)).map((e) => e.line));
  const left = scan.entries.length - ours.size;
  if (left === 0) {
    lines.splice(scan.index, scan.end - scan.index + 1);
  } else {
    for (const i of [...ours].sort((a, b) => b - a)) lines.splice(i, 1);
  }
  return lines.join("\n");
}

/** Adds this plugin to omp. `backup(file)` saves a copy before any write and returns where. */
export function installOmp({ env = process.env, backup }) {
  const dir = ompAgentDir(env);
  if (!existsSync(dir)) return { ok: false, reason: `omp is not set up here: ${dir} does not exist. Run omp once, then install again.` };
  const file = ompConfigFile(env);
  const raw = existsSync(file) ? readFileSync(file, "utf8") : null;
  const scan = scanExtensions(raw ?? "");
  if (scan.kind === "unsupported") {
    return { ok: false, reason: `${file} has an "extensions" value this install does not edit. Add ${OMP_EXTENSION_PATH} to it by hand.` };
  }
  const present = scan.kind === "block" ? scan.entries.filter((e) => isOurEntry(e.value)) : [];
  if (present.length === 1 && present[0].value === OMP_EXTENSION_PATH) {
    return { ok: true, harness: "omp", file, entry: "present", extension: OMP_EXTENSION_PATH, notes: [] };
  }
  const entry = present.length ? "updated" : "added";
  const text = withEntry(raw ?? "");
  const backupPath = raw !== null ? backup(file) : null;
  writeAtomic(file, text);
  const previous = loadRecord();
  const record =
    previous && previous.file === file
      ? { ...previous, written: text }
      : { file, created: raw === null, original: raw, written: text };
  saveRecord(record);
  return { ok: true, harness: "omp", file, backupPath, entry, extension: OMP_EXTENSION_PATH, notes: [] };
}

/** Removes this plugin's entry from omp's `config.yml`, and nothing else. */
export function uninstallOmp({ env = process.env, backup }) {
  const file = ompConfigFile(env);
  if (!existsSync(file)) return { changed: false, reason: `${file} does not exist.` };
  const raw = readFileSync(file, "utf8");
  const scan = scanExtensions(raw);
  if (scan.kind !== "block" || !scan.entries.some((e) => isOurEntry(e.value))) {
    return { changed: false, reason: "omp's config.yml has no entry for this plugin." };
  }
  backup(file);
  const record = loadRecord();
  if (record && record.file === file && record.written === raw) {
    if (record.created) unlinkSync(file);
    else writeAtomic(file, record.original);
    saveRecord(null);
    return { changed: true, file, removedFile: record.created };
  }
  writeAtomic(file, withoutEntry(raw));
  saveRecord(null);
  return { changed: true, file, removedFile: false };
}

/** omp on this machine, and whether this plugin is in its `config.yml`. */
export function ompStatus({ env = process.env } = {}) {
  const dir = ompAgentDir(env);
  if (!existsSync(dir)) return null;
  const file = ompConfigFile(env);
  let configured = false;
  let current = false;
  try {
    const scan = scanExtensions(existsSync(file) ? readFileSync(file, "utf8") : "");
    if (scan.kind === "block") {
      configured = scan.entries.some((e) => isOurEntry(e.value));
      current = scan.entries.some((e) => e.value === OMP_EXTENSION_PATH);
    }
  } catch {
    configured = false;
  }
  return { harness: "omp", home: dir, file, configured, current };
}
