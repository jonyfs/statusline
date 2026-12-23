# Research: 083 statusline info

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

Spec: [spec.md](spec.md). Plan: [plan.md](plan.md).

Measurements come from a throwaway prototype, run in process with stub sources at every width from
60 to 240 columns. The stub session has three skills, a todo, plan mode, tool calls, four MCP
servers, account, model, effort, context, both windows, duration, tokens, savings and the help chip.
Widths are the columns the renderer may use; inside Claude Code that is the window minus 4.

## R1. Agent and shell counts

**Decision**: read `activity.background.agents` and `activity.background.shells`. Change no reader.

**Rationale**: `scanTail` in `src/transcriptTail.js` already returns the two pending counts, and
`getSessionActivity` passes them on. They are added together only in the activity builder in
`src/render.js`. The existing two-hour limit on a job with no recorded end still applies.

**Wording**: `working · 1 agent · 2 shells`, singular at one, a zero kind left out. Today's text
stays the base form. Codex and OpenCode report zero for both, so their chip does not change.

**Alternatives**: making `N bg` a shorter variant of the split text. Rejected: `fitToWidth` drops
lower-priority neighbors before it shortens a chip, so the split would cost the permission mode,
the tool calls or the MCP count.

## R2. Session name

**Decision**: use `readings.sessionName`, which `gather` already fills from `payload.session_name`
through `payloadText`; that function strips control characters. Cut to 24 display columns with
`…`, counting the mark.

**Not confirmed (T001, 2026-12-23)**: the spec has the field `session_name` from Claude Code's
documentation only. No debug payload was on this machine, and the strings of the installed binary
(2.1.357) do not settle it. The check needs a named interactive session with
`CLAUDE_STATUSLINE_DEBUG=1`, which a person has to start: look for the key and its type, do not record
the value, since it can describe private work, and delete the file. If the key is absent, no chip is
drawn and the doctor says the payload has no name.

**Cut helper**: `trimFromLeft` in `src/render.js` keeps the end of a path. A title needs its start,
so `src/text.js` gains the opposite cut, by display width.

**Glyph**: nerd `U+F04F9` (tag), emoji `U+1F516` (bookmark, wide), plain `U+29C9` (two joined
squares, neutral width). None is used in `src/` today. Check the Nerd Font name and outline when
extracting it.

**Alternatives**: a name made from the directory or the first prompt. FR-006 rules it out.

## R3. Cache ratio by account

**Decision**: "with credits" means what the renderer tests today, `usageCredits.enabled`. That
includes a subscriber with extra usage on, whose bar must not change.

| | With credits | Without credits |
|---|---|---|
| Fit | base fit, priority 64 | offered spare columns |
| Form | as today | icon, `cache`, track and figure; then the same without the track |
| `promptCache` beside it | reduced, as today | unchanged |

The form without credits is the one credits accounts get with `CLAUDE_STATUSLINE_LABELS=on`, with the
same gauge, bands and colors. Its icon is `cacheWarm` in every state, as in that form; the
`promptCache` chip beside it says whether the cache is cold or closing. The icons measured are one
column wide in the Nerd tier, so the choice does not change the widths below. Harnesses other than
Claude Code never draw it.

**When**: without credits the chip needs a ratio and `caching_observed` true, since Principle III shows
the prompt cache only while it is observed. A ratio of zero is drawn. With credits, today's test stays.

**Why the word**: SC-007 asks for it, while FR-009 asks for the look credits accounts have, which
has no word by default. SC-007 is the more specific of the two. The word also gave a cleaner result:

| Stub state | Bare form drawn at | Form with the word drawn at |
|---|---|---|
| warm | 112-115, 125-128, 156 and up | 162 and up |
| closing | 103-106, 133-136, 146-149, 177 and up | 183 and up |
| cold, no token count | 99-100, 127-130, 140-143, 171 and up | 177 and up |
| cold, token count | 133-136, 146-149, 177 and up | 183 and up |

The bare form flickers in and out as a window is resized. The track is added 6 columns above each threshold.

**The literal reading of FR-010, rejected**: letting other chips shorten so the ratio can stay drew
it from 65 to 71 columns up, and changed the text of 101 to 176 chips across each sweep. That
contradicts SC-007 and story 3, scenario 2. Here the other chips shorten only when they would have anyway.

**No fixed 175-column gate**: story 3, scenario 1 draws the ratio wherever there is room. A session
with fewer chips has room earlier.

**FR-013**: on credits accounts, the widths from 60 to 240 where the bar said nothing about the cache:

| State | Today | With the mark |
|---|---|---|
| cold, no token count | 60-119 | 68-71, 94-101, 103-106, 111-114 |
| cold, token count | 60-101 | 68-71, 94-97 |
| closing | 60-101 | 68-71, 94-97 |

