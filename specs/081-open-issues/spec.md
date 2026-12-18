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
- Only github.com remotes are asked (`gh api` queries its default host);
  the redraw takes the host from the payload's repository when it has one,
  so it runs no git for it, and starts no refresh for another host. Known
  limit: remotes that do not normalise to `https://github.com/` (an ssh
  port, `ssh.github.com:443`, an ssh config alias, `www.`) show nothing.
  Owner and name go as strings (`-f`), so a name like `2048` works.
- A repository GitHub does not know or the account cannot see (`NOT_FOUND`)
  is cached as `none`, like issues switched off; other failures cache nothing.
- Absent at zero, with issues switched off, outside a repository, or when
  `gh` fails (a failure caches nothing).
- Glyphs: Nerd Font U+F41B (nf-oct-issue_opened, outline checked in
  `src/preview/glyphs.json`), emoji 🎫, text ⦾ (U+29BE, East Asian Narrow).
- Fill: neutral role. Switched off with the usual omit list (`issues`).
- Doctor: `N open`, or why it is absent.
