#!/usr/bin/env node
/**
 * Cross-platform smoke test. Run on Linux, macOS and Windows:
 *
 *   npm test
 *
 * This file is only the runner: it imports every `scripts/tests/*.test.js`
 * in name order and reports the tally. The cases themselves live one per
 * concern, so a change to the git parser and a change to the width guard
 * do not edit the same file.
 *
 * Nothing here touches ~/.claude/settings.json. Install and uninstall are
 * exercised against a throwaway HOME built by tests/fixtures/home.js.
 */

// The renderer reads COLUMNS and LINES now, so a suite that inherited them
// would pass or fail by the size of the window it was run in. Pin them, and
// let the cases that care about size pass their own.
process.env.COLUMNS = process.env.CLAUDE_STATUSLINE_TEST_COLUMNS || "200";
// The suite must not measure the terminal it runs in: a fixed COLUMNS is the
// size every case expects (see `terminalFor`).
process.env.CLAUDE_STATUSLINE_NO_TTY = "1";
process.env.LINES = process.env.CLAUDE_STATUSLINE_TEST_LINES || "40";

// Clock faces and reset labels derive from LOCAL time, so a case that
// asserts against a rendered bar passes in one timezone and fails in
// another. `scripts/generate-previews.js` pins this for the same reason;
// the suite needs it too, and it has to happen before any Date exists.
process.env.TZ = "UTC";

// Colour depth and underline style follow the terminal the suite was started
// in, and so would every colour sequence a case asserts against. Pin a
// truecolor terminal that draws no styled underline; the cases that care
// about either set their own around one render.
process.env.COLORTERM = "truecolor";
for (const name of ["TERM_PROGRAM", "KITTY_WINDOW_ID", "WEZTERM_EXECUTABLE", "WT_SESSION", "VTE_VERSION", "COLORFGBG", "NO_COLOR", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"]) {
  delete process.env[name];
}
process.env.TERM = "xterm";

import { readdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { summary } from "./test-harness.js";

// Every case runs in a throwaway HOME. The renderer reads session state, the
// sample history and the caches from ~/.claude/statusline, and install writes
// ~/.claude/settings.json. Leaving each case to remember `withHome` failed
// twice: fixtures landed in the real tasks directory (cd4bacb), and a render
// case read the machine's own sample history and failed whenever it held a
// burn rate. Set before any test module loads; `withHome` still nests inside.
const suiteHome = mkdtempSync(path.join(os.tmpdir(), "statusline-suite-home-"));
process.env.HOME = suiteHome;
process.env.USERPROFILE = suiteHome;

// Automatic updates are the default, and a render case that forgets to stub
// the update probe would otherwise start a real check against the clone
// running the suite, which in `auto` means a `git pull` of it. The update
// cases pass their own behaviour and their own temporary repositories.
process.env.CLAUDE_STATUSLINE_UPDATES = "off";

// Link hints (specs/082) put a fragment on every https link, which every case
// that asserts an address would otherwise have to spell. The hint cases turn
// them on around their own render.
process.env.CLAUDE_STATUSLINE_LINK_HINTS = "off";

// The session name (specs/083) is off unless a case turns it on.
delete process.env.CLAUDE_STATUSLINE_SESSION_NAME;

const testDir = fileURLToPath(new URL("./tests/", import.meta.url));

console.log(`\nstatusline smoke test — ${process.platform} / node ${process.version}\n`);

const files = readdirSync(testDir)
  .filter((name) => name.endsWith(".test.js"))
  .sort();

for (const name of files) {
  console.log(`${name}`);
  await import(pathToFileURL(path.join(testDir, name)).href);
}

process.exit(summary() === 0 ? 0 : 1);
