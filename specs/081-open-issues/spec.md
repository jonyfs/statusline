---
track: quick
status: done
---

# 081: Open issues on line 1

## Request

Show the number of open issues of the repository on the first line; a click
opens GitHub on the repository's issue list.

## Behaviour

- Segment `issues`, line 1, after `alerts` (order 66, priority 53, useful
  band): ` <issue glyph> issues N `, shortened to ` <glyph> N ` for width.
- Linked (OSC 8) to `<remote>/issues`.
- Count from one `gh api graphql` call:
  `repository { hasIssuesEnabled issues(states: OPEN) { totalCount } }`.
  Pull requests are not counted (REST `open_issues_count` would include them).
- Read from cache only; the detached refresh fills it every ten minutes
  (`MAX_AGE_MS.issues`, budget 5 s). Nothing during a redraw.
- Absent at zero, with issues switched off, outside a repository, or when
  `gh` fails (a failure caches nothing).
- Glyphs: Nerd Font U+F41B (nf-oct-issue_opened, outline checked in
  `src/preview/glyphs.json`), emoji 🎫, text ⦾ (U+29BE, East Asian Narrow).
- Fill: neutral role. Switched off with the usual omit list (`issues`).
- Doctor: `N open`, or why it is absent.
