# Data model: 083 statusline info

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

Spec: [spec.md](spec.md). Plan: [plan.md](plan.md).

## Registry rows

Rows of `SEGMENTS` in `src/segments.js`. Fields not listed stay as they are.

| Key | Line | Order | Priority | Color | Source | On by default | `spare` |
|---|---|---|---|---|---|---|---|
| `activity` | 2 | unchanged | 68 | unchanged | transcript | yes | `{ as: "widen" }` |
| `sessionName` (new) | 2 | 42, after `vim` | 40.5 | identity | payload | **no** | `{ as: "enter" }` |
| `promptCache` | 3 | 54 | 80 | ramp | payload | yes | `{ as: "mark", when: "withCredits", unless: "cacheHit" }` |
| `cacheHit` | 3 | 54.5 | 64 | ramp | payload | yes | `{ as: "enter", when: "withoutCredits" }` |

**`sessionName` at 40.5, where the spec says 40.** `help` already has 40, and `registry.test.js`
requires unique priorities of 40 or more. 40.5 is still the lowest on line 2, below `mcp` at 41.

## New row fields

| Field | Values | Meaning |
|---|---|---|
| `on` | `false`, or absent for on | the default an arrangement or a setting can change |
| `setting` | a variable and its value | the environment setting that turns an `on: false` segment on; the doctor quotes it |
| `spare.as` | `widen`, `enter`, `mark` | what the chip may do with columns left after the fit |
| `spare.when` | `withCredits`, `withoutCredits`, or absent for always | the account the rule applies to |
| `spare.unless` | a segment key | the rule is void while that chip is drawn |

`spareFor(row, { credits })` returns the rule in force or `null`. `credits` is true when
`usageCredits.enabled` is true. A chip with an `enter` rule in force is left out of the base fit.
A chip with no rule in force is fitted as today.

Arrangement files may still set only `on`, `line` and `order`. A chip moved to another line keeps its rule there.

## Chip fields supplied by the builders

| Field | Used by | Content |
|---|---|---|
| `text`, `variants` | all | as today; for `enter`, the forms offered, longest first |
| `wide` | `widen` | the activity chip with the counts apart; absent with no background job or when the session awaits the person |
| `mark` | `mark` | the bare cache glyph; absent unless the cache is observed and cold or closing |

`promptCache` on a credits account can have `mark` and no `text`: that is today's silent case, a cold
cache beside the ratio with no token count. It is absent from the base fit and can only be offered.

`cacheHit` without credits is built only when the harness is Claude Code, the ratio is a number (zero
included) and `caching_observed` is true.

## Ordering rules per account

| | With credits | Without credits |
|---|---|---|
| Line 2 | base fit, then the activity split, then the session name | the same |
| Line 3 base fit | every chip drawn today, `cacheHit` at 64 included | every chip drawn today; `cacheHit` is not among them |
| Line 3 offers | the cache mark, if neither cache chip is drawn | `cacheHit` with its track, then without it |
| First to leave line 3 | the cache mark | `cacheHit` |

Offers on a row go from the highest priority to the lowest. Line 3 never has two, since the rules
there split on the same account test.

## States of the activity chip

| State | Base text | Offer |
|---|---|---|
| Awaiting the person | `your turn` | none |
| Working, no background job | `working` | none |
| Working, jobs running | `working · N bg` | `working · A agents · S shells`, a zero kind left out |
| Idle or sleeping | as today | none |

## Session name

| Rule | Value |
|---|---|
| Source | `session_name` in the payload, control characters removed |
| Width | at most 24 display columns, `…` included |
| Empty after cleaning | absent |
| Only chip on its row | the line is not drawn |

## Doctor

| Key | Source line | Absence reasons |
|---|---|---|
| `activity` | agents and shells counted from the transcript | as today |
| `sessionName` | `session_name` in the payload | off by default, with the setting's name; no name in the payload |
| `cacheHit` | `prompt_cache.hit_ratio` | no ratio in the payload; caching not observed yet, without credits; not a Claude Code session. The reason that names the credits chip goes away |

For a row with a rule in force the doctor adds that the chip uses spare columns and leaves first.
