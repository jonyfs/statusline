/**
 * The bar inside oh-my-pi (omp), specs/084-omp.
 *
 * omp runs no status line command, but it loads extensions listed in the
 * `extensions` array of its `config.yml`, and an extension can draw a widget
 * under the prompt. This one takes a snapshot of omp's own session state,
 * turns it into the payload Claude Code would have sent (src/ompPayload.js),
 * runs this clone's renderer on it in a child process and shows its output.
 *
 * The renderer runs outside omp because it calls git and gh with blocking
 * calls. One render runs at a time, with a deadline. A failed or slow render
 * keeps the last good bar on screen, and omp never waits on it.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ompPayload } from "../ompPayload.js";

const CLI = fileURLToPath(new URL("../../bin/cli.js", import.meta.url));
const DEADLINE_MS = 4000;
const DEBOUNCE_MS = 250;
/** Git, the clock and the countdowns move without an omp event. */
const SLOW_CLOCK_MS = 10_000;
const WIDGET_KEY = "statusline-plugin";

const EVENTS = ["session_start", "agent_start", "turn_start", "turn_end", "message_end", "tool_result", "agent_end"];

export default function statuslineExtension(pi) {
  let ctx = null;
  let lines = [];
  let working = false;
  let startedAt = Date.now();
  let running = false;
  let again = false;
  let timer = null;
  let clock = null;

  const attempt = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };

  const snapshot = () => {
    const sm = ctx.sessionManager;
    return {
      version: process.env.PI_VERSION || undefined,
      cwd: attempt(() => ctx.cwd),
      model: attempt(() => ctx.model),
      thinking: attempt(() => pi.getThinkingLevel()),
      usage: attempt(() => ctx.getContextUsage()),
      stats: attempt(() => sm.getUsageStatistics()),
      sessionId: attempt(() => sm.getSessionId()),
      startedAt,
      working,
    };
  };

  const show = () => {
    const rows = lines;
    attempt(() => ctx.ui.setWidget(WIDGET_KEY, rows.length ? rows : undefined, { placement: "belowEditor" }));
  };

  const render = () => {
    if (!ctx) return;
    if (running) {
      again = true;
      return;
    }
    let payload;
    try {
      payload = ompPayload(snapshot());
    } catch {
      return;
    }
    running = true;
    let out = "";
    let done = false;
    let child;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(kill);
      running = false;
      if (ok && out.trim()) {
        lines = out.replace(/\n+$/, "").split("\n");
        show();
      }
      if (again) {
        again = false;
        schedule();
      }
    };
    const kill = setTimeout(() => {
      attempt(() => child.kill());
      finish(false);
    }, DEADLINE_MS);
    try {
      const columns = Number(process.stdout.columns);
      child = spawn(process.env.CLAUDE_STATUSLINE_NODE || "node", [CLI, "render"], {
        cwd: payload.cwd || process.cwd(),
        env: { ...process.env, COLUMNS: String(Number.isFinite(columns) && columns > 20 ? columns - 2 : 118), LINES: "40" },
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
    } catch {
      clearTimeout(kill);
      running = false;
      return;
    }
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", () => finish(false));
    child.on("close", (code) => finish(code === 0));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  };

  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      render();
    }, DEBOUNCE_MS);
  }

  for (const type of EVENTS) {
    pi.on(type, async (event, context) => {
      ctx = context;
      if (type === "session_start") startedAt = Date.now();
      if (type === "agent_start") working = true;
      if (type === "agent_end") working = false;
      if (!clock) {
        clock = setInterval(schedule, SLOW_CLOCK_MS);
        attempt(() => clock.unref());
      }
      schedule();
    });
  }
  pi.on("session_shutdown", async () => {
    if (timer) clearTimeout(timer);
    if (clock) clearInterval(clock);
    timer = clock = null;
    ctx = null;
  });
}
