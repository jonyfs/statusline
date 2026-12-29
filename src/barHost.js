/**
 * The bar inside a program that stays open: oh-my-pi (src/omp/extension.js)
 * and OpenCode (src/opencode/plugin.js).
 *
 * Both take a snapshot of their own state and run this clone's renderer on it
 * in a child process, because the renderer calls git and gh with blocking
 * calls that would freeze the host's screen. One render runs at a time, with
 * a deadline. A failed or slow render keeps the last good bar, and the host
 * never waits on it.
 *
 * A render belongs to the session it started in. When the session changes, or
 * the host closes it, the child is killed, the rows go away and whatever the
 * child still sends is dropped.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { findOnPath } from "./codexLaunch.js";

const CLI = fileURLToPath(new URL("../bin/cli.js", import.meta.url));

/**
 * The node that runs the renderer, as an absolute path, or null. The child
 * starts in the project's folder, so a relative PATH entry, or Windows looking
 * in the current folder first, could run a `node` that the project supplies.
 */
export function nodeBinary(env = process.env, platform = process.platform) {
  if (env.CLAUDE_STATUSLINE_NODE) return env.CLAUDE_STATUSLINE_NODE;
  const PATH = String(env.PATH ?? env.Path ?? "")
    .split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .join(path.delimiter);
  return findOnPath("node", { PATH, PATHEXT: ".EXE" }, platform);
}

/**
 * payload()   the payload for the renderer, from the host's state now
 * key()       the session on screen
 * columns()   the width to render for
 * draw(text)  shows the renderer's output; null clears the bar
 *
 * refresh() asks for a render, start() begins, stop() ends it until the next
 * start().
 */
export function createBarHost({
  payload,
  key,
  columns,
  draw,
  node = null,
  spawnChild = spawn,
  // Events arrive in bursts while a turn streams; one render answers a burst.
  debounceMs = 250,
  deadlineMs = 4000,
  // Git, the clock and the countdowns move without an event from the host.
  clockMs = 10_000,
}) {
  let live = false;
  let session = null;
  let current = null;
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
  const sessionNow = () => String(attempt(key) ?? "");

  function cancel() {
    clearTimeout(timer);
    timer = null;
    again = false;
    if (!current) return;
    const { child, deadline } = current;
    current = null;
    clearTimeout(deadline);
    attempt(() => child?.kill());
  }

  /** True when the host moved to another session since the last look. */
  function sessionChanged() {
    const now = sessionNow();
    if (now === session) return false;
    session = now;
    cancel();
    attempt(() => draw(null));
    return true;
  }

  function finish(run, text) {
    if (current !== run) return;
    clearTimeout(run.deadline);
    current = null;
    if (sessionChanged()) return schedule();
    const rows = text?.replace(/\n+$/, "");
    if (rows?.trim()) attempt(() => draw(rows));
    if (again) {
      again = false;
      schedule();
    }
  }

  function render() {
    if (current) {
      again = true;
      return;
    }
    const data = attempt(payload);
    const binary = node || nodeBinary();
    if (!data || !binary) return;
    const run = { child: null, deadline: null };
    current = run;
    run.deadline = setTimeout(() => {
      attempt(() => run.child?.kill());
      finish(run, null);
    }, deadlineMs);
    try {
      const child = spawnChild(binary, [CLI, "render"], {
        cwd: data.cwd || process.cwd(),
        env: { ...process.env, COLUMNS: String(columns()), LINES: "40" },
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      run.child = child;
      let out = "";
      child.on("error", () => finish(run, null));
      child.on("close", (code) => finish(run, code === 0 ? out : null));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(data));
    } catch {
      attempt(() => run.child?.kill());
      finish(run, null);
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      render();
    }, debounceMs);
  }

  function refresh() {
    if (!live) return;
    sessionChanged();
    schedule();
  }

  return {
    refresh,
    start() {
      if (!live) {
        live = true;
        session = sessionNow();
        clock = setInterval(refresh, clockMs);
        clock.unref?.();
      }
      refresh();
    },
    stop() {
      if (!live) return;
      live = false;
      clearInterval(clock);
      cancel();
      attempt(() => draw(null));
    },
  };
}

/** Two columns narrower than the screen, for the margin both hosts draw. */
export const barColumns = (width) => (Number.isFinite(width) && width > 20 ? Math.floor(width) - 2 : 118);
