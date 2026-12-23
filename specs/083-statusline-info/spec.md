---
track: quick
status: active
---

# Feature Specification: More information on the bar, measured against Claude Code, OpenCode and oh-my-pi

**Intelie** statusline specification

**Classification**: Internal (ISO 27001)

**Feature Branch**: `feat/083-statusline-info`

**Created**: 2026-12-22

**Input**: User description (translated from Portuguese): "Review what can be improved so the
statusline has more information, as Claude, OpenCode and oh-my-pi (omp) have."

**Track**: `quick`: one chip says more, one chip returns behind a setting, one chip reaches more
accounts.

## Why this exists

OpenCode and oh-my-pi are read here as references for what a person wants to see. Supporting
either one is a separate matter and is not part of this feature.

The registry on `origin/main` already declares about fifty segments, and most of what the two
references show is among them. The comparison below leaves three gaps that have local data and no
standing decision against them, or a decision worth reopening:

1. The bar says `2 bg` where OpenCode counts agents and shells apart and omp has one badge for
   subagents and another for jobs.
2. Both references show the session's name. The bar did until 2026-08-26.
3. OpenCode always shows the cache hit ratio. The bar shows it only to accounts that pay by credits.

Width is the constraint. At 80 columns all three lines already drop chips, so a new item that
pushes an old one off would leave the reader with less.

## What the bar draws today at 80 columns

Measured on 2026-12-22 with the default arrangement, plain icons and stub data. The stub session
has three skills, a todo, one agent and one shell in the background, auto mode, four MCP servers, a
pull request, a duration and a session token total. It has no burn rate, CI or alerts. This is the baseline for SC-001.

| Line | Account with 5-hour and 7-day windows | Seat billed by usage |
|---|---|---|
| 1 | directory, branch, worktree state, pull request (75 columns) | the same |
| 2 | skills, todo, activity as a bare icon (71) | the same |
| 3 | model, context, 5-hour window, 7-day window, help (80) | model, context with `200k+`, credits with reset, help (80) |

Already dropped at 80: lines changed, repository, the words and the `2 bg` count of the activity
chip, permission mode, tool calls, MCP, effort, session duration, session tokens, account and
savings. Without a todo, line 2 has room for `working · 2 bg` and the permission mode.

## Comparison

"Claude" means documented in the payload Claude Code sends to a status line. "OpenCode" means its
session sidebar and footer. "omp" means its status line segments, with the segment id. "Local data"
says whether this machine has the figure without a network call or an estimate.

### Shown by the bar today

| Item | Claude | OpenCode | omp | Bar today | Local data |
|---|---|---|---|---|---|
| Directory, branch, changes | yes | footer | `path`, `git` | `dir`, `branch`, `worktreeState` | yes, payload and git |
| Pull request | yes | not seen | `pr` | `pr` and its companions | yes, payload |
| Model | yes | not seen | `model` | `model`, `effort` | yes, payload |
| Context share | yes | yes | `context_pct` | `context` | yes, payload |
| Usage windows, spend limit | yes | limit left, in money (not comparable to the windows) | `usage` | `fiveHour`, `sevenDay`, `spendLimit`, `usageCredits` | yes, payload and Claude Code's cache |
| Session token total | no | no | `token_total` | `sessionTokens` | yes, session transcript |
| Output rate | no | no | `token_rate` | tail of `sessionTokens`, per minute | yes, session transcript |
| Session duration | yes | not seen | none | `duration` | yes, payload |
| Cache warm or cold | yes | "cold start" | `cache` | `promptCache`, when closing or cold | yes, payload |
| Plan mode | no | not seen | `mode` | `permissionMode` | yes, session transcript |
| Todo, MCP | no | not seen | none | `todo`, `mcp` | yes, transcript and configuration |
| Vim mode | yes | not seen | `vim` | `vim` | yes, payload |

### Shown in part, or not shown, with local data

