---
track: quick
status: done
---

# 082: Hover hints on linked chips

## Request

A tooltip for each piece of information on the bar.

## Constraint

A terminal has no tooltip. Terminals that support OSC 8 (iTerm2, WezTerm,
Ghostty, ...) show a link's address when the pointer rests on it; that is
the only text a hover can show. Chips without a link show nothing on hover.

## Behaviour

- `SEGMENT_HINT` in `src/segments.js`: a few words per linked chip.
- `withHint(url, key)` appends `#<hint>` (spaces as hyphens) when the
  address is https, has no fragment yet, and the key has a hint. File and
  terminal-tab links are left alone.
- Applied in `src/render.js` just before the rows go to `renderRow`, on the
  way to the terminal only; the pool and the composer page keep the plain address.
- `CLAUDE_STATUSLINE_LINK_HINTS=off` turns it off. The suite and the ANSI
  hashes pin it off; the hint case turns it on around its own render.
- Full explanations stay where they were: `doctor --explain`, the composer
  page hover, and the help page.
