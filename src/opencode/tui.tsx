/** @jsxImportSource @opentui/solid */
/**
 * The bar inside OpenCode (specs/038-opencode).
 *
 * OpenCode runs no status line command, but it loads TUI plugins listed in its
 * `tui.json`, and `app_bottom` is drawn under the prompt on every screen. This
 * plugin takes a snapshot of OpenCode's own state, turns it into the payload
 * Claude Code would have sent (src/opencodePayload.js) and draws the renderer's
 * output as coloured text. src/barHost.js runs the renderer and decides when.
 */
import { createSignal, For } from "solid-js"
import { opencodePayload } from "../opencodePayload.js"
import { createBarHost, barColumns } from "../barHost.js"
import { parseAnsi } from "./ansi.js"

/** How often the plugin checks whether the session or the width changed. */
const WATCH_MS = 250

/** The events after which the bar can say something new. */
const EVENTS = [
  "session.status",
  "session.updated",
  "session.idle",
  "message.updated",
  "message.removed",
  "todo.updated",
  "session.diff",
]

const tui = async (api, options) => {
  const node = typeof options?.node === "string" && options.node ? options.node : null
  const [lines, setLines] = createSignal([])
  let lastKey = ""

  const sessionID = () => {
    const route = api.route?.current
    return route?.name === "session" && typeof route.params?.sessionID === "string" ? route.params.sessionID : null
  }

  const width = () => barColumns(api.renderer?.width ?? api.renderer?.terminalWidth ?? process.stdout.columns)

  const snapshot = () => {
    const state = api.state
    const id = sessionID()
    const get = (fn) => {
      try {
        return id ? fn(id) : undefined
      } catch {
        return undefined
      }
    }
    return {
      version: api.app?.version,
      directory: state?.path?.directory,
      worktree: state?.path?.worktree,
      branch: state?.vcs?.branch,
      providers: state?.provider,
      session: get((s) => state.session.get(s)),
      messages: get((s) => state.session.messages(s)),
      status: get((s) => state.session.status(s)),
      todos: get((s) => state.session.todo(s)),
    }
  }

  const host = createBarHost({
    payload: () => opencodePayload(snapshot()),
    key: () => sessionID() ?? "",
    columns: width,
    draw: (text) => setLines(text === null ? [] : parseAnsi(text)),
    node,
  })

  for (const type of EVENTS) {
    try {
      api.event.on(type, host.refresh)
    } catch {}
  }
  const watch = setInterval(() => {
    const key = `${sessionID() ?? ""}|${width()}`
    if (key !== lastKey) {
      lastKey = key
      host.refresh()
    }
  }, WATCH_MS)
  api.lifecycle.onDispose(() => {
    clearInterval(watch)
    host.stop()
  })
  host.start()

  api.slots.register({
    slots: {
      app_bottom() {
        return (
          <box flexDirection="column" flexShrink={0} paddingLeft={1}>
            <For each={lines()}>
              {(line) => (
                <text>
                  <For each={line}>
                    {(run) => <span style={{ fg: run.fg ?? undefined, bg: run.bg ?? undefined }}>{run.text}</span>}
                  </For>
                </text>
              )}
            </For>
          </box>
        )
      },
    },
  })
}

export default { id: "statusline-plugin", tui }