| Item | Claude | OpenCode | omp | Bar today | Local data | Outcome |
|---|---|---|---|---|---|---|
| Agents and shells running, apart | no | counted apart in code; display not seen | `subagents`, plus a jobs badge | one sum, `2 bg`, in `activity` | yes, already counted apart | **Pick 1** |
| Session name | yes | sidebar title | `session_name`, in every preset | no; A15, removed 2026-08-26 | yes, payload; may be absent | **Pick 2** |
| Cache hit ratio | yes | yes, when the model reports it; last step, not the session | `cache_hit` | `cacheHit`, credits accounts only | yes, payload | **Pick 3** |
| Host name | no | not seen | `hostname`, full and nerd presets | no | yes, machine | Backlog 1 |
| Tokens in the context | yes | yes | in `context_pct`, by format | no; A7, removed 2026-08-26 | yes, payload | Backlog 2 |
| Working time | API wait only | not seen | `time_spent` | no; A5 (API wait), removed 2026-08-26 | API wait: yes, payload | Backlog 3 |
| Agent name | yes | not seen | none | no; A14, removed 2026-08-26 | yes, payload | Backlog 4 |
| Tokens in, out, cache read, cache written | current request only | no | `token_in`, `token_out`, `cache_read`, `cache_write` | doctor only | yes, session transcript | Backlog 5 |
| Added directories | yes | not seen | none | no | yes, payload | Backlog 6 |
| Context window size | yes | no | `context_total` | no; A8, removed 2026-08-26 | yes, payload | Backlog 8 |
| Output style | yes | not seen | none | no; A22, removed 2026-08-26 | yes, payload | Backlog 9 |
| Clock | no | not seen | `time` | no; B12, removed 2026-08-26 | yes, machine | Backlog 10 |
| Session identifier | yes | no | `session` | no | yes, payload | Out: means nothing to a reader |

### Ruled out

| Item | Where | Why |
|---|---|---|
| Session cost in money | Claude, OpenCode, omp `cost` | The payload has an estimate. Principle III keeps it off the bar except as a share of the cap behind `CLAUDE_STATUSLINE_SESSION_SHARE`, and specs/073 put money out of scope |
| Subagents' cost in money | OpenCode | Same rule, and no local figure |
| Scripts, images and videos in the background | OpenCode | No local source: they are OpenCode's own job types |
| Loop and goal modes | omp `mode` | No local source |
| Position in the session tree | omp `tree` | No local source |
| Shared session, live stream, extension status, brand mark | omp `collab`, `stream`, `status`, `pi` | Features of omp itself |

"Not seen" means the item was absent from the OpenCode files read for this comparison (sidebar,
context, limit and footer). It does not claim OpenCode lacks it elsewhere.

## The picks

| | Pick 1: agents and shells apart | Pick 2: session name | Pick 3: hit ratio for every Claude account |
|---|---|---|---|
| Segment | `activity`, existing | `sessionName`, returning | `cacheHit`, existing |
| Line | 2 | 2 | 3 |
| Priority and band | 68, useful; unchanged | 40.5, useful; the lowest on line 2 (40 is taken by `help`) | 64, useful; unchanged on credits accounts. Elsewhere it yields first (FR-010) |
| Default | on | off, set by FR-005 | on |
| Absent when | nothing runs in the background | the payload has no name | the payload has no ratio |
| Harnesses that supply it | Claude Code only. Codex and OpenCode report no background jobs here, and Copilot's reader gives no such count | Claude Code, by its documentation. No other harness was confirmed | Claude Code only |
| References that show it | OpenCode, omp | OpenCode, omp; Claude sends it | OpenCode, omp; Claude sends it |
| At 80 columns | displaces nothing: the chip stays as today | displaces nothing: not drawn on a full line | displaces nothing: not drawn on a full line |
| Fits without removing a chip (measured 2026-12-23, see SC-002, SC-003 and SC-007) | from 128 columns; 102 without a todo | from 155 columns beside pick 1; 135 with nothing in the background | with lines 2 and 3 full, from 199 columns (warm cache) to 221 (cold, with a token count); 187 to 209 when line 2 is quiet; 133 on the shared fixture `cache` |

What a scratch copy showed when picks were tried with no rule about yielding:

- **Pick 1** pushed the permission mode off at 80 columns and the MCP count off at 100, in a
  session without a todo.
- **Pick 3** pushed the account off at 130 and 140 columns, the duration and the session tokens off
  at 160, and the session tokens off at 170.

FR-001 exists because of those results. The widths in the table come from the sessions in
`scripts/tests/fixtures/info-sessions.js` and move with real names and figures.

