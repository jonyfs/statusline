---
Summary: Ordered, test-first task list for feature 083 (agent and shell split, session name setting, cache ratio without credits).
Tags: #statusline #tasks #083
---

# Tasks: More information on the bar

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

**Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/session-name-setting.md](contracts/session-name-setting.md), [quickstart.md](quickstart.md)

**Tests**: requested (Principle and speckit TDD). Each feature has RED, then GREEN, then REFACTOR when needed.

**Format**: `[ID] [P?] [Story] Description with path`. `[P]` means a different file and no dependency on an open task.

**Owner decisions already taken**

- The session name is off by default (`CLAUDE_STATUSLINE_SESSION_NAME=on` or the arrangement turns it on).
- The cache ratio on non-credits accounts is the only chip allowed to take its shorter form before other chips keep their longer one (FR-004, FR-010).
- FR-013 (cache mark on a credits account) is in scope.
- No new product feature goes on Live; this work is the Laminar-side statusline plugin only.

**Test command per task**: `node scripts/tests/statusline-info.test.js` unless the task says otherwise. Never use `node --test` for the final gate; it hides failures. Use `npm test`.

---

## Phase 1: Setup

- [ ] T001 Confirm `session_name` in a live payload by key and type only (R2): run with `CLAUDE_STATUSLINE_DEBUG=1` in a named session, check `debug-last-payload.json` has the key, do not copy the value, delete the file. Record the answer in `specs/083-statusline-info/research.md` R2. Verify: `grep -n "session_name" specs/083-statusline-info/research.md`.
- [x] T002 Capture today's output as the regression baseline before any source change: write the fixture sweep (quickstart command) at widths 60 to 240 for `critical`, `full`, `minimal` to `scripts/tests/fixtures/info-baseline.json`. Verify: `node -e "JSON.parse(require('fs').readFileSync('scripts/tests/fixtures/info-baseline.json'))"` exits 0.
- [x] T003 [P] Create `scripts/tests/statusline-info.test.js` with the harness skeleton and one passing placeholder, registered the way `scripts/smoke-test.js` discovers `scripts/tests/*.test.js`. Verify: `node scripts/tests/statusline-info.test.js` prints 1 passed.
- [x] T004 [P] Extend `scripts/bench.js` with `--fixture <name>` and `--width <n>` options (SC-006), leaving the default run unchanged. Verify: `node scripts/bench.js --runs 100 --fixture cache --width 160` prints a median. Record the median on `main` in `specs/083-statusline-info/research.md` R6.

## Phase 2: Foundational (blocks all stories)

The offer step and `spareFor` serve all three stories.

- [x] T005 RED: in `scripts/tests/statusline-info.test.js` add cases for `spareFor(row, { credits })`: no `spare` returns null; `when: "withCredits"` and `"withoutCredits"` honored; `unless` is not evaluated here. Verify fails: `node scripts/tests/statusline-info.test.js` reports `spareFor is not a function` (or equivalent).
- [x] T006 GREEN: add `spareFor` and the `on` / `spare` row fields to `src/segments.js` (no row declares them yet). Verify: T005 cases pass.
- [x] T007 [P] RED: in `scripts/tests/layout.test.js` add cases for the offer step: base fit unchanged when no chip has a role; an offer is accepted only if every base chip keeps its form; an offer never opens a row with no base chip (FR-007); offers go highest priority first. Verify fails: `node scripts/tests/layout.test.js` shows the new cases failing.
- [x] T008 GREEN: in `src/layout.js` turn the present body of `fitToWidth` into an internal helper and add the offer step after it (roles `widen`, `enter`, `mark`; accept when `rowWidth` of the candidate is within `maxWidth`). Verify: `node scripts/tests/layout.test.js` passes.
- [x] T009 RED: in `scripts/tests/statusline-info.test.js` add the "every chip drawn before is drawn after" sweep from T002's baseline for widths 60 to 240 (FR-001, scenario 1). Verify: passes now for unchanged rows and is the guard for later tasks.
- [x] T010 [P] RED then GREEN: `src/arrangement.js` `defaults()` honors a row's own `on: false`; the composer's checkbox in `scripts/generate-composer.js` reads the row default (deleting `on` means the row default). Test first in `scripts/tests/statusline-info.test.js` using a temporary row. Verify: `node scripts/tests/statusline-info.test.js`.
- [x] T011 [P] RED then GREEN: in `src/render.js` make `leaveOneRed` judge base chips first, make `trimDir` measure base chips only (scenario 11), and make `assemble()` skip a row whose fit returns nothing before it records the line. Tests first. Verify: `node scripts/tests/statusline-info.test.js`.

