# Implementation Plan: More information on the bar

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

**Branch**: `feat/083-statusline-info` | **Date**: 2026-12-23 | **Spec**: [spec.md](spec.md)

**Input**: `specs/083-statusline-info/spec.md`

**Track**: `quick`. This plan and its companions are extra artifacts, which Principle XII allows.

## Summary

Line 2's activity chip counts agents and shells apart, the session name returns to line 2 behind a
setting, and the cache hit ratio reaches Claude Code accounts without credits. None of the three
may cost the bar a chip it draws today (FR-001).

The fit runs first, exactly as it does now. Columns still free afterwards are offered to chips
whose registry row declares a `spare` rule, and an offer is accepted only when every chip the fit
kept stays in the form the fit gave it. FR-001, FR-004 and FR-012 follow from that order.

## Technical Context

**Language/Version**: JavaScript (ES modules), Node.js 18 or later

**Primary Dependencies**: none at run time (Principle IV)

**Storage**: none added. The figures come from the payload and from the transcript tail already read

**Testing**: `npm test` (`scripts/smoke-test.js`, cases in `scripts/tests/*.test.js`)

**Target Platform**: Linux, macOS and Windows terminals

**Project Type**: command-line plugin, one process per redraw

**Performance Goals**: at most 5 ms over today, median of 100 renders at 160 columns (SC-006). The
prototype added 0.13 ms on a loaded session

**Constraints**: no new network request, file read or subprocess. The composer page must fit rows
the way the terminal does

**Scale/Scope**: 4 registry rows touched (1 new), 1 setting, 1 constitution amendment

No clarification is open. One fact stays unconfirmed, `session_name` in a live payload; the spec
makes it the first work step, and either answer leaves the design as it is ([research.md](research.md), R2).

## The layout rule

This is the whole of the behavior change in `src/layout.js`.

1. **Base fit.** `fitToWidth` fits the chips the bar draws today, with the algorithm it has today.
2. **Offers.** Once the lines are aligned, chips that carry a resolved `spare` role are offered the
   columns left, highest priority first. A chip in the base result is never shortened, moved or
   dropped to accept one, and the first chip keeps its alignment padding.
3. **Roles.**

| Role | Chip | Offer |
|---|---|---|
| `widen` | `activity` | the split text, only if the base fit kept today's full text |
| `enter` | `sessionName` | the chip, in its one form |
| `enter` | `cacheHit` without credits | the chip with its track, then without it, then nothing |
| `mark` | `promptCache` with credits | the bare cache glyph, only if neither this chip nor `cacheHit` is drawn |

4. **An offer never opens a line.** A row with no base chip is not drawn (FR-007).

**FR-004 against FR-010.** On an account without credits, `cacheHit` is the only chip that may take
its shorter form while every other chip keeps its longer one. `activity` has no intermediate form
to take: it shows the split or today's text. After that, today's shortening order applies to it
unchanged. On credits accounts `cacheHit` is in the base fit at priority 64, as now (FR-011).

`fitToWidth` does the base fit, and `layLines` aligns the fitted lines and makes the offers. The
composer page inlines `src/layout.js` and calls the same two functions as the renderer, so the two cannot drift.

## Where the placement is declared (Principle II)

Each rule is a field on the chip's row in `src/segments.js`; [data-model.md](data-model.md) has the
rows. One exported function there, `spareFor(row, { credits })`, turns the row and the account into
a role or `null`. The renderer calls it when it attaches a placement, and the doctor calls it to
explain a row. Neither holds a priority or an account test of its own. Builders in `src/render.js`
supply texts only.

`cacheHit` keeps one priority, 64. What depends on the account is whether it competes in the base
fit or waits for spare columns, and the row says so.

## Constitution Check

Checked against 8.15.1 before Phase 0 and again after Phase 1. The result did not change.