## Backlog, ranked

1. **Host name, only in a remote session.** Useful to someone with several machines open. Only
   omp's two widest presets have it, and line 1's subject is the repository, so its place is unsettled.
2. **Tokens in the context** (A7). A tail on the chip that never drops costs width at every size, which is why it left.
3. **Working time or API wait** (A5). Removed for width; the duration chip already answers most of it.
4. **Agent name** (A14). Present only when the session was started as a named agent.
5. **Token split on the bar.** The doctor has it; four figures need more room than line 3 has.
6. **Added directories, as a count.** No reference shows it.
7. **Compactions this session.** Seen in local transcripts, but no reference shows a count and Principle III does not list it.
8. **Context window size** (A8). Changes only with the model.
9. **Output style** (A22). Rarely changes.
10. **Clock** (B12). The terminal or the system usually shows one.

More detail on the 5-hour and 7-day windows is left out on purpose: a seat billed by usage has
neither, and specs/076 covered the accounts that do.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Know what the session is waiting for (Priority: P1)

A person returns to a session that says `working · 2 bg`. They want to know whether that is two
agents thinking or a build in a shell, because they would wait for one and check on the other.

**Why this priority**: It is on by default, both references do it, and it reaches every Claude
Code account.

**Independent Test**: Draw the bar with one agent and one shell in the background at a wide and a
narrow width, and read the activity chip.

**Acceptance Scenarios**:

1. **Given** one agent and one shell in the background and a line with room, **When** the bar is
   drawn, **Then** the activity chip gives one agent and one shell.
2. **Given** two shells and no agent, **When** the bar is drawn, **Then** only the shells are
   counted and no zero is shown for agents.
3. **Given** the same jobs, three skills, a permission mode and no todo at 80 columns, **When** the
   bar is drawn, **Then** the chip gives the single total it gives today and the permission mode is
   still there.
4. **Given** nothing in the background, **When** the bar is drawn, **Then** the chip is the same as today.

---

### User Story 2 - Tell sessions apart (Priority: P2)

A person with several terminals open on one repository sees the same directory and branch in each.
The session's name says which is which.

**Why this priority**: Both references show it, but the bar removed it once and the owner has to
agree to its return.

**Independent Test**: Turn the setting on, draw the bar with a named and an unnamed session at
several widths, and compare with the setting off.

**Acceptance Scenarios**:

1. **Given** the setting is on and the session has a name, **When** line 2 has spare room,
   **Then** the name is drawn there.
2. **Given** the setting is on, **When** line 2 is short of room, **Then** the name is the first
   thing to leave it.
3. **Given** the setting is on and the session has no name, **When** the bar is drawn, **Then**
   there is no chip and no placeholder.
4. **Given** the setting is off, **When** a named session is drawn, **Then** the bar is the same as today.

---

### User Story 3 - See whether the prompt cache is working (Priority: P3)

A person on a plan with usage windows wants to see how much of the input came from the cache,
because input the cache does not serve is processed again. Today they have to run the doctor.

**Why this priority**: The figure exists, but a full line 3 has little room for it. A seat billed
by usage already has this chip and gains nothing.

**Independent Test**: Draw line 3 for an account with windows and no credits, with and without a
ratio in the payload, at several widths.

**Acceptance Scenarios**:

1. **Given** an account with windows and no credits, a reported ratio and spare room on line 3,
   **When** the bar is drawn, **Then** the ratio is there, in the form credits accounts see, with the word `cache`.
2. **Given** the same account at 160 columns with a full line 3, **When** the bar is drawn,
   **Then** the duration and the session tokens are still there and the ratio is not.
3. **Given** the same account, a cold cache and a line with no room for the ratio, **When** the bar
   is drawn, **Then** the cold cache warning reads as it does today.
4. **Given** no ratio in the payload, **When** the bar is drawn, **Then** there is no chip.

### Edge Cases

- **The session is waiting for a person.** "Your turn" keeps replacing the activity chip, and the counts go with it.
- **A background job died with its process.** No end is ever recorded. The existing two-hour limit
  still applies, so a dead job can stay in the count until then.
