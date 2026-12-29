/**
 * Writing a configuration file that belongs to another program.
 *
 * The text goes to a temporary file beside the target and is renamed over it,
 * so a process killed mid-write leaves the old file whole. A rename also
 * replaces what the target was, and these files are the person's: one kept at
 * 0600 because it holds an API key has to stay at 0600, and one that is a
 * symlink into a dotfiles repository has to stay a symlink.
 */
import { writeFileSync, renameSync, unlinkSync, mkdirSync, chmodSync, statSync, realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";

/**
 * `mode` is what a file that does not exist yet gets; an existing one keeps
 * its own. `force` applies `mode` to an existing file too.
 */
export function writeAtomic(file, text, { mode = null, force = false } = {}) {
  let target = file;
  let current = null;
  try {
    target = realpathSync(file);
    current = statSync(target).mode & 0o777;
  } catch {
    // The file is new.
  }
  mkdirSync(path.dirname(target), { recursive: true });
  const want = force ? mode : current ?? mode;
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    // Private from the first byte: narrowing it after the write is too late.
    writeFileSync(tmp, text, want === null ? { flag: "wx" } : { flag: "wx", mode: want & 0o600 });
    if (want !== null) chmodSync(tmp, want);
    renameSync(tmp, target);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // nothing to clean up
    }
    throw err;
  }
}

/** For this plugin's own records and backups: readable by their owner only. */
export const writePrivate = (file, text) => writeAtomic(file, text, { mode: 0o600, force: true });