| Principle | Result | Reason |
|---|---|---|
| I Starship-compatible output | PASS | same row, separator and fallback code |
| II Three lines, declared placement | **JUSTIFIED** | placement is declared, but two points need amendment 8.16.0 in the same change; see Complexity Tracking |
| III Real data only | PASS | payload and transcript figures; no estimate and no money. The ratio is drawn only while `caching_observed` is true on accounts without credits |
| IV Clone install, no dependencies | PASS | nothing added |
| V Documentation | PASS | README, help page in its four locales, and the setting's privacy note are in scope |
| VI English only | PASS | code and artifacts in English. The help page already ships four locale files; this feature adds strings to them and no new locale. The constitution does not mention those files |
| VII MVP first | PASS | each pick works and can be tested without the others; the three ship in one change |
| VIII Generated previews | PASS | previews, help and composer are regenerated in the same commit |
| IX Three platforms | PASS | string and width arithmetic only, covered by the suite |
| X Icons and color | PASS | words or figures carry every state; the one new glyph has three forms |
| XI Tag-driven releases | PASS | release process untouched |
| XII Declared track | PASS | the spec declares `quick` and `active`; both pointers name 083 |

"PASS" here judges the design. The suite and the review judge the code.

## Project Structure

### Documentation (this feature)

```text
specs/083-statusline-info/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/session-name-setting.md
└── checklists/requirements.md
```

`tasks.md` is not required on this track.

### Source Code (repository root)

```text
src/segments.js         rows, SEGMENT_ABOUT, spareFor()
src/layout.js           the base fit in fitToWidth, alignment and offers in layLines
src/arrangement.js      defaults() honors a row that is off by default
src/config.js           CLAUDE_STATUSLINE_SESSION_NAME
src/text.js             cut to a display width with a visible mark
src/render.js           texts, attach(), pool fields, one-red rule, empty row, session glyph
src/doctor.js           source and absence reason per pick
src/colourRoles.js      the new key
src/preview/glyphs.json outline of the new glyph
scripts/generate-composer.js   a chip that is off by default can be switched on
scripts/bench.js        options for a shared fixture and a width
scripts/preview-fixtures.js, scripts/generate-help.js, help/, README.md
fixtures/host/          one payload with cache data and a name, plus its expected rows
scripts/tests/statusline-info.test.js   new; registry, layout, composer and doctor cases extended
.specify/memory/constitution.md         8.16.0
```

**Structure Decision**: single package, existing directories. `src/transcriptTail.js` does not change.

## Details the code must not miss

- **Red fill.** `leaveOneRed` runs before the fit. It must judge base chips first. An `enter` chip
  takes the red fill only when no base chip is critical, so a ratio that ends up not drawn cannot recolor another gauge.
- **Name alone.** `assemble()` must skip a row whose fit returns nothing before it records the line.
- **Default off.** `defaults()` sets `on: true` on every row, and the composer's checkbox deletes
  `on` to mean on. Both must read the row's own default.
- **Directory.** `trimDir` shortens the directory from the width of the whole row, before the fit. It
  must measure base chips only, or an arrangement that puts an `enter` chip on line 1 would cut the
  directory for a chip that is only an offer.
- **Pool.** The composer's pool must carry the resolved role and the offered texts beside `variants`.
  `collect` runs before the fit and turns `text` into a string, so a chip that has only a `mark`
  must be pooled without a `text`, and never enter the base fit.
- **Cache not observed.** Without credits, `cacheHit` needs both a ratio and `caching_observed`
  (Principle III). With credits the present test stays, which looks at the ratio alone.
- **Closing or cold cache without credits.** `promptCache` keeps its full words even when the ratio
  is drawn. Today's reduction beside the ratio applies to credits accounts only.

## Order of work

1. Confirm `session_name` in a live payload, by key and type only (R2).
2. Capture today's output across the test matrix as the regression baseline, before any source change.
3. Offer step and `spareFor`, with failing tests first.
4. Pick 1, then pick 3 with FR-013, then pick 2 with its setting.
5. Doctor, README, help, previews, composer and amendment 8.16.0, in the same change as the code.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|--------------------------------------|
| II: the session name is not among line 2's subjects | FR-016 adds it, as a MINOR amendment in this change | line 1 is the repository and line 3 the model and its limits, so neither fits |
| II: with no credits, `cacheHit` (64) leaves before `sessionTokens` (47) | FR-010 forbids the ratio from costing a whole chip. The same amendment has to define the `spare` rule | a second, lower priority still drops chips below it and shortens chips above it, and would put the account rule in the renderer |
