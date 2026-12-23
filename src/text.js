/**
 * Text that came from outside, made safe to put on the bar.
 *
 * Everything the bar draws that it did not write itself arrives as text from
 * somewhere else: a model name and a session name from the payload, a brief
 * and a step from a subagent tick, a skill name from the hook, a branch name
 * and a pull request's labels from git and gh. None of those places promises
 * the text is printable, and the bar's own output is a stream of escape
 * sequences, so a control character in a value is not a display glitch — it
 * is a command the terminal runs.
 *
 * Two things went wrong before this existed, both measured rather than
 * imagined:
 *
 * A newline in any of those values split one bar line into two. The contract
 * with Claude Code is three lines; a value decided how many there were, and a
 * width guard that measures lines individually then measured a 340-column
 * line as if it fit in 120.
 *
 * A raw `U+001B` passed straight through to the terminal. `\x1b[2J` in a
 * skill name clears the reader's screen, and a half-written OSC 8 sequence in
 * a description can swallow the text after it into a hyperlink. The bar emits
 * its own colour and link escapes on purpose; a value's escapes are not the
 * bar's, and cannot be told apart downstream.
 *
 * So: C0 and C1 control characters go, `U+007F` goes, and any run of
 * whitespace becomes one space. A space rather than nothing, because a tab or
 * a newline in a description is separating two words and deleting it would
 * join them.
 *
 * This is a boundary, not a policy about what text is allowed. Anything
 * printable survives untouched, including the wide and Ambiguous characters
 * `displayWidth` exists to measure.
 */

import { displayWidth } from "./theme.js";

// C0 (U+0000-U+001F), DEL (U+007F), and C1 (U+0080-U+009F). C1 is included
// because a terminal decoding Latin-1 reads U+009B as a CSI introducer, which
// makes it an escape by another spelling.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

/** Each control character as a space, everything else as it was, spacing included. */
export function withoutControls(value) {
  return String(value).replace(CONTROL, " ");
}

/**
 * A string with no control characters and no runs of whitespace, or null.
 *
 * Null for anything that is not a string, and for a string with nothing left
 * after cleaning, so every caller's existing "this field is absent" path
 * handles a field that was present and unusable.
 */
export function plainText(value) {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned : null;
}

// An OSC 8 sequence, kept whole, or one mark of the Unicode Bidi_Control set.
const LINK_OR_BIDI = /(\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\))|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Drawn output with no mark that reorders the text beside it: a session name
 * holding `U+202E` draws the chips after it right to left on a shared screen.
 * The joiners stay, since emoji and some scripts are spelled with them.
 *
 * For what is about to be drawn, never for a value in hand: a branch or a path
 * may really hold a mark, and has to keep it to be compared, queried or opened.
 * A link's target is left as it is for the same reason.
 */
export function withoutBidi(drawn) {
  return String(drawn).replace(LINK_OR_BIDI, (mark, link) => link ?? "");
}

// A cut walks grapheme clusters, what a reader sees as one character: ⚠️ is a
// sign plus a variation selector, 1️⃣ three code points, a family emoji several
// joined by U+200D. Measured one code point at a time, the selector's second
// column was missed and a cut could fall inside a joined sequence, leaving a
// joiner glued to the ellipsis. Intl.Segmenter ships in every Node from 16;
// the fallback is the code-point walk this replaced.
// Built on first use, not when the module loads: constructing it loads ICU's
// break data, about 15 ms, and every redraw imports this module whether or not
// anything is cut (specs/079, FR-005).
let segmenter;
export function* graphemes(text) {
  if (segmenter === undefined) {
    segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  }
  // One at a time: a cut stops at its limit, however long the text is.
  if (!segmenter) yield* text;
  else for (const { segment } of segmenter.segment(text)) yield segment;
}

/**
 * A title cut to a number of terminal columns, its end replaced by `…`.
 *
 * The end goes because a title says the most at its start, the opposite of a
 * path. Whole characters only, so a wide one that would pass the limit is left
 * out, and no space is left hanging before the mark.
 */
export function cutToWidth(value, columns) {
  if (displayWidth(value) <= columns) return value;
  const room = columns - displayWidth("\u2026");
  let kept = "";
  for (const segment of graphemes(value)) {
    if (displayWidth(kept + segment) > room) break;
    kept += segment;
  }
  return `${kept.trimEnd()}\u2026`;
}
