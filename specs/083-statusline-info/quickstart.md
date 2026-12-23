# Quickstart: validating feature 083

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

Run from the repository root. The expected behavior is in [spec.md](spec.md), the rules in
[data-model.md](data-model.md) and the setting in [contracts/session-name-setting.md](contracts/session-name-setting.md).

## Commands that work today

**Suite**

```sh
npm test
```

Expect `0 failed`. One case in `bar-resilience.test.js` ("a quiet repository is not asked again...")
fails now and then on the untouched code; run again before blaming a change.

**One test file**

```sh
node scripts/tests/layout.test.js
```

**Shared fixtures at 80, 125, 160 and 175 columns**

```sh
for w in 80 125 160 175; do
  node --input-type=module -e "
    import { pathToFileURL } from 'node:url';
    const { payloads, plainRows } = await import(pathToFileURL(process.cwd() + '/scripts/host-fixtures.js'));
    for (const n of payloads()) console.log('== ' + n + ' at $w\n' + plainRows(n, $w).join('\n'));
  "
done
```

The rows of `critical`, `full` and `minimal` must be the same before and after the feature.

**Render time**

```sh
node scripts/bench.js --runs 100
```

This times the bench's own payload. SC-006 needs the options listed below.

## Commands that need the implementation

| Check | Command | Expect |
|---|---|---|
| New cases | `node scripts/tests/statusline-info.test.js` | no failure |
| SC-006 | `node scripts/bench.js --runs 100 --fixture cache --width 160`, on `main` with the bench change and on the branch | medians at most 5 ms apart |
| Shared expected rows | `node scripts/make-host-fixtures.js`, then `git diff --stat fixtures/host/expected` | only files of the new payload |
| Generated pages | `npm run previews`, `npm run composer`, `node scripts/generate-help.js` | no diff on a second run |

## Scenarios the new test file covers

In process, with stub sources, at SC-001's widths and at every width from 60 to 240:

1. Every chip drawn before is drawn after, for windows and credits, with the cache warm, closing,
   cold, and cold with a token count (FR-001).
2. No text or color of another chip changes, and a ratio that is not drawn takes no red fill (FR-004, FR-012).
3. One agent and one shell, two shells, no job, and awaiting the person (FR-003).
4. The name on and off, absent, 40 columns long, with wide characters and control characters, and
   alone on line 2 (FR-005 to FR-007).
5. Precedence of omit, arrangement, variable and default.
6. The ratio without credits: with its track, without it, then gone, with every other chip still there (FR-010).
7. A credits account shows the cache mark at the widths FR-013 lists, where the baseline was silent (SC-005).
8. A credits account, default settings and no job, compared after alignment (SC-004). Warm cache:
   identical to the baseline. Cold and closing: only the mark differs, and the padding of line 3's first chip is the same.
9. Codex, Copilot and OpenCode never draw the ratio.
10. Without credits, a ratio with caching not observed draws no chip, and a ratio of zero is drawn.
11. `sessionName` moved to line 1 by an arrangement does not shorten the directory.

## By eye, in a live session

1. Confirm the field: run with `CLAUDE_STATUSLINE_DEBUG=1` in a named session and check that
   `debug-last-payload.json` in the plugin's state directory has the key `session_name`. Do not copy the value
   anywhere, turn the variable off, and delete the file.
2. Start one background agent and one background shell and read line 2.
3. Resize the window slowly. A pick may come and go; no other chip may leave because of one.
