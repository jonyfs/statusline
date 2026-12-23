/**
 * Fitting the bar to the terminal it is actually in.
 *
 * Two facts drive this module. Claude Code sets `COLUMNS` and `LINES` before
 * running the command, so the real dimensions are knowable rather than
 * assumed at 120 columns and four rows. And with thirty segments
 * competing for those columns, most redraws cannot show everything, so
 * something is always being dropped.
 *
 * The only question is whether that choice was made on purpose. Source order
 * made it by accident: the last segment added was the first one lost,
 * regardless of what it said. Here it is made by the priority in the
 * registry, the way iTerm2's status bar has done it for years.
 *
 * Position and presence stay separate. Priority decides whether a segment
 * appears; its order decides where. A segment therefore never slides
 * sideways because a neighbour disappeared, and the eye can learn where
 * things are.
 */

import { openSync, closeSync } from "node:fs";
import tty from "node:tty";
import { displayWidth } from "./theme.js";
import { PRIORITY_BANDS } from "./segments.js";
import { copilotPadding } from "./copilotSettings.js";

/** What to assume when Claude Code is too old to set `COLUMNS`. */
export const DEFAULT_WIDTH = 120;

/** The blank columns between two groups on line 3 (the review's section 5.5: three). */
export const GROUP_GAP = 3;

/** A Powerline separator occupies one column between segments. */
const SEPARATOR_COLUMNS = 1;

