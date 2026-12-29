/**
 * OpenCode's TUI configuration, as install and uninstall edit it
 * (specs/038-opencode, specs/084-omp).
 *
 * OpenCode 1.x lists TUI plugins in `tui.json`, key `plugin`; OpenCode 2.x in
 * `cli.json`, key `plugins`. Both are in the global config directory,
 * `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode`. On its first start 2.x
 * copies `tui.json` into a new `cli.json` and never reads `tui.json` again, so
 * an entry this plugin wrote once can be in both files.
 *
 * An entry is a path, `[path, options]` (1.x) or `{package, options}` (2.x).
 * This plugin's is the folder `src/opencode` in this clone: its package.json
 * names the TUI entry, which both versions follow. 2.x skips an entry that
 * names the .tsx file itself, which is what releases up to 1.70 wrote. A path
 * that only ends the same way may be somebody else's plugin, and stays.
 *
 * Install edits each of the two files that exists, and creates `tui.json` when
 * neither does. It keeps every other key and entry, and records what was in a
 * file so uninstall can put the same bytes back as long as nothing else
 * changed (Principle IV).
 */

import { existsSync, readFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { writeAtomic, writePrivate } from "./atomicWrite.js";

export const OPENCODE_PLUGIN_PATH = fileURLToPath(new URL("./opencode", import.meta.url));

export const opencodeConfigDir = (env = process.env) =>
  path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode");

/** `tui.json`, or `tui.jsonc` when only that one exists. */
export function opencodeTuiFile(env = process.env) {
  const dir = opencodeConfigDir(env);
  const json = path.join(dir, "tui.json");
  const jsonc = path.join(dir, "tui.jsonc");
  return !existsSync(json) && existsSync(jsonc) ? jsonc : json;
}

/** OpenCode 2's file. When it is there, OpenCode reads it and not `tui.json`. */
const opencodeCliFile = (env = process.env) => path.join(opencodeConfigDir(env), "cli.json");

/** The files that exist, the one OpenCode reads first, each with its list's key. */
function configFiles(env) {
  return [
    { file: opencodeCliFile(env), key: "plugins" },
    { file: opencodeTuiFile(env), key: "plugin" },
  ].filter((t) => existsSync(t.file));
}

const recordFile = (home = os.homedir()) => path.join(home, ".claude", "statusline", "opencode-config.json");

/** What each file held before install, by path. Releases up to 1.70 kept one file's record on its own. */
function loadRecords() {
  try {
    const saved = JSON.parse(readFileSync(recordFile(), "utf8"));
    if (typeof saved?.file === "string") return { [saved.file]: saved };
    return saved?.files !== null && typeof saved?.files === "object" ? saved.files : {};
  } catch {
    return {};
  }
}

function saveRecords(files) {
  const file = recordFile();
  if (Object.keys(files).length === 0) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  writePrivate(file, JSON.stringify({ files }, null, 2) + "\n");
}

/** Every path install put in a file, by its records. The first format has no `plugin`, only the text it wrote. */
function registeredPaths(records) {
  return Object.values(records).flatMap((r) => {
    if (typeof r?.plugin === "string") return [r.plugin];
    try {
      const { plugin } = JSON.parse(r.written);
      return plugin.map(specOf).filter((spec) => LOOKS_LIKE_OURS.test(spec));
    } catch {
      return [];
    }
  });
}

/** JSON with its comments taken out. A string is matched first, so what looks like a comment inside one stays. */
const withoutComments = (raw) => raw.replace(/"(?:[^"\\\n]|\\.)*"|\/\*[\s\S]*?\*\/|\/\/.*$/gm, (m) => (m[0] === '"' ? m : ""));

/**
 * The config object and whether comments were dropped. Throws on a file that
 * is not a JSON object, without the parser's message, which quotes the file.
 */
