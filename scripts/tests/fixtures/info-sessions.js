/**
 * The sessions feature 083 is measured with, and how to read a drawn bar chip
 * by chip.
 *
 * Every session is synthetic and built from stubs with a fixed clock, so what
 * it draws depends on the renderer and on nothing else. The renderer is an
 * argument: the baselines in `info-baseline.json` (`chipsOf`) and
 * `info-baseline-raw.json` (`rawChipsOf`) were recorded from the code before
 * the feature, with this same file.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ansiToRuns } from "../../../src/runs.js";
import { emptySources } from "./sources.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export const NOW = Date.parse("2026-11-05T12:00:00.000Z");
export const WIDTHS = Array.from({ length: 181 }, (_, i) => 60 + i);
export const HOST_PAYLOADS = ["critical", "full", "minimal"];

const SEC = Math.floor(NOW / 1000);

/** The four states a cache can be drawn in. */
export const CACHES = {
  warm: { warm: true, caching_observed: true, hit_ratio: 0.82, ttl: "1h", expires_at: SEC + 3000 },
  closing: { warm: true, caching_observed: true, hit_ratio: 0.82, ttl: "5m", expires_at: SEC + 100 },
  cold: { warm: false, caching_observed: true, hit_ratio: 0.82, ttl: "5m", expires_at: null },
  coldTokens: { warm: false, caching_observed: true, hit_ratio: 0.82, ttl: "5m", expires_at: null, recache_tokens_if_cold: 184000 },
};

export const activity = (over = {}) => ({
  skills: [],
  skillsTrueCount: 0,
  todos: null,
  working: true,
  background: { shells: 0, agents: 0 },
  idleMs: 0,
  awaiting: false,
  skillRuns: [],
  permissionMode: "auto",
  ...over,
});

/**
 * A full line 2: three skills, a todo, two kinds of job, the auto mode, tool
 * calls and four MCP servers. The full session of the spec's measurements.
 */
export const busy = (over = {}) =>
  activity({
    skills: ["ship", "review", "investigate"],
    skillsTrueCount: 3,
    todos: { done: 2, total: 5, current: "write the tests" },
    background: { shells: 2, agents: 1 },
    skillRuns: [
      { skill: "ship", startedAt: NOW - 12 * 60_000, endedAt: null, finished: false, error: null },
      { skill: "review", startedAt: NOW - 20 * 60_000, endedAt: NOW - 15 * 60_000, finished: true, error: false },
      { skill: "investigate", startedAt: NOW - 40 * 60_000, endedAt: NOW - 30 * 60_000, finished: true, error: false },
    ],
    ...over,
  });

const CREDITS = {
  pct: 10, pctExact: 9.9, shareOfCap: (usd) => (usd / 210) * 100, daily: null, weekly: null, enabled: true, reached: false, hasWindows: false,
  fetchedAt: NOW - 3600_000, disabledReason: null, severity: null, creditsEverEnabled: true, windows: { fiveHour: null, sevenDay: null },
};

/** One session: its payload and the stubs it is drawn with. */
export function session({ account = "windows", cache = "warm", work = busy(), payload = {}, sources = {} } = {}) {
  const credits = account === "credits";
  return {
    payload: {
      cwd: "/fixtures/app",
      session_id: "info",
      transcript_path: "/fixtures/info.jsonl",
      model: { display_name: "Opus 5.5" },
      effort: { level: "high" },
      context_window: { used_percentage: 41 },
      cost: { total_cost_usd: 0.84, total_api_duration_ms: 4200, total_duration_ms: 4_140_000 },
      ...(credits
        ? {}
        : { rate_limits: { five_hour: { used_percentage: 20, resets_at: SEC + 3600 }, seven_day: { used_percentage: 61, resets_at: SEC + 86400 } } }),
      ...(cache ? { prompt_cache: typeof cache === "string" ? CACHES[cache] : cache } : {}),
      ...payload,
    },
    sources: {
      ...emptySources,
      getSessionActivity: () => work,
      getActiveSkills: () => work?.skills ?? [],
      getActiveSkillsTrueCount: () => work?.skillsTrueCount ?? 0,
      getAccountKind: () => (credits ? "credits" : "subscriber"),
      noteAccountKind: () => {},
      getAccountIdentity: () => ({ org: "Example Org", email: null, seatTier: null, orgType: credits ? "claude_enterprise" : "claude_max" }),
      getUsageCredits: () => (credits ? CREDITS : null),
      getMcpServers: () => ({ count: 4, names: ["a", "b", "c", "d"] }),
      getSessionTotals: () => ({ total: 1_240_000, turns: 12, perMinute: 5200, agentTokens: 210_000, mix: { model: "claude-opus-5-5", pct: 81 }, toolCalls: 57, tools: [["Bash", 30], ["Read", 27]] }),
      ...sources,
    },
  };
}

