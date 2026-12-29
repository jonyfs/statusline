/**
 * The bar's plugin for OpenCode, without its view (specs/038-opencode,
 * specs/084-omp).
 *
 * OpenCode runs no status line command, but it loads TUI plugins, and one of
 * its slots is drawn under the prompt on every screen: `app_bottom` in 1.x,
 * `app` in 2.x. The plugin takes a snapshot of OpenCode's own state and turns
 * it into the payload Claude Code would have sent (src/opencodePayload.js);
 * src/barHost.js runs the renderer on it and decides when.
 *
 * OpenCode 1.x calls `tui(api, options)` and 2.x calls `setup(ctx)`, which
 * returns the cleanup.
 */
import { opencodePayload, opencodeSnapshotV2, opencodeSessionV2 } from "../opencodePayload.js";
import { createBarHost, barColumns } from "../barHost.js";
import { parseAnsi } from "./ansi.js";

/** The events of OpenCode 1.x after which the bar can say something new. */
const EVENTS = [
  "session.status",
  "session.updated",
  "session.idle",
  "message.updated",
  "message.removed",
  "todo.updated",
  "session.diff",
];

/** Those of 2.x, without the ones sent for every piece of an answer. */
const isBarEvent = (type) => /^(session|model|provider|vcs)\./.test(type) && !/delta|progress/.test(type);

/**
 * `createRows()` gives one bar's rows: `set(lines)` shows what parseAnsi
 * returned and `view` is what OpenCode draws. `hostOptions` replaces the
 * host's timings and its spawn, for tests; `watchMs` is how often the plugin
 * checks whether the session or the width changed.
 */
export function createPlugin(createRows, { watchMs = 250, ...hostOptions } = {}) {
  function createBar({ options, session, snapshot, width }) {
    const rows = createRows();
    const columns = () => barColumns(width() ?? process.stdout.columns);
    const look = () => `${session() ?? ""}|${columns()}`;
    let lastKey = look();

    const host = createBarHost({
      payload: () => opencodePayload(snapshot()),
      key: () => session() ?? "",
      columns,
      draw: (text) => rows.set(text === null ? [] : parseAnsi(text)),
      node: typeof options?.node === "string" && options.node ? options.node : null,
      ...hostOptions,
    });
    const watch = setInterval(() => {
      const key = look();
      if (key !== lastKey) {
        lastKey = key;
        host.refresh();
      }
    }, watchMs);
    host.start();

    return {
      view: rows.view,
      refresh: host.refresh,
      stop() {
        clearInterval(watch);
        host.stop();
      },
    };
  }

  /** OpenCode 1.x. */
  const tui = async (api, options) => {
    const sessionID = () => {
      const route = api.route?.current;
      return route?.name === "session" && typeof route.params?.sessionID === "string" ? route.params.sessionID : null;
    };
    const snapshot = () => {
      const state = api.state;
      const id = sessionID();
      const get = (fn) => {
        try {
          return id ? fn(id) : undefined;
        } catch {
          return undefined;
        }
      };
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
      };
    };

    const bar = createBar({ options, session: sessionID, snapshot, width: () => api.renderer?.width ?? api.renderer?.terminalWidth });
    for (const type of EVENTS) {
      try {
        api.event.on(type, bar.refresh);
      } catch {}
    }
    api.lifecycle.onDispose(bar.stop);
    api.slots.register({ slots: { app_bottom: bar.view } });
  };

  /** OpenCode 2.x. */
  const setup = (ctx) => {
    const bar = createBar({
      options: ctx.options,
      session: () => opencodeSessionV2(ctx),
      snapshot: () => opencodeSnapshotV2(ctx),
      width: () => ctx.renderer?.width,
    });
    const offSlot = ctx.ui.slot({ append: "app", render: bar.view });
    const offEvents = ctx.data.listen((event) => {
      if (isBarEvent(String((event?.details ?? event)?.type ?? ""))) bar.refresh();
    });
    return () => {
      bar.stop();
      for (const off of [offEvents, offSlot]) if (typeof off === "function") off();
    };
  };

  return { id: "statusline-plugin", tui, setup };
}