- **The harness gives no separate counts.** The activity chip stays as it is there.
- **The name is long, or has control characters, line breaks or wide characters.** It is cleaned and shortened by displayed width.
- **The name describes private work.** Claude Code can generate the name from the conversation, and
  a status line shows up in shared screens and screenshots. FR-005 and FR-008 cover this.
- **The name would be alone on line 2.** The line stays omitted, as Principle II has it for a line with no subject.
- **The ratio is zero.** Zero is a reported figure and is drawn; only a missing one is absent.
- **An arrangement file or the omit setting removes a chip.** It stays removed.

## Requirements *(mandatory)*

### Functional Requirements

**All picks**

- **FR-001**: No chip the bar draws today MAY disappear, at any width, because of this feature. A
  pick that does not fit MUST shorten or leave first.
- **FR-002**: Every figure MUST come from the payload or the session's own record. Nothing is
  estimated, nothing is fetched, and no amount of money is shown.

**Pick 1: agents and shells apart**

- **FR-003**: While background jobs run, the activity chip MUST count agents and shells
  separately, each with its word, and MUST leave out a kind whose count is zero. It MUST NOT name
  any agent (Principle II).
- **FR-004**: When line 2 lacks room for the separate counts, the chip MUST return to the form it
  has today before any other chip is shortened or dropped. The cache ratio on an account without credits is the one exception: it MAY take its shorter form first (FR-010).

**Pick 2: session name**

- **FR-005**: The bar MUST be able to draw the session's name on line 2, as the first chip to leave
  that line. The chip is off by default and a setting turns it on. This reopens A15, which the owner took off the bar on
  2026-08-26 because it changes too rarely to hold a permanent slot; the owner chose off (2026-12-23).
- **FR-006**: The name MUST be the one the harness reports, never one made up from the directory
  or the conversation. With no name reported, no chip is drawn.
- **FR-007**: The name MUST be cleaned of control characters and take at most 24 columns, with a
  visible mark when it was cut. A name alone MUST NOT cause line 2 to be drawn.
- **FR-008**: The documentation of the setting MUST say that the name can be generated from the
  conversation and will be visible in shared screens.

**Pick 3: cache hit ratio**

- **FR-009**: Under Claude Code, the ratio MUST be available to every account whose payload reports
  it, with the same look (plus the word `cache`, SC-007) and the same bands as on credits accounts today (70 and above good, 40 to
  69 warning, below 40 critical).
- **FR-010**: On an account without credits, the ratio MUST be the first chip to leave line 3 once
  the other chips have taken their shorter forms. It MUST NOT cost the line a whole chip. Read with
  FR-004 (owner, 2026-12-23): the ratio is the only chip that may take its own shorter form while
  the others keep their longer ones, and it never shortens another chip.
- **FR-011**: On credits accounts the ratio MUST keep its present priority and place.
- **FR-012**: On an account without credits, the cold and closing cache warnings MUST keep the
  words, the priority and the widths they have today whenever the ratio chip is not drawn.
- **FR-013**: On a credits account, when neither the ratio chip nor the cache warning is drawn and
  the cache is cold or closing, the bar MUST show the bare cache mark if it fits without removing
  another chip or the padding that lines the first chips up. Measured from 60 to 240 columns on the
  sessions `credits/*/plain` of `scripts/tests/fixtures/info-sessions.js`, whose directory name is
  three columns wide:

  | Cache | Silent before | Mark drawn now | Still silent |
  |---|---|---|---|
  | cold, no token count | 60-78 | 60, 69, 74-78 | 61-68, 70-73 |
  | cold, token count | 60-69 | 60, 65-69 | 61-64 |
  | closing | 60-67 | 60, 65-67 | 61-64 |

  Where the bar is still silent there is no column to spare. A longer directory name can widen the
  padding and take some of these widths: with one of 12 columns the cold mark is drawn at 60 and 78 only.

**Keeping the project consistent**

- **FR-014**: Color MUST NOT be the only signal of any state added here, and any new icon MUST have
  its Nerd Font, emoji and plain forms (Principle X).
- **FR-015**: The doctor MUST say, for each pick, where the figure comes from and why it is absent
  when it is. The README, the help page and the preview images MUST match the new behavior.