function positiveInt(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** The terminal's width, or 120 when it cannot be known. */
export function terminalWidth() {
  return positiveInt(process.env.COLUMNS) ?? DEFAULT_WIDTH;
}

/**
 * The terminal's height, or `Infinity` when it cannot be known.
 *
 * Unlimited is the safe unknown here: it means "render everything", which is
 * what this project did before it could read the value at all.
 */
export function terminalHeight() {
  return positiveInt(process.env.LINES) ?? Infinity;
}

/**
 * The size of the controlling terminal, read from `/dev/tty`, or null.
 *
 * GitHub Copilot CLI runs the command with all three streams piped and sets
 * neither `COLUMNS` nor `LINES`, but it does not detach it, so the command
 * still shares Copilot's terminal (specs/033-copilot-parity: `stty size
 * </dev/tty` printed `40 117` from inside Copilot 1.0.91). With no controlling
 * terminal the open fails with ENXIO, which the caller turns into the default.
 */
export function readTtySize() {
  let fd;
  let stream;
  try {
    fd = openSync("/dev/tty", "r+");
    stream = new tty.WriteStream(fd);
    const columns = positiveInt(stream.columns);
    const rows = positiveInt(stream.rows);
    return columns ? { columns, rows } : null;
  } catch {
    return null;
  } finally {
    // The stream owns the descriptor once it exists; before that, nothing does.
    if (stream) stream.destroy();
    else if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Copilot's terminal, less the padding Copilot puts before every line, or null
 * when it cannot be read. Windows has no `/dev/tty`, so it is not tried there
 * (Principle IX).
 */
export function copilotTerminal({ platform = process.platform, readTty = readTtySize, settings = null } = {}) {
  if (platform === "win32") return null;
  let size;
  try {
    size = readTty();
  } catch {
    return null;
  }
  const columns = positiveInt(size?.columns);
  if (!columns) return null;
  // Never below the floor a single segment needs; a padding as wide as the
  // window is Copilot's problem to draw, not a reason to fit to nothing.
  const usable = Math.max(20, columns - copilotPadding(settings));
  return { columns: usable, rows: positiveInt(size?.rows) ?? Infinity, source: "tty" };
}

/**
 * The size a redraw fits to, and where it came from.
 *
 * Measured inside Claude Code 2026-11-09 (specs/079, T3): the command runs with
 * no controlling terminal (`/dev/tty` fails) and with `COLUMNS` and `LINES` set
 * to the window, updated on the next redraw after a resize (373, then 143 after
 * the window was narrowed). So under Claude Code `COLUMNS` is the answer. The
 * tty is read too, for a host that sets nothing or a stale value; when both are
 * known the smaller wins, because a bar narrower than its window costs nothing
 * and one wider wraps (FR-008). `CLAUDE_STATUSLINE_NO_TTY=1` skips the read (the
 * test suite does). `CLAUDE_STATUSLINE_WIDTH_MARGIN` reserves columns at the
 * right for a host that draws in less than it reports (FR-011). Anything else
 * keeps 120 columns.
 */
export function terminalFor(harness, { env = process.env, platform = process.platform, readTty = readTtySize, settings = null } = {}) {
  const fit = (size) => withMargin(size, env);
  // Rows from LINES only: the tty's height is the whole terminal, not the
  // area the status line is drawn in (specs/079, FR-009).
  const rows = positiveInt(env?.LINES) ?? Infinity;
  const fromEnv = positiveInt(env?.COLUMNS);
  // Copilot keeps its own rule (specs/033): COLUMNS, then the tty less padding.
  if (harness === "copilot") {
    if (fromEnv) return fit({ columns: fromEnv, rows, source: "COLUMNS" });
    const measured = copilotTerminal({ platform, readTty, settings: typeof settings === "function" ? settings() : settings });
    if (measured) return fit(measured);
    return fit({ columns: DEFAULT_WIDTH, rows, source: "default" });
  }
  let fromTty = null;
  if (platform !== "win32" && env?.CLAUDE_STATUSLINE_NO_TTY !== "1") {
    try {
      fromTty = positiveInt(readTty()?.columns);
    } catch {
      fromTty = null;
    }
  }
  if (fromEnv && fromTty) {
    if (fromEnv === fromTty) return fit({ columns: fromEnv, rows, source: "COLUMNS" });
    return fit({ columns: Math.min(fromEnv, fromTty), rows, source: "min(tty,COLUMNS)" });
  }
  // Claude Code spawns the status line with CLAUDE_PROJECT_DIR set and no
  // tty. Its footer draws the line inside paddingX 2 and cuts each line with
  // "…", so COLUMNS (the whole window) overstates the room by 4 and the help
  // chip at the right end was the part cut off (read in Claude Code 2.1.321).
  if (fromEnv) {
    const size = { columns: fromEnv, rows, source: "COLUMNS" };
    return fit(env?.CLAUDE_PROJECT_DIR ? footerInset(size) : size);
  }
  if (fromTty) return fit({ columns: fromTty, rows, source: "tty" });
  return fit({ columns: DEFAULT_WIDTH, rows, source: "default" });
}

/** The right-hand margin a person asked for, 0 to 8 columns (FR-011). */
export const CLAUDE_FOOTER_INSET = 4;
function footerInset(size) {
  return { ...size, columns: Math.max(Math.min(size.columns, 20), size.columns - CLAUDE_FOOTER_INSET), inset: CLAUDE_FOOTER_INSET };
}
export function widthMargin(env = process.env) {
  const raw = env?.CLAUDE_STATUSLINE_WIDTH_MARGIN;
  if (raw === undefined || raw === "") return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 8 ? n : 0;
}

function withMargin(size, env) {
  const margin = widthMargin(env);
  if (!margin) return size;
  // Never below 20 columns of room, and never wider than the window itself:
  // a margin narrows the line, it does not widen a tiny one.
  return { ...size, columns: Math.min(size.columns, Math.max(20, size.columns - margin)), margin };
}

/** What a row of segments costs in columns, separators included. */
export function rowWidth(row) {
  if (!row.length) return 0;
  const content = row.reduce((total, s) => total + displayWidth(s.text), 0);
  // One blank column where a line-3 group changes, and the caps a style adds
  // to every chip (`extra`, set by the renderer for the pill style).
  let gaps = 0;
  let extra = 0;
  row.forEach((s, i) => {
    extra += s.extra ?? 0;
    if (i > 0 && s.group && row[i - 1].group && s.group !== row[i - 1].group) gaps += 1;
  });
  return content + row.length * SEPARATOR_COLUMNS + gaps * GROUP_GAP + extra;
}

/**
 * Drops the least important segments until the row fits.
 *
 * Returns the survivors in their original order, so the line's shape is
 * stable even as its contents come and go. The highest-priority segment is
 * always kept: a bar with one thing on it that overflows by a column beats a
 * bar with nothing on it.
 */
function fitBase(row, width) {
  if (rowWidth(row) <= width) return row;

  // A pinned segment (the help chip) is kept while there is room for it. Its
  // width is taken off the top, and the others fit into what is left. The
  // budget is reduced again if the group gap between them pushes the line
  // over. When even that does not fit, the pin is dropped for this row and
  // the ordinary priority fit decides, so a pinned chip never makes a row
  // wider than its window (specs/079, FR-012).
  const pinned = row.filter((s) => s.pinned);
  if (pinned.length) {
    const free = row.filter((s) => !s.pinned);
    let budget = width - rowWidth(pinned);
    while (budget > 0) {
      const fitted = new Map(fitBase(free, budget).map((s) => [s.key, s]));
      const out = row.filter((s) => s.pinned || fitted.has(s.key)).map((s) => (s.pinned ? s : fitted.get(s.key)));
      const over = rowWidth(out) - width;
      if (over <= 0) return out;
      budget -= over;
    }
    return fitBase(
      row.map((s) => (s.pinned ? { ...s, pinned: false } : s)),
      width
    );
  }

  const byPriority = [...row].sort((a, b) => a.priority - b.priority);
  const dropped = new Set();
  // A segment may carry `variants`: shorter texts, in the order it gives
  // them up. When the guard reaches such a segment it tries each before
  // dropping it, so the segment loses its least essential words first. The
  // order between segments is still priority's: a lower-priority neighbour
  // goes before this one shortens (specs/025-prompt-cache-chip).
  const shortened = new Map();
  const current = () =>
    row.filter((s) => !dropped.has(s.key)).map((s) => (shortened.has(s.key) ? { ...s, text: shortened.get(s.key) } : s));

  // Before the first essential segment would be dropped, every essential
  // segment still standing gives up the text it can spare, lowest priority
  // first: the 7-day reset, then the 5-hour countdown, then the spend reset.
  // Lower priorities have all gone by then, since the loop reaches essentials
  // last, and they do not come back into the room this frees
  // (specs/027-bar-polish).
  let essentialsShortened = false;
  const shortenEssentials = () => {
    essentialsShortened = true;
    for (const s of byPriority) {
      if (s.priority < PRIORITY_BANDS.essential || dropped.has(s.key)) continue;
      // A chip's icon-only form (`iconLast`) is a last resort: it is tried
      // when the loop reaches the chip, not here, so one essential going to
      // its icon does not take every other name down with it (specs/054).
      const forms = s.iconLast ? (s.variants || []).slice(0, -1) : s.variants || [];
      for (const text of forms) {
        shortened.set(s.key, text);
        const kept = current();
        if (rowWidth(kept) <= width) return kept;
      }
    }
    return null;
  };

  for (const candidate of byPriority) {
    if (dropped.size === row.length - 1) break;
    if (!essentialsShortened && candidate.priority >= PRIORITY_BANDS.essential) {
      const kept = shortenEssentials();
      if (kept) return kept;
    }
    if (shortened.has(candidate.key) && candidate.priority >= PRIORITY_BANDS.essential) {
      // A chip with an icon-only form still has that step to give.
      const last = candidate.iconLast ? (candidate.variants || []).at(-1) : null;
      if (last && shortened.get(candidate.key) !== last) {
        shortened.set(candidate.key, last);
        const kept = current();
        if (rowWidth(kept) <= width) return kept;
        continue;
      }
      // Already at its shortest; nothing left but to drop it.
      shortened.delete(candidate.key);
      dropped.add(candidate.key);
      const kept = current();
      if (rowWidth(kept) <= width) return kept;
      continue;
    }
    for (const text of candidate.variants || []) {
      shortened.set(candidate.key, text);
      const kept = current();
      if (rowWidth(kept) <= width) return kept;
    }
    shortened.delete(candidate.key);
    dropped.add(candidate.key);
    const kept = current();
    if (rowWidth(kept) <= width) return kept;
  }

  const survivor = [...row].sort((a, b) => b.priority - a.priority)[0];
  // The one chip left still gives up its words before the line overflows.
  for (const text of survivor.variants || []) {
    const shorter = { ...survivor, text };
    if (rowWidth([shorter]) <= width) return [shorter];
  }
  return [survivor];
}

/**
 * The chips of a row that are fitted the way the bar always fitted them. A
 * chip whose rule is `enter`, or that has only a mark to show, is left out: it
 * may take what the others leave, and never makes one of them give way.
 */
export function baseChips(row) {
  return row.filter((s) => s.spare?.as !== "enter" && s.text !== undefined);
}

/** What a chip may draw with columns left over, longest first, given what is drawn. */
function offersOf(s, drawn) {
  const standing = drawn.get(s.key);
  switch (s.spare.as) {
    // The longer text, for a chip that kept its full one.
    case "widen":
      return s.wide && standing && standing.text === s.text ? [s.wide] : [];
    case "enter":
      return s.text === undefined ? [] : [s.text, ...(s.variants || [])];
    // The bare mark, for a chip that is not drawn and whose state no other chip shows.
    case "mark":
      return s.mark && !standing && !drawn.has(s.spare.unless) ? [s.mark] : [];
    default:
      return [];
  }
}

/**
 * Fits a row the way every row was fitted before the offers existed. The
 * chips that only take spare columns wait for `layLines`.
 */
export function fitToWidth(row, width = terminalWidth()) {
  const candidates = baseChips(row);
  return candidates.length ? fitBase(candidates, width) : [];
}

/** A chip widened with trailing spaces to a number of columns, and by how much. */
function padTo(s, columns) {
  const pad = columns - displayWidth(s.text);
  return pad > 0 ? { ...s, text: s.text + " ".repeat(pad), pad: (s.pad ?? 0) + pad } : s;
}
const unpadded = (s) => (s.pad ? { ...s, text: s.text.slice(0, -s.pad), pad: 0 } : s);

/**
 * Offers a line the columns it has left (specs/083-statusline-info).
 *
 * `line` is the row as it was fitted and aligned. A chip with a `spare` rule
 * is offered the remaining columns, highest priority first, and takes them
 * only when the line still fits with every other chip exactly as it was, the
 * padding of the first one included. So an offered chip is the first to leave
 * as a window narrows, whatever its priority, and it never costs another chip
 * a column. An offer does not open a line: an empty one stays empty.
 *
 * `spare` is the rule in force (`spareFor` in `src/segments.js`), already
 * resolved for the account.
 */
function offerSpare(row, line, width) {
  const offered = row.filter((s) => s.spare).sort((a, b) => b.priority - a.priority);
  if (!line.length || !offered.length) return line;

  // The column the lines meet at, when this one is padded to reach it. It
  // belongs to whichever chip opens the line, a longer form or an entering
  // chip included.
  const boundary = line[0].pad ? displayWidth(line[0].text) : 0;
  let drawn = new Map(line.map((s) => [s.key, unpadded(s)]));
  // In the row's own order, since the gaps between groups depend on neighbours.
  const laid = (chips) => {
    const [first, ...rest] = row.filter((s) => chips.has(s.key)).map((s) => chips.get(s.key));
    return [padTo(first, boundary), ...rest];
  };
  for (const s of offered) {
    for (const text of offersOf(s, drawn)) {
      const next = new Map(drawn).set(s.key, { ...s, text });
      if (rowWidth(laid(next)) > width) continue;
      drawn = next;
      break;
    }
  }
  return laid(drawn);
}

/**
 * Pads the first segment of every line to a common width, so the boundaries
 * line up down the bar and four lines read as one small table.
 *
 * Alignment yields to the width limit. The two can disagree, and only one of
 * them has a consequence: a padded line that overflows wraps, and a wrapped
 * bar costs a whole terminal row to save a few columns of tidiness.
 */
export function alignColumns(lines, width = terminalWidth()) {
  const firsts = lines.map((line) => line[0]).filter(Boolean);
  if (firsts.length < 2) return lines;

  const target = Math.max(...firsts.map((s) => displayWidth(s.text)));

  return lines.map((line) => {
    if (!line.length) return line;
    const first = line[0];
    const padding = target - displayWidth(first.text);
    if (padding <= 0) return line;
    if (rowWidth(line) + padding > width) return line;
    return [padTo(first, target), ...line.slice(1)];
  });
}

/**
 * The lines as they are drawn: aligned, then offered what is left over. Each
 * entry is a `row`, every chip that could be on the line, and `fitted`, what
 * `fitToWidth` kept of it. The renderer and the composer page both end here.
 *
 * The offers come after the alignment, so none of them is paid for with the
 * padding a line already had. The second pass follows a first chip that took
 * its longer form. It only adds: a line without room keeps the padding it has.
 */
export function layLines(lines, width = terminalWidth()) {
  const aligned = alignColumns(lines.map(({ fitted }) => fitted), width);
  return alignColumns(lines.map(({ row }, i) => offerSpare(row, aligned[i], width)), width);
}

/**
 * Which lines render, given the rows available.
 *
 * Skills go first, then whatever an arrangement has put on line 4, then the
 * place. Line 3 is the last one standing, because it carries the limits whose
 * consequence you cannot undo — and since the merge of 2026-09-07 it carries
 * the model with them, so the survivor also says what is doing the spending.
 * Line 1 outlives line 2 because where you are and which branch you are on
 * decide whether an edit is safe.
 *
 * Line 4 is empty unless an arrangement moves something there. It sheds
 * before line 1 because the bar cannot know what a person put on it, and the
 * lines it does know about were ordered by the owner on 2026-08-26.
 *
 * Everything comes back the moment the rows do. Shedding is a response to
 * the window, not a mode the bar gets stuck in.
 */
const SHED_ORDER = [2, 4, 1];

export function linesToRender(available = terminalHeight(), present = [1, 2, 3]) {
  let keep = [...present];
  for (const line of SHED_ORDER) {
    if (keep.length <= available) break;
    keep = keep.filter((n) => n !== line);
  }
  return keep;
}
