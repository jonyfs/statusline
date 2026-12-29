/**
 * oh-my-pi's `config.yml`, as install and uninstall edit it (specs/084-omp).
 *
 * omp loads the extensions listed under `extensions:` in `config.yml`, or
 * `config.yaml` when only that exists, of its agent directory. This plugin's
 * entry is the absolute path of `src/omp/extension.js` in this clone.
 *
 * The file is YAML and this module has no YAML parser, so it edits text and
 * only handles the shapes it can edit without changing anything else: no
 * `extensions` key, a block list of plain or quoted paths, or an empty `[]`.
 * Anything it could read two ways is left alone and install says so.
 *
 * An entry is this plugin's when it is this clone's path, or the path the
 * install record names for this file. A path that only ends the same way may
 * be somebody else's extension.
 */

import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { writeAtomic, writePrivate } from "./atomicWrite.js";

export const OMP_EXTENSION_PATH = fileURLToPath(new URL("./omp/extension.js", import.meta.url));

/**
 * omp's agent directory by omp's own rules (packages/utils/src/dirs.ts, 19.8):
 * a named profile has its own and wins over `$PI_CODING_AGENT_DIR`; a set
 * `OMP_PROFILE`, even empty, wins over `PI_PROFILE`. Throws on a name omp
 * refuses.
 */
export function ompAgentDir(env = process.env) {
  const base = path.join(os.homedir(), env.PI_CONFIG_DIR || ".omp");
  const profile = (env.OMP_PROFILE ?? env.PI_PROFILE ?? "").trim();
  if (!profile || profile === "default") return env.PI_CODING_AGENT_DIR || path.join(base, "agent");
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(profile) || profile.endsWith(".")) throw new Error(`"${profile}" is not a profile name omp accepts.`);
  return path.join(base, "profiles", profile, "agent");
}

/** The file omp reads: `config.yml`, or `config.yaml` when only that one exists. */
export function ompConfigFile(env = process.env) {
  const [yml, yaml] = ["config.yml", "config.yaml"].map((name) => path.join(ompAgentDir(env), name));
  return !existsSync(yml) && existsSync(yaml) ? yaml : yml;
}

/** The agent directory, or why there is none to edit. */
function findDir(env) {
  try {
    const dir = ompAgentDir(env);
    return existsSync(dir) ? { dir } : { reason: `omp is not set up here: ${dir} does not exist. Run omp once, then install again.` };
  } catch (err) {
    return { reason: err.message };
  }
}

const recordFile = (home = os.homedir()) => path.join(home, ".claude", "statusline", "omp-config.json");
const digest = (text) => createHash("sha256").update(text).digest("hex");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const LOOKS_LIKE_OURS = /[\\/]src[\\/]omp[\\/]extension\.js$/;

/**
 * What install wrote, by config file, since each omp profile has its own:
 *
 *   extension   the path it added
 *   written     sha256 of the file as install left it
 *   created     install made the file
 *   backup      the copy of the file as it was, and `original`, its sha256
 *
 * No text from the config is in here. The first format kept the whole file,
 * before and after; it is read as an install whose original is not known.
 */
function loadRecords() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(recordFile(), "utf8"));
  } catch {
    return {};
  }
  if (isObject(parsed?.installs)) return parsed.installs;
  if (typeof parsed?.file !== "string" || typeof parsed.written !== "string") return {};
  const entry = scanExtensions(parsed.written).entries?.find((e) => LOOKS_LIKE_OURS.test(e.value));
  if (!entry) return {};
  return { [parsed.file]: { extension: entry.value, written: digest(parsed.written), created: parsed.created === true, backup: null, original: null } };
}

function saveRecords(installs) {
  const file = recordFile();
  if (Object.keys(installs).length) writePrivate(file, JSON.stringify({ installs }, null, 2) + "\n");
  else if (existsSync(file)) unlinkSync(file);
}

function setRecord(file, record) {
  const { [file]: _old, ...rest } = loadRecords();
  saveRecords(record ? { ...rest, [file]: record } : rest);
}

/** This clone's extension, or the one the install record names. */
export function isOurEntry(entry, registered = null) {
  return typeof entry === "string" && (entry === OMP_EXTENSION_PATH || (registered !== null && entry === registered));
}