**Checkpoint**: baseline sweep still green, offer step in place, no visible change yet.

## Phase 3: User Story 1 - Agents and shells apart (P1, FR-003, FR-004)

**Independent test**: one agent and one shell in the background show `working · 1 agent · 1 shell` when room exists, and `working · 2 bg` otherwise.

- [x] T012 [US1] RED: add cases for scenario 3 (one agent and one shell; two shells; no job; awaiting the person) and the "return to today's text before any other chip is shortened" rule (FR-004). Verify fails: `node scripts/tests/statusline-info.test.js` shows the split cases failing.
- [x] T013 [US1] GREEN: in `src/render.js` the activity builder supplies `wide` (zero kind left out; absent with no job or when awaiting the person). Verify: builder cases pass.
- [x] T014 [US1] GREEN: in `src/segments.js` set `activity.spare = { as: "widen" }`; in `src/render.js` `attach()` calls `spareFor` and passes the role. Verify: `node scripts/tests/statusline-info.test.js` passes the US1 cases and the T009 sweep.
- [x] T015 [P] [US1] Doctor: `src/doctor.js` names the activity source (agents and shells from the transcript) and adds the spare-columns note. Test first in `scripts/tests/doctor.test.js`. Verify: `node scripts/tests/doctor.test.js`.
- [x] T016 [US1] REFACTOR: remove duplicated text assembly between base and wide forms in `src/render.js`. Verify: `npm test` shows 0 failed (rerun once if the known intermittent `bar-resilience` case fails).

## Phase 4: User Story 2 - Session name behind a setting (P2, FR-005 to FR-008, FR-016)

**Independent test**: with the setting on and a name in the payload, line 2 ends with the name when columns are free, and nothing else leaves.

- [x] T017 [US2] RED: precedence cases from the contract (omit, arrangement, variable, default), case-insensitive `on` (scenario 5). Verify fails: `node scripts/tests/statusline-info.test.js`.
- [x] T018 [US2] GREEN: read `CLAUDE_STATUSLINE_SESSION_NAME` in `src/config.js` and wire precedence through `src/arrangement.js`. Verify: T017 cases pass.
- [x] T019 [P] [US2] RED then GREEN: `src/text.js` cut to a display width with a visible `…` (24 columns, wide characters, control characters removed, empty after cleaning means absent). Add cases to `scripts/tests/text.test.js` first. Verify: `node scripts/tests/text.test.js`.
- [x] T020 [P] [US2] Add the `sessionName` colour key to `src/colourRoles.js` and the outline of the session glyph (three forms) to `src/preview/glyphs.json`. Verify: `node scripts/tests/registry.test.js` passes unique-priority and glyph checks.
- [x] T021 [US2] RED: scenario 4 (name on and off, absent, 40 columns long, wide characters, control characters, alone on line 2 draws no line) and scenario 11 (moved to line 1 does not shorten the directory). Verify fails: `node scripts/tests/statusline-info.test.js`.
- [x] T022 [US2] GREEN: add the `sessionName` row to `src/segments.js` (line 2, order 42, priority 40.5, identity colour, payload, `on: false`, `spare: { as: "enter" }`) and its `SEGMENT_ABOUT` entry; add the builder in `src/render.js` reading `session_name`. Verify: T021 cases and `node scripts/tests/registry.test.js` pass.
- [x] T023 [P] [US2] Doctor: `src/doctor.js` reports off by default with the setting name, or "no name in the payload". Test first in `scripts/tests/doctor.test.js`. Verify: `node scripts/tests/doctor.test.js`.
- [x] T024 [P] [US2] Privacy note (FR-008): add the contract's quoted paragraph to `README.md` and to the help source under `help/` in its four locales. Verify: `grep -c "visible to anyone who sees your terminal" README.md` prints 1.
- [x] T025 [US2] REFACTOR: merge the name cleaning into one helper shared with any existing text cleaner. Verify: `npm test` shows 0 failed.

## Phase 5: User Story 3 - Cache ratio on accounts without credits (P3, FR-009 to FR-013)

**Independent test**: a Claude Code account without credits and with `caching_observed` draws the ratio at the widths in SC-007, with every other chip kept.

