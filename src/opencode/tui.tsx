/** @jsxImportSource @opentui/solid */
/**
 * The entry OpenCode loads: the bar's rows as coloured text. What the plugin
 * does is in plugin.js, which runs, and is tested, without OpenCode.
 */
import { createSignal, For } from "solid-js"
import { createPlugin } from "./plugin.js"

const createRows = () => {
  const [lines, setLines] = createSignal([])
  return {
    set: (rows) => setLines(rows),
    view: () => (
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
    ),
  }
}

export default createPlugin(createRows)
