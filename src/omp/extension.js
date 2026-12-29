/**
 * The bar inside oh-my-pi (omp), specs/084-omp.
 *
 * omp runs no status line command, but it loads extensions listed in the
 * `extensions` array of its `config.yml`, and an extension can draw a widget
 * under the prompt. This one takes a snapshot of omp's own session state and
 * turns it into the payload Claude Code would have sent (src/ompPayload.js);
 * src/barHost.js runs the renderer on it and decides when.
 *
 * In print and RPC modes omp has no screen, and the extension does nothing.
 */
import { ompPayload } from "../ompPayload.js";
import { createBarHost, barColumns } from "../barHost.js";

const WIDGET_KEY = "statusline-plugin";

/** The events after which the bar can say something new. */
const EVENTS = [
  "session_start",
  "session_switch",
  "session_branch",
  "session_clear",
  "session_compact",
  "session_tree",
  "agent_start",
  "turn_start",
  "turn_end",
  "message_end",
  "tool_result",
  "agent_end",
];

/** `options` replaces the host's timings and its spawn, for tests. */
export function statuslineExtension(pi, options = {}) {
  let ctx = null;
  let session = null;
  let working = false;
  let startedAt = Date.now();
  let closed = false;

  const attempt = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const sessionId = () => attempt(() => ctx.sessionManager.getSessionId());

  const host = createBarHost({
    key: sessionId,
    columns: () => barColumns(Number(process.stdout.columns)),
    payload: () =>
      ompPayload({
        version: process.env.PI_VERSION || undefined,
        cwd: attempt(() => ctx.cwd),
        model: attempt(() => ctx.model),
        thinking: attempt(() => pi.getThinkingLevel()),
        usage: attempt(() => ctx.getContextUsage()),
        stats: attempt(() => ctx.sessionManager.getUsageStatistics()),
        sessionId: sessionId(),
        startedAt,
        working,
      }),
    draw: (text) => ctx.ui.setWidget(WIDGET_KEY, text?.split("\n"), { placement: "belowEditor" }),
    ...options,
  });

  for (const type of EVENTS) {
    pi.on(type, async (_event, context) => {
      if (!context?.hasUI) return;
      // After a shutdown only a new session brings the bar back.
      if (closed && type !== "session_start") return;
      const first = ctx === null;
      closed = false;
      ctx = context;
      const id = sessionId();
      if (type === "session_start" || id !== session) {
        session = id;
        startedAt = Date.now();
        working = false;
      }
      if (type === "agent_start") working = true;
      if (type === "agent_end") working = false;
      if (first) {
        process.stdout.on("resize", host.refresh);
        host.start();
      } else host.refresh();
    });
  }
  pi.on("session_shutdown", async () => {
    closed = true;
    if (!ctx) return;
    process.stdout.off("resize", host.refresh);
    host.stop();
    ctx = null;
  });
}

export default (pi) => statuslineExtension(pi);