- [x] T026 [US3] RED: scenarios 6, 9 and 10: ratio with track, without it, then gone with every other chip kept; Codex, Copilot and OpenCode never draw it; no ratio when caching is not observed; a ratio of zero is drawn (FR-009, FR-010, SC-007). Verify fails: `node scripts/tests/statusline-info.test.js`.
- [x] T027 [US3] GREEN: in `src/segments.js` set `cacheHit.spare = { as: "enter", when: "withoutCredits" }`; in `src/render.js` build `cacheHit` without credits only for Claude Code, a numeric ratio and `caching_observed`, with forms longest first. Credits accounts keep today's test and priority 64 (FR-011). Verify: T026 passes.
- [x] T028 [US3] RED: FR-012 and the one-red rule: on an account without credits `promptCache` keeps its full words beside the ratio, and an undrawn ratio takes no red fill (scenario 2). Verify fails: `node scripts/tests/statusline-info.test.js`.
- [x] T029 [US3] GREEN: adjust `src/render.js` (pool fields, `leaveOneRed` for `enter` chips, reduction beside the ratio for credits accounts only). Verify: T028 passes.
- [x] T030 [US3] RED: FR-013 cases (scenarios 7 and 8): credits account at 125 columns shows the cold cache with and without a token count; warm cache identical to baseline; cold and closing differ only in the mark and line 3's first-chip padding. Verify fails: `node scripts/tests/statusline-info.test.js`.
- [x] T031 [US3] GREEN: set `promptCache.spare = { as: "mark", when: "withCredits", unless: "cacheHit" }`; the builder supplies `mark` (bare cache glyph) only when the cache is observed and cold or closing, pooled without `text`. Verify: T030 passes.
- [x] T032 [P] [US3] Doctor: `src/doctor.js` `cacheHit` source and absence reasons (no ratio; caching not observed without credits; not a Claude Code session); remove the reason naming the credits chip. Test first in `scripts/tests/doctor.test.js`. Verify: `node scripts/tests/doctor.test.js`.
- [x] T033 [US3] REFACTOR: fold duplicate credits tests into `spareFor` callers only. Verify: `npm test` shows 0 failed.

## Phase 6: Polish and cross-cutting

- [x] T034 [P] Composer: pool carries the resolved role and offered texts beside `variants`; a chip with only a `mark` is pooled without `text`. Test first in `scripts/tests/composer.test.js`, then `scripts/generate-composer.js`. Verify: `node scripts/tests/composer.test.js`.
- [x] T035 [P] Add the shared fixture with a cold cache, ratio, windows and a name under `fixtures/host/`, extend `scripts/host-fixtures.js` and `scripts/make-host-fixtures.js`. Verify: `node scripts/make-host-fixtures.js`, then `git diff --stat fixtures/host/expected` lists only files of the new payload (`critical`, `full`, `minimal` unchanged).
- [x] T036 [P] Docs: update `README.md` for the three picks and the setting, and `scripts/generate-help.js` plus `help/` for the four locales. Verify: `node scripts/generate-help.js` twice produces no diff the second time.
- [x] T037 Regenerate previews and composer: `npm run previews`, `npm run composer`. Verify: a second run leaves `git status --short` unchanged.
- [x] T038 Constitution amendment 8.16.0 in `.specify/memory/constitution.md` (session name among line 2's subjects, FR-016; the `spare` rule, FR-010). Verify: `grep -n "8.16.0" .specify/memory/constitution.md`.
- [x] T039 SC-006: run `node scripts/bench.js --runs 100 --fixture cache --width 160` on `main` with the bench change and on this branch. Verify: medians at most 5 ms apart; record both in `specs/083-statusline-info/research.md` R6.
- [x] T040 Final gate: `npm test` (not `node --test`). Verify: output shows `0 failed`; if only the known intermittent `bar-resilience` FR-006 case fails, rerun once.
- [x] T041 Render the fixtures at 80, 125, 160 and 175 columns for review, using the quickstart loop over `scripts/host-fixtures.js`. Verify: `critical`, `full` and `minimal` rows equal the T002 baseline; the new payload shows the ratio only where every other chip already fits (133 columns on `cache`). `cache` has no transcript and nothing else on line 2, so the split and the name are covered in process by `scripts/tests/statusline-info.test.js` (R7). Attach the output to the review.
- [x] T042 Reminder before sharing: confirm company rules allow it before sending the spec, screenshots or session names outside Intelie. Verify: noted in the review description.

---

## Dependencies

- Phase 1 before Phase 2. Phase 2 blocks Phases 3 to 5.
- Phases 3, 4 and 5 are independent after Phase 2; run P1 first (MVP, Principle VII).
- Phase 6 needs all three stories. T040 follows T034 to T039; T041 follows T040.
- Within a story: RED, then GREEN, then REFACTOR.