export function readTuiConfig(file) {
  if (!existsSync(file)) return { config: null, raw: null, hadComments: false };
  const raw = readFileSync(file, "utf8");
  const stripped = withoutComments(raw);
  let config;
  try {
    config = JSON.parse(stripped.trim() || "{}");
  } catch {
    throw new Error("it is not valid JSON.");
  }
  if (config === null || typeof config !== "object" || Array.isArray(config)) throw new Error("it is not a config object.");
  return { config, raw, hadComments: stripped !== raw };
}

const LOOKS_LIKE_OURS = /[\\/]src[\\/]opencode[\\/]tui\.tsx$/;

const specOf = (entry) => (Array.isArray(entry) ? entry[0] : entry !== null && typeof entry === "object" ? entry.package : entry);

/** The same entry with its options, pointing at this clone. */
function pointedHere(entry) {
  if (Array.isArray(entry)) return [OPENCODE_PLUGIN_PATH, ...entry.slice(1)];
  if (entry !== null && typeof entry === "object") return { ...entry, package: OPENCODE_PLUGIN_PATH };
  return OPENCODE_PLUGIN_PATH;
}

const isCurrent = (entry) => specOf(entry) === OPENCODE_PLUGIN_PATH;

const manifestName = (dir) => {
  try {
    return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).name;
  } catch {
    return null;
  }
};

/** The plugin of some clone, by its name in a package.json: the folder, or the .tsx file of a clone up to 1.70. */
function isPluginOfAClone(p) {
  if (LOOKS_LIKE_OURS.test(p)) return manifestName(path.resolve(path.dirname(p), "..", "..")) === "@jonfys/statusline";
  return /[\\/]src[\\/]opencode[\\/]?$/.test(p) && manifestName(p) === "statusline-opencode";
}

/** An entry that points at this plugin: this clone's, another clone's, or one an install recorded. */
export function isOurEntry(entry, registered = []) {
  const spec = specOf(entry);
  if (typeof spec !== "string") return false;
  let p = spec;
  try {
    if (spec.startsWith("file://")) p = fileURLToPath(spec);
  } catch {
    return false;
  }
  return p === OPENCODE_PLUGIN_PATH || registered.includes(p) || isPluginOfAClone(p);
}

/**
 * Adds this plugin to OpenCode. `backup(file)` saves a copy before any write
 * and returns where. Returns what the CLI prints.
 */
export function installOpencode({ env = process.env, backup }) {
  const dir = opencodeConfigDir(env);
  if (!existsSync(dir)) return { ok: false, reason: `OpenCode is not set up here: ${dir} does not exist. Run opencode once, then install again.` };
  const found = configFiles(env);
  const targets = found.length ? found : [{ file: opencodeTuiFile(env), key: "plugin" }];
  // Every file is read before any is written: a refusal leaves all as they were.
  for (const target of targets) {
    try {
      Object.assign(target, readTuiConfig(target.file));
    } catch (err) {
      return { ok: false, reason: `Could not read ${target.file}: ${err.message}` };
    }
    if (target.config?.[target.key] !== undefined && !Array.isArray(target.config[target.key])) {
      return { ok: false, reason: `${target.file} has a "${target.key}" key that is not a list; install does not edit it.` };
    }
  }
  const results = targets.map((target) => addEntry(target, backup));
  const main = results[0];
  const changed = results.filter((r) => r.entry !== "present");
  const notes = results.flatMap((r) => r.notes);
  for (const r of results.slice(1)) {
    if (r.entry !== "present") notes.push(`${r.file} was updated too${r.backupPath ? `; its backup is ${r.backupPath}` : ""}.`);
  }
  return {
    ok: true,
    harness: "opencode",
    file: main.file,
    backupPath: main.backupPath,
    entry: main.entry === "present" && changed.length ? changed[0].entry : main.entry,
    plugin: OPENCODE_PLUGIN_PATH,
    notes,
  };
}