/** Every session the baseline was recorded for, by name. */
export function baselineSessions() {
  const out = {};
  for (const name of HOST_PAYLOADS) {
    const file = path.join(here, "..", "..", "..", "fixtures", "host", "payloads", `${name}.json`);
    out[`host/${name}`] = { payload: JSON.parse(readFileSync(file, "utf8")), sources: emptySources };
  }
  for (const account of ["windows", "credits"]) {
    for (const cache of Object.keys(CACHES)) {
      out[`${account}/${cache}/busy`] = session({ account, cache });
      out[`${account}/${cache}/plain`] = session({ account, cache, work: activity() });
    }
  }
  // Line 2 opens with the activity chip, the one first chip that has a longer form.
  out["windows/warm/jobs"] = session({ work: activity({ background: { agents: 1, shells: 1 } }) });
  // A directory just wide enough for line 3 to be padded where the cold mark has room.
  out["credits/cold/directory"] = session({ account: "credits", cache: "cold", work: activity(), payload: { cwd: "/fixtures/release-note" } });
  return out;
}

// A home of its own, so a run outside `npm test` never reads the machine's layout or caches.
const HOME = mkdtempSync(path.join(os.tmpdir(), "statusline-info-home-"));

/** The environment every session is drawn in; the rest of the bar's variables are cleared around the render. */
const ENV = { HOME, USERPROFILE: HOME, COLUMNS: "200", LINES: "40", TZ: "UTC", COLORTERM: "truecolor", TERM: "xterm", CLAUDE_STATUSLINE_NO_TTY: "1", CLAUDE_STATUSLINE_UPDATES: "off", CLAUDE_STATUSLINE_LINK_HINTS: "off" };

export function withEnv(over, fn) {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (k.startsWith("CLAUDE_STATUSLINE_") || k === "NO_COLOR") delete process.env[k];
  Object.assign(process.env, ENV, over);
  try {
    return fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

/** The lines `renderPayload` draws, escapes included. */
export const drawLines = (renderPayload, { payload, sources }, width, env = {}, options = {}) =>
  withEnv(env, () => renderPayload(payload, { sources, trackChanges: false, now: NOW, maxWidth: width, maxHeight: 40, ...options })).split("\n");

// The joints between chips, the full arrows and the thin ones between chips
// that share a fill.
const JOINT = /([\u{E0B0}\u{E0B1}\u{E0B4}\u{E0B5}])/u;

/**
 * One line as its chips: `text|fill|text colours`. The padding that lines the
 * first chips up is left out, so a comparison that has to see it reads
 * `rawChipsOf` as well.
 */
export function chipsOf(line) {
  const chips = [];
  let open = null;
  const close = () => {
    if (open && open.text.trim()) chips.push(`${open.text.trim()}|${open.bg}|${[...new Set(open.fg)].join(",")}`);
    open = null;
  };
  for (const run of ansiToRuns(line)) {
    for (const part of run.text.split(JOINT)) {
      if (!part) continue;
      if (JOINT.test(part)) {
        close();
        continue;
      }
      open ??= { text: "", bg: run.bg ?? "", fg: [] };
      open.text += part;
      if (part.trim()) open.fg.push(run.fg ?? "");
    }
  }
  close();
  return chips;
}

/** One line as the text of its chips with every space kept, the alignment padding included. */
export const rawChipsOf = (line) =>
  ansiToRuns(line)
    .map((run) => run.text)
    .join("")
    .split(JOINT)
    .filter((part) => part.trim() && !JOINT.test(part));

export const textOf = (chip) => chip.split("|")[0];

/** Every width of a session, as ranges that draw the same chips: `[from, to, lines]`. `read` is how a line is read. */
export function sweep(renderPayload, target, widths = WIDTHS, env = {}, read = chipsOf) {
  const ranges = [];
  for (const width of widths) {
    const lines = drawLines(renderPayload, target, width, env).map(read);
    const last = ranges.at(-1);
    if (last && JSON.stringify(last[2]) === JSON.stringify(lines)) last[1] = width;
    else ranges.push([width, width, lines]);
  }
  return ranges;
}
