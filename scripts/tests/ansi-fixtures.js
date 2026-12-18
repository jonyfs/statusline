/**
 * The ANSI output of the composer fixture at four widths, with the terminal
 * environment pinned, so a hash of it is a fact about the renderer and not
 * about the machine that made it (specs/056-runs-output-contract, SC-004).
 */
import { createHash } from "node:crypto";
import { renderReadings, gather } from "../../src/render.js";
import { PAYLOAD, SOURCES, FIXED_NOW, RENDER_OPTIONS } from "../composer-fixture.js";

export const WIDTHS = [80, 100, 144, 200];

// Link hints (specs/082) off: the hashes predate them and are about runs mode.
const PINNED = { TERM: "xterm", COLORTERM: "truecolor", CLAUDE_STATUSLINE_LINK_HINTS: "off" };
const CLEARED = [
  "TERM_PROGRAM", "KITTY_WINDOW_ID", "WT_SESSION", "VTE_VERSION", "COLORFGBG", "TMUX", "NO_COLOR",
  // Every setting the bar reads, so a developer's shell cannot move a hash.
  ...Object.keys(process.env).filter((n) => n.startsWith("CLAUDE_STATUSLINE_")),
];

/** Runs `fn` with the environment pinned, then puts it back. */
export function pinned(fn, extra = {}) {
  const names = [...Object.keys(PINNED), ...CLEARED, ...Object.keys(extra)];
  const before = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of CLEARED) delete process.env[n];
  Object.assign(process.env, PINNED, extra);
  try {
    return fn();
  } finally {
    for (const n of names) {
      if (before[n] === undefined) delete process.env[n];
      else process.env[n] = before[n];
    }
  }
}

/** The raw ANSI output of the fixture at `width`. */
export function ansiAt(width, extra = {}, options = {}) {
  // `renderReadings` takes the ASCII choice as an option; only the command
  // resolves it from the environment.
  const asciiArrows = extra.CLAUDE_STATUSLINE_ASCII === "1";
  return pinned(
    () =>
      renderReadings(gather(PAYLOAD, { ...SOURCES }, { now: FIXED_NOW * 1000 }), PAYLOAD, {
        ...RENDER_OPTIONS,
        maxWidth: width,
        maxHeight: 40,
        asciiArrows,
        ...options,
      }),
    extra
  );
}

export const sha = (text) => createHash("sha256").update(text).digest("hex");