/** A one-line YAML string and what follows it, or null for anything else. */
function readScalar(text) {
  const quoted = /^(?:'((?:[^']|'')*)'|("(?:[^"\\]|\\.)*"))\s*(?:\s#.*)?$/.exec(text);
  if (quoted) {
    if (quoted[1] !== undefined) return quoted[1].replaceAll("''", "'");
    try {
      return JSON.parse(quoted[2]);
    } catch {
      return null;
    }
  }
  const plain = text.replace(/\s+#.*$/, "").trim();
  if (plain === "" || /^[-?:,[\]{}#&*!|>'"%@`]/.test(plain) || /:(?:\s|$)/.test(plain)) return null;
  return plain;
}

const asScalar = (value) => (readScalar(value) === value ? value : `'${value.replaceAll("'", "''")}'`);

/**
 * Finds the top-level `extensions` key in the YAML text.
 * Returns { kind: "none" } | { kind: "empty", index, comment } |
 * { kind: "block", index, end, entries } | { kind: "unsupported" }, with the
 * file's lines. `end` is the line of the last entry, or the key's own.
 */
export function scanExtensions(raw) {
  const lines = raw.split("\n");
  const unsupported = { kind: "unsupported", lines };
  let at = -1;
  let started = false;
  for (const [i, full] of lines.entries()) {
    const l = full.replace(/\r$/, "");
    if (/^\s*(#.*)?$/.test(l)) continue;
    if (!started && l === "---") {
      started = true;
      continue;
    }
    const first = !started;
    started = true;
    // Under a key: its value, or a list at the margin.
    if (/^ /.test(l) || /^-(\s|$)/.test(l)) {
      if (first || lastKey(lines, i) === -1) return unsupported;
      continue;
    }
    // A key as this file's keys are written. A quoted one, a merge, a flow
    // mapping, a tab or a second document could hold an `extensions` unseen.
    if (!/^[A-Za-z0-9_$./-]+\s*:(\s|$)/.test(l) || /^(---|\.\.\.)/.test(l)) return unsupported;
    if (/^extensions\s*:/.test(l)) {
      if (at !== -1) return unsupported;
      at = i;
    }
  }
  if (at === -1) return { kind: "none", lines };

  const rest = lines[at].replace(/^extensions\s*:/, "").trim();
  const empty = /^(?:\[\s*\]|null|~)(?:\s+(#.*))?$/.exec(rest);
  if (rest !== "" && !rest.startsWith("#") && !empty) return unsupported;
  const entries = [];
  let end = at;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i].replace(/\r$/, "");
    if (/^\s*(#.*)?$/.test(l)) continue;
    const item = /^( *)-\s+(.*)$/.exec(l);
    if (!item) {
      if (/^[ -]/.test(l)) return unsupported;
      break;
    }
    const value = readScalar(item[2]);
    if (value === null || (entries.length && entries[0].indent !== item[1])) return unsupported;
    entries.push({ line: i, value, indent: item[1] });
    end = i;
  }
  if (empty) return entries.length ? unsupported : { kind: "empty", index: at, comment: empty[1] ?? "", lines };
  return { kind: "block", index: at, end, entries, lines };
}

/** The line of the last top-level key before `i`, or -1. */
function lastKey(lines, i) {
  while (--i >= 0) if (/^[^\s#-]/.test(lines[i])) return i;
  return -1;
}

/** The text with this plugin's entry added, or null when the shape cannot be edited. */
export function withEntry(raw, registered = null) {
  const scan = scanExtensions(raw);
  if (scan.kind === "unsupported") return null;
  const lines = scan.lines;
  const cr = /\r\n/.test(raw) ? "\r" : "";
  const item = (indent) => `${indent}- ${asScalar(OMP_EXTENSION_PATH)}${cr}`;
  if (scan.kind === "none") {
    const base = raw === "" || raw.endsWith("\n") ? raw : `${raw}${cr}\n`;
    return `${base}extensions:${cr}\n${item("  ")}\n`;
  }
  if (scan.kind === "empty") {
    lines.splice(scan.index, 1, `extensions:${scan.comment && ` ${scan.comment}`}${cr}`, item("  "));
    return lines.join("\n");
  }
  const ours = new Set(scan.entries.filter((e) => isOurEntry(e.value, registered)).map((e) => e.line));
  // The last line of a file may have no line break to follow it.
  if (cr && !lines[scan.end].endsWith(cr)) lines[scan.end] += cr;
  lines.splice(scan.end + 1, 0, item(scan.entries[0]?.indent ?? "  "));
  return lines.filter((_, i) => !ours.has(i)).join("\n");
}

/** The text without this plugin's entries; an emptied list goes away with its key. */
export function withoutEntry(raw, registered = null) {
  const scan = scanExtensions(raw);
  if (scan.kind !== "block") return raw;
  const drop = new Set(scan.entries.filter((e) => isOurEntry(e.value, registered)).map((e) => e.line));
  if (drop.size === 0) return raw;
  if (drop.size === scan.entries.length) drop.add(scan.index);
  return scan.lines.filter((_, i) => !drop.has(i)).join("\n");
}

const registeredIn = (record) => (typeof record?.extension === "string" ? record.extension : null);

/** Adds this plugin to omp. `backup(file)` saves a copy before any write and returns where. */
export function installOmp({ env = process.env, backup }) {
  const { reason } = findDir(env);
  if (reason) return { ok: false, reason };
  const file = ompConfigFile(env);
  const raw = existsSync(file) ? readFileSync(file, "utf8") : null;
  const scan = scanExtensions(raw ?? "");
  if (scan.kind === "unsupported") {
    return { ok: false, reason: `${file} is written in a way this install does not edit. Add ${OMP_EXTENSION_PATH} to its "extensions" list by hand.` };
  }
  const previous = loadRecords()[file] ?? null;
  const registered = registeredIn(previous);
  const entries = scan.entries ?? [];
  const present = entries.filter((e) => isOurEntry(e.value, registered));
  const notes = entries
    .filter((e) => !isOurEntry(e.value, registered) && LOOKS_LIKE_OURS.test(e.value))
    .map((e) => `${e.value} is also in the list. If it is an old clone of this plugin, remove it by hand: omp would draw the bar twice.`);
  if (present.length === 1 && present[0].value === OMP_EXTENSION_PATH) {
    // Rewritten so that a record in the first format loses the config's text.
    if (previous) setRecord(file, previous);
    return { ok: true, harness: "omp", file, entry: "present", extension: OMP_EXTENSION_PATH, notes };
  }
  const text = withEntry(raw ?? "", registered);
  const backupPath = raw !== null ? backup(file) : null;
  writeAtomic(file, text, { mode: 0o600 });
  // The first install's original stays the one to restore while nothing but
  // install touched the file. After an edit, putting it back would erase the
  // edit, so uninstall takes the entry out instead.
  const written = digest(text);
  let record;
  if (previous && raw !== null && previous.written === digest(raw)) record = { ...previous, extension: OMP_EXTENSION_PATH, written };
  else if (present.length) record = { extension: OMP_EXTENSION_PATH, written, created: false, backup: null, original: null };
  else record = { extension: OMP_EXTENSION_PATH, written, created: raw === null, backup: backupPath, original: raw === null ? null : digest(raw) };
  setRecord(file, record);
  return { ok: true, harness: "omp", file, backupPath, entry: present.length ? "updated" : "added", extension: OMP_EXTENSION_PATH, notes };
}

/** The file as it was before install, or null when its copy is gone or changed. */
function originalOf(record) {
  try {
    const text = readFileSync(record.backup, "utf8");
    return digest(text) === record.original ? text : null;
  } catch {
    return null;
  }
}

/** Removes this plugin's entry from omp's config, and nothing else. */
export function uninstallOmp({ env = process.env, backup }) {
  const { reason } = findDir(env);
  if (reason) return { changed: false, reason };
  const file = ompConfigFile(env);
  if (!existsSync(file)) return { changed: false, reason: `${file} does not exist.` };
  const raw = readFileSync(file, "utf8");
  const record = loadRecords()[file] ?? null;
  const registered = registeredIn(record);
  const scan = scanExtensions(raw);
  if (scan.kind === "unsupported" && raw.includes(OMP_EXTENSION_PATH)) {
    return { changed: false, reason: `${file} is written in a way uninstall does not edit. Remove ${OMP_EXTENSION_PATH} from it by hand.` };
  }
  if (scan.kind !== "block" || !scan.entries.some((e) => isOurEntry(e.value, registered))) {
    return { changed: false, reason: `omp's ${path.basename(file)} has no entry for this plugin.` };
  }
  backup(file);
  const untouched = record?.written === digest(raw);
  if (untouched && record.created) unlinkSync(file);
  else writeAtomic(file, (untouched ? originalOf(record) : null) ?? withoutEntry(raw, registered));
  setRecord(file, null);
  return { changed: true, file, removedFile: untouched && record.created === true };
}

/** omp on this machine, and whether this plugin is in its `config.yml`. */
export function ompStatus({ env = process.env } = {}) {
  const { dir } = findDir(env);
  if (!dir) return null;
  const file = ompConfigFile(env);
  let configured = false;
  let current = false;
  try {
    const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
    const scan = scanExtensions(raw);
    const registered = registeredIn(loadRecords()[file]);
    // Added by hand, as install asks when it cannot edit the file.
    current = scan.kind === "unsupported" ? raw.split("\n").some((l) => !/^\s*#/.test(l) && l.includes(OMP_EXTENSION_PATH)) : (scan.entries ?? []).some((e) => e.value === OMP_EXTENSION_PATH);
    configured = current || (scan.entries ?? []).some((e) => isOurEntry(e.value, registered));
  } catch {
    configured = false;
  }
  return { harness: "omp", home: dir, file, configured, current };
}
