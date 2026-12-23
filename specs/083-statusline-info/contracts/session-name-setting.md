# Contract: the session name setting

**Intelie** statusline specification

**Classification**: Internal (ISO 27001). Share outside Intelie only as company rules allow.

This is the only external interface feature 083 adds. The arrangement file gains a key,
`sessionName`, and keeps its format.

## Environment variable

| Name | Values | Default |
|---|---|---|
| `CLAUDE_STATUSLINE_SESSION_NAME` | `on` draws the session's name on line 2; any other value leaves it off | off |

Case is ignored, as with `CLAUDE_STATUSLINE_LABELS`.

## Arrangement file

```json
{ "version": 1, "segments": { "sessionName": { "on": true } } }
```

## Precedence

The first that applies decides:

1. `CLAUDE_STATUSLINE_OMIT` lists `sessionName`: off.
2. The arrangement file sets `segments.sessionName.on`: that value.
3. `CLAUDE_STATUSLINE_SESSION_NAME=on`: on.
4. The registry default: off.

An arrangement that switches the chip off therefore beats the variable, as the spec's edge cases require.

## What a person sees when it is on

- The name the harness reports, at most 24 columns wide, ending in `…` when it was cut.
- No chip and no placeholder when the harness reports no name.
- The first chip to leave line 2 when room is short. It never causes line 2 to be drawn.

## Text the README and the help page must carry

> Claude Code can generate a session's name from the conversation. With this setting on, the name is
> visible to anyone who sees your terminal, including in shared screens, recordings and screenshots.

## Doctor

With the chip off, `doctor` names this setting. With it on and no name reported, it says the payload has none.