function addEntry({ file, key, config: read, raw, hadComments }, backup) {
  const config = read ?? { $schema: "https://opencode.ai/tui.json" };
  const list = config[key] ?? [];
  const records = loadRecords();
  const registered = registeredPaths(records);
  const ours = list.filter((e) => isOurEntry(e, registered));
  const others = list.filter((e) => !isOurEntry(e, registered));
  const notes = others
    .map(specOf)
    .filter((spec) => typeof spec === "string" && LOOKS_LIKE_OURS.test(spec))
    .map((spec) => `${spec} is also in the list. If it is an old clone of this plugin, remove it by hand.`);
  if (ours.length === 1 && isCurrent(ours[0])) return { file, entry: "present", backupPath: null, notes };
  config[key] = [...others, ours.length ? pointedHere(ours[0]) : OPENCODE_PLUGIN_PATH];
  const backupPath = raw !== null ? backup(file) : null;
  const text = JSON.stringify(config, null, 2) + "\n";
  const previous = records[file];
  writeAtomic(file, text);
  // The first install's original is the one to restore, and a later install
  // that only points the entry at another clone keeps it. Once the person has
  // edited the file in between, or the entry got there some other way, that
  // original would erase an edit or bring an old entry back, so uninstall
  // takes the entry out instead.
  records[file] =
    previous && raw !== null && previous.written === raw
      ? { ...previous, plugin: OPENCODE_PLUGIN_PATH, written: text }
      : ours.length
        ? { file, plugin: OPENCODE_PLUGIN_PATH, created: false, original: null, written: null }
        : { file, plugin: OPENCODE_PLUGIN_PATH, created: raw === null, original: raw, written: text };
  saveRecords(records);
  return {
    file,
    entry: ours.length ? "updated" : "added",
    backupPath,
    notes: hadComments ? [...notes, `${file} had comments; they are in the backup and not in the rewritten file.`] : notes,
  };
}

/** Removes this plugin's entry from OpenCode's files, and nothing else. */
export function uninstallOpencode({ env = process.env, backup }) {
  const targets = configFiles(env);
  if (!targets.length) return { changed: false, reason: `${opencodeTuiFile(env)} does not exist.` };
  const removed = [];
  const failed = [];
  for (const { file, key } of targets) {
    try {
      const gone = removeEntry(file, key, backup);
      if (gone) removed.push(gone);
    } catch (err) {
      failed.push(`Could not edit ${file}: ${err.message}`);
    }
  }
  if (!removed.length) {
    return { changed: false, reason: failed[0] ?? `OpenCode's ${targets.map((t) => path.basename(t.file)).join(" and ")} has no entry for this plugin.` };
  }
  return { changed: true, ...removed[0], also: removed.slice(1), failed };
}

function removeEntry(file, key, backup) {
  const { config, raw } = readTuiConfig(file);
  const list = Array.isArray(config[key]) ? config[key] : [];
  const records = loadRecords();
  const registered = registeredPaths(records);
  if (!list.some((e) => isOurEntry(e, registered))) return null;
  backup(file);
  const record = records[file];
  let removedFile = false;
  // Nothing changed since install: the file goes back to the bytes it had,
  // or away if install created it.
  if (record && record.written === raw && (record.created || typeof record.original === "string")) {
    if (record.created) unlinkSync(file);
    else writeAtomic(file, record.original);
    removedFile = record.created;
  } else {
    writeAtomic(file, JSON.stringify({ ...config, [key]: list.filter((e) => !isOurEntry(e, registered)) }, null, 2) + "\n");
  }
  delete records[file];
  saveRecords(records);
  return { file, removedFile };
}

/** OpenCode on this machine, and whether this plugin is in the file it reads. */
export function opencodeStatus({ env = process.env } = {}) {
  const dir = opencodeConfigDir(env);
  if (!existsSync(dir)) return null;
  const { file, key } = configFiles(env)[0] ?? { file: opencodeTuiFile(env), key: "plugin" };
  let configured = false;
  let current = false;
  try {
    const list = readTuiConfig(file).config?.[key];
    if (Array.isArray(list)) {
      const registered = registeredPaths(loadRecords());
      configured = list.some((e) => isOurEntry(e, registered));
      current = list.some(isCurrent);
    }
  } catch {
    configured = false;
  }
  return { harness: "opencode", home: dir, file, configured, current };
}