These are the prototype's stub; FR-013 has the widths measured on the code. The remaining gaps have no spare columns. At 125 all three states were visible, as SC-005 asks.

## R4. Measuring width

**Decision**: keep `rowWidth` as the only measure and `maxWidth` as the only budget. `rowWidth` adds
the display width of each text, one separator per chip, 3 columns per group change on line 3, and
one column per chip for pill or wide padding. An offer is accepted when `rowWidth` of the
candidate row is within `maxWidth`.

The pinned help chip needs no special case: the base fit has already placed it. Column alignment
runs later and yields to the width limit, so it cannot push a line over.

**Offers come after alignment** (changed on 2026-12-23, after review). `alignColumns` pads a line's
first chip only when the padded line fits. Offers used to be made first and could take those columns:
with a warm cache and no credits, line 3's first chip went from 37 columns to 25 between 187 and 204.
That was accepted here at first, for the cache mark, on the ground that padding is not a chip. SC-004
allows only the mark to differ and constitution 8.16.0 says an offer never shortens another segment,
so `layLines` now aligns the fitted lines and offers what is left after that.

The cost: on a full line 3 the ratio comes in 12 columns later when line 2 is full too, whose skills
chip sets the padding (187 to 209 columns with a quiet line 2, as before), and the cold mark is not drawn where
only the padding's columns were free. With a 12-column directory and a credits account it is drawn at
60 and 78 columns, and no longer at 69 and 74-77.

**Results on line 2**, one agent and one shell unless said:

| | With todo | Without todo |
|---|---|---|
| Split drawn | 119, then 143 and up | 94, then 118 and up |
| Split, two shells | 101-105, 110-119, 124-125, 134 and up | 76-80, 85-94, 99-100, 109 and up |
| Name (20 columns) beside the split | 168 and up | 143 and up |

Across all sweeps no chip was lost, and apart from the activity chip no text changed. Those sweeps
compared plain text, so they say nothing about color; the one-red rule in the plan needs its own test.

## R5. Success criteria whose widths did not reproduce

| Criterion | Width first in the spec | Prototype stub | Measured on the code |
|---|---|---|---|
| SC-002, split on a full line 2 | 130 | 143 | 128 |
| SC-003, name | 160 | 168 with a todo and the split | 155 |
| SC-007, ratio | 175 and up, never below | 162 warm, 177 cold, 183 closing or cold with tokens | 199 warm, 214 cold, 219 closing, 221 cold with tokens; 187, 202, 207 and 209 with a quiet line 2; 133 on the shared fixture `cache` |

The last column was swept from 60 to 240 columns on 2026-12-23, with the sessions of
`scripts/tests/fixtures/info-sessions.js`; every range is unbroken up to 240. The stub was another session.

The spec warns that widths move with content and leaves the suite to fix them. FR-001 takes
precedence, so the design does not force a pick in at those widths.

**Decision**: the new test file names its full-line session and pins the first two thresholds. The
owner asked for the measured numbers in the spec (2026-12-23), so SC-002, SC-003 and SC-007 now carry
the last column and name the session.

## R6. Render time

**Decision**: compare the median of 100 in-process renders at 160 columns, before and after, on one
machine in one run. `scripts/bench.js` gains options for a shared fixture and a width.

| Session | Before | After |
|---|---|---|
| Loaded stub, all picks on | 0.43 ms | 0.56 ms |
| Shared fixture `critical` | 1.02 ms | 1.07 ms |
| Shared fixture `full` | 0.99 ms | 1.01 ms |
| Shared fixture `minimal` | 1.16 ms | 1.14 ms |

The budget is 5 ms. The step only adds widths of strings already built.

Measured on the finished code, 2026-12-23, `node scripts/bench.js --runs 100 --fixture cache --width 160`,
three runs of each in alternation on one machine (the bench's p50, one redraw with its sources):

| | Run 1 | Run 2 | Run 3 | Median |
|---|---|---|---|---|
| `main` with the bench change | 11.1 ms | 9.3 ms | 10.2 ms | 10.2 ms |
| This branch | 8.7 ms | 11.3 ms | 9.2 ms | 9.2 ms |

The runs differ from each other by more than the two versions do. SC-006 holds.

## R7. Fixture coverage

The three shared payloads of spec 060 have no cache block, name or background job. They rendered
the same with and without the prototype in 21 comparisons, which shows little beyond no accidental change.

**Decision**: one new shared payload with a cold cache, a ratio, windows and a name, which hosts pick up with
the next copy. Credits come from `~/.claude.json` and jobs from a transcript, so those cases run
in process with stub sources. The new test covers SC-001's widths plus every width from 60 to 240.

## Baseline

`npm test` on the untouched worktree gave 1232 passed and 1 failed, then 1233 passed and 0 failed.
The failure was the FR-006 reuse-window case in `scripts/tests/bar-resilience.test.js`; it is
intermittent and predates this feature.