- **FR-016**: If the session name is accepted, the constitution MUST gain it among line 2's
  subjects (Principle II, a MINOR amendment) in the same change.

### Key Entities

- **Background job**: something the session started and has not seen end. It is an agent or a shell.
- **Session name**: the name the person gave the session or, failing that, the title the harness generated. It may not exist.
- **Cache hit ratio**: the reported share of input served from the prompt cache in this session.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** fixtures: the shared fixtures of spec 060, rendered at the widths listed here; the widths move with real names, so the suite fixes them and the spec does not claim more.
- **SC-001**: At 80, 100, 120, 140, 160 and 200 columns, for an account with windows and for a seat
  billed by usage, with a warm and with a cold cache, every chip drawn before this feature is still
  drawn after it.
- **SC-002**: With at least one agent and one shell in the background and a full line 2, a reader
  at 128 columns can tell how many of each are running without another command. The full line is
  `busy()` in `scripts/tests/fixtures/info-sessions.js`; without its todo the width is 102.
- **SC-003**: With the session name turned on, two sessions on the same branch with different names
  can be told apart from the bar alone at 155 columns, on the same full line 2 with one agent and
  one shell running. With nothing in the background the width is 135.
- **SC-004**: With the default settings and no background job, a seat billed by usage sees the same
  bar as before at every width in SC-001, except for the cold cache mark of FR-013.
- **SC-007**: On a Claude account that reports the cache hit ratio, the ratio is drawn on line 3 with its word whenever the line has room for it, and is not drawn on a narrower bar. The width depends on what else line 3 carries, and on the widest first chip of the other lines, since the ratio leaves the padding of line 3's first chip alone. On the full line 3 of `scripts/tests/fixtures/info-sessions.js`, with the full line 2 of `busy()`, it is 199 columns with a warm cache, 214 cold, 219 closing and 221 cold with a token count. With a quiet line 2 it is 187, 202, 207 and 209. On the shared fixture `cache`, which has no account, savings or token total, it is 133. This is for an account without credits; one with credits keeps today's form (FR-011), without the word unless `CLAUDE_STATUSLINE_LABELS=on`.
- **SC-005**: On a credits account, a reader can tell that the cache is cold or closing at the widths
  FR-013 lists as newly marked, where the bar said nothing before. At 125 columns, where it already
  did, it still does, whether or not the payload has a re-cache token count. On an account without credits, the cold cache
  warning is the same as before at every width where the ratio is not drawn.
- **SC-006**: Drawing the bar with this feature takes at most 5 ms longer than before, measured as the median of 100 renders of the shared fixtures (spec 060) at 160 columns, and makes no new network request.

## Out of scope

- Supporting oh-my-pi as a harness, or changing how OpenCode is supported.
- Money in any form, including the session's cost.
- More detail on the 5-hour and 7-day windows.
- A new line, or a new place for an existing chip.
- Naming agents on line 2. Principle II rules it out, and the subagent rows have the names.
- Everything in the backlog above.
- Ideas rejected before stay rejected: optical padding (F54), the hairline as a line of its own
  (F59), and translated names and locales (H73, H74, H76).

## Assumptions

- The background counts are already kept apart by kind and added together only when drawn.
- The session name is documented in the Claude Code payload. It was not observed in a live payload
  while writing this, so the first step of the work is to confirm it.
- The agents-and-shells split is on by default because the total it replaces already was.
- Twenty-four columns is a chosen limit for the name. It is long enough for a short title and can change in planning.
- Pick 3 changes the rule in specs/071 FR-004, which draws the ratio only beside the credits chip.
  It is the weakest of the three, since it needs a very wide terminal and gives a seat billed by
  usage nothing new. The owner may prefer to keep its present priority everywhere, which would cost
  the duration and the session tokens at 160 columns, or to move it to the backlog.
- Accounts, names and figures in the measurements are stubs, never a real person's.

## Sources

- Claude Code status line documentation, read on 2026-12-22.
- oh-my-pi (`can1357/oh-my-pi`) at `fe01b25`: status line schema, presets and segments.
- OpenCode (`anomalyco/opencode`) at `fc932c8`: sidebar, context, limit and footer.
- specs/002 (removals of 2026-08-26), 047, 050, 071, 072, 073 and 076; constitution 8.15.1.
